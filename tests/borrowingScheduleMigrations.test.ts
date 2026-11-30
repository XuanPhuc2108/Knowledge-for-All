import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'

const borrowingSql = readFileSync(
  new URL('../supabase-migration-booki-borrowing-book-links.sql', import.meta.url),
  'utf8',
)
const scheduleSql = readFileSync(
  new URL('../supabase-migration-booki-schedule-history.sql', import.meta.url),
  'utf8',
)

test('borrowing book links keep offer and acceptance work transactional and participant-scoped', () => {
  assert.match(borrowingSql, /^begin;/)
  assert.match(borrowingSql, /create unique index if not exists book_loans_one_active_loan_per_book/)
  assert.match(borrowingSql, /where id = p_request_id\s+for update/i)
  assert.match(borrowingSql, /where id = p_book_id\s+for update/i)
  assert.match(borrowingSql, /v_book\.owner_id <> v_actor/)
  assert.match(borrowingSql, /revoke all on function public\.create_borrowing_offer\(uuid,text,date,date\)[\s\S]*from public, anon, authenticated/)
  assert.match(borrowingSql, /v_offer\.book_id is null/)
  assert.match(borrowingSql, /if v_request\.requester_id <> v_actor then raise exception 'Only the requester can accept'/)
  assert.match(borrowingSql, /set status = 'rejected', updated_at = now\(\)\s+where request_id = v_offer\.request_id/)
  assert.match(borrowingSql, /insert into public\.book_loans\([\s\S]*?book_id/)
  assert.match(borrowingSql, /set status = 'loaned'/)
  assert.match(borrowingSql, /revoke all on function public\.accept_borrowing_offer\(uuid\) from public, anon/)
  assert.match(borrowingSql, /grant execute on function public\.accept_borrowing_offer\(uuid\) to authenticated/)
  assert.match(borrowingSql, /commit;\s*$/)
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
})
