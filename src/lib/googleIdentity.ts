export interface GoogleCredentialResponse {
  credential?: string
  select_by?: string
}

export interface GoogleAccountsId {
  initialize: (config: {
    client_id: string
    nonce?: string
    callback: (response: GoogleCredentialResponse) => void
    use_fedcm_for_prompt?: boolean
    context?: 'signin' | 'signup' | 'use'
  }) => void
  renderButton: (
    parent: HTMLElement,
    options: {
      type?: 'standard' | 'icon'
      theme?: 'outline' | 'filled_blue' | 'filled_black'
      size?: 'large' | 'medium' | 'small'
      text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin'
      shape?: 'rectangular' | 'pill' | 'circle' | 'square'
      logo_alignment?: 'left' | 'center'
      width?: number
      locale?: string
    },
  ) => void
  cancel?: () => void
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsId
      }
    }
  }
}

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client'
let gisLoadPromise: Promise<GoogleAccountsId> | null = null

export function loadGoogleIdentityServices(): Promise<GoogleAccountsId> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Identity Services chỉ khả dụng trên trình duyệt.'))
  }
  const existing = window.google?.accounts?.id
  if (existing) return Promise.resolve(existing)
  if (gisLoadPromise) return gisLoadPromise

  gisLoadPromise = new Promise<GoogleAccountsId>((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_URL}"]`)
    const finish = () => {
      const api = window.google?.accounts?.id
      if (api) {
        resolve(api)
      } else {
        gisLoadPromise = null
        reject(new Error('Không thể khởi tạo Google Identity Services.'))
      }
    }
    const fail = () => {
      gisLoadPromise = null
      reject(new Error('Không thể tải thư viện đăng nhập Google.'))
    }

    if (existingScript) {
      existingScript.addEventListener('load', finish, { once: true })
      existingScript.addEventListener('error', fail, { once: true })
      return
    }

    const script = document.createElement('script')
    script.src = GIS_SCRIPT_URL
    script.async = true
    script.defer = true
    script.onload = finish
    script.onerror = fail
    document.head.appendChild(script)
  })

  return gisLoadPromise
}
