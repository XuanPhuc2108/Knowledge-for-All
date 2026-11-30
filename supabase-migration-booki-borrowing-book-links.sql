begin;

alter table public.borrowing_offers
  add column if not exists book_id uuid references public.books(id) on delete set null;

alter table public.book_loans
  add column if not exists book_id uuid references public.books(id) on delete set null;

create index if not exists borrowing_offers_book_status_idx
  on public.borrowing_offers(book_id, status);
create index if not exists book_loans_active_due_date_idx
  on public.book_loans(expected_return_date)
  where status = 'active';
create unique index if not exists book_loans_one_active_loan_per_book
  on public.book_loans(book_id)
  where book_id is not null and status in ('active','awaiting_return_confirmation');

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
  if exists (
    select 1 from public.borrowing_offers
    where request_id = p_request_id and lender_id = v_actor and status in ('pending','accepted')
  ) then raise exception 'An active offer already exists'; end if;

  insert into public.borrowing_offers(
    request_id, lender_id, book_id, message, offered_start_date, offered_end_date
  ) values (
    p_request_id, v_actor, p_book_id, nullif(btrim(coalesce(p_message,'')), ''),
    p_start_date, p_end_date
  ) returning id into v_offer_id;

  update public.borrowing_requests
  set status = 'has_offer', updated_at = now()
  where id = p_request_id;

  insert into public.in_app_notifications(user_id,type,title,body,link)
  values (
    v_request.requester_id, 'borrowing_offer', 'Có người muốn cho bạn mượn sách',
    format('Bạn vừa nhận đề nghị cho mượn cuốn "%s".', v_book.title), '/app/borrowing'
  );
  return v_offer_id;
end;
$$;
revoke all on function public.create_borrowing_offer_for_book(uuid,uuid,text,date,date) from public, anon;
grant execute on function public.create_borrowing_offer_for_book(uuid,uuid,text,date,date) to authenticated;

revoke all on function public.create_borrowing_offer(uuid,text,date,date)
  from public, anon, authenticated;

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
  where id = p_offer_id
  for update;
  if v_offer.id is null then raise exception 'Offer not found'; end if;

  select * into v_request
  from public.borrowing_requests
  where id = v_offer.request_id
  for update;
  if v_request.requester_id <> v_actor then raise exception 'Only the requester can accept'; end if;
  if v_offer.status <> 'pending' or v_request.status not in ('searching','has_offer') then
    raise exception 'Offer cannot be accepted';
  end if;
  if v_offer.book_id is null then
    raise exception 'This legacy offer has no specific book attached';
  end if;
  if exists (
    select 1 from public.book_loans
    where request_id = v_offer.request_id and status in ('active','awaiting_return_confirmation')
  ) then raise exception 'An active loan already exists'; end if;

  select * into v_book
  from public.books
  where id = v_offer.book_id
  for update;
  if v_book.id is null or v_book.owner_id <> v_offer.lender_id then
    raise exception 'The offered book is no longer available';
  end if;
  if v_book.status <> 'available' then raise exception 'The offered book is no longer available'; end if;

  insert into public.in_app_notifications(user_id,type,title,body,link)
  select lender_id, 'borrowing_offer_not_selected', 'Đề nghị cho mượn đã khép lại',
         'Người cần mượn đã chọn một đề nghị khác.', '/app/borrowing'
  from public.borrowing_offers
  where request_id = v_offer.request_id and id <> p_offer_id and status = 'pending';

  update public.borrowing_offers
  set status = 'rejected', updated_at = now()
  where request_id = v_offer.request_id and id <> p_offer_id and status = 'pending';
  update public.borrowing_offers
  set status = 'accepted', updated_at = now()
  where id = p_offer_id;
  update public.borrowing_requests
  set status = 'confirmed', updated_at = now()
  where id = v_offer.request_id;

  insert into public.book_loans(
    request_id, offer_id, book_id, borrower_id, lender_id, start_date, expected_return_date, status
  ) values (
    v_offer.request_id, p_offer_id, v_offer.book_id, v_request.requester_id, v_offer.lender_id,
    v_offer.offered_start_date, v_offer.offered_end_date, 'active'
  ) returning id into v_loan_id;

  update public.books set status = 'loaned', updated_at = now() where id = v_offer.book_id;

  insert into public.in_app_notifications(user_id,type,title,body,link)
  values (
    v_offer.lender_id, 'borrowing_confirmed', 'Đề nghị cho mượn đã được xác nhận',
    'Người cần mượn đã đồng ý với đề nghị của bạn.', '/app/borrowing'
  );
  return v_loan_id;
end;
$$;
revoke all on function public.accept_borrowing_offer(uuid) from public, anon;
grant execute on function public.accept_borrowing_offer(uuid) to authenticated;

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

  insert into public.in_app_notifications(user_id,type,title,body,link)
  values (
    v_loan.borrower_id, 'loan_return_confirmed', 'Đã xác nhận nhận lại sách',
    'Người cho mượn đã xác nhận hoàn tất giao dịch.', '/app/borrowing'
  );
end;
$$;
revoke all on function public.confirm_loan_return(uuid) from public, anon;
grant execute on function public.confirm_loan_return(uuid) to authenticated;

commit;
