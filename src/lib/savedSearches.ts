import type { BookStatus, ExchangeType } from '../types/book'

export interface SavedSearchFilters {
  query: string
  category: string
  exchangeType: ExchangeType | 'all'
  status: BookStatus | 'all'
}

export interface SavedSearch {
  id: string
  label: string
  filters: SavedSearchFilters
  createdAt: string
  lastCheckedAt: string
}

const STORAGE_PREFIX = 'booki_saved_searches_v1'
const MAX_SAVED_SEARCHES = 8

function storageKey(userId?: string): string {
  return `${STORAGE_PREFIX}:${userId || 'guest'}`
}

export function buildSavedSearchLabel(filters: SavedSearchFilters): string {
  const parts: string[] = []
  if (filters.query.trim()) parts.push(`“${filters.query.trim()}”`)
  if (filters.category !== 'all') parts.push(filters.category)
  if (filters.exchangeType === 'share') parts.push('Chia sẻ')
  else if (filters.exchangeType === 'exchange') parts.push('Trao đổi')
  else if (filters.exchangeType === 'borrow') parts.push('Cho mượn')
  if (filters.status === 'available') parts.push('Có sẵn')
  else if (filters.status === 'loaned') parts.push('Đang cho mượn')
  else if (filters.status === 'exchanged') parts.push('Đã trao đổi')
  return parts.join(' · ') || 'Tìm kiếm'
}

export function hasSavableFilters(filters: SavedSearchFilters): boolean {
  return Boolean(
    filters.query.trim()
    || filters.category !== 'all'
    || filters.exchangeType !== 'all'
    || filters.status !== 'all',
  )
}

function normalizeFilters(filters: SavedSearchFilters): SavedSearchFilters {
  return {
    query: filters.query.trim(),
    category: filters.category || 'all',
    exchangeType: filters.exchangeType || 'all',
    status: filters.status || 'all',
  }
}

export function loadSavedSearches(userId?: string): SavedSearch[] {
  try {
    const raw = localStorage.getItem(storageKey(userId))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is SavedSearch => (
      typeof item === 'object'
      && item !== null
      && typeof (item as SavedSearch).id === 'string'
      && typeof (item as SavedSearch).label === 'string'
      && typeof (item as SavedSearch).createdAt === 'string'
      && typeof (item as SavedSearch).lastCheckedAt === 'string'
      && typeof (item as SavedSearch).filters === 'object'
      && (item as SavedSearch).filters !== null
    )).slice(0, MAX_SAVED_SEARCHES)
  } catch {
    return []
  }
}

function persistSavedSearches(userId: string | undefined, items: SavedSearch[]) {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(items.slice(0, MAX_SAVED_SEARCHES)))
  } catch {
    // Ignore storage quota errors
  }
}

export function saveSearchPreset(
  userId: string | undefined,
  rawFilters: SavedSearchFilters,
  nowIso = new Date().toISOString(),
): { items: SavedSearch[]; added: SavedSearch | null } {
  const filters = normalizeFilters(rawFilters)
  if (!hasSavableFilters(filters)) return { items: loadSavedSearches(userId), added: null }
  const current = loadSavedSearches(userId)
  const signature = JSON.stringify(filters)
  const existing = current.find((entry) => JSON.stringify(normalizeFilters(entry.filters)) === signature)
  if (existing) {
    const updated = current.map((entry) => (
      entry.id === existing.id ? { ...entry, lastCheckedAt: nowIso } : entry
    ))
    persistSavedSearches(userId, updated)
    return { items: updated, added: null }
  }
  const created: SavedSearch = {
    id: crypto.randomUUID(),
    label: buildSavedSearchLabel(filters),
    filters,
    createdAt: nowIso,
    lastCheckedAt: nowIso,
  }
  const next = [created, ...current].slice(0, MAX_SAVED_SEARCHES)
  persistSavedSearches(userId, next)
  return { items: next, added: created }
}

export function removeSavedSearch(userId: string | undefined, id: string): SavedSearch[] {
  const next = loadSavedSearches(userId).filter((entry) => entry.id !== id)
  persistSavedSearches(userId, next)
  return next
}

export function markSavedSearchChecked(
  userId: string | undefined,
  id: string,
  checkedAt = new Date().toISOString(),
): SavedSearch[] {
  const next = loadSavedSearches(userId).map((entry) => (
    entry.id === id ? { ...entry, lastCheckedAt: checkedAt } : entry
  ))
  persistSavedSearches(userId, next)
  return next
}
