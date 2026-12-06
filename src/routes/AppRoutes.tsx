import { lazy, Suspense, useEffect, useRef } from 'react'
import { AnimatePresence } from 'framer-motion'
import { Route, Routes, useLocation } from 'react-router-dom'
import { AppLayout } from '../components/AppLayout'
import { AuthGuard } from '../components/AuthGuard'
import { Navbar } from '../components/Navbar'
import { PageTransition } from '../components/PageTransition'
import { APP_NAME } from '../lib/constants'

function InitialRouteReady({ onReady }: { onReady: () => void }) {
  const signaled = useRef(false)

  useEffect(() => {
    if (signaled.current) return
    signaled.current = true
    onReady()
  }, [onReady])

  return null
}

const LandingPage = lazy(() => import('../pages/LandingPage').then((m) => ({ default: m.LandingPage })))
const DashboardPage = lazy(() => import('../pages/DashboardPage').then((m) => ({ default: m.DashboardPage })))
const LoginPage = lazy(() => import('../pages/LoginPage').then((m) => ({ default: m.LoginPage })))
const RegisterPage = lazy(() => import('../pages/RegisterPage').then((m) => ({ default: m.RegisterPage })))
const ResetPasswordPage = lazy(() => import('../pages/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage })))
const AddBookPage = lazy(() => import('../pages/AddBookPage').then((m) => ({ default: m.AddBookPage })))
const NearbyPage = lazy(() => import('../pages/NearbyPage').then((m) => ({ default: m.NearbyPage })))
const MyBooksPage = lazy(() => import('../pages/MyBooksPage').then((m) => ({ default: m.MyBooksPage })))
const ProfilePage = lazy(() => import('../pages/ProfilePage').then((m) => ({ default: m.ProfilePage })))
const SettingsPage = lazy(() => import('../pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))
const BookDetailsPage = lazy(() => import('../pages/BookDetailsPage').then((m) => ({ default: m.BookDetailsPage })))
const EditBookPage = lazy(() => import('../pages/EditBookPage').then((m) => ({ default: m.EditBookPage })))
const ModerationPage = lazy(() => import('../pages/ModerationPage').then((m) => ({ default: m.ModerationPage })))
const RequestsPage = lazy(() => import('../pages/RequestsPage').then((m) => ({ default: m.RequestsPage })))
const BorrowingPage = lazy(() => import('../pages/BorrowingPage').then((m) => ({ default: m.BorrowingPage })))
const ChatPage = lazy(() => import('../pages/ChatPage').then((m) => ({ default: m.ChatPage })))
const SchedulePage = lazy(() => import('../pages/SchedulePage').then((m) => ({ default: m.SchedulePage })))
const NotFoundPage = lazy(() => import('../pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage })))

const ROUTE_TITLES: Record<string, string> = {
  '/': `${APP_NAME} — Sách hay, share liền tay`,
  '/explore': `Khám phá sách | ${APP_NAME}`,
  '/login': `Đăng nhập | ${APP_NAME}`,
  '/register': `Đăng ký | ${APP_NAME}`,
  '/reset-password': `Lấy lại mật khẩu | ${APP_NAME}`,
  '/app': `Tủ sách cộng đồng | ${APP_NAME}`,
  '/app/add-book': `Đăng sách mới | ${APP_NAME}`,
  '/app/nearby': `Sách gần bạn | ${APP_NAME}`,
  '/app/my-books': `Sách của tôi | ${APP_NAME}`,
  '/app/profile': `Hồ sơ | ${APP_NAME}`,
  '/app/settings': `Cài đặt | ${APP_NAME}`,
  '/app/requests': `Yêu cầu trao đổi | ${APP_NAME}`,
  '/app/borrowing': `Quản lý mượn trả | ${APP_NAME}`,
  '/app/schedule': `Lịch hẹn trao sách | ${APP_NAME}`,
}

function RouteDocumentTitle() {
  const { pathname } = useLocation()

  useEffect(() => {
    const normalized = pathname.replace(/\/+$/, '') || '/'
    if (/^\/(?:app\/)?books\/[^/]+$/.test(normalized)) return
    document.title = ROUTE_TITLES[normalized] ?? `${APP_NAME} — Sách hay, share liền tay`
  }, [pathname])

  return null
}

function Loading() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-dark">
      <div className="h-10 w-10 animate-spin rounded-full border-2 border-accent-yellow border-t-transparent" />
    </div>
  )
}

export function AppRoutes({ onInitialRouteReady }: { onInitialRouteReady: () => void }) {
  const location = useLocation()

  return (
    <Suspense fallback={<Loading />}>
      <InitialRouteReady onReady={onInitialRouteReady} />
      <RouteDocumentTitle />
      <AnimatePresence mode="wait">
        <Routes location={location} key={location.pathname}>
          <Route
            path="/"
            element={
              <PageTransition>
                <LandingPage />
              </PageTransition>
            }
          />
          <Route
            path="/login"
            element={
              <PageTransition>
                <LoginPage />
              </PageTransition>
            }
          />
          <Route
            path="/register"
            element={
              <PageTransition>
                <RegisterPage />
              </PageTransition>
            }
          />
          <Route
            path="/reset-password"
            element={
              <PageTransition>
                <ResetPasswordPage />
              </PageTransition>
            }
          />
          <Route
            path="/explore"
            element={
              <PageTransition>
                <div className="app-shell min-h-screen bg-dark">
                  <Navbar variant="app" />
                  <main className="mx-auto max-w-7xl px-5 pb-16 pt-24 sm:px-8 lg:px-16">
                    <DashboardPage publicMode />
                  </main>
                </div>
              </PageTransition>
            }
          />
          <Route
            path="/books/:id"
            element={
              <PageTransition>
                <div className="app-shell min-h-screen bg-dark">
                  <Navbar variant="app" />
                  <main className="mx-auto max-w-7xl px-5 pb-16 pt-24 sm:px-8 lg:px-16">
                    <BookDetailsPage publicMode />
                  </main>
                </div>
              </PageTransition>
            }
          />
          <Route
            path="/app"
            element={
              <AuthGuard>
                <AppLayout />
              </AuthGuard>
            }
          >
            <Route
              index
              element={
                <PageTransition>
                  <DashboardPage />
                </PageTransition>
              }
            />
            <Route
              path="add-book"
              element={
                <PageTransition>
                  <AddBookPage />
                </PageTransition>
              }
            />
            <Route
              path="nearby"
              element={
                <PageTransition>
                  <NearbyPage />
                </PageTransition>
              }
            />
            <Route
              path="my-books"
              element={
                <PageTransition>
                  <MyBooksPage />
                </PageTransition>
              }
            />
            <Route
              path="profile"
              element={
                <PageTransition>
                  <ProfilePage />
                </PageTransition>
              }
            />
            <Route
              path="settings"
              element={
                <PageTransition>
                  <SettingsPage />
                </PageTransition>
              }
            />
            <Route
              path="books/:id"
              element={
                <PageTransition>
                  <BookDetailsPage />
                </PageTransition>
              }
            />
            <Route
              path="my-books/:id/edit"
              element={
                <PageTransition>
                  <EditBookPage />
                </PageTransition>
              }
            />
            <Route
              path="moderation"
              element={
                <PageTransition>
                  <ModerationPage />
                </PageTransition>
              }
            />
            <Route
              path="requests"
              element={
                <PageTransition>
                  <RequestsPage />
                </PageTransition>
              }
            />
            <Route
              path="borrowing"
              element={
                <PageTransition>
                  <BorrowingPage />
                </PageTransition>
              }
            />
            <Route
              path="schedule"
              element={
                <PageTransition>
                  <SchedulePage />
                </PageTransition>
              }
            />
            <Route
              path="messages/:chatId"
              element={
                <PageTransition>
                  <ChatPage />
                </PageTransition>
              }
            />
          </Route>
          <Route
            path="*"
            element={
              <PageTransition>
                <NotFoundPage />
              </PageTransition>
            }
          />
        </Routes>
      </AnimatePresence>
    </Suspense>
  )
}
