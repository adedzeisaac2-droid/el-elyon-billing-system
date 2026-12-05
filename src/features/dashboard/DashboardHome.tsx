import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts'
import { useAuth } from '../../context/AuthContext'
import { useSettings } from '../../context/SettingsContext'
import {
  getBalances,
  getPayments,
  getPeriodSummary,
  type PeriodSummary,
} from '../../lib/data'
import type { Payment, StudentBalance } from '../../lib/types'
import {
  formatDate,
  formatMethod,
  formatMoney,
  endOfMonthISO,
  startOfMonthISO,
  startOfWeekISO,
  todayISO,
} from '../../lib/format'
import { PeriodFilter, type Period } from '../../shared/components/PeriodFilter'
import { StatCard } from '../../shared/components/StatCard'
import { EmptyState, ErrorBlock, LoadingBlock, PageHeader } from '../../shared/components/ui'

const PIE_COLORS = ['#6d28d9', '#2563eb', '#16a34a', '#ea580c', '#dc2626', '#0891b2']

function studentName(p: Payment): string {
  const s = p.students
  if (!s) return '—'
  return s.full_name || `${s.first_name} ${s.last_name}`.trim() || '—'
}

function sumAmount(rows: Payment[]): number {
  return rows.reduce((total, p) => total + Number(p.amount || 0), 0)
}

interface MethodTotal {
  method: string
  total: number
}

// ------------------------------------------------------------------ entry
export function DashboardHome() {
  const { staff } = useAuth()
  if (staff?.role === 'admin' || staff?.role === 'hr') return <AdminDashboard />
  return <AccountantDashboard />
}

// ------------------------------------------------------------- admin/hr view (read-only; same component/data)
export function AdminDashboard() {
  const { staff } = useAuth()
  const { settings } = useSettings()

  const [period, setPeriod] = useState<Period>({
    academicYear: settings.current_academic_year,
    term: settings.current_term,
  })
  const [summary, setSummary] = useState<PeriodSummary | null>(null)
  const [balances, setBalances] = useState<StudentBalance[]>([])
  const [monthPayments, setMonthPayments] = useState<Payment[]>([])
  const [allPayments, setAllPayments] = useState<Payment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [sum, bals, month, all] = await Promise.all([
        getPeriodSummary(period.academicYear, period.term),
        getBalances(),
        getPayments({ from: startOfMonthISO(), to: endOfMonthISO() }),
        getPayments({}),
      ])
      setSummary(sum)
      setBalances(bals)
      setMonthPayments(month)
      setAllPayments(all)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load dashboard data.')
    } finally {
      setLoading(false)
    }
  }, [period.academicYear, period.term])

  useEffect(() => {
    void load()
  }, [load])

  const symbol = settings.currency_symbol

  const outstanding = useMemo(
    () => balances.reduce((total, b) => (Number(b.balance || 0) > 0 ? total + Number(b.balance || 0) : total), 0),
    [balances]
  )

  const todayCollected = useMemo(() => {
    const today = todayISO()
    return sumAmount(allPayments.filter((p) => p.payment_date === today))
  }, [allPayments])

  const weekCollected = useMemo(() => {
    const start = startOfWeekISO()
    return sumAmount(allPayments.filter((p) => p.payment_date >= start))
  }, [allPayments])

  const dailySeries = useMemo(() => {
    const now = new Date()
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
    const series = Array.from({ length: daysInMonth }, (_, i) => ({ day: i + 1, amount: 0 }))
    for (const p of monthPayments) {
      const day = Number(p.payment_date.slice(8, 10))
      if (day >= 1 && day <= daysInMonth) series[day - 1].amount += Number(p.amount || 0)
    }
    return series
  }, [monthPayments])

  const classSeries = useMemo(
    () =>
      (summary?.perClass ?? []).map((c) => ({
        name: c.class_name,
        Collected: c.collected,
        Outstanding: c.due,
      })),
    [summary]
  )

  const methodSeries = useMemo(() => {
    const map = new Map<string, number>()
    for (const p of allPayments) {
      const key = p.payment_method
      map.set(key, (map.get(key) ?? 0) + Number(p.amount || 0))
    }
    return Array.from(map.entries()).map(([method, total]): MethodTotal => ({ method, total }))
  }, [allPayments])

  const perClass = summary?.perClass ?? []
  const totals = useMemo(() => {
    const expected = perClass.reduce((t, c) => t + c.expected, 0)
    const collected = perClass.reduce((t, c) => t + c.collected, 0)
    const due = perClass.reduce((t, c) => t + c.due, 0)
    return { expected, collected, due, rate: expected > 0 ? (collected / expected) * 100 : 0 }
  }, [perClass])

  return (
    <div className="stack">
      <PageHeader
        title={`Welcome back, ${staff?.full_name || 'there'}`}
        subtitle={`${settings.school_name} — fees overview`}
      />

      <div className="panel">
        <div className="panel-heading">
          <div>
            <h3>Reporting period</h3>
            <p className="muted">Choose the academic year and term to analyse.</p>
          </div>
          <span className="section-tag">
            {period.academicYear} · {period.term}
          </span>
        </div>
        <PeriodFilter value={period} onChange={setPeriod} idPrefix="admin-dash" />
      </div>

      {loading ? (
        <LoadingBlock label="Loading dashboard…" />
      ) : error ? (
        <ErrorBlock message={error} />
      ) : (
        <>
          <div className="stats-grid">
            <StatCard label="Total expected" value={formatMoney(summary?.expected ?? 0, symbol)} icon="bill" tone="blue" />
            <StatCard label="Total collected" value={formatMoney(summary?.collected ?? 0, symbol)} icon="money" tone="green" />
            <StatCard label="Total outstanding" value={formatMoney(outstanding, symbol)} icon="alert" tone="orange" hint="Across all terms" />
            <StatCard label="Students owing" value={summary?.studentsOwing ?? 0} icon="students" tone="purple" />
            <StatCard label="Collections today" value={formatMoney(todayCollected, symbol)} icon="calendar" tone="green" />
            <StatCard label="Collections this week" value={formatMoney(weekCollected, symbol)} icon="calendar" tone="blue" />
            <StatCard label="Collections this term" value={formatMoney(summary?.collected ?? 0, symbol)} icon="chart" tone="purple" />
          </div>

          <div className="dashboard-grid">
            <div className="chart-card">
              <h3>Collections per day</h3>
              <p className="muted">Payments received this month</p>
              <div style={{ width: '100%', height: 280 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={dailySeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="day" tick={{ fontSize: 12 }} />
                    <YAxis tick={{ fontSize: 12 }} tickFormatter={(v) => Number(v).toLocaleString()} />
                    <Tooltip formatter={(value) => formatMoney(Number(value), symbol)} />
                    <Line type="monotone" dataKey="amount" name="Collected" stroke="#6d28d9" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="chart-card">
              <h3>Collected vs outstanding</h3>
              <p className="muted">By class for the selected period</p>
              <div style={{ width: '100%', height: 280 }}>
                {classSeries.length === 0 ? (
                  <EmptyState message="No class data for this period." />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={classSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                      <YAxis tick={{ fontSize: 12 }} tickFormatter={(v) => Number(v).toLocaleString()} />
                      <Tooltip formatter={(value) => formatMoney(Number(value), symbol)} />
                      <Legend />
                      <Bar dataKey="Collected" fill="#16a34a" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="Outstanding" fill="#ea580c" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            <div className="chart-card">
              <h3>Payment methods</h3>
              <p className="muted">Breakdown of recorded payments</p>
              <div style={{ width: '100%', height: 280 }}>
                {methodSeries.length === 0 ? (
                  <EmptyState message="No payments recorded yet." />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={methodSeries} dataKey="total" nameKey="method" cx="50%" cy="50%" innerRadius={55} outerRadius={95}>
                        {methodSeries.map((entry, index) => (
                          <Cell key={entry.method} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(value) => formatMoney(Number(value), symbol)} />
                      <Legend formatter={(value) => formatMethod(String(value))} />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-heading">
              <div>
                <h3>Totals by class</h3>
                <p className="muted">Expected vs collected for {period.term}</p>
              </div>
              <span className="section-tag">{period.academicYear}</span>
            </div>
            {perClass.length === 0 ? (
              <EmptyState message="No classes found for this period." />
            ) : (
              <div className="table-wrap">
                <table className="data-table stack-mobile">
                  <thead>
                    <tr>
                      <th>Class</th>
                      <th className="text-right">Expected</th>
                      <th className="text-right">Collected</th>
                      <th className="text-right">Due</th>
                      <th className="text-right">Rate %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {perClass.map((c) => (
                      <tr key={c.class_name}>
                        <td className="cell-primary" data-label="Class">{c.class_name}</td>
                        <td className="text-right" data-label="Expected">{formatMoney(c.expected, symbol)}</td>
                        <td className="text-right" data-label="Collected">{formatMoney(c.collected, symbol)}</td>
                        <td className="text-right" data-label="Due">{formatMoney(c.due, symbol)}</td>
                        <td className="text-right" data-label="Rate %">{c.rate.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td className="bold" data-label="Class">School total</td>
                      <td className="text-right bold" data-label="Expected">{formatMoney(totals.expected, symbol)}</td>
                      <td className="text-right bold" data-label="Collected">{formatMoney(totals.collected, symbol)}</td>
                      <td className="text-right bold" data-label="Due">{formatMoney(totals.due, symbol)}</td>
                      <td className="text-right bold" data-label="Rate %">{totals.rate.toFixed(1)}%</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

// -------------------------------------------------------- accountant view
function AccountantDashboard() {
  const { staff } = useAuth()
  const { settings } = useSettings()

  const [summary, setSummary] = useState<PeriodSummary | null>(null)
  const [recent, setRecent] = useState<Payment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setError(null)
      try {
        const [sum, payments] = await Promise.all([
          getPeriodSummary(settings.current_academic_year, settings.current_term),
          getPayments({}),
        ])
        if (!active) return
        setSummary(sum)
        setRecent(payments.slice(0, 10))
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Could not load dashboard data.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [settings.current_academic_year, settings.current_term])

  const symbol = settings.currency_symbol

  return (
    <div className="stack">
      <PageHeader
        title={`Welcome back, ${staff?.full_name || 'there'}`}
        subtitle={`${settings.current_academic_year} · ${settings.current_term} fees snapshot`}
      />

      {loading ? (
        <LoadingBlock label="Loading dashboard…" />
      ) : error ? (
        <ErrorBlock message={error} />
      ) : (
        <>
          <div className="stats-grid">
            <StatCard label="Expected this term" value={formatMoney(summary?.expected ?? 0, symbol)} icon="bill" tone="blue" />
            <StatCard label="Collected this term" value={formatMoney(summary?.collected ?? 0, symbol)} icon="money" tone="green" />
            <StatCard label="Outstanding this term" value={formatMoney(summary?.due ?? 0, symbol)} icon="alert" tone="orange" />
            <StatCard label="Students owing" value={summary?.studentsOwing ?? 0} icon="students" tone="purple" />
          </div>

          <div className="panel">
            <div className="panel-heading">
              <div>
                <h3>Quick actions</h3>
                <p className="muted">Jump straight to the most common tasks.</p>
              </div>
            </div>
            <div className="row wrap" style={{ gap: 12 }}>
              <Link className="btn btn-primary" to="/record-payment">Record payment</Link>
              <Link className="btn btn-light" to="/students">Students</Link>
              <Link className="btn btn-light" to="/payments">Payments</Link>
            </div>
          </div>

          <div className="panel">
            <div className="panel-heading">
              <div>
                <h3>Recent payments</h3>
                <p className="muted">The last ten payments recorded.</p>
              </div>
            </div>
            {recent.length === 0 ? (
              <EmptyState message="No payments recorded yet." />
            ) : (
              <div className="table-wrap">
                <table className="data-table stack-mobile">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Receipt No</th>
                      <th>Student</th>
                      <th className="text-right">Amount</th>
                      <th>Method</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recent.map((p) => (
                      <tr key={p.id}>
                        <td data-label="Date">{formatDate(p.payment_date)}</td>
                        <td data-label="Receipt No">{p.receipts?.receipt_number ?? '—'}</td>
                        <td className="cell-primary" data-label="Student">{studentName(p)}</td>
                        <td className="text-right" data-label="Amount">{formatMoney(p.amount, symbol)}</td>
                        <td data-label="Method">{formatMethod(p.payment_method)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
