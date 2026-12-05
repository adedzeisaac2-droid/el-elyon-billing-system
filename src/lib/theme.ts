export type ThemePreference = 'system' | 'light' | 'dark'

const STORAGE_KEY = 'elyon-theme'

export function getStoredTheme(): ThemePreference {
  if (typeof window === 'undefined') return 'system'
  const v = window.localStorage.getItem(STORAGE_KEY)
  if (v === 'light' || v === 'dark' || v === 'system') return v
  return 'system'
}

export function resolveTheme(pref: ThemePreference): 'light' | 'dark' {
  if (pref === 'light' || pref === 'dark') return pref
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'dark'
  return 'light'
}

export function applyTheme(pref: ThemePreference) {
  if (typeof document === 'undefined') return
  const resolved = resolveTheme(pref)
  document.documentElement.setAttribute('data-theme', resolved)
  document.documentElement.setAttribute('data-theme-preference', pref)
  document.documentElement.style.colorScheme = resolved
}

export function setThemePreference(pref: ThemePreference) {
  if (typeof window !== 'undefined') window.localStorage.setItem(STORAGE_KEY, pref)
  applyTheme(pref)
}

export function initTheme() {
  applyTheme(getStoredTheme())
  if (typeof window === 'undefined' || !window.matchMedia) return
  const mq = window.matchMedia('(prefers-color-scheme: dark)')
  const handler = () => {
    if (getStoredTheme() === 'system') applyTheme('system')
  }
  if (typeof mq.addEventListener === 'function') mq.addEventListener('change', handler)
  else (mq as any).addListener(handler)
}
