import type { SchoolSettings } from '../../lib/types'
import { amountInWords, formatDate, formatMoney, formatMethod } from '../../lib/format'
import { escapeHtml } from '../../lib/sanitize'

const BILL_STYLE = `
  .doc { font-size: 12px; }
  .doc-header { display: flex; align-items: flex-start; gap: 14px; border-bottom: 3px solid #4c1d95; padding-bottom: 12px; }
  .doc-logo { width: 68px; height: 68px; object-fit: contain; }
  .doc-logo-fallback { width: 68px; height: 68px; border-radius: 12px; background: #6d28d9; color: #fff; font-size: 30px; font-weight: 800; display: flex; align-items: center; justify-content: center; }
  .doc-school h1 { font-size: 19px; color: #4c1d95; }
  .doc-school p { margin: 2px 0; font-size: 11px; color: #475569; }
  .doc-title { margin-left: auto; text-align: right; }
  .doc-title h2 { font-size: 16px; letter-spacing: 1px; color: #0f172a; }
  .doc-title p { margin: 2px 0; font-size: 11px; color: #475569; }
  .doc-meta { display: flex; gap: 16px; margin: 14px 0; }
  .doc-photo { width: 84px; height: 84px; object-fit: cover; border-radius: 8px; border: 1px solid #cbd5e1; }
  .doc-photo-fallback { width: 84px; height: 84px; border-radius: 8px; background: #ede9fe; color: #6d28d9; font-size: 28px; font-weight: 700; display: flex; align-items: center; justify-content: center; }
  .doc-meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 18px; flex: 1; font-size: 12px; }
  .doc-meta-grid span { color: #64748b; }
  table.items { margin-top: 6px; font-size: 12px; }
  table.items th { text-align: left; background: #f1f5f9; border: 1px solid #cbd5e1; padding: 7px 9px; }
  table.items th:last-child { text-align: right; }
  table.items td { border: 1px solid #e2e8f0; padding: 7px 9px; }
  table.items td:last-child { text-align: right; }
  .totals { margin-top: 10px; margin-left: auto; width: 55%; font-size: 12px; }
  .totals div { display: flex; justify-content: space-between; padding: 5px 0; border-bottom: 1px dashed #e2e8f0; }
  .totals .grand { font-weight: 800; font-size: 14px; color: #0f172a; border-bottom: 3px double #4c1d95; }
  .words { margin-top: 12px; font-size: 11px; font-style: italic; background: #f8fafc; border-left: 3px solid #6d28d9; padding: 8px 10px; }
  .doc-footer { margin-top: 26px; border-top: 1px solid #e2e8f0; padding-top: 8px; font-size: 10px; color: #64748b; text-align: center; }
  .doc-note { margin-top: 14px; font-size: 10.5px; color: #475569; white-space: pre-wrap; }
`

export interface BillItemLine {
  description: string
  amount: number
}

export interface BillPrintData {
  settings: SchoolSettings
  studentName: string
  className: string
  admissionNumber: string
  photoUrl?: string | null
  term: string
  academicYear: string
  items: BillItemLine[]
  arrears: number
  paymentsTotal: number
  balance: number
  dateIssued: string
}

function logoHeader(settings: SchoolSettings, title: string, subtitle: string): string {
  const logo = settings.logo_url
    ? `<img class="doc-logo" src="${escapeHtml(settings.logo_url)}" alt="logo" />`
    : `<div class="doc-logo-fallback">${escapeHtml(settings.school_name.charAt(0) || 'E')}</div>`
  return `
    <div class="doc-header">
      ${logo}
      <div class="doc-school">
        <h1>${escapeHtml(settings.school_name)}</h1>
        <p>${escapeHtml(settings.address)}</p>
        ${settings.phone ? `<p>Tel: ${escapeHtml(settings.phone)}</p>` : ''}
        ${settings.motto ? `<p>${escapeHtml(settings.motto)}</p>` : ''}
      </div>
      <div class="doc-title">
        <h2>${escapeHtml(title)}</h2>
        <p>${escapeHtml(subtitle)}</p>
      </div>
    </div>`
}

export function billHtml(d: BillPrintData): string {
  const s = d.settings
  const rows = d.items
    .map(
      (it) =>
        `<tr><td>${escapeHtml(it.description)}</td><td>${escapeHtml(formatMoney(it.amount, s.currency_symbol))}</td></tr>`
    )
    .join('')

  const photo = d.photoUrl
    ? `<img class="doc-photo" src="${escapeHtml(d.photoUrl)}" alt="photo" />`
    : `<div class="doc-photo-fallback">${escapeHtml((d.studentName.charAt(0) || 'S').toUpperCase())}</div>`

  const totalBilled = d.items.reduce((sum, it) => sum + Number(it.amount || 0), 0)

  return `
  <style>${BILL_STYLE}</style>
  <div class="doc bill-page">
    ${logoHeader(s, 'FEE BILL', `${escapeHtml(d.term)} Â· ${escapeHtml(d.academicYear)}`)}
    <div class="doc-meta">
      ${photo}
      <div class="doc-meta-grid">
        <div><span>Student:</span> <strong>${escapeHtml(d.studentName)}</strong></div>
        <div><span>Class:</span> <strong>${escapeHtml(d.className)}</strong></div>
        <div><span>Admission No:</span> <strong>${escapeHtml(d.admissionNumber)}</strong></div>
        <div><span>Date issued:</span> <strong>${escapeHtml(formatDate(d.dateIssued))}</strong></div>
        <div><span>Term:</span> <strong>${escapeHtml(d.term)}</strong></div>
        <div><span>Academic Year:</span> <strong>${escapeHtml(d.academicYear)}</strong></div>
      </div>
    </div>
    <table class="items">
      <thead><tr><th>Description</th><th>Amount</th></tr></thead>
      <tbody>
        ${rows || '<tr><td colspan="2">No fee items.</td></tr>'}
        <tr><td class="bold">Current term charges</td><td class="bold">${escapeHtml(formatMoney(totalBilled, s.currency_symbol))}</td></tr>
        <tr><td>Previous arrears brought forward</td><td>${escapeHtml(formatMoney(d.arrears, s.currency_symbol))}</td></tr>
      </tbody>
    </table>
    <div class="totals">
      <div><span>Total billed</span><strong>${escapeHtml(formatMoney(d.items.reduce((t, i) => t + Number(i.amount || 0), 0) + d.arrears, s.currency_symbol))}</strong></div>
      <div><span>Payments made</span><strong>${escapeHtml(formatMoney(d.paymentsTotal, s.currency_symbol))}</strong></div>
      <div class="grand"><span>Balance due</span><span>${escapeHtml(formatMoney(d.balance, s.currency_symbol))}</span></div>
    </div>
    <div class="words">Amount in words: <strong>${escapeHtml(amountInWords(d.balance))}</strong></div>
    ${s.receipt_footer_text ? `<div class="doc-note">${escapeHtml(s.receipt_footer_text)}</div>` : ''}
    <div class="doc-footer">
      ${escapeHtml(s.school_name)} Â· ${escapeHtml(s.address)}${s.phone ? ` Â· Tel: ${escapeHtml(s.phone)}` : ''}
    </div>
  </div>`
}

export function billsDocumentHtml(bills: BillPrintData[]): string {
  return bills.map(billHtml).join('\n')
}

export interface OwingRow {
  studentName: string
  className: string
  admissionNumber: string
  contact: string
  balance: number
}

export function owingListHtml(settings: SchoolSettings, title: string, rows: OwingRow[]): string {
  const s = settings
  const total = rows.reduce((sum, r) => sum + Number(r.balance || 0), 0)
  const body = rows
    .map(
      (r, i) => `<tr>
        <td>${i + 1}</td>
        <td>${escapeHtml(r.studentName)}</td>
        <td>${escapeHtml(r.className)}</td>
        <td>${escapeHtml(r.admissionNumber)}</td>
        <td>${escapeHtml(r.contact)}</td>
        <td class="text-right">${escapeHtml(formatMoney(r.balance, s.currency_symbol))}</td>
      </tr>`
    )
    .join('')

  return `
  <style>
    ${BILL_STYLE}
    table.owing th { background: #f1f5f9; border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; font-size: 11px; }
    table.owing td { border: 1px solid #e2e8f0; padding: 6px 8px; font-size: 11px; }
    table.owing td.text-right { text-align: right; }
  </style>
  <div class="doc bill-page">
    ${logoHeader(s, 'OWING LIST', title)}
    <table class="owing" style="margin-top:12px">
      <thead><tr><th>#</th><th>Student</th><th>Class</th><th>Admission No</th><th>Parent contact</th><th class="text-right">Balance</th></tr></thead>
      <tbody>${body || '<tr><td colspan="6" class="text-center">No students are owing.</td></tr>'}</tbody>
      <tfoot><tr><th colspan="5" class="text-right">Total outstanding</th><th class="text-right">${escapeHtml(formatMoney(total, s.currency_symbol))}</th></tr></tfoot>
    </table>
    <div class="doc-footer">${escapeHtml(s.school_name)} Â· ${escapeHtml(s.address)}${s.phone ? ` Â· Tel: ${escapeHtml(s.phone)}` : ''}</div>
  </div>`
}

export interface ReceiptPrintData {
  settings: SchoolSettings
  receiptNumber: string
  issuedAt: string
  studentName: string
  className: string
  admissionNumber: string
  amount: number
  paymentMethod: string
  reference: string | null
  balanceRemaining: number
  cashierName: string
  term: string
  academicYear: string
}

export function receiptHtml(d: ReceiptPrintData): string {
  const s = d.settings
  return `
  <style>
    .rc * { box-sizing: border-box; }
    .rc { width: 76mm; margin: 0 auto; padding: 3mm 2mm; font-family: 'Courier New', ui-monospace, monospace; font-size: 11px; color: #000; }
    .rc .center { text-align: center; }
    .rc .sep { border-top: 1px dashed #000; margin: 5px 0; }
    .rc h1 { font-size: 13px; margin: 0 0 2px; text-transform: uppercase; }
    .rc .row { display: flex; justify-content: space-between; gap: 6px; }
    .rc .row span:last-child { text-align: right; }
    .rc .big { font-size: 14px; font-weight: 700; }
    .rc .foot { margin-top: 6px; font-size: 10px; text-align: center; }
  </style>
  <div class="rc">
    <div class="center">
      <h1>${escapeHtml(s.school_name)}</h1>
      <div>${escapeHtml(s.address)}</div>
      ${s.phone ? `<div>Tel: ${escapeHtml(s.phone)}</div>` : ''}
    </div>
    <div class="sep"></div>
    <div class="center bold">OFFICIAL PAYMENT RECEIPT</div>
    <div class="sep"></div>
    <div class="row"><span>Receipt No</span><span>${escapeHtml(d.receiptNumber)}</span></div>
    <div class="row"><span>Date</span><span>${escapeHtml(formatDate(d.issuedAt))}</span></div>
    <div class="row"><span>Time</span><span>${escapeHtml(new Date(d.issuedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }))}</span></div>
    <div class="sep"></div>
    <div class="row"><span>Student</span><span>${escapeHtml(d.studentName)}</span></div>
    <div class="row"><span>Class</span><span>${escapeHtml(d.className)}</span></div>
    <div class="row"><span>Admission No</span><span>${escapeHtml(d.admissionNumber)}</span></div>
    <div class="row"><span>Term</span><span>${escapeHtml(d.term)} ${escapeHtml(d.academicYear)}</span></div>
    <div class="sep"></div>
    <div class="row big"><span>AMOUNT PAID</span><span>${escapeHtml(formatMoney(d.amount, s.currency_symbol))}</span></div>
    <div class="sep"></div>
    <div class="row"><span>Method</span><span>${escapeHtml(formatMethod(d.paymentMethod))}</span></div>
    ${d.reference ? `<div class="row"><span>Reference</span><span>${escapeHtml(d.reference)}</span></div>` : ''}
    <div class="row"><span>Balance</span><span>${escapeHtml(formatMoney(d.balanceRemaining, s.currency_symbol))}</span></div>
    <div class="sep"></div>
    <div class="row"><span>Cashier</span><span>${escapeHtml(d.cashierName)}</span></div>
    <div class="foot">${escapeHtml(s.receipt_footer_text)}</div>
    <div class="foot">${escapeHtml(s.school_name)}</div>
  </div>`
}

export interface StudentProfileData {
  settings: SchoolSettings
  studentName: string
  className: string
  admissionNumber: string
  photoUrl?: string | null
  dateEnrolled: string
  parentName: string
  parentContact: string
  totalBilled: number
  totalPaid: number
  balance: number
}

export function studentProfileHtml(d: StudentProfileData): string {
  const s = d.settings
  const photo = d.photoUrl
    ? `<img class="doc-photo" src="${escapeHtml(d.photoUrl)}" alt="photo" />`
    : `<div class="doc-photo-fallback">${escapeHtml((d.studentName.charAt(0) || 'S').toUpperCase())}</div>`
  return `
  <style>${BILL_STYLE}</style>
  <div class="doc">
    ${logoHeader(s, 'STUDENT PROFILE', d.admissionNumber)}
    <div class="doc-meta">
      ${photo}
      <div class="doc-meta-grid">
        <div><span>Student:</span> <strong>${escapeHtml(d.studentName)}</strong></div>
        <div><span>Class:</span> <strong>${escapeHtml(d.className)}</strong></div>
        <div><span>Admission No:</span> <strong>${escapeHtml(d.admissionNumber)}</strong></div>
        <div><span>Date enrolled:</span> <strong>${escapeHtml(formatDate(d.dateEnrolled))}</strong></div>
        <div><span>Parent/Guardian:</span> <strong>${escapeHtml(d.parentName)}</strong></div>
        <div><span>Parent contact:</span> <strong>${escapeHtml(d.parentContact)}</strong></div>
      </div>
    </div>
    <table class="items">
      <thead><tr><th>Financial summary</th><th>Amount</th></tr></thead>
      <tbody>
        <tr><td>Total billed</td><td>${escapeHtml(formatMoney(d.totalBilled, s.currency_symbol))}</td></tr>
        <tr><td>Total paid</td><td>${escapeHtml(formatMoney(d.totalPaid, s.currency_symbol))}</td></tr>
        <tr><td class="bold">Outstanding balance</td><td class="bold">${escapeHtml(formatMoney(d.balance, s.currency_symbol))}</td></tr>
      </tbody>
    </table>
    <div class="doc-footer">${escapeHtml(s.school_name)} Â· ${escapeHtml(s.address)}${s.phone ? ` Â· Tel: ${escapeHtml(s.phone)}` : ''}</div>
  </div>`
}

export interface DebtorRow {
  student_id: number
  admission_number: string
  first_name: string
  last_name: string
  student_name: string
  class_id: number | null
  class_name: string | null
  class_sort: number
  parent_name: string | null
  parent_contact: string | null
  balance: number
}


export interface DebtorRow {
  student_id: number
  admission_number: string
  first_name: string
  last_name: string
  student_name: string
  class_id: number | null
  class_name: string | null
  class_sort: number
  parent_name: string | null
  parent_contact: string | null
  balance: number
}

export function debtorsListHtml(opts: {
  settings: SchoolSettings
  title: string
  groups: Array<{ className: string; items: DebtorRow[]; total: number }>
  grandTotal: number
  debtorCount: number
}): string {
  const s = opts.settings
  const sections = opts.groups.map((g) => {
    const rows = g.items.map((r, i) => `<tr>
      <td>${i + 1}</td>
      <td>${escapeHtml((r.last_name || '') + ' ' + (r.first_name || ''))}</td>
      <td>${escapeHtml(r.admission_number || '')}</td>
      <td>${escapeHtml(r.parent_name || '—')}</td>
      <td>${escapeHtml(r.parent_contact || '—')}</td>
      <td class="text-right">${escapeHtml(formatMoney(r.balance, s.currency_symbol))}</td>
    </tr>`).join('')
    return `
      <div class="class-block">
        <div class="class-head">
          <h3>${escapeHtml(g.className)} <span class="muted">(${g.items.length} debtor${g.items.length === 1 ? '' : 's'})</span></h3>
          <div class="class-sub">Subtotal: <strong>${escapeHtml(formatMoney(g.total, s.currency_symbol))}</strong></div>
        </div>
        <table class="items">
          <thead><tr><th style="width:40px">No.</th><th>Student Name</th><th>Admission No.</th><th>Parent Name</th><th>Parent Contact</th><th class="text-right">Balance Owed</th></tr></thead>
          <tbody>${rows}</tbody>
          <tfoot><tr><td colspan="5" class="text-right bold">Class subtotal</td><td class="text-right bold">${escapeHtml(formatMoney(g.total, s.currency_symbol))}</td></tr></tfoot>
        </table>
      </div>`
  }).join('')

  return `
  <style>
    ${BILL_STYLE}
    .class-block { margin-top: 18px; page-break-inside: avoid; }
    .class-head { display:flex; justify-content:space-between; align-items:flex-end; gap: 12px; margin-bottom: 8px; }
    .class-head h3 { font-size: 14px; color: #0f172a; margin:0; }
    .class-sub { font-size: 12px; color: #334155; }
    .grand { margin-top: 20px; border-top: 3px double #0f3f5c; padding-top: 10px; display:flex; justify-content:space-between; font-size: 14px; font-weight: 800; }
    thead { display: table-header-group; }
    tfoot { display: table-footer-group; }
  </style>
  <div class="doc">
    ${logoHeader(s, 'DEBTORS LIST', escapeHtml(opts.title))}
    <div style="margin-top:10px; font-size:11px; color:#475569;">Generated: ${escapeHtml(formatDate(new Date().toISOString()))} · Debtors: ${opts.debtorCount}</div>
    ${sections || '<p style="margin-top:20px">No debtors found.</p>'}
    <div class="grand"><span>Grand total (whole school)</span><span>${escapeHtml(formatMoney(opts.grandTotal, s.currency_symbol))}</span></div>
    <div class="doc-footer">${escapeHtml(s.school_name)} · ${escapeHtml(s.address)}${s.phone ? ' · Tel: ' + escapeHtml(s.phone) : ''}</div>
  </div>`
}
