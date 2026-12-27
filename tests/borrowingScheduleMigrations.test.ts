import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'

const borrowingLinksSql = readFileSync(
  new URL('../supabase-migration-booki-borrowing-book-links.sql', import.meta.url),
  'utf8',
)
const scheduleSql = readFileSync(
  new URL('../supabase-migration-booki-schedule-history.sql', import.meta.url),
  'utf8',
)
const borrowingCompletionSql = readFileSync(
  new URL('../supabase-migration-book-borrowing-completion.sql', import.meta.url),
  'utf8',
)
const exchangeSchedulingSql = readFileSync(
  new URL('../supabase-migration-book-exchange-scheduling.sql', import.meta.url),
  'utf8',
)
const borrowingLifecycleSql = readFileSync(
  new URL('../supabase-migration-book-borrowing.sql', import.meta.url),
  'utf8',
)
const detailRequestFixSql = readFileSync(
  new URL('../supabase-migration-booki-detail-borrowing-workflow.sql', import.meta.url),
  'utf8',
)
const deploymentGuide = readFileSync(
  new URL('../docs/borrowing-reminders-supabase.md', import.meta.url),
  'utf8',
)

test('borrowing and exchange migrations keep valid function boundaries and signatures', () => {
  const requestFunction = borrowingCompletionSql.match(
    /create or replace function public\.update_borrowing_request\([\s\S]*?as \$\$([\s\S]*?)\$\$;/i,
  )
  assert.ok(requestFunction)
  assert.match(requestFunction[1].trim(), /end;\s*$/i)

  const appointmentArguments = exchangeSchedulingSql.match(
    /create or replace function public\.create_book_appointment\(([\s\S]*?)\)\s+returns uuid/i,
  )
  assert.ok(appointmentArguments)
  assert.doesNotMatch(appointmentArguments[1], /p_(?:exchange_request_id|loan_id|end_at)\s+\w+\s+default\s+null/i)
  assert.match(borrowingCompletionSql, /an active loan prevents this request from being cancelled or closed/i)
  assert.match(borrowingLifecycleSql, /if v_loan\.status <> 'active' then raise exception 'Loan is not active'/)
  assert.match(borrowingLifecycleSql, /set status='cancelled',responded_at=now\(\)\s+where loan_id=p_loan_id and status='pending'/i)
  assert.match(borrowingLifecycleSql, /actual_return_date=\(now\(\) at time zone 'Asia\/Ho_Chi_Minh'\)::date/i)
  const extensionResponse = borrowingLifecycleSql.match(
    /create or replace function public\.respond_loan_extension\([\s\S]*?as \$\$([\s\S]*?)\$\$;/i,
  )
  assert.ok(extensionResponse)
  assert.ok(extensionResponse[1].indexOf('from public.book_loans where id=v_extension.loan_id for update') <
    extensionResponse[1].indexOf('from public.loan_extensions where id=p_extension_id for update'))
})

test('borrowing book links keep offer and acceptance work transactional and participant-scoped', () => {
  assert.match(borrowingLinksSql, /^begin;/)
  assert.match(borrowingLinksSql, /create unique index if not exists book_loans_one_active_loan_per_book/)
  assert.match(borrowingLinksSql, /where id = p_request_id\s+for update/i)
  assert.match(borrowingLinksSql, /where id = p_book_id\s+for update/i)
  assert.match(borrowingLinksSql, /v_book\.owner_id <> v_actor/)
  assert.match(borrowingLinksSql, /revoke all on function public\.create_borrowing_offer\(uuid,text,date,date\)[\s\S]*from public, anon, authenticated/)
  assert.match(borrowingLinksSql, /v_offer\.book_id is null/)
  assert.match(borrowingLinksSql, /if v_request\.requester_id <> v_actor then raise exception 'Only the requester can accept'/)
  assert.match(borrowingLinksSql, /set status = 'rejected', updated_at = now\(\)\s+where request_id = v_offer\.request_id/)
  assert.match(borrowingLinksSql, /insert into public\.book_loans\([\s\S]*?book_id/)
  assert.match(borrowingLinksSql, /set status = 'loaned'/)
  assert.match(borrowingLinksSql, /revoke all on function public\.accept_borrowing_offer\(uuid\) from public, anon/)
  assert.match(borrowingLinksSql, /grant execute on function public\.accept_borrowing_offer\(uuid\) to authenticated/)
  assert.match(borrowingLinksSql, /commit;\s*$/)
})

test('book detail requests only create exchange revisions for exchange listings', () => {
  assert.match(detailRequestFixSql, /create or replace function public\.create_book_exchange_request\([\s\S]*?p_offered_book_id uuid default null/i)
  assert.match(detailRequestFixSql, /if v_requested\.exchange_type = 'exchange' then[\s\S]*?insert into public\.exchange_offer_revisions/i)
  assert.match(detailRequestFixSql, /elsif p_offered_book_id is not null then[\s\S]*?only allowed for exchange listings/i)
  assert.match(detailRequestFixSql, /grant execute on function public\.create_book_exchange_request\(uuid,text,uuid\) to authenticated/i)
})

test('book detail borrowing requests enter the loan workflow and bind offers to the selected book', () => {
  assert.match(detailRequestFixSql, /add column if not exists target_book_id uuid references public\.books\(id\)/i)
  assert.match(detailRequestFixSql, /create unique index if not exists borrowing_requests_one_active_per_target_book/i)
  assert.match(detailRequestFixSql, /create or replace function public\.create_book_borrowing_request\(\s*p_book_id uuid,\s*p_message text\s*\)/i)
  assert.match(detailRequestFixSql, /auth\.uid\(\)[\s\S]*exchange_type in \('share','borrow'\)[\s\S]*for update/i)
  assert.match(detailRequestFixSql, /if v_request_id is not null then return v_request_id/i)
  assert.match(detailRequestFixSql, /'book_borrow_request'/)
  assert.match(detailRequestFixSql, /v_request\.target_book_id is not null and v_request\.target_book_id <> p_book_id/)
  assert.match(detailRequestFixSql, /if v_offer_id is not null then return v_offer_id/i)
  assert.match(detailRequestFixSql, /grant execute on function public\.create_book_borrowing_request\(uuid,text\) to authenticated/i)
})

test('borrowing offer acceptance and responses lock requests before offers', () => {
  const acceptance = detailRequestFixSql.match(
    /create or replace function public\.accept_borrowing_offer\([\s\S]*?as \$\$([\s\S]*?)\$\$;/i,
  )
  const response = detailRequestFixSql.match(
    /create or replace function public\.respond_borrowing_offer\([\s\S]*?as \$\$([\s\S]*?)\$\$;/i,
  )
  assert.ok(acceptance)
  assert.ok(response)
  for (const body of [acceptance[1], response[1]]) {
    const requestLock = body.search(/where id = v_offer\.request_id\s+for update/i)
    const offerLock = body.search(/where id = p_offer_id\s+for update/i)
    assert.ok(requestLock >= 0 && offerLock > requestLock)
  }
  assert.match(acceptance[1], /insert into public\.book_loans/)
  assert.match(acceptance[1], /if v_offer\.status = 'accepted' then[\s\S]*?select id into v_loan_id[\s\S]*?where offer_id = p_offer_id\s+and borrower_id = v_actor[\s\S]*?if v_loan_id is not null then return v_loan_id/i)
  assert.match(acceptance[1], /v_book\.exchange_type not in \('share','borrow'\)/i)
  assert.match(acceptance[1], /set status = 'loaned'/)
})

test('schedule loading does not discard successful sources when one source fails', () => {
  const scheduleSource = readFileSync(
    new URL('../src/pages/SchedulePage.tsx', import.meta.url),
    'utf8',
  )
  assert.match(scheduleSource, /Promise\.allSettled/)
  assert.match(scheduleSource, /setAppointments\(appointmentRows\)/)
  assert.match(scheduleSource, /setExchanges\(exchangeRows\)/)
  assert.match(scheduleSource, /setLoans\(loanRows\)/)
  assert.match(scheduleSource, /Chưa mở được toàn bộ lịch/)
})

test('appointment history, rescheduling and reminders remain private and idempotent', () => {
  assert.match(scheduleSql, /create table if not exists public\.book_appointment_events/)
  assert.match(scheduleSql, /participant_a = auth\.uid\(\) or a\.participant_b = auth\.uid\(\)/)
  assert.match(scheduleSql, /after insert or update of status on public\.book_appointments/)
  assert.match(scheduleSql, /if p_appointment_at is null or p_appointment_at <= now\(\)/)
  assert.match(scheduleSql, /the other participant must respond to the appointment/i)
  assert.match(scheduleSql, /v_current\.status <> 'confirmed'/)
  assert.match(scheduleSql, /set status = 'rescheduled'/)
  assert.match(scheduleSql, /use propose_book_appointment_reschedule with the new time/i)
  assert.match(scheduleSql, /unique \(appointment_id,user_id,reminder_key\)/)
  assert.match(scheduleSql, /public\.process_book_appointment_reminders\(\)/)
  assert.match(scheduleSql, /interval '23 hours 55 minutes'/)
  assert.match(scheduleSql, /grant execute on function public\.process_book_appointment_reminders\(\) to service_role/)
  assert.match(scheduleSql, /where exchange_request_id = p_exchange_request_id\s+and status in \('proposed','confirmed','reschedule_requested'\)/)
  assert.match(scheduleSql, /where loan_id = p_loan_id\s+and status in \('proposed','confirmed','reschedule_requested'\)/)
  assert.match(scheduleSql, /where reschedule_of = v_current\.id\s+and status in \('proposed','confirmed','reschedule_requested'\)/)
  assert.match(scheduleSql, /else 'waiting_schedule'/)
  assert.match(scheduleSql, /another active appointment already exists/i)
})

test('deployment guide includes the ordered schema dependencies for all three workflows', () => {
  const requiredMigrations = [
    'supabase-migration-profile-settings-marketplace.sql',
    'supabase-migration-book-contact-social.sql',
    'supabase-migration-booki-roles-moderation.sql',
    'supabase-migration-book-borrowing.sql',
    'supabase-migration-book-borrowing-completion.sql',
    'supabase-migration-book-exchange-scheduling.sql',
    'supabase-migration-book-cover-storage.sql',
    'supabase-migration-booki-borrowing-book-links.sql',
    'supabase-migration-booki-schedule-history.sql',
    'supabase-migration-booki-detail-borrowing-workflow.sql',
    'supabase-migration-booki-product-completion.sql',
    'supabase-migration-booki-guard.sql',
    'supabase-migration-booki-public-profile-join.sql',
    'supabase-migration-booki-public-books-moderation-visibility.sql',
    'supabase-migration-booki-audit-repairs.sql',
  ]
  let previousPosition = -1
  for (const migration of requiredMigrations) {
    const position = deploymentGuide.indexOf(migration)
    assert.ok(position > previousPosition, `${migration} must be listed in dependency order`)
    previousPosition = position
  }
  assert.match(deploymentGuide, /Deploy lại frontend trên Vercel không cập nhật\s+database/)
  assert.match(deploymentGuide, /to_regprocedure\('public\.create_book_appointment/)
  assert.match(deploymentGuide, /to_regclass\('public\.messages'\)/)
  assert.match(deploymentGuide, /table_name = 'exchange_requests' and column_name = 'completed_at'/)
  assert.match(deploymentGuide, /table_name = 'book_appointments' and column_name = 'reschedule_of'/)
})
