import type { ReactNode } from 'react'

export function LoadingBlock({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="loading-block">
      <div className="spinner" />
      <span>{label}</span>
    </div>
  )
}

export function EmptyState({ message }: { message: string }) {
  return <div className="empty-state">{message}</div>
}

export function ErrorBlock({ message }: { message: string }) {
  return (
    <div className="error-block" role="alert">
      {message}
    </div>
  )
}

export function NoticeBlock({ children }: { children: ReactNode }) {
  return <div className="notice-block">{children}</div>
}

export function SuccessBlock({ children }: { children: ReactNode }) {
  return <div className="success-block">{children}</div>
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string
  subtitle?: string
  actions?: ReactNode
}) {
  return (
    <div className="row wrap" style={{ marginBottom: 18, alignItems: 'flex-end' }}>
      <div>
        <h2 style={{ fontSize: '1.3rem' }}>{title}</h2>
        {subtitle && <p className="muted" style={{ fontSize: '0.88rem' }}>{subtitle}</p>}
      </div>
      {actions && <div className="row" style={{ marginLeft: 'auto' }}>{actions}</div>}
    </div>
  )
}
