import { useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Icon, type IconName } from './Icon'
import { useAuth } from '../../context/AuthContext'
import { useSettings } from '../../context/SettingsContext'
import { ROLE_LABELS, type Role } from '../../lib/types'
import { AppFooter } from './AppFooter'
import { ThemeToggle } from './ThemeToggle'

interface NavItem {
  to: string
  label: string
  icon: IconName
  roles: Role[]
}

interface NavSection {
  title: string
  items: NavItem[]
}

const STAFF_ROLES: Role[] = ['admin', 'accountant', 'hr']

const NAV: NavSection[] = [
  { title: 'MAIN', items: [{ to: '/dashboard', label: 'Dashboard', icon: 'dashboard', roles: STAFF_ROLES }] },
  { title: 'STUDENTS', items: [{ to: '/students', label: 'Students', icon: 'students', roles: STAFF_ROLES }] },
  {
    title: 'FEES',
    items: [
      { to: '/fees', label: 'Fee Setup', icon: 'fee', roles: ['admin'] },
      { to: '/bills', label: 'Bills', icon: 'bill', roles: ['admin', 'accountant'] },
      { to: '/record-payment', label: 'Record Payment', icon: 'money', roles: ['admin', 'accountant'] },
      { to: '/payments', label: 'Payments', icon: 'receipt', roles: ['admin', 'accountant'] },
    ],
  },
  {
    title: 'REPORTS',
    items: [
      { to: '/statistics', label: 'Statistics', icon: 'chart', roles: ['admin'] },
      { to: '/debtors', label: 'Debtors List', icon: 'alert', roles: ['admin'] },
      { to: '/hr', label: 'HR / Transactions', icon: 'chart', roles: ['hr','accountant','admin'] },
    ],
  },
  {
    title: 'SETTINGS',
    items: [
      { to: '/classes', label: 'Classes', icon: 'settings', roles: ['admin'] },
      { to: '/users', label: 'User Accounts', icon: 'users', roles: ['admin'] },
      { to: '/settings', label: 'School Settings', icon: 'settings', roles: ['admin'] },
    ],
  },
  { title: 'ACCOUNT', items: [{ to: '/account', label: 'My Account', icon: 'user', roles: STAFF_ROLES }] },
]

const PAGE_META: Record<string, { title: string; subtitle: string }> = {
  '/dashboard': { title: 'Dashboard', subtitle: 'School fees at a glance' },
  '/students': { title: 'Students', subtitle: 'Enrolment, records and balances' },
  '/fees': { title: 'Fee Setup', subtitle: 'Fee items and class pricing' },
  '/bills': { title: 'Bills', subtitle: 'Generate and print termly bills' },
  '/record-payment': { title: 'Record Payment', subtitle: 'Capture a payment and issue a receipt' },
  '/payments': { title: 'Payments', subtitle: 'Payment history and receipts' },
  '/statistics': { title: 'Statistics', subtitle: 'Collections analysis and exports' },
  '/debtors': { title: 'Debtors List', subtitle: 'Whole-school balances owed, ready to print' },
  '/hr': { title: 'HR / Transactions', subtitle: 'Monitoring of collections and transactions' },
  '/classes': { title: 'Classes', subtitle: 'Create and manage classes' },
  '/users': { title: 'User Accounts', subtitle: 'Manage staff access' },
  '/settings': { title: 'School Settings', subtitle: 'Branding, term and receipt preferences' },
  '/account': { title: 'My Account', subtitle: 'Your profile and session' },
}

export function AppLayout() {
  const [drawerOpen, setDrawerOpen] = useState(false)
  const { staff, signOut } = useAuth()
  const { settings } = useSettings()
  const location = useLocation()
  const navigate = useNavigate()

  const role = staff?.role ?? 'admin'
  const meta = PAGE_META[location.pathname] ?? { title: 'El-Elyon', subtitle: '' }
  const initials = (staff?.full_name || 'Staff').split(' ').map((p) => p.charAt(0)).slice(0, 2).join('').toUpperCase()

  const handleLogout = async () => {
    await signOut()
    navigate('/', { replace: true })
  }

  return (
    <div className="app-shell">
      <div className={`sidebar-overlay no-print ${drawerOpen ? 'show' : ''}`} onClick={() => setDrawerOpen(false)} />
      <aside className={`sidebar no-print ${drawerOpen ? 'open' : ''}`}>
        <div className="sidebar-inner">
          <div className="sidebar-brand">
            {settings.logo_url ? (
              <img className="mark" src={settings.logo_url} alt="logo" />
            ) : (
              <span className="mark">{settings.school_name.charAt(0) || 'E'}</span>
            )}
            <div>
              <strong>{settings.school_name}</strong>
              <small>FEES PORTAL</small>
            </div>
          </div>

          <div className="sidebar-user">
            {staff?.photo_url ? <img className="avatar" src={staff.photo_url} alt={staff.full_name} style={{ objectFit: 'cover' }} /> : <div className="avatar">{initials}</div>}
            <div style={{ minWidth: 0 }}>
              <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {staff?.full_name || 'Staff'}
              </strong>
              <small>{ROLE_LABELS[role]}</small>
            </div>
          </div>

          {NAV.map((section) => {
            const items = section.items.filter((i) => i.roles.includes(role))
            if (items.length === 0) return null
            return (
              <div className="nav-section" key={section.title}>
                <div className="nav-section-title">{section.title}</div>
                {items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
                    onClick={() => setDrawerOpen(false)}
                  >
                    <span className="nav-icon"><Icon name={item.icon} size={18} /></span>
                    {item.label}
                  </NavLink>
                ))}
              </div>
            )
          })}
        </div>
        <div className="sidebar-footer">{settings.phone ? `Tel: ${settings.phone}` : 'El-Elyon Learning Centre'}</div>
      </aside>

      <div className="app-main">
        <header className="topbar no-print">
          <button className="hamburger" aria-label="Open menu" onClick={() => setDrawerOpen(true)}>
            <Icon name="menu" />
          </button>
          <div>
            <h1>{meta.title}</h1>
            {meta.subtitle && <div className="page-sub">{meta.subtitle}</div>}
          </div>
          <div className="topbar-right">
            <ThemeToggle compact />
            <span className="year-pill">{settings.current_academic_year} · {settings.current_term}</span>
            {staff?.photo_url ? <img className="topbar-avatar" src={staff.photo_url} alt={staff.full_name} title={staff.full_name} style={{ objectFit: 'cover' }} /> : <div className="topbar-avatar" title={staff?.full_name}>{initials}</div>}
            <button className="btn btn-light btn-icon" title="Log out" onClick={handleLogout}>
              <Icon name="logout" size={18} />
            </button>
          </div>
        </header>

        <main className="content-body"><Outlet /></main>

        <AppFooter />
      </div>
    </div>
  )
}
