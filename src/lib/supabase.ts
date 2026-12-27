import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { buildAuthRedirectUrl, signInWithGoogleIdToken, startOAuthSignIn } from './authFlow'
import { isLocalPreviewMode } from './localPreview.ts'

function normalizeSupabaseUrl(raw: string | undefined): string | undefined {
  if (!raw?.trim()) return undefined
  try {
    const url = new URL(raw.trim())
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
    url.pathname = url.pathname
      .replace(/\/rest\/v1\/?$/i, '')
      .replace(/\/+$/, '')
    url.search = ''
    url.hash = ''
    return url.toString().replace(/\/+$/, '')
  } catch {
    return undefined
  }
}

const SUPABASE_URL = normalizeSupabaseUrl(import.meta.env.VITE_SUPABASE_URL as string | undefined)
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim()
const PUBLIC_APP_URL = ((import.meta.env.VITE_PUBLIC_APP_URL as string | undefined)?.trim() || 'https://booki-vn.vercel.app').replace(/\/+$/, '')
const DEFAULT_BOOKI_GOOGLE_CLIENT_ID = '917226218424-mpsrae1s3pe59llcb1icqosagg831hhp.apps.googleusercontent.com'
export const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || DEFAULT_BOOKI_GOOGLE_CLIENT_ID

export const isSupabaseConfigured = !isLocalPreviewMode() && Boolean(SUPABASE_URL && anonKey)

let client: SupabaseClient | null = null
let anonymousClient: SupabaseClient | null = null

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null
  if (!client) {
    client = createClient(SUPABASE_URL!, anonKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  }
  return client
}

export function getAnonymousSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null
  if (!anonymousClient) {
    anonymousClient = createClient(SUPABASE_URL!, anonKey!, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    })
  }
  return anonymousClient
}

export async function signInWithOAuthProvider(
  provider: 'google',
  redirectPath = '/app',
) {
  const supabase = getSupabaseClient()
  if (!supabase) {
    throw new Error('Tính năng đăng nhập hiện chưa sẵn sàng.')
  }
  return startOAuthSignIn(supabase.auth, provider, getAuthRedirectUrl(redirectPath))
}

export async function signInWithGoogleCredential(idToken: string, rawNonce: string) {
  const supabase = getSupabaseClient()
  if (!supabase) {
    throw new Error('Tính năng đăng nhập hiện chưa sẵn sàng.')
  }
  return signInWithGoogleIdToken(supabase.auth, idToken, rawNonce)
}

export function getAuthRedirectUrl(path = '/') {
  return buildAuthRedirectUrl(PUBLIC_APP_URL, path)
}
