begin;

alter table public.book_appointments
  add column if not exists reschedule_of uuid
    references public.book_appointments(id) on delete set null;

alter table public.book_appointments
  drop constraint if exists book_appointments_status_check;
alter table public.book_appointments
  add constraint book_appointments_status_check
  check (status in (
    'proposed','confirmed','reschedule_requested','rejected','cancelled',
    'completed','expired','rescheduled'
  ));

create index if not exists book_appointments_reschedule_idx
  on public.book_appointments(reschedule_of)
  where reschedule_of is not null;
create index if not exists book_appointments_confirmed_time_idx
  on public.book_appointments(appointment_at)
  where status = 'confirmed';

create table if not exists public.book_appointment_events (
  id bigint generated always as identity primary key,
  appointment_id uuid not null references public.book_appointments(id) on delete cascade,
  actor_id uuid not null references public.profiles(id),
  event_type text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists book_appointment_events_history_idx
  on public.book_appointment_events(appointment_id, created_at desc);
alter table public.book_appointment_events enable row level security;
revoke all on public.book_appointment_events from public, anon, authenticated;
grant select on public.book_appointment_events to authenticated;
drop policy if exists "Appointment participants can read history" on public.book_appointment_events;
create policy "Appointment participants can read history"
  on public.book_appointment_events for select to authenticated
  using (exists (
    select 1 from public.book_appointments a
    where a.id = appointment_id
      and (a.participant_a = auth.uid() or a.participant_b = auth.uid())
  ));

create or replace function public.capture_book_appointment_event()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.book_appointment_events(appointment_id,actor_id,event_type,details,created_at)
    values (
      new.id, coalesce(auth.uid(), new.proposer_id), 'proposed',
      jsonb_build_object('appointment_at',new.appointment_at,'location',new.location),
      coalesce(new.created_at,now())
    );
    return new;
  end if;

  if old.status is distinct from new.status then
    insert into public.book_appointment_events(appointment_id,actor_id,event_type,details)
    values (
      new.id, coalesce(auth.uid(), new.proposer_id), 'status_changed',
      jsonb_build_object('from',old.status,'to',new.status)
    );
  end if;
  return new;
end;
$$;
drop trigger if exists book_appointment_event_history on public.book_appointments;
create trigger book_appointment_event_history
  after insert or update of status on public.book_appointments
  for each row execute function public.capture_book_appointment_event();

create or replace function public.create_book_appointment(
  p_kind text,
  p_exchange_request_id uuid,
  p_loan_id uuid,
  p_appointment_at timestamptz,
  p_end_at timestamptz,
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
  if p_appointment_at is null or p_appointment_at <= now() then
    raise exception 'Appointment must be in the future';
  end if;
  if char_length(btrim(coalesce(p_location,''))) not between 3 and 300 then
    raise exception 'Meeting location must contain 3 to 300 characters';
  end if;
  if char_length(coalesce(p_notes,'')) > 1000 then
    raise exception 'Appointment notes are too long';
  end if;
  if p_end_at is not null and p_end_at < p_appointment_at then
    raise exception 'Invalid appointment end time';
  end if;

  if p_kind = 'exchange' then
    select * into v_request
    from public.exchange_requests
    where id = p_exchange_request_id
    for update;
    if v_request.id is null then raise exception 'Exchange not found'; end if;
    if v_actor not in (v_request.requester_id,v_request.owner_id) then
      raise exception 'Only exchange participants can schedule';
    end if;
    if v_request.status <> 'accepted' then
      raise exception 'Exchange must be accepted before scheduling';
    end if;
    if exists (
      select 1 from public.book_appointments
      where exchange_request_id = p_exchange_request_id
        and status in ('proposed','confirmed','reschedule_requested')
    ) then
      raise exception 'An active appointment already exists';
    end if;

    insert into public.book_appointments(
      kind,exchange_request_id,proposer_id,participant_a,participant_b,
      appointment_at,end_at,location,notes,status
    ) values (
      'exchange',p_exchange_request_id,v_actor,v_request.requester_id,v_request.owner_id,
      p_appointment_at,p_end_at,btrim(p_location),nullif(btrim(coalesce(p_notes,'')),''),
      'proposed'
    ) returning id into v_id;
    update public.exchange_requests
    set schedule_status = 'schedule_proposed'
    where id = p_exchange_request_id;
  elsif p_kind = 'return' then
    select * into v_loan
    from public.book_loans
    where id = p_loan_id
    for update;
    if v_loan.id is null then raise exception 'Loan not found'; end if;
    if v_actor not in (v_loan.borrower_id,v_loan.lender_id) then
      raise exception 'Only loan participants can schedule';
    end if;
    if v_loan.status in ('completed','cancelled') then
      raise exception 'Loan is not active';
    end if;
    if exists (
      select 1 from public.book_appointments
      where loan_id = p_loan_id
        and status in ('proposed','confirmed','reschedule_requested')
    ) then
      raise exception 'An active appointment already exists';
    end if;

    insert into public.book_appointments(
      kind,loan_id,proposer_id,participant_a,participant_b,
      appointment_at,end_at,location,notes,status
    ) values (
      'return',p_loan_id,v_actor,v_loan.borrower_id,v_loan.lender_id,
      p_appointment_at,p_end_at,btrim(p_location),nullif(btrim(coalesce(p_notes,'')),''),
      'proposed'
    ) returning id into v_id;
  else
    raise exception 'Invalid appointment kind';
  end if;

  insert into public.in_app_notifications(user_id,type,title,body,link)
  values (
    case when v_actor = coalesce(v_request.requester_id,v_loan.borrower_id)
      then coalesce(v_request.owner_id,v_loan.lender_id)
      else coalesce(v_request.requester_id,v_loan.borrower_id) end,
    'appointment_proposed','Có lịch hẹn mới',
    'Một lịch hẹn trao đổi hoặc trả sách vừa được đề xuất.','/app/schedule'
  );
  return v_id;
end;
$$;
revoke all on function public.create_book_appointment(text,uuid,uuid,timestamptz,timestamptz,text,text)
  from public, anon;
grant execute on function public.create_book_appointment(text,uuid,uuid,timestamptz,timestamptz,text,text)
  to authenticated;

insert into public.book_appointment_events(appointment_id,actor_id,event_type,details,created_at)
select a.id,a.proposer_id,'existing_appointment',
       jsonb_build_object('status',a.status,'appointment_at',a.appointment_at,'location',a.location),
       a.created_at
from public.book_appointments a
where not exists (
  select 1 from public.book_appointment_events e where e.appointment_id = a.id
);

create or replace function public.propose_book_appointment_reschedule(
  p_appointment_id uuid,
  p_appointment_at timestamptz,
  p_end_at timestamptz,
  p_location text,
  p_notes text default null
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_current public.book_appointments%rowtype;
  v_new_id uuid;
  v_recipient uuid;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  if p_appointment_at is null or p_appointment_at <= now() then
    raise exception 'Appointment must be in the future';
  end if;
  if char_length(btrim(coalesce(p_location,''))) < 3 then
    raise exception 'Meeting location is required';
  end if;
  if p_end_at is not null and p_end_at < p_appointment_at then
    raise exception 'Invalid appointment end time';
  end if;

  select * into v_current
  from public.book_appointments
  where id = p_appointment_id
  for update;
  if v_current.id is null then raise exception 'Appointment not found'; end if;
  if v_actor not in (v_current.participant_a,v_current.participant_b) then
    raise exception 'Only appointment participants can reschedule';
  end if;
  if v_current.status <> 'confirmed' then
    raise exception 'Only a confirmed appointment can be rescheduled';
  end if;
  if exists (
    select 1 from public.book_appointments
    where reschedule_of = v_current.id
      and status in ('proposed','confirmed','reschedule_requested')
  ) then
    raise exception 'A reschedule proposal is already awaiting a response';
  end if;
  if char_length(coalesce(p_notes,'')) > 1000 then
    raise exception 'Appointment notes are too long';
  end if;

  insert into public.book_appointments(
    kind,exchange_request_id,loan_id,reschedule_of,proposer_id,participant_a,participant_b,
    appointment_at,end_at,location,notes,status
  ) values (
    v_current.kind,v_current.exchange_request_id,v_current.loan_id,v_current.id,
    v_actor,v_current.participant_a,v_current.participant_b,
    p_appointment_at,p_end_at,btrim(p_location),nullif(btrim(coalesce(p_notes,'')),''),
    'proposed'
  ) returning id into v_new_id;

  insert into public.book_appointment_events(appointment_id,actor_id,event_type,details)
  values (
    v_current.id,v_actor,'reschedule_proposed',
    jsonb_build_object('replacement_appointment_id',v_new_id)
  );

  v_recipient := case when v_actor = v_current.participant_a
    then v_current.participant_b else v_current.participant_a end;
  insert into public.in_app_notifications(user_id,type,title,body,link)
  values (
    v_recipient,'appointment_reschedule_proposed','Có đề xuất đổi lịch hẹn',
    'Người tham gia đã đề xuất một khung giờ mới. Lịch đã xác nhận hiện tại vẫn được giữ nguyên cho tới khi bạn xác nhận.',
    '/app/schedule'
  );
  return v_new_id;
end;
$$;
revoke all on function public.propose_book_appointment_reschedule(uuid,timestamptz,timestamptz,text,text)
  from public, anon;
grant execute on function public.propose_book_appointment_reschedule(uuid,timestamptz,timestamptz,text,text)
  to authenticated;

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
  v_previous public.book_appointments%rowtype;
  v_request public.exchange_requests%rowtype;
  v_loan public.book_loans%rowtype;
  v_recipient uuid;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  select * into v_appointment
  from public.book_appointments
  where id = p_appointment_id
  for update;
  if v_appointment.id is null then raise exception 'Appointment not found'; end if;
  if v_actor not in (v_appointment.participant_a,v_appointment.participant_b) then
    raise exception 'Only appointment participants can respond';
  end if;

  if p_action = 'confirm' then
    if v_appointment.status not in ('proposed','reschedule_requested') then
      raise exception 'Appointment is no longer awaiting confirmation';
    end if;
    if v_actor = v_appointment.proposer_id then
      raise exception 'The other participant must confirm the appointment';
    end if;
    if v_appointment.kind = 'exchange' then
      select * into v_request
      from public.exchange_requests
      where id = v_appointment.exchange_request_id
      for update;
      if v_request.id is null or v_request.status <> 'accepted' then
        raise exception 'Exchange is no longer awaiting handover';
      end if;
    else
      select * into v_loan
      from public.book_loans
      where id = v_appointment.loan_id
      for update;
      if v_loan.id is null or v_loan.status in ('completed','cancelled') then
        raise exception 'Loan is no longer active';
      end if;
    end if;
    if exists (
      select 1 from public.book_appointments a
      where a.id <> v_appointment.id
        and (v_appointment.reschedule_of is null or a.id <> v_appointment.reschedule_of)
        and a.status in ('proposed','confirmed','reschedule_requested')
        and (
          (v_appointment.kind = 'exchange'
            and a.exchange_request_id = v_appointment.exchange_request_id)
          or
          (v_appointment.kind = 'return'
            and a.loan_id = v_appointment.loan_id)
        )
    ) then
      raise exception 'Another active appointment already exists';
    end if;
    if v_appointment.reschedule_of is not null then
      select * into v_previous
      from public.book_appointments
      where id = v_appointment.reschedule_of
      for update;
      if v_previous.id is null or v_previous.status <> 'confirmed' then
        raise exception 'The confirmed appointment changed; refresh and try again';
      end if;
      update public.book_appointments
      set status = 'rescheduled', updated_at = now()
      where id = v_previous.id;
    end if;
    update public.book_appointments
    set status = 'confirmed', confirmed_by = v_actor, confirmed_at = now(), updated_at = now()
    where id = p_appointment_id;
    if v_appointment.kind = 'exchange' then
      update public.exchange_requests set schedule_status = 'schedule_confirmed'
      where id = v_appointment.exchange_request_id;
    end if;
  elsif p_action = 'reject' then
    if v_appointment.status not in ('proposed','reschedule_requested') then
      raise exception 'Appointment is no longer awaiting a response';
    end if;
    if v_actor = v_appointment.proposer_id then
      raise exception 'The other participant must respond to the appointment';
    end if;
    update public.book_appointments
    set status = 'rejected', updated_at = now()
    where id = p_appointment_id;
  elsif p_action = 'cancel' then
    if v_appointment.status not in ('proposed','confirmed','reschedule_requested') then
      raise exception 'Appointment can no longer be cancelled';
    end if;
    update public.book_appointments
    set status = 'cancelled', updated_at = now()
    where id = p_appointment_id;
  elsif p_action = 'reschedule' then
    raise exception 'Use propose_book_appointment_reschedule with the new time';
  else
    raise exception 'Invalid appointment action';
  end if;

  if v_appointment.kind = 'exchange' and p_action in ('reject','cancel') then
    update public.exchange_requests x
    set schedule_status = case
      when exists (
        select 1 from public.book_appointments a
        where a.exchange_request_id = v_appointment.exchange_request_id
          and a.status = 'confirmed'
      ) then 'schedule_confirmed'
      when exists (
        select 1 from public.book_appointments a
        where a.exchange_request_id = v_appointment.exchange_request_id
          and a.status in ('proposed','reschedule_requested')
      ) then 'schedule_proposed'
      else 'waiting_schedule'
    end
    where x.id = v_appointment.exchange_request_id;
  end if;

  v_recipient := case when v_actor = v_appointment.participant_a
    then v_appointment.participant_b else v_appointment.participant_a end;
  insert into public.in_app_notifications(user_id,type,title,body,link)
  values (
    v_recipient,'appointment_updated','Lịch hẹn đã được cập nhật',
    'Một lịch hẹn trao đổi hoặc trả sách vừa thay đổi trạng thái.',
    '/app/schedule'
  );
  return p_action;
end;
$$;
revoke all on function public.respond_book_appointment(uuid,text) from public, anon;
grant execute on function public.respond_book_appointment(uuid,text) to authenticated;

create table if not exists public.appointment_reminder_deliveries (
  id bigint generated always as identity primary key,
  appointment_id uuid not null references public.book_appointments(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  reminder_key text not null check (reminder_key in ('meeting_1_day','meeting_1_hour')),
  delivered_at timestamptz not null default now(),
  unique (appointment_id,user_id,reminder_key)
);
alter table public.appointment_reminder_deliveries enable row level security;
revoke all on public.appointment_reminder_deliveries from public, anon, authenticated;

create or replace function public.process_book_appointment_reminders()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_appointment record;
  v_user_id uuid;
  v_reminder_key text;
  v_title text;
  v_rows integer;
  v_processed integer := 0;
begin
  for v_appointment in
    select a.id,a.kind,a.appointment_at,a.location,a.participant_a,a.participant_b,
           r.book_title
    from public.book_appointments a
    left join lateral (
      select b.title as book_title
      from public.book_loans l
      join public.borrowing_requests b on b.id = l.request_id
      where l.id = a.loan_id
      union all
      select b.title as book_title
      from public.exchange_requests x
      join public.books b on b.id = x.book_id
      where x.id = a.exchange_request_id
      limit 1
    ) r on true
    where a.status = 'confirmed'
      and (
        a.appointment_at between now() + interval '23 hours 55 minutes' and now() + interval '24 hours'
        or a.appointment_at between now() + interval '55 minutes' and now() + interval '1 hour'
      )
  loop
    v_reminder_key := case
      when v_appointment.appointment_at <= now() + interval '1 hour' then 'meeting_1_hour'
      else 'meeting_1_day'
    end;
    v_title := case when v_reminder_key = 'meeting_1_hour'
      then 'Lịch hẹn sau 1 giờ nữa' else 'Lịch hẹn vào ngày mai' end;

    foreach v_user_id in array array[v_appointment.participant_a,v_appointment.participant_b]
    loop
      insert into public.appointment_reminder_deliveries(appointment_id,user_id,reminder_key)
      values (v_appointment.id,v_user_id,v_reminder_key)
      on conflict (appointment_id,user_id,reminder_key) do nothing;
      get diagnostics v_rows = row_count;
      if v_rows = 1 then
        insert into public.in_app_notifications(user_id,type,title,body,link)
        values (
          v_user_id,'appointment_reminder',v_title,
          format('%s lúc %s · %s',coalesce(v_appointment.book_title,'Lịch trao đổi/trả sách'),
            to_char(v_appointment.appointment_at at time zone 'Asia/Ho_Chi_Minh','HH24:MI DD/MM'),
            v_appointment.location),
          '/app/schedule'
        );
        v_processed := v_processed + 1;
      end if;
    end loop;
  end loop;
  return v_processed;
end;
$$;
revoke all on function public.process_book_appointment_reminders() from public, anon, authenticated;
grant execute on function public.process_book_appointment_reminders() to service_role;

commit;
