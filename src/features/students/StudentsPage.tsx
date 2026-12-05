import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react'
import * as XLSX from 'xlsx'
import { useAuth } from '../../context/AuthContext'
import { useSettings } from '../../context/SettingsContext'
import { useToast } from '../../context/ToastContext'
import { supabase } from '../../lib/supabase'
import { extractStoragePath, requireToken, rpc } from '../../lib/api'
import { bulkImportLearners, getBalances, getClasses, getStudentsDetailed, nextAdmissionNumber, type BulkImportRow, type BulkImportResult } from '../../lib/data'
import type { ClassRow } from '../../lib/types'
import { formatMoney, todayISO } from '../../lib/format'
import { compressImage } from '../../lib/image'
import { Icon } from '../../shared/components/Icon'
import { StatCard } from '../../shared/components/StatCard'
import { ConfirmDialog } from '../../shared/components/ConfirmDialog'
import { EmptyState, ErrorBlock, LoadingBlock, PageHeader } from '../../shared/components/ui'
import { A4_PAGE_CSS, printDocument } from '../print/printEngine'
import { studentProfileHtml } from '../print/printers'
import { exportOwingCsv } from '../export/smsExport'

interface StudentRow {
  student_id: number
  admission_number: string
  student_name: string
  first_name: string
  last_name: string
  class_id: number | null
  class_name: string | null
  photo_url: string | null
  parent_id: number | null
  is_active: boolean
  total_billed: number
  total_paid: number
  balance: number
  date_enrolled: string
  parent_name: string
  parent_contact: string
}

type FilterStatus = 'all' | 'active' | 'inactive' | 'owing'

function validateGhanaPhone(raw: string): boolean {
  return /^0\d{9}$/.test(raw.trim())
}

export function StudentsPage() {
  const { staff } = useAuth()
  const { settings } = useSettings()
  const toast = useToast()
  const isAdmin = staff?.role === 'admin'

  const [rows, setRows] = useState<StudentRow[]>([])
  const [classes, setClasses] = useState<ClassRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [search, setSearch] = useState('')
  const [filterClassId, setFilterClassId] = useState('')
  const [filterStatus, setFilterStatus] = useState<FilterStatus>('all')

  const [editingId, setEditingId] = useState<number | null>(null)
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [classId, setClassId] = useState('')
  const [admissionNumber, setAdmissionNumber] = useState('')
  const [dateEnrolled, setDateEnrolled] = useState(todayISO())
  const [parentName, setParentName] = useState('')
  const [parentContact, setParentContact] = useState('')
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [photoPreview, setPhotoPreview] = useState<string | null>(null)
  const [existingPhotoUrl, setExistingPhotoUrl] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})

  const [confirmDeactivateId, setConfirmDeactivateId] = useState<number | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<StudentRow | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState('')

  // Bulk import
  const [importRows, setImportRows] = useState<BulkImportRow[]>([])
  const [importErrors, setImportErrors] = useState<Array<{ row: number; error: string; student_name?: string }>>([])
  const [importFileName, setImportFileName] = useState('')
  const [importing, setImporting] = useState(false)
  const [importResult, setImportResult] = useState<BulkImportResult | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [classList, studentList, balanceList] = await Promise.all([
        getClasses(true),
        getStudentsDetailed(),
        getBalances({ status: 'all' }),
      ])
      setClasses(classList)
      const balanceById = new Map(balanceList.map((b) => [b.student_id, b]))
      const merged: StudentRow[] = studentList.map((s) => {
        const b = balanceById.get(s.id)
        return {
          student_id: s.id,
          admission_number: s.admission_number,
          student_name: `${s.first_name} ${s.last_name}`.trim(),
          first_name: s.first_name,
          last_name: s.last_name,
          class_id: s.class_id,
          class_name: s.classes?.name ?? b?.class_name ?? null,
          photo_url: s.photo_url,
          parent_id: s.parent_id,
          is_active: s.is_active,
          total_billed: b?.total_billed ?? 0,
          total_paid: b?.total_paid ?? 0,
          balance: b?.balance ?? 0,
          date_enrolled: s.date_enrolled,
          parent_name: s.parents?.full_name ?? '',
          parent_contact: s.parents?.contact_number ?? '',
        }
      })
      setRows(merged)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load students.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    if (editingId == null && !admissionNumber) {
      nextAdmissionNumber().then(setAdmissionNumber).catch(() => setAdmissionNumber(''))
    }
  }, [editingId, admissionNumber])

  const resetForm = () => {
    setEditingId(null)
    setFirstName('')
    setLastName('')
    setClassId('')
    setAdmissionNumber('')
    setDateEnrolled(todayISO())
    setParentName('')
    setParentContact('')
    setPhotoFile(null)
    setPhotoPreview(null)
    setExistingPhotoUrl(null)
    setErrors({})
    nextAdmissionNumber().then(setAdmissionNumber).catch(() => {})
  }

  const startEdit = (id: number) => {
    const r = rows.find((x) => x.student_id === id)
    if (!r) return
    setEditingId(id)
    setFirstName(r.first_name)
    setLastName(r.last_name)
    setClassId(r.class_id ? String(r.class_id) : '')
    setAdmissionNumber(r.admission_number)
    setDateEnrolled(r.date_enrolled || todayISO())
    setParentName(r.parent_name)
    setParentContact(r.parent_contact)
    setPhotoFile(null)
    setPhotoPreview(null)
    setExistingPhotoUrl(r.photo_url)
    setErrors({})
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const downloadTemplate = () => {
    const learners = [
      ['first_name', 'last_name', 'class_name', 'parent_name', 'parent_contact', 'admission_number', 'date_enrolled'],
      ['Ama', 'Mensah', 'Creche', 'Kofi Mensah', '0241234567', '', todayISO()],
      ['', '', '', '', '', '', ''],
      ['', '', '', '', '', '', ''],
      ['', '', '', '', '', '', ''],
    ]
    const ws = XLSX.utils.aoa_to_sheet(learners)
    ws['!cols'] = [{ wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 22 }, { wch: 16 }, { wch: 18 }, { wch: 14 }]
    const classesSheet = XLSX.utils.aoa_to_sheet([['class_name'], ...classes.filter((c) => c.is_active).map((c) => [c.name])])
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Learners')
    XLSX.utils.book_append_sheet(wb, classesSheet, 'Classes')
    XLSX.writeFile(wb, 'learners-import-template.xlsx')
  }

  const normalizePhone = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, '')
  const normalizeDate = (v: unknown) => {
    if (v == null || v === '') return todayISO()
    if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10)
    if (typeof v === 'number') {
      const d = XLSX.SSF.parse_date_code(v)
      if (d) return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`
    }
    const s = String(v).trim()
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
    const parsed = new Date(s)
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10)
    return s
  }

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setImportFileName(file.name)
    setImportResult(null)
    setImportErrors([])
    try {
      const ext = file.name.toLowerCase()
      if (!ext.endsWith('.xlsx') && !ext.endsWith('.csv')) throw new Error('Please select a .xlsx or .csv file.')
      if (file.size > 5 * 1024 * 1024) throw new Error('File is too large (max 5 MB).')
      const data = await file.arrayBuffer()
      const wb = XLSX.read(data, { type: 'array', cellDates: true })
      const ws = wb.Sheets['Learners'] || wb.Sheets[wb.SheetNames[0]]
      const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' })
      if (raw.length > 500) throw new Error('Import limit is 500 rows per upload.')
      const classNames = new Set(classes.filter((c) => c.is_active).map((c) => c.name.trim().toLowerCase()))
      const existingAdmissions = new Set(rows.map((r) => r.admission_number.trim().toLowerCase()))
      const seenAdmissions = new Set<string>()
      const parsed: BulkImportRow[] = []
      const errs: Array<{ row: number; error: string; student_name?: string }> = []
      raw.forEach((r, i) => {
        const rowNum = i + 2 // header is row 1
        const first_name = String(r.first_name ?? '').trim()
        const last_name = String(r.last_name ?? '').trim()
        const class_name = String(r.class_name ?? '').trim()
        const parent_name = String(r.parent_name ?? '').trim()
        const parent_contact = normalizePhone(r.parent_contact)
        const admission_number = String(r.admission_number ?? '').trim()
        const date_enrolled = normalizeDate(r.date_enrolled)
        const name = `${first_name} ${last_name}`.trim() || '(no name)'
        const isBlank = !first_name && !last_name && !class_name && !parent_name && !parent_contact && !admission_number && String(r.date_enrolled ?? '').trim() === ''
        if (isBlank) return
        let err = ''
        if (!first_name) err = 'First name is required.'
        else if (!last_name) err = 'Last name is required.'
        else if (!class_name) err = 'Class is required.'
        else if (!classNames.has(class_name.toLowerCase())) err = `Class "${class_name}" was not found (must match an active class).`
        else if (!parent_name) err = 'Parent/guardian name is required.'
        else if (!/^0\d{9}$/.test(parent_contact)) err = 'Parent contact must be 10 digits starting with 0.'
        else if (admission_number && existingAdmissions.has(admission_number.toLowerCase())) err = 'Admission number already exists.'
        else if (admission_number && seenAdmissions.has(admission_number.toLowerCase())) err = 'Duplicate admission number in file.'
        else if (!/^\d{4}-\d{2}-\d{2}$/.test(date_enrolled)) err = 'Date enrolled is invalid (use YYYY-MM-DD).'
        if (err) { errs.push({ row: rowNum, error: err, student_name: name }); return }
        if (admission_number) seenAdmissions.add(admission_number.toLowerCase())
        parsed.push({ first_name, last_name, class_name, parent_name, parent_contact, admission_number: admission_number || undefined, date_enrolled })
      })
      setImportRows(parsed)
      setImportErrors(errs)
      if (parsed.length === 0 && errs.length === 0) toast.error('No learner rows found in the file.')
    } catch (err) {
      setImportRows([])
      setImportErrors([])
      toast.error(err instanceof Error ? err.message : 'Could not read the file.')
    } finally {
      e.target.value = ''
    }
  }

  const runImport = async () => {
    if (importRows.length === 0) { toast.error('No valid rows to import.'); return }
    setImporting(true)
    setImportResult(null)
    try {
      const result = await bulkImportLearners(importRows)
      setImportResult(result)
      if (result.imported > 0) {
        toast.success(`Imported ${result.imported} learner(s).`)
        setImportRows([])
        setImportFileName('')
        await load()
      } else {
        toast.error('No learners were imported.')
      }
      if (result.errors?.length) {
        setImportErrors((prev) => [...prev, ...result.errors.map((er) => ({ row: er.row, error: er.error, student_name: er.student_name }))])
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not import learners.')
    } finally {
      setImporting(false)
    }
  }

  const handlePhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { toast.error('Please choose a JPG, PNG, or WEBP image.'); e.target.value = ''; return }
    if (file.size > 5 * 1024 * 1024) { toast.error('Image is too large. Maximum size is 5 MB.'); e.target.value = ''; return }
    try {
      const { blob, dataUrl } = await compressImage(file)
      const compressed = new File([blob], 'photo.jpg', { type: 'image/jpeg' })
      setPhotoFile(compressed)
      setPhotoPreview(dataUrl)
    } catch {
      toast.error('Could not read that image.')
    }
  }

  const validate = (): boolean => {
    const next: Record<string, string> = {}
    if (!firstName.trim()) next.firstName = 'First name is required.'
    if (!lastName.trim()) next.lastName = 'Last name is required.'
    if (!classId) next.classId = 'Select a class.'
    if (!admissionNumber.trim()) next.admissionNumber = 'Admission number is required.'
    if (!parentName.trim()) next.parentName = 'Parent/guardian name is required.'
    if (!parentContact.trim()) next.parentContact = 'Parent contact number is required.'
    else if (!validateGhanaPhone(parentContact)) next.parentContact = 'Enter a 10-digit number starting with 0.'
    setErrors(next)
    return Object.keys(next).length === 0
  }

  const handleSave = async (e: FormEvent) => {
    e.preventDefault()
    if (!isAdmin) { toast.error('Only an administrator can save students.'); return }
    if (!validate()) return
    setSaving(true)
    try {
      const token = requireToken()
      let photoUrl: string | null | undefined = undefined
      if (photoFile) {
        const path = `students/${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`
        const { error: uploadError } = await supabase.storage.from('student-photos').upload(path, photoFile, { contentType: 'image/jpeg', upsert: true })
        if (uploadError) throw uploadError
        const { data } = supabase.storage.from('student-photos').getPublicUrl(path)
        photoUrl = data.publicUrl
        // best-effort remove old photo when replacing
        if (existingPhotoUrl) {
          const oldPath = extractStoragePath(existingPhotoUrl, 'student-photos')
          if (oldPath) { try { await rpc('admin_delete_storage_object', { p_token: token, p_bucket: 'student-photos', p_object_path: oldPath }) } catch { /* ignore */ } }
        }
      }

      await rpc('save_student', {
        p_token: token,
        p_student_id: editingId,
        p_first_name: firstName.trim(),
        p_last_name: lastName.trim(),
        p_class_id: Number(classId),
        p_admission_number: admissionNumber.trim(),
        p_date_enrolled: dateEnrolled || null,
        p_parent_name: parentName.trim(),
        p_parent_contact: parentContact.trim(),
        p_photo_url: photoUrl ?? null,
        p_is_active: editingId == null ? true : (rows.find((r) => r.student_id === editingId)?.is_active ?? true),
      })
      toast.success(editingId == null ? 'Student added.' : 'Student updated.')
      resetForm()
      await load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save the student.')
    } finally { setSaving(false) }
  }

  const setActive = async (studentId: number, active: boolean) => {
    try {
      const token = requireToken()
      await rpc('set_student_active', { p_token: token, p_student_id: studentId, p_active: active })
      toast.success(active ? 'Student reactivated.' : 'Student deactivated.')
      await load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update the student.')
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    if (deleteConfirm.trim() !== deleteTarget.admission_number) { toast.error('Admission number does not match.'); return }
    try {
      const token = requireToken()
      // remove photo (best effort) via admin function
      if (deleteTarget.photo_url) {
        const path = extractStoragePath(deleteTarget.photo_url, 'student-photos')
        if (path) { try { await rpc('admin_delete_storage_object', { p_token: token, p_bucket: 'student-photos', p_object_path: path }) } catch { /* ignore */ } }
      }
      await rpc('delete_student', { p_token: token, p_student_id: deleteTarget.student_id })
      toast.success('Student deleted.')
      setDeleteTarget(null)
      setDeleteConfirm('')
      await load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete the student.')
    }
  }

  const printProfile = (row: StudentRow) => {
    printDocument(
      studentProfileHtml({
        settings,
        studentName: row.student_name,
        className: row.class_name ?? '',
        admissionNumber: row.admission_number,
        photoUrl: row.photo_url,
        dateEnrolled: row.date_enrolled,
        parentName: row.parent_name,
        parentContact: row.parent_contact,
        totalBilled: row.total_billed,
        totalPaid: row.total_paid,
        balance: row.balance,
      }),
      A4_PAGE_CSS,
      'Student Profile'
    )
  }

  const handleExport = async () => {
    try {
      await exportOwingCsv({ settings, scope: 'owing', classId: filterClassId ? Number(filterClassId) : null })
      toast.success('CSV exported.')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not export the CSV.')
    }
  }

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return rows.filter((r) => {
      if (term && !(r.student_name.toLowerCase().includes(term) || r.admission_number.toLowerCase().includes(term))) return false
      if (filterClassId && String(r.class_id) !== filterClassId) return false
      if (filterStatus === 'active' && !r.is_active) return false
      if (filterStatus === 'inactive' && r.is_active) return false
      if (filterStatus === 'owing' && !(r.balance > 0.009)) return false
      return true
    })
  }, [rows, search, filterClassId, filterStatus])

  const totalStudents = rows.length
  const activeStudents = rows.filter((r) => r.is_active).length
  const owingStudents = rows.filter((r) => r.balance > 0.009).length
  const totalOutstanding = rows.reduce((sum, r) => sum + (r.balance > 0.009 ? r.balance : 0), 0)

  const formPanel = (
    <div className="panel">
      <div className="panel-heading">
        <div>
          <h3>{editingId == null ? 'New Student' : 'Edit student'}</h3>
          <p className="muted">{editingId == null ? 'Add a student and link a parent.' : 'Update this student record.'}</p>
        </div>
        {editingId != null && <span className="section-tag">Editing</span>}
      </div>

      <form onSubmit={handleSave}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="first_name">First name</label>
            <input id="first_name" className={errors.firstName ? 'input-error' : undefined} value={firstName} onChange={(e) => setFirstName(e.target.value)} />
            {errors.firstName && <span className="field-error">{errors.firstName}</span>}
          </div>
          <div className="field">
            <label htmlFor="last_name">Last name</label>
            <input id="last_name" className={errors.lastName ? 'input-error' : undefined} value={lastName} onChange={(e) => setLastName(e.target.value)} />
            {errors.lastName && <span className="field-error">{errors.lastName}</span>}
          </div>
          <div className="field">
            <label htmlFor="class">Class</label>
            <select id="class" className={errors.classId ? 'input-error' : undefined} value={classId} onChange={(e) => setClassId(e.target.value)}>
              <option value="">Select class</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {errors.classId && <span className="field-error">{errors.classId}</span>}
          </div>
          <div className="field">
            <label htmlFor="admission">Admission number</label>
            <input id="admission" className={errors.admissionNumber ? 'input-error' : undefined} value={admissionNumber} onChange={(e) => setAdmissionNumber(e.target.value)} />
            {errors.admissionNumber && <span className="field-error">{errors.admissionNumber}</span>}
          </div>
          <div className="field">
            <label htmlFor="date_enrolled">Date enrolled</label>
            <input id="date_enrolled" type="date" value={dateEnrolled} onChange={(e) => setDateEnrolled(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="parent_name">Parent / guardian name</label>
            <input id="parent_name" className={errors.parentName ? 'input-error' : undefined} value={parentName} onChange={(e) => setParentName(e.target.value)} />
            {errors.parentName && <span className="field-error">{errors.parentName}</span>}
          </div>
          <div className="field">
            <label htmlFor="parent_contact">Parent contact number</label>
            <input id="parent_contact" inputMode="numeric" maxLength={10} className={errors.parentContact ? 'input-error' : undefined} value={parentContact} onChange={(e) => setParentContact(e.target.value)} />
            {errors.parentContact && <span className="field-error">{errors.parentContact}</span>}
          </div>
          <div className="field full">
            <label htmlFor="photo">Photo</label>
            <input id="photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhoto} />
            {(photoPreview || existingPhotoUrl) && <img className="thumb thumb-lg" src={photoPreview || existingPhotoUrl || ''} alt="Student preview" style={{ marginTop: 8 }} />}
          </div>
        </div>

        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={saving}>
            <Icon name={editingId == null ? 'plus' : 'check'} size={18} />
            {saving ? 'Saving...' : editingId == null ? 'Save student' : 'Update student'}
          </button>
          <button type="button" className="btn btn-light" onClick={resetForm} disabled={saving}>Cancel editing</button>
        </div>
      </form>
    </div>
  )

  const importPanel = isAdmin ? (
    <div className="panel">
      <div className="panel-heading">
        <div>
          <h3>Bulk import learners</h3>
          <p className="muted">Download the Excel template, fill it in, then upload it. Only valid rows are imported.</p>
        </div>
      </div>
      <div className="row wrap" style={{ gap: 10, marginBottom: 12 }}>
        <button type="button" className="btn btn-light" onClick={downloadTemplate}><Icon name="download" size={16} /> Download import template</button>
        <label className="btn btn-outline" style={{ cursor: 'pointer' }}>
          <Icon name="upload" size={16} /> Import learners from Excel
          <input type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" onChange={handleImportFile} style={{ display: 'none' }} />
        </label>
        {importFileName && <span className="muted small">File: {importFileName}</span>}
      </div>
      {(importRows.length > 0 || importErrors.length > 0) && (
        <div className="stack" style={{ gap: 10 }}>
          <div className="row wrap" style={{ gap: 10 }}>
            <span className="pill pill-green">Ready to import: {importRows.length}</span>
            <span className={`pill ${importErrors.length ? 'pill-red' : 'pill-gray'}`}>Rows with errors: {importErrors.length}</span>
            {importRows.length > 0 && <button type="button" className="btn btn-primary" onClick={runImport} disabled={importing}>{importing ? 'Importing…' : `Import ${importRows.length} learner(s)`}</button>}
          </div>
          {importRows.length > 0 && (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>First name</th><th>Last name</th><th>Class</th><th>Parent</th><th>Contact</th><th>Admission No.</th><th>Date enrolled</th></tr></thead>
                <tbody>{importRows.slice(0, 20).map((r, i) => (<tr key={i}><td>{r.first_name}</td><td>{r.last_name}</td><td>{r.class_name}</td><td>{r.parent_name}</td><td>{r.parent_contact}</td><td>{r.admission_number || '(auto)'}</td><td>{r.date_enrolled}</td></tr>))}</tbody>
              </table>
              {importRows.length > 20 && <p className="muted small" style={{ marginTop: 8 }}>Showing first 20 of {importRows.length} valid rows.</p>}
            </div>
          )}
          {importErrors.length > 0 && (
            <div className="notice notice-red">
              <strong>Rows with errors (not imported)</strong>
              <ul style={{ margin: '8px 0 0 18px' }}>
                {importErrors.slice(0, 30).map((er, i) => <li key={i}>Row {er.row}{er.student_name ? ` (${er.student_name})` : ''}: {er.error}</li>)}
              </ul>
              {importErrors.length > 30 && <p className="small">Showing first 30 errors.</p>}
            </div>
          )}
          {importResult && <p className="muted small">Last import: {importResult.imported} imported, {importResult.skipped} skipped.</p>}
        </div>
      )}
    </div>
  ) : null

  const listPanel = (
    <div className="stack">
      <div className="stats-grid">
        <StatCard label="Total students" value={totalStudents} icon="students" tone="blue" />
        <StatCard label="Active" value={activeStudents} icon="check" tone="green" />
        <StatCard label="Owing" value={owingStudents} icon="alert" tone="orange" />
        <StatCard label="Total outstanding" value={formatMoney(totalOutstanding, settings.currency_symbol)} icon="money" tone="purple" />
      </div>

      <div className="panel">
        <div className="panel-heading">
          <div>
            <h3>Student list</h3>
            <p className="muted">{filtered.length} shown</p>
          </div>
          {isAdmin && (
            <button type="button" className="btn btn-light" onClick={handleExport}>
              <Icon name="download" size={18} /> Export owing (CSV)
            </button>
          )}
        </div>

        <div className="table-filters">
          <div className="field" style={{ minWidth: 220 }}>
            <label htmlFor="student-search">Search</label>
            <input id="student-search" placeholder="Name or admission number" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="filter-class">Class</label>
            <select id="filter-class" value={filterClassId} onChange={(e) => setFilterClassId(e.target.value)}>
              <option value="">All classes</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="filter-status">Status</label>
            <select id="filter-status" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value as FilterStatus)}>
              <option value="all">All</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="owing">Owing</option>
            </select>
          </div>
        </div>

        {loading ? (
          <LoadingBlock label="Loading students..." />
        ) : error ? (
          <ErrorBlock message={error} />
        ) : filtered.length === 0 ? (
          <EmptyState message="No students match the current filters." />
        ) : (
          <div className="table-wrap">
            <table className="data-table stack-mobile">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Class</th>
                  <th>Admission No.</th>
                  <th>Parent</th>
                  <th>Contact</th>
                  <th className="text-right">Balance</th>
                  <th>Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.student_id}>
                    <td className="cell-primary" data-label="Student">
                      <div className="row" style={{ gap: 10 }}>
                        {r.photo_url ? <img className="thumb" src={r.photo_url} alt="" /> : <div className="thumb">{r.first_name.charAt(0)}</div>}
                        <span>{r.student_name}</span>
                      </div>
                    </td>
                    <td data-label="Class">{r.class_name ?? '-'}</td>
                    <td data-label="Admission No.">{r.admission_number}</td>
                    <td data-label="Parent">{r.parent_name || '-'}</td>
                    <td data-label="Contact">{r.parent_contact || '-'}</td>
                    <td className="text-right" data-label="Balance" style={{ color: r.balance > 0.009 ? 'var(--red)' : 'inherit', fontWeight: r.balance > 0.009 ? 700 : 400 }}>
                      {formatMoney(r.balance, settings.currency_symbol)}
                    </td>
                    <td data-label="Status"><span className={`badge ${r.is_active ? 'badge-active' : 'badge-inactive'}`}>{r.is_active ? 'Active' : 'Inactive'}</span></td>
                    <td data-label="Actions">
                      <div className="table-actions">
                        <button type="button" className="btn btn-light btn-icon" title="Print profile" onClick={() => printProfile(r)}><Icon name="print" size={16} /></button>
                        {isAdmin && <button type="button" className="btn btn-light btn-icon" title="Edit" onClick={() => startEdit(r.student_id)}><Icon name="edit" size={16} /></button>}
                        {isAdmin && (
                          <button type="button" className={`btn btn-icon ${r.is_active ? 'btn-light' : 'btn-outline'}`} title={r.is_active ? 'Deactivate' : 'Reactivate'} onClick={() => r.is_active ? setConfirmDeactivateId(r.student_id) : void setActive(r.student_id, true)}>
                            <Icon name={r.is_active ? 'close' : 'check'} size={16} />
                          </button>
                        )}
                        {isAdmin && <button type="button" className="btn btn-danger btn-icon" title="Delete" onClick={() => { setDeleteTarget(r); setDeleteConfirm('') }}><Icon name="trash" size={16} /></button>}
                      </div>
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

  return (
    <>
      <PageHeader title="Students" subtitle="Enrolment, records and balances." />
      {isAdmin ? formPanel : null}
      {importPanel}
      {listPanel}

      {confirmDeactivateId != null && (
        <ConfirmDialog
          title="Deactivate student"
          message="This student will be marked inactive. You can reactivate them later."
          confirmLabel="Deactivate"
          danger
          onConfirm={() => { const id = confirmDeactivateId; setConfirmDeactivateId(null); void setActive(id, false) }}
          onCancel={() => setConfirmDeactivateId(null)}
        />
      )}

      {deleteTarget && (
        <div className="modal-backdrop no-print" onClick={() => setDeleteTarget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h3>Delete student</h3>
            <p>
              This will permanently delete <strong>{deleteTarget.student_name}</strong> and remove their bills, payments and receipts. This cannot be undone.
            </p>
            <p className="small muted" style={{ marginBottom: 10 }}>To confirm, type the admission number: <strong>{deleteTarget.admission_number}</strong></p>
            <input value={deleteConfirm} onChange={(e) => setDeleteConfirm(e.target.value)} placeholder="Admission number" />
            <div className="modal-actions">
              <button type="button" className="btn btn-light" onClick={() => setDeleteTarget(null)}>Cancel</button>
              <button type="button" className="btn btn-danger" onClick={handleDelete} disabled={deleteConfirm.trim() !== deleteTarget.admission_number}>Delete student</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
