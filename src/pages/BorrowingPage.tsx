import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { CalendarDays, HandHeart, ImagePlus, Search, Send, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '../components/Button'
import { BookiSelect } from '../components/BookiSelect'
import { EmptyState } from '../components/EmptyState'
import { useAuth } from '../hooks/useAuthState'
import { useToast } from '../hooks/useToast'
import { getSupabaseClient } from '../lib/supabase'
import { safeErrorMetadata, userFacingError } from '../lib/userFacingError'

type RequestStatus = 'searching' | 'has_offer' | 'confirmed' | 'fulfilled' | 'closed' | 'expired' | 'cancelled'
type RequestStatusFilter = 'open' | 'all' | RequestStatus

const REQUEST_PAGE_SIZE = 24
type BorrowingRequestPage = { rows: BorrowingRequestRow[]; count: number }

function isMissingBorrowingSchemaError(cause: unknown): boolean {
  if (!cause || typeof cause !== 'object') return false
  const record = cause as { code?: unknown; message?: unknown }
  const code = typeof record.code === 'string' ? record.code : ''
  const message = typeof record.message === 'string' ? record.message : ''
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    code === '42703' ||
    /schema cache|does not exist|could not find the/i.test(message)
  )
}

interface BorrowingRequestRow {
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
  status: RequestStatus
  created_at: string
  updated_at?: string
}

interface BorrowingOfferRow {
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

interface LoanRow {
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

interface LoanExtensionRow {
  id: string
  loan_id: string
  requester_id: string
  requested_return_date: string
  reason: string | null
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled'
}

interface BorrowingNotificationRow {
  id: string
  type: string
  title: string
  body: string
  link: string | null
  read_at: string | null
  created_at: string
}

interface PublicRequesterRow {
  id: string
  full_name: string
}

interface TargetBookOwnerRow {
  id: string
  owner_id: string
}

interface AvailableBookRow {
  id: string
  title: string
}

interface OfferRequestRow {
  id: string
  title: string
  requester_id: string
}

const STATUS_LABELS: Record<RequestStatus, string> = {
  searching: 'Đang tìm mượn',
  has_offer: 'Đã có người đề nghị',
  confirmed: 'Đang mượn sách',
  fulfilled: 'Đã tìm được sách',
  closed: 'Đã đóng yêu cầu',
  expired: 'Đã hết hạn',
  cancelled: 'Đã hủy',
}

export function BorrowingPage() {
  const { user } = useAuth()
  const { showToast } = useToast()
  const supabase = getSupabaseClient()
  const [tab, setTab] = useState<'discover' | 'mine' | 'loans'>('discover')
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState(query)
  const [statusFilter, setStatusFilter] = useState<RequestStatusFilter>('open')
  const [requestPage, setRequestPage] = useState(0)
  const [requestCount, setRequestCount] = useState(0)
  const [requestError, setRequestError] = useState(false)
  const [requests, setRequests] = useState<BorrowingRequestRow[]>([])
  const [requesters, setRequesters] = useState<Record<string, string>>({})
  const [targetBookOwners, setTargetBookOwners] = useState<Record<string, string>>({})
  const [offers, setOffers] = useState<BorrowingOfferRow[]>([])
  const [offerBookTitles, setOfferBookTitles] = useState<Record<string, string>>({})
  const [offerRequests, setOfferRequests] = useState<Record<string, OfferRequestRow>>({})
  const [offerLimit, setOfferLimit] = useState(50)
  const [loans, setLoans] = useState<LoanRow[]>([])
  const [loanTitles, setLoanTitles] = useState<Record<string, string>>({})
  const [loanExtensions, setLoanExtensions] = useState<LoanExtensionRow[]>([])
  const [notifications, setNotifications] = useState<BorrowingNotificationRow[]>([])
  const [loading, setLoading] = useState(Boolean(supabase))
  const [loadingBooks, setLoadingBooks] = useState(false)
  const [availableBooks, setAvailableBooks] = useState<AvailableBookRow[]>([])
  const [offerTarget, setOfferTarget] = useState<BorrowingRequestRow | null>(null)
  const [loansLoaded, setLoansLoaded] = useState(false)
  const [loanLoadError, setLoanLoadError] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [offerSaving, setOfferSaving] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const [editTarget, setEditTarget] = useState<BorrowingRequestRow | null>(null)
  const requestCache = useRef(new Map<string, BorrowingRequestPage>())
  const requestInFlight = useRef(new Map<string, Promise<BorrowingRequestPage>>())

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedQuery(query), 300)
    return () => window.clearTimeout(timeout)
  }, [query])

  useEffect(() => {
    if (!supabase || !user || tab === 'loans') return

    let cancelled = false
    const term = debouncedQuery.trim()
    const cacheKey = JSON.stringify([user.id, tab, statusFilter, term, requestPage, refreshKey])
    const cachedRequests = requestCache.current.get(cacheKey)

    if (cachedRequests) {
      setRequests(cachedRequests.rows)
      setRequestCount(cachedRequests.count)
      setRequestError(false)
      setLoading(false)
      return
    }

    setLoading(true)
    let request = requestInFlight.current.get(cacheKey)
    if (!request) {
      request = (async () => {
        let requestQuery = supabase
          .from('borrowing_requests')
          .select('*', { count: 'exact' })
          .order('created_at', { ascending: false })
          .range(requestPage * REQUEST_PAGE_SIZE, (requestPage + 1) * REQUEST_PAGE_SIZE - 1)
        if (statusFilter === 'open') requestQuery = requestQuery.in('status', ['searching', 'has_offer'])
        else if (statusFilter !== 'all') requestQuery = requestQuery.eq('status', statusFilter)
        if (tab === 'mine') requestQuery = requestQuery.eq('requester_id', user.id)
        if (term) {
          const safeTerm = escapePostgrestLikeTerm(term)
          requestQuery = requestQuery.or(`title.ilike."%${safeTerm}%",author.ilike."%${safeTerm}%"`)
        }

        const { data, count, error } = await requestQuery
        if (error) throw error
        return { rows: (data ?? []) as BorrowingRequestRow[], count: count ?? 0 }
      })()
      requestInFlight.current.set(cacheKey, request)
    }

    const currentRequest = request
    void currentRequest
      .then(({ rows, count }) => {
        if (cancelled) return
        const pageResult = { rows, count }
        requestCache.current.set(cacheKey, pageResult)
        if (requestCache.current.size > 30) {
          const oldestKey = requestCache.current.keys().next().value
          if (oldestKey) requestCache.current.delete(oldestKey)
        }
        setRequests(rows)
        setRequestCount(count)
        setRequestError(false)
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        if (isMissingBorrowingSchemaError(cause)) {
          setRequests([])
          setRequestCount(0)
          setRequestError(false)
          return
        }
        console.error('Unable to load borrowing requests', safeErrorMetadata(cause))
        setRequests([])
        setRequestCount(0)
        setRequestError(true)
        showToast(userFacingError(cause, 'Chưa thể tải yêu cầu mượn sách. Hãy thử lại nha.'), 'error')
      })
      .finally(() => {
        if (requestInFlight.current.get(cacheKey) === currentRequest) {
          requestInFlight.current.delete(cacheKey)
        }
        if (!cancelled) setLoading(false)
      })

    return () => { cancelled = true }
  }, [debouncedQuery, refreshKey, requestPage, statusFilter, supabase, tab, user, showToast])

  useEffect(() => {
    if (!supabase || requests.length === 0) return
    let cancelled = false
    const requesterIds = [...new Set(requests.map((request) => request.requester_id))]
    const targetBookIds = [...new Set(requests
      .map((request) => request.target_book_id)
      .filter((id): id is string => Boolean(id)))]
    void (async () => {
      try {
        const [profilesResult, booksResult] = await Promise.all([
          supabase.from('public_profiles').select('id,full_name').in('id', requesterIds),
          targetBookIds.length > 0
            ? supabase.from('public_books').select('id,owner_id').in('id', targetBookIds)
            : Promise.resolve({ data: [], error: null }),
        ])
        if (profilesResult.error) throw profilesResult.error
        if (booksResult.error) throw booksResult.error
        if (!cancelled) {
          setRequesters(Object.fromEntries(
            ((profilesResult.data ?? []) as PublicRequesterRow[]).map((profile) => [profile.id, profile.full_name]),
          ))
          setTargetBookOwners(Object.fromEntries(
            ((booksResult.data ?? []) as TargetBookOwnerRow[]).map((book) => [book.id, book.owner_id]),
          ))
        }
      } catch (cause) {
        if (!cancelled) console.error('Unable to load public borrowing requesters', safeErrorMetadata(cause))
      }
    })()
    return () => { cancelled = true }
  }, [requests, supabase])

  useEffect(() => {
    if (!supabase || !user) return
    let cancelled = false

    void (async () => {
      try {
        const [offerResult, notificationResult] = await Promise.all([
          supabase.from('borrowing_offers').select('*').order('created_at', { ascending: false }).limit(offerLimit),
          supabase.from('in_app_notifications').select('*').order('created_at', { ascending: false }).limit(20),
        ])
        if (offerResult.error) throw offerResult.error
        if (notificationResult.error) throw notificationResult.error
        if (cancelled) return
        setOffers((offerResult.data ?? []) as BorrowingOfferRow[])
        setNotifications((notificationResult.data ?? []) as BorrowingNotificationRow[])
        const bookIds = [...new Set((offerResult.data ?? [])
          .map((offer) => offer.book_id)
          .filter((id): id is string => Boolean(id)))]
        const requestIds = [...new Set((offerResult.data ?? []).map((offer) => offer.request_id))]
        const [booksResult, requestsResult] = await Promise.all([
          bookIds.length > 0
            ? supabase.from('public_books').select('id,title').in('id', bookIds)
            : Promise.resolve({ data: [], error: null }),
          requestIds.length > 0
            ? supabase.from('borrowing_requests').select('id,title,requester_id').in('id', requestIds)
            : Promise.resolve({ data: [], error: null }),
        ])
        if (booksResult.error) throw booksResult.error
        if (requestsResult.error) throw requestsResult.error
        if (!cancelled) {
          setOfferBookTitles(Object.fromEntries((booksResult.data ?? []).map((book) => [book.id, book.title])))
          setOfferRequests(Object.fromEntries(
            ((requestsResult.data ?? []) as OfferRequestRow[]).map((request) => [request.id, request]),
          ))
        }
      } catch (cause) {
        if (cancelled) return
        if (isMissingBorrowingSchemaError(cause)) {
          setOffers([])
          setNotifications([])
          return
        }
        console.error('Unable to load borrowing offers and notifications', safeErrorMetadata(cause))
        showToast(userFacingError(cause, 'Chưa thể tải đề nghị và thông báo mượn sách.'), 'error')
      }
    })()
    return () => { cancelled = true }
  }, [offerLimit, refreshKey, supabase, user, showToast])

  useEffect(() => {
    if (!supabase || !user || tab !== 'loans') return

    let cancelled = false
    void (async () => {
      try {
        const [loanResult, extensionResult] = await Promise.all([
          loadAllPages<LoanRow>((from, to) => supabase
            .from('book_loans')
            .select('*')
            .order('created_at', { ascending: false })
            .range(from, to)),
          loadAllPages<LoanExtensionRow>((from, to) => supabase
            .from('loan_extensions')
            .select('*')
            .order('created_at', { ascending: false })
            .range(from, to)),
        ])
        const requestIds = [...new Set(loanResult.map((loan) => loan.request_id))]
        const requestResult = requestIds.length > 0
          ? await supabase.from('borrowing_requests').select('id,title').in('id', requestIds)
          : { data: [], error: null }
        if (requestResult.error) throw requestResult.error
        if (cancelled) return
        setLoans(loanResult)
        setLoanTitles(Object.fromEntries((requestResult.data ?? []).map((request) => [request.id, request.title])))
        setLoanExtensions(extensionResult)
        setLoansLoaded(true)
        setLoanLoadError(false)
      } catch (cause) {
        if (cancelled) return
        if (isMissingBorrowingSchemaError(cause)) {
          setLoans([])
          setLoanExtensions([])
          setLoansLoaded(true)
          setLoanLoadError(false)
          return
        }
        console.error('Unable to load loans and extensions', safeErrorMetadata(cause))
        showToast(userFacingError(cause, 'Chưa thể tải thông tin mượn/trả. Hãy thử lại nha.'), 'error')
        setLoansLoaded(true)
        setLoanLoadError(true)
      }
    })()
    return () => { cancelled = true }
  }, [refreshKey, supabase, tab, user, showToast])

  const myLoanData = useMemo(() => {
    if (!user) return { borrowed: [] as LoanRow[], lent: [] as LoanRow[], completed: [] as LoanRow[] }
    const borrowed = loans.filter((loan) => loan.borrower_id === user.id)
    const lent = loans.filter((loan) => loan.lender_id === user.id)
    return {
      borrowed,
      lent,
      completed: [...borrowed, ...lent].filter((loan, index, all) =>
        loan.status === 'completed' && all.findIndex((item) => item.id === loan.id) === index),
    }
  }, [loans, user])

  const createRequest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving) return
    if (!user) {
      showToast('Bạn cần đăng nhập để đăng yêu cầu mượn.', 'error')
      return
    }
    if (!supabase) {
      showToast('Tính năng đăng yêu cầu mượn hiện chưa sẵn sàng.', 'error')
      return
    }
    const form = new FormData(event.currentTarget)
    const title = String(form.get('title') ?? '').trim()
    const desiredStartDate = String(form.get('desired_start_date') ?? '')
    const expectedReturnDate = String(form.get('expected_return_date') ?? '')
    if (title.length < 2) {
      showToast('Tên sách cần có ít nhất 2 ký tự.', 'error')
      return
    }
    if (desiredStartDate && expectedReturnDate && expectedReturnDate < desiredStartDate) {
      showToast('Ngày dự kiến trả không thể trước ngày muốn bắt đầu.', 'error')
      return
    }
    setSaving(true)
    let uploadedCoverPath: string | null = null
    try {
      const selectedCover = form.get('cover_image')
      const coverFile = selectedCover instanceof File && selectedCover.size > 0 ? selectedCover : null
      let coverImageUrl: string | null = null
      if (coverFile) {
        const extensions: Record<string, string> = {
          'image/webp': 'webp',
          'image/jpeg': 'jpg',
          'image/png': 'png',
        }
        const extension = extensions[coverFile.type]
        if (!extension) throw new Error('Ảnh bìa cần ở định dạng JPG, PNG hoặc WebP.')
        if (coverFile.size > 5 * 1024 * 1024) throw new Error('Ảnh bìa không được vượt quá 5 MB.')
        uploadedCoverPath = `${user.id}/borrowing/${crypto.randomUUID()}.${extension}`
        const { error: uploadError } = await supabase.storage
          .from('book-covers')
          .upload(uploadedCoverPath, coverFile, {
            cacheControl: '31536000',
            contentType: coverFile.type,
            upsert: false,
          })
        if (uploadError) throw new Error('Chưa thể tải ảnh bìa lên. Hãy kiểm tra cấu hình kho ảnh rồi thử lại.')
        coverImageUrl = supabase.storage.from('book-covers').getPublicUrl(uploadedCoverPath).data.publicUrl
      }

      const { data: requestId, error } = await supabase.rpc('create_borrowing_request', {
        p_title: title,
        p_author: String(form.get('author') ?? ''),
        p_isbn: String(form.get('isbn') ?? ''),
        p_cover_image_url: coverImageUrl,
        p_description: String(form.get('description') ?? ''),
        p_desired_start_date: String(form.get('desired_start_date') ?? '') || null,
        p_duration_days: Number(form.get('duration_days')) || null,
        p_expected_return_date: String(form.get('expected_return_date') ?? '') || null,
        p_pickup_area: String(form.get('pickup_area') ?? ''),
        p_notes: String(form.get('notes') ?? ''),
      })
      if (error) throw error
      if (!requestId) throw new Error('Không nhận được mã yêu cầu đã lưu.')
      uploadedCoverPath = null
      setCreateOpen(false)
      setTab('mine')
      setRequestPage(0)
      setRefreshKey((value) => value + 1)
      showToast('Đã đăng yêu cầu tìm mượn sách.', 'success')
    } catch (cause) {
      console.error('Unable to create borrowing request', safeErrorMetadata(cause))
      if (uploadedCoverPath) {
        const { error: cleanupError } = await supabase.storage.from('book-covers').remove([uploadedCoverPath])
        if (cleanupError) console.error('Unable to clean up failed borrowing cover upload', safeErrorMetadata(cleanupError))
      }
      showToast(userFacingError(cause, 'Chưa thể đăng yêu cầu. Kiểm tra thông tin và thử lại nha.'), 'error')
    } finally {
      setSaving(false)
    }
  }

  const editRequest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving || !supabase || !editTarget) return
    const form = new FormData(event.currentTarget)
    setSaving(true)
    try {
      const { error } = await supabase.rpc('update_borrowing_request', {
        p_request_id: editTarget.id,
        p_action: 'edit',
        p_title: String(form.get('title') ?? ''),
        p_author: String(form.get('author') ?? ''),
        p_isbn: String(form.get('isbn') ?? ''),
        p_description: String(form.get('description') ?? ''),
        p_desired_start_date: String(form.get('desired_start_date') ?? '') || null,
        p_duration_days: Number(form.get('duration_days')) || null,
        p_expected_return_date: String(form.get('expected_return_date') ?? '') || null,
        p_pickup_area: String(form.get('pickup_area') ?? ''),
        p_notes: String(form.get('notes') ?? ''),
      })
      if (error) throw error
      setEditTarget(null)
      setRefreshKey((value) => value + 1)
      showToast('Đã cập nhật yêu cầu tìm mượn.', 'success')
    } catch (cause) {
      console.error('Unable to edit borrowing request', safeErrorMetadata(cause))
      showToast(userFacingError(cause, 'Chưa thể sửa yêu cầu. Hãy kiểm tra lại thông tin nha.'), 'error')
    } finally {
      setSaving(false)
    }
  }

  const manageRequest = async (request: BorrowingRequestRow, action: 'cancel' | 'close' | 'reopen') => {
    if (!supabase) return
    const confirmation = action === 'cancel'
      ? 'Hủy yêu cầu này? Các đề nghị đang chờ sẽ bị hủy.'
      : action === 'close'
        ? 'Đóng yêu cầu đã hoàn tất?'
        : 'Mở lại yêu cầu này?'
    if (!window.confirm(confirmation)) return
    try {
      const { error } = await supabase.rpc('update_borrowing_request', {
        p_request_id: request.id,
        p_action: action,
      })
      if (error) throw error
      setRefreshKey((value) => value + 1)
      showToast(action === 'cancel' ? 'Đã hủy yêu cầu.' : action === 'close' ? 'Đã đóng yêu cầu.' : 'Đã mở lại yêu cầu.', 'success')
    } catch (cause) {
      console.error('Unable to manage borrowing request', safeErrorMetadata(cause))
      showToast(userFacingError(cause, 'Chưa thể cập nhật yêu cầu. Trạng thái hiện tại có thể đã thay đổi.'), 'error')
    }
  }

  const offerToLend = async (request: BorrowingRequestRow) => {
    if (!user) {
      showToast('Bạn cần đăng nhập để gửi đề nghị cho mượn.', 'error')
      return
    }
    if (!supabase) {
      showToast('Tính năng gửi đề nghị cho mượn hiện chưa sẵn sàng.', 'error')
      return
    }
    setOfferTarget(request)
    setAvailableBooks([])
    setLoadingBooks(true)
    try {
      let booksQuery = supabase
        .from('books')
        .select('id,title')
        .eq('owner_id', user.id)
        .eq('status', 'available')
        .in('exchange_type', ['share', 'borrow'])
        .order('title', { ascending: true })
      if (request.target_book_id) booksQuery = booksQuery.eq('id', request.target_book_id)
      const { data, error } = await booksQuery
      if (error) throw error
      setAvailableBooks((data ?? []) as AvailableBookRow[])
      if (!data?.length) {
        showToast('Bạn chưa có sách nào đang sẵn sàng cho mượn.', 'error')
        setOfferTarget(null)
      }
    } catch (cause) {
      console.error('Unable to load books available for lending', safeErrorMetadata(cause))
      showToast(userFacingError(cause, 'Chưa thể tải danh sách sách của bạn. Hãy thử lại nha.'), 'error')
      setOfferTarget(null)
    } finally {
      setLoadingBooks(false)
    }
  }

  const submitOffer = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (offerSaving || !offerTarget) return
    if (!supabase) {
      showToast('Tính năng gửi đề nghị hiện chưa sẵn sàng.', 'error')
      return
    }
    const form = new FormData(event.currentTarget)
    const startDate = String(form.get('offered_start_date') ?? '')
    const endDate = String(form.get('offered_end_date') ?? '')
    if (!form.get('book_id') || !startDate || !endDate || endDate < startDate) {
      showToast('Chọn sách và khoảng thời gian cho mượn hợp lệ.', 'error')
      return
    }
    setOfferSaving(true)
    try {
      const { data: offerId, error } = await supabase.rpc('create_borrowing_offer_for_book', {
        p_request_id: offerTarget.id,
        p_book_id: String(form.get('book_id')),
        p_message: String(form.get('message') ?? ''),
        p_start_date: startDate,
        p_end_date: endDate,
      })
      if (error) throw error
      if (!offerId) throw new Error('Không nhận được mã đề nghị đã lưu.')
      setOfferTarget(null)
      setRefreshKey((value) => value + 1)
      showToast('Đã gửi đề nghị cho mượn.', 'success')
    } catch (cause) {
      console.error('Unable to create lending offer', safeErrorMetadata(cause))
      showToast(userFacingError(cause, 'Chưa thể gửi đề nghị. Sách có thể đã được cho mượn hoặc yêu cầu đã đóng.'), 'error')
    } finally {
      setOfferSaving(false)
    }
  }

  const acceptOffer = async (offerId: string) => {
    if (!supabase) return
    try {
      const { data: loanId, error } = await supabase.rpc('accept_borrowing_offer', { p_offer_id: offerId })
      if (error) throw error
      if (!loanId) throw new Error('Không nhận được mã phiếu mượn đã tạo.')
      setTab('loans')
      setRefreshKey((value) => value + 1)
      showToast('Đã xác nhận đề nghị và tạo phiếu mượn.', 'success')
    } catch (cause) {
      console.error('Unable to accept borrowing offer', safeErrorMetadata(cause))
      showToast(userFacingError(cause, 'Chưa thể xác nhận đề nghị này.'), 'error')
    }
  }

  const respondOffer = async (offerId: string, action: 'reject' | 'withdraw') => {
    if (!supabase) return
    if (!window.confirm(action === 'withdraw' ? 'Rút đề nghị cho mượn này?' : 'Từ chối đề nghị cho mượn này?')) return
    try {
      const { error } = await supabase.rpc('respond_borrowing_offer', {
        p_offer_id: offerId,
        p_action: action,
      })
      if (error) throw error
      setRefreshKey((value) => value + 1)
      showToast(action === 'withdraw' ? 'Đã rút đề nghị cho mượn.' : 'Đã từ chối đề nghị cho mượn.', 'success')
    } catch (cause) {
      console.error('Unable to respond to borrowing offer', safeErrorMetadata(cause))
      showToast(userFacingError(cause, 'Chưa thể cập nhật đề nghị.'), 'error')
    }
  }

  const markReturned = async (loanId: string) => {
    if (!supabase) return
    try {
      const { error } = await supabase.rpc('mark_loan_returned', { p_loan_id: loanId })
      if (error) throw error
      setRefreshKey((value) => value + 1)
      showToast('Đã đánh dấu trả sách, chờ người cho mượn xác nhận.', 'success')
    } catch (cause) {
      console.error('Unable to mark loan returned', safeErrorMetadata(cause))
      showToast(userFacingError(cause, 'Chưa thể cập nhật trạng thái trả sách.'), 'error')
    }
  }

  const confirmReturn = async (loanId: string) => {
    if (!supabase) return
    try {
      const { error } = await supabase.rpc('confirm_loan_return', { p_loan_id: loanId })
      if (error) throw error
      setRefreshKey((value) => value + 1)
      showToast('Đã xác nhận nhận lại sách.', 'success')
    } catch (cause) {
      console.error('Unable to confirm returned loan', safeErrorMetadata(cause))
      showToast(userFacingError(cause, 'Chưa thể xác nhận nhận lại sách.'), 'error')
    }
  }

  const requestExtension = async (loanId: string, requestedDate: string, reason: string) => {
    if (!supabase) return false
    try {
      const { error } = await supabase.rpc('request_loan_extension', {
        p_loan_id: loanId,
        p_requested_date: requestedDate,
        p_reason: reason,
      })
      if (error) throw error
      setRefreshKey((value) => value + 1)
      showToast('Đã gửi yêu cầu gia hạn.', 'success')
      return true
    } catch (cause) {
      console.error('Unable to request loan extension', safeErrorMetadata(cause))
      showToast(userFacingError(cause, 'Chưa thể gửi gia hạn. Ngày mới phải sau ngày hẹn trả hiện tại.'), 'error')
      return false
    }
  }

  const respondExtension = async (extensionId: string, accept: boolean) => {
    if (!supabase) return
    try {
      const { error } = await supabase.rpc('respond_loan_extension', {
        p_extension_id: extensionId,
        p_accept: accept,
      })
      if (error) throw error
      setRefreshKey((value) => value + 1)
      showToast(accept ? 'Đã chấp nhận gia hạn.' : 'Đã từ chối gia hạn.', 'success')
    } catch (cause) {
      console.error('Unable to respond to loan extension', safeErrorMetadata(cause))
      showToast(userFacingError(cause, 'Chưa thể cập nhật yêu cầu gia hạn.'), 'error')
    }
  }

  const openNotification = async (notification: BorrowingNotificationRow) => {
    if (!user) return
    if (supabase && !notification.read_at) {
      const { data, error } = await supabase
        .from('in_app_notifications')
        .update({ read_at: new Date().toISOString() })
        .eq('id', notification.id)
        .eq('user_id', user.id)
        .select('id')
        .maybeSingle()
      if (error || !data) {
        const cause = error ?? new Error('Notification was not updated')
        console.error('Unable to mark borrowing notification as read', safeErrorMetadata(cause))
        showToast(userFacingError(cause, 'Chưa thể đánh dấu thông báo đã đọc. Hãy thử lại nha.'), 'error')
        return
      }
    }
    setNotifications((current) =>
      current.map((item) =>
        item.id === notification.id
          ? { ...item, read_at: new Date().toISOString() }
          : item,
      ),
    )
    if (notification.type === 'book_borrow_request') {
      setTab('discover')
      setStatusFilter('open')
      setQuery('')
      setDebouncedQuery('')
    } else {
      setTab('loans')
    }
    setRequestPage(0)
    setRefreshKey((value) => value + 1)
  }

  if (!user) return null

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-accent-yellow">CỘNG ĐỒNG CHIA SẺ</p>
          <h1 className="mt-2 text-3xl font-black tracking-tight text-text-primary sm:text-4xl">Tìm mượn sách</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-muted">Đăng yêu cầu, nhận đề nghị cho mượn và theo dõi hạn trả trong Booki.</p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <Send className="h-4 w-4" /> Đăng yêu cầu
        </Button>
      </header>

      {notifications.filter((notification) => !notification.read_at).slice(0, 3).map((notification) => (
        <button
          key={notification.id}
          type="button"
          onClick={() => void openNotification(notification)}
          className="glass-card w-full rounded-2xl border border-accent-yellow/15 p-4 text-left"
        >
          <p className="text-sm font-bold text-text-primary">{notification.title}</p>
          <p className="mt-1 text-sm text-text-muted">{notification.body}</p>
        </button>
      ))}

      {createOpen && (
        <form onSubmit={(event) => void createRequest(event)} className="glass-card grid gap-3 rounded-2xl p-4 sm:grid-cols-2 sm:p-6">
          <label className="text-sm font-medium text-text-primary sm:col-span-2">
            Tên sách <span className="text-accent-rose">*</span>
            <input name="title" required minLength={2} maxLength={200} className="field-control mt-1.5" placeholder="Ví dụ: Nhà giả kim" />
          </label>
          <label className="text-sm text-text-primary">Tác giả<input name="author" maxLength={200} className="field-control mt-1.5" /></label>
          <label className="text-sm text-text-primary">ISBN<input name="isbn" maxLength={32} className="field-control mt-1.5" /></label>
          <label className="text-sm text-text-primary sm:col-span-2">
            Ảnh bìa tham khảo (không bắt buộc)
            <span className="mt-1.5 flex min-h-11 items-center gap-2 rounded-xl border border-glass/10 bg-[rgb(var(--color-interactive-surface)/.82)] px-3 text-text-muted">
              <ImagePlus className="h-4 w-4 shrink-0 text-accent-yellow" aria-hidden="true" />
              <input name="cover_image" type="file" accept="image/png,image/jpeg,image/webp" className="min-w-0 flex-1 text-xs file:mr-3 file:rounded-lg file:border-0 file:bg-accent-yellow/10 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-accent-yellow" />
            </span>
            <span className="mt-1 block text-xs text-text-muted">JPG, PNG hoặc WebP · tối đa 5 MB</span>
          </label>
          <label className="text-sm text-text-primary sm:col-span-2">Mô tả thêm<textarea name="description" rows={3} maxLength={1000} className="field-control mt-1.5" /></label>
          <label className="text-sm text-text-primary">Ngày muốn bắt đầu<input name="desired_start_date" type="date" className="field-control mt-1.5" /></label>
          <label className="text-sm text-text-primary">Số ngày dự kiến<input name="duration_days" type="number" min={1} max={365} className="field-control mt-1.5" /></label>
          <label className="text-sm text-text-primary">Ngày dự kiến trả<input name="expected_return_date" type="date" className="field-control mt-1.5" /></label>
          <label className="text-sm text-text-primary">Khu vực nhận sách<input name="pickup_area" maxLength={200} className="field-control mt-1.5" /></label>
          <label className="text-sm text-text-primary sm:col-span-2">Ghi chú thêm<textarea name="notes" rows={2} maxLength={1000} className="field-control mt-1.5" /></label>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Hủy</Button>
            <Button type="submit" disabled={saving || !supabase}>{saving ? 'Đang đăng...' : 'Đăng yêu cầu'}</Button>
          </div>
        </form>
      )}

      {editTarget && (
        <form onSubmit={(event) => void editRequest(event)} className="glass-card grid gap-3 rounded-2xl border border-accent-yellow/20 p-4 sm:grid-cols-2 sm:p-6">
          <h2 className="text-lg font-bold text-text-primary sm:col-span-2">Sửa yêu cầu tìm mượn</h2>
          <label className="text-sm font-medium text-text-primary sm:col-span-2">
            Tên sách <span className="text-accent-rose">*</span>
            <input
              name="title"
              required
              minLength={2}
              maxLength={200}
              defaultValue={editTarget.title}
              readOnly={Boolean(editTarget.target_book_id)}
              className="field-control mt-1.5"
            />
            {editTarget.target_book_id && <span className="mt-1 block text-xs text-text-muted">Tên sách được gắn với bài đăng cụ thể.</span>}
          </label>
          <label className="text-sm text-text-primary">Tác giả<input name="author" maxLength={200} defaultValue={editTarget.author ?? ''} className="field-control mt-1.5" /></label>
          <label className="text-sm text-text-primary">ISBN<input name="isbn" maxLength={32} defaultValue={editTarget.isbn ?? ''} className="field-control mt-1.5" /></label>
          <label className="text-sm text-text-primary sm:col-span-2">Mô tả thêm<textarea name="description" rows={3} maxLength={1000} defaultValue={editTarget.description ?? ''} className="field-control mt-1.5" /></label>
          <label className="text-sm text-text-primary">Ngày muốn bắt đầu<input name="desired_start_date" type="date" defaultValue={editTarget.desired_start_date ?? ''} className="field-control mt-1.5" /></label>
          <label className="text-sm text-text-primary">Số ngày dự kiến<input name="duration_days" type="number" min={1} max={365} defaultValue={editTarget.duration_days ?? ''} className="field-control mt-1.5" /></label>
          <label className="text-sm text-text-primary">Ngày dự kiến trả<input name="expected_return_date" type="date" defaultValue={editTarget.expected_return_date ?? ''} className="field-control mt-1.5" /></label>
          <label className="text-sm text-text-primary">Khu vực nhận sách<input name="pickup_area" maxLength={200} defaultValue={editTarget.pickup_area ?? ''} className="field-control mt-1.5" /></label>
          <label className="text-sm text-text-primary sm:col-span-2">Ghi chú thêm<textarea name="notes" rows={2} maxLength={1000} defaultValue={editTarget.notes ?? ''} className="field-control mt-1.5" /></label>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => setEditTarget(null)}>Hủy</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Đang lưu...' : 'Lưu thay đổi'}</Button>
          </div>
        </form>
      )}

      {offerTarget && (
        <form onSubmit={(event) => void submitOffer(event)} className="glass-card grid gap-3 rounded-2xl border border-accent-yellow/20 p-4 sm:grid-cols-2 sm:p-6">
          <div className="flex items-start justify-between gap-3 sm:col-span-2">
            <div>
              <h2 className="text-lg font-bold text-text-primary">Đề nghị cho mượn sách</h2>
              <p className="mt-1 text-sm text-text-muted">Yêu cầu: {offerTarget.title}</p>
            </div>
            <button type="button" onClick={() => setOfferTarget(null)} aria-label="Đóng biểu mẫu đề nghị" className="rounded-lg p-2 text-text-muted hover:bg-[rgb(var(--color-interactive-surface)/.8)] hover:text-text-primary">
              <X className="h-4 w-4" />
            </button>
          </div>
          <label className="text-sm text-text-primary sm:col-span-2">
            Cuốn sách bạn sẽ cho mượn
            <select name="book_id" required disabled={loadingBooks || availableBooks.length === 0} className="field-control mt-1.5 px-3 py-3">
              <option value="">{loadingBooks ? 'Đang tải sách của bạn...' : 'Chọn sách có sẵn'}</option>
              {availableBooks.map((book) => <option key={book.id} value={book.id}>{book.title}</option>)}
            </select>
          </label>
          <label className="text-sm text-text-primary">Bắt đầu cho mượn<input name="offered_start_date" type="date" required min={getTodayVietnamDate()} defaultValue={getTodayVietnamDate()} className="field-control mt-1.5 px-3 py-2.5" /></label>
          <label className="text-sm text-text-primary">Ngày dự kiến nhận lại<input name="offered_end_date" type="date" required min={getTodayVietnamDate()} className="field-control mt-1.5 px-3 py-2.5" /></label>
          <label className="text-sm text-text-primary sm:col-span-2">Lời nhắn (không bắt buộc)<textarea name="message" rows={2} maxLength={1000} className="field-control mt-1.5 px-3 py-2.5" /></label>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => setOfferTarget(null)}>Hủy</Button>
            <Button type="submit" disabled={offerSaving || loadingBooks || availableBooks.length === 0 || !supabase}>
              {offerSaving ? 'Đang gửi…' : 'Gửi đề nghị'}
            </Button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {(['discover', 'mine', 'loans'] as const).map((item) => (
          <button key={item} type="button" onClick={() => setTab(item)} className={`filter-chip min-h-10 rounded-xl px-4 py-2 text-sm ${tab === item ? 'is-active' : ''}`}>
            {item === 'discover' ? 'Khám phá' : item === 'mine' ? 'Yêu cầu của tôi' : 'Quản lý mượn/trả'}
          </button>
        ))}
      </div>

      {tab !== 'loans' && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
            <input aria-label="Tìm theo tên sách hoặc tác giả" value={query} onChange={(event) => { setQuery(event.target.value); setRequestPage(0) }} className="field-control pl-9" placeholder="Tìm theo tên sách hoặc tác giả" />
          </label>
            <BookiSelect
              ariaLabel="Lọc trạng thái yêu cầu mượn"
              value={statusFilter}
              onChange={(value) => { setStatusFilter(value as RequestStatusFilter); setRequestPage(0) }}
              className="sm:w-52"
              options={[
                { value: 'open', label: 'Đang mở' },
                { value: 'all', label: 'Tất cả trạng thái' },
                { value: 'searching', label: 'Đang tìm mượn' },
                { value: 'has_offer', label: 'Đã có đề nghị' },
                { value: 'confirmed', label: 'Đang mượn sách' },
                { value: 'fulfilled', label: 'Đã tìm được sách' },
                { value: 'closed', label: 'Đã đóng' },
                { value: 'expired', label: 'Đã hết hạn' },
                { value: 'cancelled', label: 'Đã hủy' },
              ]}
            />
        </div>
      )}

      {tab === 'loans' ? !loansLoaded && supabase ? (
        <div className="grid gap-3 sm:grid-cols-2">{[0, 1, 2, 3].map((item) => <div key={item} className="glass-card h-48 animate-pulse rounded-2xl" />)}</div>
      ) : loanLoadError ? (
        <EmptyState title="Chưa thể tải dữ liệu mượn/trả" description="Các phiếu mượn và đề nghị chưa được cập nhật. Hãy thử tải lại." actionLabel="Thử lại" onAction={() => { setLoansLoaded(false); setRefreshKey((value) => value + 1) }} />
      ) : (
        <LoanDashboard
          borrowed={myLoanData.borrowed}
          lent={myLoanData.lent}
          completed={myLoanData.completed}
          extensions={loanExtensions}
          loanTitles={loanTitles}
          offers={offers}
          offerBookTitles={offerBookTitles}
          offerRequests={offerRequests}
          currentUserId={user.id}
          offerLimit={offerLimit}
          onLoadMoreOffers={() => setOfferLimit((limit) => limit + 50)}
          onAcceptOffer={(id) => void acceptOffer(id)}
          onRespondOffer={(id, action) => void respondOffer(id, action)}
          onMarkReturned={(id) => void markReturned(id)}
          onConfirmReturn={(id) => void confirmReturn(id)}
          onRequestExtension={requestExtension}
          onRespondExtension={(id, accept) => void respondExtension(id, accept)}
        />
      ) : loading ? (
        <div className="grid gap-3 sm:grid-cols-2">{[0, 1, 2, 3].map((item) => <div key={item} className="glass-card h-48 animate-pulse rounded-2xl" />)}</div>
      ) : requestError ? (
        <EmptyState title="Chưa thể tải danh sách" description="Kiểm tra kết nối rồi thử tải lại các yêu cầu mượn." actionLabel="Thử lại" onAction={() => setRefreshKey((value) => value + 1)} />
      ) : requests.length === 0 ? (
        <EmptyState title="Chưa có yêu cầu phù hợp" description="Thử từ khóa hoặc trạng thái khác, hoặc đăng một yêu cầu của riêng bạn." actionLabel={supabase ? 'Đăng yêu cầu' : undefined} onAction={supabase ? () => setCreateOpen(true) : undefined} />
      ) : (
        <>
        <p className="text-xs text-text-muted" aria-live="polite">
          {requestCount} yêu cầu · Trang {requestPage + 1} / {Math.max(1, Math.ceil(requestCount / REQUEST_PAGE_SIZE))}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {requests.map((request) => {
            const own = request.requester_id === user.id
            const canOffer = !request.target_book_id || targetBookOwners[request.target_book_id] === user.id
            const requestOffers = offers.filter((offer) => offer.request_id === request.id)
            return (
              <article key={request.id} className="glass-card rounded-2xl p-4 sm:p-5">
                {request.cover_image_url && (
                  <img src={request.cover_image_url} alt={`Ảnh bìa tham khảo cho ${request.title}`} loading="lazy" className="mb-3 h-40 w-full rounded-xl bg-[rgb(var(--color-interactive-surface)/.7)] object-contain" />
                )}
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-bold text-text-primary">{request.title}</h2>
                    {request.target_book_id && (
                      <Link
                        to={`/app/books/${encodeURIComponent(request.target_book_id)}`}
                        className="mt-1 inline-flex text-xs font-medium text-accent-yellow hover:underline"
                      >
                        Yêu cầu cho cuốn sách cụ thể · Xem sách
                      </Link>
                    )}
                    {request.author && <p className="mt-1 text-sm text-text-muted">{request.author}</p>}
                  </div>
                  <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${requestStatusClass(request.status)}`}>{STATUS_LABELS[request.status]}</span>
                </div>
                <p className="mt-2 text-xs text-text-muted">Người yêu cầu: <span className="font-medium text-text-primary">{requesters[request.requester_id] ?? 'Thành viên BOOKI'}</span></p>
                {request.description && <p className="mt-3 line-clamp-3 text-sm leading-relaxed text-text-muted">{request.description}</p>}
                {(request.notes || request.isbn || request.desired_start_date || request.duration_days) && (
                  <details className="mt-3 rounded-xl bg-[rgb(var(--color-interactive-surface)/.55)] px-3 py-2 text-sm text-text-muted">
                    <summary className="cursor-pointer font-semibold text-text-primary">Chi tiết yêu cầu</summary>
                    <div className="mt-2 space-y-1 text-xs">
                      {request.isbn && <p>ISBN: {request.isbn}</p>}
                      {request.desired_start_date && <p>Muốn bắt đầu: {formatDate(request.desired_start_date)}</p>}
                      {request.duration_days && <p>Thời gian mượn dự kiến: {request.duration_days} ngày</p>}
                      {request.notes && <p>Ghi chú: {request.notes}</p>}
                    </div>
                  </details>
                )}
                <div className="mt-3 flex flex-wrap gap-2 text-xs text-text-muted">
                  {request.pickup_area && <span className="rounded-lg bg-[rgb(var(--color-interactive-surface)/.7)] px-2 py-1">{request.pickup_area}</span>}
                  {request.expected_return_date && <span className="inline-flex items-center gap-1 rounded-lg bg-[rgb(var(--color-interactive-surface)/.7)] px-2 py-1"><CalendarDays className="h-3 w-3" />Trả trước {formatDate(request.expected_return_date)}</span>}
                  <span className="rounded-lg bg-[rgb(var(--color-interactive-surface)/.7)] px-2 py-1">Cập nhật {formatDate(request.updated_at ?? request.created_at)}</span>
                </div>
                {own && requestOffers.length > 0 && (
                  <div className="mt-4 space-y-2 border-t border-glass/10 pt-3">
                    {requestOffers.map((offer) => (
                      <div key={offer.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-glass/10 p-3">
                        <p className="text-sm text-text-muted">
                          <span className="font-semibold text-text-primary">{offer.book_id ? offerBookTitles[offer.book_id] ?? 'Sách đã đề nghị' : 'Đề nghị cũ chưa gắn sách'}</span>
                          {offer.message && <><br />{offer.message}</>}<br />
                          <span className="text-xs">{formatDate(offer.offered_start_date)} → {formatDate(offer.offered_end_date)} · {offerStatusLabel(offer.status)}</span>
                        </p>
                        {offer.status === 'pending' && (
                          <div className="flex gap-2">
                              {offer.book_id
                                ? <Button size="sm" onClick={() => void acceptOffer(offer.id)}>Chấp nhận</Button>
                                : <span className="self-center text-xs text-accent-yellow">Đề nghị cũ chưa ghi rõ cuốn sách; không thể chấp nhận</span>}
                            <Button size="sm" variant="outline" onClick={() => void respondOffer(offer.id, 'reject')}>Từ chối</Button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {own && (
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-glass/10 pt-3">
                    {['searching', 'has_offer'].includes(request.status) && (
                      <Button size="sm" variant="outline" onClick={() => setEditTarget(request)}>Sửa yêu cầu</Button>
                    )}
                    {['searching', 'has_offer'].includes(request.status) && (
                      <Button size="sm" variant="outline" onClick={() => void manageRequest(request, 'cancel')}>Hủy yêu cầu</Button>
                    )}
                    {request.status === 'fulfilled' && (
                      <Button size="sm" variant="outline" onClick={() => void manageRequest(request, 'close')}>Đóng yêu cầu</Button>
                    )}
                    {['cancelled', 'closed', 'expired'].includes(request.status) && (
                      <Button size="sm" variant="outline" onClick={() => void manageRequest(request, 'reopen')}>Mở lại</Button>
                    )}
                  </div>
                )}
                {!own && (
                  (() => {
                    const ownOffer = offers.find((offer) => offer.request_id === request.id && offer.lender_id === user.id)
                    return ownOffer && ['pending', 'accepted'].includes(ownOffer.status) ? (
                      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-glass/10 pt-3">
                        <span className="text-xs text-text-muted">
                          Đề nghị của bạn: {offerStatusLabel(ownOffer.status)}
                          {ownOffer.book_id ? ` · ${offerBookTitles[ownOffer.book_id] ?? 'Sách đã đề nghị'}` : ''}
                        </span>
                        {ownOffer.status === 'pending' && (
                          <Button size="sm" variant="outline" onClick={() => void respondOffer(ownOffer.id, 'withdraw')}>Rút đề nghị</Button>
                        )}
                      </div>
                    ) : ['searching', 'has_offer'].includes(request.status) && canOffer ? (
                      <Button type="button" size="sm" className="mt-4" disabled={!supabase} onClick={() => void offerToLend(request)}>
                        <HandHeart className="h-4 w-4" /> Tôi có thể cho mượn
                      </Button>
                    ) : null
                  })()
                )}
              </article>
            )
          })}
        </div>
        <div className="flex items-center justify-center gap-3">
          <Button type="button" size="sm" variant="outline" disabled={requestPage === 0 || loading} onClick={() => setRequestPage((page) => page - 1)}>Trước</Button>
          <span className="text-xs text-text-muted">{requestPage + 1} / {Math.max(1, Math.ceil(requestCount / REQUEST_PAGE_SIZE))}</span>
          <Button type="button" size="sm" variant="outline" disabled={(requestPage + 1) * REQUEST_PAGE_SIZE >= requestCount || loading} onClick={() => setRequestPage((page) => page + 1)}>Tiếp</Button>
        </div>
        </>
      )}
    </div>
  )
}

function LoanDashboard({
  borrowed,
  lent,
  completed,
  extensions,
  loanTitles,
  offers,
  offerBookTitles,
  offerRequests,
  currentUserId,
  offerLimit,
  onLoadMoreOffers,
  onAcceptOffer,
  onRespondOffer,
  onMarkReturned,
  onConfirmReturn,
  onRequestExtension,
  onRespondExtension,
}: {
  borrowed: LoanRow[]
  lent: LoanRow[]
  completed: LoanRow[]
  extensions: LoanExtensionRow[]
  loanTitles: Record<string, string>
  offers: BorrowingOfferRow[]
  offerBookTitles: Record<string, string>
  offerRequests: Record<string, OfferRequestRow>
  currentUserId: string
  offerLimit: number
  onLoadMoreOffers: () => void
  onAcceptOffer: (id: string) => void
  onRespondOffer: (id: string, action: 'withdraw' | 'reject') => void
  onMarkReturned: (id: string) => void
  onConfirmReturn: (id: string) => void
  onRequestExtension: (id: string, date: string, reason: string) => Promise<boolean>
  onRespondExtension: (id: string, accept: boolean) => void
}) {
  const [extensionLoan, setExtensionLoan] = useState<LoanRow | null>(null)
  const active = [...borrowed, ...lent].filter((loan) => loan.status === 'active' || loan.status === 'awaiting_return_confirmation')
  const visibleOffers = offers
    .filter((offer) => offer.lender_id === currentUserId || offerRequests[offer.request_id]?.requester_id === currentUserId)
    .sort((left, right) => right.created_at.localeCompare(left.created_at))
  const submitExtension = async (event: FormEvent<HTMLFormElement>, loan: LoanRow) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const requestedDate = String(form.get('requested_return_date') ?? '')
    if (!requestedDate || requestedDate <= loan.expected_return_date) {
      const input = event.currentTarget.elements.namedItem('requested_return_date')
      if (input instanceof HTMLInputElement) {
        input.setCustomValidity('Chọn ngày sau hạn trả hiện tại.')
        input.reportValidity()
        input.setCustomValidity('')
      }
      return
    }
    const accepted = await onRequestExtension(loan.id, requestedDate, String(form.get('reason') ?? '').trim())
    if (accepted) setExtensionLoan(null)
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="glass-card rounded-2xl p-4 sm:p-5 lg:col-span-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-text-primary">Đề nghị cho mượn</h2>
            <p className="mt-1 text-xs text-text-muted">Đề nghị bạn đã gửi, nhận được và lịch sử xử lý.</p>
          </div>
          {offers.length >= offerLimit && <Button size="sm" variant="outline" onClick={onLoadMoreOffers}>Tải thêm</Button>}
        </div>
        {visibleOffers.length === 0 ? (
          <p className="mt-3 text-sm text-text-muted">Chưa có đề nghị nào. Bạn có thể gửi đề nghị từ tab Khám phá.</p>
        ) : (
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {visibleOffers.map((offer) => {
              const isLender = offer.lender_id === currentUserId
              const offerRequest = offerRequests[offer.request_id]
              return (
                <article key={offer.id} className="rounded-xl border border-glass/10 p-3">
                  <p className="text-sm font-semibold text-text-primary">{offerRequest?.title ?? 'Yêu cầu mượn sách'}</p>
                  <p className="mt-1 text-xs text-text-muted">
                    {isLender ? 'Bạn đã đề nghị cho mượn' : 'Bạn nhận được đề nghị'}
                    {offer.book_id ? ` · ${offerBookTitles[offer.book_id] ?? 'Sách đã đề nghị'}` : ''}
                  </p>
                  <p className="mt-1 text-xs text-text-muted">{formatDate(offer.offered_start_date)} → {formatDate(offer.offered_end_date)} · {offerStatusLabel(offer.status)}</p>
                  {offer.message && <p className="mt-2 text-xs text-text-muted">{offer.message}</p>}
                  {offer.status === 'pending' && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {isLender
                        ? <Button size="sm" variant="outline" onClick={() => onRespondOffer(offer.id, 'withdraw')}>Rút đề nghị</Button>
                        : offerRequest?.requester_id === currentUserId && (
                          <>
                            {offer.book_id
                              ? <Button size="sm" onClick={() => onAcceptOffer(offer.id)}>Chấp nhận</Button>
                              : <span className="self-center text-xs text-accent-yellow">Đề nghị cũ chưa ghi rõ cuốn sách; không thể chấp nhận</span>}
                            <Button size="sm" variant="outline" onClick={() => onRespondOffer(offer.id, 'reject')}>Từ chối</Button>
                          </>
                        )}
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </section>
      <section className="glass-card rounded-2xl p-4 sm:p-5">
        <h2 className="font-bold text-text-primary">Sách đang theo dõi</h2>
        {active.length === 0 ? <p className="mt-3 text-sm text-text-muted">Chưa có phiếu mượn/trả đang hoạt động.</p> : (
          <div className="mt-3 space-y-3">
            {active.map((loan) => {
              const borrowing = borrowed.some((item) => item.id === loan.id)
              const remaining = daysUntil(loan.expected_return_date)
              const pendingExtensions = extensions.filter((extension) =>
                extension.loan_id === loan.id && extension.status === 'pending')
              return (
                <article key={loan.id} className="rounded-xl border border-glass/10 p-3">
                  <p className="text-sm font-semibold text-text-primary">{loanTitles[loan.request_id] ?? (borrowing ? 'Sách tôi đang mượn' : 'Sách tôi đang cho mượn')}</p>
                  <p className="mt-1 text-xs text-text-muted">{borrowing ? 'Bạn đang mượn' : 'Bạn đang cho mượn'} · Phiếu {loan.id.slice(0, 8)}</p>
                  <p className="mt-1 text-xs text-text-muted">Hạn trả: {formatDate(loan.expected_return_date)}</p>
                  {remaining < 0
                    ? <p className="mt-1 text-xs font-semibold text-accent-rose">Đã quá hạn {Math.abs(remaining)} ngày</p>
                    : remaining <= 3
                      ? <p className="mt-1 text-xs font-semibold text-accent-yellow">Còn {remaining} ngày đến hạn trả</p>
                      : null}
                  {borrowing && loan.status === 'active' && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => onMarkReturned(loan.id)}>Tôi đã trả sách</Button>
                      {pendingExtensions.length === 0
                        ? <Button size="sm" variant="outline" onClick={() => setExtensionLoan(loan)}>Xin gia hạn</Button>
                        : <span className="self-center text-xs text-accent-yellow">Đang chờ phản hồi gia hạn</span>}
                    </div>
                  )}
                  {extensionLoan?.id === loan.id && borrowing && (
                    <form className="mt-3 grid gap-2 rounded-lg border border-accent-yellow/20 bg-accent-yellow/[0.04] p-3" onSubmit={(event) => void submitExtension(event, loan)}>
                      <label className="text-xs font-medium text-text-primary">
                        Ngày trả mới
                        <input
                          name="requested_return_date"
                          type="date"
                          min={addDaysToDate(loan.expected_return_date, 1)}
                          required
                          className="field-control mt-1.5 px-3 py-2"
                        />
                      </label>
                      <label className="text-xs font-medium text-text-primary">
                        Lý do (không bắt buộc)
                        <textarea name="reason" maxLength={500} rows={2} className="field-control mt-1.5 px-3 py-2" />
                      </label>
                      <div className="flex justify-end gap-2">
                        <Button type="button" size="sm" variant="outline" onClick={() => setExtensionLoan(null)}>Hủy</Button>
                        <Button type="submit" size="sm">Gửi gia hạn</Button>
                      </div>
                    </form>
                  )}
                  {!borrowing && loan.status === 'awaiting_return_confirmation' && <Button size="sm" className="mt-3" onClick={() => onConfirmReturn(loan.id)}>Xác nhận đã nhận lại</Button>}
                  {!borrowing && pendingExtensions.map((extension) => (
                    <div key={extension.id} className="mt-3 rounded-lg border border-accent-yellow/20 bg-accent-yellow/[0.05] p-2">
                      <p className="text-xs text-text-muted">Yêu cầu gia hạn đến {formatDate(extension.requested_return_date)}{extension.reason ? ` · ${extension.reason}` : ''}</p>
                      <div className="mt-2 flex gap-2">
                        <Button size="sm" onClick={() => onRespondExtension(extension.id, true)}>Chấp nhận</Button>
                        <Button size="sm" variant="outline" onClick={() => onRespondExtension(extension.id, false)}>Từ chối</Button>
                      </div>
                    </div>
                  ))}
                  <details className="mt-3 border-t border-glass/10 pt-2 text-xs text-text-muted">
                    <summary className="cursor-pointer font-semibold text-text-primary">Chi tiết phiếu mượn</summary>
                    <div className="mt-2 space-y-1">
                      <p>Ngày bắt đầu: {formatDate(loan.start_date)}</p>
                      <p>Trạng thái: {loan.status === 'active' ? 'Đang mượn' : 'Chờ xác nhận đã nhận sách'}</p>
                      {loan.book_id && <p>Mã sách: {loan.book_id}</p>}
                    </div>
                  </details>
                </article>
              )
            })}
          </div>
        )}
      </section>
      <section className="glass-card rounded-2xl p-4 sm:p-5">
        <h2 className="font-bold text-text-primary">Giao dịch đã hoàn tất</h2>
        {completed.length === 0 ? <p className="mt-3 text-sm text-text-muted">Chưa có giao dịch hoàn tất.</p> : (
          <div className="mt-3 space-y-2">
            {completed.map((loan) => (
              <p key={loan.id} className="rounded-xl border border-glass/10 p-3 text-sm text-text-muted">Hoàn tất ngày {loan.completed_at ? formatDate(loan.completed_at.slice(0, 10)) : '—'}</p>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

function formatDate(value: string) {
  const date = new Date(`${value.slice(0, 10)}T12:00:00+07:00`)
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium' }).format(date)
}

function offerStatusLabel(status: BorrowingOfferRow['status']) {
  const labels: Record<BorrowingOfferRow['status'], string> = {
    pending: 'Đang chờ',
    accepted: 'Đã được chấp nhận',
    rejected: 'Đã bị từ chối',
    withdrawn: 'Đã rút',
    cancelled: 'Đã hủy',
  }
  return labels[status]
}

function addDaysToDate(value: string, days: number) {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day + days))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

async function loadAllPages<T>(
  loadPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
) {
  const rows: T[] = []
  for (let from = 0; ; from += 100) {
    const { data, error } = await loadPage(from, from + 99)
    if (error) throw new Error(error.message)
    const page = data ?? []
    rows.push(...page)
    if (page.length < 100) return rows
  }
}

function daysUntil(value: string) {
  const todayVietnam = new Date(`${getTodayVietnamDate()}T12:00:00+07:00`).getTime()
  const target = new Date(`${value.slice(0, 10)}T12:00:00+07:00`).getTime()
  return Math.ceil((target - todayVietnam) / 86400000)
}

function getTodayVietnamDate() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function escapePostgrestLikeTerm(value: string) {
  return value
    .replaceAll('\n', ' ')
    .replaceAll('\r', ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/[%_]/g, '\\$&')
}

function requestStatusClass(status: RequestStatus) {
  if (status === 'searching') return 'border-accent-teal/25 bg-accent-teal/[0.08] text-accent-teal'
  if (status === 'has_offer') return 'border-accent-yellow/25 bg-accent-yellow/[0.08] text-accent-yellow'
  if (status === 'confirmed') return 'border-accent-blue/25 bg-accent-blue/[0.08] text-accent-blue'
  if (status === 'fulfilled') return 'border-accent-lime/25 bg-accent-lime/[0.08] text-accent-lime'
  if (status === 'cancelled' || status === 'expired') return 'border-accent-rose/20 bg-accent-rose/[0.06] text-accent-rose'
  return 'border-glass/10 bg-[rgb(var(--color-interactive-surface)/.55)] text-text-muted'
}
