import { rpc, requireToken } from './api'
import type { ClassBillData, ClassMapRow, ClassRow, Payment, Student, StudentBalance } from './types'

export async function getClasses(includeInactive = false): Promise<ClassRow[]> {
  const token = requireToken()
  const data = await rpc<ClassRow[]>('list_classes', { p_token: token, p_include_inactive: includeInactive })
  return (data ?? []) as ClassRow[]
}

/** Active classes only, for enrolment/import/billing pickers (admin, accountant, hr). */
export async function getClassMap(): Promise<ClassMapRow[]> {
  const token = requireToken()
  const data = await rpc<ClassMapRow[]>('get_class_map', { p_token: token })
  return data ?? []
}

/** Admin class management (includes inactive + counts). */
export async function listClassesAdmin(): Promise<ClassRow[]> {
  const token = requireToken()
  const data = await rpc<ClassRow[]>('list_classes_admin', { p_token: token })
  return (data ?? []) as ClassRow[]
}

export function classMap(classes: ClassRow[]): Map<number, string> {
  const map = new Map<number, string>()
  for (const c of classes) map.set(c.id, c.name)
  return map
}

export interface BalanceQuery {
  classId?: number | null
  search?: string
  status?: 'all' | 'active' | 'inactive' | 'owing'
}

export async function getBalances(opts: BalanceQuery = {}): Promise<StudentBalance[]> {
  const token = requireToken()
  let rows = (await rpc<StudentBalance[]>('get_balances', { p_token: token })) ?? []
  if (opts.classId) rows = rows.filter((r) => r.class_id === opts.classId)
  if (opts.status === 'active') rows = rows.filter((r) => r.is_active)
  if (opts.status === 'inactive') rows = rows.filter((r) => !r.is_active)
  if (opts.status === 'owing') rows = rows.filter((r) => Number(r.balance) > 0.009)
  if (opts.search && opts.search.trim()) {
    const term = opts.search.trim().toLowerCase()
    rows = rows.filter(
      (r) => r.student_name.toLowerCase().includes(term) || r.admission_number.toLowerCase().includes(term)
    )
  }
  return rows
}

export async function getStudent(id: number): Promise<Student | null> {
  const token = requireToken()
  const data = await rpc<Student | null>('get_student_detail', { p_token: token, p_student_id: id })
  if (!data) return null
  const row: any = data
  if (row.class_name && !row.classes) row.classes = { name: row.class_name }
  if (row.parent_name && !row.parents) row.parents = { full_name: row.parent_name, contact_number: row.parent_contact ?? '' }
  return row as Student
}

export async function getStudentsDetailed(): Promise<Student[]> {
  const token = requireToken()
  const rows = ((await rpc<any[]>('list_students', { p_token: token })) ?? []).map((row) => {
    if (row.class_name && !row.classes) row.classes = { name: row.class_name }
    if (row.parent_name || row.parent_contact) row.parents = { full_name: row.parent_name ?? '', contact_number: row.parent_contact ?? '' }
    return row as Student
  })
  return rows
}

/**
 * Data for the class-bill PDF flow (migration 006).
 * The database checks the session token and the staff role.
 */
export async function getClassBillData(
  classId: number,
  academicYear: string,
  term: string
): Promise<ClassBillData> {
  const token = requireToken()
  return rpc<ClassBillData>('get_class_bill_data', {
    p_token: token,
    p_class_id: classId,
    p_academic_year: academicYear,
    p_term: term,
  })
}

export interface PaymentQuery {
  from?: string
  to?: string
  studentId?: number
  method?: string
}

export async function getPayments(opts: PaymentQuery = {}): Promise<Payment[]> {
  const token = requireToken()
  const rows = ((await rpc<any[]>('list_payments', {
    p_token: token,
    p_from: opts.from ?? null,
    p_to: opts.to ?? null,
    p_student_id: opts.studentId ?? null,
    p_method: opts.method ?? null,
  })) ?? []).map((row) => {
    const fullName = row.full_name || `${row.first_name ?? ''} ${row.last_name ?? ''}`.trim()
    row.students = {
      full_name: fullName,
      first_name: row.first_name ?? '',
      last_name: row.last_name ?? '',
      admission_number: row.admission_number ?? '',
      classes: row.class_name ? { name: row.class_name } : null,
    }
    row.receipts = row.receipt_number ? { receipt_number: row.receipt_number } : null
    row.profiles = row.recorded_by_name ? { full_name: row.recorded_by_name } : null
    return row as Payment
  })
  return rows
}

export interface ClassTotal {
  class_name: string
  expected: number
  collected: number
  due: number
  rate: number
}

export interface PeriodSummary {
  expected: number
  collected: number
  due: number
  perClass: ClassTotal[]
  totalStudents: number
  studentsOwing: number
}

export async function getPeriodSummary(academicYear: string, term: string): Promise<PeriodSummary> {
  const token = requireToken()
  const [bills, payments, balances] = await Promise.all([
    rpc<any[]>('list_bills', { p_token: token, p_academic_year: academicYear, p_term: term }),
    rpc<any[]>('list_payments', { p_token: token, p_from: null, p_to: null, p_student_id: null, p_method: null }),
    rpc<any[]>('get_balances', { p_token: token }),
  ])

  const billList = (bills ?? []) as Array<{ id: number; student_id: number; total_amount: number; class_name: string | null }>
  const payList = (payments ?? []) as Array<{ amount: number; bill_id: number | null }>

  const billIds = new Set(billList.map((b) => b.id))
  const billClass = new Map<number, string>()
  const expectedByClass = new Map<string, number>()
  let expected = 0

  for (const b of billList) {
    const className = b.class_name ?? 'Unassigned'
    billClass.set(b.id, className)
    const amt = Number(b.total_amount || 0)
    expected += amt
    expectedByClass.set(className, (expectedByClass.get(className) ?? 0) + amt)
  }

  const collectedByClass = new Map<string, number>()
  let collected = 0
  for (const p of payList) {
    if (p.bill_id == null || !billIds.has(p.bill_id)) continue
    const amt = Number(p.amount || 0)
    collected += amt
    const className = billClass.get(p.bill_id) ?? 'Unassigned'
    collectedByClass.set(className, (collectedByClass.get(className) ?? 0) + amt)
  }

  const names = new Set<string>([...expectedByClass.keys(), ...collectedByClass.keys()])
  const perClass: ClassTotal[] = Array.from(names)
    .map((name) => {
      const exp = expectedByClass.get(name) ?? 0
      const col = collectedByClass.get(name) ?? 0
      return { class_name: name, expected: exp, collected: col, due: exp - col, rate: exp > 0 ? (col / exp) * 100 : 0 }
    })
    .sort((a, b) => a.class_name.localeCompare(b.class_name))

  const balRows = (balances ?? []) as Array<{ balance: number; is_active: boolean }>
  const studentsOwing = balRows.filter((r) => Number(r.balance || 0) > 0.009).length

  return { expected, collected, due: expected - collected, perClass, totalStudents: balRows.length, studentsOwing }
}

export async function nextAdmissionNumber(): Promise<string> {
  const token = requireToken()
  try {
    const data = await rpc<string>('get_next_admission_number', { p_token: token })
    return String(data)
  } catch {
    const year = new Date().getFullYear()
    return `ELC-${year}-0001`
  }
}

export interface HrTotals {
  academic_year: string
  term: string
  expected: number
  collected: number
  outstanding: number
  total_students: number
  students_owing: number
  collection_rate: number
  daily_series: Array<{ date: string; label: string; total: number; count: number }>
  by_class: Array<{ class_name: string; expected: number; collected: number; due: number; rate: number }>
  by_method: Array<{ method: string; total: number; count: number }>
  by_accountant?: Array<{ name: string; total: number; count: number }>
  month_start: string
  month_end: string
}

export interface HrTransactionRow {
  id: number
  payment_date: string
  receipt_number: string | null
  student_name: string
  admission_number: string
  class_name: string | null
  term: string
  academic_year: string
  amount: number
  payment_method: string
  reference: string
  recorded_by: string
}

export interface HrTransactionsResult {
  rows: HrTransactionRow[]
  total: number
  count: number
  day_total: number
  day: string
}

export async function getHrDashboardTotals(academicYear: string, term: string): Promise<HrTotals> {
  const token = requireToken()
  return rpc<HrTotals>('hr_dashboard_totals', { p_token: token, p_academic_year: academicYear, p_term: term })
}

export async function getHrTransactions(opts: { academicYear?: string; term?: string; from?: string; to?: string }): Promise<HrTransactionsResult> {
  const token = requireToken()
  return rpc<HrTransactionsResult>('hr_transactions', {
    p_token: token,
    p_academic_year: opts.academicYear ?? null,
    p_term: opts.term ?? null,
    p_from: opts.from ?? null,
    p_to: opts.to ?? null,
  })
}

export interface BulkImportRow {
  full_name: string
  class_name: string
  parent_name: string
  parent_contact: string
  admission_number?: string
  date_enrolled?: string
}

export interface BulkImportResult {
  imported: number
  skipped: number
  errors: Array<{ row: number; admission_number?: string; student_name?: string; error: string }>
}

export async function bulkImportLearners(rows: BulkImportRow[]): Promise<BulkImportResult> {
  const token = requireToken()
  return rpc<BulkImportResult>('bulk_import_learners', { p_token: token, p_rows: rows })
}

export async function setStaffPhoto(userId: string, photoUrl: string | null): Promise<void> {
  const token = requireToken()
  await rpc('set_staff_photo', { p_token: token, p_user_id: userId, p_photo_url: photoUrl })
}

export interface BackupPayload {
  generated_at: string
  students: any[]
  parents: any[]
  bills: any[]
  bill_items: any[]
  payments: any[]
  receipts: any[]
}

export async function exportBackup(): Promise<BackupPayload> {
  const token = requireToken()
  return rpc<BackupPayload>('export_backup', { p_token: token })
}

export interface ClearDataResult {
  ok: boolean
  deleted: { payments: number; receipts: number; bill_items: number; bills: number; students: number; parents: number; parent_sessions: number }
}

export async function clearSchoolData(confirmText: string): Promise<ClearDataResult> {
  const token = requireToken()
  return rpc<ClearDataResult>('clear_school_data', { p_token: token, p_confirm: confirmText })
}

export interface ActivateTermResult {
  ok: boolean
  previous_academic_year: string | null
  previous_term: string | null
  new_academic_year: string
  new_term: string
  owing_students_from_previous_term: number
}

export async function activateTerm(academicYear: string, term: string): Promise<ActivateTermResult> {
  const token = requireToken()
  return rpc<ActivateTermResult>('activate_term', { p_token: token, p_academic_year: academicYear, p_term: term })
}

export interface TermPreview {
  current_academic_year: string | null
  current_term: string | null
  owing_students_from_current_term: number
  total_students: number
  total_bills: number
  total_payments: number
}

export async function getTermPreview(): Promise<TermPreview> {
  const token = requireToken()
  return rpc<TermPreview>('term_activation_preview', { p_token: token })
}
