import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { isSupabaseConfigured } from '../lib/supabase'
import { rpc } from '../lib/api'
import { DEFAULT_BILL_FOOTER_NOTE, type SchoolSettings, type Term } from '../lib/types'

const FALLBACK: SchoolSettings = {
  id: 1,
  school_name: 'El-Elyon Learning Centre',
  address: 'Hwidiem, Asante Akim North, Ghana',
  phone: '',
  email: '',
  motto: 'Knowledge, Discipline, Service',
  logo_url: null,
  hero_photo_url: null,
  current_academic_year: '2026/2027',
  current_term: 'Term 1',
  next_term_starts: null,
  bill_footer_note: DEFAULT_BILL_FOOTER_NOTE,
  receipt_footer_text: 'Thank you for your payment.',
  currency_symbol: 'GH₵',
  allow_overpayment: false,
  next_receipt_number: 1,
  created_at: new Date().toISOString(),
}

interface SettingsContextValue {
  settings: SchoolSettings
  loading: boolean
  refresh: () => Promise<void>
  save: (patch: Partial<SchoolSettings>) => Promise<void>
}

const SettingsContext = createContext<SettingsContextValue | null>(null)

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<SchoolSettings>(FALLBACK)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      if (!isSupabaseConfigured) { setSettings(FALLBACK); return }
      const data = await rpc<SchoolSettings | null>('get_public_settings')
      if (data) setSettings({ ...FALLBACK, ...(data as SchoolSettings) })
    } catch {
      // keep fallback
    } finally {
      setLoading(false)
    }
  }, [])

  const save = useCallback(async (patch: Partial<SchoolSettings>) => {
    const token = localStorage.getItem('el-elyon-session-token')
    if (!token) throw new Error('Your session has expired. Please sign in again.')
    const data = await rpc<SchoolSettings>('admin_save_settings', { p_token: token, p_patch: patch })
    if (data) setSettings({ ...FALLBACK, ...(data as SchoolSettings) })
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const value = useMemo(() => ({ settings, loading, refresh, save }), [settings, loading, refresh, save])
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
}

export function useSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext)
  if (!ctx) throw new Error('useSettings must be used inside <SettingsProvider>')
  return ctx
}

export const ACADEMIC_YEAR_OPTIONS = (): string[] => {
  const now = new Date().getFullYear()
  const list: string[] = []
  for (let y = now - 2; y <= now + 2; y++) list.push(`${y}/${y + 1}`)
  return list
}

export const TERM_OPTIONS: Term[] = ['Term 1', 'Term 2', 'Term 3']
