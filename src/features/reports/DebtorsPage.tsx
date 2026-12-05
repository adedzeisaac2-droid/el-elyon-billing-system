import { useEffect, useMemo, useState } from 'react'
import { useSettings } from '../../context/SettingsContext'
import { useToast } from '../../context/ToastContext'
import { requireToken, rpc } from '../../lib/api'
import { getClasses } from '../../lib/data'
import { formatMoney } from '../../lib/format'
import { csvFilename, downloadCsv } from '../../lib/csv'
import type { ClassRow, Term } from '../../lib/types'
import { Icon } from '../../shared/components/Icon'
import { EmptyState, ErrorBlock, LoadingBlock, PageHeader } from '../../shared/components/ui'
import { printDocument } from '../print/printEngine'
import { debtorsListHtml, type DebtorRow } from '../print/printers'

const CLASS_ORDER = ['Nursery', 'KG 1', 'KG 2', 'Basic 1', 'Basic 2', 'Basic 3', 'Basic 4', 'Basic 5', 'Basic 6']

function classSortIndex(name: string | null, classes: ClassRow[]): number {
  if (!name) return 999
  const idx = CLASS_ORDER.indexOf(name)
  if (idx >= 0) return idx
  const found = classes.find((c) => c.name === name)
  return found ? found.sort_order + 100 : 500
}

export function DebtorsPage() {
  const { settings } = useSettings()
  const toast = useToast()
  const [academicYear, setAcademicYear] = useState(settings.current_academic_year)
  const [term, setTerm] = useState(settings.current_term)
  const [minBalance, setMinBalance] = useState('0.01')
  const [rows, setRows] = useState<DebtorRow[]>([])
  const [classes, setClasses] = useState<ClassRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => { setAcademicYear(settings.current_academic_year); setTerm(settings.current_term) }, [settings.current_academic_year, settings.current_term])

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true); setError('')
      try {
        const [data, cls] = await Promise.all([
          rpc<DebtorRow[]>('get_debtors', { p_token: requireToken(), p_academic_year: academicYear, p_term: term, p_min_balance: Number(minBalance || 0) }),
          getClasses(true),
        ])
        if (!active) return
        setRows((data ?? []) as DebtorRow[])
        setClasses(cls)
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Could not load debtors.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [academicYear, term, minBalance])

  const grouped = useMemo(() => {
    const sorted = [...rows].sort((a, b) => {
      const ca = classSortIndex(a.class_name, classes)
      const cb = classSortIndex(b.class_name, classes)
      if (ca !== cb) return ca - cb
      const ln = (a.last_name || '').localeCompare(b.last_name || '')
      if (ln !== 0) return ln
      return (a.first_name || '').localeCompare(b.first_name || '')
    })
    const map = new Map<string, DebtorRow[]>()
    for (const r of sorted) {
      const key = r.class_name || 'Unassigned'
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(r)
    }
    return Array.from(map.entries()).map(([className, items]) => ({ className, items, total: items.reduce((s, i) => s + Number(i.balance || 0), 0) }))
  }, [rows, classes])

  const grandTotal = rows.reduce((s, r) => s + Number(r.balance || 0), 0)

  const handlePrint = () => {
    if (rows.length === 0) { toast.error('There are no debtors to print.'); return }
    const html = debtorsListHtml({ settings, title: `${term} · ${academicYear}`, groups: grouped, grandTotal, debtorCount: rows.length })
    printDocument(html, `@page { size: A4 portrait; margin: 12mm; }`, 'Debtors List')
  }

  const handleExport = () => {
    const out: (string | number)[][] = []
    for (const g of grouped) {
      for (let i = 0; i < g.items.length; i++) {
        const r = g.items[i]
        out.push([g.className, i + 1, `${r.last_name} ${r.first_name}`.trim(), r.admission_number, r.parent_name || '', r.parent_contact || '', Number(r.balance || 0).toFixed(2)])
      }
      out.push([g.className, '', 'CLASS SUBTOTAL', '', '', '', g.total.toFixed(2)])
    }
    out.push(['ALL', '', 'GRAND TOTAL', '', '', '', grandTotal.toFixed(2)])
    downloadCsv(csvFilename('debtors-list'), ['Class', 'No.', 'Student Name', 'Admission No.', 'Parent Name', 'Parent Contact', 'Balance Owed'], out)
  }

  return (
    <>
      <PageHeader title="Debtors List" subtitle="Whole-school list of students owing fees." actions={
        <div className="row wrap" style={{ gap: 10 }}>
          <button className="btn btn-light" onClick={handleExport} disabled={rows.length === 0}><Icon name="download" size={18} /> Export CSV</button>
          <button className="btn btn-primary" onClick={handlePrint} disabled={rows.length === 0}><Icon name="print" size={18} /> Print</button>
        </div>
      } />

      <div className="panel">
        <div className="panel-heading">
          <div>
            <h3>Report options</h3>
            <p className="muted">Choose the period and minimum balance to include.</p>
          </div>
        </div>
        <div className="table-filters">
          <div className="field">
            <label htmlFor="debtor-year">Academic year</label>
            <input id="debtor-year" value={academicYear} onChange={(e) => setAcademicYear(e.target.value)} placeholder="2026/2027" />
          </div>
          <div className="field">
            <label htmlFor="debtor-term">Term</label>
            <select id="debtor-term" value={term} onChange={(e) => setTerm(e.target.value as Term)}>
              <option>Term 1</option><option>Term 2</option><option>Term 3</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="debtor-min">Minimum balance (GH₵)</label>
            <input id="debtor-min" type="number" min="0" step="0.01" value={minBalance} onChange={(e) => setMinBalance(e.target.value)} />
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-heading">
          <div>
            <h3>Debtors</h3>
            <p className="muted">{rows.length} debtor{rows.length === 1 ? '' : 's'} · Total owed: <strong>{formatMoney(grandTotal, settings.currency_symbol)}</strong></p>
          </div>
        </div>

        {loading ? <LoadingBlock label="Loading debtors…" /> : error ? <ErrorBlock message={error} /> : rows.length === 0 ? <EmptyState message="No debtors found for this filter." /> : (
          <div className="stack" style={{ gap: 18 }}>
            {grouped.map((g) => (
              <div key={g.className}>
                <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8, gap: 10 }}>
                  <h4 style={{ fontSize: '1rem' }}>{g.className} <span className="muted" style={{ fontWeight: 500 }}>({g.items.length} debtor{g.items.length === 1 ? '' : 's'})</span></h4>
                  <span className="badge badge-owing">Subtotal: {formatMoney(g.total, settings.currency_symbol)}</span>
                </div>
                <div className="table-wrap">
                  <table className="data-table stack-mobile">
                    <thead>
                      <tr><th>No.</th><th>Student Name</th><th>Admission No.</th><th>Parent Name</th><th>Parent Contact</th><th className="text-right">Balance Owed</th></tr>
                    </thead>
                    <tbody>
                      {g.items.map((r, i) => (
                        <tr key={r.student_id}>
                          <td data-label="No.">{i + 1}</td>
                          <td className="cell-primary" data-label="Student Name">{r.last_name} {r.first_name}</td>
                          <td data-label="Admission No.">{r.admission_number}</td>
                          <td data-label="Parent Name">{r.parent_name || '—'}</td>
                          <td data-label="Parent Contact">{r.parent_contact || '—'}</td>
                          <td className="text-right" data-label="Balance Owed" style={{ color: 'var(--red)', fontWeight: 700 }}>{formatMoney(r.balance, settings.currency_symbol)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
            <div className="panel" style={{ background: '#f7fcff' }}>
              <div className="row wrap" style={{ justifyContent: 'space-between', gap: 12 }}>
                <strong>Grand total ({rows.length} debtors)</strong>
                <strong style={{ fontSize: '1.2rem', color: 'var(--red)' }}>{formatMoney(grandTotal, settings.currency_symbol)}</strong>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  )
}
