import type {
  Book,
  BookGuardQueueItem,
  BookModerationReport,
  BookReportReason,
  CreateBookInput,
  CreateExchangeInput,
  BookCatalogFilters,
  ExchangeOfferRevision,
  BookAppointment,
  ExchangeRequest,
  UpdateBookInput,
} from '../types/book'
import type { UpdateProfileInput, UserProfile } from '../types/user'
import { bookDescriptionUpdate } from './bookDescription.ts'
import { localBorrowingStore } from './localBorrowing.ts'
import { isLocalPreviewMode } from './localPreview.ts'

const USERS_KEY = 'sgn_users'
const BOOKS_KEY = 'sgn_books'
const EXCHANGES_KEY = 'sgn_exchanges'
const SESSION_KEY = 'sgn_session'
const FAVORITES_KEY = 'sgn_book_favorites'
const REPORTS_KEY = 'sgn_book_reports'
const EXCHANGE_REVISIONS_KEY = 'sgn_exchange_revisions'
const APPOINTMENTS_KEY = 'sgn_appointments'

type StoredUser = UserProfile
type LegacyStoredUser = UserProfile & { passwordHash?: unknown }

function generateId(): string {
  return crypto.randomUUID()
}

function now(): string {
  return new Date().toISOString()
}

function readUsers(): StoredUser[] {
  try {
    const raw = localStorage.getItem(USERS_KEY)
    if (!raw) return []
    const storedUsers = JSON.parse(raw) as LegacyStoredUser[]
    const hadPasswordHashes = storedUsers.some((user) =>
      Object.prototype.hasOwnProperty.call(user, 'passwordHash'),
    )
    const users = storedUsers.map((user) => {
      const safeUser = { ...user }
      delete safeUser.passwordHash
      return safeUser
    })
    if (hadPasswordHashes) writeUsers(users)
    return users
  } catch {
    return []
  }
}

function writeUsers(users: StoredUser[]): void {
  localStorage.setItem(USERS_KEY, JSON.stringify(users))
}

function readBooks(): Book[] {
  try {
    const raw = localStorage.getItem(BOOKS_KEY)
    return raw ? (JSON.parse(raw) as Book[]) : []
  } catch {
    return []
  }
}

function writeBooks(books: Book[]): void {
  localStorage.setItem(BOOKS_KEY, JSON.stringify(books))
}

function readExchanges(): ExchangeRequest[] {
  try {
    const raw = localStorage.getItem(EXCHANGES_KEY)
    return raw ? (JSON.parse(raw) as ExchangeRequest[]) : []
  } catch {
    return []
  }
}

function writeExchanges(exchanges: ExchangeRequest[]): void {
  localStorage.setItem(EXCHANGES_KEY, JSON.stringify(exchanges))
}

function readFavorites(): { userId: string; bookId: string }[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY)
    return raw ? (JSON.parse(raw) as { userId: string; bookId: string }[]) : []
  } catch {
    return []
  }
}

function toProfile(user: StoredUser): UserProfile {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    avatarUrl: user.avatarUrl,
    bio: user.bio,
    contactPhone: user.contactPhone,
    contactEmail: user.contactEmail,
    areaLabel: user.areaLabel,
    showContactPhone: user.showContactPhone ?? false,
    showContactEmail: user.showContactEmail ?? false,
    showArea: user.showArea ?? false,
    latitude: user.latitude,
    longitude: user.longitude,
    locationAccuracy: user.locationAccuracy,
    locationEnabled: user.locationEnabled,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  }
}

function clearSession(): void {
  localStorage.removeItem(SESSION_KEY)
}

function getSessionUserId(): string | null {
  return localStorage.getItem(SESSION_KEY)
}

export const localAdapter = {
  async getCurrentUser(): Promise<UserProfile | null> {
    const userId = getSessionUserId()
    if (!userId) return null
    const user = readUsers().find((u) => u.id === userId)
    return user ? toProfile(user) : null
  },

  async sendPasswordReset(): Promise<void> {
    throw new Error('Tính năng đặt lại mật khẩu hiện chưa khả dụng.')
  },

  async completePasswordReset(): Promise<void> {
    throw new Error('Liên kết đặt lại mật khẩu hiện chưa khả dụng.')
  },

  async sendEmailOtp(): Promise<void> {
    throw new Error('Chưa thể gửi mã xác nhận lúc này. Hãy thử lại sau.')
  },

  async resendEmailOtp(): Promise<void> {
    throw new Error('Chưa thể gửi mã xác nhận lúc này. Hãy thử lại sau.')
  },

  async verifyEmailOtp(): Promise<UserProfile | null> {
    throw new Error('Không thể xác nhận email bằng mã này. Hãy kiểm tra mã rồi thử lại.')
  },

  async completeProfile(): Promise<UserProfile> {
    throw new Error('Chưa thể tạo hồ sơ lúc này.')
  },

  async login(): Promise<UserProfile> {
    throw new Error('Đăng nhập bằng mật khẩu hiện chưa khả dụng.')
  },

  async logout(): Promise<void> {
    clearSession()
  },

  async deleteAccount(userId: string): Promise<void> {
    const users = readUsers()
    if (!users.some((user) => user.id === userId)) throw new Error('Không tìm thấy tài khoản')
    writeUsers(users.filter((user) => user.id !== userId))
    writeBooks(readBooks().filter((book) => book.ownerId !== userId))
    writeExchanges(readExchanges().filter(
      (exchange) => exchange.requesterId !== userId && exchange.ownerId !== userId,
    ))
    localStorage.setItem(
      FAVORITES_KEY,
      JSON.stringify(readFavorites().filter((favorite) => favorite.userId !== userId)),
    )
    try {
      const reports = JSON.parse(localStorage.getItem(REPORTS_KEY) ?? '[]') as { userId: string }[]
      localStorage.setItem(REPORTS_KEY, JSON.stringify(reports.filter((report) => report.userId !== userId)))
    } catch {
      localStorage.removeItem(REPORTS_KEY)
    }
    clearSession()
  },

  async changePassword(): Promise<void> {
    throw new Error('Đổi mật khẩu hiện chưa khả dụng.')
  },

  async getPublicBookCount(): Promise<number> {
    return readBooks().length
  },

  async updateProfile(userId: string, input: UpdateProfileInput): Promise<UserProfile> {
    const users = readUsers()
    const index = users.findIndex((u) => u.id === userId)
    if (index === -1) throw new Error('Không tìm thấy người dùng')

    const updated: StoredUser = {
      ...users[index],
      ...input,
      updatedAt: now(),
    }

    if (input.locationEnabled === false) {
      delete updated.latitude
      delete updated.longitude
      delete updated.locationAccuracy
    }

    users[index] = updated
    writeUsers(users)
    return toProfile(updated)
  },

  async getBooks(limit?: number, offset = 0, filters?: BookCatalogFilters): Promise<Book[]> {
    const normalizedSearch = filters?.search
      ?.normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
    const books = readBooks()
      .filter((book) => {
        if (filters?.category && filters.category !== 'all' && book.category !== filters.category) return false
        if (filters?.status && filters.status !== 'all' && book.status !== filters.status) return false
        if (filters?.exchangeType && filters.exchangeType !== 'all' && book.exchangeType !== filters.exchangeType) return false
        if (!normalizedSearch) return true
        const searchable = `${book.title} ${book.author ?? ''} ${book.category} ${book.description}`
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
        return searchable.includes(normalizedSearch)
      })
      .sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    )
    return typeof limit === 'number' ? books.slice(offset, offset + limit) : books
  },

  async getBookById(id: string): Promise<Book | null> {
    return readBooks().find((b) => b.id === id) ?? null
  },

  async getRelatedBooks(category: string, excludeId: string, limit = 4): Promise<Book[]> {
    return readBooks()
      .filter((book) => book.category === category && book.id !== excludeId && book.status === 'available')
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit)
  },

  async getBookImages(id: string): Promise<string[]> {
    return readBooks().find((book) => book.id === id)?.imageUrls ?? []
  },

  async createBook(ownerId: string, ownerName: string, input: CreateBookInput): Promise<Book> {
    const timestamp = now()
    const book: Book = {
      id: generateId(),
      ownerId,
      ownerName,
      ...input,
      description: input.description?.trim() ? input.description : '',
      status: 'available',
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    const books = readBooks()
    books.push(book)
    writeBooks(books)
    return book
  },

  async updateBook(id: string, ownerId: string, input: UpdateBookInput): Promise<Book> {
    const books = readBooks()
    const index = books.findIndex((b) => b.id === id)
    if (index === -1) throw new Error('Không tìm thấy sách')
    if (books[index].ownerId !== ownerId) throw new Error('Không có quyền chỉnh sửa')

    books[index] = {
      ...books[index],
      ...input,
      ...bookDescriptionUpdate(input.description),
      updatedAt: now(),
    }
    writeBooks(books)
    return books[index]
  },

  async deleteBook(id: string, ownerId: string): Promise<void> {
    const books = readBooks()
    const book = books.find((b) => b.id === id)
    if (!book) throw new Error('Không tìm thấy sách')
    if (book.ownerId !== ownerId) throw new Error('Không có quyền xóa')
    writeBooks(books.filter((b) => b.id !== id))
  },

  async getMyBooks(ownerId: string, limit?: number, offset = 0): Promise<Book[]> {
    const books = readBooks()
      .filter((b) => b.ownerId === ownerId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    return limit === undefined ? books : books.slice(offset, offset + limit)
  },

  async getFavoriteBookIds(userId: string): Promise<string[]> {
    return readFavorites().filter((favorite) => favorite.userId === userId).map((favorite) => favorite.bookId)
  },

  async setBookFavorite(userId: string, bookId: string, favorite: boolean): Promise<void> {
    const entries = readFavorites().filter((entry) => !(entry.userId === userId && entry.bookId === bookId))
    if (favorite) entries.push({ userId, bookId })
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(entries))
  },

  async reportBook(
    userId: string,
    bookId: string,
    reason: BookReportReason,
    details?: string,
  ): Promise<void> {
    const reports = JSON.parse(localStorage.getItem(REPORTS_KEY) ?? '[]') as {
      userId: string
      bookId: string
      reason: BookReportReason
      details?: string
      createdAt: string
    }[]
    if (reports.some((report) => report.userId === userId && report.bookId === bookId)) {
      throw new Error('Bạn đã báo cáo sách này')
    }
    reports.push({ userId, bookId, reason, details, createdAt: now() })
    localStorage.setItem(REPORTS_KEY, JSON.stringify(reports))
  },

  async createExchangeRequest(
    requesterId: string,
    input: CreateExchangeInput,
  ): Promise<ExchangeRequest> {
    const books = readBooks()
    const book = books.find((entry) => entry.id === input.bookId)
    const offeredBook = input.offeredBookId
      ? books.find((entry) => entry.id === input.offeredBookId)
      : undefined
    if (!book || book.status !== 'available') throw new Error('Sách này hiện không còn khả dụng.')
    if (book.ownerId === requesterId) throw new Error('Bạn không thể gửi đề nghị cho sách của mình.')
    if (book.exchangeType === 'exchange') {
      if (!offeredBook || offeredBook.status !== 'available') throw new Error('Sách bạn đề xuất không còn khả dụng.')
      if (offeredBook.ownerId !== requesterId) throw new Error('Chỉ có thể trao đổi cuốn sách thuộc tài khoản của bạn.')
      if (offeredBook.exchangeType !== 'exchange') throw new Error('Cuốn sách đề xuất phải ở trạng thái Trao đổi.')
    }
    const exchanges = readExchanges()
    if (exchanges.some((request) =>
      request.requesterId === requesterId
      && request.bookId === input.bookId
      && ['pending', 'counteroffer', 'accepted'].includes(request.status))) {
      throw new Error('Đã có đề nghị đang hoạt động cho cuốn sách này.')
    }
    const request: ExchangeRequest = {
      id: generateId(),
      bookId: input.bookId,
      offeredBookId: offeredBook?.id,
      requesterId,
      ownerId: book.ownerId,
      message: input.message,
      status: 'pending',
      createdAt: now(),
      bookTitle: book.title,
      exchangeType: book.exchangeType,
      bookStatus: book.status,
      offeredBookTitle: offeredBook?.title,
      requesterName: readUsers().find((user) => user.id === requesterId)?.fullName ?? 'Thành viên',
      ownerName: book.ownerName,
    }
    exchanges.push(request)
    writeExchanges(exchanges)
    return request
  },

  async getExchangeRequests(userId: string): Promise<ExchangeRequest[]> {
    return readExchanges()
      .filter((e) => e.requesterId === userId || e.ownerId === userId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  },

  async updateExchangeRequest(
    requestId: string,
    action: 'accept' | 'reject' | 'cancel' | 'confirm-completion' | 'counteroffer',
    options: { offeredBookId?: string; message?: string } = {},
  ): Promise<string> {
    const exchanges = readExchanges()
    const index = exchanges.findIndex((request) => request.id === requestId)
    if (index < 0) throw new Error('Không tìm thấy đề nghị.')
    const current = exchanges[index]
    const actorId = getSessionUserId()
    if (action === 'counteroffer') {
      if (actorId !== current.ownerId || !options.offeredBookId) throw new Error('Không thể đề xuất phương án thay thế.')
      const offered = readBooks().find((book) => book.id === options.offeredBookId)
      if (!offered || offered.ownerId !== actorId || offered.status !== 'available' || offered.exchangeType !== 'exchange') {
        throw new Error('Cuốn sách đề xuất không đủ điều kiện trao đổi.')
      }
      current.status = 'counteroffer'
      current.offeredBookId = offered.id
      current.offeredBookTitle = offered.title
      writeExchanges(exchanges)
      return 'counteroffer'
    }
    if (action === 'accept' || action === 'reject') {
      if (current.status === 'counteroffer') {
        if (actorId !== current.requesterId) throw new Error('Chỉ người gửi đề nghị ban đầu mới phản hồi đề nghị thay thế.')
      } else if (actorId !== current.ownerId || current.status !== 'pending') {
        throw new Error('Không thể cập nhật đề nghị này.')
      }
      current.status = action === 'accept' ? 'accepted' : 'rejected'
    } else if (action === 'cancel') {
      if (actorId !== current.requesterId || !['pending', 'counteroffer'].includes(current.status)) {
        throw new Error('Không thể hủy đề nghị này.')
      }
      current.status = 'cancelled'
    } else if (action === 'confirm-completion') {
      if (current.status !== 'accepted' || (actorId !== current.ownerId && actorId !== current.requesterId)) {
        throw new Error('This exchange cannot be completed')
      }
      const timestamp = now()
      if (actorId === current.ownerId) {
        current.ownerCompletedAt = current.ownerCompletedAt ?? timestamp
      } else {
        current.requesterCompletedAt = current.requesterCompletedAt ?? timestamp
      }
      if (current.ownerCompletedAt && current.requesterCompletedAt) {
        current.status = 'completed'
        current.completedAt = timestamp
        const books = readBooks().map((book) =>
          book.id === current.bookId || book.id === current.offeredBookId
            ? { ...book, status: 'exchanged' as const, updatedAt: timestamp }
            : book,
        )
        writeBooks(books)
      }
    }
    writeExchanges(exchanges)
    return current.status
  },

  async getExchangeOfferRevisions(requestId: string): Promise<ExchangeOfferRevision[]> {
    try {
      const revisions = JSON.parse(localStorage.getItem(EXCHANGE_REVISIONS_KEY) ?? '[]') as ExchangeOfferRevision[]
      return revisions
        .filter((revision) => revision.exchangeRequestId === requestId)
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    } catch {
      return []
    }
  },

  async getAppointments(userId: string): Promise<BookAppointment[]> {
    try {
      const appointments = JSON.parse(localStorage.getItem(APPOINTMENTS_KEY) ?? '[]') as BookAppointment[]
      return appointments
        .filter((item) => item.participantA === userId || item.participantB === userId)
        .sort((a, b) => a.appointmentAt.localeCompare(b.appointmentAt))
    } catch {
      return []
    }
  },

  async createAppointment(input: {
    kind: 'exchange' | 'return'
    exchangeRequestId?: string
    loanId?: string
    appointmentAt: string
    endAt?: string
    location: string
    notes?: string
  }): Promise<BookAppointment> {
    const actorId = getSessionUserId()
    if (!actorId) throw new Error('Authentication required')
    if (new Date(input.appointmentAt) <= new Date()) throw new Error('Appointment must be in the future')
    if (input.location.trim().length < 3 || input.location.trim().length > 300) {
      throw new Error('Meeting location must contain 3 to 300 characters')
    }
    const appointments = JSON.parse(localStorage.getItem(APPOINTMENTS_KEY) ?? '[]') as BookAppointment[]
    let participantA: string
    let participantB: string
    if (input.kind === 'exchange') {
      const exchange = readExchanges().find((item) => item.id === input.exchangeRequestId)
      if (!exchange) throw new Error('Exchange not found')
      if (actorId !== exchange.requesterId && actorId !== exchange.ownerId) {
        throw new Error('Only exchange participants can schedule')
      }
      if (exchange.status !== 'accepted') throw new Error('Exchange must be accepted before scheduling')
      if (appointments.some((a) => a.exchangeRequestId === exchange.id && ['proposed', 'confirmed', 'reschedule_requested'].includes(a.status))) {
        throw new Error('An active appointment already exists')
      }
      participantA = exchange.requesterId
      participantB = exchange.ownerId
    } else {
      const loan = localBorrowingStore.getLoans(actorId).find((item) => item.id === input.loanId)
      if (!loan) throw new Error('Loan not found')
      if (loan.status === 'completed' || loan.status === 'cancelled') throw new Error('Loan is not active')
      if (appointments.some((a) => a.loanId === loan.id && ['proposed', 'confirmed', 'reschedule_requested'].includes(a.status))) {
        throw new Error('An active appointment already exists')
      }
      participantA = loan.borrower_id
      participantB = loan.lender_id
    }
    const appointment: BookAppointment = {
      id: generateId(),
      kind: input.kind,
      exchangeRequestId: input.exchangeRequestId,
      loanId: input.loanId,
      rescheduleOf: undefined,
      proposerId: actorId,
      participantA,
      participantB,
      appointmentAt: input.appointmentAt,
      endAt: input.endAt,
      location: input.location.trim(),
      notes: input.notes?.trim() || undefined,
      status: 'proposed',
      createdAt: now(),
    }
    appointments.push(appointment)
    localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(appointments))
    return appointment
  },

  async proposeAppointmentReschedule(input: {
    appointmentId: string
    appointmentAt: string
    endAt?: string
    location: string
    notes?: string
  }): Promise<BookAppointment> {
    const actorId = getSessionUserId()
    if (!actorId) throw new Error('Authentication required')
    if (new Date(input.appointmentAt) <= new Date()) throw new Error('Appointment must be in the future')
    const appointments = JSON.parse(localStorage.getItem(APPOINTMENTS_KEY) ?? '[]') as BookAppointment[]
    const current = appointments.find((item) => item.id === input.appointmentId)
    if (!current) throw new Error('Appointment not found')
    if (actorId !== current.participantA && actorId !== current.participantB) {
      throw new Error('Only appointment participants can reschedule')
    }
    if (current.status !== 'confirmed') throw new Error('Only a confirmed appointment can be rescheduled')
    if (appointments.some((item) => item.rescheduleOf === current.id && ['proposed', 'confirmed', 'reschedule_requested'].includes(item.status))) {
      throw new Error('A reschedule proposal is already awaiting a response')
    }
    const replacement: BookAppointment = {
      ...current,
      id: generateId(),
      proposerId: actorId,
      appointmentAt: input.appointmentAt,
      endAt: input.endAt,
      location: input.location.trim(),
      notes: input.notes?.trim() || undefined,
      rescheduleOf: current.id,
      status: 'proposed',
      confirmedBy: undefined,
      confirmedAt: undefined,
      createdAt: now(),
    }
    appointments.push(replacement)
    localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(appointments))
    return replacement
  },

  async respondAppointment(appointmentId: string, action: 'confirm' | 'reject' | 'reschedule' | 'cancel'): Promise<string> {
    const actorId = getSessionUserId()
    if (!actorId) throw new Error('Authentication required')
    const appointments = JSON.parse(localStorage.getItem(APPOINTMENTS_KEY) ?? '[]') as BookAppointment[]
    const appointment = appointments.find((item) => item.id === appointmentId)
    if (!appointment) throw new Error('Appointment not found')
    if (actorId !== appointment.participantA && actorId !== appointment.participantB) {
      throw new Error('Only appointment participants can respond')
    }
    if (action === 'confirm') {
      if (!['proposed', 'reschedule_requested'].includes(appointment.status)) {
        throw new Error('Appointment is no longer awaiting confirmation')
      }
      if (actorId === appointment.proposerId) {
        throw new Error('The other participant must confirm the appointment')
      }
      if (appointment.rescheduleOf) {
        const previous = appointments.find((item) => item.id === appointment.rescheduleOf)
        if (!previous || previous.status !== 'confirmed') {
          throw new Error('The confirmed appointment changed; refresh and try again')
        }
        previous.status = 'rescheduled'
      }
      appointment.status = 'confirmed'
      appointment.confirmedBy = actorId
      appointment.confirmedAt = now()
    } else if (action === 'reject') {
      if (!['proposed', 'reschedule_requested'].includes(appointment.status)) {
        throw new Error('Appointment is no longer awaiting a response')
      }
      if (actorId === appointment.proposerId) {
        throw new Error('The other participant must respond to the appointment')
      }
      appointment.status = 'rejected'
    } else if (action === 'cancel') {
      if (!['proposed', 'confirmed', 'reschedule_requested'].includes(appointment.status)) {
        throw new Error('Appointment can no longer be cancelled')
      }
      appointment.status = 'cancelled'
    } else {
      throw new Error('Use propose_book_appointment_reschedule with the new time')
    }
    localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(appointments))
    return appointment.status
  },

  async getConversation(): Promise<null> {
    return null
  },

  async getChatMessages(): Promise<[]> {
    return []
  },

  async sendChatMessage(): Promise<never> {
    throw new Error('Tính năng gửi tin nhắn hiện chưa khả dụng.')
  },

  subscribeToChatMessages(): () => void {
    return () => {}
  },

  async getReviewedInteractionIds(): Promise<string[]> {
    return []
  },

  async getMemberReviews(): Promise<[]> {
    return []
  },

  async getMemberTrust(): Promise<{ completedInteractions: number; reviewCount: number }> {
    return { completedInteractions: 0, reviewCount: 0 }
  },

  async createExchangeReview(): Promise<void> {
    throw new Error('Tính năng gửi đánh giá hiện chưa khả dụng.')
  },

  async getMyAppRole(userId: string): Promise<'user' | 'admin'> {
    void userId
    if (isLocalPreviewMode()) return 'user'
    if (import.meta.env.DEV && localStorage.getItem('booki_local_qa_admin_v1') === 'true') {
      return 'admin'
    }
    return 'user'
  },

  async getModerationReports(): Promise<BookModerationReport[]> {
    return []
  },

  async getBookGuardQueue(): Promise<BookGuardQueueItem[]> {
    return []
  },

  async getStaffUsers() {
    return readUsers().map((user) => ({
      userId: user.id,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl,
      role: 'user' as const,
      joinedAt: user.createdAt,
    }))
  },

  async setStaffUserRole(): Promise<void> {
    throw new Error('Tính năng quản lý quyền thành viên hiện chưa khả dụng.')
  },

  async getStaffSummary() {
    return {
      userCount: readUsers().length,
      bookCount: readBooks().length,
      pendingReportCount: 0,
      activeRequestCount: readExchanges().filter((entry) => entry.status === 'pending' || entry.status === 'accepted').length,
      completedInteractionCount: 0,
    }
  },

  async getAuditLog(): Promise<[]> {
    return []
  },

  async reviewBookGuard(): Promise<void> {
    throw new Error('Công cụ kiểm duyệt hiện chưa khả dụng.')
  },

  async updateModerationReport(): Promise<void> {
    throw new Error('Công cụ kiểm duyệt hiện chưa khả dụng.')
  },

  async moderateDeleteBook(): Promise<void> {
    throw new Error('Công cụ kiểm duyệt hiện chưa khả dụng.')
  },
}
