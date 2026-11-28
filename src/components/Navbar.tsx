import clsx from 'clsx'
import { BookOpen, LogIn, Plus, Search, UserPlus, Volume2, VolumeX } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuthState'
import { useAppSettings } from '../hooks/useAppSettings'
import { APP_NAME } from '../lib/constants'
import { Button } from './Button'
import { GradientButton } from './GradientButton'
import { MobileMenu } from './MobileMenu'

const openCommandPalette = () => window.dispatchEvent(new Event('booki:open-command-palette'))

export function Navbar({ variant = 'landing' }: { variant?: 'landing' | 'app' }) {
  const [scrolled, setScrolled] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const { user, logout, isLocalPreview } = useAuth()
  const { settings, setSettings } = useAppSettings()
  const navigate = useNavigate()
  const location = useLocation()
  const closeMobileMenu = useCallback(() => setMobileOpen(false), [])
  const currentPath = location.pathname.replace(/\/+$/, '') || '/'
  const isHomeActive = currentPath === '/'
  const isExploreActive = currentPath === '/explore' || currentPath === '/app'
  const isAddBookActive = currentPath === '/app/add-book'
  const explorePath = user ? '/app' : '/explore'
  const isPublicRoute = currentPath !== '/app' && !currentPath.startsWith('/app/')

  useEffect(() => {
    let frame = 0
    const onScroll = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        setScrolled(window.scrollY > 20)
      })
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [])

  const handleLogout = async () => {
    await logout()
    navigate('/')
  }

  return (
    <>
      <header
        className={clsx(
          'site-header fixed left-0 right-0 top-0 z-50 transition-[background-color,border-color] duration-200',
          scrolled || variant === 'app'
            ? 'border-b border-glass/12 bg-dark/70 shadow-[0_6px_20px_rgb(0_0_0_/_0.12)] backdrop-blur-md'
            : 'bg-transparent',
        )}
      >
        <nav className="mx-auto flex max-w-7xl items-center justify-between px-5 py-4 sm:px-8 lg:px-16">
          <Link to="/" className="flex items-center gap-2.5 font-bold text-text-primary">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-accent-yellow/20 bg-accent-yellow/10">
              <BookOpen className="h-5 w-5 text-accent-yellow" />
            </span>
            <span className="hidden text-sm font-black tracking-[-0.045em] sm:inline sm:text-base">
              {APP_NAME}
            </span>
            {isLocalPreview && (
              <span
                className="local-preview-badge"
                role="status"
                title="Member · preview@example.test · Tài khoản demo cục bộ"
              >
                LOCAL PREVIEW
              </span>
            )}
          </Link>
          {variant === 'landing' && (
            <>
              <Link
                to="/"
                aria-current={isHomeActive ? 'page' : undefined}
                className="landing-home-link md:hidden"
              >
                Trang chủ
              </Link>
              <Link
                to={explorePath}
                aria-current={isExploreActive ? 'page' : undefined}
                className="landing-explore-link md:hidden"
              >
                Khám phá
              </Link>
              <ul className="hidden items-center gap-3 lg:gap-5 md:flex">
                <li>
                  <Link
                    to="/"
                    aria-current={isHomeActive ? 'page' : undefined}
                    className="landing-home-link"
                  >
                    Trang chủ
                  </Link>
                </li>
                <li>
                  <Link
                    to={explorePath}
                    aria-current={isExploreActive ? 'page' : undefined}
                    className="landing-explore-link"
                  >
                    Khám phá
                  </Link>
                </li>
                <li>
                  <Link
                    to={user ? '/app/add-book' : '/register'}
                    aria-current={isAddBookActive ? 'page' : undefined}
                    className="landing-nav-link text-sm text-text-muted transition-colors duration-150 hover:text-text-primary"
                  >
                    Đăng sách
                  </Link>
                </li>
              </ul>
            </>
          )}

          {variant === 'app' && isPublicRoute && (
            <ul className="hidden items-center gap-3 md:flex">
              <li>
                <Link
                  to="/"
                  aria-current={isHomeActive ? 'page' : undefined}
                  className="landing-home-link"
                >
                  Trang chủ
                </Link>
              </li>
              <li>
                <Link
                  to={explorePath}
                  aria-current={isExploreActive ? 'page' : undefined}
                  className="landing-explore-link"
                >
                  Khám phá
                </Link>
              </li>
            </ul>
          )}

          <div className="hidden items-center gap-3 md:flex">
            <button
              type="button"
              data-sound="tap"
              onClick={openCommandPalette}
              className="inline-flex min-h-9 items-center gap-2 rounded-xl border border-glass/10 bg-[rgb(var(--color-interactive-surface)/.55)] px-3 text-sm text-text-muted transition-colors hover:bg-[rgb(var(--color-interactive-hover)/.85)] hover:text-text-primary"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
              Tìm nhanh
              <kbd className="hidden rounded border border-glass/10 px-1.5 py-0.5 text-[10px] lg:inline">Ctrl/⌘ K</kbd>
            </button>
            <button
              type="button"
              data-sound="off"
              aria-label={settings.soundEnabled ? 'Tắt âm thanh giao diện' : 'Bật âm thanh giao diện'}
              aria-pressed={settings.soundEnabled}
              title={settings.soundEnabled ? 'Tắt âm thanh' : 'Bật âm thanh'}
              onClick={() => setSettings((current) => ({ ...current, soundEnabled: !current.soundEnabled }))}
              className="grid h-10 w-10 place-items-center rounded-xl border border-glass/10 bg-[rgb(var(--color-interactive-surface)/.55)] text-text-muted transition-colors hover:bg-[rgb(var(--color-interactive-hover)/.85)] hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-yellow"
            >
              {settings.soundEnabled
                ? <Volume2 className="h-4 w-4" aria-hidden="true" />
                : <VolumeX className="h-4 w-4" aria-hidden="true" />}
            </button>
            {user ? (
              <>
                <Link to="/app/profile" className="max-w-40 truncate text-sm font-medium text-text-primary transition-colors hover:text-accent-yellow">
                  {user.fullName}
                </Link>
                <Button variant="ghost" size="sm" className="whitespace-nowrap" onClick={() => void handleLogout()}>
                  {isLocalPreview ? 'Thoát xem trước' : 'Đăng xuất'}
                </Button>
                <GradientButton
                  onClick={() => navigate('/app/add-book')}
                  icon={<Plus className="h-4 w-4" />}
                >
                  Đăng sách
                </GradientButton>
              </>
            ) : (
              <>
                <Link to="/login">
                  <Button variant="ghost" size="sm" className="whitespace-nowrap">
                    <LogIn className="h-4 w-4" />
                    Đăng nhập
                  </Button>
                </Link>
                <GradientButton onClick={() => navigate('/register')} icon={<UserPlus className="h-4 w-4" />}>
                  Đăng ký
                </GradientButton>
              </>
            )}
          </div>

          <button
            data-sound="tap"
            className="min-h-11 min-w-11 rounded-xl border border-glass/10 bg-[rgb(var(--color-interactive-surface)/.75)] p-2 text-text-primary transition-colors hover:bg-[rgb(var(--color-interactive-hover)/.9)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-yellow md:hidden"
            onClick={() => setMobileOpen(true)}
            aria-expanded={mobileOpen}
            aria-controls="mobile-navigation-menu"
            aria-label={mobileOpen ? 'Đóng menu điều hướng' : 'Mở menu điều hướng'}
          >
            <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
        </nav>
      </header>

      <MobileMenu
        open={mobileOpen}
        onClose={closeMobileMenu}
        user={user}
        isLocalPreview={isLocalPreview}
        onLogout={() => void handleLogout()}
        variant={variant}
        soundEnabled={settings.soundEnabled}
        onToggleSound={() => setSettings((current) => ({ ...current, soundEnabled: !current.soundEnabled }))}
      />
    </>
  )
}
