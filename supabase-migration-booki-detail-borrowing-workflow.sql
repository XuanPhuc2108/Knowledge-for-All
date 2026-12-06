-- Apply after the borrowing core, borrowing completion, book-link, and exchange-scheduling migrations.
begin;

alter table public.borrowing_requests
  add column if not exists target_book_id uuid references public.books(id) on delete set null;

create unique index if not exists borrowing_requests_one_active_per_target_book
  on public.borrowing_requests(target_book_id)
  where target_book_id is not null and status in ('searching','has_offer','confirmed');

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
      and status in ('searching','has_offer','confirmed')
  ) then raise exception 'A borrowing request for this book is already active'; end if;

  insert into public.borrowing_requests(
    requester_id,title,author,cover_image_url,description,notes,target_book_id
  ) values (
    v_actor,v_book.title,v_book.author,v_book.image_urls[1],
    nullif(btrim(coalesce(v_book.description,'')),''),btrim(p_message),v_book.id
  ) returning id into v_request_id;

  insert into public.in_app_notifications(user_id,type,title,body,link)
  values (
    v_book.owner_id,'book_borrow_request','Có người muốn mượn sách của bạn',
    format('Một thành viên muốn mượn cuốn "%s". Hãy gửi đề nghị kèm thời hạn cho mượn.',v_book.title),
    '/app/borrowing'
  );
  return v_request_id;
end;
$$;
revoke all on function public.create_book_borrowing_request(uuid,text) from public, anon;
grant execute on function public.create_book_borrowing_request(uuid,text) to authenticated;

create or replace function public.create_borrowing_offer_for_book(
  p_request_id uuid,
  p_book_id uuid,
  p_message text,
  p_start_date date,
  p_end_date date
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_request public.borrowing_requests%rowtype;
  v_book public.books%rowtype;
  v_offer_id uuid;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  if p_start_date is null or p_end_date is null or p_end_date < p_start_date then
    raise exception 'Invalid offered period';
  end if;
  if p_start_date < (now() at time zone 'Asia/Ho_Chi_Minh')::date then
    raise exception 'Offer start date cannot be in the past';
  end if;

  select * into v_request
  from public.borrowing_requests
  where id = p_request_id
  for update;
  if v_request.id is null then raise exception 'Request not found'; end if;
  if v_request.requester_id = v_actor then raise exception 'Cannot offer to your own request'; end if;
  if v_request.status not in ('searching','has_offer') then raise exception 'Request is not open'; end if;

  select * into v_book
  from public.books
  where id = p_book_id
  for update;
  if v_book.id is null then raise exception 'Book not found'; end if;
  if v_book.owner_id <> v_actor then raise exception 'Only the book owner can make this offer'; end if;
  if v_book.status <> 'available' or v_book.exchange_type not in ('share','borrow') then
    raise exception 'This book is not available for lending';
  end if;
  if v_request.target_book_id is not null and v_request.target_book_id <> p_book_id then
    raise exception 'This request is for a different book';
  end if;
  select id into v_offer_id
  from public.borrowing_offers
  where request_id = p_request_id
    and lender_id = v_actor
    and book_id = p_book_id
    and status in ('pending','accepted')
  limit 1;
  if v_offer_id is not null then return v_offer_id; end if;
  if exists (
    select 1 from public.borrowing_offers
    where request_id = p_request_id and lender_id = v_actor and status in ('pending','accepted')
  ) then raise exception 'An active offer already exists'; end if;

  insert into public.borrowing_offers(
    request_id,lender_id,book_id,message,offered_start_date,offered_end_date
  ) values (
    p_request_id,v_actor,p_book_id,nullif(btrim(coalesce(p_message,'')), ''),
    p_start_date,p_end_date
  ) returning id into v_offer_id;

  update public.borrowing_requests
  set status = 'has_offer', updated_at = now()
  where id = p_request_id;

  insert into public.in_app_notifications(user_id,type,title,body,link)
  values (
    v_request.requester_id,'borrowing_offer','Có người muốn cho bạn mượn sách',
    format('Bạn vừa nhận đề nghị cho mượn cuốn "%s".',v_book.title),'/app/borrowing'
  );
  return v_offer_id;
end;
$$;
revoke all on function public.create_borrowing_offer_for_book(uuid,uuid,text,date,date)
  from public, anon;
grant execute on function public.create_borrowing_offer_for_book(uuid,uuid,text,date,date)
  to authenticated;

create or replace function public.respond_borrowing_offer(p_offer_id uuid,p_action text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_offer public.borrowing_offers%rowtype;
  v_request public.borrowing_requests%rowtype;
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

  if p_action = 'withdraw' then
    if v_offer.lender_id <> v_actor then raise exception 'Only the lender can withdraw this offer'; end if;
    if v_offer.status <> 'pending' then raise exception 'Only a pending offer can be withdrawn'; end if;
    update public.borrowing_offers
    set status = 'withdrawn', updated_at = now()
    where id = p_offer_id;
    if not exists (
      select 1 from public.borrowing_offers
      where request_id = v_offer.request_id and status = 'pending'
    ) then
      update public.borrowing_requests
      set status = case when exists (
        select 1 from public.book_loans
        where request_id = v_offer.request_id
          and status in ('active','awaiting_return_confirmation','completed')
      ) then 'confirmed' else 'searching' end,
      updated_at = now()
      where id = v_offer.request_id;
    end if;
  elsif p_action = 'reject' then
    if v_request.requester_id <> v_actor then raise exception 'Only the requester can reject this offer'; end if;
    if v_offer.status <> 'pending' then raise exception 'Only a pending offer can be rejected'; end if;
    update public.borrowing_offers
    set status = 'rejected', updated_at = now()
    where id = p_offer_id;
    if not exists (
      select 1 from public.borrowing_offers
      where request_id = v_offer.request_id and status = 'pending'
    ) then
      update public.borrowing_requests
      set status = 'searching', updated_at = now()
      where id = v_offer.request_id;
    end if;
  else
    raise exception 'Invalid offer action';
  end if;

  insert into public.in_app_notifications(user_id,type,title,body,link)
  values (
    case when p_action = 'withdraw' then v_request.requester_id else v_offer.lender_id end,
    case when p_action = 'withdraw' then 'borrowing_offer_withdrawn' else 'borrowing_offer_rejected' end,
    case when p_action = 'withdraw' then 'Đề nghị cho mượn đã được rút' else 'Đề nghị cho mượn đã bị từ chối' end,
    'Trạng thái đề nghị đã được cập nhật.',
    '/app/borrowing'
  );
end;
$$;
revoke all on function public.respond_borrowing_offer(uuid,text)
  from public, anon, authenticated;
grant execute on function public.respond_borrowing_offer(uuid,text)
  to authenticated;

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
revoke all on function public.accept_borrowing_offer(uuid)
  from public, anon, authenticated;
grant execute on function public.accept_borrowing_offer(uuid)
  to authenticated;

create or replace function public.create_book_exchange_request(
  p_book_id uuid,
  p_message text,
  p_offered_book_id uuid default null
)
returns table (request_id uuid, chat_id uuid, owner_id uuid)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_requested public.books%rowtype;
  v_offered public.books%rowtype;
  v_request_id uuid;
  v_chat_id uuid;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  if char_length(btrim(coalesce(p_message,''))) < 10 or char_length(p_message) > 1000
    then raise exception 'Message must contain 10 to 1000 characters'; end if;

  select * into v_requested
  from public.books
  where id = p_book_id and status = 'available'
  for update;
  if v_requested.id is null then raise exception 'Book is not available'; end if;
  if v_requested.owner_id = v_actor then raise exception 'Cannot request your own book'; end if;

  if v_requested.exchange_type = 'exchange' then
    if p_offered_book_id is null then raise exception 'An offered book is required for exchange'; end if;
    select * into v_offered
    from public.books
    where id = p_offered_book_id and status = 'available'
    for update;
    if v_offered.id is null then raise exception 'Offered book is not available'; end if;
    if v_offered.owner_id <> v_actor then raise exception 'Only your own available books can be offered'; end if;
    if v_offered.exchange_type <> 'exchange' then raise exception 'The offered book must be available for exchange'; end if;
  elsif p_offered_book_id is not null then
    raise exception 'An offered book is only allowed for exchange listings';
  end if;

  if exists (
    select 1 from public.exchange_requests
    where book_id = p_book_id
      and requester_id = v_actor
      and status in ('pending','counteroffer','accepted')
  ) then raise exception 'An active request already exists for this book'; end if;
  if exists (
    select 1 from public.exchange_requests
    where book_id = p_book_id
      and status = 'accepted'
  ) then raise exception 'This book already has an active accepted request'; end if;
  if exists (
    select 1 from public.exchange_requests
    where p_offered_book_id is not null
      and offered_book_id = p_offered_book_id
      and status in ('pending','counteroffer','accepted')
  ) then raise exception 'The offered book is already committed to another active exchange'; end if;

  insert into public.exchange_requests (
    book_id, offered_book_id, requester_id, owner_id, message, status, schedule_status
  ) values (
    p_book_id, p_offered_book_id, v_actor, v_requested.owner_id, btrim(p_message),
    'pending', 'waiting_schedule'
  ) returning id into v_request_id;

  if v_requested.exchange_type = 'exchange' then
    insert into public.exchange_offer_revisions (
      exchange_request_id, offered_book_id, proposer_id, message, status
    ) values (
      v_request_id, p_offered_book_id, v_actor, btrim(p_message), 'pending'
    );
  end if;

  insert into public.chats (book_id, owner_id, requester_id)
  values (p_book_id, v_requested.owner_id, v_actor)
  on conflict (book_id, owner_id, requester_id) do nothing
  returning id into v_chat_id;
  if v_chat_id is null then
    select id into v_chat_id
    from public.chats
    where book_id = p_book_id
      and owner_id = v_requested.owner_id
      and requester_id = v_actor;
  end if;

  insert into public.in_app_notifications (user_id,type,title,body,link)
  values (
    v_requested.owner_id,
    case when v_requested.exchange_type = 'exchange' then 'exchange_offer' else 'book_request' end,
    case when v_requested.exchange_type = 'exchange' then 'Có đề nghị trao đổi mới' else 'Có lời đề nghị về sách của bạn' end,
    case when v_requested.exchange_type = 'exchange'
      then 'Một thành viên muốn trao đổi sách với bạn.'
      else format('Một thành viên muốn kết nối về cuốn "%s".', v_requested.title)
    end,
    '/app/requests'
  );

  return query select v_request_id, v_chat_id, v_requested.owner_id;
end;
$$;
revoke all on function public.create_book_exchange_request(uuid,text,uuid) from public, anon;
grant execute on function public.create_book_exchange_request(uuid,text,uuid) to authenticated;

commit;
