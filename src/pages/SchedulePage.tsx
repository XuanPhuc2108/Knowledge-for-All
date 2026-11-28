import { useEffect, useMemo, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, MapPin } from 'lucide-react'
import { Button } from '../components/Button'
import { EmptyState } from '../components/EmptyState'
import { useAuth } from '../hooks/useAuthState'
import { useToast } from '../hooks/useToast'
import { getAdapter } from '../lib/dataAdapter'
import { getSupabaseClient } from '../lib/supabase'
import type { BookAppointment, ExchangeRequest } from '../types/book'

interface LoanRow {
  id: string
  borrower_id: string
  lender_id: string
  expected_return_date: string
  status: 'active' | 'awaiting_return_confirmation' | 'completed' | 'cancelled'
}

const APPOINTMENT_LABELS: Record<BookAppointment['status'], string> = {
  proposed: 'Chờ xác nhận',
  confirmed: 'Đã có lịch',
  reschedule_requested: 'Đề nghị đổi giờ',
  rejected: 'Đã từ chối',
  cancelled: 'Đã hủy',
  completed: 'Hoàn tất',
  expired: 'Đã hết hạn',
}

export function SchedulePage() {
  const { user } = useAuth()
  const { showToast } = useToast()
  const supabase = getSupabaseClient()
  const [appointments, setAppointments] = useState<BookAppointment[]>([])
  const [loans, setLoans] = useState<LoanRow[]>([])
  const [exchanges, setExchanges] = useState<ExchangeRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [month, setMonth] = useState(() => new Date())
  const [createOpen, setCreateOpen] = useState(false)

  useEffect(() => {
    if (!user) return
    let cancelled = false
    void (async () => {
      try {
        const [appointmentResult, exchangeResult, loanResult] = await Promise.all([
          getAdapter().getAppointments(user.id),
          getAdapter().getExchangeRequests(user.id),
          supabase
            ? supabase.from('book_loans').select('id,borrower_id,lender_id,expected_return_date,status')
                .or(`borrower_id.eq.${user.id},lender_id.eq.${user.id}`)
                .order('expected_return_date', { ascending: true })
            : Promise.resolve({ data: [], error: null }),
        ])
        if (loanResult.error) throw loanResult.error
        if (cancelled) return
        setAppointments(appointmentResult)
        setExchanges(exchangeResult)
        setLoans((loanResult.data ?? []) as LoanRow[])
        setError(null)
      } catch (cause) {
        if (cancelled) return
        console.error('Unable to load schedule', cause)
        setError('Chưa thể tải lịch. Vui lòng thử lại.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [supabase, user])

  const calendarDays = useMemo(() => {
    const monthStart = new Date(month.getFullYear(), month.getMonth(), 1)
    const monthEnd = new Date(month.getFullYear(), month.getMonth() + 1, 0)
    const days: (Date | null)[] = []
    for (let index = 0; index < monthStart.getDay(); index += 1) days.push(null)
    for (let day = 1; day <= monthEnd.getDate(); day += 1) {
      days.push(new Date(month.getFullYear(), month.getMonth(), day))
    }
    return days
  }, [month])

  const now = new Date()
  const upcoming = appointments
    .filter((appointment) => new Date(appointment.appointmentAt) >= now && appointment.status !== 'cancelled')
    .sort((left, right) => left.appointmentAt.localeCompare(right.appointmentAt))

  const returnAppointments = appointments.filter((appointment) => appointment.kind === 'return')
  const exchangeAppointments = appointments.filter((appointment) => appointment.kind === 'exchange')
  const pendingAppointments = appointments.filter((appointment) => appointment.status === 'proposed')


  if (!user) return null

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-accent-yellow">MY SCHEDULE</p>
          <h1 className="mt-2 text-3xl font-black tracking-tight text-text-primary sm:text-4xl">Lịch của tôi</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-muted">
            Quản lý lịch trao đổi, lịch trả sách và hạn mượn theo giờ Việt Nam.
          </p>
        </div>
        <Button onClick={() => setCreateOpen((open) => !open)}>
          <CalendarDays className="h-4 w-4" /> Đề xuất lịch hẹn
        </Button>
      </header>

      {createOpen && (
        <form
          className="glass-card grid gap-3 rounded-2xl p-4 sm:grid-cols-2 sm:p-6"
          onSubmit={async (event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            const kind = String(form.get('kind')) as 'exchange' | 'return'
            const targetId = String(form.get('targetId'))
            const date = String(form.get('date'))
            const time = String(form.get('time'))
            const location = String(form.get('location')).trim()
            if (!targetId || !date || !time || location.length < 3) {
              showToast('Điền đủ giao dịch, ngày, giờ và địa điểm.', 'error')
              return
            }
            try {
              await getAdapter().createAppointment({
                kind,
                exchangeRequestId: kind === 'exchange' ? targetId : undefined,
                loanId: kind === 'return' ? targetId : undefined,
                appointmentAt: new Date(`${date}T${time}:00+07:00`).toISOString(),
                location,
                notes: String(form.get('notes') ?? '').trim() || undefined,
              })
              setCreateOpen(false)
              window.location.reload()
              showToast('Đã đề xuất lịch hẹn.', 'success')
            } catch (cause) {
              showToast(cause instanceof Error ? cause.message : 'Chưa thể tạo lịch hẹn.', 'error')
            }
          }}
        >
          <label className="text-sm text-text-primary">
            Loại lịch
            <select name="kind" className="field-control mt-1.5">
              <option value="exchange">Trao đổi sách</option>
              <option value="return">Trả sách</option>
            </select>
          </label>
          <label className="text-sm text-text-primary">
            Giao dịch
            <select name="targetId" required className="field-control mt-1.5">
              <option value="">Chọn giao dịch đang hoạt động</option>
              {exchanges.filter((item) => item.status === 'accepted').map((item) => (
                <option key={item.id} value={item.id}>{item.bookTitle ?? 'Trao đổi sách'}</option>
              ))}
              {loans.filter((loan) => loan.status === 'active' || loan.status === 'awaiting_return_confirmation').map((loan) => (
                <option key={loan.id} value={loan.id}>Phiếu mượn {loan.id.slice(0, 8)}</option>
              ))}
            </select>
          </label>
          <label className="text-sm text-text-primary">Ngày<input name="date" type="date" required className="field-control mt-1.5" /></label>
          <label className="text-sm text-text-primary">Giờ<input name="time" type="time" required className="field-control mt-1.5" /></label>
          <label className="text-sm text-text-primary sm:col-span-2">Địa điểm gặp<input name="location" required minLength={3} maxLength={300} className="field-control mt-1.5" placeholder="Ví dụ: Cổng thư viện..." /></label>
          <label className="text-sm text-text-primary sm:col-span-2">Ghi chú<textarea name="notes" rows={2} maxLength={1000} className="field-control mt-1.5" /></label>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Hủy</Button>
            <Button type="submit">Đề xuất lịch</Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="glass-card h-64 animate-pulse rounded-2xl" role="status">Đang tải lịch...</div>
      ) : error ? (
        <EmptyState title="Chưa mở được lịch" description={error} actionLabel="Thử lại" onAction={() => window.location.reload()} />
      ) : (
        <>
          <section className="grid gap-3 sm:grid-cols-3" aria-label="Tổng quan lịch">
            <Summary label="Sắp tới" value={upcoming.length} />
            <Summary label="Chờ xác nhận" value={pendingAppointments.length} />
            <Summary label="Lịch trả sách" value={loans.filter((loan) => loan.status !== 'completed' && loan.status !== 'cancelled').length} />
          </section>

          <section className="glass-card rounded-2xl p-4 sm:p-6">
            <div className="mb-4 flex items-center justify-between gap-3">
              <button type="button" aria-label="Tháng trước" className="rounded-xl border border-glass/10 p-2 text-text-primary" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>
                <ChevronLeft className="h-5 w-5" />
              </button>
              <h2 className="font-bold text-text-primary">
                {new Intl.DateTimeFormat('vi-VN', { month: 'long', year: 'numeric' }).format(month)}
              </h2>
              <button type="button" aria-label="Tháng sau" className="rounded-xl border border-glass/10 p-2 text-text-primary" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>
                <ChevronRight className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-7 gap-px overflow-hidden rounded-xl border border-glass/10 bg-glass/10">
              {['CN','T2','T3','T4','T5','T6','T7'].map((label) => (
                <div key={label} className="bg-[rgb(var(--color-interactive-surface)/.75)] px-1 py-2 text-center text-[10px] font-bold text-text-muted">{label}</div>
              ))}
              {calendarDays.map((day, index) => {
                const dayAppointments = day ? appointments.filter((appointment) => {
                  const date = new Date(appointment.appointmentAt)
                  return date.getFullYear() === day.getFullYear()
                    && date.getMonth() === day.getMonth()
                    && date.getDate() === day.getDate()
                }) : []
                return (
                  <div key={index} className="min-h-20 bg-[rgb(var(--color-dark-secondary)/.92)] p-1.5 sm:min-h-24">
                    {day && (
                      <>
                        <span className="text-xs text-text-muted">{day.getDate()}</span>
                        {dayAppointments.slice(0, 2).map((appointment) => (
                          <span key={appointment.id} className="mt-1 block truncate rounded-md bg-accent-yellow/10 px-1 py-0.5 text-[9px] font-semibold text-accent-yellow">
                            {appointment.kind === 'exchange' ? 'Trao đổi' : 'Trả sách'}
                          </span>
                        ))}
                      </>
                    )}
                  </div>
                )
              })}
            </div>
          </section>

          <section className="grid gap-4 lg:grid-cols-[1fr_1fr]">
            <div className="glass-card rounded-2xl p-4 sm:p-5">
              <h2 className="font-bold text-text-primary">Sắp tới</h2>
              {upcoming.length === 0 ? (
                <p className="mt-3 text-sm text-text-muted">Chưa có lịch hẹn sắp tới.</p>
              ) : (
                <div className="mt-3 space-y-2">
                  {upcoming.slice(0, 8).map((appointment) => (
                    <AppointmentCard
                      key={appointment.id}
                      appointment={appointment}
                      currentUserId={user.id}
                      onRespond={(action) => void getAdapter().respondAppointment(appointment.id, action)
                        .then(() => window.location.reload())
                        .catch((cause) => showToast(cause instanceof Error ? cause.message : 'Chưa thể cập nhật lịch.', 'error'))}
                    />
                  ))}
                </div>
              )}
            </div>

            <div className="glass-card rounded-2xl p-4 sm:p-5">
              <h2 className="font-bold text-text-primary">Hạn trả sách</h2>
              {loans.filter((loan) => loan.status !== 'completed' && loan.status !== 'cancelled').length === 0 ? (
                <p className="mt-3 text-sm text-text-muted">Không có sách đang chờ trả.</p>
              ) : (
                <div className="mt-3 space-y-2">
                  {loans.filter((loan) => loan.status !== 'completed' && loan.status !== 'cancelled').map((loan) => (
                    <article key={loan.id} className="rounded-xl border border-glass/10 p-3">
                      <p className="text-sm font-semibold text-text-primary">
                        Hạn trả: {new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium' }).format(new Date(`${loan.expected_return_date}T12:00:00`))}
                      </p>
                      <p className="mt-1 text-xs text-text-muted">
                        {loan.borrower_id === user.id ? 'Bạn đang mượn sách này' : 'Bạn đang cho mượn sách này'}
                      </p>
                      {returnAppointments.find((appointment) => appointment.loanId === loan.id) && (
                        <p className="mt-2 text-xs text-accent-yellow">Đã có đề xuất lịch trả sách</p>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </div>
          </section>

          {exchangeAppointments.length === 0 && returnAppointments.length === 0 && exchanges.filter((item) => item.status === 'accepted').length === 0 && (
            <div className="text-sm text-text-muted">Chưa có lịch trao đổi hoặc trả sách.</div>
          )}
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

function AppointmentCard({
  appointment,
  currentUserId,
  onRespond,
}: {
  appointment: BookAppointment
  currentUserId: string
  onRespond: (action: 'confirm' | 'reject' | 'reschedule' | 'cancel') => void
}) {
  const date = new Date(appointment.appointmentAt)
  return (
    <article className="rounded-xl border border-glass/10 p-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-text-primary">
            {appointment.kind === 'exchange' ? 'Lịch trao đổi sách' : 'Lịch trả sách'}
          </p>
          <p className="mt-1 flex items-center gap-1 text-xs text-text-muted">
            <Clock3 className="h-3.5 w-3.5" />
            {new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(date)}
          </p>
        </div>
        <span className="rounded-full bg-accent-yellow/10 px-2 py-1 text-[10px] font-bold text-accent-yellow">
          {APPOINTMENT_LABELS[appointment.status]}
        </span>
      </div>
      <p className="mt-2 flex items-center gap-1 text-xs text-text-muted"><MapPin className="h-3.5 w-3.5" />{appointment.location}</p>
      {appointment.notes && <p className="mt-1 text-xs text-text-muted">{appointment.notes}</p>}
      {appointment.status !== 'confirmed' && appointment.status !== 'cancelled' && appointment.status !== 'completed' && (
        <div className="mt-3 flex flex-wrap gap-2">
          {appointment.proposerId !== currentUserId ? (
            <>
              <Button size="sm" onClick={() => onRespond('confirm')}>Xác nhận</Button>
              <Button size="sm" variant="outline" onClick={() => onRespond('reschedule')}>Đổi giờ</Button>
              <Button size="sm" variant="ghost" onClick={() => onRespond('reject')}>Từ chối</Button>
            </>
          ) : null}
        </div>
      )}
    </article>
  )
}
