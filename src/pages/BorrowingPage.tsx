import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { CalendarDays, HandHeart, ImagePlus, Search, Send, X } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { Button } from '../components/Button'
import { BookiSelect } from '../components/BookiSelect'
import { EmptyState } from '../components/EmptyState'
import { useAuth } from '../hooks/useAuthState'
import { useToast } from '../hooks/useToast'
import {
  addDaysToDateKey,
  getTodayVietnamDateKey,
  parseIsoDateKey,
  validateBorrowingOfferForm,
  validateBorrowingRequestForm,
  validateLoanExtensionForm,
  type BorrowingFieldKey,
  type BorrowingFormValues,
} from '../lib/borrowingValidation'
import { getAdapterMode } from '../lib/dataAdapter'
import { localBorrowingStore } from '../lib/localBorrowing'
import { normalizeBookSearch } from '../lib/search'
import { getSupabaseClient } from '../lib/supabase'
import { safeErrorMetadata, userFacingError } from '../lib/userFacingError'
import type { Book } from '../types/book'

type RequestStatus = 'searching' | 'has_offer' | 'confirmed' | 'fulfilled' | 'closed' | 'expired' | 'cancelled'
type RequestStatusFilter = 'open' | 'all' | RequestStatus

const REQUEST_PAGE_SIZE = 24
const BORROWING_NOTIFICATION_TYPES = new Set([
  'book_borrow_request',
  'borrowing_offer',
  'borrowing_confirmed',
  'borrowing_offer_withdrawn',
  'borrowing_offer_rejected',
  'borrowing_offer_not_selected',
  'loan_extension',
  'extension_accepted',
  'extension_rejected',
  'return_confirmation',
  'loan_return_confirmed',
  'loan_reminder',
])

type BorrowingRequestPage = { rows: BorrowingRequestRow[]; count: number }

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

const EMPTY_FORM_VALUES: BorrowingFormValues = {
  title: '',
  author: '',
  isbn: '',
  description: '',
  desiredStartDate: '',
  durationDays: '',
  expectedReturnDate: '',
  pickupArea: '',
  notes: '',
}

function toFormValues(request: BorrowingRequestRow): BorrowingFormValues {
  return {
    title: request.title,
    author: request.author ?? '',
    isbn: request.isbn ?? '',
    description: request.description ?? '',
    desiredStartDate: request.desired_start_date ?? '',
    durationDays: request.duration_days ? String(request.duration_days) : '',
    expectedReturnDate: request.expected_return_date ?? '',
    pickupArea: request.pickup_area ?? '',
    notes: request.notes ?? '',
  }
}

export function BorrowingPage() {
  const { user } = useAuth()
  const { showToast } = useToast()
  const navigate = useNavigate()
  const isLocalMode = getAdapterMode() === 'local'
  const supabase = getSupabaseClient()
  const [tab, setTab] = useState<'discover' | 'mine' | 'loans'>('discover')
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState(query)
  const [statusFilter, setStatusFilter] = useState<RequestStatusFilter>('open')
  const [requestPage, setRequestPage] = useState(0)
  const [requestCount, setRequestCount] = useState(0)
  const [requestError, setRequestError] = useState<string | null>(null)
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
  const [loading, setLoading] = useState(Boolean(supabase) || isLocalMode)
  const [loadingBooks, setLoadingBooks] = useState(false)
  const [availableBooks, setAvailableBooks] = useState<AvailableBookRow[]>([])
  const [offerTarget, setOfferTarget] = useState<BorrowingRequestRow | null>(null)
  const [offerBookId, setOfferBookId] = useState('')
  const [offerStartDate, setOfferStartDate] = useState(() => getTodayVietnamDateKey())
  const [offerEndDate, setOfferEndDate] = useState('')
  const [offerMessage, setOfferMessage] = useState('')
  const [offerErrors, setOfferErrors] = useState<Partial<Record<'book_id' | 'offered_start_date' | 'offered_end_date' | 'message', string>>>({})
  const [offerSubmitError, setOfferSubmitError] = useState<string | null>(null)
  const [loansLoaded, setLoansLoaded] = useState(false)
  const [loanLoadError, setLoanLoadError] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [createValues, setCreateValues] = useState<BorrowingFormValues>(EMPTY_FORM_VALUES)
  const [createCoverFile, setCreateCoverFile] = useState<File | null>(null)
  const [createAutoReturn, setCreateAutoReturn] = useState(true)
  const [createErrors, setCreateErrors] = useState<Partial<Record<BorrowingFieldKey, string>>>({})
  const [createSubmitError, setCreateSubmitError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [offerSaving, setOfferSaving] = useState(false)
  const [busyActionId, setBusyActionId] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [editTarget, setEditTarget] = useState<BorrowingRequestRow | null>(null)
  const [editValues, setEditValues] = useState<BorrowingFormValues>(EMPTY_FORM_VALUES)
  const [editErrors, setEditErrors] = useState<Partial<Record<BorrowingFieldKey, string>>>({})
  const [editSubmitError, setEditSubmitError] = useState<string | null>(null)
  const actionLockRef = useRef(false)
  const createFileInputRef = useRef<HTMLInputElement>(null)
  const requestCache = useRef(new Map<string, BorrowingRequestPage>())
  const requestInFlight = useRef(new Map<string, Promise<BorrowingRequestPage>>())

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedQuery(query), 300)
    return () => window.clearTimeout(timeout)
  }, [query])

  useEffect(() => {
    if (!user || tab === 'loans') return

    let cancelled = false
    if (isLocalMode) {
      queueMicrotask(() => {
        if (cancelled) return
        const all = localBorrowingStore.getRequests()
        const term = normalizeBookSearch(debouncedQuery.trim())
        const filtered = all.filter((req) => {
          if (statusFilter === 'open' && !['searching', 'has_offer'].includes(req.status)) return false
          if (statusFilter !== 'open' && statusFilter !== 'all' && req.status !== statusFilter) return false
          if (tab === 'mine' && req.requester_id !== user.id) return false
          if (!term) return true
          return normalizeBookSearch(`${req.title} ${req.author ?? ''}`).includes(term)
        })
        const start = requestPage * REQUEST_PAGE_SIZE
        setRequests(filtered.slice(start, start + REQUEST_PAGE_SIZE))
        setRequestCount(filtered.length)
        setRequestError(null)
        setLoading(false)
      })
      return () => { cancelled = true }
    }

    if (!supabase) {
      queueMicrotask(() => {
        if (cancelled) return
        setLoading(false)
        setRequestError('Tính năng tìm mượn sách hiện chưa được cấu hình kết nối máy chủ.')
      })
      return () => { cancelled = true }
    }

    const term = debouncedQuery.trim()
    const cacheKey = JSON.stringify([user.id, tab, statusFilter, term, requestPage, refreshKey])
    const cachedRequests = requestCache.current.get(cacheKey)

    if (cachedRequests) {
      queueMicrotask(() => {
        if (cancelled) return
        setRequests(cachedRequests.rows)
        setRequestCount(cachedRequests.count)
        setRequestError(null)
        setLoading(false)
      })
      return () => { cancelled = true }
    }

    queueMicrotask(() => {
      if (!cancelled) setLoading(true)
    })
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
        setRequestError(null)
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        console.error('Unable to load borrowing requests', safeErrorMetadata(cause))
        const message = userFacingError(cause, 'Chưa thể tải yêu cầu mượn sách. Hãy thử lại nha.')
        setRequests([])
        setRequestCount(0)
        setRequestError(message)
      })
      .finally(() => {
        if (requestInFlight.current.get(cacheKey) === currentRequest) {
          requestInFlight.current.delete(cacheKey)
        }
        if (!cancelled) setLoading(false)
      })

    return () => { cancelled = true }
  }, [debouncedQuery, isLocalMode, refreshKey, requestPage, statusFilter, supabase, tab, user])

  useEffect(() => {
    if (requests.length === 0) return
    let cancelled = false
    if (isLocalMode) {
      queueMicrotask(() => {
        if (cancelled) return
        try {
          const users = JSON.parse(localStorage.getItem('sgn_users') ?? '[]') as Array<{ id: string; fullName: string }>
          const books = JSON.parse(localStorage.getItem('sgn_books') ?? '[]') as Book[]
          setRequesters(Object.fromEntries(users.map((entry) => [entry.id, entry.fullName])))
          setTargetBookOwners(Object.fromEntries(books.map((book) => [book.id, book.ownerId])))
        } catch {
          // Ignore malformed local storage
        }
      })
      return () => { cancelled = true }
    }
    if (!supabase) return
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
  }, [isLocalMode, requests, supabase])

  useEffect(() => {
    if (!user) return
    let cancelled = false
    if (isLocalMode) {
      queueMicrotask(() => {
        if (cancelled) return
        const localRequests = localBorrowingStore.getRequests()
        const requestMap = Object.fromEntries(
          localRequests.map((req) => [req.id, { id: req.id, title: req.title, requester_id: req.requester_id }]),
        )
        const localOffers = localBorrowingStore.getOffers().filter(
          (offer) => offer.lender_id === user.id || requestMap[offer.request_id]?.requester_id === user.id,
        )
        let bookMap: Record<string, string>
        try {
          const books = JSON.parse(localStorage.getItem('sgn_books') ?? '[]') as Book[]
          bookMap = Object.fromEntries(books.map((book) => [book.id, book.title]))
        } catch {
          bookMap = {}
        }
        setOffers(localOffers)
        setOfferBookTitles(bookMap)
        setOfferRequests(requestMap)
        setNotifications(localBorrowingStore.getNotifications(user.id))
      })
      return () => { cancelled = true }
    }
    if (!supabase) return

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
        console.error('Unable to load borrowing offers and notifications', safeErrorMetadata(cause))
        showToast(userFacingError(cause, 'Chưa thể tải đề nghị và thông báo mượn sách.'), 'error')
      }
    })()
    return () => { cancelled = true }
  }, [isLocalMode, offerLimit, refreshKey, supabase, user, showToast])

  useEffect(() => {
    if (!user || tab !== 'loans') return
    let cancelled = false
    if (isLocalMode) {
      queueMicrotask(() => {
        if (cancelled) return
        const localLoans = localBorrowingStore.getLoans(user.id)
        const loanIds = new Set(localLoans.map((loan) => loan.id))
        const localRequests = localBorrowingStore.getRequests()
        setLoans(localLoans)
        setLoanTitles(Object.fromEntries(localRequests.map((req) => [req.id, req.title])))
        setLoanExtensions(localBorrowingStore.getExtensions(loanIds))
        setLoansLoaded(true)
        setLoanLoadError(null)
      })
      return () => { cancelled = true }
    }
    if (!supabase) {
      queueMicrotask(() => {
        if (cancelled) return
        setLoansLoaded(true)
        setLoanLoadError('Tính năng quản lý mượn/trả hiện chưa được cấu hình kết nối máy chủ.')
      })
      return () => { cancelled = true }
    }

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
        setLoanLoadError(null)
      } catch (cause) {
        if (cancelled) return
        console.error('Unable to load loans and extensions', safeErrorMetadata(cause))
        setLoansLoaded(true)
        setLoanLoadError(userFacingError(cause, 'Chưa thể tải thông tin mượn/trả. Hãy thử lại nha.'))
      }
    })()
    return () => { cancelled = true }
  }, [isLocalMode, refreshKey, supabase, tab, user])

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

  const updateCreateField = (field: keyof BorrowingFormValues, value: string) => {
    setCreateValues((current) => {
      const next = { ...current, [field]: value }
      if (field === 'expectedReturnDate') {
        setCreateAutoReturn(value.trim() === '')
      } else if (
        (field === 'desiredStartDate' || field === 'durationDays') &&
        createAutoReturn
      ) {
        const start = field === 'desiredStartDate' ? value : next.desiredStartDate
        const dur = field === 'durationDays' ? value : next.durationDays
        if (parseIsoDateKey(start) && /^\d+$/.test(dur.trim())) {
          const days = Number(dur.trim())
          if (days >= 1 && days <= 365) {
            const computed = addDaysToDateKey(start, days)
            if (computed) next.expectedReturnDate = computed
          }
        }
      }
      return next
    })
    setCreateErrors((current) => {
      const next = { ...current }
      delete next[field === 'desiredStartDate' ? 'desired_start_date' : field === 'durationDays' ? 'duration_days' : field === 'expectedReturnDate' ? 'expected_return_date' : field === 'pickupArea' ? 'pickup_area' : field]
      if (field === 'desiredStartDate' || field === 'durationDays' || field === 'expectedReturnDate') {
        delete next.expected_return_date
        delete next.duration_days
      }
      return next
    })
    setCreateSubmitError(null)
  }

  const updateEditField = (field: keyof BorrowingFormValues, value: string) => {
    setEditValues((current) => ({ ...current, [field]: value }))
    setEditErrors((current) => {
      const next = { ...current }
      delete next[field === 'desiredStartDate' ? 'desired_start_date' : field === 'durationDays' ? 'duration_days' : field === 'expectedReturnDate' ? 'expected_return_date' : field === 'pickupArea' ? 'pickup_area' : field]
      if (field === 'desiredStartDate' || field === 'durationDays' || field === 'expectedReturnDate') {
        delete next.expected_return_date
        delete next.duration_days
      }
      return next
    })
    setEditSubmitError(null)
  }

  const createRequest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving || actionLockRef.current) return
    if (!user) {
      showToast('Bạn cần đăng nhập để đăng yêu cầu mượn.', 'error')
      return
    }
    const { errors, parsed } = validateBorrowingRequestForm(createValues, {
      allowPastStart: false,
      coverFile: createCoverFile,
    })
    if (Object.keys(errors).length > 0) {
      setCreateErrors(errors)
      setCreateSubmitError('Vui lòng kiểm tra lại các trường được đánh dấu bên dưới.')
      return
    }
    setCreateErrors({})
    setCreateSubmitError(null)
    actionLockRef.current = true
    setSaving(true)

    if (isLocalMode) {
      try {
        let coverDataUrl: string | null = null
        if (createCoverFile) {
          coverDataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Không thể đọc ảnh bìa.'))
            reader.onerror = () => reject(reader.error ?? new Error('Không thể đọc ảnh bìa.'))
            reader.readAsDataURL(createCoverFile)
          })
        }
        localBorrowingStore.createRequest(user.id, {
          ...parsed,
          coverImageUrl: coverDataUrl,
        })
        setCreateOpen(false)
        setCreateValues(EMPTY_FORM_VALUES)
        setCreateCoverFile(null)
        setCreateAutoReturn(true)
        if (createFileInputRef.current) createFileInputRef.current.value = ''
        setTab('mine')
        setRequestPage(0)
        setRefreshKey((value) => value + 1)
        showToast('Đã đăng yêu cầu tìm mượn sách.', 'success')
      } catch (cause) {
        const msg = userFacingError(cause, 'Chưa thể đăng yêu cầu. Kiểm tra thông tin và thử lại nha.')
        setCreateSubmitError(msg)
        showToast(msg, 'error')
      } finally {
        actionLockRef.current = false
        setSaving(false)
      }
      return
    }

    if (!supabase) {
      actionLockRef.current = false
      setSaving(false)
      setCreateSubmitError('Tính năng đăng yêu cầu mượn hiện chưa sẵn sàng.')
      return
    }

    let uploadedCoverPath: string | null = null
    try {
      let coverImageUrl: string | null = null
      if (createCoverFile) {
        const extensions: Record<string, string> = {
          'image/webp': 'webp',
          'image/jpeg': 'jpg',
          'image/png': 'png',
        }
        const extension = extensions[createCoverFile.type]
        if (!extension) throw new Error('Ảnh bìa cần ở định dạng JPG, PNG hoặc WebP.')
        uploadedCoverPath = `${user.id}/borrowing/${crypto.randomUUID()}.${extension}`
        const { error: uploadError } = await supabase.storage
          .from('book-covers')
          .upload(uploadedCoverPath, createCoverFile, {
            cacheControl: '31536000',
            contentType: createCoverFile.type,
            upsert: false,
          })
        if (uploadError) throw uploadError
        coverImageUrl = supabase.storage.from('book-covers').getPublicUrl(uploadedCoverPath).data.publicUrl
      }

      const { data: requestId, error } = await supabase.rpc('create_borrowing_request', {
        p_title: parsed.title,
        p_author: parsed.author,
        p_isbn: parsed.isbn,
        p_cover_image_url: coverImageUrl,
        p_description: parsed.description,
        p_desired_start_date: parsed.desiredStartDate,
        p_duration_days: parsed.durationDays,
        p_expected_return_date: parsed.expectedReturnDate,
        p_pickup_area: parsed.pickupArea,
        p_notes: parsed.notes,
      })
      if (error) throw error
      if (!requestId) throw new Error('Không nhận được mã yêu cầu đã lưu.')
      uploadedCoverPath = null
      setCreateOpen(false)
      setCreateValues(EMPTY_FORM_VALUES)
      setCreateCoverFile(null)
      setCreateAutoReturn(true)
      if (createFileInputRef.current) createFileInputRef.current.value = ''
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
      const message = userFacingError(cause, 'Chưa thể đăng yêu cầu. Kiểm tra thông tin và thử lại nha.')
      setCreateSubmitError(message)
      showToast(message, 'error')
    } finally {
      actionLockRef.current = false
      setSaving(false)
    }
  }

  const startEditRequest = (request: BorrowingRequestRow) => {
    setCreateOpen(false)
    setOfferTarget(null)
    setEditTarget(request)
    setEditValues(toFormValues(request))
    setEditErrors({})
    setEditSubmitError(null)
  }

  const editRequest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving || actionLockRef.current || !editTarget || !user) return
    const { errors, parsed } = validateBorrowingRequestForm(editValues, { allowPastStart: true })
    if (Object.keys(errors).length > 0) {
      setEditErrors(errors)
      setEditSubmitError('Vui lòng kiểm tra lại các trường được đánh dấu bên dưới.')
      return
    }
    setEditErrors({})
    setEditSubmitError(null)
    actionLockRef.current = true
    setSaving(true)
    try {
      if (isLocalMode) {
        localBorrowingStore.updateRequest(user.id, editTarget.id, 'edit', parsed)
      } else {
        if (!supabase) throw new Error('Tính năng sửa yêu cầu hiện chưa sẵn sàng.')
        const { error } = await supabase.rpc('update_borrowing_request', {
          p_request_id: editTarget.id,
          p_action: 'edit',
          p_title: parsed.title,
          p_author: parsed.author,
          p_isbn: parsed.isbn,
          p_description: parsed.description,
          p_desired_start_date: parsed.desiredStartDate,
          p_duration_days: parsed.durationDays,
          p_expected_return_date: parsed.expectedReturnDate,
          p_pickup_area: parsed.pickupArea,
          p_notes: parsed.notes,
        })
        if (error) throw error
      }
      setEditTarget(null)
      setRefreshKey((value) => value + 1)
      showToast('Đã cập nhật yêu cầu tìm mượn.', 'success')
    } catch (cause) {
      console.error('Unable to edit borrowing request', safeErrorMetadata(cause))
      const message = userFacingError(cause, 'Chưa thể sửa yêu cầu. Hãy kiểm tra lại thông tin nha.')
      setEditSubmitError(message)
      showToast(message, 'error')
    } finally {
      actionLockRef.current = false
      setSaving(false)
    }
  }

  const manageRequest = async (request: BorrowingRequestRow, action: 'cancel' | 'close' | 'reopen') => {
    if (actionLockRef.current || !user) return
    const confirmation = action === 'cancel'
      ? 'Hủy yêu cầu này? Các đề nghị đang chờ sẽ bị hủy.'
      : action === 'close'
        ? 'Đóng yêu cầu đã hoàn tất?'
        : 'Mở lại yêu cầu này?'
    if (!window.confirm(confirmation)) return
    actionLockRef.current = true
    setBusyActionId(request.id)
    try {
      if (isLocalMode) {
        localBorrowingStore.updateRequest(user.id, request.id, action)
      } else {
        if (!supabase) return
        const { error } = await supabase.rpc('update_borrowing_request', {
          p_request_id: request.id,
          p_action: action,
        })
        if (error) throw error
      }
      setRefreshKey((value) => value + 1)
      showToast(action === 'cancel' ? 'Đã hủy yêu cầu.' : action === 'close' ? 'Đã đóng yêu cầu.' : 'Đã mở lại yêu cầu.', 'success')
    } catch (cause) {
      console.error('Unable to manage borrowing request', safeErrorMetadata(cause))
      showToast(userFacingError(cause, 'Chưa thể cập nhật yêu cầu. Trạng thái hiện tại có thể đã thay đổi.'), 'error')
    } finally {
      actionLockRef.current = false
      setBusyActionId(null)
    }
  }

  const offerToLend = async (request: BorrowingRequestRow) => {
    if (!user) {
      showToast('Bạn cần đăng nhập để gửi đề nghị cho mượn.', 'error')
      return
    }
    setCreateOpen(false)
    setEditTarget(null)
    setOfferTarget(request)
    setOfferBookId(request.target_book_id ?? '')
    setOfferStartDate(getTodayVietnamDateKey())
    setOfferEndDate(request.expected_return_date ?? '')
    setOfferMessage('')
    setOfferErrors({})
    setOfferSubmitError(null)
    setAvailableBooks([])
    setLoadingBooks(true)
    try {
      if (isLocalMode) {
        const books = JSON.parse(localStorage.getItem('sgn_books') ?? '[]') as Book[]
        const mine = books
          .filter((book) =>
            book.ownerId === user.id &&
            book.status === 'available' &&
            (book.exchangeType === 'share' || book.exchangeType === 'borrow') &&
            (!request.target_book_id || book.id === request.target_book_id))
          .map((book) => ({ id: book.id, title: book.title }))
        setAvailableBooks(mine)
        if (mine.length === 1) setOfferBookId(mine[0].id)
        if (mine.length === 0) {
          showToast('Bạn chưa có sách nào đang sẵn sàng cho mượn.', 'error')
          setOfferTarget(null)
        }
        return
      }
      if (!supabase) {
        showToast('Tính năng gửi đề nghị cho mượn hiện chưa sẵn sàng.', 'error')
        setOfferTarget(null)
        return
      }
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
      const rows = (data ?? []) as AvailableBookRow[]
      setAvailableBooks(rows)
      if (rows.length === 1) setOfferBookId(rows[0].id)
      if (!rows.length) {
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
    if (offerSaving || actionLockRef.current || !offerTarget || !user) return
    const errors = validateBorrowingOfferForm({
      bookId: offerBookId,
      startDate: offerStartDate,
      endDate: offerEndDate,
      message: offerMessage,
    })
    if (Object.keys(errors).length > 0) {
      setOfferErrors(errors)
      setOfferSubmitError('Vui lòng kiểm tra lại thông tin đề nghị.')
      return
    }
    setOfferErrors({})
    setOfferSubmitError(null)
    actionLockRef.current = true
    setOfferSaving(true)
    try {
      if (isLocalMode) {
        localBorrowingStore.createOffer(user.id, offerTarget.id, offerBookId, offerMessage, offerStartDate, offerEndDate)
      } else {
        if (!supabase) throw new Error('Tính năng gửi đề nghị hiện chưa sẵn sàng.')
        const { data: offerId, error } = await supabase.rpc('create_borrowing_offer_for_book', {
          p_request_id: offerTarget.id,
          p_book_id: offerBookId,
          p_message: offerMessage,
          p_start_date: offerStartDate,
          p_end_date: offerEndDate,
        })
        if (error) throw error
        if (!offerId) throw new Error('Không nhận được mã đề nghị đã lưu.')
      }
      setOfferTarget(null)
      setRefreshKey((value) => value + 1)
      showToast('Đã gửi đề nghị cho mượn.', 'success')
    } catch (cause) {
      console.error('Unable to create lending offer', safeErrorMetadata(cause))
      const message = userFacingError(cause, 'Chưa thể gửi đề nghị. Sách có thể đã được cho mượn hoặc yêu cầu đã đóng.')
      setOfferSubmitError(message)
      showToast(message, 'error')
    } finally {
      actionLockRef.current = false
      setOfferSaving(false)
    }
  }

  const acceptOffer = async (offerId: string) => {
    if (actionLockRef.current || !user) return
    actionLockRef.current = true
    setBusyActionId(offerId)
    try {
      if (isLocalMode) {
        localBorrowingStore.acceptOffer(user.id, offerId)
      } else {
        if (!supabase) return
        const { data: loanId, error } = await supabase.rpc('accept_borrowing_offer', { p_offer_id: offerId })
        if (error) throw error
        if (!loanId) throw new Error('Không nhận được mã phiếu mượn đã tạo.')
      }
      setTab('loans')
      setRefreshKey((value) => value + 1)
      showToast('Đã xác nhận đề nghị và tạo phiếu mượn.', 'success')
    } catch (cause) {
      console.error('Unable to accept borrowing offer', safeErrorMetadata(cause))
      showToast(userFacingError(cause, 'Chưa thể xác nhận đề nghị này.'), 'error')
    } finally {
      actionLockRef.current = false
      setBusyActionId(null)
    }
  }

  const respondOffer = async (offerId: string, action: 'reject' | 'withdraw') => {
    if (actionLockRef.current || !user) return
    if (!window.confirm(action === 'withdraw' ? 'Rút đề nghị cho mượn này?' : 'Từ chối đề nghị cho mượn này?')) return
    actionLockRef.current = true
    setBusyActionId(offerId)
    try {
      if (isLocalMode) {
        localBorrowingStore.respondOffer(user.id, offerId, action)
      } else {
        if (!supabase) return
        const { error } = await supabase.rpc('respond_borrowing_offer', {
          p_offer_id: offerId,
          p_action: action,
        })
        if (error) throw error
      }
      setRefreshKey((value) => value + 1)
      showToast(action === 'withdraw' ? 'Đã rút đề nghị cho mượn.' : 'Đã từ chối đề nghị cho mượn.', 'success')
    } catch (cause) {
      console.error('Unable to respond to borrowing offer', safeErrorMetadata(cause))
      showToast(userFacingError(cause, 'Chưa thể cập nhật đề nghị.'), 'error')
    } finally {
      actionLockRef.current = false
      setBusyActionId(null)
    }
  }

  const markReturned = async (loanId: string) => {
    if (actionLockRef.current || !user) return
    actionLockRef.current = true
    setBusyActionId(loanId)
    try {
      if (isLocalMode) {
        localBorrowingStore.markReturned(user.id, loanId)
      } else {
        if (!supabase) return
        const { error } = await supabase.rpc('mark_loan_returned', { p_loan_id: loanId })
        if (error) throw error
      }
      setRefreshKey((value) => value + 1)
      showToast('Đã đánh dấu trả sách, chờ người cho mượn xác nhận.', 'success')
    } catch (cause) {
      console.error('Unable to mark loan returned', safeErrorMetadata(cause))
      showToast(userFacingError(cause, 'Chưa thể cập nhật trạng thái trả sách.'), 'error')
    } finally {
      actionLockRef.current = false
      setBusyActionId(null)
    }
  }

  const confirmReturn = async (loanId: string) => {
    if (actionLockRef.current || !user) return
    actionLockRef.current = true
    setBusyActionId(loanId)
    try {
      if (isLocalMode) {
        localBorrowingStore.confirmReturn(user.id, loanId)
      } else {
        if (!supabase) return
        const { error } = await supabase.rpc('confirm_loan_return', { p_loan_id: loanId })
        if (error) throw error
      }
      setRefreshKey((value) => value + 1)
      showToast('Đã xác nhận nhận lại sách.', 'success')
    } catch (cause) {
      console.error('Unable to confirm returned loan', safeErrorMetadata(cause))
      showToast(userFacingError(cause, 'Chưa thể xác nhận nhận lại sách.'), 'error')
    } finally {
      actionLockRef.current = false
      setBusyActionId(null)
    }
  }

  const requestExtension = async (loanId: string, requestedDate: string, reason: string) => {
    if (actionLockRef.current || !user) return false
    actionLockRef.current = true
    setBusyActionId(loanId)
    try {
      if (isLocalMode) {
        localBorrowingStore.requestExtension(user.id, loanId, requestedDate, reason)
      } else {
        if (!supabase) return false
        const { error } = await supabase.rpc('request_loan_extension', {
          p_loan_id: loanId,
          p_requested_date: requestedDate,
          p_reason: reason,
        })
        if (error) throw error
      }
      setRefreshKey((value) => value + 1)
      showToast('Đã gửi yêu cầu gia hạn.', 'success')
      return true
    } catch (cause) {
      console.error('Unable to request loan extension', safeErrorMetadata(cause))
      showToast(userFacingError(cause, 'Chưa thể gửi gia hạn. Ngày mới phải sau ngày hẹn trả hiện tại.'), 'error')
      return false
    } finally {
      actionLockRef.current = false
      setBusyActionId(null)
    }
  }

  const respondExtension = async (extensionId: string, accept: boolean) => {
    if (actionLockRef.current || !user) return
    actionLockRef.current = true
    setBusyActionId(extensionId)
    try {
      if (isLocalMode) {
        localBorrowingStore.respondExtension(user.id, extensionId, accept)
      } else {
        if (!supabase) return
        const { error } = await supabase.rpc('respond_loan_extension', {
          p_extension_id: extensionId,
          p_accept: accept,
        })
        if (error) throw error
      }
      setRefreshKey((value) => value + 1)
      showToast(accept ? 'Đã chấp nhận gia hạn.' : 'Đã từ chối gia hạn.', 'success')
    } catch (cause) {
      console.error('Unable to respond to loan extension', safeErrorMetadata(cause))
      showToast(userFacingError(cause, 'Chưa thể cập nhật yêu cầu gia hạn.'), 'error')
    } finally {
      actionLockRef.current = false
      setBusyActionId(null)
    }
  }

  const openNotification = async (notification: BorrowingNotificationRow) => {
    if (!user) return
    if (isLocalMode) {
      localBorrowingStore.markNotificationRead(user.id, notification.id)
    } else if (supabase && !notification.read_at) {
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
    if (notification.link && notification.link !== '/app/borrowing' && notification.link.startsWith('/')) {
      navigate(notification.link)
      return
    }
    if (notification.type === 'book_borrow_request' || notification.type === 'borrowing_offer') {
      setTab(notification.type === 'book_borrow_request' ? 'discover' : 'loans')
      if (notification.type === 'book_borrow_request') {
        setStatusFilter('open')
        setQuery('')
        setDebouncedQuery('')
      }
    } else {
      setTab('loans')
    }
    setRequestPage(0)
    setRefreshKey((value) => value + 1)
  }

  if (!user) return null

  const unreadBorrowingNotifications = notifications
    .filter((notification) => !notification.read_at && BORROWING_NOTIFICATION_TYPES.has(notification.type))
    .slice(0, 3)

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-accent-yellow">CỘNG ĐỒNG CHIA SẺ</p>
          <h1 className="mt-2 text-3xl font-black tracking-tight text-text-primary sm:text-4xl">Tìm mượn sách</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-muted">Đăng yêu cầu, nhận đề nghị cho mượn và theo dõi hạn trả trong Booki.</p>
        </div>
        <Button onClick={() => { setEditTarget(null); setCreateSubmitError(null); setCreateOpen(true) }}>
          <Send className="h-4 w-4" /> Đăng yêu cầu
        </Button>
      </header>

      {unreadBorrowingNotifications.map((notification) => (
        <button
          key={notification.id}
          type="button"
          onClick={() => void openNotification(notification)}
          className="glass-card w-full rounded-2xl border border-accent-yellow/15 p-4 text-left transition-colors hover:border-accent-yellow/35"
        >
          <p className="text-sm font-bold text-text-primary">{notification.title}</p>
          <p className="mt-1 text-sm text-text-muted">{notification.body}</p>
        </button>
      ))}

      {createOpen && (
        <form noValidate onSubmit={(event) => void createRequest(event)} className="glass-card grid gap-3 rounded-2xl p-4 sm:grid-cols-2 sm:p-6">
          <div className="flex items-start justify-between gap-3 sm:col-span-2">
            <div>
              <h2 className="text-lg font-bold text-text-primary">Đăng yêu cầu tìm mượn</h2>
              <p className="mt-1 text-xs text-text-muted">Các trường có dấu <span className="text-accent-rose">*</span> là bắt buộc; các thông tin còn lại có thể bỏ trống.</p>
            </div>
            <button type="button" onClick={() => setCreateOpen(false)} aria-label="Đóng biểu mẫu đăng yêu cầu" className="rounded-lg p-2 text-text-muted hover:bg-[rgb(var(--color-interactive-surface)/.8)] hover:text-text-primary">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="min-w-0 sm:col-span-2">
            <label htmlFor="create-title" className="block text-sm font-medium text-text-primary">
              Tên sách <span className="text-accent-rose">*</span>
            </label>
            <input
              id="create-title"
              name="title"
              value={createValues.title}
              onChange={(event) => updateCreateField('title', event.target.value)}
              maxLength={200}
              aria-invalid={Boolean(createErrors.title)}
              aria-describedby={createErrors.title ? 'create-title-error' : undefined}
              className="field-control mt-1.5"
              placeholder="Ví dụ: Nhà giả kim"
            />
            {createErrors.title && <p id="create-title-error" role="alert" className="mt-1 text-xs text-accent-rose">{createErrors.title}</p>}
          </div>
          <div className="min-w-0">
            <label htmlFor="create-author" className="block text-sm text-text-primary">Tác giả</label>
            <input
              id="create-author"
              name="author"
              value={createValues.author}
              onChange={(event) => updateCreateField('author', event.target.value)}
              maxLength={200}
              aria-invalid={Boolean(createErrors.author)}
              className="field-control mt-1.5"
            />
            {createErrors.author && <p role="alert" className="mt-1 text-xs text-accent-rose">{createErrors.author}</p>}
          </div>
          <div className="min-w-0">
            <label htmlFor="create-isbn" className="block text-sm text-text-primary">ISBN</label>
            <input
              id="create-isbn"
              name="isbn"
              value={createValues.isbn}
              onChange={(event) => updateCreateField('isbn', event.target.value)}
              maxLength={32}
              aria-invalid={Boolean(createErrors.isbn)}
              className="field-control mt-1.5"
            />
            {createErrors.isbn && <p role="alert" className="mt-1 text-xs text-accent-rose">{createErrors.isbn}</p>}
          </div>
          <div className="min-w-0 sm:col-span-2">
            <label htmlFor="create-cover" className="block text-sm text-text-primary">Ảnh bìa tham khảo (không bắt buộc)</label>
            <span className="mt-1.5 flex min-h-11 items-center gap-2 rounded-xl border border-glass/10 bg-[rgb(var(--color-interactive-surface)/.82)] px-3 text-text-muted">
              <ImagePlus className="h-4 w-4 shrink-0 text-accent-yellow" aria-hidden="true" />
              <input
                ref={createFileInputRef}
                id="create-cover"
                name="cover_image"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => {
                  setCreateCoverFile(event.currentTarget.files?.[0] ?? null)
                  setCreateErrors((current) => {
                    const next = { ...current }
                    delete next.cover_image
                    return next
                  })
                }}
                className="min-w-0 flex-1 text-xs file:mr-3 file:rounded-lg file:border-0 file:bg-accent-yellow/10 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-accent-yellow"
              />
            </span>
            <span className="mt-1 block text-xs text-text-muted">JPG, PNG hoặc WebP · tối đa 5 MB</span>
            {createErrors.cover_image && <p role="alert" className="mt-1 text-xs text-accent-rose">{createErrors.cover_image}</p>}
          </div>
          <div className="min-w-0 sm:col-span-2">
            <label htmlFor="create-description" className="block text-sm text-text-primary">Mô tả thêm</label>
            <textarea
              id="create-description"
              name="description"
              value={createValues.description}
              onChange={(event) => updateCreateField('description', event.target.value)}
              rows={3}
              maxLength={1000}
              className="field-control mt-1.5"
            />
            {createErrors.description && <p role="alert" className="mt-1 text-xs text-accent-rose">{createErrors.description}</p>}
          </div>
          <div className="min-w-0">
            <label htmlFor="create-start-date" className="block text-sm text-text-primary">Ngày muốn bắt đầu</label>
            <input
              id="create-start-date"
              name="desired_start_date"
              type="date"
              min={getTodayVietnamDateKey()}
              value={createValues.desiredStartDate}
              onChange={(event) => updateCreateField('desiredStartDate', event.target.value)}
              aria-invalid={Boolean(createErrors.desired_start_date)}
              className="field-control mt-1.5 w-full min-w-0"
            />
            {createErrors.desired_start_date && <p role="alert" className="mt-1 text-xs text-accent-rose">{createErrors.desired_start_date}</p>}
          </div>
          <div className="min-w-0">
            <label htmlFor="create-duration" className="block text-sm text-text-primary">Số ngày dự kiến</label>
            <input
              id="create-duration"
              name="duration_days"
              type="number"
              min={1}
              max={365}
              step={1}
              value={createValues.durationDays}
              onChange={(event) => updateCreateField('durationDays', event.target.value)}
              aria-invalid={Boolean(createErrors.duration_days)}
              className="field-control mt-1.5 w-full min-w-0"
              placeholder="Ví dụ: 14"
            />
            {createErrors.duration_days && <p role="alert" className="mt-1 text-xs text-accent-rose">{createErrors.duration_days}</p>}
          </div>
          <div className="min-w-0">
            <label htmlFor="create-return-date" className="block text-sm text-text-primary">Ngày dự kiến trả</label>
            <input
              id="create-return-date"
              name="expected_return_date"
              type="date"
              min={createValues.desiredStartDate ? (addDaysToDateKey(createValues.desiredStartDate, 1) ?? getTodayVietnamDateKey()) : getTodayVietnamDateKey()}
              value={createValues.expectedReturnDate}
              onChange={(event) => updateCreateField('expectedReturnDate', event.target.value)}
              aria-invalid={Boolean(createErrors.expected_return_date)}
              className="field-control mt-1.5 w-full min-w-0"
            />
            {createErrors.expected_return_date && <p role="alert" className="mt-1 text-xs text-accent-rose">{createErrors.expected_return_date}</p>}
          </div>
          <div className="min-w-0">
            <label htmlFor="create-pickup" className="block text-sm text-text-primary">Khu vực nhận sách</label>
            <input
              id="create-pickup"
              name="pickup_area"
              value={createValues.pickupArea}
              onChange={(event) => updateCreateField('pickupArea', event.target.value)}
              maxLength={200}
              className="field-control mt-1.5 w-full min-w-0"
              placeholder="Ví dụ: Quận 3, TP. HCM"
            />
            {createErrors.pickup_area && <p role="alert" className="mt-1 text-xs text-accent-rose">{createErrors.pickup_area}</p>}
          </div>
          <div className="min-w-0 sm:col-span-2">
            <label htmlFor="create-notes" className="block text-sm text-text-primary">Ghi chú thêm</label>
            <textarea
              id="create-notes"
              name="notes"
              value={createValues.notes}
              onChange={(event) => updateCreateField('notes', event.target.value)}
              rows={2}
              maxLength={1000}
              className="field-control mt-1.5"
            />
            {createErrors.notes && <p role="alert" className="mt-1 text-xs text-accent-rose">{createErrors.notes}</p>}
          </div>
          {createSubmitError && (
            <p role="alert" className="rounded-xl border border-accent-rose/25 bg-accent-rose/10 p-3 text-sm text-accent-rose sm:col-span-2">
              {createSubmitError}
            </p>
          )}
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" variant="outline" disabled={saving} onClick={() => setCreateOpen(false)}>Hủy</Button>
            <Button type="submit" disabled={saving || (!supabase && !isLocalMode)}>{saving ? 'Đang đăng...' : 'Đăng yêu cầu'}</Button>
          </div>
        </form>
      )}

      {editTarget && (
        <form noValidate onSubmit={(event) => void editRequest(event)} className="glass-card grid gap-3 rounded-2xl border border-accent-yellow/20 p-4 sm:grid-cols-2 sm:p-6">
          <div className="flex items-start justify-between gap-3 sm:col-span-2">
            <h2 className="text-lg font-bold text-text-primary">Sửa yêu cầu tìm mượn</h2>
            <button type="button" onClick={() => setEditTarget(null)} aria-label="Đóng biểu mẫu sửa yêu cầu" className="rounded-lg p-2 text-text-muted hover:bg-[rgb(var(--color-interactive-surface)/.8)] hover:text-text-primary">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="min-w-0 sm:col-span-2">
            <label htmlFor="edit-title" className="block text-sm font-medium text-text-primary">
              Tên sách <span className="text-accent-rose">*</span>
            </label>
            <input
              id="edit-title"
              name="title"
              maxLength={200}
              value={editValues.title}
              onChange={(event) => updateEditField('title', event.target.value)}
              readOnly={Boolean(editTarget.target_book_id)}
              aria-invalid={Boolean(editErrors.title)}
              className="field-control mt-1.5"
            />
            {editTarget.target_book_id && <span className="mt-1 block text-xs text-text-muted">Tên sách được gắn với bài đăng cụ thể.</span>}
            {editErrors.title && <p role="alert" className="mt-1 text-xs text-accent-rose">{editErrors.title}</p>}
          </div>
          <div className="min-w-0">
            <label htmlFor="edit-author" className="block text-sm text-text-primary">Tác giả</label>
            <input id="edit-author" name="author" maxLength={200} value={editValues.author} onChange={(event) => updateEditField('author', event.target.value)} className="field-control mt-1.5" />
          </div>
          <div className="min-w-0">
            <label htmlFor="edit-isbn" className="block text-sm text-text-primary">ISBN</label>
            <input id="edit-isbn" name="isbn" maxLength={32} value={editValues.isbn} onChange={(event) => updateEditField('isbn', event.target.value)} className="field-control mt-1.5" />
          </div>
          <div className="min-w-0 sm:col-span-2">
            <label htmlFor="edit-description" className="block text-sm text-text-primary">Mô tả thêm</label>
            <textarea id="edit-description" name="description" rows={3} maxLength={1000} value={editValues.description} onChange={(event) => updateEditField('description', event.target.value)} className="field-control mt-1.5" />
          </div>
          <div className="min-w-0">
            <label htmlFor="edit-start-date" className="block text-sm text-text-primary">Ngày muốn bắt đầu</label>
            <input id="edit-start-date" name="desired_start_date" type="date" value={editValues.desiredStartDate} onChange={(event) => updateEditField('desiredStartDate', event.target.value)} aria-invalid={Boolean(editErrors.desired_start_date)} className="field-control mt-1.5 w-full min-w-0" />
            {editErrors.desired_start_date && <p role="alert" className="mt-1 text-xs text-accent-rose">{editErrors.desired_start_date}</p>}
          </div>
          <div className="min-w-0">
            <label htmlFor="edit-duration" className="block text-sm text-text-primary">Số ngày dự kiến</label>
            <input id="edit-duration" name="duration_days" type="number" min={1} max={365} step={1} value={editValues.durationDays} onChange={(event) => updateEditField('durationDays', event.target.value)} aria-invalid={Boolean(editErrors.duration_days)} className="field-control mt-1.5 w-full min-w-0" />
            {editErrors.duration_days && <p role="alert" className="mt-1 text-xs text-accent-rose">{editErrors.duration_days}</p>}
          </div>
          <div className="min-w-0">
            <label htmlFor="edit-return-date" className="block text-sm text-text-primary">Ngày dự kiến trả</label>
            <input id="edit-return-date" name="expected_return_date" type="date" value={editValues.expectedReturnDate} onChange={(event) => updateEditField('expectedReturnDate', event.target.value)} aria-invalid={Boolean(editErrors.expected_return_date)} className="field-control mt-1.5 w-full min-w-0" />
            {editErrors.expected_return_date && <p role="alert" className="mt-1 text-xs text-accent-rose">{editErrors.expected_return_date}</p>}
          </div>
          <div className="min-w-0">
            <label htmlFor="edit-pickup" className="block text-sm text-text-primary">Khu vực nhận sách</label>
            <input id="edit-pickup" name="pickup_area" maxLength={200} value={editValues.pickupArea} onChange={(event) => updateEditField('pickupArea', event.target.value)} className="field-control mt-1.5 w-full min-w-0" />
          </div>
          <div className="min-w-0 sm:col-span-2">
            <label htmlFor="edit-notes" className="block text-sm text-text-primary">Ghi chú thêm</label>
            <textarea id="edit-notes" name="notes" rows={2} maxLength={1000} value={editValues.notes} onChange={(event) => updateEditField('notes', event.target.value)} className="field-control mt-1.5" />
          </div>
          {editSubmitError && (
            <p role="alert" className="rounded-xl border border-accent-rose/25 bg-accent-rose/10 p-3 text-sm text-accent-rose sm:col-span-2">
              {editSubmitError}
            </p>
          )}
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" variant="outline" disabled={saving} onClick={() => setEditTarget(null)}>Hủy</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Đang lưu...' : 'Lưu thay đổi'}</Button>
          </div>
        </form>
      )}

      {offerTarget && (
        <form noValidate onSubmit={(event) => void submitOffer(event)} className="glass-card grid gap-3 rounded-2xl border border-accent-yellow/20 p-4 sm:grid-cols-2 sm:p-6">
          <div className="flex items-start justify-between gap-3 sm:col-span-2">
            <div>
              <h2 className="text-lg font-bold text-text-primary">Đề nghị cho mượn sách</h2>
              <p className="mt-1 text-sm text-text-muted">Yêu cầu: {offerTarget.title}</p>
            </div>
            <button type="button" onClick={() => setOfferTarget(null)} aria-label="Đóng biểu mẫu đề nghị" className="rounded-lg p-2 text-text-muted hover:bg-[rgb(var(--color-interactive-surface)/.8)] hover:text-text-primary">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="min-w-0 sm:col-span-2">
            <label htmlFor="offer-book" className="block text-sm text-text-primary">
              Cuốn sách bạn sẽ cho mượn <span className="text-accent-rose">*</span>
            </label>
            <select
              id="offer-book"
              name="book_id"
              value={offerBookId}
              onChange={(event) => {
                setOfferBookId(event.target.value)
                setOfferErrors((current) => ({ ...current, book_id: undefined }))
              }}
              disabled={loadingBooks || availableBooks.length === 0}
              aria-invalid={Boolean(offerErrors.book_id)}
              className="field-control mt-1.5 px-3 py-3"
            >
              <option value="">{loadingBooks ? 'Đang tải sách của bạn...' : 'Chọn sách có sẵn'}</option>
              {availableBooks.map((book) => <option key={book.id} value={book.id}>{book.title}</option>)}
            </select>
            {offerErrors.book_id && <p role="alert" className="mt-1 text-xs text-accent-rose">{offerErrors.book_id}</p>}
          </div>
          <div className="min-w-0">
            <label htmlFor="offer-start" className="block text-sm text-text-primary">
              Bắt đầu cho mượn <span className="text-accent-rose">*</span>
            </label>
            <input
              id="offer-start"
              name="offered_start_date"
              type="date"
              min={getTodayVietnamDateKey()}
              value={offerStartDate}
              onChange={(event) => {
                setOfferStartDate(event.target.value)
                setOfferErrors((current) => ({ ...current, offered_start_date: undefined, offered_end_date: undefined }))
              }}
              aria-invalid={Boolean(offerErrors.offered_start_date)}
              className="field-control mt-1.5 w-full min-w-0 px-3 py-2.5"
            />
            {offerErrors.offered_start_date && <p role="alert" className="mt-1 text-xs text-accent-rose">{offerErrors.offered_start_date}</p>}
          </div>
          <div className="min-w-0">
            <label htmlFor="offer-end" className="block text-sm text-text-primary">
              Ngày dự kiến nhận lại <span className="text-accent-rose">*</span>
            </label>
            <input
              id="offer-end"
              name="offered_end_date"
              type="date"
              min={offerStartDate || getTodayVietnamDateKey()}
              value={offerEndDate}
              onChange={(event) => {
                setOfferEndDate(event.target.value)
                setOfferErrors((current) => ({ ...current, offered_end_date: undefined }))
              }}
              aria-invalid={Boolean(offerErrors.offered_end_date)}
              className="field-control mt-1.5 w-full min-w-0 px-3 py-2.5"
            />
            {offerErrors.offered_end_date && <p role="alert" className="mt-1 text-xs text-accent-rose">{offerErrors.offered_end_date}</p>}
          </div>
          <div className="min-w-0 sm:col-span-2">
            <label htmlFor="offer-message" className="block text-sm text-text-primary">Lời nhắn (không bắt buộc)</label>
            <textarea
              id="offer-message"
              name="message"
              rows={2}
              maxLength={1000}
              value={offerMessage}
              onChange={(event) => setOfferMessage(event.target.value)}
              className="field-control mt-1.5 px-3 py-2.5"
            />
            {offerErrors.message && <p role="alert" className="mt-1 text-xs text-accent-rose">{offerErrors.message}</p>}
          </div>
          {offerSubmitError && (
            <p role="alert" className="rounded-xl border border-accent-rose/25 bg-accent-rose/10 p-3 text-sm text-accent-rose sm:col-span-2">
              {offerSubmitError}
            </p>
          )}
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" variant="outline" disabled={offerSaving} onClick={() => setOfferTarget(null)}>Hủy</Button>
            <Button type="submit" disabled={offerSaving || loadingBooks || availableBooks.length === 0 || (!supabase && !isLocalMode)}>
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
          <label className="relative block flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
            <input aria-label="Tìm theo tên sách hoặc tác giả" value={query} onChange={(event) => { setQuery(event.target.value); setRequestPage(0) }} className="field-control py-2.5 pl-10 pr-4 text-sm" placeholder="Tìm theo tên sách hoặc tác giả" />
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

      {tab === 'loans' ? !loansLoaded && (supabase || isLocalMode) ? (
        <div className="grid gap-3 sm:grid-cols-2">{[0, 1, 2, 3].map((item) => <div key={item} className="glass-card h-48 animate-pulse rounded-2xl" />)}</div>
      ) : loanLoadError ? (
        <EmptyState title="Chưa thể tải dữ liệu mượn/trả" description={loanLoadError} actionLabel="Thử lại" onAction={() => { setLoansLoaded(false); setLoanLoadError(null); setRefreshKey((value) => value + 1) }} />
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
          busyId={busyActionId}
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
        <EmptyState title="Chưa thể tải danh sách" description={requestError} actionLabel="Thử lại" onAction={() => setRefreshKey((value) => value + 1)} />
      ) : requests.length === 0 ? (
        <EmptyState title="Chưa có yêu cầu phù hợp" description="Thử từ khóa hoặc trạng thái khác, hoặc đăng một yêu cầu của riêng bạn." actionLabel={supabase || isLocalMode ? 'Đăng yêu cầu' : undefined} onAction={supabase || isLocalMode ? () => setCreateOpen(true) : undefined} />
      ) : (
        <>
          <p className="text-xs text-text-muted" aria-live="polite">
            {requestCount} yêu cầu · Trang {requestPage + 1} / {Math.max(1, Math.ceil(requestCount / REQUEST_PAGE_SIZE))}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {requests.map((request) => (
              <BorrowingRequestCard
                key={request.id}
                request={request}
                currentUserId={user.id}
                requesterName={requesters[request.requester_id] ?? 'Thành viên BOOKI'}
                canOffer={!request.target_book_id || targetBookOwners[request.target_book_id] === user.id}
                offers={offers}
                offerBookTitles={offerBookTitles}
                busyActionId={busyActionId}
                canUseAction={Boolean(supabase || isLocalMode)}
                onAcceptOffer={(id) => void acceptOffer(id)}
                onRespondOffer={(id, action) => void respondOffer(id, action)}
                onEdit={() => startEditRequest(request)}
                onManage={(action) => void manageRequest(request, action)}
                onOfferToLend={() => void offerToLend(request)}
              />
            ))}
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

function BorrowingRequestCard({
  request,
  currentUserId,
  requesterName,
  canOffer,
  offers,
  offerBookTitles,
  busyActionId,
  canUseAction,
  onAcceptOffer,
  onRespondOffer,
  onEdit,
  onManage,
  onOfferToLend,
}: {
  request: BorrowingRequestRow
  currentUserId: string
  requesterName: string
  canOffer: boolean
  offers: BorrowingOfferRow[]
  offerBookTitles: Record<string, string>
  busyActionId: string | null
  canUseAction: boolean
  onAcceptOffer: (offerId: string) => void
  onRespondOffer: (offerId: string, action: 'reject' | 'withdraw') => void
  onEdit: () => void
  onManage: (action: 'cancel' | 'close' | 'reopen') => void
  onOfferToLend: () => void
}) {
  const own = request.requester_id === currentUserId
  const requestOffers = offers.filter((offer) => offer.request_id === request.id)
  const ownOffer = !own ? offers.find((offer) => offer.request_id === request.id && offer.lender_id === currentUserId) : undefined
  return (
    <article className="glass-card rounded-2xl p-4 sm:p-5">
      {request.cover_image_url && (
        <img src={request.cover_image_url} alt={`Ảnh bìa tham khảo cho ${request.title}`} loading="lazy" className="mb-3 h-40 w-full rounded-xl bg-[rgb(var(--color-interactive-surface)/.7)] object-contain" />
      )}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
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
        <span className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-semibold ${requestStatusClass(request.status)}`}>{STATUS_LABELS[request.status]}</span>
      </div>
      <p className="mt-2 text-xs text-text-muted">Người yêu cầu: <span className="font-medium text-text-primary">{requesterName}</span></p>
      {request.description && <p className="mt-3 line-clamp-3 text-sm leading-relaxed text-text-muted">{request.description}</p>}
      {(request.notes || request.isbn || request.desired_start_date || request.duration_days) && (
        <details className="mt-3 rounded-xl bg-[rgb(var(--color-interactive-surface)/.55)] px-3 py-2 text-sm text-text-muted">
          <summary className="cursor-pointer font-semibold text-text-primary">Chi tiết yêu cầu</summary>
          <div className="mt-2 space-y-1 text-xs">
            {request.isbn && <p>ISBN: {request.isbn}</p>}
            {request.desired_start_date && <p>Muốn bắt đầu: {formatDate(request.desired_start_date)}</p>}
            {request.duration_days && <p>Thời gian mượn dự kiến: {request.duration_days} ngày</p>}
            {request.notes && <p className="whitespace-pre-wrap">Ghi chú: {request.notes}</p>}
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
                    ? <Button size="sm" disabled={busyActionId === offer.id} onClick={() => onAcceptOffer(offer.id)}>Chấp nhận</Button>
                    : <span className="self-center text-xs text-accent-yellow">Đề nghị cũ chưa ghi rõ cuốn sách; không thể chấp nhận</span>}
                  <Button size="sm" variant="outline" disabled={busyActionId === offer.id} onClick={() => onRespondOffer(offer.id, 'reject')}>Từ chối</Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {own && (
        <div className="mt-4 flex flex-wrap gap-2 border-t border-glass/10 pt-3">
          {['searching', 'has_offer'].includes(request.status) && (
            <Button size="sm" variant="outline" disabled={busyActionId === request.id} onClick={onEdit}>Sửa yêu cầu</Button>
          )}
          {['searching', 'has_offer'].includes(request.status) && (
            <Button size="sm" variant="outline" disabled={busyActionId === request.id} onClick={() => onManage('cancel')}>Hủy yêu cầu</Button>
          )}
          {request.status === 'fulfilled' && (
            <Button size="sm" variant="outline" disabled={busyActionId === request.id} onClick={() => onManage('close')}>Đóng yêu cầu</Button>
          )}
          {['cancelled', 'closed', 'expired'].includes(request.status) && (
            <Button size="sm" variant="outline" disabled={busyActionId === request.id} onClick={() => onManage('reopen')}>Mở lại</Button>
          )}
        </div>
      )}
      {!own && (
        ownOffer && ['pending', 'accepted'].includes(ownOffer.status) ? (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-glass/10 pt-3">
            <span className="text-xs text-text-muted">
              Đề nghị của bạn: {offerStatusLabel(ownOffer.status)}
              {ownOffer.book_id ? ` · ${offerBookTitles[ownOffer.book_id] ?? 'Sách đã đề nghị'}` : ''}
            </span>
            {ownOffer.status === 'pending' && (
              <Button size="sm" variant="outline" disabled={busyActionId === ownOffer.id} onClick={() => onRespondOffer(ownOffer.id, 'withdraw')}>Rút đề nghị</Button>
            )}
          </div>
        ) : ['searching', 'has_offer'].includes(request.status) && canOffer ? (
          <Button type="button" size="sm" className="mt-4" disabled={!canUseAction} onClick={onOfferToLend}>
            <HandHeart className="h-4 w-4" /> Tôi có thể cho mượn
          </Button>
        ) : null
      )}
    </article>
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
  busyId,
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
  busyId: string | null
  onLoadMoreOffers: () => void
  onAcceptOffer: (id: string) => void
  onRespondOffer: (id: string, action: 'withdraw' | 'reject') => void
  onMarkReturned: (id: string) => void
  onConfirmReturn: (id: string) => void
  onRequestExtension: (id: string, date: string, reason: string) => Promise<boolean>
  onRespondExtension: (id: string, accept: boolean) => void
}) {
  const [extensionLoan, setExtensionLoan] = useState<LoanRow | null>(null)
  const [extensionDate, setExtensionDate] = useState('')
  const [extensionReason, setExtensionReason] = useState('')
  const [extensionErrors, setExtensionErrors] = useState<Partial<Record<'requested_return_date' | 'reason', string>>>({})
  const active = [...borrowed, ...lent].filter((loan) => loan.status === 'active' || loan.status === 'awaiting_return_confirmation')
  const visibleOffers = offers
    .filter((offer) => offer.lender_id === currentUserId || offerRequests[offer.request_id]?.requester_id === currentUserId)
    .sort((left, right) => right.created_at.localeCompare(left.created_at))

  const openExtensionForm = (loan: LoanRow) => {
    setExtensionLoan(loan)
    setExtensionDate('')
    setExtensionReason('')
    setExtensionErrors({})
  }

  const submitExtension = async (event: FormEvent<HTMLFormElement>, loan: LoanRow) => {
    event.preventDefault()
    const errors = validateLoanExtensionForm({
      requestedDate: extensionDate,
      expectedReturnDate: loan.expected_return_date,
      reason: extensionReason,
    })
    if (Object.keys(errors).length > 0) {
      setExtensionErrors(errors)
      return
    }
    setExtensionErrors({})
    const accepted = await onRequestExtension(loan.id, extensionDate, extensionReason.trim())
    if (accepted) setExtensionLoan(null)
  }

  const todayKey = getTodayVietnamDateKey()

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
                        ? <Button size="sm" variant="outline" disabled={busyId === offer.id} onClick={() => onRespondOffer(offer.id, 'withdraw')}>Rút đề nghị</Button>
                        : offerRequest?.requester_id === currentUserId && (
                          <>
                            {offer.book_id
                              ? <Button size="sm" disabled={busyId === offer.id} onClick={() => onAcceptOffer(offer.id)}>Chấp nhận</Button>
                              : <span className="self-center text-xs text-accent-yellow">Đề nghị cũ chưa ghi rõ cuốn sách; không thể chấp nhận</span>}
                            <Button size="sm" variant="outline" disabled={busyId === offer.id} onClick={() => onRespondOffer(offer.id, 'reject')}>Từ chối</Button>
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
              const nextAllowedAfterDeadline = addDaysToDate(loan.expected_return_date, 1)
              const nextAllowedAfterToday = addDaysToDate(todayKey, 1)
              const extensionMin = nextAllowedAfterDeadline > nextAllowedAfterToday ? nextAllowedAfterDeadline : nextAllowedAfterToday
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
                  <div className="mt-3 flex flex-wrap gap-2">
                    {borrowing && loan.status === 'active' && (
                      <>
                        <Button size="sm" disabled={busyId === loan.id} onClick={() => onMarkReturned(loan.id)}>Tôi đã trả sách</Button>
                        {pendingExtensions.length === 0
                          ? <Button size="sm" variant="outline" disabled={busyId === loan.id} onClick={() => openExtensionForm(loan)}>Xin gia hạn</Button>
                          : <span className="self-center text-xs text-accent-yellow">Đang chờ phản hồi gia hạn</span>}
                      </>
                    )}
                    {!borrowing && loan.status === 'awaiting_return_confirmation' && (
                      <Button size="sm" disabled={busyId === loan.id} onClick={() => onConfirmReturn(loan.id)}>Xác nhận đã nhận lại</Button>
                    )}
                    <Link
                      to={`/app/schedule?kind=return&loanId=${encodeURIComponent(loan.id)}`}
                      className="filter-chip inline-flex min-h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
                    >
                      <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" /> Đặt lịch trả sách
                    </Link>
                  </div>
                  {extensionLoan?.id === loan.id && borrowing && (
                    <form noValidate className="mt-3 grid gap-2 rounded-lg border border-accent-yellow/20 bg-accent-yellow/[0.04] p-3" onSubmit={(event) => void submitExtension(event, loan)}>
                      <div className="min-w-0">
                        <label htmlFor={`ext-date-${loan.id}`} className="block text-xs font-medium text-text-primary">
                          Ngày trả mới <span className="text-accent-rose">*</span>
                        </label>
                        <input
                          id={`ext-date-${loan.id}`}
                          name="requested_return_date"
                          type="date"
                          min={extensionMin}
                          value={extensionDate}
                          onChange={(event) => {
                            setExtensionDate(event.target.value)
                            setExtensionErrors((current) => ({ ...current, requested_return_date: undefined }))
                          }}
                          aria-invalid={Boolean(extensionErrors.requested_return_date)}
                          className="field-control mt-1.5 w-full min-w-0 px-3 py-2"
                        />
                        {extensionErrors.requested_return_date && <p role="alert" className="mt-1 text-xs text-accent-rose">{extensionErrors.requested_return_date}</p>}
                      </div>
                      <div className="min-w-0">
                        <label htmlFor={`ext-reason-${loan.id}`} className="block text-xs font-medium text-text-primary">
                          Lý do (không bắt buộc)
                        </label>
                        <textarea
                          id={`ext-reason-${loan.id}`}
                          name="reason"
                          maxLength={500}
                          rows={2}
                          value={extensionReason}
                          onChange={(event) => {
                            setExtensionReason(event.target.value)
                            setExtensionErrors((current) => ({ ...current, reason: undefined }))
                          }}
                          className="field-control mt-1.5 px-3 py-2"
                        />
                        {extensionErrors.reason && <p role="alert" className="mt-1 text-xs text-accent-rose">{extensionErrors.reason}</p>}
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button type="button" size="sm" variant="outline" onClick={() => setExtensionLoan(null)}>Hủy</Button>
                        <Button type="submit" size="sm" disabled={busyId === loan.id}>Gửi gia hạn</Button>
                      </div>
                    </form>
                  )}
                  {!borrowing && pendingExtensions.map((extension) => (
                    <div key={extension.id} className="mt-3 rounded-lg border border-accent-yellow/20 bg-accent-yellow/[0.05] p-2">
                      <p className="text-xs text-text-muted">Yêu cầu gia hạn đến {formatDate(extension.requested_return_date)}{extension.reason ? ` · ${extension.reason}` : ''}</p>
                      <div className="mt-2 flex gap-2">
                        <Button size="sm" disabled={busyId === extension.id} onClick={() => onRespondExtension(extension.id, true)}>Chấp nhận</Button>
                        <Button size="sm" variant="outline" disabled={busyId === extension.id} onClick={() => onRespondExtension(extension.id, false)}>Từ chối</Button>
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
              <article key={loan.id} className="rounded-xl border border-glass/10 p-3">
                <p className="text-sm font-semibold text-text-primary">{loanTitles[loan.request_id] ?? 'Sách đã mượn'}</p>
                <p className="mt-1 text-xs text-text-muted">
                  {loan.borrower_id === currentUserId ? 'Bạn đã mượn' : 'Bạn đã cho mượn'} · Hoàn tất ngày {loan.completed_at ? formatDate(loan.completed_at.slice(0, 10)) : '—'}
                </p>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

function formatDate(value: string) {
  const date = new Date(`${value.slice(0, 10)}T12:00:00+07:00`)
  if (Number.isNaN(date.getTime())) return value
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
  loadPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
) {
  const rows: T[] = []
  for (let from = 0; ; from += 100) {
    const { data, error } = await loadPage(from, from + 99)
    if (error) throw error
    const page = data ?? []
    rows.push(...page)
    if (page.length < 100) return rows
  }
}

function daysUntil(value: string) {
  const todayVietnam = new Date(`${getTodayVietnamDateKey()}T12:00:00+07:00`).getTime()
  const target = new Date(`${value.slice(0, 10)}T12:00:00+07:00`).getTime()
  return Math.ceil((target - todayVietnam) / 86400000)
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
