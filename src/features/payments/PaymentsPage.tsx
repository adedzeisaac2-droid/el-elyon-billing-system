import { useEffect, useMemo, useState } from 'react'
import { getBalances, getPayments } from '../../lib/data'
import { csvFilename, downloadCsv } from '../../lib/csv'
import { endOfMonthISO, formatDate, formatMethod, formatMoney, startOfMonthISO, startOfWeekISO, todayISO } from '../../lib/format'
import { PAYMENT_METHOD_LABELS, type Payment, type PaymentMethod, type StudentBalance } from '../../lib/types'
import { useSettings } from '../../context/SettingsContext'
import { useToast } from '../../context/ToastContext'
import { useAuth } from '../../context/AuthContext'
import { EmptyState, ErrorBlock, LoadingBlock, PageHeader } from '../../shared/components/ui'
import { StatCard } from '../../shared/components/StatCard'
import { ConfirmDialog } from '../../shared/components/ConfirmDialog'
import { Icon } from '../../shared/components/Icon'
import { printDocument, THERMAL_PAGE_CSS } from '../print/printEngine'
import { receiptHtml } from '../print/printers'
import { requireToken, rpc } from '../../lib/api'

const METHOD_OPTIONS: PaymentMethod[] = ['cash', 'bank', 'momo_manual', 'other']

function studentName(p: Payment): string {
  return p.students?.full_name || `${p.students?.first_name ?? ''} ${p.students?.last_name ?? ''}`.trim() || '—'
}

export function PaymentsPage() {
  const { settings } = useSettings()
  const toast = useToast()
  const { staff } = useAuth()
  const isAdmin = staff?.role === 'admin'

  const [from, setFrom] = useState(todayISO())
  const [to, setTo] = useState(todayISO())
  const [method, setMethod] = useState('')
  const [search, setSearch] = useState('')

  const [payments, setPayments] = useState<Payment[]>([])
  const [balances, setBalances] = useState<Map<number, StudentBalance>>(new Map())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Payment | null>(null)
  const [deleting, setDeleting] = useState(false)

  async function loadBalances() {
    try {
      const rows = await getBalances({})
      const map = new Map<number, StudentBalance>()
      for (const r of rows) map.set(r.student_id, r)
      setBalances(map)
    } catch { /* ignore */ }
  }

  async function loadPayments() {
    setLoading(true)
    setError(null)
    try {
      const rows = await getPayments({ from, to, method: method || undefined })
      setPayments(rows)
    } catch (err) {
      setError((err as Error).message || 'Could not load payments.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void loadBalances() }, [])
  useEffect(() => { void loadPayments() }, [from, to, method])

  const receiptMap = useMemo(() => {
    const map = new Map<number, string>()
    for (const p of payments) { if (p.receipts?.receipt_number) map.set(p.id, p.receipts.receipt_number) }
    return map
  }, [payments])

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (!term) return payments
    return payments.filter((p) => {
      const name = studentName(p).toLowerCase()
      const receiptNo = (receiptMap.get(p.id) ?? '').toLowerCase()
      return name.includes(term) || receiptNo.includes(term)
    })
  }, [payments, search, receiptMap])

  const today = todayISO()
  const totalCollected = filtered.reduce((sum, p) => sum + Number(p.amount || 0), 0)
  const todaysTotal = filtered.filter((p) => p.payment_date === today).reduce((sum, p) => sum + Number(p.amount || 0), 0)
  const studentsPaid = new Set(filtered.map((p) => p.student_id)).size

  function handleReprint(p: Payment) {
    const bal = balances.get(p.student_id)
    const html = receiptHtml({
      settings,
      receiptNumber: receiptMap.get(p.id) ?? '—',
      issuedAt: p.created_at,
      studentName: studentName(p),
      className: p.students?.classes?.name ?? 'Unassigned',
      admissionNumber: p.students?.admission_number ?? '—',
      amount: Number(p.amount),
      paymentMethod: p.payment_method,
      reference: p.reference,
      balanceRemaining: bal ? Number(bal.balance) : 0,
      cashierName: p.profiles?.full_name ?? '—',
      term: settings.current_term,
      academicYear: settings.current_academic_year,
    })
    printDocument(html, THERMAL_PAGE_CSS, 'Receipt')
  }

  async function handleDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      await rpc('delete_payment', { p_token: requireToken(), p_payment_id: deleteTarget.id })
      toast.success('Payment deleted.')
      setDeleteTarget(null)
      await loadPayments()
      await loadBalances()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete payment.')
    } finally {
      setDeleting(false)
    }
  }

  function handleExport() {
    const headers = ['Date', 'Receipt No', 'Student', 'Class', 'Amount', 'Method', 'Recorded By']
    const rows = filtered.map((p) => [
      formatDate(p.payment_date),
      receiptMap.get(p.id) ?? '',
      studentName(p),
      p.students?.classes?.name ?? '',
      Number(p.amount),
      formatMethod(p.payment_method),
      p.profiles?.full_name ?? '',
    ])
    downloadCsv(csvFilename('payments'), headers, rows)
  }

  return (
    <div className="stack">
      <PageHeader title="Payments" subtitle="Payment history and receipts" actions={<button type="button" className="btn btn-light" onClick={handleExport} disabled={filtered.length === 0}><Icon name="download" size={18} /> Export CSV</button>} />
      <div className="stats-grid">
        <StatCard label="Payments" value={filtered.length} tone="blue" icon="receipt" />
        <StatCard label="Total collected" value={formatMoney(totalCollected, settings.currency_symbol)} tone="green" icon="money" />
        <StatCard label="Today's total" value={formatMoney(todaysTotal, settings.currency_symbol)} tone="purple" icon="calendar" />
        <StatCard label="Students paid" value={studentsPaid} tone="orange" icon="users" />
      </div>
      <div className="panel">
        <div className="panel-heading"><div><h3>Payment history</h3><p className="muted">Filter by date range, method or search.</p></div></div>
        <div className="table-filters">
          <div className="field" style={{ minWidth: 150 }}><label htmlFor="pp-from">From</label><input id="pp-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div className="field" style={{ minWidth: 150 }}><label htmlFor="pp-to">To</label><input id="pp-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <div className="field" style={{ minWidth: 170 }}><label htmlFor="pp-method">Method</label><select id="pp-method" value={method} onChange={(e) => setMethod(e.target.value)}><option value="">All methods</option>{METHOD_OPTIONS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</option>)}</select></div>
          <div className="field" style={{ minWidth: 200, flex: 1 }}><label htmlFor="pp-search">Search</label><input id="pp-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Student name or receipt no." /></div>
        </div>
        <div className="row wrap" style={{ margin: '12px 0 14px' }}>
          <button type="button" className="btn btn-light" onClick={() => { setFrom(todayISO()); setTo(todayISO()) }}>Today</button>
          <button type="button" className="btn btn-light" onClick={() => { setFrom(startOfWeekISO()); setTo(todayISO()) }}>This week</button>
          <button type="button" className="btn btn-light" onClick={() => { setFrom(startOfMonthISO()); setTo(endOfMonthISO()) }}>This month</button>
        </div>
        {loading ? <LoadingBlock label="Loading payments..." /> : error ? <ErrorBlock message={error} /> : filtered.length === 0 ? <EmptyState message="No payments found for the selected filters." /> : (
          <div className="table-wrap"><table className="data-table stack-mobile"><thead><tr><th>Date</th><th>Receipt No</th><th>Student</th><th>Class</th><th className="text-right">Amount</th><th>Method</th><th>Recorded by</th><th className="text-right">Actions</th></tr></thead><tbody>
            {filtered.map((p) => (
              <tr key={p.id}>
                <td data-label="Date">{formatDate(p.payment_date)}</td>
                <td data-label="Receipt No">{receiptMap.get(p.id) ?? '—'}</td>
                <td data-label="Student" className="cell-primary">{studentName(p)}</td>
                <td data-label="Class">{p.students?.classes?.name ?? '—'}</td>
                <td data-label="Amount" className="text-right">{formatMoney(Number(p.amount), settings.currency_symbol)}</td>
                <td data-label="Method">{formatMethod(p.payment_method)}</td>
                <td data-label="Recorded by">{p.profiles?.full_name ?? '—'}</td>
                <td data-label="Actions"><div className="table-actions">
                  <button type="button" className="btn btn-light btn-icon" title="Reprint receipt" onClick={() => handleReprint(p)}><Icon name="print" size={16} /></button>
                  {isAdmin && <button type="button" className="btn btn-danger btn-icon" title="Delete payment" onClick={() => setDeleteTarget(p)}><Icon name="trash" size={16} /></button>}
                </div></td>
              </tr>
            ))}
          </tbody></table></div>
        )}
      </div>
      {deleteTarget && <ConfirmDialog title="Delete payment" message={<>Delete this payment of <strong>{formatMoney(Number(deleteTarget.amount), settings.currency_symbol)}</strong> for <strong>{studentName(deleteTarget)}</strong>? {receiptMap.get(deleteTarget.id) ? `Its receipt (${receiptMap.get(deleteTarget.id)}) will also be removed. ` : ''}This cannot be undone.</>} confirmLabel={deleting ? 'Deleting…' : 'Delete'} danger onConfirm={() => void handleDelete()} onCancel={() => setDeleteTarget(null)} />}
    </div>
  )
}
