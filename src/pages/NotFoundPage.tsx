import { ArrowLeft, BookOpen, Search } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Navbar } from '../components/Navbar'
import { Button } from '../components/Button'
import { GradientButton } from '../components/GradientButton'
import { useAuth } from '../hooks/useAuthState'

export function NotFoundPage() {
  const { user } = useAuth()

  return (
    <div className="app-shell min-h-screen bg-dark">
      <Navbar variant="app" />
      <main className="mx-auto flex min-h-[82vh] max-w-2xl flex-col items-center justify-center px-5 pb-16 pt-24 text-center sm:px-8">
        <div className="mb-6 grid h-16 w-16 place-items-center rounded-2xl border border-accent-yellow/25 bg-accent-yellow/10 text-accent-yellow">
          <BookOpen className="h-8 w-8" aria-hidden="true" />
        </div>
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-accent-yellow">404 · Không tìm thấy trang</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight text-text-primary sm:text-5xl">
          Trang này chưa lên kệ
        </h1>
        <p className="mt-4 max-w-md text-sm leading-relaxed text-text-muted sm:text-base">
          Liên kết bạn mở có thể đã đổi địa chỉ hoặc không còn tồn tại. Hãy quay lại trang chủ hoặc khám phá các cuốn sách đang có trên Booki.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link to={user ? '/app' : '/explore'}>
            <GradientButton icon={<Search className="h-4 w-4" />}>
              Khám phá sách
            </GradientButton>
          </Link>
          <Link to="/">
            <Button variant="outline">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Về trang chủ
            </Button>
          </Link>
        </div>
      </main>
    </div>
  )
}
