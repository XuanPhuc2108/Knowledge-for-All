begin;

alter table public.exchange_requests
  add column if not exists offered_book_id uuid references public.books(id),
  add column if not exists schedule_status text not null default 'waiting_schedule',
  add column if not exists counteroffer_count integer not null default 0;

alter table public.exchange_requests
  drop constraint if exists exchange_requests_status_check;
alter table public.exchange_requests
  add constraint exchange_requests_status_check
  check (status in (
    'pending','counteroffer','accepted','rejected','cancelled','expired','completed'
  ));

create table if not exists public.exchange_offer_revisions (
  id uuid primary key default gen_random_uuid(),
  exchange_request_id uuid not null references public.exchange_requests(id) on delete cascade,
  offered_book_id uuid not null references public.books(id),
  proposer_id uuid not null references public.profiles(id),
  message text check (message is null or char_length(message) <= 1000),
  status text not null default 'pending'
    check (status in ('pending','accepted','rejected','cancelled','expired')),
  created_at timestamptz not null default now(),
  responded_at timestamptz
);

create table if not exists public.book_appointments (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('exchange','return')),
  exchange_request_id uuid references public.exchange_requests(id) on delete cascade,
  loan_id uuid references public.book_loans(id) on delete cascade,
  proposer_id uuid not null references public.profiles(id),
  participant_a uuid not null references public.profiles(id),
  participant_b uuid not null references public.profiles(id),
  appointment_at timestamptz not null,
  end_at timestamptz,
  location text not null,
  notes text,
  status text not null default 'proposed'
    check (status in ('proposed','confirmed','reschedule_requested','rejected','cancelled','completed','expired')),
  confirmed_by uuid references public.profiles(id),
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_at is null or end_at >= appointment_at),
  check (
    (kind = 'exchange' and exchange_request_id is not null and loan_id is null)
    or (kind = 'return' and loan_id is not null and exchange_request_id is null)
  )
);

create index if not exists exchange_offer_revisions_request_idx
  on public.exchange_offer_revisions(exchange_request_id, created_at desc);
create index if not exists book_appointments_participants_idx
  on public.book_appointments(participant_a, participant_b, appointment_at);
create index if not exists book_appointments_exchange_idx
  on public.book_appointments(exchange_request_id, status, appointment_at);
create index if not exists book_appointments_loan_idx
  on public.book_appointments(loan_id, status, appointment_at);

alter table public.exchange_offer_revisions enable row level security;
alter table public.book_appointments enable row level security;

revoke all on public.exchange_offer_revisions, public.book_appointments
  from public, anon, authenticated;

drop policy if exists "Exchange revision participants can read" on public.exchange_offer_revisions;
create policy "Exchange revision participants can read"
  on public.exchange_offer_revisions for select to authenticated
  using (exists (
    select 1 from public.exchange_requests r
    where r.id = exchange_request_id
      and (r.requester_id = auth.uid() or r.owner_id = auth.uid())
  ));

drop policy if exists "Appointment participants can read" on public.book_appointments;
create policy "Appointment participants can read"
  on public.book_appointments for select to authenticated
  using (participant_a = auth.uid() or participant_b = auth.uid());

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

  insert into public.exchange_offer_revisions (
    exchange_request_id, offered_book_id, proposer_id, message, status
  ) values (
    v_request_id, p_offered_book_id, v_actor, btrim(p_message), 'pending'
  );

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
  values (v_requested.owner_id,'exchange_offer','Có đề nghị trao đổi mới',
          'Một thành viên muốn trao đổi sách với bạn.', '/app/requests');

  return query select v_request_id, v_chat_id, v_requested.owner_id;
end;
$$;
revoke all on function public.create_book_exchange_request(uuid,text,uuid) from public, anon;
grant execute on function public.create_book_exchange_request(uuid,text,uuid) to authenticated;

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
      perform 1 from public.books
      where id in (v_request.book_id, v_request.offered_book_id)
        and status = 'available'
      for update;
      if not found then raise exception 'One of the books is no longer available'; end if;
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
      where book_id=v_request.book_id
        and id<>p_request_id
        and status in ('pending','counteroffer');
      insert into public.in_app_notifications(user_id,type,title,body,link)
      values(v_request.requester_id,'exchange_accepted','Đề nghị trao đổi đã được chấp nhận',
             'Hai bên có thể đặt lịch trao đổi.', '/app/requests');
      return 'accepted';
    end;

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
    where id=p_offered_book_id and status='available' and owner_id=v_actor
    for update;
    if v_offered.id is null
      then raise exception 'Counteroffer book is not your available exchange book'; end if;
    if v_offered.exchange_type <> 'exchange'
      then raise exception 'Counteroffer book must be available for exchange'; end if;

    update public.exchange_requests
    set status='counteroffer',
        counteroffer_count=counteroffer_count+1,
        offered_book_id=p_offered_book_id
    where id=p_request_id;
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
    end if;
    return v_next_status;
  end if;
  raise exception 'Use respond_book_exchange for offer actions';
end;
$$;
revoke all on function public.update_book_exchange_request(uuid,text) from public, anon;
grant execute on function public.update_book_exchange_request(uuid,text) to authenticated;

create or replace function public.create_book_appointment(
  p_kind text,
  p_exchange_request_id uuid default null,
  p_loan_id uuid default null,
  p_appointment_at timestamptz,
  p_end_at timestamptz default null,
  p_location text,
  p_notes text default null
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_request public.exchange_requests%rowtype;
  v_loan public.book_loans%rowtype;
  v_id uuid;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  if char_length(btrim(coalesce(p_location,''))) < 3
    then raise exception 'Meeting location is required'; end if;

  if p_kind='exchange' then
    select * into v_request
    from public.exchange_requests
    where id=p_exchange_request_id
    for update;
    if v_request.id is null
      then raise exception 'Exchange not found'; end if;
    if v_actor not in (v_request.requester_id,v_request.owner_id)
      then raise exception 'Only exchange participants can schedule'; end if;
    if v_request.status<> 'accepted'
      then raise exception 'Exchange must be accepted before scheduling'; end if;

    insert into public.book_appointments(
      kind,exchange_request_id,proposer_id,participant_a,participant_b,
      appointment_at,end_at,location,notes,status
    ) values(
      'exchange',p_exchange_request_id,v_actor,v_request.requester_id,v_request.owner_id,
      p_appointment_at,p_end_at,btrim(p_location),nullif(btrim(coalesce(p_notes,'')),''),
      'proposed'
    ) returning id into v_id;
    update public.exchange_requests set schedule_status='schedule_proposed'
      where id=p_exchange_request_id;
  elsif p_kind='return' then
    select * into v_loan
    from public.book_loans
    where id=p_loan_id
    for update;
    if v_loan.id is null then raise exception 'Loan not found'; end if;
    if v_actor not in (v_loan.borrower_id,v_loan.lender_id)
      then raise exception 'Only loan participants can schedule'; end if;
    if v_loan.status='completed' or v_loan.status='cancelled'
      then raise exception 'Loan is not active'; end if;
    insert into public.book_appointments(
      kind,loan_id,proposer_id,participant_a,participant_b,
      appointment_at,end_at,location,notes,status
    ) values(
      'return',p_loan_id,v_actor,v_loan.borrower_id,v_loan.lender_id,
      p_appointment_at,p_end_at,btrim(p_location),nullif(btrim(coalesce(p_notes,'')),''),
      'proposed'
    ) returning id into v_id;
  else
    raise exception 'Invalid appointment kind';
  end if;

  insert into public.in_app_notifications(user_id,type,title,body,link)
  values(
    case when v_actor = coalesce(v_request.requester_id,v_loan.borrower_id)
      then coalesce(v_request.owner_id,v_loan.lender_id)
      else coalesce(v_request.requester_id,v_loan.borrower_id) end,
    'appointment_proposed','Có lịch hẹn mới','Một lịch hẹn trao đổi hoặc trả sách vừa được đề xuất.',
    '/app/schedule'
  );
  return v_id;
end;
$$;
revoke all on function public.create_book_appointment(text,uuid,uuid,timestamptz,timestamptz,text,text) from public, anon;
grant execute on function public.create_book_appointment(text,uuid,uuid,timestamptz,timestamptz,text,text) to authenticated;

create or replace function public.respond_book_appointment(
  p_appointment_id uuid,
  p_action text
) returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_appointment public.book_appointments%rowtype;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  select * into v_appointment
  from public.book_appointments
  where id=p_appointment_id
  for update;
  if v_appointment.id is null then raise exception 'Appointment not found'; end if;
  if v_actor not in (v_appointment.participant_a,v_appointment.participant_b)
    then raise exception 'Only appointment participants can respond'; end if;
  if v_appointment.status not in ('proposed','reschedule_requested')
    then raise exception 'Appointment is no longer active'; end if;

  if p_action='confirm' then
    update public.book_appointments
    set status='confirmed',confirmed_by=v_actor,confirmed_at=now(),updated_at=now()
    where id=p_appointment_id;
    if v_appointment.kind='exchange' then
      update public.exchange_requests set schedule_status='schedule_confirmed'
      where id=v_appointment.exchange_request_id;
    end if;
  elsif p_action='reject' or p_action='cancel' then
    update public.book_appointments
    set status=p_action,updated_at=now()
    where id=p_appointment_id;
  elsif p_action='reschedule' then
    update public.book_appointments
    set status='reschedule_requested',updated_at=now()
    where id=p_appointment_id;
  else
    raise exception 'Invalid appointment action';
  end if;

  insert into public.in_app_notifications(user_id,type,title,body,link)
  values(
    case when v_actor=v_appointment.participant_a
      then v_appointment.participant_b else v_appointment.participant_a end,
    'appointment_updated','Lịch hẹn đã được cập nhật',
    'Một lịch hẹn trao đổi hoặc trả sách vừa thay đổi trạng thái.',
    '/app/schedule'
  );
  return p_action;
end;
$$;
revoke all on function public.respond_book_appointment(uuid,text) from public, anon;
grant execute on function public.respond_book_appointment(uuid,text) to authenticated;

commit;
