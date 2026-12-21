-- Additive audit repair migration for BOOKI.
-- Safe to run after existing migrations (idempotent DDL + CREATE OR REPLACE RPCs).
begin;

-- 1. Ensure notification update permissions and RLS policy exist even if an earlier migration failed.
alter table public.in_app_notifications enable row level security;
drop policy if exists "Users can read own notifications" on public.in_app_notifications;
create policy "Users can read own notifications"
  on public.in_app_notifications for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "Users can update own notifications" on public.in_app_notifications;
create policy "Users can update own notifications"
  on public.in_app_notifications for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());
revoke insert, update, delete on public.in_app_notifications from public, anon, authenticated;
grant select on public.in_app_notifications to authenticated;
grant update(read_at) on public.in_app_notifications to authenticated;

-- 2. Refine target-book active request uniqueness so multiple borrowers can request an available book,
--    while each borrower has at most one active request per book and only one confirmed loan exists at a time.
drop index if exists public.borrowing_requests_one_active_per_target_book;
create unique index if not exists borrowing_requests_one_active_per_target_requester
  on public.borrowing_requests(target_book_id, requester_id)
  where target_book_id is not null and status in ('searching','has_offer','confirmed');
create unique index if not exists borrowing_requests_one_confirmed_per_target_book
  on public.borrowing_requests(target_book_id)
  where target_book_id is not null and status = 'confirmed';

-- 3. Strengthen create_borrowing_request date validation.
create or replace function public.create_borrowing_request(
  p_title text,
  p_author text default null,
  p_isbn text default null,
  p_cover_image_url text default null,
  p_description text default null,
  p_desired_start_date date default null,
  p_duration_days integer default null,
  p_expected_return_date date default null,
  p_pickup_area text default null,
  p_notes text default null
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_id uuid;
  v_actor uuid := auth.uid();
  v_today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  v_title text := btrim(coalesce(p_title, ''));
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  if char_length(v_title) < 2 or char_length(v_title) > 200 then
    raise exception 'Invalid request title';
  end if;
  if p_duration_days is not null and p_duration_days not between 1 and 365 then
    raise exception 'Invalid duration';
  end if;
  if p_desired_start_date is not null and p_desired_start_date < v_today then
    raise exception 'Offer start date cannot be in the past';
  end if;
  if p_expected_return_date is not null and p_desired_start_date is not null
     and p_expected_return_date <= p_desired_start_date then
    raise exception 'Invalid return date';
  end if;
  if p_expected_return_date is not null and p_desired_start_date is null
     and p_expected_return_date <= v_today then
    raise exception 'Requested date must be in the future';
  end if;
  if p_desired_start_date is not null
     and p_duration_days is not null
     and p_expected_return_date is not null
     and (p_expected_return_date - p_desired_start_date) <> p_duration_days then
    raise exception 'Invalid return date';
  end if;

  insert into public.borrowing_requests (
    requester_id,title,author,isbn,cover_image_url,description,
    desired_start_date,duration_days,expected_return_date,pickup_area,notes
  ) values (
    v_actor,v_title,nullif(btrim(coalesce(p_author,'')),''),
    nullif(btrim(coalesce(p_isbn,'')),''),p_cover_image_url,
    nullif(btrim(coalesce(p_description,'')),''),
    p_desired_start_date,p_duration_days,p_expected_return_date,
    nullif(btrim(coalesce(p_pickup_area,'')),''),nullif(btrim(coalesce(p_notes,'')),'')
  ) returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.create_borrowing_request(text,text,text,text,text,date,integer,date,text,text) from public, anon;
grant execute on function public.create_borrowing_request(text,text,text,text,text,date,integer,date,text,text) to authenticated;

-- 4. Harden update_borrowing_request (edit date rules + safe reopen when target_book_id is set).
create or replace function public.update_borrowing_request(
  p_request_id uuid,
  p_action text,
  p_title text default null,
  p_author text default null,
  p_isbn text default null,
  p_description text default null,
  p_desired_start_date date default null,
  p_duration_days integer default null,
  p_expected_return_date date default null,
  p_pickup_area text default null,
  p_notes text default null
) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_request public.borrowing_requests%rowtype;
  v_book public.books%rowtype;
  v_next_status text;
  v_title text := btrim(coalesce(p_title, ''));
begin
  if v_actor is null then raise exception 'Authentication required'; end if;

  select * into v_request
  from public.borrowing_requests
  where id = p_request_id
  for update;

  if v_request.id is null then raise exception 'Request not found'; end if;
  if v_request.requester_id <> v_actor then raise exception 'Only the requester can manage this request'; end if;

  if p_action = 'edit' then
    if v_request.status not in ('searching','has_offer') then
      raise exception 'Only an open request can be edited';
    end if;
    if char_length(v_title) < 2 or char_length(v_title) > 200 then
      raise exception 'Invalid request title';
    end if;
    if p_duration_days is not null and p_duration_days not between 1 and 365 then
      raise exception 'Invalid duration';
    end if;
    if p_desired_start_date is not null and p_expected_return_date is not null
       and p_expected_return_date <= p_desired_start_date then
      raise exception 'Invalid return date';
    end if;
    if p_desired_start_date is not null
       and p_duration_days is not null
       and p_expected_return_date is not null
       and (p_expected_return_date - p_desired_start_date) <> p_duration_days then
      raise exception 'Invalid return date';
    end if;

    update public.borrowing_requests
    set title=case when v_request.target_book_id is not null then v_request.title else v_title end,
        author=nullif(btrim(coalesce(p_author,'')),''),
        isbn=nullif(btrim(coalesce(p_isbn,'')),''),
        description=nullif(btrim(coalesce(p_description,'')),''),
        desired_start_date=p_desired_start_date,
        duration_days=p_duration_days,
        expected_return_date=p_expected_return_date,
        pickup_area=nullif(btrim(coalesce(p_pickup_area,'')),''),
        notes=nullif(btrim(coalesce(p_notes,'')),''),
        updated_at=now()
    where id=p_request_id;
    v_next_status := v_request.status;

  elsif p_action = 'cancel' then
    if v_request.status not in ('searching','has_offer','confirmed') then
      raise exception 'This request cannot be cancelled';
    end if;
    if exists (
      select 1 from public.book_loans
      where request_id = p_request_id
        and status in ('active','awaiting_return_confirmation')
    ) then
      raise exception 'An active loan prevents this request from being cancelled or closed';
    end if;
    v_next_status := 'cancelled';
    update public.borrowing_requests
    set status=v_next_status, closed_at=now(), updated_at=now()
    where id=p_request_id;
    update public.borrowing_offers
    set status='cancelled', updated_at=now()
    where request_id=p_request_id and status='pending';

  elsif p_action = 'close' then
    if v_request.status not in ('confirmed','fulfilled') then
      raise exception 'Only a confirmed or fulfilled request can be closed';
    end if;
    if exists (
      select 1 from public.book_loans
      where request_id = p_request_id
        and status in ('active','awaiting_return_confirmation')
    ) then
      raise exception 'An active loan prevents this request from being cancelled or closed';
    end if;
    v_next_status := 'closed';
    update public.borrowing_requests
    set status=v_next_status, closed_at=now(), updated_at=now()
    where id=p_request_id;

  elsif p_action = 'reopen' then
    if v_request.status not in ('cancelled','closed','expired') then
      raise exception 'This request cannot be reopened';
    end if;
    if exists (
      select 1 from public.book_loans
      where request_id=p_request_id and status in ('active','awaiting_return_confirmation')
    ) then
      raise exception 'A request with an active loan cannot be reopened';
    end if;
    if v_request.target_book_id is not null then
      select * into v_book from public.books where id = v_request.target_book_id for update;
      if v_book.id is null or v_book.status <> 'available' or v_book.exchange_type not in ('share','borrow') then
        raise exception 'Book is not available for borrowing';
      end if;
      if exists (
        select 1 from public.borrowing_requests
        where target_book_id = v_request.target_book_id
          and id <> p_request_id
          and status = 'confirmed'
      ) then
        raise exception 'This book already has an active accepted request';
      end if;
    end if;
    v_next_status := 'searching';
    update public.borrowing_requests
    set status=v_next_status, closed_at=null, updated_at=now()
    where id=p_request_id;

  else
    raise exception 'Invalid request action';
  end if;

  insert into public.borrowing_request_events(
    request_id,actor_id,event_type,from_status,to_status,details
  ) values(
    p_request_id,v_actor,p_action,v_request.status,v_next_status,
    jsonb_build_object('action',p_action)
  );
end;
$$;
revoke all on function public.update_borrowing_request(uuid,text,text,text,text,text,date,integer,date,text,text) from public, anon;
grant execute on function public.update_borrowing_request(uuid,text,text,text,text,text,date,integer,date,text,text) to authenticated;

-- 5. Harden create_book_borrowing_request (title length safety + per-requester deduplication).
create or replace function public.create_book_borrowing_request(
  p_book_id uuid,
  p_message text
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_book public.books%rowtype;
  v_request_id uuid;
  v_safe_title text;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  if char_length(btrim(coalesce(p_message,''))) < 10 or char_length(p_message) > 1000 then
    raise exception 'Message must contain 10 to 1000 characters';
  end if;

  select * into v_book
  from public.books
  where id = p_book_id
    and status = 'available'
    and exchange_type in ('share','borrow')
  for update;
  if v_book.id is null then raise exception 'Book is not available for borrowing'; end if;
  if v_book.owner_id = v_actor then raise exception 'Cannot request your own book'; end if;

  select id into v_request_id
  from public.borrowing_requests
  where target_book_id = p_book_id
    and requester_id = v_actor
    and status in ('searching','has_offer','confirmed')
  limit 1;
  if v_request_id is not null then return v_request_id; end if;

  if exists (
    select 1 from public.borrowing_requests
    where target_book_id = p_book_id
      and status = 'confirmed'
  ) then raise exception 'This book already has an active accepted request'; end if;

  v_safe_title := left(btrim(coalesce(v_book.title, '')), 200);
  if char_length(v_safe_title) < 2 then
    v_safe_title := 'Sách chia sẻ BOOKI';
  end if;

  insert into public.borrowing_requests(
    requester_id,title,author,cover_image_url,description,notes,target_book_id
  ) values (
    v_actor,
    v_safe_title,
    left(nullif(btrim(coalesce(v_book.author,'')),''), 200),
    v_book.image_urls[1],
    nullif(btrim(coalesce(v_book.description,'')),''),
    btrim(p_message),
    v_book.id
  ) returning id into v_request_id;

  insert into public.in_app_notifications(user_id,type,title,body,link)
  values (
    v_book.owner_id,'book_borrow_request','Có người muốn mượn sách của bạn',
    format('Một thành viên muốn mượn cuốn "%s". Hãy gửi đề nghị kèm thời hạn cho mượn.',v_safe_title),
    '/app/borrowing'
  );
  return v_request_id;
end;
$$;
revoke all on function public.create_book_borrowing_request(uuid,text) from public, anon;
grant execute on function public.create_book_borrowing_request(uuid,text) to authenticated;

-- 6. Harden accept_borrowing_offer to close competing target-book requests when a loan starts.
create or replace function public.accept_borrowing_offer(p_offer_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_offer public.borrowing_offers%rowtype;
  v_request public.borrowing_requests%rowtype;
  v_book public.books%rowtype;
  v_loan_id uuid;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;

  select * into v_offer
  from public.borrowing_offers
  where id = p_offer_id;
  if v_offer.id is null then raise exception 'Offer not found'; end if;

  select * into v_request
  from public.borrowing_requests
  where id = v_offer.request_id
  for update;
  if v_request.id is null then raise exception 'Request not found'; end if;

  select * into v_offer
  from public.borrowing_offers
  where id = p_offer_id
  for update;
  if v_offer.id is null or v_offer.request_id <> v_request.id then
    raise exception 'Offer not found';
  end if;
  if v_request.requester_id <> v_actor then raise exception 'Only the requester can accept'; end if;
  if v_offer.status = 'accepted' then
    select id into v_loan_id
    from public.book_loans
    where offer_id = p_offer_id
      and borrower_id = v_actor
    limit 1;
    if v_loan_id is not null then return v_loan_id; end if;
  end if;
  if v_offer.status <> 'pending' or v_request.status not in ('searching','has_offer') then
    raise exception 'Offer cannot be accepted';
  end if;
  if v_offer.book_id is null then raise exception 'This legacy offer has no specific book attached'; end if;
  if exists (
    select 1 from public.book_loans
    where request_id = v_offer.request_id
      and status in ('active','awaiting_return_confirmation')
  ) then raise exception 'An active loan already exists'; end if;

  select * into v_book
  from public.books
  where id = v_offer.book_id
  for update;
  if v_book.id is null
    or v_book.owner_id <> v_offer.lender_id
    or v_book.status <> 'available'
    or v_book.exchange_type not in ('share','borrow') then
    raise exception 'The offered book is no longer available';
  end if;
  if v_request.target_book_id is not null and v_request.target_book_id <> v_book.id then
    raise exception 'The offered book does not match the requested book';
  end if;

  insert into public.in_app_notifications(user_id,type,title,body,link)
  select lender_id, 'borrowing_offer_not_selected', 'Đề nghị cho mượn đã khép lại',
         'Người cần mượn đã chọn một đề nghị khác.', '/app/borrowing'
  from public.borrowing_offers
  where request_id = v_offer.request_id
    and id <> p_offer_id
    and status = 'pending';

  update public.borrowing_offers
  set status = 'rejected', updated_at = now()
  where request_id = v_offer.request_id
    and id <> p_offer_id
    and status = 'pending';
  update public.borrowing_offers
  set status = 'accepted', updated_at = now()
  where id = p_offer_id;
  update public.borrowing_requests
  set status = 'confirmed', updated_at = now()
  where id = v_offer.request_id;

  -- Close competing pending requests targeting the same physical book.
  update public.borrowing_offers
  set status = 'cancelled', updated_at = now()
  where status = 'pending'
    and request_id in (
      select id from public.borrowing_requests
      where target_book_id = v_book.id
        and id <> v_offer.request_id
        and status in ('searching','has_offer')
    );
  update public.borrowing_requests
  set status = 'closed', closed_at = now(), updated_at = now()
  where target_book_id = v_book.id
    and id <> v_offer.request_id
    and status in ('searching','has_offer');

  insert into public.book_loans(
    request_id,offer_id,book_id,borrower_id,lender_id,start_date,expected_return_date,status
  ) values (
    v_offer.request_id,p_offer_id,v_offer.book_id,v_request.requester_id,v_offer.lender_id,
    v_offer.offered_start_date,v_offer.offered_end_date,'active'
  ) returning id into v_loan_id;

  update public.books
  set status = 'loaned', updated_at = now()
  where id = v_offer.book_id and status = 'available';
  if not found then raise exception 'The offered book is no longer available'; end if;

  insert into public.in_app_notifications(user_id,type,title,body,link)
  values (
    v_offer.lender_id,'borrowing_confirmed','Đề nghị cho mượn đã được xác nhận',
    'Người cần mượn đã đồng ý với thời gian bạn đề nghị.','/app/borrowing'
  );
  return v_loan_id;
end;
$$;
revoke all on function public.accept_borrowing_offer(uuid) from public, anon;
grant execute on function public.accept_borrowing_offer(uuid) to authenticated;

-- 7. Complete return appointments automatically when confirm_loan_return completes the loan.
create or replace function public.confirm_loan_return(p_loan_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_loan public.book_loans%rowtype;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  select * into v_loan
  from public.book_loans
  where id = p_loan_id
  for update;
  if v_loan.id is null then raise exception 'Loan not found'; end if;
  if v_loan.lender_id <> v_actor then raise exception 'Only the lender can confirm receipt'; end if;
  if v_loan.status <> 'awaiting_return_confirmation' then
    raise exception 'Return is not awaiting confirmation';
  end if;

  update public.book_loans
  set status = 'completed', completed_at = now(), updated_at = now()
  where id = p_loan_id;
  update public.borrowing_requests
  set status = 'fulfilled', updated_at = now()
  where id = v_loan.request_id;
  if v_loan.book_id is not null then
    update public.books set status = 'available', updated_at = now()
    where id = v_loan.book_id and owner_id = v_loan.lender_id and status = 'loaned';
  end if;

  update public.book_appointments
  set status = case when status = 'confirmed' then 'completed' else 'cancelled' end,
      updated_at = now()
  where loan_id = p_loan_id
    and status in ('proposed','confirmed','reschedule_requested');

  insert into public.in_app_notifications(user_id,type,title,body,link)
  values (
    v_loan.borrower_id, 'loan_return_confirmed', 'Đã xác nhận nhận lại sách',
    'Người cho mượn đã xác nhận hoàn tất giao dịch.', '/app/borrowing'
  );
end;
$$;
revoke all on function public.confirm_loan_return(uuid) from public, anon;
grant execute on function public.confirm_loan_return(uuid) to authenticated;

-- 8. Fix exchange acceptance book availability count check, competing request rejection, and counteroffer ownership.
create or replace function public.respond_book_exchange(
  p_request_id uuid,
  p_action text,
  p_offered_book_id uuid default null,
  p_message text default null
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_request public.exchange_requests%rowtype;
  v_offered public.books%rowtype;
  v_available_count integer := 0;
  v_expected_count integer := 1;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  select * into v_request
  from public.exchange_requests
  where id = p_request_id
  for update;
  if v_request.id is null then raise exception 'Request not found'; end if;

  if p_action in ('accept','reject','counteroffer') then
    if v_request.status = 'counteroffer' then
      if p_action = 'counteroffer'
        then raise exception 'Only the receiving user can propose another counteroffer'; end if;
      if v_actor <> v_request.requester_id
        then raise exception 'Only the original requester can respond to a counteroffer'; end if;
    elsif v_actor <> v_request.owner_id then
      raise exception 'Only the receiving user can respond';
    end if;
  elsif p_action = 'cancel' then
    if v_actor <> v_request.requester_id
      then raise exception 'Only the requester can cancel'; end if;
  else
    raise exception 'Invalid request action';
  end if;

  if p_action in ('accept','reject') then
    if v_request.status not in ('pending','counteroffer')
      then raise exception 'Offer is no longer active'; end if;
    if p_action = 'accept' then
      v_expected_count := case when v_request.offered_book_id is not null then 2 else 1 end;
      select count(*) into v_available_count
      from (
        select id from public.books
        where id in (v_request.book_id, v_request.offered_book_id)
          and status = 'available'
        for update
      ) locked_books;
      if v_available_count <> v_expected_count then
        raise exception 'One of the books is no longer available';
      end if;
      if exists (
        select 1 from public.exchange_requests
        where id <> v_request.id
          and status = 'accepted'
          and (book_id in (v_request.book_id,v_request.offered_book_id)
            or offered_book_id in (v_request.book_id,v_request.offered_book_id))
      ) then raise exception 'A competing exchange already consumed one of these books'; end if;

      update public.exchange_requests
      set status='accepted', schedule_status='waiting_schedule'
      where id=p_request_id;
      update public.exchange_requests
      set status='rejected'
      where id<>p_request_id
        and status in ('pending','counteroffer')
        and (
          book_id in (v_request.book_id, v_request.offered_book_id)
          or offered_book_id in (v_request.book_id, v_request.offered_book_id)
        );
      insert into public.in_app_notifications(user_id,type,title,body,link)
      values(v_request.requester_id,'exchange_accepted','Đề nghị trao đổi đã được chấp nhận',
             'Hai bên có thể đặt lịch trao đổi.', '/app/requests');
      return 'accepted';
    end if;

    update public.exchange_requests set status='rejected' where id=p_request_id;
    insert into public.in_app_notifications(user_id,type,title,body,link)
    values(v_request.requester_id,'exchange_rejected','Đề nghị trao đổi bị từ chối',
           'Người nhận đã từ chối đề nghị trao đổi.', '/app/requests');
    return 'rejected';
  end if;

  if p_action = 'counteroffer' then
    if v_request.status not in ('pending','counteroffer')
      then raise exception 'Offer is no longer active'; end if;
    if v_request.counteroffer_count >= 3
      then raise exception 'The counteroffer chain has reached its limit'; end if;
    if p_offered_book_id is null
      then raise exception 'Counteroffer requires an offered book'; end if;
    select * into v_offered
    from public.books
    where id=p_offered_book_id and status='available'
    for update;
    if v_offered.id is null then
      raise exception 'Offered book is not available';
    end if;
    if v_offered.exchange_type <> 'exchange' then
      raise exception 'Counteroffer book must be available for exchange';
    end if;
    if v_offered.owner_id = v_request.requester_id then
      update public.exchange_requests
      set status='counteroffer',
          counteroffer_count=counteroffer_count+1,
          offered_book_id=p_offered_book_id
      where id=p_request_id;
    elsif v_offered.owner_id = v_actor then
      update public.exchange_requests
      set status='counteroffer',
          counteroffer_count=counteroffer_count+1,
          book_id=p_offered_book_id
      where id=p_request_id;
    else
      raise exception 'Counteroffer book is not your available exchange book';
    end if;

    update public.exchange_offer_revisions
    set status='cancelled', responded_at=now()
    where exchange_request_id=p_request_id and status='pending';
    insert into public.exchange_offer_revisions(
      exchange_request_id,offered_book_id,proposer_id,message,status
    ) values(
      p_request_id,p_offered_book_id,v_actor,
      nullif(btrim(coalesce(p_message,'')),''),'pending'
    );
    insert into public.in_app_notifications(user_id,type,title,body,link)
    values(v_request.requester_id,'exchange_counteroffer','Nhận đề nghị trao đổi mới',
           'Người nhận đã đề xuất một cuốn sách thay thế.', '/app/requests');
    return 'counteroffer';
  end if;

  if v_request.status not in ('pending','counteroffer')
    then raise exception 'Offer is no longer active'; end if;
  update public.exchange_requests set status='cancelled' where id=p_request_id;
  update public.exchange_offer_revisions
  set status='cancelled', responded_at=now()
  where exchange_request_id=p_request_id and status='pending';
  return 'cancelled';
end;
$$;
revoke all on function public.respond_book_exchange(uuid,text,uuid,text) from public, anon;
grant execute on function public.respond_book_exchange(uuid,text,uuid,text) to authenticated;

-- 9. Complete confirmed exchange appointments when both participants confirm completion.
create or replace function public.update_book_exchange_request(p_request_id uuid,p_action text)
returns text
language plpgsql
security definer
set search_path=pg_catalog,public
as $$
declare
  v_actor uuid:=auth.uid();
  v_request public.exchange_requests%rowtype;
  v_next_status text;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  select * into v_request
  from public.exchange_requests
  where id=p_request_id
  for update;
  if v_request.id is null then raise exception 'Request not found'; end if;
  if p_action='confirm-completion' then
    if v_request.status<>'accepted'
      or v_actor not in (v_request.owner_id,v_request.requester_id)
      then raise exception 'This exchange cannot be completed'; end if;
    if v_actor=v_request.owner_id then
      update public.exchange_requests
      set owner_completed_at=coalesce(owner_completed_at,now())
      where id=p_request_id;
    else
      update public.exchange_requests
      set requester_completed_at=coalesce(requester_completed_at,now())
      where id=p_request_id;
    end if;
    update public.exchange_requests
    set status='completed',completed_at=now()
    where id=p_request_id
      and owner_completed_at is not null
      and requester_completed_at is not null;
    select status into v_next_status
    from public.exchange_requests
    where id=p_request_id;
    if v_next_status='completed' then
      update public.books
      set status='exchanged',updated_at=now()
      where id in (v_request.book_id,v_request.offered_book_id);
      update public.book_appointments
      set status = case when status = 'confirmed' then 'completed' else 'cancelled' end,
          updated_at = now()
      where exchange_request_id = p_request_id
        and status in ('proposed','confirmed','reschedule_requested');
    end if;
    return v_next_status;
  end if;
  raise exception 'Use respond_book_exchange for offer actions';
end;
$$;
revoke all on function public.update_book_exchange_request(uuid,text) from public, anon;
grant execute on function public.update_book_exchange_request(uuid,text) to authenticated;

-- 10. Re-compile search_public_books against the current public_books view shape.
create extension if not exists unaccent;
create or replace function public.search_public_books(
  p_search text default null,
  p_category text default null,
  p_status text default null,
  p_exchange_type text default null,
  p_limit integer default 24,
  p_offset integer default 0
)
returns setof public.public_books
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select b.*
  from public.public_books b
  where (p_category is null or b.category = p_category)
    and (p_status is null or b.status = p_status)
    and (p_exchange_type is null or b.exchange_type = p_exchange_type)
    and (
      p_search is null
      or btrim(p_search) = ''
      or unaccent(lower(coalesce(b.title,''))) like '%' || unaccent(lower(btrim(p_search))) || '%'
      or unaccent(lower(coalesce(b.author,''))) like '%' || unaccent(lower(btrim(p_search))) || '%'
      or unaccent(lower(coalesce(b.category,''))) like '%' || unaccent(lower(btrim(p_search))) || '%'
      or unaccent(lower(coalesce(b.description,''))) like '%' || unaccent(lower(btrim(p_search))) || '%'
    )
  order by b.created_at desc, b.id desc
  limit greatest(1, least(coalesce(p_limit,24),100))
  offset greatest(coalesce(p_offset,0),0);
$$;
revoke all on function public.search_public_books(text,text,text,text,integer,integer) from public, anon;
grant execute on function public.search_public_books(text,text,text,text,integer,integer) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
