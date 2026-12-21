import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  validateBorrowingOfferForm,
  validateBorrowingRequestForm,
  validateLoanExtensionForm,
} from '../src/lib/borrowingValidation.ts'
import { localBorrowingStore } from '../src/lib/localBorrowing.ts'
import { isMissingDatabaseSchemaError, safeErrorMetadata, userFacingError } from '../src/lib/userFacingError.ts'
import type { Book } from '../src/types/book.ts'

function createMemoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, String(value)) },
    removeItem: (key: string) => { map.delete(key) },
    clear: () => { map.clear() },
  }
}

test('borrowing request validation allows optional fields empty and catches date conflicts', () => {
  const validMinimal = validateBorrowingRequestForm({
    title: 'Nhà giả kim',
    author: '',
    isbn: '',
    description: '',
    desiredStartDate: '',
    durationDays: '',
    expectedReturnDate: '',
    pickupArea: '',
    notes: '',
  }, { todayKey: '2026-12-21' })
  assert.deepEqual(validMinimal.errors, {})
  assert.equal(validMinimal.parsed.title, 'Nhà giả kim')
  assert.equal(validMinimal.parsed.desiredStartDate, null)

  const missingTitle = validateBorrowingRequestForm({
    title: ' ',
    author: '',
    isbn: '',
    description: '',
    desiredStartDate: '',
    durationDays: '',
    expectedReturnDate: '',
    pickupArea: '',
    notes: '',
  }, { todayKey: '2026-12-21' })
  assert.ok(missingTitle.errors.title)

  const reversedDates = validateBorrowingRequestForm({
    title: 'Đắc nhân tâm',
    author: '',
    isbn: '',
    description: '',
    desiredStartDate: '2026-12-25',
    durationDays: '',
    expectedReturnDate: '2026-12-24',
    pickupArea: '',
    notes: '',
  }, { todayKey: '2026-12-21' })
  assert.ok(reversedDates.errors.expected_return_date)

  const conflictingDuration = validateBorrowingRequestForm({
    title: 'Đắc nhân tâm',
    author: '',
    isbn: '',
    description: '',
    desiredStartDate: '2026-12-22',
    durationDays: '7',
    expectedReturnDate: '2026-12-25',
    pickupArea: '',
    notes: '',
  }, { todayKey: '2026-12-21' })
  assert.ok(conflictingDuration.errors.expected_return_date)
  assert.ok(conflictingDuration.errors.duration_days)

  const consistentDates = validateBorrowingRequestForm({
    title: 'Đắc nhân tâm',
    author: '',
    isbn: '',
    description: '',
    desiredStartDate: '2026-12-22',
    durationDays: '7',
    expectedReturnDate: '2026-12-29',
    pickupArea: 'Quận 1',
    notes: '',
  }, { todayKey: '2026-12-21' })
  assert.deepEqual(consistentDates.errors, {})
})

test('borrowing offer and extension validations reject invalid dates', () => {
  const offerErrors = validateBorrowingOfferForm({
    bookId: '',
    startDate: '2026-12-20',
    endDate: '2026-12-19',
    message: '',
    todayKey: '2026-12-21',
  })
  assert.ok(offerErrors.book_id)
  assert.ok(offerErrors.offered_start_date)
  assert.ok(offerErrors.offered_end_date)

  const extensionErrors = validateLoanExtensionForm({
    requestedDate: '2026-12-25',
    expectedReturnDate: '2026-12-28',
    reason: '',
    todayKey: '2026-12-21',
  })
  assert.ok(extensionErrors.requested_return_date)
})

test('userFacingError classifies plain PostgREST error objects without falling back to generic text', () => {
  const postgrestMissingRpc = {
    code: 'PGRST202',
    message: 'Could not find the function public.create_book_borrowing_request(p_book_id, p_message) in the schema cache',
  }
  const postgrestMissingTable = {
    code: 'PGRST205',
    message: "Could not find the table 'public.book_appointments' in the schema cache",
  }
  const duplicateKey = {
    code: '23505',
    message: 'duplicate key value violates unique constraint',
  }

  assert.equal(isMissingDatabaseSchemaError(postgrestMissingRpc), true)
  assert.equal(isMissingDatabaseSchemaError(postgrestMissingTable), true)
  assert.match(userFacingError(postgrestMissingRpc, 'fallback'), /cấu hình máy chủ/)
  assert.match(userFacingError(postgrestMissingTable, 'fallback'), /Cơ sở dữ liệu chưa được cập nhật/)
  assert.match(userFacingError(duplicateKey, 'fallback'), /đã tồn tại/)
  assert.deepEqual(safeErrorMetadata(postgrestMissingTable), {
    name: 'SupabaseError',
    code: 'PGRST205',
  })
})

test('localBorrowingStore executes full two-account borrowing lifecycle and protects invariants', () => {
  const previousStorage = globalThis.localStorage
  const memory = createMemoryStorage()
  Object.defineProperty(globalThis, 'localStorage', { value: memory, configurable: true })

  try {
    const lenderId = 'lender-1'
    const borrowerId = 'borrower-1'
    const book: Book = {
      id: 'book-1',
      ownerId: lenderId,
      ownerName: 'Chủ sách',
      title: 'Dế Mèn Phiêu Lưu Ký',
      author: 'Tô Hoài',
      category: 'Văn học',
      condition: 'good',
      exchangeType: 'borrow',
      description: 'Bản đẹp',
      imageUrls: [],
      status: 'available',
      createdAt: '2026-12-20T00:00:00.000Z',
      updatedAt: '2026-12-20T00:00:00.000Z',
    }
    memory.setItem('sgn_books', JSON.stringify([book]))

    // Journey D: Borrower creates borrowing request from book detail
    const reqId = localBorrowingStore.createBookBorrowingRequest(borrowerId, book, 'Mình muốn mượn cuốn này trong 2 tuần ạ.')
    assert.ok(reqId)
    assert.equal(localBorrowingStore.getNotifications(lenderId).length, 1)

    // Lender creates offer
    const offerId = localBorrowingStore.createOffer(lenderId, reqId, book.id, 'Bạn qua lấy nhé', '2099-01-02', '2099-01-16')
    assert.ok(offerId)
    assert.equal(localBorrowingStore.getNotifications(borrowerId).length, 1)

    // Borrower accepts offer -> creates loan & sets book loaned
    const loanId = localBorrowingStore.acceptOffer(borrowerId, offerId)
    assert.ok(loanId)
    const booksAfterAccept = JSON.parse(memory.getItem('sgn_books') ?? '[]') as Book[]
    assert.equal(booksAfterAccept[0].status, 'loaned')

    // Active loan prevents request cancellation
    assert.throws(
      () => localBorrowingStore.updateRequest(borrowerId, reqId, 'cancel'),
      /An active loan prevents/,
    )

    // Journey B: Borrower requests extension -> lender accepts -> deadline updates
    const extId = localBorrowingStore.requestExtension(borrowerId, loanId, '2099-01-23', 'Chưa đọc xong')
    localBorrowingStore.respondExtension(lenderId, extId, true)
    const loansAfterExt = localBorrowingStore.getLoans(borrowerId)
    assert.equal(loansAfterExt[0].expected_return_date, '2099-01-23')

    // Journey C: Borrower marks returned -> lender confirms -> loan completed & book available again
    localBorrowingStore.markReturned(borrowerId, loanId)
    assert.equal(localBorrowingStore.getLoans(borrowerId)[0].status, 'awaiting_return_confirmation')
    localBorrowingStore.confirmReturn(lenderId, loanId)
    assert.equal(localBorrowingStore.getLoans(borrowerId)[0].status, 'completed')
    const booksAfterReturn = JSON.parse(memory.getItem('sgn_books') ?? '[]') as Book[]
    assert.equal(booksAfterReturn[0].status, 'available')
  } finally {
    Object.defineProperty(globalThis, 'localStorage', { value: previousStorage, configurable: true })
  }
})

test('borrowing completion and audit repair SQL migrations have valid function boundaries', () => {
  const completionSql = readFileSync(
    new URL('../supabase-migration-book-borrowing-completion.sql', import.meta.url),
    'utf8',
  )
  assert.doesNotMatch(completionSql, /end if;\s*\$\$;/i)

  const auditSql = readFileSync(
    new URL('../supabase-migration-booki-audit-repairs.sql', import.meta.url),
    'utf8',
  )
  assert.match(auditSql, /create or replace function public\.create_borrowing_request/)
  assert.match(auditSql, /create or replace function public\.create_book_borrowing_request/)
  assert.match(auditSql, /create or replace function public\.confirm_loan_return/)
  assert.match(auditSql, /create or replace function public\.respond_book_exchange/)
  assert.match(auditSql, /create or replace function public\.search_public_books/)
})
