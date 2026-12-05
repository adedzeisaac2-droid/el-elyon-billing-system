import { useEffect, useState } from 'react'
import { Icon } from './Icon'
import { applyTheme, getStoredTheme, setThemePreference, type ThemePreference } from '../../lib/theme'

const OPTIONS: Array<{ value: ThemePreference; label: string; icon: 'sun' | 'moon' | 'monitor' }> = [
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
  { value: 'system', label: 'System', icon: 'monitor' },
]

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const [pref, setPref] = useState<ThemePreference>(() => getStoredTheme())

  useEffect(() => {
    applyTheme(pref)
  }, [pref])

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const handler = () => { if (getStoredTheme() === 'system') applyTheme('system') }
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', handler)
    else (mq as any).addListener(handler)
    return () => {
      if (typeof mq.removeEventListener === 'function') mq.removeEventListener('change', handler)
      else (mq as any).removeListener(handler)
    }
  }, [])

  const choose = (next: ThemePreference) => {
    setPref(next)
    setThemePreference(next)
  }

  return (
    <div className={`theme-toggle ${compact ? 'compact' : ''}`} role="group" aria-label="Color theme">
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          className={`theme-toggle-btn ${pref === o.value ? 'active' : ''}`}
          onClick={() => choose(o.value)}
          aria-pressed={pref === o.value}
          title={`${o.label} theme`}
        >
          <Icon name={o.icon} size={16} />
          {!compact && <span>{o.label}</span>}
        </button>
      ))}
    </div>
  )
}
