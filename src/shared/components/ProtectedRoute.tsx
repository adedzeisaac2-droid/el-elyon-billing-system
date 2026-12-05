import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import type { Role } from '../../lib/types'
import { LoadingBlock } from './ui'

function FullPageLoading() {
  return (
    <div className="loading-block" style={{ minHeight: '100vh' }}>
      <div className="spinner" />
      <span>Checking your session…</span>
    </div>
  )
}

export function StaffRoute({ children }: { children: ReactNode }) {
  const { loading, staff } = useAuth()
  if (loading) return <FullPageLoading />
  if (!staff) return <Navigate to="/" replace />
  return <>{children}</>
}

export function RoleRoute({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { staff } = useAuth()
  if (!staff) return <Navigate to="/" replace />
  if (!roles.includes(staff.role)) return <Navigate to="/dashboard" replace />
  return <>{children}</>
}

export function ParentRoute({ children }: { children: ReactNode }) {
  const { parentSession } = useAuth()
  if (!parentSession) return <Navigate to="/" replace />
  return <>{children}</>
}
