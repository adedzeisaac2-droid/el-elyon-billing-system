import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react'
import * as XLSX from 'xlsx'
import { useAuth } from '../../context/AuthContext'
import { useSettings } from '../../context/SettingsContext'
import { useToast } from '../../context/ToastContext'
import { supabase } from '../../lib/supabase'
import { extractStoragePath, requireToken, rpc } from '../../lib/api'
import { bulkImportLearners, getBalances, getClassMap, getStudentsDetailed, nextAdmissionNumber, type BulkImportRow } from '../../lib/data'
import type { ClassMapRow } from '../../lib/types'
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
  class_id: number | null
  class_name: string | null
  photo_url: string | null
  is_active: boolean
  total_billed: number
  total_paid: number
  balance: number
  date_enrolled: string
  parent_name: string
  parent_contact: string
}

type FilterStatus = 'all' | 'active' | 'inactive' | 'owing'

function validateGhanaPhone(raw: string): boolean { return /^0\d{9}$/.test(raw.trim()) }
function normalizeName(v: string): string { return v.trim().replace(/\s+/g, ' ') }
function hasTwoNames(v: string): boolean { return normalizeName(v).split(' ').filter(Boolean).length >= 2 }

interface ImportPreviewRow extends BulkImportRow {
  sourceRow: number
  error?: string
}

interface ImportSummary {
  rows: number
  imported: number
  skipped: number
  errors: Array<{ row: number; error: string; student_name?: string }>
}

export function StudentsPage() {
  const { staff } = useAuth()
  const { settings } = useSettings()
  const toast = useToast()
  const isAdmin = staff?.role === 'admin'

  const [rows, setRows] = useState<StudentRow[]>([])
  const [classes, setClasses] = useState<ClassMapRow[]>([]) // active classes for pickers/import
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [search, setSearch] = useState('')
  const [filterClassId, setFilterClassId] = useState('')
  const [filterStatus, setFilterStatus] = useState<FilterStatus>('all')

  const [editingId, setEditingId] = useState<number | null>(null)
  const [fullName, setFullName] = useState('')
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
  const [previewRows, setPreviewRows] = useState<ImportPreviewRow[]>([])
  const [importFileName, setImportFileName] = useState('')
  const [importing, setImporting] = useState(false)
  const [importResult, setImportResult] = useState<ImportSummary | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [classList, studentList, balanceList] = await Promise.all([
        getClassMap(),
        getStudentsDetailed(),
        getBalances({ status: 'all' }),
      ])
      setClasses(classList)
      const balanceById = new Map(balanceList.map((b) => [b.student_id, b]))
      const merged: StudentRow[] = studentList.map((s: any) => {
        const b = balanceById.get(s.id)
        const name = (s.full_name || `${s.first_name ?? ''} ${s.last_name ?? ''}`).trim()
        return {
          student_id: s.id,
          admission_number: s.admission_number,
          student_name: name,
          class_id: s.class_id,
          class_name: s.classes?.name ?? b?.class_name ?? s.class_name ?? null,
          photo_url: s.photo_url,
          is_active: s.is_active,
          total_billed: b?.total_billed ?? 0,
          total_paid: b?.total_paid ?? 0,
          balance: b?.balance ?? 0,
          date_enrolled: s.date_enrolled,
          parent_name: s.parents?.full_name ?? s.parent_name ?? '',
          parent_contact: s.parents?.contact_number ?? s.parent_contact ?? '',
        }
      }).sort((a, b) => a.student_name.localeCompare(b.student_name, undefined, { sensitivity: 'base' }))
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
    setFullName('')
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
    setFullName(r.student_name)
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

  const downloadTemplate = async () => {
    const active = classes
    try {
      const { default: ExcelJS } = await import('exceljs')
      const workbook = new ExcelJS.Workbook()
      const learners = workbook.addWorksheet('Learners')
      learners.columns = [
        { header: 'full_name', key: 'full_name', width: 28 },
        { header: 'class', key: 'class', width: 16 },
        { header: 'admission_number', key: 'admission_number', width: 20 },
        { header: 'date_enrolled', key: 'date_enrolled', width: 16, style: { numFmt: 'yyyy-mm-dd' } },
        { header: 'parent_name', key: 'parent_name', width: 24 },
        { header: 'parent_contact', key: 'parent_contact', width: 18, style: { numFmt: '@' } },
      ]
      const example = learners.addRow({
        full_name: 'EXAMPLE Ama Serwaa Mensah',
        class: active[0]?.name ?? '',
        admission_number: '',
        date_enrolled: new Date(`${todayISO()}T00:00:00`),
        parent_name: 'Kofi Mensah',
        parent_contact: '0241234567',
      })
      example.getCell('full_name').font = { italic: true, color: { argb: 'FF777777' } }
      for (let row = 3; row <= 500; row++) learners.getCell(row, 6).numFmt = '@'

      const helper = workbook.addWorksheet('_ClassList')
      helper.getCell('A1').value = 'class_name'
      active.forEach((classRow, index) => { helper.getCell(index + 2, 1).value = classRow.name })
      helper.state = 'veryHidden'
      const classRangeEnd = Math.max(2, active.length + 1)
      workbook.definedNames.add(`'_ClassList'!$A$2:$A$${classRangeEnd}`, 'ActiveClassNames')
      for (let row = 2; row <= 500; row++) {
        learners.getCell(row, 2).dataValidation = {
          type: 'list',
          allowBlank: true,
          formulae: ['ActiveClassNames'],
          showErrorMessage: true,
          errorTitle: 'Choose an active class',
          error: 'Choose a class from the active class list.',
        }
      }

      const reference = workbook.addWorksheet('Classes (reference only)')
      reference.mergeCells('A1:B1')
      reference.getCell('A1').value = 'Classes are added on the Classes page of the portal. This sheet is for reference only and is not imported.'
      reference.getCell('A1').alignment = { wrapText: true }
      reference.getRow(1).height = 32
      reference.addRow(['Class name', 'Order'])
      active.forEach((classRow) => reference.addRow([classRow.name, classRow.sort_order]))
      reference.columns = [{ width: 72 }, { width: 12 }]
      await reference.protect('', { selectLockedCells: true, selectUnlockedCells: true })

      const buffer = await workbook.xlsx.writeBuffer()
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'learners-import-template.xlsx'
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create the Excel template.')
    }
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
    setImportRows([])
    setPreviewRows([])
    try {
      const ext = file.name.toLowerCase()
      if (!ext.endsWith('.xlsx') && !ext.endsWith('.csv')) throw new Error('Please select a .xlsx or .csv file.')
      if (file.size > 5 * 1024 * 1024) throw new Error('File is too large (max 5 MB).')
      const data = await file.arrayBuffer()
      const wb = XLSX.read(data, { type: 'array', cellDates: true })
      const ws = wb.Sheets['Learners'] || wb.Sheets[wb.SheetNames[0]]
      const headerRows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', blankrows: true })
      const cols = (headerRows[0] ?? []).map((value) => String(value).toLowerCase().trim())
      if (cols.includes('first_name') || cols.includes('last_name')) {
        throw new Error('This template is out of date. Download a new template and use the full_name column.')
      }
      if (!cols.includes('full_name')) throw new Error('The file must include a full_name column.')
      const raw = headerRows.slice(1).map((cells) =>
        Object.fromEntries(cols.map((column, index) => [column, cells[index] ?? '']))
      )
      if (raw.filter((row) => Object.values(row).some((value) => String(value).trim() !== '')).length > 500) {
        throw new Error('Import limit is 500 rows per upload.')
      }

      const classNames = new Set(classes.map((c) => c.name.trim().toLowerCase()))
      const existingAdmissions = new Set(rows.map((r) => r.admission_number.trim().toLowerCase()))
      const seenAdmissions = new Set<string>()
      const parsed: BulkImportRow[] = []
      const preview: ImportPreviewRow[] = []

      raw.forEach((r, i) => {
        const sourceRow = i + 2
        const full_name = normalizeName(String(r.full_name ?? ''))
        const class_name = String(r.class ?? r.class_name ?? '').trim()
        const parent_name = String(r.parent_name ?? '').trim()
        const parent_contact = normalizePhone(r.parent_contact)
        const admission_number = String(r.admission_number ?? '').trim()
        const date_enrolled = normalizeDate(r.date_enrolled)

        const isExample = /^example\s+/i.test(full_name)
        const isBlank = !full_name && !class_name && !parent_name && !parent_contact && !admission_number && String(r.date_enrolled ?? '').trim() === ''
        if (isBlank || isExample) return

        let err = ''
        if (!hasTwoNames(full_name)) err = 'Full name must have at least two names.'
        else if (!class_name) err = 'Class is required.'
        else if (!classNames.has(class_name.toLowerCase())) err = `Class '${class_name}' does not exist. Ask the admin to add it on the Classes page first.`
        else if (!parent_name) err = 'Parent/guardian name is required.'
        else if (!/^0\d{9}$/.test(parent_contact)) err = 'Parent contact must be 10 digits starting with 0.'
        else if (admission_number && existingAdmissions.has(admission_number.toLowerCase())) err = 'Admission number already exists.'
        else if (admission_number && seenAdmissions.has(admission_number.toLowerCase())) err = 'Duplicate admission number in file.'
        else {
          const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(date_enrolled) ? new Date(`${date_enrolled}T00:00:00Z`) : null
          if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date_enrolled) {
            err = 'Date enrolled is invalid (use YYYY-MM-DD).'
          }
        }
        const previewRow: ImportPreviewRow = {
          sourceRow,
          full_name,
          class_name,
          parent_name,
          parent_contact,
          admission_number: admission_number || undefined,
          date_enrolled,
          ...(err ? { error: err } : {}),
        }
        preview.push(previewRow)
        if (!err) {
          if (admission_number) seenAdmissions.add(admission_number.toLowerCase())
          parsed.push({ full_name, class_name, parent_name, parent_contact, admission_number: admission_number || undefined, date_enrolled })
        }
      })
      setImportRows(parsed)
      setPreviewRows(preview)
      if (preview.length === 0) toast.error('No learner rows found in the file.')
    } catch (err) {
      setImportRows([])
      setPreviewRows([])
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
      const validPreviewRows = previewRows.filter((row) => !row.error)
      const serverErrors = result.errors?.map((rowError) => ({
        row: validPreviewRows[rowError.row - 1]?.sourceRow ?? rowError.row + 1,
        error: rowError.error,
        student_name: rowError.student_name,
      })) ?? []
      const serverErrorByRow = new Map(serverErrors.map((rowError) => [rowError.row, rowError]))
      setPreviewRows((previous) => previous.map((row) => {
        const serverError = serverErrorByRow.get(row.sourceRow)
        return serverError ? { ...row, error: serverError.error } : row
      }))
      const localSkipped = previewRows.filter((row) => row.error).length
      setImportResult({
        rows: previewRows.length,
        imported: result.imported,
        skipped: localSkipped + result.skipped,
        errors: [
          ...previewRows.filter((row) => row.error).map((row) => ({
            row: row.sourceRow,
            error: row.error ?? '',
            student_name: row.full_name || '(no name)',
          })),
          ...serverErrors,
        ],
      })
      setImportRows([])
      if (result.imported > 0) {
        toast.success(`Imported ${result.imported} learner(s).`)
        await load()
      } else {
        toast.error('No learners were imported.')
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
    const name = normalizeName(fullName)
    if (!name) next.fullName = 'Full name is required.'
    else if (!hasTwoNames(name)) next.fullName = 'Enter at least two names, for example Ama Serwaa Mensah.'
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

      await rpc('save_student_full', {
        p_token: token,
        p_student_id: editingId,
        p_full_name: normalizeName(fullName),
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
          <div className="field full">
            <label htmlFor="full_name">Full name</label>
            <input id="full_name" className={errors.fullName ? 'input-error' : undefined} value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="e.g. Ama Serwaa Mensah" />
            <small className="muted">Enter the full name, for example Ama Serwaa Mensah.</small>
            {errors.fullName && <span className="field-error">{errors.fullName}</span>}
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
          <p className="muted">Download the Excel template, fill it in, then upload it. Only valid rows are imported. Classes are not created by import.</p>
        </div>
      </div>
      <div className="row wrap" style={{ gap: 10, marginBottom: 12 }}>
        <button type="button" className="btn btn-light" onClick={downloadTemplate}><Icon name="download" size={16} /> Download import template</button>
        <label className="btn btn-outline" style={{ cursor: 'pointer' }}>
          <Icon name="upload" size={16} /> Import learners (.xlsx or .csv)
          <input type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" onChange={handleImportFile} style={{ display: 'none' }} />
        </label>
        {importFileName && <span className="muted small">File: {importFileName}</span>}
      </div>
      {previewRows.length > 0 && (
        <div className="stack" style={{ gap: 10 }}>
          <div className="row wrap" style={{ gap: 10 }}>
            <span className="pill pill-gray">Rows: {importResult?.rows ?? previewRows.length}</span>
            <span className="pill pill-green">Imported: {importResult?.imported ?? 0}</span>
            <span className={`pill ${(importResult?.skipped ?? previewRows.filter((row) => row.error).length) ? 'pill-red' : 'pill-gray'}`}>
              Skipped: {importResult?.skipped ?? previewRows.filter((row) => row.error).length}
            </span>
            {importRows.length > 0 && <button type="button" className="btn btn-primary" onClick={runImport} disabled={importing}>{importing ? 'Importing…' : `Import ${importRows.length} learner(s)`}</button>}
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Row</th><th>Full name</th><th>Class</th><th>Parent</th><th>Contact</th><th>Admission No.</th><th>Date enrolled</th><th>Status</th></tr></thead>
              <tbody>{previewRows.map((row) => (
                <tr key={row.sourceRow}>
                  <td>{row.sourceRow}</td>
                  <td>{row.full_name || '(no name)'}</td>
                  <td>{row.class_name || '—'}</td>
                  <td>{row.parent_name || '—'}</td>
                  <td>{row.parent_contact || '—'}</td>
                  <td>{row.admission_number || '(auto)'}</td>
                  <td>{row.date_enrolled}</td>
                  <td>{row.error ? <span className="field-error">{row.error}</span> : <span className="badge badge-active">OK</span>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {(importResult?.errors.length ?? 0) > 0 || (!importResult && previewRows.some((row) => row.error)) ? (
            <div className="notice notice-red">
              <strong>Errors (not imported)</strong>
              <ul style={{ margin: '8px 0 0 18px' }}>
                {(importResult?.errors ?? previewRows.filter((row) => row.error).map((row) => ({
                  row: row.sourceRow,
                  error: row.error ?? '',
                  student_name: row.full_name || '(no name)',
                }))).map((er, i) => <li key={`${er.row}-${i}`}>Row {er.row}{er.student_name ? ` (${er.student_name})` : ''}: {er.error}</li>)}
              </ul>
            </div>
          ) : null}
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
                        {r.photo_url ? <img className="thumb" src={r.photo_url} alt="" /> : <div className="thumb">{(r.student_name || '?').charAt(0)}</div>}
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
