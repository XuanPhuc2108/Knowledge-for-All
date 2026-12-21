import type { Book } from '../types/book'

export type LocalRequestStatus = 'searching' | 'has_offer' | 'confirmed' | 'fulfilled' | 'closed' | 'expired' | 'cancelled'

export interface LocalBorrowingRequest {
  id: string
  requester_id: string
  target_book_id: string | null
  title: string
  author: string | null
  isbn: string | null
  cover_image_url: string | null
  description: string | null
  desired_start_date: string | null
  duration_days: number | null
  expected_return_date: string | null
  pickup_area: string | null
  notes: string | null
  status: LocalRequestStatus
  created_at: string
  updated_at?: string
}

export interface LocalBorrowingOffer {
  id: string
  request_id: string
  lender_id: string
  book_id: string | null
  message: string | null
  offered_start_date: string
  offered_end_date: string
  status: 'pending' | 'accepted' | 'rejected' | 'withdrawn' | 'cancelled'
  created_at: string
}

export interface LocalLoan {
  id: string
  request_id: string
  offer_id: string
  book_id: string | null
  borrower_id: string
  lender_id: string
  start_date: string
  expected_return_date: string
  actual_return_date: string | null
  status: 'active' | 'awaiting_return_confirmation' | 'completed' | 'cancelled'
  created_at: string
  completed_at: string | null
}

export interface LocalLoanExtension {
  id: string
  loan_id: string
  requester_id: string
  requested_return_date: string
  reason: string | null
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled'
  created_at: string
}

export interface LocalNotification {
  id: string
  user_id: string
  type: string
  title: string
  body: string
  link: string | null
  read_at: string | null
  created_at: string
}

const REQUESTS_KEY = 'sgn_borrowing_requests'
const OFFERS_KEY = 'sgn_borrowing_offers'
const LOANS_KEY = 'sgn_book_loans'
const EXTENSIONS_KEY = 'sgn_loan_extensions'
const NOTIFICATIONS_KEY = 'sgn_in_app_notifications'
const BOOKS_KEY = 'sgn_books'

function readJson<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) as unknown : []
    return Array.isArray(parsed) ? parsed as T[] : []
  } catch {
    return []
  }
}

function writeJson<T>(key: string, value: T[]) {
  localStorage.setItem(key, JSON.stringify(value))
}

function todayVietnamDate(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function addNotification(userId: string, type: string, title: string, body: string, link: string) {
  const list = readJson<LocalNotification>(NOTIFICATIONS_KEY)
  list.unshift({
    id: crypto.randomUUID(),
    user_id: userId,
    type,
    title,
    body,
    link,
    read_at: null,
    created_at: new Date().toISOString(),
  })
  writeJson(NOTIFICATIONS_KEY, list)
}

export const localBorrowingStore = {
  getRequests: () => readJson<LocalBorrowingRequest>(REQUESTS_KEY),
  getOffers: () => readJson<LocalBorrowingOffer>(OFFERS_KEY),
  getLoans: (userId: string) =>
    readJson<LocalLoan>(LOANS_KEY).filter((loan) => loan.borrower_id === userId || loan.lender_id === userId),
  getExtensions: (loanIds: Set<string>) =>
    readJson<LocalLoanExtension>(EXTENSIONS_KEY).filter((ext) => loanIds.has(ext.loan_id)),
  getNotifications: (userId: string) =>
    readJson<LocalNotification>(NOTIFICATIONS_KEY).filter((item) => item.user_id === userId),

  markNotificationRead(userId: string, id: string) {
    const list = readJson<LocalNotification>(NOTIFICATIONS_KEY).map((item) =>
      item.id === id && item.user_id === userId ? { ...item, read_at: new Date().toISOString() } : item,
    )
    writeJson(NOTIFICATIONS_KEY, list)
  },

  createBookBorrowingRequest(actorId: string, book: Book, message: string): string {
    const trimmed = message.trim()
    if (trimmed.length < 10 || trimmed.length > 1000) {
      throw new Error('Message must contain 10 to 1000 characters')
    }
    if (book.ownerId === actorId) throw new Error('Cannot request your own book')
    if (book.status !== 'available' || (book.exchangeType !== 'share' && book.exchangeType !== 'borrow')) {
      throw new Error('Book is not available for borrowing')
    }
    const requests = readJson<LocalBorrowingRequest>(REQUESTS_KEY)
    const existing = requests.find(
      (req) => req.target_book_id === book.id && req.requester_id === actorId && ['searching', 'has_offer', 'confirmed'].includes(req.status),
    )
    if (existing) return existing.id
    if (requests.some((req) => req.target_book_id === book.id && req.status === 'confirmed')) {
      throw new Error('This book already has an active accepted request')
    }
    const now = new Date().toISOString()
    const id = crypto.randomUUID()
    requests.unshift({
      id,
      requester_id: actorId,
      target_book_id: book.id,
      title: book.title.trim().slice(0, 200),
      author: book.author?.trim() || null,
      isbn: null,
      cover_image_url: book.imageUrls[0] ?? null,
      description: book.description.trim() || null,
      desired_start_date: null,
      duration_days: null,
      expected_return_date: null,
      pickup_area: null,
      notes: trimmed,
      status: 'searching',
      created_at: now,
      updated_at: now,
    })
    writeJson(REQUESTS_KEY, requests)
    addNotification(
      book.ownerId,
      'book_borrow_request',
      'Có người muốn mượn sách của bạn',
      `Một thành viên muốn mượn cuốn "${book.title}". Hãy gửi đề nghị kèm thời hạn cho mượn.`,
      '/app/borrowing',
    )
    return id
  },

  createRequest(actorId: string, payload: {
    title: string
    author?: string
    isbn?: string
    coverImageUrl?: string | null
    description?: string
    desiredStartDate?: string | null
    durationDays?: number | null
    expectedReturnDate?: string | null
    pickupArea?: string
    notes?: string
  }): string {
    const title = payload.title.trim()
    if (title.length < 2 || title.length > 200) throw new Error('Invalid request title')
    const now = new Date().toISOString()
    const id = crypto.randomUUID()
    const requests = readJson<LocalBorrowingRequest>(REQUESTS_KEY)
    requests.unshift({
      id,
      requester_id: actorId,
      target_book_id: null,
      title,
      author: payload.author?.trim() || null,
      isbn: payload.isbn?.trim() || null,
      cover_image_url: payload.coverImageUrl ?? null,
      description: payload.description?.trim() || null,
      desired_start_date: payload.desiredStartDate || null,
      duration_days: payload.durationDays ?? null,
      expected_return_date: payload.expectedReturnDate || null,
      pickup_area: payload.pickupArea?.trim() || null,
      notes: payload.notes?.trim() || null,
      status: 'searching',
      created_at: now,
      updated_at: now,
    })
    writeJson(REQUESTS_KEY, requests)
    return id
  },

  updateRequest(actorId: string, requestId: string, action: 'edit' | 'cancel' | 'close' | 'reopen', fields?: {
    title?: string
    author?: string
    isbn?: string
    description?: string
    desiredStartDate?: string | null
    durationDays?: number | null
    expectedReturnDate?: string | null
    pickupArea?: string
    notes?: string
  }) {
    const requests = readJson<LocalBorrowingRequest>(REQUESTS_KEY)
    const idx = requests.findIndex((item) => item.id === requestId)
    if (idx < 0) throw new Error('Request not found')
    const req = requests[idx]
    if (req.requester_id !== actorId) throw new Error('Only the requester can manage this request')
    const loans = readJson<LocalLoan>(LOANS_KEY)
    const hasActiveLoan = loans.some(
      (loan) => loan.request_id === requestId && (loan.status === 'active' || loan.status === 'awaiting_return_confirmation'),
    )
    const now = new Date().toISOString()
    if (action === 'edit') {
      if (!['searching', 'has_offer'].includes(req.status)) throw new Error('Only an open request can be edited')
      const nextTitle = (fields?.title ?? req.title).trim()
      if (nextTitle.length < 2 || nextTitle.length > 200) throw new Error('Invalid request title')
      requests[idx] = {
        ...req,
        title: req.target_book_id ? req.title : nextTitle,
        author: fields?.author?.trim() || null,
        isbn: fields?.isbn?.trim() || null,
        description: fields?.description?.trim() || null,
        desired_start_date: fields?.desiredStartDate || null,
        duration_days: fields?.durationDays ?? null,
        expected_return_date: fields?.expectedReturnDate || null,
        pickup_area: fields?.pickupArea?.trim() || null,
        notes: fields?.notes?.trim() || null,
        updated_at: now,
      }
    } else if (action === 'cancel') {
      if (!['searching', 'has_offer', 'confirmed'].includes(req.status)) throw new Error('This request cannot be cancelled')
      if (hasActiveLoan) throw new Error('An active loan prevents this request from being cancelled or closed')
      requests[idx] = { ...req, status: 'cancelled', updated_at: now }
      const offers = readJson<LocalBorrowingOffer>(OFFERS_KEY).map((offer) =>
        offer.request_id === requestId && offer.status === 'pending' ? { ...offer, status: 'cancelled' as const } : offer,
      )
      writeJson(OFFERS_KEY, offers)
    } else if (action === 'close') {
      if (!['confirmed', 'fulfilled'].includes(req.status)) throw new Error('Only a confirmed or fulfilled request can be closed')
      if (hasActiveLoan) throw new Error('An active loan prevents this request from being cancelled or closed')
      requests[idx] = { ...req, status: 'closed', updated_at: now }
    } else if (action === 'reopen') {
      if (!['cancelled', 'closed', 'expired'].includes(req.status)) throw new Error('This request cannot be reopened')
      if (hasActiveLoan) throw new Error('A request with an active loan cannot be reopened')
      requests[idx] = { ...req, status: 'searching', updated_at: now }
    }
    writeJson(REQUESTS_KEY, requests)
  },

  createOffer(actorId: string, requestId: string, bookId: string, message: string, startDate: string, endDate: string): string {
    const today = todayVietnamDate()
    if (startDate < today) throw new Error('Offer start date cannot be in the past')
    if (endDate < startDate) throw new Error('Invalid offered period')
    const requests = readJson<LocalBorrowingRequest>(REQUESTS_KEY)
    const reqIdx = requests.findIndex((item) => item.id === requestId)
    if (reqIdx < 0) throw new Error('Request not found')
    const req = requests[reqIdx]
    if (req.requester_id === actorId) throw new Error('Cannot offer to your own request')
    if (!['searching', 'has_offer'].includes(req.status)) throw new Error('Request is not open')
    const books = readJson<Book>(BOOKS_KEY)
    const book = books.find((item) => item.id === bookId)
    if (!book || book.ownerId !== actorId || book.status !== 'available' || (book.exchangeType !== 'share' && book.exchangeType !== 'borrow')) {
      throw new Error('This book is not available for lending')
    }
    if (req.target_book_id && req.target_book_id !== bookId) throw new Error('This request is for a different book')
    const offers = readJson<LocalBorrowingOffer>(OFFERS_KEY)
    const existing = offers.find(
      (offer) => offer.request_id === requestId && offer.lender_id === actorId && offer.book_id === bookId && ['pending', 'accepted'].includes(offer.status),
    )
    if (existing) return existing.id
    if (offers.some((offer) => offer.request_id === requestId && offer.lender_id === actorId && ['pending', 'accepted'].includes(offer.status))) {
      throw new Error('An active offer already exists')
    }
    const id = crypto.randomUUID()
    offers.unshift({
      id,
      request_id: requestId,
      lender_id: actorId,
      book_id: bookId,
      message: message.trim() || null,
      offered_start_date: startDate,
      offered_end_date: endDate,
      status: 'pending',
      created_at: new Date().toISOString(),
    })
    writeJson(OFFERS_KEY, offers)
    requests[reqIdx] = { ...req, status: 'has_offer', updated_at: new Date().toISOString() }
    writeJson(REQUESTS_KEY, requests)
    addNotification(
      req.requester_id,
      'borrowing_offer',
      'Có người muốn cho bạn mượn sách',
      `Bạn vừa nhận đề nghị cho mượn cuốn "${book.title}".`,
      '/app/borrowing',
    )
    return id
  },

  respondOffer(actorId: string, offerId: string, action: 'withdraw' | 'reject') {
    const offers = readJson<LocalBorrowingOffer>(OFFERS_KEY)
    const offerIdx = offers.findIndex((item) => item.id === offerId)
    if (offerIdx < 0) throw new Error('Offer not found')
    const offer = offers[offerIdx]
    const requests = readJson<LocalBorrowingRequest>(REQUESTS_KEY)
    const reqIdx = requests.findIndex((item) => item.id === offer.request_id)
    if (reqIdx < 0) throw new Error('Request not found')
    const req = requests[reqIdx]
    if (action === 'withdraw') {
      if (offer.lender_id !== actorId) throw new Error('Only the lender can withdraw this offer')
      if (offer.status !== 'pending') throw new Error('Only a pending offer can be withdrawn')
      offers[offerIdx] = { ...offer, status: 'withdrawn' }
    } else {
      if (req.requester_id !== actorId) throw new Error('Only the requester can reject this offer')
      if (offer.status !== 'pending') throw new Error('Only a pending offer can be rejected')
      offers[offerIdx] = { ...offer, status: 'rejected' }
    }
    writeJson(OFFERS_KEY, offers)
    const hasPending = offers.some((item) => item.request_id === req.id && item.status === 'pending')
    if (!hasPending && req.status === 'has_offer') {
      requests[reqIdx] = { ...req, status: 'searching', updated_at: new Date().toISOString() }
      writeJson(REQUESTS_KEY, requests)
    }
    addNotification(
      action === 'withdraw' ? req.requester_id : offer.lender_id,
      action === 'withdraw' ? 'borrowing_offer_withdrawn' : 'borrowing_offer_rejected',
      action === 'withdraw' ? 'Đề nghị cho mượn đã được rút' : 'Đề nghị cho mượn đã bị từ chối',
      'Trạng thái đề nghị đã được cập nhật.',
      '/app/borrowing',
    )
  },

  acceptOffer(actorId: string, offerId: string): string {
    const offers = readJson<LocalBorrowingOffer>(OFFERS_KEY)
    const offerIdx = offers.findIndex((item) => item.id === offerId)
    if (offerIdx < 0) throw new Error('Offer not found')
    const offer = offers[offerIdx]
    const requests = readJson<LocalBorrowingRequest>(REQUESTS_KEY)
    const reqIdx = requests.findIndex((item) => item.id === offer.request_id)
    if (reqIdx < 0) throw new Error('Request not found')
    const req = requests[reqIdx]
    if (req.requester_id !== actorId) throw new Error('Only the requester can accept')
    const loans = readJson<LocalLoan>(LOANS_KEY)
    if (offer.status === 'accepted') {
      const existingLoan = loans.find((item) => item.offer_id === offerId && item.borrower_id === actorId)
      if (existingLoan) return existingLoan.id
    }
    if (offer.status !== 'pending' || !['searching', 'has_offer'].includes(req.status)) {
      throw new Error('Offer cannot be accepted')
    }
    if (!offer.book_id) throw new Error('This legacy offer has no specific book attached')
    if (loans.some((loan) => loan.request_id === req.id && (loan.status === 'active' || loan.status === 'awaiting_return_confirmation'))) {
      throw new Error('An active loan already exists')
    }
    const books = readJson<Book>(BOOKS_KEY)
    const bookIdx = books.findIndex((item) => item.id === offer.book_id)
    if (bookIdx < 0 || books[bookIdx].ownerId !== offer.lender_id || books[bookIdx].status !== 'available') {
      throw new Error('The offered book is no longer available')
    }
    const updatedOffers = offers.map((item) => {
      if (item.id === offerId) return { ...item, status: 'accepted' as const }
      if (item.request_id === req.id && item.status === 'pending') return { ...item, status: 'rejected' as const }
      return item
    })
    writeJson(OFFERS_KEY, updatedOffers)
    requests[reqIdx] = { ...req, status: 'confirmed', updated_at: new Date().toISOString() }
    writeJson(REQUESTS_KEY, requests)
    books[bookIdx] = { ...books[bookIdx], status: 'loaned', updatedAt: new Date().toISOString() }
    writeJson(BOOKS_KEY, books)
    const loanId = crypto.randomUUID()
    loans.unshift({
      id: loanId,
      request_id: req.id,
      offer_id: offer.id,
      book_id: offer.book_id,
      borrower_id: req.requester_id,
      lender_id: offer.lender_id,
      start_date: offer.offered_start_date,
      expected_return_date: offer.offered_end_date,
      actual_return_date: null,
      status: 'active',
      created_at: new Date().toISOString(),
      completed_at: null,
    })
    writeJson(LOANS_KEY, loans)
    addNotification(
      offer.lender_id,
      'borrowing_confirmed',
      'Đề nghị cho mượn đã được xác nhận',
      'Người cần mượn đã đồng ý với thời gian bạn đề nghị.',
      '/app/borrowing',
    )
    return loanId
  },

  requestExtension(actorId: string, loanId: string, requestedDate: string, reason: string): string {
    const today = todayVietnamDate()
    const loans = readJson<LocalLoan>(LOANS_KEY)
    const loan = loans.find((item) => item.id === loanId)
    if (!loan) throw new Error('Loan not found')
    if (loan.borrower_id !== actorId) throw new Error('Only the borrower can request an extension')
    if (loan.status !== 'active') throw new Error('Loan is not active')
    if (!requestedDate || requestedDate <= today) throw new Error('Requested date must be in the future')
    if (requestedDate <= loan.expected_return_date) throw new Error('Requested date must extend the deadline')
    const extensions = readJson<LocalLoanExtension>(EXTENSIONS_KEY)
    if (extensions.some((ext) => ext.loan_id === loanId && ext.status === 'pending')) {
      throw new Error('A pending extension already exists')
    }
    const id = crypto.randomUUID()
    extensions.unshift({
      id,
      loan_id: loanId,
      requester_id: actorId,
      requested_return_date: requestedDate,
      reason: reason.trim() || null,
      status: 'pending',
      created_at: new Date().toISOString(),
    })
    writeJson(EXTENSIONS_KEY, extensions)
    addNotification(
      loan.lender_id,
      'loan_extension',
      'Có yêu cầu gia hạn mượn sách',
      'Người mượn đã gửi yêu cầu gia hạn thời gian trả.',
      '/app/borrowing',
    )
    return id
  },

  respondExtension(actorId: string, extensionId: string, accept: boolean) {
    const extensions = readJson<LocalLoanExtension>(EXTENSIONS_KEY)
    const extIdx = extensions.findIndex((item) => item.id === extensionId)
    if (extIdx < 0) throw new Error('Extension not found')
    const ext = extensions[extIdx]
    const loans = readJson<LocalLoan>(LOANS_KEY)
    const loanIdx = loans.findIndex((item) => item.id === ext.loan_id)
    if (loanIdx < 0) throw new Error('Loan not found')
    const loan = loans[loanIdx]
    if (loan.lender_id !== actorId) throw new Error('Only the lender can respond')
    if (ext.status !== 'pending') throw new Error('Extension already resolved')
    if (loan.status !== 'active') throw new Error('Loan is no longer active')
    if (accept) {
      loans[loanIdx] = { ...loan, expected_return_date: ext.requested_return_date }
      writeJson(LOANS_KEY, loans)
    }
    extensions[extIdx] = { ...ext, status: accept ? 'accepted' : 'rejected' }
    writeJson(EXTENSIONS_KEY, extensions)
    addNotification(
      loan.borrower_id,
      accept ? 'extension_accepted' : 'extension_rejected',
      accept ? 'Gia hạn đã được chấp nhận' : 'Gia hạn không được chấp nhận',
      accept ? 'Ngày hẹn trả mới đã được cập nhật.' : 'Ngày hẹn trả không thay đổi.',
      '/app/borrowing',
    )
  },

  markReturned(actorId: string, loanId: string) {
    const loans = readJson<LocalLoan>(LOANS_KEY)
    const loanIdx = loans.findIndex((item) => item.id === loanId)
    if (loanIdx < 0) throw new Error('Loan not found')
    const loan = loans[loanIdx]
    if (loan.borrower_id !== actorId) throw new Error('Only the borrower can mark return')
    if (loan.status !== 'active') throw new Error('Loan cannot be marked returned')
    loans[loanIdx] = {
      ...loan,
      status: 'awaiting_return_confirmation',
      actual_return_date: todayVietnamDate(),
    }
    writeJson(LOANS_KEY, loans)
    const extensions = readJson<LocalLoanExtension>(EXTENSIONS_KEY).map((ext) =>
      ext.loan_id === loanId && ext.status === 'pending' ? { ...ext, status: 'cancelled' as const } : ext,
    )
    writeJson(EXTENSIONS_KEY, extensions)
    addNotification(
      loan.lender_id,
      'return_confirmation',
      'Sách đã được đánh dấu đã trả',
      'Người mượn đã đánh dấu trả sách. Hãy xác nhận đã nhận lại sách.',
      '/app/borrowing',
    )
  },

  confirmReturn(actorId: string, loanId: string) {
    const loans = readJson<LocalLoan>(LOANS_KEY)
    const loanIdx = loans.findIndex((item) => item.id === loanId)
    if (loanIdx < 0) throw new Error('Loan not found')
    const loan = loans[loanIdx]
    if (loan.lender_id !== actorId) throw new Error('Only the lender can confirm receipt')
    if (loan.status !== 'awaiting_return_confirmation') throw new Error('Return is not awaiting confirmation')
    loans[loanIdx] = { ...loan, status: 'completed', completed_at: new Date().toISOString() }
    writeJson(LOANS_KEY, loans)
    const requests = readJson<LocalBorrowingRequest>(REQUESTS_KEY).map((req) =>
      req.id === loan.request_id ? { ...req, status: 'fulfilled' as const, updated_at: new Date().toISOString() } : req,
    )
    writeJson(REQUESTS_KEY, requests)
    if (loan.book_id) {
      const books = readJson<Book>(BOOKS_KEY).map((book) =>
        book.id === loan.book_id && book.ownerId === loan.lender_id && book.status === 'loaned'
          ? { ...book, status: 'available' as const, updatedAt: new Date().toISOString() }
          : book,
      )
      writeJson(BOOKS_KEY, books)
    }
    addNotification(
      loan.borrower_id,
      'loan_return_confirmed',
      'Đã xác nhận nhận lại sách',
      'Người cho mượn đã xác nhận hoàn tất giao dịch.',
      '/app/borrowing',
    )
  },
}
