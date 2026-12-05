import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { TERMS, type ClassMapRow, type FeeItem, type Term } from '../../lib/types'
import { getClassMap } from '../../lib/data'
import { requireToken, rpc } from '../../lib/api'
import { formatMoney } from '../../lib/format'
import { PeriodFilter, type Period } from '../../shared/components/PeriodFilter'
import { ACADEMIC_YEAR_OPTIONS, useSettings } from '../../context/SettingsContext'
import { useToast } from '../../context/ToastContext'
import { StatCard } from '../../shared/components/StatCard'
import { ConfirmDialog } from '../../shared/components/ConfirmDialog'
import { Icon } from '../../shared/components/Icon'
import { EmptyState, ErrorBlock, LoadingBlock, PageHeader } from '../../shared/components/ui'

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : 'Something went wrong. Please try again.'
}

export function FeesPage() {
  const { settings, loading: settingsLoading } = useSettings()
  const toast = useToast()

  const [period, setPeriod] = useState<Period>(() => ({ academicYear: settings.current_academic_year, term: settings.current_term }))
  const [feeItems, setFeeItems] = useState<FeeItem[]>([])
  const [classes, setClasses] = useState<ClassMapRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [editingId, setEditingId] = useState<number | null>(null)
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [formTerm, setFormTerm] = useState<Term>(settings.current_term)
  const [formYear, setFormYear] = useState(settings.current_academic_year)
  const [classId, setClassId] = useState('')
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  const [gridName, setGridName] = useState('')
  const [gridAmounts, setGridAmounts] = useState<Record<number, string | undefined>>({})
  const [gridSaving, setGridSaving] = useState(false)
  const [confirm, setConfirm] = useState<FeeItem | null>(null)

  const appliedDefaults = useRef(false)
  useEffect(() => {
    if (settingsLoading || appliedDefaults.current) return
    appliedDefaults.current = true
    setPeriod({ academicYear: settings.current_academic_year, term: settings.current_term })
  }, [settingsLoading, settings.current_academic_year, settings.current_term])

  const loadData = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [items, classList] = await Promise.all([
        rpc<any[]>('list_fee_items', { p_token: requireToken(), p_academic_year: period.academicYear, p_term: period.term }),
        getClassMap(),
      ])
      const mapped = (items ?? []).map((f: any) => ({ ...f, classes: f.class_name ? { name: f.class_name } : null }))
      setFeeItems(mapped as FeeItem[])
      setClasses(classList)
    } catch (e) { setError(errorText(e)) } finally { setLoading(false) }
  }, [period.academicYear, period.term])

  useEffect(() => { void loadData() }, [loadData])
  useEffect(() => { if (editingId !== null) return; setFormTerm(period.term); setFormYear(period.academicYear) }, [period.term, period.academicYear, editingId])

  const yearOptions = useMemo(() => { const list = ACADEMIC_YEAR_OPTIONS(); if (!list.includes(period.academicYear)) list.push(period.academicYear); return list.sort() }, [period.academicYear])
  const totalAmount = useMemo(() => feeItems.reduce((sum, f) => sum + Number(f.amount || 0), 0), [feeItems])
  const feeNames = useMemo(() => Array.from(new Set(feeItems.map((f) => f.name))).sort((a, b) => a.localeCompare(b)), [feeItems])

  useEffect(() => { if (feeNames.length > 0 && !feeNames.includes(gridName)) setGridName(feeNames[0]) }, [feeNames, gridName])
  useEffect(() => {
    if (!gridName) return
    const next: Record<number, string> = {}
    for (const c of classes) { const match = feeItems.find((f) => f.name === gridName && f.class_id === c.id); next[c.id] = match ? String(match.amount) : '' }
    setGridAmounts(next)
  }, [gridName, classes, feeItems])

  const resetForm = () => { setEditingId(null); setName(''); setAmount(''); setClassId(''); setFormTerm(period.term); setFormYear(period.academicYear); setFormError('') }
  const startEdit = (fee: FeeItem) => { setEditingId(fee.id); setName(fee.name); setAmount(String(fee.amount)); setFormTerm(fee.term as Term); setFormYear(fee.academic_year); setClassId(fee.class_id === null ? '' : String(fee.class_id)); setFormError('') }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault(); setFormError('')
    const trimmed = name.trim()
    if (!trimmed) { setFormError('Enter a fee name.'); return }
    const value = Number(amount)
    if (amount.trim() === '' || !Number.isFinite(value) || value < 0) { setFormError('Enter a valid amount (0 or more).'); return }
    setSaving(true)
    try {
      await rpc('save_fee_item', { p_token: requireToken(), p_id: editingId, p_name: trimmed, p_amount: value, p_term: formTerm, p_academic_year: formYear, p_class_id: classId === '' ? null : Number(classId), p_is_active: true })
      toast.success(editingId === null ? 'Fee item added.' : 'Fee item updated.')
      resetForm(); await loadData()
    } catch (err) { toast.error(errorText(err)) } finally { setSaving(false) }
  }

  const handleDeactivate = async (fee: FeeItem) => {
    try { await rpc('save_fee_item', { p_token: requireToken(), p_id: fee.id, p_name: fee.name, p_amount: fee.amount, p_term: fee.term, p_academic_year: fee.academic_year, p_class_id: fee.class_id, p_is_active: false }); toast.success('Fee item deactivated.'); setConfirm(null); await loadData() } catch (err) { toast.error(errorText(err)); setConfirm(null) }
  }

  const handleSaveGrid = async () => {
    if (!gridName) { toast.error('Choose a fee name first.'); return }
    setGridSaving(true)
    try {
      for (const c of classes) {
        const raw = gridAmounts[c.id]
        if (raw === undefined || raw.trim() === '') continue
        const value = Number(raw)
        if (!Number.isFinite(value) || value < 0) continue
        const existing = feeItems.find((f) => f.name === gridName && f.class_id === c.id)
        await rpc('save_fee_item', { p_token: requireToken(), p_id: existing?.id ?? null, p_name: gridName, p_amount: value, p_term: period.term, p_academic_year: period.academicYear, p_class_id: c.id, p_is_active: true })
      }
      toast.success('Class prices saved.'); await loadData()
    } catch (err) { toast.error(errorText(err)) } finally { setGridSaving(false) }
  }

  const initialLoading = loading && feeItems.length === 0 && classes.length === 0

  return (
    <div>
      <PageHeader title="Fees" subtitle="Set up fee items and class-wise prices for a term." />
      <PeriodFilter value={period} onChange={setPeriod} idPrefix="fees" />
      {error && <div style={{ marginTop: 16 }}><ErrorBlock message={error} /></div>}
      <div className="stats-grid" style={{ marginTop: 18 }}>
        <StatCard label="Fee items" value={feeItems.length} tone="blue" icon="fee" hint={`${period.term} · ${period.academicYear}`} />
        <StatCard label="Total of fee items" value={formatMoney(totalAmount, settings.currency_symbol)} tone="purple" icon="money" hint="For the selected period" />
        <StatCard label="Active classes" value={classes.length} tone="green" icon="check" />
      </div>
      {initialLoading ? <div style={{ marginTop: 18 }}><LoadingBlock /></div> : (
        <>
          <div className="two-col" style={{ marginTop: 18 }}>
            <div className="panel">
              <div className="panel-heading"><div><span className="section-tag">{editingId === null ? 'New fee item' : 'Edit fee item'}</span><h3>{editingId === null ? 'Add fee item' : 'Update fee item'}</h3><p className="muted">Amounts apply to all classes when "All classes" is chosen.</p></div></div>
              <form onSubmit={handleSubmit}>
                <div className="form-grid">
                  <div className="field full"><label htmlFor="fee-name">Fee name</label><input id="fee-name" type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Tuition" /></div>
                  <div className="field"><label htmlFor="fee-amount">Amount</label><input id="fee-amount" type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" /></div>
                  <div className="field"><label htmlFor="fee-class">Class</label><select id="fee-class" value={classId} onChange={(e) => setClassId(e.target.value)}><option value="">All classes</option>{classes.map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}</select></div>
                  <div className="field"><label htmlFor="fee-term">Term</label><select id="fee-term" value={formTerm} onChange={(e) => setFormTerm(e.target.value as Term)}>{TERMS.map((t) => <option key={t} value={t}>{t}</option>)}</select></div>
                  <div className="field"><label htmlFor="fee-year">Academic year</label><select id="fee-year" value={formYear} onChange={(e) => setFormYear(e.target.value)}>{yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}</select></div>
                </div>
                {formError && <p className="field-error" style={{ marginTop: 10 }}>{formError}</p>}
                <div className="form-actions">
                  <button type="submit" className="btn btn-primary" disabled={saving}><Icon name={editingId === null ? 'plus' : 'check'} size={16} />{saving ? 'Saving…' : editingId === null ? 'Add fee item' : 'Save changes'}</button>
                  {editingId !== null && <button type="button" className="btn btn-light" onClick={resetForm} disabled={saving}>Cancel</button>}
                </div>
              </form>
            </div>
            <div className="panel">
              <div className="panel-heading"><div><span className="section-tag">Fee items</span><h3>Fee items for {period.term}</h3><p className="muted">{period.academicYear}</p></div></div>
              {feeItems.length === 0 ? <EmptyState message="No fee items for this period yet." /> : (
                <div className="table-wrap"><table className="data-table stack-mobile"><thead><tr><th>Fee name</th><th>Amount</th><th>Class</th><th>Status</th><th></th></tr></thead><tbody>
                  {feeItems.map((f) => (
                    <tr key={f.id}>
                      <td data-label="Fee name" className="cell-primary">{f.name}</td>
                      <td data-label="Amount">{formatMoney(f.amount, settings.currency_symbol)}</td>
                      <td data-label="Class">{f.classes?.name ?? 'All classes'}</td>
                      <td data-label="Status"><span className={`badge ${f.is_active ? 'badge-active' : 'badge-inactive'}`}>{f.is_active ? 'Active' : 'Inactive'}</span></td>
                      <td data-label="Actions"><div className="table-actions"><button type="button" className="btn btn-light" onClick={() => startEdit(f)}><Icon name="edit" size={16} /> Edit</button>{f.is_active && <button type="button" className="btn btn-danger" onClick={() => setConfirm(f)}><Icon name="trash" size={16} /> Deactivate</button>}</div></td>
                    </tr>
                  ))}
                </tbody></table></div>
              )}
            </div>
          </div>
          <div className="panel" style={{ marginTop: 18 }}>
            <div className="panel-heading"><div><span className="section-tag">Class-wise price grid</span><h3>Set one price per class</h3><p className="muted">Pick a fee name, then enter an amount per class. Saving creates or updates that class's fee item.</p></div></div>
            <div className="row wrap" style={{ gap: 14, alignItems: 'flex-end', marginBottom: 14 }}>
              <div className="field" style={{ minWidth: 220 }}><label htmlFor="grid-name">Fee name</label><select id="grid-name" value={gridName} onChange={(e) => setGridName(e.target.value)} disabled={feeNames.length === 0}>{feeNames.length === 0 && <option value="">No fee items yet</option>}{feeNames.map((n) => <option key={n} value={n}>{n}</option>)}</select></div>
              <div className="field"><label>Period</label><div className="muted" style={{ paddingTop: 10 }}>{period.term} · {period.academicYear}</div></div>
            </div>
            {classes.length === 0 ? <EmptyState message="No active classes to price." /> : (
              <div className="table-wrap"><table className="data-table stack-mobile"><thead><tr><th>Class</th><th>Amount</th></tr></thead><tbody>{classes.map((c) => (
                <tr key={c.id}><td data-label="Class" className="cell-primary">{c.name}</td><td data-label="Amount"><input type="number" min="0" step="0.01" value={gridAmounts[c.id] ?? ''} onChange={(e) => setGridAmounts((prev) => ({ ...prev, [c.id]: e.target.value }))} placeholder="—" disabled={!gridName} style={{ maxWidth: 200 }} /></td></tr>
              ))}</tbody></table></div>
            )}
            <div className="form-actions"><button type="button" className="btn btn-primary" onClick={() => void handleSaveGrid()} disabled={gridSaving || !gridName || classes.length === 0}>{gridSaving ? 'Saving…' : 'Save grid'}</button></div>
          </div>
        </>
      )}
      {confirm && <ConfirmDialog title="Deactivate fee item" message={`Deactivate "${confirm.name}"? It will no longer be billed, but past bills are unchanged.`} confirmLabel="Deactivate" danger onConfirm={() => void handleDeactivate(confirm)} onCancel={() => setConfirm(null)} />}
    </div>
  )
}
