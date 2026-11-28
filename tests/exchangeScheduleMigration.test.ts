import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'

test('exchange scheduling migration is additive and participant scoped', () => {
  const sql = readFileSync(new URL('../supabase-migration-book-exchange-scheduling.sql', import.meta.url), 'utf8')
  assert.match(sql, /create table if not exists public\.exchange_offer_revisions/)
  assert.match(sql, /create table if not exists public\.book_appointments/)
  assert.match(sql, /offered_book_id uuid references public\.books/)
  assert.match(sql, /participant_a = auth\.uid\(\) or participant_b = auth\.uid\(\)/)
  assert.match(sql, /counteroffer_count >= 3/)
  assert.match(sql, /set search_path = pg_catalog, public/)
  assert.match(sql, /update public\.books[\s\S]*status='exchanged'/)
})
