import { useEffect, useRef, useState } from 'react'
import { generateGoogleNoncePair } from '../lib/authFlow'
import { loadGoogleIdentityServices } from '../lib/googleIdentity'
import {
  GOOGLE_CLIENT_ID,
  isSupabaseConfigured,
  signInWithGoogleCredential,
  signInWithOAuthProvider,
} from '../lib/supabase'
import { userFacingError } from '../lib/userFacingError'

interface OAuthButtonsProps {
  disabled?: boolean
  googleLabel: string
  googleBusyLabel: string
  redirectTo?: string
  onError: (message: string) => void
  onBusyChange?: (busy: boolean) => void
}

export function OAuthButtons({
  disabled,
  googleLabel,
  googleBusyLabel,
  redirectTo = '/app',
  onError,
  onBusyChange,
}: OAuthButtonsProps) {
  const [googleLoading, setGoogleLoading] = useState(false)
  const [gisReady, setGisReady] = useState(false)
  const [gisUnavailable, setGisUnavailable] = useState(false)
  const gisContainerRef = useRef<HTMLDivElement>(null)
  const nonceRef = useRef<string | null>(null)
  const onErrorRef = useRef(onError)
  const onBusyChangeRef = useRef(onBusyChange)

  useEffect(() => {
    onErrorRef.current = onError
    onBusyChangeRef.current = onBusyChange
  }, [onBusyChange, onError])

  const useGisFlow = isSupabaseConfigured && Boolean(GOOGLE_CLIENT_ID) && !gisUnavailable

  useEffect(() => {
    if (!useGisFlow || disabled) return
    let cancelled = false

    void (async () => {
      try {
        const [{ rawNonce, hashedNonce }, gis] = await Promise.all([
          generateGoogleNoncePair(),
          loadGoogleIdentityServices(),
        ])
        if (cancelled || !gisContainerRef.current) return
        nonceRef.current = rawNonce

        gis.initialize({
          client_id: GOOGLE_CLIENT_ID,
          nonce: hashedNonce,
          use_fedcm_for_prompt: true,
          context: 'signin',
          callback: (response) => {
            if (cancelled) return
            const credential = response.credential
            const activeNonce = nonceRef.current
            if (!credential || !activeNonce) {
              onErrorRef.current('Bạn đã hủy đăng nhập Google hoặc chưa nhận được xác thực.')
              return
            }
            setGoogleLoading(true)
            onBusyChangeRef.current?.(true)
            void signInWithGoogleCredential(credential, activeNonce)
              .then(({ error }) => {
                if (error) throw error
              })
              .catch((cause: unknown) => {
                console.error('Unable to sign in with Google ID token', cause)
                onErrorRef.current(userFacingError(cause, 'Chưa thể đăng nhập bằng Google. Vui lòng thử lại.'))
              })
              .finally(() => {
                if (!cancelled) {
                  setGoogleLoading(false)
                  onBusyChangeRef.current?.(false)
                }
              })
          },
        })

        const container = gisContainerRef.current
        container.innerHTML = ''
        const isDark = document.documentElement.dataset.theme !== 'light'
        gis.renderButton(container, {
          type: 'standard',
          theme: isDark ? 'filled_black' : 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'pill',
          logo_alignment: 'left',
          width: Math.min(360, Math.max(240, container.clientWidth || 320)),
          locale: 'vi',
        })
        setGisReady(true)
      } catch (cause) {
        if (!cancelled) {
          console.warn('Google Identity Services unavailable, falling back to OAuth redirect', cause)
          setGisUnavailable(true)
          setGisReady(false)
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [disabled, useGisFlow])

  const handleOAuth = async () => {
    setGoogleLoading(true)
    onBusyChange?.(true)
    try {
      const { error } = await signInWithOAuthProvider('google', redirectTo)
      if (error) throw error
    } catch (e) {
      console.error('Unable to start Google OAuth', e)
      onError(userFacingError(e, 'Chưa thể kết nối Google. Vui lòng thử lại.'))
      setGoogleLoading(false)
      onBusyChange?.(false)
    }
  }

  return (
    <div className="space-y-3">
      {useGisFlow && (
        <div
          ref={gisContainerRef}
          className={
            disabled || googleLoading
              ? 'pointer-events-none flex min-h-[44px] justify-center opacity-50'
              : 'flex min-h-[44px] justify-center'
          }
          aria-busy={googleLoading}
        />
      )}
      {(!useGisFlow || !gisReady) && (
        <button
          type="button"
          onClick={() => void handleOAuth()}
          disabled={disabled || googleLoading}
          className="inline-flex w-full items-center justify-center gap-3 rounded-xl border border-glass/10 bg-[rgb(var(--color-interactive-surface)/.82)] px-5 py-3 text-sm font-semibold text-text-primary transition-[background-color,border-color,transform] duration-200 hover:-translate-y-px hover:border-glass/20 hover:bg-[rgb(var(--color-interactive-hover)/.9)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-yellow disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span aria-hidden="true" className="flex size-6 items-center justify-center rounded-full bg-white text-base font-bold text-[#4285F4]">
            G
          </span>
          {googleLoading ? googleBusyLabel : googleLabel}
        </button>
      )}
    </div>
  )
}
