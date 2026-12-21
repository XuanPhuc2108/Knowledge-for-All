import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, MapPin, X } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { Button } from '../components/Button'
import { useAuth } from '../hooks/useAuthState'
import { useToast } from '../hooks/useToast'
import { getTodayVietnamDateKey, parseIsoDateKey } from '../lib/borrowingValidation'
import { getAdapter, getAdapterMode } from '../lib/dataAdapter'
import { localBorrowingStore } from '../lib/localBorrowing'
import { getSupabaseClient } from '../lib/supabase'
import { safeErrorMetadata, userFacingError } from '../lib/userFacingError'
import type { BookAppointment, ExchangeRequest } from '../types/book'

interface LoanRow {
  id: string
  request_id: string
  borrower_id: string
  lender_id: string
  start_date: string
  expected_return_date: string
  actual_return_date: string | null
  completed_at: string | null
  status: 'active' | 'awaiting_return_confirmation' | 'completed' | 'cancelled'
}

type CalendarView = 'month' | 'week' | 'upcoming'
type AppointmentResponse = 'confirm' | 'reject' | 'cancel'

const TIME_ZONE = 'Asia/Ho_Chi_Minh'
const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']
const APPOINTMENT_LABELS: Record<BookAppointment['status'], string> = {
  proposed: 'Chờ xác nhận',
  confirmed: 'Đã xác nhận',
  reschedule_requested: 'Đề nghị đổi giờ',
  rejected: 'Đã từ chối',
  cancelled: 'Đã hủy',
  completed: 'Hoàn tất',
  expired: 'Đã hết hạn',
  rescheduled: 'Đã đổi lịch',
}

export function SchedulePage() {
  const { user, isLocalPreview } = useAuth()
  const { showToast } = useToast()
  const [searchParams, setSearchParams] = useSearchParams()
  const isLocalMode = getAdapterMode() === 'local'
  const supabase = getSupabaseClient()
  const [appointments, setAppointments] = useState<BookAppointment[]>([])
  const [loans, setLoans] = useState<LoanRow[]>([])
  const [loanTitles, setLoanTitles] = useState<Record<string, string>>({})
  const [exchanges, setExchanges] = useState<ExchangeRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [selectedDate, setSelectedDate] = useState(() => getTodayVietnamDateKey())
  const [view, setView] = useState<CalendarView>('month')
  const [createOpen, setCreateOpen] = useState(() => {
    const paramKind = searchParams.get('kind')
    return Boolean((paramKind === 'return' && searchParams.get('loanId')) || (paramKind === 'exchange' && searchParams.get('exchangeRequestId')))
  })
  const [appointmentKind, setAppointmentKind] = useState<'exchange' | 'return'>(() =>
    searchParams.get('kind') === 'return' ? 'return' : 'exchange',
  )
  const [createTargetId, setCreateTargetId] = useState(() => {
    const paramKind = searchParams.get('kind')
    if (paramKind === 'return') return searchParams.get('loanId') ?? ''
    if (paramKind === 'exchange') return searchParams.get('exchangeRequestId') ?? ''
    return ''
  })
  const [createDate, setCreateDate] = useState('')
  const [createTime, setCreateTime] = useState('')
  const [createLocation, setCreateLocation] = useState('')
  const [createNotes, setCreateNotes] = useState('')
  const [createError, setCreateError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [rescheduleTarget, setRescheduleTarget] = useState<BookAppointment | null>(null)
  const [rescheduleDate, setRescheduleDate] = useState('')
  const [rescheduleTime, setRescheduleTime] = useState('')
  const [rescheduleLocation, setRescheduleLocation] = useState('')
  const [rescheduleNotes, setRescheduleNotes] = useState('')
  const [rescheduleError, setRescheduleError] = useState<string | null>(null)
  const [rescheduling, setRescheduling] = useState(false)
  const [busyAppointmentId, setBusyAppointmentId] = useState<string | null>(null)
  const actionLockRef = useRef(false)

  const loadSchedule = useCallback(async () => {
    if (!user) return
    setLoading(true)
    try {
      if (isLocalMode) {
        const [appointmentRows, exchangeRows] = await Promise.all([
          getAdapter().getAppointments(user.id),
          getAdapter().getExchangeRequests(user.id),
        ])
        const localLoans = localBorrowingStore.getLoans(user.id)
        const localRequests = localBorrowingStore.getRequests()
        setAppointments(appointmentRows)
        setExchanges(exchangeRows)
        setLoans(localLoans)
        setLoanTitles(Object.fromEntries(localRequests.map((req) => [req.id, req.title])))
        setError(null)
        return
      }

      if (!supabase) {
        throw new Error('Tính năng lịch hẹn hiện chưa được cấu hình kết nối máy chủ.')
      }

      const [appointmentResult, exchangeResult, loanResult] = await Promise.allSettled([
        getAdapter().getAppointments(user.id),
        getAdapter().getExchangeRequests(user.id),
        supabase
          .from('book_loans')
          .select('id,request_id,borrower_id,lender_id,start_date,expected_return_date,actual_return_date,completed_at,status')
          .or(`borrower_id.eq.${user.id},lender_id.eq.${user.id}`)
          .order('expected_return_date', { ascending: true }),
      ])

      const failures: unknown[] = []
      let appointmentRows: BookAppointment[] = []
      let exchangeRows: ExchangeRequest[] = []
      let loanRows: LoanRow[] = []
      let nextLoanTitles: Record<string, string> = {}

      if (appointmentResult.status === 'fulfilled') {
        appointmentRows = appointmentResult.value
      } else {
        failures.push(appointmentResult.reason)
      }
      if (exchangeResult.status === 'fulfilled') {
        exchangeRows = exchangeResult.value
      } else {
        failures.push(exchangeResult.reason)
      }
      if (loanResult.status === 'fulfilled') {
        const result = loanResult.value
        if (result.error) {
          failures.push(result.error)
        } else {
          loanRows = (result.data ?? []) as LoanRow[]
          const requestIds = [...new Set(loanRows.map((loan) => loan.request_id).filter(Boolean))]
          if (requestIds.length > 0) {
            const requestResult = await supabase
              .from('borrowing_requests')
              .select('id,title')
              .in('id', requestIds)
            if (requestResult.error) {
              failures.push(requestResult.error)
            } else {
              nextLoanTitles = Object.fromEntries(
                (requestResult.data ?? []).map((request) => [request.id, request.title]),
              )
            }
          }
        }
      } else {
        failures.push(loanResult.reason)
      }

      setAppointments(appointmentRows)
      setExchanges(exchangeRows)
      setLoans(loanRows)
      setLoanTitles(nextLoanTitles)
      setError(failures.length > 0
        ? userFacingError(failures[0], 'Chưa thể tải toàn bộ lịch và hạn trả. Một phần dữ liệu có thể chưa được cập nhật.')
        : null)
    } catch (cause) {
      console.error('Unable to load schedule', safeErrorMetadata(cause))
      setError(userFacingError(cause, 'Chưa thể tải lịch và hạn trả. Vui lòng thử lại.'))
    } finally {
      setLoading(false)
    }
  }, [isLocalMode, supabase, user])

  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) void loadSchedule()
    })
    return () => { cancelled = true }
  }, [loadSchedule, refreshKey])

  const todayKey = getTodayVietnamDateKey()
  const monthAnchor = useMemo(() => {
    const [year, month] = selectedDate.split('-').map(Number)
    return new Date(Date.UTC(year, month - 1, 1))
  }, [selectedDate])

  const calendarDays = useMemo(() => {
    const [year, month, day] = selectedDate.split('-').map(Number)
    if (view === 'week') {
      const selected = new Date(Date.UTC(year, month - 1, day))
      const mondayOffset = (selected.getUTCDay() + 6) % 7
      selected.setUTCDate(selected.getUTCDate() - mondayOffset)
      return Array.from({ length: 7 }, (_, index) => {
        const date = new Date(selected)
        date.setUTCDate(date.getUTCDate() + index)
        return date
      })
    }

    const first = new Date(Date.UTC(year, month - 1, 1))
    const offset = (first.getUTCDay() + 6) % 7
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
    const cellCount = Math.ceil((offset + daysInMonth) / 7) * 7
    return Array.from({ length: cellCount }, (_, index) => {
      const dateNumber = index - offset + 1
      return dateNumber < 1 || dateNumber > daysInMonth
        ? null
        : new Date(Date.UTC(year, month - 1, dateNumber))
    })
  }, [selectedDate, view])

  const exchangeById = useMemo(
    () => new Map(exchanges.map((item) => [item.id, item])),
    [exchanges],
  )
  const loanById = useMemo(
    () => new Map(loans.map((item) => [item.id, item])),
    [loans],
  )

  const appointmentTitle = useCallback((appointment: BookAppointment): string | undefined => {
    if (appointment.kind === 'exchange' && appointment.exchangeRequestId) {
      return exchangeById.get(appointment.exchangeRequestId)?.bookTitle
    }
    if (appointment.kind === 'return' && appointment.loanId) {
      const loan = loanById.get(appointment.loanId)
      return loan ? loanTitles[loan.request_id] : undefined
    }
    return undefined
  }, [exchangeById, loanById, loanTitles])

  const now = new Date()
  const validAppointments = useMemo(
    () => appointments.filter((item) => safeDate(item.appointmentAt) !== null),
    [appointments],
  )
  const activeAppointments = validAppointments.filter((appointment) =>
    appointment.status === 'proposed'
    || appointment.status === 'confirmed'
    || appointment.status === 'reschedule_requested',
  )
  const upcoming = activeAppointments
    .filter((appointment) => {
      const dt = safeDate(appointment.appointmentAt)
      return dt !== null && dt >= now
    })
    .sort((left, right) => left.appointmentAt.localeCompare(right.appointmentAt))
  const todayAppointments = activeAppointments.filter(
    (appointment) => safeVietnamDateKey(appointment.appointmentAt) === todayKey,
  )
  const pendingAppointments = validAppointments.filter(
    (appointment) => appointment.status === 'proposed' || appointment.status === 'reschedule_requested',
  )
  const openLoans = loans.filter(
    (loan) => loan.status === 'active' || loan.status === 'awaiting_return_confirmation',
  )
  const completedLoans = loans.filter((loan) => loan.status === 'completed')
  const selectedAppointments = validAppointments
    .filter((appointment) => safeVietnamDateKey(appointment.appointmentAt) === selectedDate)
    .sort((left, right) => left.appointmentAt.localeCompare(right.appointmentAt))
  const selectedDueLoans = openLoans.filter((loan) => safeDateKeySlice(loan.expected_return_date) === selectedDate)
  const selectedStartLoans = openLoans.filter((loan) => safeDateKeySlice(loan.start_date) === selectedDate)
  const selectedCompletedReturns = completedLoans.filter((loan) =>
    completedReturnDateKey(loan) === selectedDate,
  )
  const history = validAppointments
    .filter((appointment) => ['completed', 'cancelled', 'rejected', 'expired', 'rescheduled'].includes(appointment.status))
    .sort((left, right) => right.appointmentAt.localeCompare(left.appointmentAt))

  const moveCalendar = (direction: -1 | 1) => {
    if (view === 'week') {
      setSelectedDate(addDaysToDateKey(selectedDate, direction * 7))
      return
    }
    const year = monthAnchor.getUTCFullYear()
    const month = monthAnchor.getUTCMonth() + direction
    setSelectedDate(dateToKey(new Date(Date.UTC(year, month, 1))))
  }

  const closeCreateForm = () => {
    setCreateOpen(false)
    setCreateError(null)
    if (searchParams.has('kind') || searchParams.has('loanId') || searchParams.has('exchangeRequestId')) {
      setSearchParams({}, { replace: true })
    }
  }

  const openRescheduleForm = (appointment: BookAppointment) => {
    setCreateOpen(false)
    setRescheduleTarget(appointment)
    setRescheduleDate(safeVietnamDateKey(appointment.appointmentAt) ?? todayKey)
    setRescheduleTime(safeVietnamTimeInput(appointment.appointmentAt) ?? '')
    setRescheduleLocation(appointment.location)
    setRescheduleNotes(appointment.notes ?? '')
    setRescheduleError(null)
  }

  const createAppointment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (creating || actionLockRef.current) return
    if (!createTargetId) {
      setCreateError('Chọn giao dịch đang hoạt động cần đặt lịch.')
      return
    }
    if (!parseIsoDateKey(createDate) || !/^\d{2}:\d{2}$/.test(createTime)) {
      setCreateError('Chọn ngày và giờ hẹn hợp lệ.')
      return
    }
    const trimmedLocation = createLocation.trim()
    if (trimmedLocation.length < 3 || trimmedLocation.length > 300) {
      setCreateError('Địa điểm gặp cần có từ 3 đến 300 ký tự.')
      return
    }
    if (createNotes.trim().length > 1000) {
      setCreateError('Ghi chú tối đa 1000 ký tự.')
      return
    }
    const appointmentAt = new Date(`${createDate}T${createTime}:00+07:00`)
    if (Number.isNaN(appointmentAt.getTime()) || appointmentAt <= new Date()) {
      setCreateError('Thời gian hẹn cần ở tương lai (theo giờ Việt Nam).')
      return
    }
    setCreateError(null)
    actionLockRef.current = true
    setCreating(true)
    try {
      const created = await getAdapter().createAppointment({
        kind: appointmentKind,
        exchangeRequestId: appointmentKind === 'exchange' ? createTargetId : undefined,
        loanId: appointmentKind === 'return' ? createTargetId : undefined,
        appointmentAt: appointmentAt.toISOString(),
        location: trimmedLocation,
        notes: createNotes.trim() || undefined,
      })
      setAppointments((current) => [...current, created])
      setSelectedDate(safeVietnamDateKey(created.appointmentAt) ?? createDate)
      setCreateTargetId('')
      setCreateDate('')
      setCreateTime('')
      setCreateLocation('')
      setCreateNotes('')
      closeCreateForm()
      showToast('Đã gửi đề xuất lịch. Lịch chỉ được xác nhận sau khi người kia đồng ý.', 'success')
    } catch (cause) {
      console.error('Unable to create appointment', safeErrorMetadata(cause))
      const message = userFacingError(cause, 'Chưa thể tạo lịch hẹn. Vui lòng thử lại.')
      setCreateError(message)
      showToast(message, 'error')
    } finally {
      actionLockRef.current = false
      setCreating(false)
    }
  }

  const rescheduleAppointment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!rescheduleTarget || rescheduling || actionLockRef.current) return
    if (!parseIsoDateKey(rescheduleDate) || !/^\d{2}:\d{2}$/.test(rescheduleTime)) {
      setRescheduleError('Nhập ngày và giờ mới hợp lệ.')
      return
    }
    const trimmedLocation = rescheduleLocation.trim()
    if (trimmedLocation.length < 3 || trimmedLocation.length > 300) {
      setRescheduleError('Địa điểm mới cần có từ 3 đến 300 ký tự.')
      return
    }
    if (rescheduleNotes.trim().length > 1000) {
      setRescheduleError('Ghi chú tối đa 1000 ký tự.')
      return
    }
    const appointmentAt = new Date(`${rescheduleDate}T${rescheduleTime}:00+07:00`)
    if (Number.isNaN(appointmentAt.getTime()) || appointmentAt <= new Date()) {
      setRescheduleError('Thời gian mới cần ở tương lai (theo giờ Việt Nam).')
      return
    }
    setRescheduleError(null)
    actionLockRef.current = true
    setRescheduling(true)
    try {
      const replacement = await getAdapter().proposeAppointmentReschedule({
        appointmentId: rescheduleTarget.id,
        appointmentAt: appointmentAt.toISOString(),
        location: trimmedLocation,
        notes: rescheduleNotes.trim() || undefined,
      })
      setAppointments((current) => [...current, replacement])
      setSelectedDate(safeVietnamDateKey(replacement.appointmentAt) ?? rescheduleDate)
      setRescheduleTarget(null)
      showToast('Đã gửi giờ mới để người tham gia xác nhận; lịch cũ vẫn được giữ nguyên.', 'success')
    } catch (cause) {
      console.error('Unable to propose appointment reschedule', safeErrorMetadata(cause))
      const message = userFacingError(cause, 'Chưa thể đề xuất giờ mới.')
      setRescheduleError(message)
      showToast(message, 'error')
    } finally {
      actionLockRef.current = false
      setRescheduling(false)
    }
  }

  const respondAppointment = async (appointment: BookAppointment, action: AppointmentResponse) => {
    if (actionLockRef.current || !user) return
    actionLockRef.current = true
    setBusyAppointmentId(appointment.id)
    try {
      await getAdapter().respondAppointment(appointment.id, action)
      const updated = await getAdapter().getAppointments(user.id)
      setAppointments(updated)
      showToast(
        action === 'confirm' ? 'Đã xác nhận lịch hẹn.'
          : action === 'reject' ? 'Đã từ chối đề xuất lịch.'
            : 'Đã hủy lịch hẹn.',
        'success',
      )
    } catch (cause) {
      console.error('Unable to respond to appointment', safeErrorMetadata(cause))
      showToast(userFacingError(cause, 'Chưa thể cập nhật lịch hẹn.'), 'error')
    } finally {
      actionLockRef.current = false
      setBusyAppointmentId(null)
    }
  }

  if (!user) return null

  const eligibleExchanges = exchanges.filter((item) => item.status === 'accepted')

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-accent-yellow">MY SCHEDULE</p>
          <h1 className="mt-2 text-3xl font-black tracking-tight text-text-primary sm:text-4xl">Lịch của tôi</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-muted">
            Lịch trao đổi, lịch trả sách và hạn mượn — hiển thị theo giờ Việt Nam (Asia/Ho_Chi_Minh).
          </p>
        </div>
        <Button onClick={() => { setRescheduleTarget(null); setCreateError(null); setCreateOpen((open) => !open) }}>
          <CalendarDays className="h-4 w-4" /> Đề xuất lịch hẹn
        </Button>
      </header>

      {(isLocalPreview || isLocalMode) && (
        <p className="rounded-xl border border-accent-yellow/20 bg-accent-yellow/[0.06] p-3 text-sm text-text-muted" role="status">
          {isLocalPreview
            ? 'Bản dùng thử: lịch chỉ lưu trên thiết bị này; người tham gia sẽ không nhận được lời mời trực tuyến.'
            : 'Lịch chỉ lưu trên thiết bị này; người tham gia sẽ không nhận được lời mời trực tuyến.'}
        </p>
      )}
      <p className="rounded-xl border border-glass/10 bg-[rgb(var(--color-interactive-surface)/.55)] p-3 text-xs leading-relaxed text-text-muted">
        Hạn trả sách là mốc đã thỏa thuận; khoản mượn chỉ hoàn tất khi người mượn đánh dấu trả và người cho mượn xác nhận đã nhận lại sách.
      </p>

      {createOpen && (
        <form noValidate className="glass-card grid gap-3 rounded-2xl p-4 sm:grid-cols-2 sm:p-6" onSubmit={(event) => void createAppointment(event)}>
          <div className="flex items-start justify-between gap-3 sm:col-span-2">
            <div>
              <h2 className="text-lg font-bold text-text-primary">Đề xuất một lịch hẹn</h2>
              <p className="mt-1 text-xs text-text-muted">Lịch hẹn chỉ chuyển sang trạng thái đã xác nhận khi người còn lại đồng ý.</p>
            </div>
            <button type="button" onClick={closeCreateForm} aria-label="Đóng biểu mẫu đề xuất lịch" className="rounded-lg p-2 text-text-muted hover:bg-[rgb(var(--color-interactive-surface)/.8)] hover:text-text-primary">
              <X className="h-4 w-4" />
            </button>
          </div>
          <label className="text-sm text-text-primary">
            Loại lịch <span className="text-accent-rose">*</span>
            <select
              name="kind"
              value={appointmentKind}
              onChange={(event) => {
                setAppointmentKind(event.target.value as 'exchange' | 'return')
                setCreateTargetId('')
                setCreateError(null)
              }}
              className="field-control mt-1.5 px-3 py-3"
            >
              <option value="exchange">Trao đổi sách</option>
              <option value="return">Trả sách</option>
            </select>
          </label>
          <label className="text-sm text-text-primary">
            Giao dịch <span className="text-accent-rose">*</span>
            <select
              name="targetId"
              value={createTargetId}
              onChange={(event) => {
                setCreateTargetId(event.target.value)
                setCreateError(null)
              }}
              className="field-control mt-1.5 px-3 py-3"
            >
              <option value="">
                {appointmentKind === 'exchange'
                  ? (eligibleExchanges.length > 0 ? 'Chọn giao dịch trao đổi đã đồng ý' : 'Chưa có giao dịch trao đổi nào chờ hẹn')
                  : (openLoans.length > 0 ? 'Chọn phiếu mượn đang hoạt động' : 'Chưa có phiếu mượn nào đang mở')}
              </option>
              {appointmentKind === 'exchange' && eligibleExchanges.map((item) => (
                <option key={item.id} value={item.id}>{item.bookTitle ?? 'Trao đổi sách'}</option>
              ))}
              {appointmentKind === 'return' && openLoans.map((loan) => (
                <option key={loan.id} value={loan.id}>{loanTitles[loan.request_id] ?? `Phiếu mượn ${loan.id.slice(0, 8)}`}</option>
              ))}
            </select>
          </label>
          <label className="min-w-0 text-sm text-text-primary">
            Ngày <span className="text-accent-rose">*</span>
            <input name="date" type="date" min={todayKey} value={createDate} onChange={(event) => setCreateDate(event.target.value)} className="field-control mt-1.5 w-full min-w-0 px-3 py-2.5" />
          </label>
          <label className="min-w-0 text-sm text-text-primary">
            Giờ <span className="text-accent-rose">*</span>
            <input name="time" type="time" value={createTime} onChange={(event) => setCreateTime(event.target.value)} className="field-control mt-1.5 w-full min-w-0 px-3 py-2.5" />
          </label>
          <label className="text-sm text-text-primary sm:col-span-2">
            Địa điểm gặp <span className="text-accent-rose">*</span>
            <input name="location" maxLength={300} value={createLocation} onChange={(event) => setCreateLocation(event.target.value)} className="field-control mt-1.5 px-3 py-2.5" placeholder="Ví dụ: Cổng thư viện..." />
          </label>
          <label className="text-sm text-text-primary sm:col-span-2">
            Ghi chú
            <textarea name="notes" rows={2} maxLength={1000} value={createNotes} onChange={(event) => setCreateNotes(event.target.value)} className="field-control mt-1.5 px-3 py-2.5" />
          </label>
          {createError && (
            <p role="alert" className="rounded-xl border border-accent-rose/25 bg-accent-rose/10 p-3 text-sm text-accent-rose sm:col-span-2">
              {createError}
            </p>
          )}
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" variant="outline" disabled={creating} onClick={closeCreateForm}>Hủy</Button>
            <Button type="submit" disabled={creating}>{creating ? 'Đang gửi...' : 'Gửi đề xuất'}</Button>
          </div>
        </form>
      )}

      {rescheduleTarget && (
        <form noValidate className="glass-card grid gap-3 rounded-2xl border border-accent-yellow/20 p-4 sm:grid-cols-2 sm:p-6" onSubmit={(event) => void rescheduleAppointment(event)}>
          <div className="flex items-start justify-between gap-3 sm:col-span-2">
            <div>
              <h2 className="text-lg font-bold text-text-primary">Đề xuất đổi giờ</h2>
              <p className="mt-1 text-sm text-text-muted">Giờ và địa điểm hiện tại vẫn được giữ cho tới khi người kia xác nhận đề xuất mới.</p>
            </div>
            <button type="button" onClick={() => setRescheduleTarget(null)} aria-label="Đóng biểu mẫu đổi giờ" className="rounded-lg p-2 text-text-muted hover:bg-[rgb(var(--color-interactive-surface)/.8)] hover:text-text-primary">
              <X className="h-4 w-4" />
            </button>
          </div>
          <label className="min-w-0 text-sm text-text-primary">
            Ngày mới <span className="text-accent-rose">*</span>
            <input name="date" type="date" min={todayKey} value={rescheduleDate} onChange={(event) => setRescheduleDate(event.target.value)} className="field-control mt-1.5 w-full min-w-0 px-3 py-2.5" />
          </label>
          <label className="min-w-0 text-sm text-text-primary">
            Giờ mới <span className="text-accent-rose">*</span>
            <input name="time" type="time" value={rescheduleTime} onChange={(event) => setRescheduleTime(event.target.value)} className="field-control mt-1.5 w-full min-w-0 px-3 py-2.5" />
          </label>
          <label className="text-sm text-text-primary sm:col-span-2">
            Địa điểm mới <span className="text-accent-rose">*</span>
            <input name="location" maxLength={300} value={rescheduleLocation} onChange={(event) => setRescheduleLocation(event.target.value)} className="field-control mt-1.5 px-3 py-2.5" />
          </label>
          <label className="text-sm text-text-primary sm:col-span-2">
            Ghi chú
            <textarea name="notes" rows={2} maxLength={1000} value={rescheduleNotes} onChange={(event) => setRescheduleNotes(event.target.value)} className="field-control mt-1.5 px-3 py-2.5" />
          </label>
          {rescheduleError && (
            <p role="alert" className="rounded-xl border border-accent-rose/25 bg-accent-rose/10 p-3 text-sm text-accent-rose sm:col-span-2">
              {rescheduleError}
            </p>
          )}
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" variant="outline" disabled={rescheduling} onClick={() => setRescheduleTarget(null)}>Hủy</Button>
            <Button type="submit" disabled={rescheduling}>{rescheduling ? 'Đang gửi...' : 'Gửi giờ mới'}</Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2" role="status" aria-label="Đang tải lịch">
          {[0, 1, 2, 3].map((item) => <div key={item} className="glass-card h-24 animate-pulse rounded-2xl" />)}
        </div>
      ) : (
        <>
          {error && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent-rose/25 bg-accent-rose/10 p-4">
              <div>
                <p className="text-sm font-bold text-accent-rose">Chưa mở được toàn bộ lịch</p>
                <p className="mt-1 text-sm text-text-muted">{error}</p>
              </div>
              <Button type="button" variant="outline" onClick={() => setRefreshKey((key) => key + 1)}>Thử lại</Button>
            </div>
          )}
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Tổng quan lịch">
            <Summary label="Hẹn hôm nay" value={todayAppointments.length} />
            <Summary label="Sắp tới" value={upcoming.length} />
            <Summary label="Chờ xác nhận" value={pendingAppointments.length} />
            <Summary label="Hạn trả còn mở" value={openLoans.length} />
          </section>

          <section className="glass-card rounded-2xl p-4 sm:p-6" aria-label="Lịch hẹn và hạn trả sách">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {view !== 'upcoming' && (
                  <>
                    <button type="button" aria-label="Khoảng thời gian trước" className="rounded-xl border border-glass/10 p-2 text-text-primary transition-colors hover:bg-[rgb(var(--color-interactive-hover)/.8)]" onClick={() => moveCalendar(-1)}>
                      <ChevronLeft className="h-5 w-5" />
                    </button>
                    <h2 className="min-w-36 text-center font-bold capitalize text-text-primary">
                      {view === 'week'
                        ? formatWeekLabel(selectedDate)
                        : new Intl.DateTimeFormat('vi-VN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(monthAnchor)}
                    </h2>
                    <button type="button" aria-label="Khoảng thời gian sau" className="rounded-xl border border-glass/10 p-2 text-text-primary transition-colors hover:bg-[rgb(var(--color-interactive-hover)/.8)]" onClick={() => moveCalendar(1)}>
                      <ChevronRight className="h-5 w-5" />
                    </button>
                  </>
                )}
              </div>
              <div className="flex flex-wrap gap-1 rounded-xl bg-[rgb(var(--color-interactive-surface)/.72)] p-1" role="group" aria-label="Chế độ xem lịch">
                {([
                  ['month', 'Tháng'],
                  ['week', 'Tuần'],
                  ['upcoming', 'Sắp tới'],
                ] as const).map(([key, label]) => (
                  <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)} className={`min-h-9 rounded-lg px-3 text-xs font-semibold transition-colors ${view === key ? 'bg-accent-yellow/15 text-accent-yellow' : 'text-text-muted hover:text-text-primary'}`}>
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {view !== 'upcoming' && (
              <>
                <div className="grid grid-cols-7 gap-px overflow-hidden rounded-xl border border-glass/10 bg-glass/10">
                  {WEEKDAYS.map((label) => (
                    <div key={label} className="bg-[rgb(var(--color-interactive-surface)/.8)] px-1 py-2 text-center text-[10px] font-bold text-text-muted">{label}</div>
                  ))}
                  {calendarDays.map((day, index) => {
                    if (!day) return <div key={`empty-${index}`} aria-hidden="true" className="min-h-20 bg-[rgb(var(--color-dark-secondary)/.78)] sm:min-h-24" />
                    const dateKey = dateToKey(day)
                    const dayAppointments = validAppointments.filter((appointment) => safeVietnamDateKey(appointment.appointmentAt) === dateKey)
                    const dueCount = openLoans.filter((loan) => safeDateKeySlice(loan.expected_return_date) === dateKey).length
                    const startCount = openLoans.filter((loan) => safeDateKeySlice(loan.start_date) === dateKey).length
                    const returnedCount = completedLoans.filter((loan) =>
                      completedReturnDateKey(loan) === dateKey,
                    ).length
                    const isCurrentDay = dateKey === todayKey
                    return (
                      <button
                        key={dateKey}
                        type="button"
                        aria-label={`${formatVietnamDate(dateKey)}${dayAppointments.length ? `, ${dayAppointments.length} lịch hẹn` : ''}${startCount ? `, ${startCount} ngày bắt đầu mượn` : ''}${dueCount ? `, ${dueCount} hạn trả` : ''}${returnedCount ? `, ${returnedCount} lần trả đã hoàn tất` : ''}`}
                        aria-pressed={selectedDate === dateKey}
                        onClick={() => setSelectedDate(dateKey)}
                        className={`min-h-20 bg-[rgb(var(--color-dark-secondary)/.92)] p-1.5 text-left transition-colors hover:bg-[rgb(var(--color-interactive-hover)/.8)] sm:min-h-24 ${selectedDate === dateKey ? 'ring-2 ring-inset ring-accent-yellow/70' : ''}`}
                      >
                        <span className={`inline-grid h-6 min-w-6 place-items-center rounded-full px-1 text-xs ${isCurrentDay ? 'bg-accent-yellow text-[rgb(var(--color-accent-contrast))] font-bold' : 'text-text-muted'}`}>
                          {day.getUTCDate()}
                        </span>
                        <span className="mt-1 flex min-h-2 flex-wrap gap-1" aria-hidden="true">
                          {dayAppointments.slice(0, 4).map((appointment) => (
                            <span key={appointment.id} className={`h-1.5 w-1.5 rounded-full ${appointmentDotClass(appointment)}`} />
                          ))}
                          {startCount > 0 && <span className="h-1.5 w-1.5 rounded-full bg-accent-blue" />}
                          {dueCount > 0 && <span className="h-1.5 w-1.5 rounded-full bg-accent-rose" />}
                          {returnedCount > 0 && <span className="h-1.5 w-1.5 rounded-full bg-accent-lime" />}
                        </span>
                        {dayAppointments.slice(0, 1).map((appointment) => (
                          <span key={`label-${appointment.id}`} className={`mt-1 block truncate rounded-md px-1 py-0.5 text-[9px] font-semibold ${appointmentBadgeClass(appointment)}`}>
                            {appointmentShortLabel(appointment)}
                          </span>
                        ))}
                        {startCount > 0 && <span className="mt-1 block truncate rounded-md bg-accent-blue/10 px-1 py-0.5 text-[9px] font-semibold text-accent-blue">Bắt đầu mượn</span>}
                        {dueCount > 0 && <span className="mt-1 block truncate rounded-md bg-accent-rose/10 px-1 py-0.5 text-[9px] font-semibold text-accent-rose">Đến hạn trả</span>}
                        {returnedCount > 0 && <span className="mt-1 block truncate rounded-md bg-accent-lime/10 px-1 py-0.5 text-[9px] font-semibold text-accent-lime">Đã trả sách</span>}
                      </button>
                    )
                  })}
                </div>
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-[11px] text-text-muted" aria-label="Chú giải lịch">
                  <Legend color="bg-accent-teal" label="Lịch trao đổi" />
                  <Legend color="bg-accent-yellow" label="Chờ xác nhận / đề xuất trả" />
                  <Legend color="bg-accent-blue" label="Lịch đã xác nhận / bắt đầu mượn" />
                  <Legend color="bg-accent-rose" label="Hạn trả đã thỏa thuận" />
                  <Legend color="bg-accent-lime" label="Trả sách hoàn tất" />
                </div>
              </>
            )}

            {view === 'upcoming' ? (
              <div className="mt-5 grid gap-5 lg:grid-cols-2">
                <div>
                  <h3 className="font-bold text-text-primary">Cuộc hẹn sắp tới</h3>
                  {upcoming.length === 0 ? <p className="mt-3 text-sm text-text-muted">Chưa có cuộc hẹn nào sắp tới.</p> : (
                    <div className="mt-3 space-y-3">
                      {upcoming.map((appointment) => (
                        <AppointmentCard
                          key={appointment.id}
                          appointment={appointment}
                          bookTitle={appointmentTitle(appointment)}
                          currentUserId={user.id}
                          busy={busyAppointmentId === appointment.id}
                          onRespond={(action) => void respondAppointment(appointment, action)}
                          onReschedule={() => openRescheduleForm(appointment)}
                        />
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <h3 className="font-bold text-text-primary">Hạn trả sách</h3>
                  <LoanDeadlines loans={openLoans} titles={loanTitles} userId={user.id} />
                </div>
              </div>
            ) : (
              <div className="mt-5 grid gap-5 lg:grid-cols-[1.15fr_.85fr]">
                <div>
                  <h3 className="font-bold text-text-primary">Ngày {formatVietnamDate(selectedDate)}</h3>
                  <div className="mt-3 space-y-3">
                    {selectedAppointments.map((appointment) => (
                      <AppointmentCard
                        key={appointment.id}
                        appointment={appointment}
                        bookTitle={appointmentTitle(appointment)}
                        currentUserId={user.id}
                        busy={busyAppointmentId === appointment.id}
                        onRespond={(action) => void respondAppointment(appointment, action)}
                        onReschedule={() => openRescheduleForm(appointment)}
                      />
                    ))}
                    {selectedDueLoans.map((loan) => (
                      <article key={loan.id} className="rounded-xl border border-accent-rose/20 bg-accent-rose/[0.04] p-3">
                        <p className="text-sm font-semibold text-text-primary">Hạn trả: {loanTitles[loan.request_id] ?? 'Sách đang mượn'}</p>
                        <p className="mt-1 text-xs text-text-muted">
                          {loan.borrower_id === user.id ? 'Bạn là người mượn' : 'Bạn là người cho mượn'} · Phiếu {loan.id.slice(0, 8)}
                          {loan.status === 'awaiting_return_confirmation' ? ' · Đang chờ xác nhận đã nhận lại' : ''}
                        </p>
                        <p className="mt-2 text-xs text-accent-rose">Đây là hạn trả đã thỏa thuận, không phải lịch hẹn và không tự hoàn tất việc trả sách.</p>
                      </article>
                    ))}
                    {selectedStartLoans.map((loan) => (
                      <article key={`start-${loan.id}`} className="rounded-xl border border-accent-blue/20 bg-accent-blue/[0.04] p-3">
                        <p className="text-sm font-semibold text-text-primary">Bắt đầu mượn: {loanTitles[loan.request_id] ?? 'Sách đang mượn'}</p>
                        <p className="mt-1 text-xs text-text-muted">{loan.borrower_id === user.id ? 'Bạn là người mượn' : 'Bạn là người cho mượn'} · Phiếu {loan.id.slice(0, 8)}</p>
                      </article>
                    ))}
                    {selectedCompletedReturns.map((loan) => (
                      <article key={`returned-${loan.id}`} className="rounded-xl border border-accent-lime/20 bg-accent-lime/[0.04] p-3">
                        <p className="text-sm font-semibold text-text-primary">Đã hoàn tất trả: {loanTitles[loan.request_id] ?? 'Sách đã mượn'}</p>
                        <p className="mt-1 text-xs text-text-muted">Hai bên đã xác nhận hoàn tất · Phiếu {loan.id.slice(0, 8)}</p>
                      </article>
                    ))}
                    {selectedAppointments.length === 0 && selectedDueLoans.length === 0 && selectedStartLoans.length === 0 && selectedCompletedReturns.length === 0 && (
                      <p className="rounded-xl border border-dashed border-glass/15 p-4 text-sm text-text-muted">Không có lịch hẹn hoặc hạn trả trong ngày này.</p>
                    )}
                  </div>
                </div>
                <div>
                  <h3 className="font-bold text-text-primary">Hạn trả gần nhất</h3>
                  <LoanDeadlines loans={openLoans} titles={loanTitles} userId={user.id} />
                </div>
              </div>
            )}
          </section>

          <section className="grid gap-5 lg:grid-cols-2">
            <div className="glass-card rounded-2xl p-4 sm:p-5">
              <h2 className="font-bold text-text-primary">Cuộc hẹn sắp tới</h2>
              {upcoming.length === 0 ? (
                <p className="mt-3 text-sm text-text-muted">Chưa có lịch hẹn sắp tới. Hãy đề xuất thời gian từ một giao dịch đã xác nhận.</p>
              ) : (
                <div className="mt-3 space-y-3">
                  {upcoming.slice(0, 6).map((appointment) => (
                    <AppointmentCard
                      key={appointment.id}
                      appointment={appointment}
                      bookTitle={appointmentTitle(appointment)}
                      currentUserId={user.id}
                      busy={busyAppointmentId === appointment.id}
                      onRespond={(action) => void respondAppointment(appointment, action)}
                      onReschedule={() => openRescheduleForm(appointment)}
                    />
                  ))}
                </div>
              )}
            </div>
            <div className="glass-card rounded-2xl p-4 sm:p-5">
              <h2 className="font-bold text-text-primary">Lịch sử</h2>
              {history.length === 0 ? (
                completedLoans.length === 0
                  ? <p className="mt-3 text-sm text-text-muted">Các lịch đã hoàn tất, từ chối hoặc hủy sẽ xuất hiện tại đây.</p>
                  : null
              ) : (
                <div className="mt-3 space-y-2">
                  {history.slice(0, 8).map((appointment) => (
                    <AppointmentCard
                      key={appointment.id}
                      appointment={appointment}
                      bookTitle={appointmentTitle(appointment)}
                      currentUserId={user.id}
                      busy={busyAppointmentId === appointment.id}
                      onRespond={(action) => void respondAppointment(appointment, action)}
                      onReschedule={() => {}}
                      compact
                    />
                  ))}
                </div>
              )}
              {completedLoans.length > 0 && (
                <div className="mt-3 space-y-2">
                  {completedLoans.slice(0, 8).map((loan) => (
                    <article key={loan.id} className="rounded-xl border border-accent-lime/20 bg-accent-lime/[0.035] p-3">
                      <p className="text-sm font-semibold text-text-primary">{loanTitles[loan.request_id] ?? 'Sách đã mượn'} · Đã hoàn tất</p>
                      <p className="mt-1 text-xs text-text-muted">
                        Hoàn tất trả {formatVietnamDate(completedReturnDateKey(loan) ?? loan.expected_return_date)}
                        {' · '}{loan.borrower_id === user.id ? 'Bạn là người mượn' : 'Bạn là người cho mượn'}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  )
}

function Summary({ label, value }: { label: string; value: number }) {
  return (
    <article className="glass-card rounded-2xl p-4">
      <p className="text-xs text-text-muted">{label}</p>
      <p className="mt-1 text-2xl font-black text-text-primary">{value}</p>
    </article>
  )
}

function Legend({ color, label }: { color: string; label: string }) {
  return <span className="inline-flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${color}`} />{label}</span>
}

function LoanDeadlines({ loans, titles, userId }: { loans: LoanRow[]; titles: Record<string, string>; userId: string }) {
  const upcomingLoans = [...loans].sort((left, right) => left.expected_return_date.localeCompare(right.expected_return_date))
  if (upcomingLoans.length === 0) return <p className="mt-3 text-sm text-text-muted">Không có sách đang chờ trả.</p>
  return (
    <div className="mt-3 space-y-2">
      {upcomingLoans.slice(0, 8).map((loan) => {
        const remaining = daysUntilVietnam(loan.expected_return_date)
        return (
          <article key={loan.id} className="rounded-xl border border-glass/10 p-3">
            <p className="text-sm font-semibold text-text-primary">{titles[loan.request_id] ?? 'Sách đang mượn'}</p>
            <p className="mt-1 text-xs text-text-muted">
              Bắt đầu {formatVietnamDate(loan.start_date)} · Hạn trả {formatVietnamDate(loan.expected_return_date)} · {loan.borrower_id === userId ? 'Bạn đang mượn' : 'Bạn đang cho mượn'}
              {loan.status === 'awaiting_return_confirmation' ? ' · Chờ xác nhận nhận lại' : ''}
            </p>
            {remaining !== null && (
              <p className={`mt-1 text-xs font-semibold ${remaining < 0 ? 'text-accent-rose' : remaining <= 3 ? 'text-accent-yellow' : 'text-text-muted'}`}>
                {remaining < 0 ? `Quá hạn ${Math.abs(remaining)} ngày` : remaining === 0 ? 'Đến hạn hôm nay' : `Còn ${remaining} ngày`}
              </p>
            )}
          </article>
        )
      })}
    </div>
  )
}

function AppointmentCard({
  appointment,
  bookTitle,
  currentUserId,
  busy = false,
  onRespond,
  onReschedule,
  compact = false,
}: {
  appointment: BookAppointment
  bookTitle?: string
  currentUserId: string
  busy?: boolean
  onRespond: (action: AppointmentResponse) => void
  onReschedule: () => void
  compact?: boolean
}) {
  const date = safeDate(appointment.appointmentAt)
  const awaitingResponse = appointment.status === 'proposed' || appointment.status === 'reschedule_requested'
  const canConfirm = awaitingResponse && appointment.proposerId !== currentUserId
  const canReject = awaitingResponse && appointment.proposerId !== currentUserId
  const canCancel = awaitingResponse || appointment.status === 'confirmed'
  const canReschedule = appointment.status === 'confirmed'
  return (
    <article className={`rounded-xl border p-3 ${appointmentStatusClass(appointment.status)}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-text-primary">
            {appointment.kind === 'exchange' ? 'Lịch trao đổi sách' : 'Lịch hẹn trả sách'}
            {bookTitle ? ` · ${bookTitle}` : ''}
          </p>
          <p className="mt-1 flex items-center gap-1 text-xs text-text-muted">
            <Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {date
              ? new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short', timeZone: TIME_ZONE }).format(date)
              : 'Thời gian không xác định'}
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-[rgb(var(--color-interactive-surface)/.8)] px-2 py-1 text-[10px] font-bold text-text-primary">
          {APPOINTMENT_LABELS[appointment.status]}
        </span>
      </div>
      {!compact && (
        <>
          <p className="mt-2 flex items-center gap-1 text-xs text-text-muted"><MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{appointment.location}</p>
          {appointment.notes && <p className="mt-1 text-xs text-text-muted">{appointment.notes}</p>}
          {appointment.rescheduleOf && <p className="mt-2 text-xs text-accent-yellow">Đề xuất mới · lịch trước vẫn còn hiệu lực nếu chưa được xác nhận</p>}
          {(canConfirm || canReject || canCancel || canReschedule) && (
            <div className="mt-3 flex flex-wrap gap-2">
              {canConfirm && <Button size="sm" disabled={busy} onClick={() => onRespond('confirm')}>Xác nhận</Button>}
              {canReschedule && <Button size="sm" variant="outline" disabled={busy} onClick={onReschedule}>Đề xuất giờ khác</Button>}
              {canReject && <Button size="sm" variant="outline" disabled={busy} onClick={() => onRespond('reject')}>Từ chối</Button>}
              {canCancel && <Button size="sm" variant="ghost" disabled={busy} onClick={() => onRespond('cancel')}>Hủy lịch</Button>}
            </div>
          )}
        </>
      )}
    </article>
  )
}

function appointmentDotClass(appointment: BookAppointment) {
  if (appointment.status === 'proposed' || appointment.status === 'reschedule_requested') return 'bg-accent-yellow'
  if (appointment.status === 'confirmed') return 'bg-accent-blue'
  if (appointment.status === 'completed') return 'bg-accent-lime'
  return appointment.kind === 'exchange' ? 'bg-accent-teal' : 'bg-accent-rose'
}

function appointmentBadgeClass(appointment: BookAppointment) {
  if (appointment.status === 'confirmed') return 'bg-accent-blue/10 text-accent-blue'
  if (appointment.status === 'completed') return 'bg-accent-lime/10 text-accent-lime'
  if (appointment.kind === 'exchange') return 'bg-accent-teal/10 text-accent-teal'
  return 'bg-accent-yellow/10 text-accent-yellow'
}

function appointmentShortLabel(appointment: BookAppointment) {
  if (appointment.status === 'confirmed') return appointment.kind === 'exchange' ? 'Đổi (đã chốt)' : 'Trả (đã chốt)'
  if (appointment.status === 'completed') return 'Đã hoàn tất'
  return appointment.kind === 'exchange' ? 'Trao đổi' : 'Đề xuất trả'
}

function appointmentStatusClass(status: BookAppointment['status']) {
  if (status === 'confirmed') return 'border-accent-teal/20 bg-accent-teal/[0.035]'
  if (status === 'completed') return 'border-accent-lime/20 bg-accent-lime/[0.035]'
  if (status === 'proposed' || status === 'reschedule_requested') return 'border-accent-yellow/25 bg-accent-yellow/[0.04]'
  if (status === 'cancelled' || status === 'rejected' || status === 'expired') return 'border-accent-rose/15 bg-accent-rose/[0.025]'
  return 'border-glass/10 bg-[rgb(var(--color-interactive-surface)/.28)]'
}

function safeDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function safeVietnamDateKey(value: string | Date | null | undefined): string | null {
  const date = safeDate(value)
  if (!date) return null
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const dateParts = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${dateParts.year}-${dateParts.month}-${dateParts.day}`
}

function safeVietnamTimeInput(value: string | Date | null | undefined): string | null {
  const date = safeDate(value)
  if (!date) return null
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const timeParts = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${timeParts.hour}:${timeParts.minute}`
}

function safeDateKeySlice(value: string | null | undefined): string | null {
  if (!value || value.length < 10) return null
  const key = value.slice(0, 10)
  return parseIsoDateKey(key) ? key : null
}

function dateToKey(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

function addDaysToDateKey(key: string, days: number) {
  const [year, month, day] = key.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day + days))
  return dateToKey(date)
}

function formatVietnamDate(key: string) {
  const slice = safeDateKeySlice(key)
  if (!slice) return key
  const [year, month, day] = slice.split('-').map(Number)
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, day, 12)),
  )
}

function formatWeekLabel(dateKey: string) {
  const [year, month, day] = dateKey.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day, 12))
  const monday = new Date(date)
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7))
  const sunday = new Date(monday)
  sunday.setUTCDate(sunday.getUTCDate() + 6)
  const formatter = new Intl.DateTimeFormat('vi-VN', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  return `${formatter.format(monday)} – ${formatter.format(sunday)}`
}

function daysUntilVietnam(date: string) {
  const slice = safeDateKeySlice(date)
  if (!slice) return null
  const today = getTodayVietnamDateKey()
  const todayParts = today.split('-').map(Number)
  const targetParts = slice.split('-').map(Number)
  const todayValue = Date.UTC(todayParts[0], todayParts[1] - 1, todayParts[2])
  const targetValue = Date.UTC(targetParts[0], targetParts[1] - 1, targetParts[2])
  return Math.round((targetValue - todayValue) / 86400000)
}

function completedReturnDateKey(loan: LoanRow) {
  if (loan.actual_return_date) {
    const slice = safeDateKeySlice(loan.actual_return_date)
    if (slice) return slice
  }
  return safeVietnamDateKey(loan.completed_at)
}
