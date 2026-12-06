import { useCallback, useState } from 'react'
import { BrowserRouter, useLocation } from 'react-router-dom'
import { SiteLoadingScreen } from './components/SiteLoadingScreen'
import { AuthProvider } from './hooks/useAuth'
import { useAuth as useAuthState } from './hooks/useAuthState'
import { useAppSettings } from './hooks/useAppSettings'
import { ToastProvider } from './components/Toast'
import { AppRoutes } from './routes/AppRoutes'
import { CommandPalette } from './components/CommandPalette'
import { PwaInstallProvider } from './hooks/usePwaInstall'
import { AppSettingsProvider } from './hooks/AppSettingsProvider'
import { AudioFeedback } from './components/AudioFeedback'

function ApplicationContent() {
  const { loading: authLoading } = useAuthState()
  const { initialized: settingsInitialized } = useAppSettings()
  const location = useLocation()
  const [initialRouteReady, setInitialRouteReady] = useState(false)
  const markInitialRouteReady = useCallback(() => setInitialRouteReady(true), [])
  const isProtectedAppRoute = location.pathname === '/app' || location.pathname.startsWith('/app/')
  const ready = settingsInitialized && initialRouteReady && (!isProtectedAppRoute || !authLoading)

  return (
    <>
      <div aria-busy={!ready}>
        <AppRoutes onInitialRouteReady={markInitialRouteReady} />
      </div>
      <CommandPalette />
      <AudioFeedback />
      <SiteLoadingScreen ready={ready} />
    </>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <AppSettingsProvider>
        <PwaInstallProvider>
          <AuthProvider>
            <ToastProvider>
              <ApplicationContent />
            </ToastProvider>
          </AuthProvider>
        </PwaInstallProvider>
      </AppSettingsProvider>
    </BrowserRouter>
  )
}
