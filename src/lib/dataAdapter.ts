import type {
  Book,
  BookConversation,
  ChatMessage,
  CommunityReview,
  AppAuditEntry,
  BookGuardQueueItem,
  BookModerationReport,
  BookReportReason,
  BookReportStatus,
  CreateBookInput,
  CreateExchangeInput,
  BookCatalogFilters,
  ExchangeOfferRevision,
  BookAppointment,
  ExchangeRequest,
  MemberTrust,
  StaffAppUser,
  StaffPlatformSummary,
  UpdateBookInput,
} from '../types/book'
import type { LoginInput, UpdateProfileInput, UserProfile } from '../types/user'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  getAuthRedirectUrl,
  getAnonymousSupabaseClient,
  getSupabaseClient,
  isSupabaseConfigured,
} from './supabase'
import { localAdapter } from './localAdapter'
import { dataUrlToBlob } from './imageCompression'
import { completeBookCreation, scheduleBookImageCleanup } from './bookCreatePipeline'
import { isValidMessengerUrl, isValidZaloUrl } from './validation'
import { classifyUserFacingErrorMessage } from './userFacingError'
import { bookDescriptionUpdate, normalizeBookDescription } from './bookDescription'
import type { RealtimeChannel } from '@supabase/supabase-js'
import {
  buildMinimalProfilePayload,
  completeEmailOtpVerification,
  getOAuthDisplayName,
  loginWithEmail,
  sendEmailOtp as sendPasswordlessEmailOtp,
  sendPasswordResetEmail,
} from './authFlow'
import { fetchPublicBookCount } from './publicBookCount'

const BOOK_COVER_BUCKET = 'book-covers'
const PROFILE_AVATAR_BUCKET = 'profile-avatars'
const PUBLIC_BOOK_LEGACY_COLUMNS = 'id, owner_id, owner_name, title, author, category, condition, exchange_type, description, image_urls, latitude, longitude, contact_phone, contact_email, contact_zalo_url, contact_messenger_url, status, created_at, updated_at'
const PUBLIC_BOOK_COLUMNS = `${PUBLIC_BOOK_LEGACY_COLUMNS}, public_owner_name, public_owner_avatar_url, public_owner_area_label, public_owner_contact_phone, public_owner_contact_email`
const PUBLIC_BOOK_LIST_LEGACY_COLUMNS = PUBLIC_BOOK_LEGACY_COLUMNS
const PUBLIC_BOOK_LIST_COLUMNS = `${PUBLIC_BOOK_LIST_LEGACY_COLUMNS}, public_owner_name, public_owner_avatar_url, public_owner_area_label, public_owner_contact_phone, public_owner_contact_email`
const OWN_BOOK_COLUMNS = 'id, owner_id, owner_name, title, author, category, condition, exchange_type, description, image_urls, contact_phone, contact_email, contact_zalo_url, contact_messenger_url, status, moderation_status, created_at, updated_at'
const inFlightPublicBookLists = new Map<string, Promise<Book[]>>()
const inFlightPublicBookDetails = new Map<string, Promise<Book | null>>()
const inFlightBookImages = new Map<string, Promise<string[]>>()
const cachedBookImages = new Map<string, { imageUrls: string[]; cachedAt: number }>()
const inFlightPublicBookCount = new Map<string, Promise<number>>()
const BOOK_IMAGE_CACHE_MAX_ENTRIES = 24

function readSessionAvailability(key: string): boolean {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(key) !== '0' : true
  } catch {
    return true
  }
}

function writeSessionAvailability(key: string, available: boolean) {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(key, available ? '1' : '0')
    }
  } catch {
    // Ignore storage access errors in private browsing or Node tests.
  }
}

let publicOwnerProjectionAvailable = readSessionAvailability('booki:avail:public_owner_projection')
let searchPublicBooksRpcAvailable = readSessionAvailability('booki:avail:search_public_books')
let memberFeedbackViewsAvailable = readSessionAvailability('booki:avail:member_feedback_views')

export type BookCreateProgress = 'uploading-cover' | 'saving-record'

export interface DataAdapter {
  getCurrentUser(): Promise<UserProfile | null>
  sendEmailOtp(email: string): Promise<void>
  resendEmailOtp(email: string): Promise<void>
  verifyEmailOtp(email: string, token: string): Promise<UserProfile | null>
  completeProfile(fullName: string): Promise<UserProfile>
  sendPasswordReset(email: string): Promise<void>
  completePasswordReset(newPassword: string): Promise<void>
  login(input: LoginInput): Promise<UserProfile | null>
  logout(): Promise<void>
  updateProfile(userId: string, input: UpdateProfileInput): Promise<UserProfile>
  deleteAccount(userId: string): Promise<void>
  changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void>
  getPublicBookCount(): Promise<number>
  getBooks(limit?: number, offset?: number, filters?: BookCatalogFilters): Promise<Book[]>
  getBookById(id: string): Promise<Book | null>
  getRelatedBooks(category: string, excludeId: string, limit?: number): Promise<Book[]>
  getBookImages(id: string): Promise<string[]>
  createBook(
    ownerId: string,
    ownerName: string,
    input: CreateBookInput,
    onProgress?: (stage: BookCreateProgress) => void,
  ): Promise<Book>
  updateBook(id: string, ownerId: string, input: UpdateBookInput): Promise<Book>
  deleteBook(id: string, ownerId: string): Promise<void>
  getMyBooks(ownerId: string, limit?: number, offset?: number): Promise<Book[]>
  getFavoriteBookIds(userId: string): Promise<string[]>
  setBookFavorite(userId: string, bookId: string, favorite: boolean): Promise<void>
  reportBook(userId: string, bookId: string, reason: BookReportReason, details?: string): Promise<void>
  createExchangeRequest(requesterId: string, input: CreateExchangeInput): Promise<ExchangeRequest>
  getExchangeRequests(userId: string): Promise<ExchangeRequest[]>
  updateExchangeRequest(
    requestId: string,
    action: 'accept' | 'reject' | 'cancel' | 'confirm-completion' | 'counteroffer',
    options?: { offeredBookId?: string; message?: string },
  ): Promise<string>
  getExchangeOfferRevisions(requestId: string): Promise<ExchangeOfferRevision[]>
  getAppointments(userId: string): Promise<BookAppointment[]>
  createAppointment(input: {
    kind: 'exchange' | 'return'
    exchangeRequestId?: string
    loanId?: string
    appointmentAt: string
    endAt?: string
    location: string
    notes?: string
  }): Promise<BookAppointment>
  proposeAppointmentReschedule(input: {
    appointmentId: string
    appointmentAt: string
    endAt?: string
    location: string
    notes?: string
  }): Promise<BookAppointment>
  respondAppointment(appointmentId: string, action: 'confirm' | 'reject' | 'reschedule' | 'cancel'): Promise<string>
  getConversation(chatId: string, userId: string): Promise<BookConversation | null>
  getChatMessages(chatId: string): Promise<ChatMessage[]>
  sendChatMessage(chatId: string, senderId: string, body: string): Promise<ChatMessage>
  subscribeToChatMessages(chatId: string, onMessage: (message: ChatMessage) => void): () => void
  getReviewedInteractionIds(interactionIds: string[]): Promise<string[]>
  getMemberReviews(memberId: string, limit?: number): Promise<CommunityReview[]>
  getMemberTrust(memberId: string): Promise<MemberTrust>
  createExchangeReview(input: {
    interactionId: string
    rating: number
    communicationRating: number
    reliabilityRating: number
    descriptionRating: number
    comment: string
  }): Promise<void>
  getMyAppRole(userId: string): Promise<AppRole>
  getStaffUsers(): Promise<StaffAppUser[]>
  setStaffUserRole(userId: string, role: Exclude<AppRole, 'owner'>): Promise<void>
  getStaffSummary(): Promise<StaffPlatformSummary>
  getAuditLog(): Promise<AppAuditEntry[]>
  getModerationReports(): Promise<BookModerationReport[]>
  getBookGuardQueue(): Promise<BookGuardQueueItem[]>
  reviewBookGuard(bookId: string, decision: 'kept' | 'marked_safe'): Promise<void>
  updateModerationReport(reportId: string, status: BookReportStatus): Promise<void>
  moderateDeleteBook(bookId: string): Promise<void>
}

export type AppRole = 'user' | 'moderator' | 'admin' | 'owner'

function mapProfile(row: Record<string, unknown>): UserProfile {
  return {
    id: row.id as string,
    fullName: row.full_name as string,
    email: optionalText(row.email) ?? '',
    avatarUrl: row.avatar_url as string | undefined,
    bio: optionalText(row.bio),
    contactPhone: optionalText(row.contact_phone),
    contactEmail: optionalText(row.contact_email),
    areaLabel: optionalText(row.area_label),
    showContactPhone: Boolean(row.show_contact_phone),
    showContactEmail: Boolean(row.show_contact_email),
    showArea: Boolean(row.show_area),
    latitude: row.latitude as number | undefined,
    longitude: row.longitude as number | undefined,
    locationAccuracy: row.location_accuracy as number | undefined,
    locationEnabled: Boolean(row.location_enabled),
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  }
}

function optionalText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function recordRows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

function bookImageUrls(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((url): url is string => typeof url === 'string' && Boolean(url.trim()))
    .map((url) => url.trim())
}

function logBookCreate(stage: string, details?: unknown) {
  if (!import.meta.env.DEV) return
  if (stage.endsWith('failed')) {
    console.error(`[Booki] Add Book: ${stage}`, details)
  } else {
    console.info(`[Booki] Add Book: ${stage}`)
  }
}

function safeContactUrl(value: unknown, validate: (url: string) => boolean): string | undefined {
  const text = optionalText(value)
  return text && validate(text) ? text : undefined
}

function getOwnedBookCoverPath(url: string, ownerId: string, bucket = BOOK_COVER_BUCKET): string | undefined {
  const marker = `/storage/v1/object/public/${bucket}/`
  const markerIndex = url.indexOf(marker)
  if (markerIndex === -1) return undefined
  try {
    const path = decodeURIComponent(url.slice(markerIndex + marker.length).split('?')[0])
    return path.startsWith(`${ownerId}/`) ? path : undefined
  } catch {
    return undefined
  }
}

async function removeBookCoverObjects(
  supabase: SupabaseClient,
  paths: string[],
  bucket = BOOK_COVER_BUCKET,
) {
  if (paths.length === 0) return
  const { error } = await supabase.storage.from(bucket).remove(paths)
  if (error) console.error('Unable to clean up replaced book-cover images', error)
}

function scheduleBookCoverCleanup(
  supabase: SupabaseClient,
  paths: string[],
  bucket = BOOK_COVER_BUCKET,
) {
  if (paths.length === 0) return
  scheduleBookImageCleanup(() => removeBookCoverObjects(supabase, paths, bucket))
}

async function prepareBookImages(
  supabase: SupabaseClient,
  bucket: string,
  ownerId: string,
  imageUrls: string[],
  onUploadError?: (details: { message: string; statusCode?: string }) => void,
): Promise<{ imageUrls: string[]; uploadedPaths: string[] }> {
  const nextImageUrls = imageUrls.map((url) => url.trim()).filter(Boolean)
  const uploadedPaths: string[] = []
  try {
    for (let index = 0; index < nextImageUrls.length; index += 1) {
      const imageUrl = nextImageUrls[index]
      if (/^blob:/i.test(imageUrl)) {
        throw new Error('Ảnh tạm thời không thể lưu. Hãy chọn lại ảnh từ máy nha.')
      }
      if (!imageUrl.startsWith('data:')) {
        let parsedUrl: URL
        try {
          parsedUrl = new URL(imageUrl)
        } catch {
          throw new Error('Đường dẫn ảnh không hợp lệ. Hãy chọn lại ảnh nha.')
        }
        if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
          throw new Error('Đường dẫn ảnh không hợp lệ. Hãy chọn lại ảnh nha.')
        }
        continue
      }
      const blob = dataUrlToBlob(imageUrl)
      const extensions: Record<string, string> = {
        'image/webp': 'webp',
        'image/jpeg': 'jpg',
        'image/png': 'png',
      }
      const extension = extensions[blob.type]
      if (!extension) throw new Error('Định dạng ảnh bìa không được hỗ trợ.')
      if (blob.size > 5 * 1024 * 1024) {
        throw new Error('Ảnh sau khi tối ưu vẫn vượt quá giới hạn 5 MB. Hãy chọn ảnh khác nha.')
      }

      const path = `${ownerId}/${crypto.randomUUID()}.${extension}`
      const { error } = await supabase.storage
        .from(bucket)
        .upload(path, blob, {
          cacheControl: '31536000',
          contentType: blob.type,
          upsert: false,
        })
      if (error) {
        onUploadError?.({ message: error.message, statusCode: error.statusCode })
        const friendlyMessage = classifyUserFacingErrorMessage(error.message, {
          context: 'storage',
          bucket,
          statusCode: error.statusCode,
        }) ?? 'Không thể tải ảnh lên kho lưu trữ. Kiểm tra cấu hình Storage rồi thử lại nha.'
        throw new Error(friendlyMessage)
      }
      uploadedPaths.push(path)
      const publicUrl = supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl
      let parsedPublicUrl: URL
      try {
        parsedPublicUrl = new URL(publicUrl)
      } catch {
        throw new Error('Ảnh đã tải lên nhưng chưa tạo được liên kết công khai. Vui lòng thử lại nha.')
      }
      if (
        (parsedPublicUrl.protocol !== 'https:' && parsedPublicUrl.protocol !== 'http:') ||
        !parsedPublicUrl.pathname.includes(`/storage/v1/object/public/${bucket}/`)
      ) {
        throw new Error('Ảnh đã tải lên nhưng liên kết công khai không hợp lệ. Vui lòng thử lại nha.')
      }
      nextImageUrls[index] = publicUrl
    }
    return { imageUrls: nextImageUrls, uploadedPaths }
  } catch (cause) {
    scheduleBookCoverCleanup(supabase, uploadedPaths, bucket)
    throw cause
  }
}

async function prepareProfileAvatar(supabase: SupabaseClient, ownerId: string, dataUrl: string) {
  const { imageUrls, uploadedPaths } = await prepareBookImages(
    supabase,
    PROFILE_AVATAR_BUCKET,
    ownerId,
    [dataUrl],
  )
  return { avatarUrl: imageUrls[0], uploadedPath: uploadedPaths[0] }
}

function missingPublicOwnerProjection(error: { code?: string; message: string } | null): boolean {
  return error?.code === '42703' && /public_owner_(?:name|avatar_url|area_label|contact_phone|contact_email)/i.test(error.message)
}

function disableMissingPublicOwnerProjection() {
  if (!publicOwnerProjectionAvailable) return
  publicOwnerProjectionAvailable = false
  writeSessionAvailability('booki:avail:public_owner_projection', false)
  console.warn(
    'Booki is using the legacy public-book profile lookup. Apply supabase-migration-booki-public-profile-join.sql to combine these requests.',
  )
}

function isMissingSchemaObject(error: { code?: string; message: string } | null): boolean {
  if (!error) return false
  return (
    error.code === 'PGRST202' ||
    error.code === 'PGRST205' ||
    error.code === '42P01' ||
    /schema cache|does not exist|could not find the/i.test(error.message)
  )
}

function shareInFlightRequest<T>(
  requests: Map<string, Promise<T>>,
  key: string,
  load: () => Promise<T>,
): Promise<T> {
  const existing = requests.get(key)
  if (existing) return existing

  const request = load()
  requests.set(key, request)
  const clear = () => {
    if (requests.get(key) === request) requests.delete(key)
  }
  void request.then(clear, clear)
  return request
}

function cacheBookImages(id: string, imageUrls: string[]) {
  cachedBookImages.delete(id)
  cachedBookImages.set(id, { imageUrls, cachedAt: Date.now() })
  while (cachedBookImages.size > BOOK_IMAGE_CACHE_MAX_ENTRIES) {
    const oldestId = cachedBookImages.keys().next().value
    if (oldestId === undefined) break
    cachedBookImages.delete(oldestId)
  }
}

function mapBook(row: Record<string, unknown>): Book {
  const publicProfile = row.public_profiles as {
    full_name?: string
    avatar_url?: string | null
    area_label?: string | null
    contact_phone?: string | null
    contact_email?: string | null
  } | null
  const rawStatus = row.status as string
  return {
    id: row.id as string,
    ownerId: row.owner_id as string,
    ownerName: optionalText(row.public_owner_name) ?? optionalText(publicProfile?.full_name) ?? optionalText(row.owner_name) ?? 'Người dùng',
    ownerAvatarUrl: optionalText(row.public_owner_avatar_url) ?? optionalText(publicProfile?.avatar_url),
    ownerAreaLabel: optionalText(row.public_owner_area_label) ?? optionalText(publicProfile?.area_label),
    title: row.title as string,
    author: row.author as string | undefined,
    category: row.category as string,
    condition: row.condition as Book['condition'],
    exchangeType: row.exchange_type as Book['exchangeType'],
    description: typeof row.description === 'string' ? row.description : '',
    imageUrls: bookImageUrls(row.image_urls),
    latitude: row.latitude as number | undefined,
    longitude: row.longitude as number | undefined,
    contactPhone: optionalText(row.contact_phone) ?? optionalText(row.public_owner_contact_phone) ?? optionalText(publicProfile?.contact_phone),
    contactEmail: optionalText(row.contact_email) ?? optionalText(row.public_owner_contact_email) ?? optionalText(publicProfile?.contact_email),
    contactZaloUrl: safeContactUrl(row.contact_zalo_url, isValidZaloUrl),
    contactMessengerUrl: safeContactUrl(row.contact_messenger_url, isValidMessengerUrl),
    status: rawStatus === 'reserved' ? 'loaned' : rawStatus === 'shared' ? 'exchanged' : rawStatus as Book['status'],
    moderationStatus: row.moderation_status === 'needs_review' || row.moderation_status === 'cleared'
      ? row.moderation_status
      : undefined,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  }
}

async function mapBooksWithPublicProfiles(
  supabase: SupabaseClient,
  rows: Record<string, unknown>[],
): Promise<Book[]> {
  if (rows.length === 0 || 'public_owner_name' in rows[0]) return rows.map(mapBook)

  const ownerIds = [...new Set(rows
    .map((row) => row.owner_id)
    .filter((ownerId): ownerId is string => typeof ownerId === 'string'))]
  const profilesById = new Map<string, Record<string, unknown>>()

  if (ownerIds.length > 0) {
    const { data, error } = await supabase
      .from('public_profiles')
      .select('id, full_name, avatar_url, area_label, contact_phone, contact_email')
      .in('id', ownerIds)
    if (error) throw new Error(`Không thể tải thông tin người đăng: ${error.message}`)
    for (const profile of data ?? []) {
      profilesById.set(profile.id, profile)
    }
  }

  return rows.map((row) => {
    const book = mapBook(row)
    const profile = profilesById.get(row.owner_id as string)
    if (!profile) return book
    return {
      ...book,
      ownerName: optionalText(profile.full_name) ?? book.ownerName,
      ownerAvatarUrl: optionalText(profile.avatar_url),
      ownerAreaLabel: optionalText(profile.area_label),
      contactPhone: book.contactPhone ?? optionalText(profile.contact_phone),
      contactEmail: book.contactEmail ?? optionalText(profile.contact_email),
    }
  })
}

function favoriteTableError(error: { code?: string; message: string }): Error {
  if (
    error.code === 'PGRST205' ||
    (error.message.includes('book_favorites') && error.message.includes('schema cache'))
  ) {
    return new Error(
      'Bảng yêu thích chưa có trong Supabase hoặc schema cache chưa cập nhật. ' +
      'Chạy supabase-migration-book-favorites.sql trong Supabase SQL Editor rồi tải lại trang.',
    )
  }
  return new Error(error.message)
}

function toSupabaseError(error: { message: string; code?: string; status?: number | string }): Error {
  return Object.assign(new Error(error.message), {
    ...(error.code ? { code: error.code } : {}),
    ...(error.status !== undefined ? { status: error.status } : {}),
  })
}

const supabaseAdapter: DataAdapter = {
  async getCurrentUser() {
    const supabase = getSupabaseClient()
    if (!supabase) return null
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError) {
      if (/auth session missing/i.test(authError.message)) return null
      throw new Error(authError.message)
    }
    if (!user) return null
    if (user.app_metadata.provider === 'email' && !user.email_confirmed_at) {
      const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
      if (signOutError) throw new Error(signOutError.message)
      throw new Error('Xác nhận email bằng mã gửi đến hộp thư trước khi sử dụng tài khoản.')
    }
    const { data, error } = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle()
    if (data) return mapProfile(data)
    if (error) throw new Error(error.message)

    const fullName = getOAuthDisplayName(user.user_metadata)
    if (!fullName) return null
    const { data: created, error: upsertError } = await supabase
      .from('profiles')
      .upsert(buildMinimalProfilePayload(user, fullName), { onConflict: 'id' })
      .select()
      .single()
    if (upsertError) throw new Error(upsertError.message)
    if (!created) throw new Error('Không thể tạo hồ sơ người dùng')
    return mapProfile(created)
  },

  async sendPasswordReset(email) {
    const supabase = getSupabaseClient()!
    return sendPasswordResetEmail(supabase.auth, email, getAuthRedirectUrl('/reset-password'))
  },

  async completePasswordReset(newPassword) {
    const supabase = getSupabaseClient()!
    const { error } = await supabase.auth.updateUser({ password: newPassword })
    if (error) throw new Error(error.message)
  },

  async sendEmailOtp(email) {
    const supabase = getSupabaseClient()!
    await sendPasswordlessEmailOtp(supabase.auth, email)
  },

  async resendEmailOtp(email) {
    const supabase = getSupabaseClient()!
    await sendPasswordlessEmailOtp(supabase.auth, email)
  },

  async verifyEmailOtp(email, token) {
    const supabase = getSupabaseClient()!
    return completeEmailOtpVerification(supabase.auth, email, token, () => supabaseAdapter.getCurrentUser())
  },

  async completeProfile(fullName) {
    const supabase = getSupabaseClient()!
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError) throw new Error(authError.message)
    if (!user) throw new Error('Phiên đăng nhập không còn hiệu lực.')

    const provider = user.app_metadata.provider
    const verifiedEmail = Boolean(user.email && user.email_confirmed_at)
    const trustedOAuth = provider === 'google'
    if (!verifiedEmail && !trustedOAuth) {
      throw new Error('Hãy xác nhận email trước khi tạo hồ sơ.')
    }

    const { data: existing, error: lookupError } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle()
    if (lookupError) throw new Error(lookupError.message)
    if (existing && optionalText(existing.full_name)) return mapProfile(existing)

    const profileQuery = existing
      ? supabase
        .from('profiles')
        .update({ full_name: buildMinimalProfilePayload(user, fullName).full_name, updated_at: new Date().toISOString() })
        .eq('id', user.id)
      : supabase
        .from('profiles')
        .upsert(buildMinimalProfilePayload(user, fullName), { onConflict: 'id' })
    const { data: saved, error: saveError } = await profileQuery.select().single()
    if (saveError) throw new Error(saveError.message)
    if (!saved) throw new Error('Không thể lưu hồ sơ người dùng.')
    return mapProfile(saved)
  },

  async login(input) {
    const supabase = getSupabaseClient()!
    return loginWithEmail(supabase.auth, input, () => supabaseAdapter.getCurrentUser())
  },

  async logout() {
    const supabase = getSupabaseClient()!
    const { error } = await supabase.auth.signOut()
    if (error) throw new Error(error.message)
  },

  async updateProfile(userId, input) {
    const supabase = getSupabaseClient()!
    const payload: Record<string, unknown> = { updated_at: new Date().toISOString() }
    let uploadedAvatarPath: string | undefined
    let previousAvatarUrl: string | undefined
    if (input.fullName !== undefined) payload.full_name = input.fullName
    if (input.avatarUrl !== undefined) {
      if (input.avatarUrl.startsWith('data:')) {
        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('avatar_url')
          .eq('id', userId)
          .single()
        if (profileError) throw new Error(profileError.message)
        previousAvatarUrl = optionalText(profile.avatar_url)
        const avatar = await prepareProfileAvatar(supabase, userId, input.avatarUrl)
        payload.avatar_url = avatar.avatarUrl
        uploadedAvatarPath = avatar.uploadedPath
      } else {
        payload.avatar_url = input.avatarUrl || null
      }
    }
    if (input.bio !== undefined) payload.bio = input.bio || null
    if (input.contactPhone !== undefined) payload.contact_phone = input.contactPhone || null
    if (input.contactEmail !== undefined) payload.contact_email = input.contactEmail || null
    if (input.areaLabel !== undefined) payload.area_label = input.areaLabel || null
    if (input.showContactPhone !== undefined) payload.show_contact_phone = input.showContactPhone
    if (input.showContactEmail !== undefined) payload.show_contact_email = input.showContactEmail
    if (input.showArea !== undefined) payload.show_area = input.showArea
    if (input.latitude !== undefined) payload.latitude = input.latitude
    if (input.longitude !== undefined) payload.longitude = input.longitude
    if (input.locationAccuracy !== undefined) payload.location_accuracy = input.locationAccuracy
    if (input.locationEnabled !== undefined) {
      payload.location_enabled = input.locationEnabled
      if (!input.locationEnabled) {
        payload.latitude = null
        payload.longitude = null
        payload.location_accuracy = null
      }
    }
    try {
      const { data, error } = await supabase.from('profiles').update(payload).eq('id', userId).select().single()
      if (error) throw new Error(error.message)
      const previousPath = previousAvatarUrl
        ? getOwnedBookCoverPath(previousAvatarUrl, userId, PROFILE_AVATAR_BUCKET)
        : undefined
      if (previousPath) await removeBookCoverObjects(supabase, [previousPath], PROFILE_AVATAR_BUCKET)
      return mapProfile(data)
    } catch (cause) {
      if (uploadedAvatarPath) {
        await removeBookCoverObjects(supabase, [uploadedAvatarPath], PROFILE_AVATAR_BUCKET)
      }
      throw cause
    }
  },

  async deleteAccount() {
    const supabase = getSupabaseClient()!
    const { error } = await supabase.rpc('delete_my_account')
    if (error) throw new Error(error.message)
    const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
    if (signOutError) throw new Error(signOutError.message)
  },

  async changePassword(_userId, currentPassword, newPassword) {
    const supabase = getSupabaseClient()!
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError) throw new Error(userError.message)
    if (!user?.email) throw new Error('Tài khoản không có email để xác thực')
    const { error: reauthError } = await supabase.auth.signInWithPassword({
      email: user.email,
      password: currentPassword,
    })
    if (reauthError) throw new Error('Mật khẩu hiện tại không đúng')
    const { error } = await supabase.auth.updateUser({ password: newPassword })
    if (error) throw new Error(error.message)
  },

  getPublicBookCount() {
    return shareInFlightRequest(inFlightPublicBookCount, 'count', async () => {
      const supabase = getAnonymousSupabaseClient()
      if (!supabase) throw new Error('Tính năng này hiện chưa sẵn sàng.')
      return fetchPublicBookCount(supabase)
    })
  },

  getBooks(limit, offset = 0, filters) {
    const normalizedFilters: BookCatalogFilters = {
      search: filters?.search?.trim() || undefined,
      category: filters?.category && filters.category !== 'all' ? filters.category : undefined,
      status: filters?.status && filters.status !== 'all' ? filters.status : undefined,
      exchangeType: filters?.exchangeType && filters.exchangeType !== 'all' ? filters.exchangeType : undefined,
    }
    return shareInFlightRequest(inFlightPublicBookLists, JSON.stringify(['page', limit ?? null, offset, normalizedFilters]), async () => {
      const supabase = getSupabaseClient()!
      if (searchPublicBooksRpcAvailable && (normalizedFilters.search || normalizedFilters.category || normalizedFilters.status || normalizedFilters.exchangeType)) {
        const searchRpc = await supabase.rpc('search_public_books', {
          p_search: normalizedFilters.search ?? null,
          p_category: normalizedFilters.category ?? null,
          p_status: normalizedFilters.status ?? null,
          p_exchange_type: normalizedFilters.exchangeType ?? null,
          p_limit: limit ?? 24,
          p_offset: offset,
        })
        if (!searchRpc.error) {
          return mapBooksWithPublicProfiles(supabase, recordRows(searchRpc.data))
        }
        if (searchRpc.error.code === 'PGRST202') {
          searchPublicBooksRpcAvailable = false
          writeSessionAvailability('booki:avail:search_public_books', false)
        } else {
          throw new Error(searchRpc.error.message)
        }
      }
      const loadPage = (columns: string) => {
        let query = supabase
          .from('public_books')
          .select(columns)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
        if (normalizedFilters.category) query = query.eq('category', normalizedFilters.category)
        if (normalizedFilters.status) query = query.eq('status', normalizedFilters.status)
        if (normalizedFilters.exchangeType) query = query.eq('exchange_type', normalizedFilters.exchangeType)
        if (normalizedFilters.search) {
          const term = normalizedFilters.search
            .replaceAll('\n', ' ')
            .replaceAll('\r', ' ')
            .replace(/\\/g, '\\\\')
            .replace(/"/g, '\\"')
            .replace(/[%_]/g, '\\$&')
            .trim()
          if (term) query = query.or(`title.ilike."%${term}%",author.ilike."%${term}%",category.ilike."%${term}%",description.ilike."%${term}%"`)
        }
        if (limit !== undefined) query = query.range(offset, offset + limit - 1)
        return query
      }
      let { data, error } = await loadPage(
        publicOwnerProjectionAvailable ? PUBLIC_BOOK_LIST_COLUMNS : PUBLIC_BOOK_LIST_LEGACY_COLUMNS,
      )
      if (missingPublicOwnerProjection(error)) {
        disableMissingPublicOwnerProjection()
        const legacyResult = await loadPage(PUBLIC_BOOK_LIST_LEGACY_COLUMNS)
        data = legacyResult.data
        error = legacyResult.error
      }
      if (error) throw new Error(error.message)
      return mapBooksWithPublicProfiles(supabase, recordRows(data))
    })
  },

  getBookById(id) {
    return shareInFlightRequest(inFlightPublicBookDetails, id, async () => {
      const supabase = getSupabaseClient()!
      const loadBook = (columns: string) => supabase
        .from('public_books')
        .select(columns)
        .eq('id', id)
        .maybeSingle()
      let { data, error } = await loadBook(
        publicOwnerProjectionAvailable ? PUBLIC_BOOK_COLUMNS : PUBLIC_BOOK_LEGACY_COLUMNS,
      )
      if (missingPublicOwnerProjection(error)) {
        disableMissingPublicOwnerProjection()
        const legacyResult = await loadBook(PUBLIC_BOOK_LEGACY_COLUMNS)
        data = legacyResult.data
        error = legacyResult.error
      }
      if (error) throw new Error(error.message)
      if (!isRecord(data)) return null
      const [book] = await mapBooksWithPublicProfiles(supabase, [data])
      return book
    })
  },

  getRelatedBooks(category, excludeId, limit = 4) {
    return shareInFlightRequest(
      inFlightPublicBookLists,
      JSON.stringify(['related', category, excludeId, limit]),
      async () => {
        const supabase = getSupabaseClient()!
        const loadRelated = (columns: string) => supabase
          .from('public_books')
          .select(columns)
          .eq('category', category)
          .neq('id', excludeId)
          .eq('status', 'available')
          .order('created_at', { ascending: false })
          .limit(limit)
        let { data, error } = await loadRelated(
          publicOwnerProjectionAvailable ? PUBLIC_BOOK_LIST_COLUMNS : PUBLIC_BOOK_LIST_LEGACY_COLUMNS,
        )
        if (missingPublicOwnerProjection(error)) {
          disableMissingPublicOwnerProjection()
          const legacyResult = await loadRelated(PUBLIC_BOOK_LIST_LEGACY_COLUMNS)
          data = legacyResult.data
          error = legacyResult.error
        }
        if (error) throw new Error(error.message)
        return mapBooksWithPublicProfiles(supabase, recordRows(data))
      },
    )
  },

  async getBookImages(id) {
    const cached = cachedBookImages.get(id)
    if (cached && Date.now() - cached.cachedAt < 5 * 60_000) {
      cachedBookImages.delete(id)
      cachedBookImages.set(id, cached)
      return cached.imageUrls
    }
    if (cached) cachedBookImages.delete(id)
    return shareInFlightRequest(inFlightBookImages, id, async () => {
      const supabase = getSupabaseClient()!
      const { data, error } = await supabase
        .from('public_books')
        .select('image_urls')
        .eq('id', id)
        .maybeSingle()
      if (error) throw new Error(error.message)
      const imageUrls = bookImageUrls(data?.image_urls)
      cacheBookImages(id, imageUrls)
      return imageUrls
    })
  },

  async createBook(ownerId, ownerName, input, onProgress) {
    const supabase = getSupabaseClient()!
    const timestamp = new Date().toISOString()
    const hasNewCover = input.imageUrls.some((imageUrl) => imageUrl.startsWith('data:'))
    let storageFailureLogged = false
    if (hasNewCover) {
      logBookCreate('uploading cover')
      onProgress?.('uploading-cover')
    }
    const prepareImages = async () => {
      try {
        const images = await prepareBookImages(
          supabase,
          BOOK_COVER_BUCKET,
          ownerId,
          input.imageUrls,
          (details) => {
            storageFailureLogged = true
            logBookCreate('cover upload failed', {
              bucket: BOOK_COVER_BUCKET,
              statusCode: details.statusCode,
              error: details.message,
            })
          },
        )
        if (hasNewCover) logBookCreate('cover uploaded')
        return images
      } catch (cause) {
        if (hasNewCover && !storageFailureLogged) {
          logBookCreate('cover upload failed', {
            error: cause instanceof Error ? cause.message : 'Unexpected image processing error',
          })
        }
        throw cause
      }
    }
    const createPayload = (imageUrls: string[]) => ({
      owner_id: ownerId,
      owner_name: ownerName,
      title: input.title,
      author: input.author,
      category: input.category,
      condition: input.condition,
      exchange_type: input.exchangeType,
      description: normalizeBookDescription(input.description),
      image_urls: imageUrls,
      latitude: input.latitude,
      longitude: input.longitude,
      contact_phone: input.contactPhone,
      contact_email: input.contactEmail,
      contact_zalo_url: input.contactZaloUrl,
      contact_messenger_url: input.contactMessengerUrl,
      status: 'available',
      created_at: timestamp,
      updated_at: timestamp,
    })
    return completeBookCreation(
      prepareImages,
      async (imageUrls) => {
        const { data, error } = await supabase.from('books').insert(createPayload(imageUrls)).select(OWN_BOOK_COLUMNS).single()
        if (error) {
          logBookCreate('database insert failed', {
            code: error.code,
            error: error.message,
          })
          const message = classifyUserFacingErrorMessage(error.message, { context: 'database' })
            ?? 'Chưa thể lưu bài đăng. Dữ liệu hoặc cấu hình máy chủ đang có vấn đề.'
          throw new Error(message)
        }
        logBookCreate('completed')
        return { ...mapBook(data), ownerName }
      },
      (paths) => removeBookCoverObjects(supabase, paths),
      () => {
        logBookCreate('saving database record')
        onProgress?.('saving-record')
      },
    )
  },

  async updateBook(id, ownerId, input) {
    const supabase = getSupabaseClient()!
    const payload: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (input.title !== undefined) payload.title = input.title
    if (input.author !== undefined) payload.author = input.author
    if (input.category !== undefined) payload.category = input.category
    if (input.condition !== undefined) payload.condition = input.condition
    if (input.exchangeType !== undefined) payload.exchange_type = input.exchangeType
    Object.assign(payload, bookDescriptionUpdate(input.description))
    let oldImageUrls: string[] = []
    let newImagePaths: string[] = []
    if (input.imageUrls !== undefined) {
      const { data: existing, error: existingError } = await supabase
        .from('books')
        .select('image_urls')
        .eq('id', id)
        .eq('owner_id', ownerId)
        .single()
      if (existingError) throw new Error(existingError.message)
      oldImageUrls = (existing.image_urls as string[] | null) ?? []
      const images = await prepareBookImages(supabase, BOOK_COVER_BUCKET, ownerId, input.imageUrls)
      payload.image_urls = images.imageUrls
      newImagePaths = images.uploadedPaths
    }
    if (input.latitude !== undefined) payload.latitude = input.latitude
    if (input.longitude !== undefined) payload.longitude = input.longitude
    if (input.contactPhone !== undefined) payload.contact_phone = input.contactPhone || null
    if (input.contactEmail !== undefined) payload.contact_email = input.contactEmail || null
    if (input.contactZaloUrl !== undefined) payload.contact_zalo_url = input.contactZaloUrl || null
    if (input.contactMessengerUrl !== undefined) payload.contact_messenger_url = input.contactMessengerUrl || null
    if (input.status !== undefined) payload.status = input.status

    try {
      const { data, error } = await supabase
        .from('books')
        .update(payload)
        .eq('id', id)
        .eq('owner_id', ownerId)
        .select(OWN_BOOK_COLUMNS)
        .single()
      if (error) throw toSupabaseError(error)
      cachedBookImages.delete(id)
      const retainedImages = new Set((input.imageUrls ?? []).map((url) => getOwnedBookCoverPath(url, ownerId)))
      const replacedPaths = oldImageUrls
        .map((url) => getOwnedBookCoverPath(url, ownerId))
        .filter((path): path is string => Boolean(path && !retainedImages.has(path)))
      await removeBookCoverObjects(supabase, replacedPaths)
      return mapBook(data)
    } catch (cause) {
      await removeBookCoverObjects(supabase, newImagePaths)
      throw cause
    }
  },

  async deleteBook(id, ownerId) {
    const supabase = getSupabaseClient()!
    const { data: existing, error: loadError } = await supabase
      .from('books')
      .select('image_urls')
      .eq('id', id)
      .eq('owner_id', ownerId)
      .single()
    if (loadError) throw new Error(loadError.message)
    const { error } = await supabase.from('books').delete().eq('id', id).eq('owner_id', ownerId)
    if (error) throw new Error(error.message)
    cachedBookImages.delete(id)
    const paths = ((existing.image_urls as string[] | null) ?? [])
      .map((url) => getOwnedBookCoverPath(url, ownerId))
      .filter((path): path is string => Boolean(path))
    await removeBookCoverObjects(supabase, paths)
  },

  async getMyBooks(ownerId, limit, offset = 0) {
    const supabase = getSupabaseClient()!
    const booksRequest = supabase
      .from('books')
      .select(OWN_BOOK_COLUMNS)
      .eq('owner_id', ownerId)
      .order('created_at', { ascending: false })
    if (limit !== undefined) booksRequest.range(offset, offset + limit - 1)
    const profileRequest = supabase
      .from('public_profiles')
      .select('id, full_name, avatar_url, area_label, contact_phone, contact_email')
      .eq('id', ownerId)
    const [{ data, error }, { data: profiles, error: profileError }] = await Promise.all([
      booksRequest,
      profileRequest,
    ])
    if (error) throw new Error(error.message)
    if (profileError) throw new Error(`Không thể tải thông tin người đăng: ${profileError.message}`)
    const rows = data ?? []
    const ownProfile = profiles?.[0]
    return rows.map((row) => {
      const book = mapBook(row)
      if (!ownProfile) return book
      return {
        ...book,
        ownerName: optionalText(ownProfile.full_name) ?? book.ownerName,
        ownerAvatarUrl: optionalText(ownProfile.avatar_url),
        ownerAreaLabel: optionalText(ownProfile.area_label),
        contactPhone: book.contactPhone ?? optionalText(ownProfile.contact_phone),
        contactEmail: book.contactEmail ?? optionalText(ownProfile.contact_email),
      }
    })
  },

  async getFavoriteBookIds(userId) {
    const supabase = getSupabaseClient()!
    const { data, error } = await supabase
      .from('book_favorites')
      .select('book_id')
      .eq('user_id', userId)
    if (error) throw favoriteTableError(error)
    return (data ?? []).map((row) => row.book_id)
  },

  async setBookFavorite(userId, bookId, favorite) {
    const supabase = getSupabaseClient()!
    const result = favorite
      ? await supabase.from('book_favorites').upsert(
          { user_id: userId, book_id: bookId },
          { onConflict: 'user_id,book_id', ignoreDuplicates: true },
        )
      : await supabase
          .from('book_favorites')
          .delete()
          .eq('user_id', userId)
          .eq('book_id', bookId)
    if (result.error) throw favoriteTableError(result.error)
  },

  async reportBook(userId, bookId, reason, details) {
    const supabase = getSupabaseClient()!
    const { error } = await supabase.from('book_reports').insert({
      reporter_id: userId,
      book_id: bookId,
      reason,
      details: details?.trim() || null,
    })
    if (error) throw toSupabaseError(error)
  },

  async getMyAppRole(userId) {
    const supabase = getSupabaseClient()!
    const { data, error } = await supabase.rpc('get_my_app_role')
    if (error) throw new Error(error.message)
    const roleRow = Array.isArray(data) ? data[0] : undefined
    if (roleRow && roleRow.user_id !== userId) {
      throw new Error('Phản hồi phân quyền không khớp tài khoản hiện tại.')
    }
    const role = roleRow?.role
    return role === 'moderator' || role === 'admin' || role === 'owner' ? role : 'user'
  },

  async getStaffUsers() {
    const supabase = getSupabaseClient()!
    const { data, error } = await supabase.rpc('list_app_users_for_staff')
    if (error) throw new Error(error.message)
    return (data ?? []).map((row: Record<string, unknown>) => ({
      userId: row.user_id,
      fullName: row.full_name,
      avatarUrl: optionalText(row.avatar_url),
      role: (row.role === 'moderator' || row.role === 'admin' || row.role === 'owner'
        ? row.role
        : 'user') as AppRole,
      joinedAt: row.joined_at,
    }))
  },

  async setStaffUserRole(userId, role) {
    const supabase = getSupabaseClient()!
    const { error } = await supabase.rpc('set_app_user_role', { p_user_id: userId, p_role: role })
    if (error) throw new Error(error.message)
  },

  async getStaffSummary() {
    const supabase = getSupabaseClient()!
    const { data, error } = await supabase.rpc('get_staff_platform_summary')
    if (error) throw new Error(error.message)
    const row = Array.isArray(data) ? data[0] : undefined
    if (!row) throw new Error('Không thể tải thống kê quản trị.')
    return {
      userCount: row.user_count,
      bookCount: row.book_count,
      pendingReportCount: row.pending_report_count,
      activeRequestCount: row.active_request_count,
      completedInteractionCount: row.completed_interaction_count,
    }
  },

  async getAuditLog() {
    const supabase = getSupabaseClient()!
    const { data, error } = await supabase
      .from('app_audit_log')
      .select('id, actor_id, subject_user_id, book_id, event_type, details, created_at')
      .order('created_at', { ascending: false })
      .limit(30)
    if (error) throw new Error(error.message)
    return (data ?? []).map((row) => ({
      id: row.id,
      actorId: row.actor_id ?? undefined,
      subjectUserId: row.subject_user_id ?? undefined,
      bookId: row.book_id ?? undefined,
      eventType: row.event_type,
      details: row.details ?? {},
      createdAt: row.created_at,
    }))
  },

  async getModerationReports() {
    const supabase = getSupabaseClient()!
    const { data, error } = await supabase
      .from('book_reports')
      .select('id, reporter_id, book_id, reason, details, status, created_at')
      .order('created_at', { ascending: false })
    if (error) throw new Error(error.message)
    const reports = data ?? []
    const bookIds = [...new Set(reports.map((report) => report.book_id))]
    if (bookIds.length === 0) return []

    const { data: rows, error: booksError } = await supabase
      .from('public_books')
      .select('id, owner_id, title, status')
      .in('id', bookIds)
    if (booksError) throw new Error(booksError.message)
    const profileIds = [...new Set([
      ...(rows ?? []).map((row) => row.owner_id),
      ...reports.map((report) => report.reporter_id),
    ])]
    const { data: profiles, error: profilesError } = profileIds.length > 0
      ? await supabase.from('public_profiles').select('id, full_name').in('id', profileIds)
      : { data: [], error: null }
    if (profilesError) throw new Error(profilesError.message)
    const namesById = new Map((profiles ?? []).map((profile) => [profile.id, profile.full_name]))
    const booksById = new Map((rows ?? []).map((row) => [row.id, row]))
    return reports.map((report) => {
      const book = booksById.get(report.book_id)
      return {
        id: report.id,
        bookId: report.book_id,
        reporterId: report.reporter_id,
        reporterName: namesById.get(report.reporter_id) ?? 'Thành viên',
        reason: report.reason as BookReportReason,
        details: optionalText(report.details),
        status: (report.status ?? 'pending') as BookReportStatus,
        createdAt: report.created_at,
        book: book ? {
          id: book.id,
          title: book.title,
          ownerId: book.owner_id,
          ownerName: namesById.get(book.owner_id) ?? 'Người dùng',
          status: book.status as Book['status'],
        } : undefined,
      } satisfies BookModerationReport
    })
  },

  async getBookGuardQueue() {
    const supabase = getSupabaseClient()!
    const { data, error } = await supabase.rpc('get_book_guard_queue')
    if (error) throw new Error(error.message)
    return (data ?? []).map((row: Record<string, unknown>) => {
      const reportId = optionalText(row.report_id)
      const reportReason = optionalText(row.report_reason)
      const reportStatus = optionalText(row.report_status)
      return {
        bookId: row.book_id as string,
        ownerId: row.owner_id as string,
        ownerName: optionalText(row.owner_name) ?? 'Người dùng',
        title: row.title as string,
        author: optionalText(row.author),
        category: row.category as string,
        description: typeof row.description === 'string' ? row.description : '',
        bookStatus: row.book_status as Book['status'],
        createdAt: row.created_at as string,
        moderationStatus: row.moderation_status as BookGuardQueueItem['moderationStatus'],
        riskLevel: row.risk_level as BookGuardQueueItem['riskLevel'],
        riskReasons: Array.isArray(row.risk_reasons)
          ? row.risk_reasons.filter((reason): reason is string => typeof reason === 'string')
          : [],
        moderationSource: row.moderation_source as BookGuardQueueItem['moderationSource'],
        decision: row.moderation_decision as BookGuardQueueItem['decision'],
        reviewedAt: optionalText(row.moderation_reviewed_at),
        reviewedBy: optionalText(row.moderation_reviewed_by),
        imageReviewStatus: row.image_review_status as BookGuardQueueItem['imageReviewStatus'],
        ...(reportId && reportReason && reportStatus ? {
          report: {
            id: reportId,
            reporterId: row.reporter_id as string,
            reporterName: optionalText(row.reporter_name),
            reason: reportReason as BookReportReason,
            details: optionalText(row.report_details),
            status: reportStatus as BookReportStatus,
            createdAt: row.report_created_at as string,
          },
        } : {}),
      } satisfies BookGuardQueueItem
    })
  },

  async reviewBookGuard(bookId, decision) {
    const supabase = getSupabaseClient()!
    const { error } = await supabase.rpc('review_book_guard', {
      p_book_id: bookId,
      p_decision: decision,
    })
    if (error) throw new Error(error.message)
  },

  async updateModerationReport(reportId, status) {
    const supabase = getSupabaseClient()!
    const { error } = await supabase
      .from('book_reports')
      .update({ status })
      .eq('id', reportId)
    if (error) throw new Error(error.message)
  },

  async moderateDeleteBook(bookId) {
    const supabase = getSupabaseClient()!
    const { error } = await supabase.from('books').delete().eq('id', bookId)
    if (error) throw new Error(error.message)
  },

  async createExchangeRequest(requesterId, input) {
    const supabase = getSupabaseClient()!
    const { data, error } = await supabase.rpc('create_book_exchange_request', {
      p_book_id: input.bookId,
      p_message: input.message,
      p_offered_book_id: input.offeredBookId ?? null,
    })
    if (error) throw error
    const row = Array.isArray(data) ? data[0] : data
    if (!row) throw new Error('Không thể tạo lời đề nghị.')
    return {
      id: row.request_id,
      chatId: row.chat_id,
      bookId: input.bookId,
      offeredBookId: input.offeredBookId,
      requesterId,
      ownerId: row.owner_id,
      message: input.message.trim(),
      status: 'pending',
      createdAt: new Date().toISOString(),
    }
  },

  async getExchangeRequests(userId) {
    const supabase = getSupabaseClient()!
    const { data, error } = await supabase
      .from('exchange_requests')
      .select('id, book_id, offered_book_id, requester_id, owner_id, message, status, created_at, owner_completed_at, requester_completed_at, completed_at')
      .or(`requester_id.eq.${userId},owner_id.eq.${userId}`)
      .order('created_at', { ascending: false })
    if (error) {
      throw toSupabaseError(error)
    }
    const rows = data ?? []
    if (rows.length === 0) return []
    const bookIds = [...new Set(rows.flatMap((row) => [row.book_id, row.offered_book_id].filter(Boolean)))]
    const participantIds = [...new Set(rows.flatMap((row) => [row.requester_id, row.owner_id]))]
    const [booksResult, profilesResult, chatsResult] = await Promise.all([
      supabase.from('public_books').select('id, title, exchange_type, status').in('id', bookIds),
      supabase.from('public_profiles').select('id, full_name').in('id', participantIds),
      supabase.from('chats').select('id, book_id, owner_id, requester_id').or(`requester_id.eq.${userId},owner_id.eq.${userId}`),
    ])
    if (booksResult.error) throw toSupabaseError(booksResult.error)
    if (profilesResult.error) throw toSupabaseError(profilesResult.error)
    if (chatsResult.error) throw toSupabaseError(chatsResult.error)
    const booksById = new Map((booksResult.data ?? []).map((book) => [book.id, book]))
    const namesById = new Map((profilesResult.data ?? []).map((profile) => [profile.id, profile.full_name]))
    const chatsByParticipant = new Map((chatsResult.data ?? []).map((chat) => [
      `${chat.book_id}:${chat.owner_id}:${chat.requester_id}`,
      chat.id,
    ]))
    const chatsByPair = new Map((chatsResult.data ?? []).map((chat) => [
      `${chat.owner_id}:${chat.requester_id}`,
      chat.id,
    ]))
    return rows.map((row) => {
      const book = booksById.get(row.book_id)
      return {
        id: row.id,
        bookId: row.book_id,
        offeredBookId: row.offered_book_id ?? undefined,
        requesterId: row.requester_id,
        ownerId: row.owner_id,
        message: row.message ?? '',
        status: row.status as ExchangeRequest['status'],
        createdAt: row.created_at,
        ownerCompletedAt: row.owner_completed_at ?? undefined,
        requesterCompletedAt: row.requester_completed_at ?? undefined,
        completedAt: row.completed_at ?? undefined,
        chatId: chatsByParticipant.get(`${row.book_id}:${row.owner_id}:${row.requester_id}`)
          ?? chatsByPair.get(`${row.owner_id}:${row.requester_id}`),
        bookTitle: book?.title ?? 'Bài đăng không còn tồn tại',
        offeredBookTitle: row.offered_book_id ? booksById.get(row.offered_book_id)?.title : undefined,
        exchangeType: book?.exchange_type,
        bookStatus: book?.status,
        requesterName: namesById.get(row.requester_id) ?? 'Thành viên',
        ownerName: namesById.get(row.owner_id) ?? 'Thành viên',
      }
    })
  },

  async updateExchangeRequest(requestId, action, options = {}) {
    const supabase = getSupabaseClient()!
    if (action === 'counteroffer') {
      const { data, error } = await supabase.rpc('respond_book_exchange', {
        p_request_id: requestId,
        p_action: 'counteroffer',
        p_offered_book_id: options.offeredBookId ?? null,
        p_message: options.message ?? null,
      })
      if (error) throw toSupabaseError(error)
      return typeof data === 'string' ? data : 'counteroffer'
    }
    if (action === 'accept' || action === 'reject') {
      const { data, error } = await supabase.rpc('respond_book_exchange', {
        p_request_id: requestId,
        p_action: action,
      })
      if (error) throw toSupabaseError(error)
      return typeof data === 'string' ? data : action
    }
    if (action === 'cancel') {
      const { data, error } = await supabase.rpc('respond_book_exchange', {
        p_request_id: requestId,
        p_action: 'cancel',
      })
      if (error) {
        if (error.code === 'PGRST202') {
          const fallback = await supabase.rpc('update_book_exchange_request', {
            p_request_id: requestId,
            p_action: 'cancel',
          })
          if (fallback.error) throw toSupabaseError(fallback.error)
          return typeof fallback.data === 'string' ? fallback.data : 'cancelled'
        }
        throw toSupabaseError(error)
      }
      return typeof data === 'string' ? data : 'cancelled'
    }
    const { data, error } = await supabase.rpc('update_book_exchange_request', {
      p_request_id: requestId,
      p_action: action,
    })
    if (error) throw toSupabaseError(error)
    if (typeof data !== 'string') throw new Error('Không thể cập nhật lời đề nghị.')
    return data
  },

  async getExchangeOfferRevisions(requestId) {
    const supabase = getSupabaseClient()!
    const { data, error } = await supabase
      .from('exchange_offer_revisions')
      .select('id, exchange_request_id, offered_book_id, proposer_id, message, status, created_at')
      .eq('exchange_request_id', requestId)
      .order('created_at', { ascending: false })
    if (error) throw new Error(error.message)
    const rows = data ?? []
    const bookIds = [...new Set(rows.map((row) => row.offered_book_id))]
    const booksResult = await supabase.from('public_books').select('id,title').in('id', bookIds)
    if (booksResult.error) throw new Error(booksResult.error.message)
    const titles = new Map((booksResult.data ?? []).map((book) => [book.id, book.title]))
    return rows.map((row) => ({
      id: row.id,
      exchangeRequestId: row.exchange_request_id,
      offeredBookId: row.offered_book_id,
      offeredBookTitle: titles.get(row.offered_book_id),
      proposerId: row.proposer_id,
      message: row.message ?? '',
      status: row.status,
      createdAt: row.created_at,
    }))
  },

  async getAppointments(userId) {
    const supabase = getSupabaseClient()!
    const data = []
    for (let from = 0; ; from += 100) {
      const { data: page, error } = await supabase
        .from('book_appointments')
        .select('*')
        .or(`participant_a.eq.${userId},participant_b.eq.${userId}`)
        .order('appointment_at', { ascending: true })
        .range(from, from + 99)
      if (error) {
        throw toSupabaseError(error)
      }
      data.push(...(page ?? []))
      if (!page || page.length < 100) break
    }
    return data.map((row) => ({
      id: row.id,
      kind: row.kind,
      exchangeRequestId: row.exchange_request_id ?? undefined,
      loanId: row.loan_id ?? undefined,
      rescheduleOf: row.reschedule_of ?? undefined,
      proposerId: row.proposer_id,
      participantA: row.participant_a,
      participantB: row.participant_b,
      appointmentAt: row.appointment_at,
      endAt: row.end_at ?? undefined,
      location: row.location,
      notes: row.notes ?? undefined,
      status: row.status,
      confirmedBy: row.confirmed_by ?? undefined,
      confirmedAt: row.confirmed_at ?? undefined,
      createdAt: row.created_at,
    }))
  },

  async createAppointment(input) {
    const supabase = getSupabaseClient()!
    const { data, error } = await supabase.rpc('create_book_appointment', {
      p_kind: input.kind,
      p_exchange_request_id: input.exchangeRequestId ?? null,
      p_loan_id: input.loanId ?? null,
      p_appointment_at: input.appointmentAt,
      p_end_at: input.endAt ?? null,
      p_location: input.location,
      p_notes: input.notes ?? null,
    })
    if (error) throw toSupabaseError(error)
    const appointmentId = typeof data === 'string' ? data : null
    if (!appointmentId) throw new Error('Không thể tạo lịch hẹn.')
    const { data: row, error: loadError } = await supabase
      .from('book_appointments')
      .select('*')
      .eq('id', appointmentId)
      .single()
    if (loadError) throw toSupabaseError(loadError)
    return {
      id: row.id,
      kind: row.kind,
      exchangeRequestId: row.exchange_request_id ?? undefined,
      loanId: row.loan_id ?? undefined,
      rescheduleOf: row.reschedule_of ?? undefined,
      proposerId: row.proposer_id,
      participantA: row.participant_a,
      participantB: row.participant_b,
      appointmentAt: row.appointment_at,
      endAt: row.end_at ?? undefined,
      location: row.location,
      notes: row.notes ?? undefined,
      status: row.status,
      confirmedBy: row.confirmed_by ?? undefined,
      confirmedAt: row.confirmed_at ?? undefined,
      createdAt: row.created_at,
    }
  },

  async proposeAppointmentReschedule(input) {
    const supabase = getSupabaseClient()!
    const { data, error } = await supabase.rpc('propose_book_appointment_reschedule', {
      p_appointment_id: input.appointmentId,
      p_appointment_at: input.appointmentAt,
      p_end_at: input.endAt ?? null,
      p_location: input.location,
      p_notes: input.notes ?? null,
    })
    if (error) throw toSupabaseError(error)
    const appointmentId = typeof data === 'string' ? data : null
    if (!appointmentId) throw new Error('Không thể đề xuất giờ mới.')
    const { data: row, error: loadError } = await supabase
      .from('book_appointments')
      .select('*')
      .eq('id', appointmentId)
      .single()
    if (loadError) throw toSupabaseError(loadError)
    return {
      id: row.id,
      kind: row.kind,
      exchangeRequestId: row.exchange_request_id ?? undefined,
      loanId: row.loan_id ?? undefined,
      rescheduleOf: row.reschedule_of ?? undefined,
      proposerId: row.proposer_id,
      participantA: row.participant_a,
      participantB: row.participant_b,
      appointmentAt: row.appointment_at,
      endAt: row.end_at ?? undefined,
      location: row.location,
      notes: row.notes ?? undefined,
      status: row.status,
      confirmedBy: row.confirmed_by ?? undefined,
      confirmedAt: row.confirmed_at ?? undefined,
      createdAt: row.created_at,
    }
  },

  async respondAppointment(appointmentId, action) {
    const supabase = getSupabaseClient()!
    const { data, error } = await supabase.rpc('respond_book_appointment', {
      p_appointment_id: appointmentId,
      p_action: action,
    })
    if (error) throw toSupabaseError(error)
    return typeof data === 'string' ? data : action
  },

  async getConversation(chatId, userId) {
    const supabase = getSupabaseClient()!
    const { data: chat, error } = await supabase
      .from('chats')
      .select('id, book_id, owner_id, requester_id')
      .eq('id', chatId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!chat || ![chat.owner_id, chat.requester_id].includes(userId)) return null
    const [bookResult, profilesResult] = await Promise.all([
      supabase.from('public_books')
        .select('id, title, category, exchange_type, status, image_urls')
        .eq('id', chat.book_id)
        .maybeSingle(),
      supabase.from('public_profiles')
        .select('id, full_name')
        .in('id', [chat.owner_id, chat.requester_id]),
    ])
    if (bookResult.error) throw new Error(bookResult.error.message)
    if (profilesResult.error) throw new Error(profilesResult.error.message)
    if (!bookResult.data) return null
    const names = new Map((profilesResult.data ?? []).map((profile) => [profile.id, profile.full_name]))
    return {
      id: chat.id,
      book: {
        id: bookResult.data.id,
        title: bookResult.data.title,
        category: bookResult.data.category,
        exchangeType: bookResult.data.exchange_type,
        status: bookResult.data.status,
        imageUrls: bookResult.data.image_urls ?? [],
      },
      ownerId: chat.owner_id,
      ownerName: names.get(chat.owner_id) ?? 'Thành viên',
      requesterId: chat.requester_id,
      requesterName: names.get(chat.requester_id) ?? 'Thành viên',
    } satisfies BookConversation
  },

  async getChatMessages(chatId) {
    const supabase = getSupabaseClient()!
    const { data, error } = await supabase
      .from('messages')
      .select('id, chat_id, sender_id, body, created_at')
      .eq('chat_id', chatId)
      .order('created_at', { ascending: false })
      .limit(100)
    if (error) throw new Error(error.message)
    return (data ?? []).reverse().map((row) => ({
      id: row.id,
      chatId: row.chat_id,
      senderId: row.sender_id,
      body: row.body,
      createdAt: row.created_at,
    }))
  },

  async sendChatMessage(chatId, senderId, body) {
    const normalizedBody = body.trim()
    if (!normalizedBody || normalizedBody.length > 2000) {
      throw new Error('Tin nhắn cần có từ 1 đến 2000 ký tự.')
    }
    const supabase = getSupabaseClient()!
    const { data, error } = await supabase
      .from('messages')
      .insert({ chat_id: chatId, sender_id: senderId, body: normalizedBody })
      .select('id, chat_id, sender_id, body, created_at')
      .single()
    if (error) throw toSupabaseError(error)
    return {
      id: data.id,
      chatId: data.chat_id,
      senderId: data.sender_id,
      body: data.body,
      createdAt: data.created_at,
    }
  },

  subscribeToChatMessages(chatId, onMessage) {
    const supabase = getSupabaseClient()!
    const channel: RealtimeChannel = supabase
      .channel(`booki-chat-${chatId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'messages',
        filter: `chat_id=eq.${chatId}`,
      }, (payload) => {
        const row = payload.new as Record<string, unknown>
        if (
          typeof row.id === 'string' &&
          typeof row.chat_id === 'string' &&
          typeof row.sender_id === 'string' &&
          typeof row.body === 'string' &&
          typeof row.created_at === 'string'
        ) {
          onMessage({
            id: row.id,
            chatId: row.chat_id,
            senderId: row.sender_id,
            body: row.body,
            createdAt: row.created_at,
          })
        }
      })
      .subscribe((status, error) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn('Realtime chat updates are unavailable', error)
        }
      })
    return () => { void supabase.removeChannel(channel) }
  },

  async getReviewedInteractionIds(interactionIds) {
    if (interactionIds.length === 0) return []
    const supabase = getSupabaseClient()!
    const { data, error } = await supabase.rpc('get_my_reviewed_interactions', {
      p_interaction_ids: interactionIds,
    })
    if (error) throw new Error(error.message)
    const rows: unknown = data
    if (!Array.isArray(rows)) return []
    return rows.flatMap((row: unknown) => (
      isRecord(row) && typeof row.interaction_id === 'string' ? [row.interaction_id] : []
    ))
  },

  async getMemberReviews(memberId, limit = 5) {
    if (!memberFeedbackViewsAvailable) return []
    const supabase = getSupabaseClient()!
    const { data, error } = await supabase
      .from('public_member_reviews')
      .select('id, reviewer_name, rating, communication_rating, reliability_rating, description_rating, comment, created_at')
      .eq('reviewee_id', memberId)
      .order('created_at', { ascending: false })
      .limit(limit)
    if (error) {
      if (isMissingSchemaObject(error)) {
        memberFeedbackViewsAvailable = false
        writeSessionAvailability('booki:avail:member_feedback_views', false)
        return []
      }
      throw new Error(error.message)
    }
    return (data ?? []).map((review) => ({
      id: review.id,
      reviewerName: review.reviewer_name,
      rating: review.rating,
      communicationRating: review.communication_rating,
      reliabilityRating: review.reliability_rating,
      descriptionRating: review.description_rating,
      comment: optionalText(review.comment),
      createdAt: review.created_at,
    }))
  },

  async getMemberTrust(memberId) {
    if (!memberFeedbackViewsAvailable) {
      return { completedInteractions: 0, reviewCount: 0, averageRating: undefined }
    }
    const supabase = getSupabaseClient()!
    const { data, error } = await supabase
      .from('public_member_trust')
      .select('completed_interactions, review_count, average_rating')
      .eq('member_id', memberId)
      .maybeSingle()
    if (error) {
      if (isMissingSchemaObject(error)) {
        memberFeedbackViewsAvailable = false
        writeSessionAvailability('booki:avail:member_feedback_views', false)
        return { completedInteractions: 0, reviewCount: 0, averageRating: undefined }
      }
      throw new Error(error.message)
    }
    return {
      completedInteractions: data?.completed_interactions ?? 0,
      reviewCount: data?.review_count ?? 0,
      averageRating: data?.average_rating ?? undefined,
    }
  },

  async createExchangeReview(input) {
    const supabase = getSupabaseClient()!
    const { error } = await supabase.rpc('create_exchange_review', {
      p_interaction_id: input.interactionId,
      p_rating: input.rating,
      p_communication_rating: input.communicationRating,
      p_reliability_rating: input.reliabilityRating,
      p_description_rating: input.descriptionRating,
      p_comment: input.comment,
    })
    if (error) throw toSupabaseError(error)
  },
}

let adapter: DataAdapter | null = null

export function getAdapter(): DataAdapter {
  if (!adapter) {
    adapter = isSupabaseConfigured ? supabaseAdapter : localAdapter
  }
  return adapter
}

export function getAdapterMode(): 'supabase' | 'local' {
  return isSupabaseConfigured ? 'supabase' : 'local'
}
