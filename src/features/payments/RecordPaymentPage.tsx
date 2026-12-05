import { useEffect, useState, type FormEvent } from 'react'
import { getBalances, getClassMap } from '../../lib/data'
import { formatMoney, todayISO } from '../../lib/format'
import { PAYMENT_METHOD_LABELS, type ClassMapRow, type PaymentMethod, type StudentBalance } from '../../lib/types'
import { useSettings } from '../../context/SettingsContext'
import { useToast } from '../../context/ToastContext'
import { requireToken, rpc } from '../../lib/api'
import { EmptyState, ErrorBlock, LoadingBlock, NoticeBlock, SuccessBlock } from '../../shared/components/ui'
import { Icon } from '../../shared/components/Icon'
import { printDocument, THERMAL_PAGE_CSS } from '../print/printEngine'
import { receiptHtml } from '../print/printers'

const METHOD_OPTIONS: PaymentMethod[] = ['cash', 'bank', 'momo_manual', 'other']
interface SavedReceipt { receiptNumber: string; amount: number; studentName: string; className: string; admissionNumber: string; paymentMethod: string; reference: string | null; balanceRemaining: number }

export function RecordPaymentPage() {
  const { settings } = useSettings()
  const toast = useToast()
  const [classes, setClasses] = useState<ClassMapRow[]>([])
  const [search, setSearch] = useState('')
  const [classId, setClassId] = useState('')
  const [results, setResults] = useState<StudentBalance[]>([])
  const [listLoading, setListLoading] = useState(false)
  const [listError, setListError] = useState<string | null>(null)
  const [selected, setSelected] = useState<StudentBalance | null>(null)
  const [amount, setAmount] = useState('')
  const [paymentDate, setPaymentDate] = useState(todayISO())
  const [method, setMethod] = useState<PaymentMethod>('cash')
  const [reference, setReference] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [receipt, setReceipt] = useState<SavedReceipt | null>(null)

  useEffect(() => { getClassMap().then(setClasses).catch(() => {}) }, [])
  useEffect(() => {
    let active = true
    setListLoading(true)
    getBalances({}).then((rows) => { if (active) { setResults(rows); setListError(null) } }).catch((err) => { if (active) setListError((err as Error).message || 'Could not load students.') }).finally(() => { if (active) setListLoading(false) })
    return () => { active = false }
  }, [])

  async function runSearch(e: FormEvent) {
    e.preventDefault()
    setListLoading(true); setListError(null)
    try { setResults(await getBalances({ search, classId: classId ? Number(classId) : null })) } catch (err) { setListError((err as Error).message || 'Could not load students.') } finally { setListLoading(false) }
  }

  function selectStudent(row: StudentBalance) { setSelected(row); setFormError(null); setReceipt(null) }
  function resetForm() { setAmount(''); setPaymentDate(todayISO()); setMethod('cash'); setReference(''); setFormError(null) }

  async function refreshAfterSave(studentId: number) {
    try {
      const rows = await getBalances({ search, classId: classId ? Number(classId) : null })
      setResults(rows)
      const updated = rows.find((r) => r.student_id === studentId) ?? (await getBalances({})).find((r) => r.student_id === studentId) ?? null
      if (updated) setSelected(updated)
    } catch { /* receipt already issued */ }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault()
    if (!selected) return
    const value = Number(amount)
    if (!amount.trim() || !Number.isFinite(value) || value <= 0) { setFormError('Enter an amount greater than zero'); return }
    if (!settings.allow_overpayment && value > selected.balance) { setFormError(`Amount exceeds the outstanding balance of ${formatMoney(selected.balance, settings.currency_symbol)}`); return }
    setFormError(null); setSaving(true)
    try {
      const res = await rpc<{ payment_id: number; receipt_number: string }>('record_payment', {
        p_token: requireToken(),
        p_student_id: selected.student_id,
        p_amount: value,
        p_payment_date: paymentDate,
        p_payment_method: method,
        p_reference: reference.trim() || null,
        p_academic_year: settings.current_academic_year,
        p_term: settings.current_term,
      })
      setReceipt({ receiptNumber: res?.receipt_number ?? '—', amount: value, studentName: selected.student_name, className: selected.class_name ?? 'Unassigned', admissionNumber: selected.admission_number, paymentMethod: method, reference: reference.trim() || null, balanceRemaining: Math.max(0, Number(selected.balance) - value) })
      toast.success('Payment saved. Receipt issued.')
      resetForm()
      await refreshAfterSave(selected.student_id)
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Could not save the payment.') } finally { setSaving(false) }
  }

  function handlePrint() {
    if (!receipt) return
    const html = receiptHtml({ settings, receiptNumber: receipt.receiptNumber, issuedAt: new Date().toISOString(), studentName: receipt.studentName, className: receipt.className, admissionNumber: receipt.admissionNumber, amount: receipt.amount, paymentMethod: receipt.paymentMethod, reference: receipt.reference, balanceRemaining: receipt.balanceRemaining, cashierName: 'Staff', term: settings.current_term, academicYear: settings.current_academic_year })
    printDocument(html, THERMAL_PAGE_CSS, 'Receipt')
  }

  return (
    <div className="stack">
      <div className="panel">
        <div className="panel-heading"><div><h3>Find a student</h3><p className="muted">Search by name or admission number.</p></div></div>
        <form onSubmit={runSearch} className="table-filters">
          <div className="field" style={{ minWidth: 220 }}><label htmlFor="rp-search">Student</label><input id="rp-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or admission number" /></div>
          <div className="field"><label htmlFor="rp-class">Class</label><select id="rp-class" value={classId} onChange={(e) => setClassId(e.target.value)}><option value="">All classes</option>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
          <div className="field" style={{ minWidth: 140 }}><label>&nbsp;</label><button type="submit" className="btn btn-primary"><Icon name="search" size={18} /> Search</button></div>
        </form>
        {listLoading ? <LoadingBlock label="Loading students…" /> : listError ? <ErrorBlock message={listError} /> : results.length === 0 ? <EmptyState message="No students found." /> : (
          <div className="table-wrap"><table className="data-table stack-mobile"><thead><tr><th>Student</th><th>Class</th><th>Admission No.</th><th className="text-right">Balance</th><th></th></tr></thead><tbody>
            {results.map((r) => (
              <tr key={r.student_id}>
                <td className="cell-primary" data-label="Student">{r.student_name}</td>
                <td data-label="Class">{r.class_name ?? '—'}</td>
                <td data-label="Admission No.">{r.admission_number}</td>
                <td className="text-right" data-label="Balance" style={{ color: Number(r.balance) > 0 ? 'var(--red)' : 'inherit', fontWeight: 700 }}>{formatMoney(r.balance, settings.currency_symbol)}</td>
                <td data-label="Action"><button type="button" className={`btn ${selected?.student_id === r.student_id ? 'btn-primary' : 'btn-light'}`} onClick={() => selectStudent(r)}>Select</button></td>
              </tr>
            ))}
          </tbody></table></div>
        )}
      </div>

      <div className="panel">
        <div className="panel-heading"><div><h3>Payment details</h3><p className="muted">{selected ? `Recording payment for ${selected.student_name}.` : 'Select a student above to record a payment.'}</p></div></div>
        {!selected ? <NoticeBlock>Select a student to continue.</NoticeBlock> : (
          <form onSubmit={handleSave}>
            <div className="stats-grid" style={{ marginBottom: 16 }}>
              <div className="stat-card blue"><div className="stat-label">Student</div><div className="stat-value" style={{ fontSize: '1.1rem' }}>{selected.student_name}</div><div className="stat-hint">{selected.class_name ?? 'Unassigned'} · {selected.admission_number}</div></div>
              <div className="stat-card orange"><div className="stat-label">Outstanding balance</div><div className="stat-value" style={{ fontSize: '1.2rem' }}>{formatMoney(selected.balance, settings.currency_symbol)}</div></div>
            </div>
            <div className="form-grid">
              <div className="field"><label htmlFor="amount">Amount</label><input id="amount" type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
              <div className="field"><label htmlFor="date">Payment date</label><input id="date" type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} /></div>
              <div className="field"><label htmlFor="method">Payment method</label><select id="method" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>{METHOD_OPTIONS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</option>)}</select></div>
              <div className="field"><label htmlFor="ref">Reference (optional)</label><input id="ref" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="MoMo / bank reference" /></div>
            </div>
            {formError && <div style={{ marginTop: 14 }}><ErrorBlock message={formError} /></div>}
            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={saving}><Icon name="check" size={18} />{saving ? 'Saving…' : 'Save payment & issue receipt'}</button>
              <button type="button" className="btn btn-light" onClick={resetForm} disabled={saving}>Clear</button>
            </div>
          </form>
        )}
      </div>

      {receipt && (
        <div className="panel">
          <div className="panel-heading"><div><h3>Receipt issued</h3><p className="muted">The payment was saved and a receipt number was generated.</p></div><span className="section-tag">{receipt.receiptNumber}</span></div>
          <SuccessBlock>Payment of {formatMoney(receipt.amount, settings.currency_symbol)} recorded for {receipt.studentName}.</SuccessBlock>
          <div className="form-actions"><button type="button" className="btn btn-primary" onClick={handlePrint}><Icon name="print" size={18} />Print receipt</button></div>
        </div>
      )}
    </div>
  )
}
