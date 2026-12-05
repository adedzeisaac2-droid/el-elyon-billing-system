import type { ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

interface StatCardProps {
  label: string
  value: ReactNode
  hint?: string
  icon: IconName
  tone?: 'blue' | 'orange' | 'green' | 'purple' | 'red'
}

export function StatCard({ label, value, hint, icon, tone = 'purple' }: StatCardProps) {
  return (
    <article className={`stat-card ${tone}`}>
      <div className="stat-icon">
        <Icon name={icon} />
      </div>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </article>
  )
}

