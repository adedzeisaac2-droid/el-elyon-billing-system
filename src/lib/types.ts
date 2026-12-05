// ---------------------------------------------------------------------------
// Shared TypeScript types for every database table and API response.
// These mirror supabase/schema.sql + migrations/002_custom_auth.sql.
// ---------------------------------------------------------------------------

export type Role = 'admin' | 'accountant' | 'hr'
export type Term = 'Term 1' | 'Term 2' | 'Term 3'
export type PaymentMethod = 'cash' | 'bank' | 'momo_manual' | 'other'

export const TERMS: Term[] = ['Term 1', 'Term 2', 'Term 3']

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  bank: 'Bank',
  momo_manual: 'Mobile Money (manual)',
  other: 'Other',
}

export const DEFAULT_BILL_FOOTER_NOTE =
  'Payments can be made by mobile money. Kindly note that fees must be paid before the school reopens.'

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Administrator',
  accountant: 'Accountant',
  hr: 'HR',
}

export interface StaffProfile {
  id: string
  username: string
  full_name: string
  role: Role
  is_active: boolean
  photo_url?: string | null
  created_at: string
}

export interface SchoolSettings {
  id: number
  school_name: string
  address: string
  phone: string
  email?: string | null
  motto: string
  logo_url: string | null
  hero_photo_url?: string | null
  current_academic_year: string
  current_term: Term
  next_term_starts?: string | null
  bill_footer_note?: string | null
  receipt_footer_text: string
  currency_symbol: string
  allow_overpayment: boolean
  next_receipt_number: number
  created_at: string
}

export interface ClassRow {
  id: number
  name: string
  sort_order: number
  is_active: boolean
  created_at: string
  students_count?: number
  fee_items_count?: number
}

export interface ClassMapRow {
  id: number
  name: string
  sort_order: number
}

export interface FeeItem {
  id: number
  name: string
  amount: number
  term: string
  academic_year: string
  class_id: number | null
  is_active: boolean
  created_at: string
  class_name?: string | null
  classes?: { name: string } | null
}

export interface ParentRecord {
  id: number
  full_name: string
  contact_number: string
  created_at: string
}

export interface Student {
  id: number
  first_name: string
  last_name: string
  /** Added by migration 005. Kept optional so older databases still work. */
  full_name?: string | null
  class_id: number | null
  photo_url: string | null
  parent_id: number | null
  admission_number: string
  date_enrolled: string
  is_active: boolean
  created_at: string
  class_name?: string | null
  parent_name?: string | null
  parent_contact?: string | null
  classes?: { name: string } | null
  parents?: { full_name: string; contact_number: string } | null
}

export interface StudentBalance {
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
}

export interface Bill {
  id: number
  student_id: number
  term: string
  academic_year: string
  total_amount: number
  created_at: string
  first_name?: string
  last_name?: string
  admission_number?: string
  class_name?: string | null
  students?: { first_name: string; last_name: string; admission_number: string; classes?: { name: string } | null } | null
}

export interface BillItem {
  id: number
  bill_id: number
  fee_item_id: number | null
  description: string
  amount: number
}

// ---- Class bill PDF data returned by get_class_bill_data (006) ----
export interface ClassBillItemLine {
  description: string
  amount: number
}

export interface ClassBillRecord {
  id: number
  term: string
  academic_year: string
  total_amount: number
  items: ClassBillItemLine[]
}

export interface ClassBillStudent {
  student_id: number
  full_name: string
  admission_number: string
  bill: ClassBillRecord | null
  arrears: number
  term_paid: number
  total_paid: number
  balance_due: number
}

export interface ClassBillData {
  settings: SchoolSettings
  class_id: number
  class_name: string
  students: ClassBillStudent[]
}

export interface Payment {
  id: number
  student_id: number
  bill_id: number | null
  amount: number
  payment_date: string
  payment_method: PaymentMethod
  reference: string | null
  recorded_by: string | null
  created_at: string
  receipt_number?: string | null
  full_name?: string
  first_name?: string
  last_name?: string
  admission_number?: string
  class_name?: string | null
  recorded_by_name?: string | null
  students?: { full_name?: string; first_name: string; last_name: string; admission_number: string; classes?: { name: string } | null } | null
  receipts?: { receipt_number: string } | null
  profiles?: { full_name: string } | null
}

export interface Receipt {
  id: number
  payment_id: number
  receipt_number: string
  issued_at: string
  issued_by: string | null
}

// ---- Parent (returned by the login_parent RPC) ----
export interface ParentWardPayment {
  amount: number
  payment_date: string
  payment_method: PaymentMethod
  reference: string | null
  receipt_number: string | null
  term: string | null
  academic_year: string | null
}

export interface ParentWard {
  id: number
  first_name: string
  last_name: string
  full_name: string
  class_name: string | null
  admission_number: string
  photo_url: string | null
  is_active: boolean
  total_billed: number
  total_paid: number
  balance: number
  payments: ParentWardPayment[]
}

export interface ParentSession {
  token: string
  contact: string
  wardName: string
  wards: ParentWard[]
  signedInAt: string
}

export interface StaffSession {
  token: string
  user_id: string
  username: string
  full_name: string
  role: Role
  photo_url?: string | null
}
