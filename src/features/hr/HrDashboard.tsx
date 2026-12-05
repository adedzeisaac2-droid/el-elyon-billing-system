import { useMemo, useState } from 'react'
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, LineChart, Line, PieChart, Pie, Cell, Legend } from 'recharts'
import { useAuth } from '../../context/AuthContext'
import { useSettings } from '../../context/SettingsContext'
import { getHrDashboardTotals, getHrTransactions, type HrTotals, type HrTransactionsResult } from '../../lib/data'
import { csvFilename, downloadCsv } from '../../lib/csv'
import { endOfMonthISO, formatDate, formatMethod, formatMoney, startOfMonthISO, todayISO } from '../../lib/format'
import { useAsync } from '../../shared/hooks/useAsync'
import { PeriodFilter, type Period } from '../../shared/components/PeriodFilter'
import { StatCard } from '../../shared/components/StatCard'
import { EmptyState, ErrorBlock, LoadingBlock, PageHeader } from '../../shared/components/ui'
import { Icon } from '../../shared/components/Icon'
import { AdminDashboard } from '../dashboard/DashboardHome'

const PIE_COLORS = ['#2f7ea6', '#2e9b5f', '#d9822b', '#8b5cf6', '#c75c5c']

function formatMethodLabel(method: string) {
  return formatMethod(method as any) || method
}

export function HrDashboard() {
  const { staff } = useAuth()
  const { settings } = useSettings()
  const isHr = staff?.role === 'hr'
  const isAccountant = staff?.role === 'accountant'
  const symbol = settings.currency_symbol

  const [period, setPeriod] = useState<Period>({
    academicYear: settings.current_academic_year,
    term: settings.current_term,
  })
  const [from, setFrom] = useState(startOfMonthISO())
  const [to, setTo] = useState(todayISO())

  const totalsState = useAsync<HrTotals>(
    () => getHrDashboardTotals(period.academicYear, period.term),
    [period.academicYear, period.term]
  )
  const txState = useAsync<HrTransactionsResult>(
    () => getHrTransactions({ academicYear: period.academicYear, term: period.term, from, to }),
    [period.academicYear, period.term, from, to]
  )

  const totals = totalsState.data
  const tx = txState.data
  const rows = tx?.rows ?? []
  const byClass = totals?.by_class ?? []
  const methodData = (totals?.by_method ?? []).map((m) => ({ name: formatMethodLabel(m.method), value: Number(m.total || 0), count: m.count }))
  const daily = (totals?.daily_series ?? []).map((d) => ({ ...d, day: (d.date || '').slice(8, 10) }))
  const byAccountant = totals?.by_accountant ?? []

  const monthLabel = useMemo(() => {
    if (!totals?.month_start) return 'This month'
    const d = new Date(totals.month_start + 'T00:00:00')
    return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  }, [totals?.month_start])

  const exportTransactions = () => {
    downloadCsv(csvFilename('hr-transactions'), ['Date', 'Receipt No', 'Student', 'Admission No', 'Class', 'Term', 'Year', 'Amount', 'Method', 'Reference', 'Recorded By'], rows.map((r) => [
      formatDate(r.payment_date), r.receipt_number ?? '', r.student_name, r.admission_number, r.class_name ?? '', r.term, r.academic_year, Number(r.amount || 0), formatMethodLabel(r.payment_method), r.reference ?? '', r.recorded_by ?? ''
    ]))
  }

  const selectedDayTotal = useMemo(() => {
    // if filter range is a single day, show that day's total; else show today's total from API
    if (from && to && from === to) return rows.reduce((s, r) => s + Number(r.amount || 0), 0)
    return Number(tx?.day_total || 0)
  }, [from, to, rows, tx?.day_total])
  const selectedDayLabel = from && to && from === to ? formatDate(from) : `Today (${formatDate(tx?.day ?? todayISO())})`

  return (
    <div className="stack">
      <PageHeader
        title={isAccountant ? 'Transactions' : 'HR Dashboard'}
        subtitle={isAccountant ? 'Payment transactions (read-only).' : 'Same school overview as admin, in read-only mode.'}
      />

      {!isAccountant && (
        <>
          <AdminDashboard />

          <div className="panel">
            <div className="panel-heading">
              <div>
                <h3>HR totals (selected term)</h3>
                <p className="muted">Billed, collected, due, by class and by accountant (read-only).</p>
              </div>
            </div>
            <PeriodFilter value={period} onChange={setPeriod} idPrefix="hr" />
          </div>

          {totalsState.loading ? <LoadingBlock label="Loading totals..." /> : totalsState.error ? <ErrorBlock message={totalsState.error} /> : totals && (
            <>
              <div className="stats-grid">
                <StatCard label="Billed (term)" value={formatMoney(totals.expected, symbol)} icon="bill" tone="blue" />
                <StatCard label="Collected (term)" value={formatMoney(totals.collected, symbol)} icon="money" tone="green" />
                <StatCard label="Due / Outstanding" value={formatMoney(totals.outstanding, symbol)} icon="alert" tone={Number(totals.outstanding) > 0 ? 'red' : 'green'} />
                <StatCard label="Collection rate" value={`${Number(totals.collection_rate || 0).toFixed(1)}%`} icon="chart" tone="purple" />
                <StatCard label="Active students" value={totals.total_students} icon="students" tone="blue" />
                <StatCard label="Students owing" value={totals.students_owing} icon="alert" tone={Number(totals.students_owing) > 0 ? 'orange' : 'green'} />
              </div>

              <div className="panel">
                <div className="panel-heading">
                  <div>
                    <h3>Class totals</h3>
                    <p className="muted">Billed, collected and due for {period.academicYear} · {period.term}.</p>
                  </div>
                </div>
                {byClass.length === 0 ? <EmptyState message="No billed classes found for this period." /> : (
                  <div className="table-wrap">
                    <table className="data-table stack-mobile">
                      <thead><tr><th>Class</th><th className="text-right">Billed</th><th className="text-right">Collected</th><th className="text-right">Due</th><th className="text-right">Rate</th></tr></thead>
                      <tbody>
                        {byClass.map((c) => (
                          <tr key={c.class_name}>
                            <td className="cell-primary" data-label="Class">{c.class_name}</td>
                            <td className="text-right" data-label="Billed">{formatMoney(c.expected, symbol)}</td>
                            <td className="text-right" data-label="Collected">{formatMoney(c.collected, symbol)}</td>
                            <td className="text-right" data-label="Due" style={{ color: Number(c.due) > 0 ? 'var(--red)' : 'inherit', fontWeight: Number(c.due) > 0 ? 700 : 400 }}>{formatMoney(c.due, symbol)}</td>
                            <td className="text-right" data-label="Rate">{Number(c.rate || 0).toFixed(1)}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="panel">
                <div className="panel-heading">
                  <div>
                    <h3>Collections by accountant</h3>
                    <p className="muted">Who recorded payments in the selected term (read-only).</p>
                  </div>
                </div>
                {byAccountant.length === 0 ? <EmptyState message="No payments recorded for this period." /> : (
                  <div className="table-wrap">
                    <table className="data-table stack-mobile">
                      <thead><tr><th>Accountant</th><th className="text-right">Payments</th><th className="text-right">Total collected</th></tr></thead>
                      <tbody>
                        {byAccountant.map((a) => (
                          <tr key={a.name}>
                            <td className="cell-primary" data-label="Accountant">{a.name}</td>
                            <td className="text-right" data-label="Payments">{a.count}</td>
                            <td className="text-right" data-label="Total collected">{formatMoney(a.total, symbol)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="grid-2">
                <div className="panel">
                  <div className="panel-heading"><div><h3>Collections by class</h3><p className="muted">Selected term</p></div></div>
                  {byClass.length === 0 ? <EmptyState message="No class data." /> : (
                    <div style={{ width: '100%', height: 280 }}>
                      <ResponsiveContainer>
                        <BarChart data={byClass} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis dataKey="class_name" tick={{ fontSize: 12 }} interval={0} angle={-20} textAnchor="end" height={60} />
                          <YAxis tick={{ fontSize: 12 }} />
                          <Tooltip formatter={(v: number) => formatMoney(Number(v || 0), symbol)} />
                          <Bar dataKey="collected" name="Collected" fill="#2e9b5f" radius={[6,6,0,0]} />
                          <Bar dataKey="due" name="Due" fill="#d9822b" radius={[6,6,0,0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>

                <div className="panel">
                  <div className="panel-heading"><div><h3>Payment method mix</h3><p className="muted">Selected term</p></div></div>
                  {methodData.length === 0 ? <EmptyState message="No payments for this term." /> : (
                    <div style={{ width: '100%', height: 280 }}>
                      <ResponsiveContainer>
                        <PieChart>
                          <Pie data={methodData} dataKey="value" nameKey="name" outerRadius={95} label={(e) => e.name}>
                            {methodData.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                          </Pie>
                          <Tooltip formatter={(v: number) => formatMoney(Number(v || 0), symbol)} />
                          <Legend />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>
              </div>

              <div className="panel">
                <div className="panel-heading"><div><h3>Daily collections trend</h3><p className="muted">{monthLabel} (selected term payments)</p></div></div>
                <div style={{ width: '100%', height: 280 }}>
                  <ResponsiveContainer>
                    <LineChart data={daily} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 12 }} />
                      <Tooltip formatter={(v: number) => formatMoney(Number(v || 0), symbol)} labelFormatter={(l) => `Day ${l}`} />
                      <Line type="monotone" dataKey="total" name="Collected" stroke="#2f7ea6" strokeWidth={2} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </>
          )}
        </>
      )}

      <div className="panel">
        <div className="panel-heading">
          <div>
            <h3>Payment transactions</h3>
            <p className="muted">Read-only list. {selectedDayLabel} total: <strong style={{ color: 'var(--green)' }}>{formatMoney(selectedDayTotal, symbol)}</strong></p>
          </div>
          <button className="btn btn-light" onClick={exportTransactions} disabled={rows.length === 0}><Icon name="download" size={16} /> Export CSV</button>
        </div>

        <div className="table-filters">
          <div className="field" style={{ maxWidth: 190 }}><label htmlFor="hr-from">From</label><input id="hr-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div className="field" style={{ maxWidth: 190 }}><label htmlFor="hr-to">To</label><input id="hr-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <div className="field" style={{ minWidth: 220 }}>
            <label>Term filter</label>
            <div className="muted small" style={{ padding: '10px 0' }}>{period.academicYear} · {period.term}</div>
          </div>
        </div>

        {txState.loading ? <LoadingBlock label="Loading transactions..." /> : txState.error ? <ErrorBlock message={txState.error} /> : rows.length === 0 ? <EmptyState message="No transactions found for the selected filters." /> : (
          <div className="table-wrap">
            <table className="data-table stack-mobile">
              <thead><tr><th>Date</th><th>Receipt No</th><th>Student</th><th>Class</th><th className="text-right">Amount</th><th>Method</th><th>Reference</th><th>Recorded by</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td data-label="Date">{formatDate(r.payment_date)}</td>
                    <td data-label="Receipt No">{r.receipt_number || '—'}</td>
                    <td className="cell-primary" data-label="Student">{r.student_name}<div className="muted small">{r.admission_number}</div></td>
                    <td data-label="Class">{r.class_name || '—'}</td>
                    <td className="text-right" data-label="Amount" style={{ fontWeight: 700 }}>{formatMoney(r.amount, symbol)}</td>
                    <td data-label="Method">{formatMethodLabel(r.payment_method)}</td>
                    <td data-label="Reference">{r.reference || '—'}</td>
                    <td data-label="Recorded by">{r.recorded_by || '—'}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td className="bold" colSpan={4}>Total ({rows.length} transactions)</td>
                  <td className="text-right bold">{formatMoney(tx?.total ?? 0, symbol)}</td>
                  <td colSpan={3}></td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        {isHr && <p className="muted small" style={{ marginTop: 12 }}>HR access is read-only. No payment can be created, edited, deleted, or reprinted from this page.</p>}
      </div>
    </div>
  )
}
