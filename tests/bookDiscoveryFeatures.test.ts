import assert from 'node:assert/strict'
import test from 'node:test'
import { rankSimilarBooks } from '../src/lib/relatedBooks.ts'
import {
  buildSavedSearchLabel,
  hasSavableFilters,
  loadSavedSearches,
  markSavedSearchChecked,
  removeSavedSearch,
  saveSearchPreset,
} from '../src/lib/savedSearches.ts'
import type { Book } from '../src/types/book.ts'

function createMemoryStorage() {
  const store = new Map<string, string>()
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) },
    removeItem: (key: string) => { store.delete(key) },
  }
}

test('savedSearches saves, deduplicates, marks checked, and removes presets', () => {
  Object.defineProperty(globalThis, 'localStorage', { value: createMemoryStorage(), configurable: true })
  const filters = { query: 'Đắc Nhân Tâm', category: 'Kỹ năng', exchangeType: 'borrow' as const, status: 'available' as const }
  assert.equal(hasSavableFilters(filters), true)
  assert.equal(buildSavedSearchLabel(filters), '“Đắc Nhân Tâm” · Kỹ năng · Cho mượn · Có sẵn')

  const first = saveSearchPreset('user-1', filters, '2026-12-27T10:00:00.000Z')
  assert.equal(first.items.length, 1)
  assert.ok(first.added)

  const duplicate = saveSearchPreset('user-1', { ...filters, query: '  Đắc Nhân Tâm  ' }, '2026-12-27T11:00:00.000Z')
  assert.equal(duplicate.items.length, 1)
  assert.equal(duplicate.added, null)
  assert.equal(duplicate.items[0].lastCheckedAt, '2026-12-27T11:00:00.000Z')

  const checked = markSavedSearchChecked('user-1', first.added.id, '2026-12-27T12:00:00.000Z')
  assert.equal(checked[0].lastCheckedAt, '2026-12-27T12:00:00.000Z')

  const afterRemove = removeSavedSearch('user-1', first.added.id)
  assert.equal(afterRemove.length, 0)
  assert.equal(loadSavedSearches('user-1').length, 0)
})

test('rankSimilarBooks prioritizes same author, category, and available books', () => {
  const base = (overrides: Partial<Book>): Book => ({
    id: 'b0',
    ownerId: 'u1',
    ownerName: 'An',
    title: 'Đắc Nhân Tâm',
    author: 'Dale Carnegie',
    category: 'Kỹ năng',
    condition: 'good',
    exchangeType: 'borrow',
    description: 'Sách kỹ năng giao tiếp',
    imageUrls: [],
    status: 'available',
    createdAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  })
  const target = base({ id: 'target' })
  const candidates = [
    base({ id: 'other', title: 'Toán rời rạc', author: 'Nguyễn Văn A', category: 'Giáo trình', exchangeType: 'share', status: 'loaned' }),
    base({ id: 'same-cat', title: 'Nghệ thuật giao tiếp', author: 'Tác giả khác', category: 'Kỹ năng', exchangeType: 'borrow' }),
    base({ id: 'same-author', title: 'Quẳng gánh lo đi', author: 'Dale Carnegie', category: 'Tâm lý', exchangeType: 'share' }),
  ]
  const ranked = rankSimilarBooks(target, [target, ...candidates], 3)
  assert.deepEqual(ranked.map((b) => b.id), ['same-author', 'same-cat', 'other'])
})
