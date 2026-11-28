import type { UserProfile } from '../types/user'

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1'])

export interface LocalPreviewConfig {
  development: boolean
  enabled: string | undefined
  hostname: string
}

export function isLocalPreviewAllowed(config: LocalPreviewConfig): boolean {
  const hostname = config.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return config.development
    && config.enabled === 'true'
    && LOOPBACK_HOSTNAMES.has(hostname)
}

export function isLocalPreviewMode(): boolean {
  return isLocalPreviewAllowed({
    development: import.meta.env.DEV,
    enabled: import.meta.env.VITE_BOOKI_LOCAL_PREVIEW,
    hostname: typeof window === 'undefined' ? '' : window.location.hostname,
  })
}

export const LOCAL_PREVIEW_USER: UserProfile = {
  id: 'booki-local-preview-member',
  fullName: 'BOOKI Local Preview',
  email: 'preview@example.test',
  showContactPhone: false,
  showContactEmail: false,
  showArea: false,
  locationEnabled: false,
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
}
