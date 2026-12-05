import { supabase } from './supabase'

export async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message || 'Request failed')
  return data as T
}

export function getToken(): string | null {
  try {
    return localStorage.getItem('el-elyon-session-token')
  } catch {
    return null
  }
}

export function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem('el-elyon-session-token', token)
    else localStorage.removeItem('el-elyon-session-token')
  } catch {
    /* ignore */
  }
}

export function requireToken(): string {
  const t = getToken()
  if (!t) throw new Error('Your session has expired. Please sign in again.')
  return t
}

export function extractStoragePath(publicUrl: string | null | undefined, bucket: string): string | null {
  if (!publicUrl) return null
  const marker = `/storage/v1/object/public/${bucket}/`
  const idx = publicUrl.indexOf(marker)
  if (idx === -1) return null
  const path = publicUrl.slice(idx + marker.length)
  return path ? decodeURIComponent(path) : null
}
