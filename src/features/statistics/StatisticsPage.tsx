import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSettings } from '../../context/SettingsContext'
import { getPayments, getPeriodSummary, type PeriodSummary } from '../../lib/data'
import type { Payment } from '../../lib/types'
import { formatDate, formatMethod, formatMoney, startOfMonthISO, todayISO } from '../../lib/format'
import { csvFilename, downloadCsv } from '../../lib/csv'
import { PeriodFilter, type Period } from '../../shared/components/PeriodFilter'
import { StatCard } from '../../shared/components/StatCard'
import { Icon } from '../../shared/components/Icon'
import { EmptyState, ErrorBlock, LoadingBlock, PageHeader } from '../../shared/components/ui'

interface GroupRow {
  key: string
  count: number
  total: number
}

function studentName(p: Payment): string {
  const s = p.students
  if (!s) return '—'
  return s.full_name || `${s.first_name} ${s.last_name}`.trim() || '—'
}

function className(p: Payment): string {
  return p.students?.classes?.name ?? '—'
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function groupPayments(rows: Payment[], label: (p: Payment) => string): GroupRow[] {
  const map = new Map<string, GroupRow>()
  for (const p of rows) {
    const key = label(p)
    const existing = map.get(key) ?? { key, count: 0, total: 0 }
    existing.count += 1
    existing.total += Number(p.amount || 0)
    map.set(key, existing)
  }
  return Array.from(map.values()).sort((a, b) => b.total - a.total)
}

export function StatisticsPage() {
  const { settings } = useSettings()

  const [from, setFrom] = useState(startOfMonthISO())
  const [to, setTo] = useState(todayISO())

  const [rangePayments, setRangePayments] = useState<Payment[]>([])
  const [loadingRange, setLoadingRange] = useState(true)
  const [rangeError, setRangeError] = useState<string | null>(null)

  const [period, setPeriod] = useState<Period>({
    academicYear: settings.current_academic_year,
    term: settings.current_term,
  })
  const [summary, setSummary] = useState<PeriodSummary | null>(null)
  const [loadingSummary, setLoadingSummary] = useState(true)
  const [summaryError, setSummaryError] = useState<string | null>(null)

  const symbol = settings.currency_symbol

  const loadRange = useCallback(async () => {
    setLoadingRange(true)
    setRangeError(null)
    try {
      const rows = await getPayments({ from, to })
      setRangePayments(rows)
    } catch (err) {
      setRangeError(err instanceof Error ? err.message : 'Could not load payments.')
    } finally {
      setLoadingRange(false)
    }
  }, [from, to])

  const loadSummary = useCallback(async () => {
    setLoadingSummary(true)
    setSummaryError(null)
    try {
      const sum = await getPeriodSummary(period.academicYear, period.term)
      setSummary(sum)
    } catch (err) {
      setSummaryError(err instanceof Error ? err.message : 'Could not load class totals.')
    } finally {
      setLoadingSummary(false)
    }
  }, [period.academicYear, period.term])

  useEffect(() => {
    void loadRange()
  }, [loadRange])

  useEffect(() => {
    void loadSummary()
  }, [loadSummary])

  const rangeTotal = useMemo(
    () => rangePayments.reduce((total, p) => total + Number(p.amount || 0), 0),
    [rangePayments]
  )
  const rangeCount = rangePayments.length
  const rangeAverage = rangeCount > 0 ? rangeTotal / rangeCount : 0

  const methodGroups = useMemo(
    () => groupPayments(rangePayments, (p) => p.payment_method),
    [rangePayments]
  )

  const accountantGroups = useMemo(
    () => groupPayments(rangePayments, (p) => p.profiles?.full_name || 'Unassigned'),
    [rangePayments]
  )

  const perClass = summary?.perClass ?? []
  const classTotals = useMemo(() => {
    const expected = perClass.reduce((t, c) => t + c.expected, 0)
    const collected = perClass.reduce((t, c) => t + c.collected, 0)
    const due = perClass.reduce((t, c) => t + c.due, 0)
    return { expected, collected, due, rate: expected > 0 ? (collected / expected) * 100 : 0 }
  }, [perClass])

  const exportCollections = () => {
    downloadCsv(
      csvFilename('collections'),
      ['Date', 'Receipt No', 'Student', 'Class', 'Amount', 'Method', 'Recorded By'],
      rangePayments.map((p) => [
        formatDate(p.payment_date),
        p.receipts?.receipt_number ?? '',
        studentName(p),
        className(p),
        Number(p.amount || 0),
        formatMethod(p.payment_method),
        p.profiles?.full_name ?? '',
      ])
    )
  }

  const exportByClass = () => {
    downloadCsv(
      csvFilename('collections-by-class'),
      ['Class', 'Expected', 'Collected', 'Due', 'Rate %'],
      perClass.map((c) => [c.class_name, c.expected, c.collected, c.due, round1(c.rate)])
    )
  }

  const exportByMethod = () => {
    downloadCsv(
      csvFilename('collections-by-method'),
      ['Method', 'Count', 'Total'],
      methodGroups.map((g) => [formatMethod(g.key), g.count, g.total])
    )
  }

  const exportByAccountant = () => {
    downloadCsv(
      csvFilename('collections-by-accountant'),
      ['Accountant', 'Count', 'Total'],
      accountantGroups.map((g) => [g.key, g.count, g.total])
    )
  }

  return (
    <div className="stack">
      <PageHeader title="Statistics" subtitle="Collections analysis and CSV exports" />

      <div className="stats-grid">
        <StatCard
          label="Collected in range"
          value={formatMoney(rangeTotal, symbol)}
          hint={`${formatDate(from)} – ${formatDate(to)}`}
          icon="money"
          tone="green"
        />
        <StatCard label="Payments" value={rangeCount} icon="receipt" tone="blue" />
        <StatCard label="Average payment" value={formatMoney(rangeAverage, symbol)} icon="chart" tone="purple" />
      </div>

      {/* ------------------------------------------------ 1. by date range */}
      <div className="panel">
        <div className="panel-heading">
          <div>
            <h3>Collections by date range</h3>
            <p className="muted">
              {formatDate(from)} – {formatDate(to)} · {formatMoney(rangeTotal, symbol)}
            </p>
          </div>
          <button className="btn btn-light" onClick={exportCollections} disabled={rangePayments.length === 0}>
            <Icon name="download" size={16} /> Export CSV
          </button>
        </div>

        <div className="row wrap" style={{ gap: 12, marginBottom: 16 }}>
          <div className="field" style={{ maxWidth: 190 }}>
            <label htmlFor="stats-from">From</label>
            <input id="stats-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="field" style={{ maxWidth: 190 }}>
            <label htmlFor="stats-to">To</label>
            <input id="stats-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>

        {loadingRange ? (
          <LoadingBlock />
        ) : rangeError ? (
          <ErrorBlock message={rangeError} />
        ) : rangePayments.length === 0 ? (
          <EmptyState message="No payments in this range." />
        ) : (
          <div className="table-wrap">
            <table className="data-table stack-mobile">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Receipt No</th>
                  <th>Student</th>
                  <th>Class</th>
                  <th className="text-right">Amount</th>
                  <th>Method</th>
                  <th>Recorded By</th>
                </tr>
              </thead>
              <tbody>
                {rangePayments.map((p) => (
                  <tr key={p.id}>
                    <td data-label="Date">{formatDate(p.payment_date)}</td>
                    <td data-label="Receipt No">{p.receipts?.receipt_number ?? '—'}</td>
                    <td className="cell-primary" data-label="Student">
                      {studentName(p)}
                    </td>
                    <td data-label="Class">{className(p)}</td>
                    <td className="text-right" data-label="Amount">
                      {formatMoney(p.amount, symbol)}
                    </td>
                    <td data-label="Method">{formatMethod(p.payment_method)}</td>
                    <td data-label="Recorded By">{p.profiles?.full_name ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td className="bold" colSpan={4} data-label="Total">
                    Total
                  </td>
                  <td className="text-right bold" data-label="Amount">
                    {formatMoney(rangeTotal, symbol)}
                  </td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* ----------------------------------------------------- 2. by class */}
      <div className="panel">
        <div className="panel-heading">
          <div>
            <h3>By class</h3>
            <p className="muted">
              {period.academicYear} · {period.term}
            </p>
          </div>
          <button className="btn btn-light" onClick={exportByClass} disabled={perClass.length === 0}>
            <Icon name="download" size={16} /> Export CSV
          </button>
        </div>

        <div style={{ marginBottom: 16 }}>
          <PeriodFilter value={period} onChange={setPeriod} idPrefix="stats-class" />
        </div>

        {loadingSummary ? (
          <LoadingBlock />
        ) : summaryError ? (
          <ErrorBlock message={summaryError} />
        ) : perClass.length === 0 ? (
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
                    <td className="cell-primary" data-label="Class">
                      {c.class_name}
                    </td>
                    <td className="text-right" data-label="Expected">
                      {formatMoney(c.expected, symbol)}
                    </td>
                    <td className="text-right" data-label="Collected">
                      {formatMoney(c.collected, symbol)}
                    </td>
                    <td className="text-right" data-label="Due">
                      {formatMoney(c.due, symbol)}
                    </td>
                    <td className="text-right" data-label="Rate %">
                      {c.rate.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td className="bold" data-label="Class">
                    Total
                  </td>
                  <td className="text-right bold" data-label="Expected">
                    {formatMoney(classTotals.expected, symbol)}
                  </td>
                  <td className="text-right bold" data-label="Collected">
                    {formatMoney(classTotals.collected, symbol)}
                  </td>
                  <td className="text-right bold" data-label="Due">
                    {formatMoney(classTotals.due, symbol)}
                  </td>
                  <td className="text-right bold" data-label="Rate %">
                    {classTotals.rate.toFixed(1)}%
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* --------------------------------------------- 3. by payment method */}
      <div className="panel">
        <div className="panel-heading">
          <div>
            <h3>By payment method</h3>
            <p className="muted">{formatDate(from)} – {formatDate(to)}</p>
          </div>
          <button className="btn btn-light" onClick={exportByMethod} disabled={methodGroups.length === 0}>
            <Icon name="download" size={16} /> Export CSV
          </button>
        </div>

        {loadingRange ? (
          <LoadingBlock />
        ) : rangeError ? (
          <ErrorBlock message={rangeError} />
        ) : methodGroups.length === 0 ? (
          <EmptyState message="No payments in this range." />
        ) : (
          <div className="table-wrap">
            <table className="data-table stack-mobile">
              <thead>
                <tr>
                  <th>Method</th>
                  <th className="text-right">Count</th>
                  <th className="text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {methodGroups.map((g) => (
                  <tr key={g.key}>
                    <td className="cell-primary" data-label="Method">
                      {formatMethod(g.key)}
                    </td>
                    <td className="text-right" data-label="Count">
                      {g.count}
                    </td>
                    <td className="text-right" data-label="Total">
                      {formatMoney(g.total, symbol)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ------------------------------------------------- 4. by accountant */}
      <div className="panel">
        <div className="panel-heading">
          <div>
            <h3>By accountant</h3>
            <p className="muted">{formatDate(from)} – {formatDate(to)}</p>
          </div>
          <button className="btn btn-light" onClick={exportByAccountant} disabled={accountantGroups.length === 0}>
            <Icon name="download" size={16} /> Export CSV
          </button>
        </div>

        {loadingRange ? (
          <LoadingBlock />
        ) : rangeError ? (
          <ErrorBlock message={rangeError} />
        ) : accountantGroups.length === 0 ? (
          <EmptyState message="No payments in this range." />
        ) : (
          <div className="table-wrap">
            <table className="data-table stack-mobile">
              <thead>
                <tr>
                  <th>Accountant</th>
                  <th className="text-right">Count</th>
                  <th className="text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {accountantGroups.map((g) => (
                  <tr key={g.key}>
                    <td className="cell-primary" data-label="Accountant">
                      {g.key}
                    </td>
                    <td className="text-right" data-label="Count">
                      {g.count}
                    </td>
                    <td className="text-right" data-label="Total">
                      {formatMoney(g.total, symbol)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
