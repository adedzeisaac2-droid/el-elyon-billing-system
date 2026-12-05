import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import JSZip from 'jszip'
import type { Bill, BillItem, ClassBillData, ClassBillStudent, ClassMapRow, FeeItem, Student, StudentBalance } from '../../lib/types'
import { getBalances, getClassBillData, getClassMap, getStudentsDetailed } from '../../lib/data'
import { formatMoney, todayISO } from '../../lib/format'
import { PeriodFilter, type Period } from '../../shared/components/PeriodFilter'
import { useSettings } from '../../context/SettingsContext'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { StatCard } from '../../shared/components/StatCard'
import { Icon } from '../../shared/components/Icon'
import { EmptyState, ErrorBlock, LoadingBlock, PageHeader } from '../../shared/components/ui'
import { printDocument, A4_PAGE_CSS } from '../print/printEngine'
import { billHtml, billsDocumentHtml, owingListHtml, type BillPrintData, type OwingRow } from '../print/printers'
import { requireToken, rpc } from '../../lib/api'
import { buildClassBillPdf, classBillFileName, downloadBlob, loadLogoDataUrl } from './classBillPdf'

function errorText(e: unknown): string { return e instanceof Error ? e.message : 'Something went wrong. Please try again.' }

function studentDisplayName(student: Student): string {
  return (student.full_name || [student.first_name, student.last_name].filter(Boolean).join(' ')).trim() || `Student #${student.id}`
}

interface PreviewRow { student: Student; items: FeeItem[]; charges: number; arrears: number; total: number }

interface PreparedClass {
  data: ClassBillData
  bills: ClassBillStudent[]
  skipped: ClassBillStudent[]
}

export function BillsPage() {
  const { settings, loading: settingsLoading } = useSettings()
  const { staff } = useAuth()
  const toast = useToast()
  const isAdmin = staff?.role === 'admin'
  const [period, setPeriod] = useState<Period>(() => ({ academicYear: settings.current_academic_year, term: settings.current_term }))
  const [scope, setScope] = useState('')
  const [owingScope, setOwingScope] = useState('')
  const [students, setStudents] = useState<Student[]>([])
  const [balances, setBalances] = useState<StudentBalance[]>([])
  const [feeItems, setFeeItems] = useState<FeeItem[]>([])
  const [classes, setClasses] = useState<ClassMapRow[]>([])
  const [bills, setBills] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<PreviewRow[] | null>(null)
  const [generating, setGenerating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [printing, setPrinting] = useState(false)

  // Class-bill PDF export (006)
  const [pdfPeriod, setPdfPeriod] = useState<Period>(() => ({ academicYear: settings.current_academic_year, term: settings.current_term }))
  const [pdfClassId, setPdfClassId] = useState('')
  const [issueDate, setIssueDate] = useState(todayISO())
  const [pdfBusy, setPdfBusy] = useState(false)
  const [pdfProgress, setPdfProgress] = useState('')
  const [pdfWarning, setPdfWarning] = useState<{ prepared: PreparedClass[]; skipped: string[] } | null>(null)

  const appliedDefaults = useRef(false)
  useEffect(() => { if (settingsLoading || appliedDefaults.current) return; appliedDefaults.current = true; setPeriod({ academicYear: settings.current_academic_year, term: settings.current_term }); setPdfPeriod({ academicYear: settings.current_academic_year, term: settings.current_term }) }, [settingsLoading, settings.current_academic_year, settings.current_term])

  const fetchAll = useCallback(async () => {
    const [studentList, balanceList, feeRows, classList, billRows] = await Promise.all([
      getStudentsDetailed(),
      getBalances({}),
      rpc<any[]>('list_fee_items', { p_token: requireToken(), p_academic_year: period.academicYear, p_term: period.term }),
      getClassMap(),
      rpc<any[]>('list_bills', { p_token: requireToken(), p_academic_year: period.academicYear, p_term: period.term }),
    ])
    const activeFees = (feeRows ?? []).filter((f: any) => f.is_active).map((f: any) => ({ ...f })) as FeeItem[]
    return { students: studentList, balances: balanceList, feeItems: activeFees, classes: classList, bills: billRows ?? [] }
  }, [period.academicYear, period.term])

  const loadData = useCallback(async () => {
    setLoading(true); setError('')
    try { const d = await fetchAll(); setStudents(d.students); setBalances(d.balances); setFeeItems(d.feeItems); setClasses(d.classes); setBills(d.bills) } catch (e) { setError(errorText(e)) } finally { setLoading(false) }
  }, [fetchAll])

  useEffect(() => { void loadData() }, [loadData])
  useEffect(() => { setPreview(null) }, [period.academicYear, period.term, scope])

  const summary = useMemo(() => { const rows = preview ?? []; return { students: rows.length, charges: rows.reduce((s, r) => s + r.charges, 0), arrears: rows.reduce((s, r) => s + r.arrears, 0), total: rows.reduce((s, r) => s + r.total, 0) } }, [preview])

  const handlePreview = async () => {
    setGenerating(true); setError('')
    try {
      const d = await fetchAll(); setStudents(d.students); setBalances(d.balances); setFeeItems(d.feeItems); setClasses(d.classes); setBills(d.bills)
      const activeStudents = d.students.filter((s) => s.is_active)
      const selected = scope === '' ? activeStudents : activeStudents.filter((s) => String(s.class_id) === scope)
      const balanceByStudent = new Map<number, StudentBalance>(); for (const b of d.balances) balanceByStudent.set(b.student_id, b)
      const existingBillTotal = new Map<number, number>(); for (const b of d.bills) existingBillTotal.set(b.student_id, Number(b.total_amount || 0))
      const rows: PreviewRow[] = selected.map((student) => {
        const items = d.feeItems.filter((f) => f.class_id === null || f.class_id === student.class_id)
        const charges = items.reduce((s, f) => s + Number(f.amount || 0), 0)
        const balanceFromView = Number(balanceByStudent.get(student.id)?.balance ?? 0)
        const billTotal = existingBillTotal.get(student.id) ?? 0
        const arrears = Math.max(0, balanceFromView - billTotal)
        return { student, items, charges, arrears, total: charges + arrears }
      })
      setPreview(rows); if (rows.length === 0) toast.error('No active students match this scope.')
    } catch (e) { toast.error(errorText(e)) } finally { setGenerating(false) }
  }

  const downloadPrepared = useCallback(async (prepared: PreparedClass[]) => {
    if (prepared.length === 0) return
    // "All classes" always downloads a ZIP, even when only one class exists.
    const asZip = pdfClassId === ''
    setPdfBusy(true)
    setPdfProgress('Preparing school logo...')
    try {
      const logo = await loadLogoDataUrl(prepared[0]?.data.settings.logo_url)
      if (logo.error) toast.error(`Logo could not be loaded: ${logo.error} Bills will use the initial placeholder.`)

      const zip = new JSZip()
      let files = 0
      for (const item of prepared) {
        if (item.bills.length === 0) continue
        const className = item.data.class_name
        const blob = await buildClassBillPdf({ ...item.data, students: item.bills }, {
          issueDate,
          logoDataUrl: logo.dataUrl,
          onProgress: (done, total) => setPdfProgress(`Building ${className}: ${done} of ${total} bills`),
        })
        const filename = classBillFileName(className, pdfPeriod.academicYear, pdfPeriod.term)
        if (asZip) zip.file(filename, blob)
        else downloadBlob(blob, filename)
        files++
      }

      if (files === 0) {
        toast.error('No students with saved bills were found for this selection.')
        return
      }

      if (asZip) {
        setPdfProgress('Creating ZIP...')
        const zipBlob = await zip.generateAsync({ type: 'blob' })
        const zipName = `Bills-${pdfPeriod.academicYear.replace(/\//g, '-')}-${pdfPeriod.term.replace(/\s+/g, '')}.zip`
        downloadBlob(zipBlob, zipName)
        toast.success(`Downloaded ZIP with ${files} class PDF${files === 1 ? '' : 's'}.`)
      } else {
        toast.success('Class bill PDF downloaded.')
      }
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setPdfBusy(false)
      setPdfProgress('')
      setPdfWarning(null)
    }
  }, [issueDate, pdfPeriod, pdfClassId, toast])

  const handleGenerateBills = async () => {
    if (!pdfPeriod.academicYear.trim()) { toast.error('Choose an academic year.'); return }
    const selected = pdfClassId === '' ? classes : classes.filter((c) => String(c.id) === pdfClassId)
    if (selected.length === 0) { toast.error('No classes found. Create a class first.'); return }

    setPdfBusy(true)
    setPdfWarning(null)
    setPdfProgress('Loading class bills...')
    try {
      const prepared: PreparedClass[] = []
      for (const c of selected) {
        setPdfProgress(`Loading ${c.name}...`)
        const data = await getClassBillData(c.id, pdfPeriod.academicYear.trim(), pdfPeriod.term)
        const all = data.students ?? []
        prepared.push({
          data,
          bills: all.filter((s) => s.bill != null),
          skipped: all.filter((s) => s.bill == null),
        })
      }

      const skipped = prepared.flatMap((p) => p.skipped.map((s) => `${p.data.class_name}: ${s.full_name}`))
      if (skipped.length > 0) {
        setPdfWarning({ prepared, skipped })
        setPdfBusy(false)
        setPdfProgress('')
        return
      }

      await downloadPrepared(prepared)
    } catch (e) {
      toast.error(errorText(e))
      setPdfBusy(false)
      setPdfProgress('')
    }
  }

  const handleSave = async () => {
    if (!preview) return
    setSaving(true); let count = 0
    try {
      for (const row of preview) {
        const itemRows = row.items.map((f) => ({ fee_item_id: f.id, description: f.name, amount: Number(f.amount || 0) })) as Array<{ fee_item_id: number | null; description: string; amount: number }>
        if (row.arrears > 0) itemRows.push({ fee_item_id: null, description: 'Previous arrears brought forward', amount: row.arrears })
        await rpc('upsert_bill', { p_token: requireToken(), p_student_id: row.student.id, p_term: period.term, p_academic_year: period.academicYear, p_total: row.total, p_items: itemRows })
        count++
      }
      toast.success(`Saved ${count} bill${count === 1 ? '' : 's'}.`)
      const refreshed = await fetchAll(); setBills(refreshed.bills); setBalances(refreshed.balances)
    } catch (e) { toast.error(errorText(e)) } finally { setSaving(false) }
  }

  const buildStudentBill = async (student: Student, billId: number): Promise<BillPrintData> => {
    const items = (await rpc<any[]>('list_bill_items', { p_token: requireToken(), p_bill_id: billId })) as BillItem[]
    const paymentsTotal = Number(await rpc<number>('get_student_payments_total', { p_token: requireToken(), p_student_id: student.id }))
    const balance = Number(balances.find((b) => b.student_id === student.id)?.balance ?? 0)
    const arrears = items.filter((i) => i.fee_item_id === null).reduce((s, i) => s + Number(i.amount || 0), 0)
    const currentItems = items.filter((i) => i.fee_item_id !== null).map((i) => ({ description: i.description, amount: Number(i.amount || 0) }))
    return { settings, studentName: studentDisplayName(student), className: student.classes?.name ?? 'Unassigned', admissionNumber: student.admission_number, photoUrl: student.photo_url, term: period.term, academicYear: period.academicYear, items: currentItems, arrears, paymentsTotal, balance, dateIssued: new Date().toISOString().slice(0, 10) }
  }

  const handlePrintStudent = async (studentId: number) => {
    setPrinting(true)
    try {
      const bill = bills.find((b) => b.student_id === studentId)
      if (!bill) { toast.error('Save a bill for this student first.'); return }
      const student = students.find((s) => s.id === studentId)
      if (!student) { toast.error('Student not found.'); return }
      const data = await buildStudentBill(student, bill.id)
      printDocument(billHtml(data), A4_PAGE_CSS, `Bill - ${data.studentName}`)
    } catch (e) { toast.error(errorText(e)) } finally { setPrinting(false) }
  }

  const handlePrintClass = async () => {
    if (scope === '') { toast.error('Choose a class first.'); return }
    setPrinting(true)
    try {
      const classStudents = students.filter((s) => s.is_active && String(s.class_id) === scope)
      const pages: string[] = []
      for (const st of classStudents) {
        const bill = bills.find((b) => b.student_id === st.id)
        if (!bill) continue
        pages.push(billHtml(await buildStudentBill(st, bill.id)))
      }
      if (pages.length === 0) { toast.error('No saved bills for this class in the selected period.'); return }
      printDocument(pages.join(

), A4_PAGE_CSS, 'Class bills')
    } catch (e) { toast.error(errorText(e)) } finally { setPrinting(false) }
  }

  const handlePrintOwing = async () => {
    setPrinting(true)
    try {
      const rowsSource = owingScope === '' ? balances : balances.filter((b) => String(b.class_id) === owingScope)
      const rows: OwingRow[] = rowsSource.filter((b) => Number(b.balance) > 0).map((b) => ({ studentName: b.student_name, className: b.class_name ?? 'Unassigned', admissionNumber: b.admission_number, contact: '', balance: Number(b.balance || 0) }))
      const title = owingScope === '' ? 'Whole school' : classes.find((c) => String(c.id) === owingScope)?.name ?? 'Class'
      printDocument(owingListHtml(settings, title, rows), A4_PAGE_CSS, 'Owing list')
    } catch (e) { toast.error(errorText(e)) } finally { setPrinting(false) }
  }

  const initialLoading = loading && students.length === 0 && classes.length === 0

  return (
    <div>
      <PageHeader title="Bills" subtitle="Generate, save and print term bills." />
      <div className="panel">
        <div className="panel-heading"><div><span className="section-tag">Period & scope</span><h3>Build this term's bills</h3><p className="muted">Charges come from active fee items; arrears carry forward any unpaid balance from earlier.</p></div></div>
        <div className="row wrap" style={{ gap: 14, alignItems: 'flex-end' }}>
          <PeriodFilter value={period} onChange={setPeriod} idPrefix="bills" />
          <div className="field" style={{ minWidth: 180 }}><label htmlFor="bill-scope">Students</label><select id="bill-scope" value={scope} onChange={(e) => setScope(e.target.value)}><option value="">All students</option>{classes.map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}</select></div>
          <div className="spacer" />
          <button type="button" className="btn btn-primary" onClick={() => void handlePreview()} disabled={generating || loading}><Icon name="bill" size={16} /> {generating ? 'Generating…' : 'Preview generation'}</button>
          {isAdmin && <button type="button" className="btn btn-success" onClick={() => void handleSave()} disabled={!preview || saving || preview.length === 0}><Icon name="check" size={16} /> {saving ? 'Saving…' : 'Save bills'}</button>}
        </div>
      </div>

      <div className="panel" style={{ marginTop: 18 }}>
        <div className="panel-heading">
          <div>
            <span className="section-tag">Class bills (PDF)</span>
            <h3>Download class bill PDFs</h3>
            <p className="muted">One PDF per class, two bills on each A4 landscape page. "All classes" downloads a ZIP. Students without a saved bill for this term are skipped and listed before download.</p>
          </div>
        </div>
        <div className="row wrap" style={{ gap: 14, alignItems: 'flex-end' }}>
          <PeriodFilter value={pdfPeriod} onChange={setPdfPeriod} idPrefix="bill-pdf" />
          <div className="field" style={{ minWidth: 190 }}>
            <label htmlFor="bill-pdf-class">Class</label>
            <select id="bill-pdf-class" value={pdfClassId} onChange={(e) => setPdfClassId(e.target.value)}>
              <option value="">All classes</option>
              {classes.map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
            </select>
          </div>
          <div className="field" style={{ minWidth: 160 }}>
            <label htmlFor="bill-pdf-issue-date">Issue date</label>
            <input id="bill-pdf-issue-date" type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
          </div>
          <div className="spacer" />
          <button type="button" className="btn btn-primary" onClick={() => void handleGenerateBills()} disabled={pdfBusy || loading || classes.length === 0}>
            <Icon name="download" size={16} /> {pdfBusy ? 'Working…' : 'Generate PDF'}
          </button>
        </div>
        {pdfProgress && <div className="notice" style={{ marginTop: 14 }}>{pdfProgress}</div>}
      </div>

      {error && <div style={{ marginTop: 16 }}><ErrorBlock message={error} /></div>}
      {initialLoading ? <div style={{ marginTop: 18 }}><LoadingBlock /></div> : (
        <>
          {preview && (
            <>
              <div className="stats-grid" style={{ marginTop: 18 }}>
                <StatCard label="Students" value={summary.students} tone="blue" icon="students" />
                <StatCard label="Current charges" value={formatMoney(summary.charges, settings.currency_symbol)} tone="purple" icon="money" />
                <StatCard label="Arrears carried forward" value={formatMoney(summary.arrears, settings.currency_symbol)} tone="orange" icon="alert" />
                <StatCard label="Grand total" value={formatMoney(summary.total, settings.currency_symbol)} tone="green" icon="bill" />
              </div>
              <div className="panel" style={{ marginTop: 18 }}>
                <div className="panel-heading"><div><span className="section-tag">Preview</span><h3>Bills to be generated</h3><p className="muted">{summary.students} student{summary.students === 1 ? '' : 's'} · {period.term} · {period.academicYear}</p></div></div>
                {preview.length === 0 ? <EmptyState message="No students match this scope." /> : (
                  <div className="table-wrap"><table className="data-table stack-mobile"><thead><tr><th>Student</th><th>Class</th><th className="text-right">Charges</th><th className="text-right">Arrears</th><th className="text-right">Total</th></tr></thead><tbody>
                    {preview.map((row) => (<tr key={row.student.id}><td data-label="Student" className="cell-primary">{studentDisplayName(row.student)}</td><td data-label="Class">{row.student.classes?.name ?? 'Unassigned'}</td><td data-label="Charges" className="text-right">{formatMoney(row.charges, settings.currency_symbol)}</td><td data-label="Arrears" className="text-right">{formatMoney(row.arrears, settings.currency_symbol)}</td><td data-label="Total" className="text-right bold">{formatMoney(row.total, settings.currency_symbol)}</td></tr>))}
                  </tbody></table></div>
                )}
              </div>
            </>
          )}
          <div className="panel" style={{ marginTop: 18 }}>
            <div className="panel-heading"><div><span className="section-tag">Saved bills</span><h3>Bills on record</h3><p className="muted">{bills.length} bill{bills.length === 1 ? '' : 's'} for {period.term} · {period.academicYear}</p></div></div>
            {bills.length === 0 ? <EmptyState message="No bills saved for this period yet." /> : (
              <div className="table-wrap"><table className="data-table stack-mobile"><thead><tr><th>Student</th><th>Class</th><th className="text-right">Total billed</th><th></th></tr></thead><tbody>
                {bills.map((b) => {
                  const studentName = b.student_name || b.full_name || `Student #${b.student_id}`
                  const className = b.class_name ?? 'Unassigned'
                  return (<tr key={b.id}><td data-label="Student" className="cell-primary">{studentName}</td><td data-label="Class">{className}</td><td data-label="Total billed" className="text-right">{formatMoney(b.total_amount, settings.currency_symbol)}</td><td data-label="Actions"><div className="table-actions"><button type="button" className="btn btn-light" onClick={() => void handlePrintStudent(b.student_id)} disabled={printing}><Icon name="print" size={16} /> Print bill</button></div></td></tr>)
                })}
              </tbody></table></div>
            )}
          </div>
          <div className="panel" style={{ marginTop: 18 }}>
            <div className="panel-heading"><div><span className="section-tag">Print</span><h3>Print documents</h3><p className="muted">Class bills print one bill per page on A4.</p></div></div>
            <div className="row wrap" style={{ gap: 14, alignItems: 'flex-end' }}>
              <button type="button" className="btn btn-outline" onClick={() => void handlePrintClass()} disabled={printing || scope === ''}><Icon name="print" size={16} /> Print class bills</button>
              <div className="spacer" />
              <div className="field" style={{ minWidth: 180 }}><label htmlFor="owing-scope">Owing list scope</label><select id="owing-scope" value={owingScope} onChange={(e) => setOwingScope(e.target.value)}><option value="">Whole school</option>{classes.map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}</select></div>
              <button type="button" className="btn btn-outline" onClick={() => void handlePrintOwing()} disabled={printing}><Icon name="print" size={16} /> Print owing list</button>
            </div>
          </div>
        </>
      )}

      {pdfWarning && (
        <div className="modal-backdrop no-print" onClick={() => { if (!pdfBusy) setPdfWarning(null) }}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h3>Some students will be skipped</h3>
            <p>
              {pdfWarning.skipped.length} student{pdfWarning.skipped.length === 1 ? '' : 's'} have no saved bill for{' '}
              <strong>{pdfPeriod.term} — {pdfPeriod.academicYear}</strong>. They will not be included in the PDF{pdfWarning.prepared.length === 1 ? '' : 's'}.
            </p>
            <div style={{ maxHeight: 240, overflowY: 'auto', margin: '12px 0', padding: '10px 12px', border: '1px solid var(--border)', borderRadius: 10, background: 'var(--surface-muted)' }}>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {pdfWarning.skipped.map((name, index) => <li key={`${name}-${index}`}>{name}</li>)}
              </ul>
            </div>
            {pdfProgress && <p className="muted small" style={{ marginBottom: 10 }}>{pdfProgress}</p>}
            <div className="modal-actions">
              <button type="button" className="btn btn-light" onClick={() => setPdfWarning(null)} disabled={pdfBusy}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={() => void downloadPrepared(pdfWarning.prepared)} disabled={pdfBusy}>
                {pdfBusy ? 'Building…' : 'Continue and download'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
