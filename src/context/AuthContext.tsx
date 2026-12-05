import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { isSupabaseConfigured } from '../lib/supabase'
import { getToken, rpc, setToken } from '../lib/api'
import type { ParentSession, ParentWard, Role, StaffSession } from '../lib/types'

interface AuthContextValue {
  loading: boolean
  staff: StaffSession | null
  parentSession: ParentSession | null
  signInStaff: (username: string, password: string) => Promise<{ error?: string }>
  setupAdmin: (fullName: string, username: string, password: string) => Promise<{ error?: string }>
  signInParent: (wardName: string, contact: string) => Promise<{ error?: string; wards?: ParentWard[] }>
  signOut: () => Promise<void>
  hasStaff: boolean | null
  refreshHasStaff: () => Promise<void>
  refreshStaff: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

function readParentSession(): ParentSession | null {
  try {
    const raw = localStorage.getItem('el-elyon-parent-session')
    return raw ? (JSON.parse(raw) as ParentSession) : null
  } catch {
    return null
  }
}

function writeParentSession(s: ParentSession | null) {
  try {
    if (s) localStorage.setItem('el-elyon-parent-session', JSON.stringify(s))
    else localStorage.removeItem('el-elyon-parent-session')
  } catch {
    /* ignore */
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [staff, setStaff] = useState<StaffSession | null>(null)
  const [parentSession, setParentSession] = useState<ParentSession | null>(readParentSession)
  const [hasStaff, setHasStaff] = useState<boolean | null>(null)

  const refreshHasStaff = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setHasStaff(true)
      return
    }
    try {
      const v = await rpc<boolean>('staff_exists')
      setHasStaff(Boolean(v))
    } catch {
      // If the migration hasn't been run yet, default to true so we don't block login.
      setHasStaff(true)
    }
  }, [])

  useEffect(() => {
    let active = true
    async function init() {
      if (!isSupabaseConfigured) {
        setLoading(false)
        setHasStaff(true)
        return
      }
      await refreshHasStaff()
      const token = getToken()
      const storedParent = readParentSession()
      if (storedParent?.token) {
        try {
          const v = await rpc<{ role?: string } | null>('verify_session', { p_token: storedParent.token })
          if (active && v && v.role === 'parent') {
            // refresh wards
            try {
              const res = await rpc<{ wards: ParentWard[] }>('get_my_wards', { p_token: storedParent.token })
              const next = { ...storedParent, wards: res.wards ?? storedParent.wards }
              writeParentSession(next)
              if (active) setParentSession(next)
            } catch {
              if (active) setParentSession(storedParent)
            }
          } else if (active) {
            writeParentSession(null)
            setParentSession(null)
          }
        } catch {
          if (active) { writeParentSession(null); setParentSession(null) }
        }
      }

      if (token) {
        try {
          const v = await rpc<{ user_id: string; role: Role; full_name: string; photo_url?: string | null } | null>('verify_session', { p_token: token })
          if (active && v && (v.role === 'admin' || v.role === 'accountant' || v.role === 'hr')) {
            // We don't store username in verify_session; keep from prior staff state if any, else blank.
            const prev = (() => { try { return JSON.parse(localStorage.getItem('el-elyon-staff') || 'null') } catch { return null } })() as StaffSession | null
            const session: StaffSession = {
              token,
              user_id: v.user_id,
              username: prev?.username ?? '',
              full_name: v.full_name ?? '',
              role: v.role,
              photo_url: v.photo_url ?? null,
            }
            setStaff(session)
            localStorage.setItem('el-elyon-staff', JSON.stringify(session))
          } else if (active) {
            setToken(null)
            localStorage.removeItem('el-elyon-staff')
            setStaff(null)
          }
        } catch {
          if (active) { setToken(null); localStorage.removeItem('el-elyon-staff'); setStaff(null) }
        }
      }
      if (active) setLoading(false)
    }
    void init()
    return () => { active = false }
  }, [refreshHasStaff])

  const signInStaff = useCallback(async (username: string, password: string) => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured. Add your project URL and anon key to .env.local.' }
    }
    try {
      const res = await rpc<{ token: string; role: Role; full_name: string; user_id: string; username: string; photo_url?: string | null }>('login_staff', {
        p_username: username.trim(),
        p_password: password,
      })
      const session: StaffSession = {
        token: res.token,
        user_id: res.user_id,
        username: res.username,
        full_name: res.full_name,
        role: res.role,
        photo_url: res.photo_url ?? null,
      }
      setToken(res.token)
      localStorage.setItem('el-elyon-staff', JSON.stringify(session))
      setStaff(session)
      // clear any parent session
      writeParentSession(null)
      setParentSession(null)
      return {}
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Invalid username or password' }
    }
  }, [])

  const setupAdmin = useCallback(async (fullName: string, username: string, password: string) => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured. Add your project URL and anon key to .env.local.' }
    }
    try {
      const res = await rpc<{ token: string; role: Role; full_name: string; user_id: string; username: string; photo_url?: string | null }>('setup_admin', {
        p_username: username.trim(),
        p_password: password,
        p_full_name: fullName.trim(),
      })
      const session: StaffSession = {
        token: res.token,
        user_id: res.user_id,
        username: res.username,
        full_name: res.full_name,
        role: res.role,
        photo_url: res.photo_url ?? null,
      }
      setToken(res.token)
      localStorage.setItem('el-elyon-staff', JSON.stringify(session))
      setStaff(session)
      setHasStaff(true)
      return {}
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Could not complete setup.' }
    }
  }, [])

  const signInParent = useCallback(async (wardName: string, contact: string) => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured. Add your project URL and anon key to .env.local.' }
    }
    try {
      const res = await rpc<{ token: string; wards: ParentWard[] }>('login_parent', {
        p_ward_name: wardName.trim(),
        p_contact: contact.trim(),
      })
      const session: ParentSession = {
        token: res.token,
        contact: contact.trim(),
        wardName: wardName.trim(),
        wards: res.wards ?? [],
        signedInAt: new Date().toISOString(),
      }
      writeParentSession(session)
      setParentSession(session)
      // clear staff session
      setToken(null)
      localStorage.removeItem('el-elyon-staff')
      setStaff(null)
      return { wards: session.wards }
    } catch {
      return { error: 'Name or contact number not found' }
    }
  }, [])

  const signOut = useCallback(async () => {
    const token = getToken()
    const p = readParentSession()
    try {
      if (token) await rpc('logout', { p_token: token })
      if (p?.token) await rpc('logout', { p_token: p.token })
    } catch {
      /* ignore network errors on logout */
    }
    setToken(null)
    localStorage.removeItem('el-elyon-staff')
    writeParentSession(null)
    setStaff(null)
    setParentSession(null)
  }, [])

  const refreshStaff = useCallback(async () => {
    const token = getToken()
    if (!token) return
    try {
      const v = await rpc<{ user_id: string; role: Role; full_name: string; photo_url?: string | null } | null>('verify_session', { p_token: token })
      if (v && (v.role === 'admin' || v.role === 'accountant' || v.role === 'hr')) {
        const prev = (() => { try { return JSON.parse(localStorage.getItem('el-elyon-staff') || 'null') } catch { return null } })() as StaffSession | null
        const session: StaffSession = { token, user_id: v.user_id, username: prev?.username ?? '', full_name: v.full_name ?? '', role: v.role, photo_url: v.photo_url ?? null }
        setStaff(session)
        localStorage.setItem('el-elyon-staff', JSON.stringify(session))
      }
    } catch { /* ignore */ }
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({ loading, staff, parentSession, signInStaff, setupAdmin, signInParent, signOut, hasStaff, refreshHasStaff, refreshStaff }),
    [loading, staff, parentSession, signInStaff, setupAdmin, signInParent, signOut, hasStaff, refreshHasStaff, refreshStaff]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}
