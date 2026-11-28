import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { getAdapter } from '../lib/dataAdapter'
import { getSupabaseClient } from '../lib/supabase'
import { isLocalPreviewMode, LOCAL_PREVIEW_USER } from '../lib/localPreview'
import { userFacingError } from '../lib/userFacingError'
import { AuthContext } from './authContext'
import type { AuthContextValue } from '../types/auth'
import type { UserProfile } from '../types/user'

export function AuthProvider({ children }: { children: ReactNode }) {
  const isLocalPreview = isLocalPreviewMode()
  const [previewExited, setPreviewExited] = useState(false)
  const [user, setUser] = useState<UserProfile | null>(() => isLocalPreview ? LOCAL_PREVIEW_USER : null)
  const [loading, setLoading] = useState(!isLocalPreview)
  const [error, setError] = useState<string | null>(null)
  const [passwordRecovery, setPasswordRecovery] = useState(false)

  const refreshUser = useCallback(async () => {
    if (isLocalPreview) {
      setUser(previewExited ? null : LOCAL_PREVIEW_USER)
      setError(null)
      return
    }
    try {
      const current = await getAdapter().getCurrentUser()
      setUser(current)
      setError(null)
    } catch (e) {
      setUser(null)
      console.error('Unable to load the signed-in user profile', e)
      setError(userFacingError(e, 'Chưa thể tải hồ sơ. Vui lòng tải lại trang nha.'))
    }
  }, [isLocalPreview, previewExited])

  useEffect(() => {
    let cancelled = false
    let refreshTimer: number | undefined
    const supabase = isLocalPreview ? null : getSupabaseClient()

    void (async () => {
      setLoading(true)
      await refreshUser()
      if (!cancelled) setLoading(false)
    })()

    if (!supabase) return () => { cancelled = true }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'INITIAL_SESSION') return
      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecovery(true)
        return
      }
      if (event === 'SIGNED_OUT') {
        setUser(null)
        setError(null)
        setPasswordRecovery(false)
        return
      }
      if (event === 'SIGNED_IN' || event === 'USER_UPDATED') {
        if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
        refreshTimer = window.setTimeout(() => {
          if (!cancelled) void refreshUser()
        }, 0)
      }
    })

    return () => {
      cancelled = true
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
      subscription.unsubscribe()
    }
  }, [isLocalPreview, refreshUser])

  const sendEmailOtp = useCallback(async (email: string) => {
    if (isLocalPreview) throw new Error('Email OTP không khả dụng trong chế độ xem trước cục bộ.')
    setError(null)
    await getAdapter().sendEmailOtp(email)
  }, [isLocalPreview])

  const resendEmailOtp = useCallback(async (email: string) => {
    if (isLocalPreview) throw new Error('Email OTP không khả dụng trong chế độ xem trước cục bộ.')
    setError(null)
    await getAdapter().resendEmailOtp(email)
  }, [isLocalPreview])

  const verifyEmailOtp = useCallback(async (email: string, token: string) => {
    if (isLocalPreview) throw new Error('Xác thực tài khoản không khả dụng trong chế độ xem trước cục bộ.')
    setError(null)
    try {
      const profile = await getAdapter().verifyEmailOtp(email, token)
      if (profile) setUser(profile)
      return profile
    } catch (e) {
      console.error('Unable to verify the passwordless email OTP', e)
      setError(userFacingError(e, 'Mã OTP không chính xác hoặc đã hết hạn. Vui lòng thử lại.'))
      throw e
    }
  }, [isLocalPreview])

  const completeProfile = useCallback(async (fullName: string) => {
    if (isLocalPreview) throw new Error('Tạo hồ sơ thật không khả dụng trong chế độ xem trước cục bộ.')
    setError(null)
    try {
      const profile = await getAdapter().completeProfile(fullName)
      setUser(profile)
      return profile
    } catch (e) {
      console.error('Unable to complete the authenticated profile', e)
      setError(userFacingError(e, 'Chưa thể lưu tên hiển thị. Hãy thử lại nha.'))
      throw e
    }
  }, [isLocalPreview])

  const sendPasswordReset = useCallback(async (email: string) => {
    if (isLocalPreview) throw new Error('Đặt lại mật khẩu không khả dụng trong chế độ xem trước cục bộ.')
    await getAdapter().sendPasswordReset(email)
  }, [isLocalPreview])

  const completePasswordReset = useCallback(async (newPassword: string) => {
    if (isLocalPreview) throw new Error('Đặt lại mật khẩu không khả dụng trong chế độ xem trước cục bộ.')
    if (!passwordRecovery) {
      throw new Error('Phiên khôi phục mật khẩu chưa được xác thực.')
    }
    await getAdapter().completePasswordReset(newPassword)
    setPasswordRecovery(false)
    await refreshUser()
  }, [isLocalPreview, passwordRecovery, refreshUser])

  const login = useCallback(async (email: string, password: string) => {
    if (isLocalPreview) throw new Error('Đăng nhập thật đã được tắt trong chế độ xem trước cục bộ.')
    setError(null)
    try {
      const profile = await getAdapter().login({ email, password })
      if (profile) setUser(profile)
      return profile
    } catch (e) {
      console.error('Unable to sign in the account', e)
      const msg = userFacingError(e, 'Chưa thể đăng nhập. Hãy thử lại nha.')
      setError(msg)
      throw e
    }
  }, [isLocalPreview])

  const logout = useCallback(async () => {
    if (isLocalPreview) {
      setPreviewExited(true)
      setUser(null)
      setError(null)
      setPasswordRecovery(false)
      return
    }
    try {
      await getAdapter().logout()
      setUser(null)
      setError(null)
    } catch (e) {
      console.error('Unable to sign out the account', e)
      setError(userFacingError(e, 'Chưa thể đăng xuất. Hãy thử lại nha.'))
      throw e
    }
  }, [isLocalPreview])

  const deleteAccount = useCallback(async () => {
    if (isLocalPreview) throw new Error('Tài khoản xem trước không thể bị xóa.')
    if (!user) throw new Error('Chưa đăng nhập')
    await getAdapter().deleteAccount(user.id)
    setUser(null)
    setError(null)
  }, [isLocalPreview, user])

  const changePassword = useCallback(async (currentPassword: string, newPassword: string) => {
    if (isLocalPreview) throw new Error('Đổi mật khẩu không khả dụng trong chế độ xem trước cục bộ.')
    if (!user) throw new Error('Chưa đăng nhập')
    await getAdapter().changePassword(user.id, currentPassword, newPassword)
  }, [isLocalPreview, user])

  const updateProfile = useCallback(async (data: Partial<UserProfile>) => {
    if (isLocalPreview) throw new Error('Hồ sơ xem trước không thể cập nhật vào máy chủ.')
    if (!user) throw new Error('Chưa đăng nhập')
    const updated = await getAdapter().updateProfile(user.id, data)
    setUser(updated)
  }, [isLocalPreview, user])

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      error,
      isLocalPreview,
      passwordRecovery,
      sendEmailOtp,
      resendEmailOtp,
      verifyEmailOtp,
      completeProfile,
      sendPasswordReset,
      completePasswordReset,
      login,
      logout,
      deleteAccount,
      changePassword,
      updateProfile,
      refreshUser,
    }),
    [
      user,
      loading,
      error,
      isLocalPreview,
      passwordRecovery,
      sendEmailOtp,
      resendEmailOtp,
      verifyEmailOtp,
      completeProfile,
      sendPasswordReset,
      completePasswordReset,
      login,
      logout,
      deleteAccount,
      changePassword,
      updateProfile,
      refreshUser,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
