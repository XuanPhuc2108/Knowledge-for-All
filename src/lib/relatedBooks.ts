import { normalizeBookSearch } from './search.ts'
import type { Book } from '../types/book'

const STOPWORDS = new Set([
  'sach', 'cuon', 'quyen', 'tap', 'phan', 'va', 'cua', 'cho', 'trong', 'voi',
  'la', 'mot', 'nhung', 'cac', 'ban', 'doc', 'moi', 'hay', 've', 'the', 'and', 'of',
])

function extractKeywords(text: string): Set<string> {
  const normalized = normalizeBookSearch(text)
  const tokens = normalized.split(/[^a-z0-9]+/).filter((token) => token.length >= 3 && !STOPWORDS.has(token))
  return new Set(tokens)
}

export function rankSimilarBooks(target: Pick<Book, 'id' | 'title' | 'author' | 'category' | 'exchangeType'>, candidates: Book[], limit = 4): Book[] {
  const targetAuthor = normalizeBookSearch(target.author ?? '')
  const targetKeywords = extractKeywords(target.title)
  const seen = new Set<string>()

  const scored = candidates
    .filter((book) => {
      if (book.id === target.id || seen.has(book.id)) return false
      seen.add(book.id)
      return true
    })
    .map((book) => {
      let score = 0
      if (book.status === 'available') score += 3
      if (book.category === target.category) score += 4
      if (book.exchangeType === target.exchangeType) score += 2
      const candidateAuthor = normalizeBookSearch(book.author ?? '')
      if (targetAuthor && candidateAuthor && (candidateAuthor === targetAuthor || candidateAuthor.includes(targetAuthor) || targetAuthor.includes(candidateAuthor))) {
        score += 8
      }
      if (targetKeywords.size > 0) {
        const candidateKeywords = extractKeywords(`${book.title} ${book.description ?? ''}`)
        let overlap = 0
        for (const token of targetKeywords) {
          if (candidateKeywords.has(token)) overlap += 1
        }
        score += Math.min(overlap, 4) * 1.5
      }
      return { book, score }
    })
    .sort((a, b) => b.score - a.score || b.book.createdAt.localeCompare(a.book.createdAt))

  return scored.slice(0, limit).map((entry) => entry.book)
}
