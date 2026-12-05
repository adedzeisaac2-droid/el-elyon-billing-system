import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { useSettings } from '../../context/SettingsContext'
import { formatDate, formatMethod, formatMoney } from '../../lib/format'
import { EmptyState } from '../../shared/components/ui'
import { AppFooter } from '../../shared/components/AppFooter'
import { ThemeToggle } from '../../shared/components/ThemeToggle'

// Mobile-first parent portal: large, clear text showing each ward's balance
// and payment history. Read-only - payments are made at the accounts office.
export function ParentDashboard() {
  const { parentSession, signOut } = useAuth()
  const { settings } = useSettings()
  const navigate = useNavigate()

  const wards = parentSession?.wards ?? []

  const handleLogout = async () => {
    await signOut()
    navigate('/', { replace: true })
  }

  return (
    <div className="parent-shell">
      <header className="parent-header">
        <div className="row wrap" style={{ justifyContent: 'space-between' }}>
          <div>
            <h1>{settings.school_name}</h1>
            <p>Parent portal</p>
            <p className="small">
              {settings.address}
              {settings.phone ? ` · ${settings.phone}` : ''}
            </p>
          </div>
          <div className="row" style={{ gap: 10, alignItems: 'center' }}>
            <ThemeToggle compact />
            <button className="btn btn-light" onClick={handleLogout}>
              Logout
            </button>
          </div>
        </div>
      </header>

      <div className="parent-body">
        {wards.length === 0 ? (
          <EmptyState message="No wards are linked to this account." />
        ) : (
          wards.map((ward) => (
            <div className="ward-card" key={ward.id}>
              <div className="ward-head">
                {ward.photo_url ? (
                  <img className="thumb" src={ward.photo_url} alt={ward.full_name} />
                ) : (
                  <div className="thumb">{(ward.full_name || '?').charAt(0).toUpperCase()}</div>
                )}
                <div style={{ minWidth: 0 }}>
                  <div className="ward-name">{ward.full_name}</div>
                  <div className="muted small">
                    {ward.class_name ?? 'Unassigned'} · {ward.admission_number}
                  </div>
                  <span className={`badge ${ward.is_active ? 'badge-active' : 'badge-inactive'}`}>
                    {ward.is_active ? 'Active' : 'Inactive'}
                  </span>
                </div>
              </div>

              <div className="ward-metrics">
                <div>
                  <span>Balance</span>
                  <strong style={{ color: ward.balance > 0 ? 'var(--red)' : 'var(--green)' }}>
                    {formatMoney(ward.balance, settings.currency_symbol)}
                  </strong>
                </div>
                <div>
                  <span>Total billed</span>
                  <strong>{formatMoney(ward.total_billed, settings.currency_symbol)}</strong>
                </div>
                <div>
                  <span>Total paid</span>
                  <strong>{formatMoney(ward.total_paid, settings.currency_symbol)}</strong>
                </div>
              </div>

              <div className="ward-history">
                <h4>Payment history</h4>
                {ward.payments.length === 0 ? (
                  <p className="muted small">No payments recorded yet.</p>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table stack-mobile">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Receipt No</th>
                          <th className="text-right">Amount</th>
                          <th>Method</th>
                          <th>Term</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ward.payments.map((p, i) => (
                          <tr key={i}>
                            <td data-label="Date">{formatDate(p.payment_date)}</td>
                            <td data-label="Receipt No">{p.receipt_number ?? '—'}</td>
                            <td data-label="Amount" className="text-right">
                              {formatMoney(p.amount, settings.currency_symbol)}
                            </td>
                            <td data-label="Method">{formatMethod(p.payment_method)}</td>
                            <td data-label="Term">{p.term ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ))
        )}

        <div className="parent-note">To make a payment, please visit the school accounts office.</div>
      </div>
      <AppFooter />
    </div>
  )
}
