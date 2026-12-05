import { jsPDF } from 'jspdf'
import { DEFAULT_BILL_FOOTER_NOTE } from '../../lib/types'
import type { ClassBillData, ClassBillStudent, SchoolSettings } from '../../lib/types'
import { amountInWords } from '../../lib/format'

// A4 landscape, two bills per page. All measurements are millimetres.
const PAGE_W = 297
const PAGE_H = 210
const PAGE_MARGIN = 6
const BILL_GAP = 4
const BILL_W = (PAGE_W - PAGE_MARGIN * 2 - BILL_GAP) / 2
const BILL_H = PAGE_H - PAGE_MARGIN * 2

const PURPLE: [number, number, number] = [75, 63, 143] // #4B3F8F
const DARK: [number, number, number] = [51, 51, 51]
const GREY: [number, number, number] = [90, 96, 105]
const LIGHT: [number, number, number] = [225, 225, 232]
const SOFT_PURPLE: [number, number, number] = [242, 240, 250]
const WHITE: [number, number, number] = [255, 255, 255]

export interface BuildClassBillOptions {
  issueDate: string
  logoDataUrl?: string | null
  onProgress?: (done: number, total: number) => void
}

export interface LogoLoadResult {
  dataUrl: string | null
  error: string | null
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('Could not read the logo file.'))
    reader.readAsDataURL(blob)
  })
}

function convertToPng(dataUrl: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth || img.width
        canvas.height = img.naturalHeight || img.height
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('Could not prepare the logo.')
        ctx.drawImage(img, 0, 0)
        resolve(canvas.toDataURL('image/png'))
      } catch (e) {
        reject(e instanceof Error ? e : new Error('Could not prepare the logo.'))
      }
    }
    img.onerror = () => reject(new Error('The logo image could not be loaded.'))
    img.src = dataUrl
  })
}

/**
 * Loads the public logo URL in the browser and converts it to a data URL.
 * This is best-effort: a CORS/network failure returns a warning and the PDF
 * continues with the purple initial placeholder.
 */
export async function loadLogoDataUrl(url: string | null | undefined): Promise<LogoLoadResult> {
  if (!url) return { dataUrl: null, error: null }
  try {
    const response = await fetch(url, { mode: 'cors' })
    if (!response.ok) throw new Error(`Logo request failed (${response.status}).`)
    const blob = await response.blob()
    if (!blob.type.startsWith('image/')) throw new Error('The logo URL did not return an image.')
    const dataUrl = await readAsDataUrl(blob)
    if (/^data:image\/(png|jpe?g);/i.test(dataUrl)) return { dataUrl, error: null }
    return { dataUrl: await convertToPng(dataUrl), error: null }
  } catch (e) {
    return {
      dataUrl: null,
      error: e instanceof Error ? e.message : 'The school logo could not be loaded.',
    }
  }
}

function imageFormat(dataUrl: string): 'PNG' | 'JPEG' {
  return /^data:image\/png/i.test(dataUrl) ? 'PNG' : 'JPEG'
}

function ghc(amount: number | null | undefined): string {
  const value = Number(amount ?? 0)
  const safe = Number.isFinite(value) ? value : 0
  return `GHC ${safe.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`
}

function displayDate(value: string | null | undefined): string {
  if (!value) return 'TO BE ANNOUNCED'
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) {
    const [y, m, d] = value.slice(0, 10).split('-')
    return `${d}/${m}/${y}`
  }
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  return `${String(parsed.getDate()).padStart(2, '0')}/${String(parsed.getMonth() + 1).padStart(2, '0')}/${parsed.getFullYear()}`
}

function termLabel(term: string): string {
  switch (term) {
    case 'Term 1':
      return 'FIRST TERM'
    case 'Term 2':
      return 'SECOND TERM'
    case 'Term 3':
      return 'THIRD TERM'
    default:
      return term.toUpperCase()
  }
}

function fitText(doc: jsPDF, text: string, maxWidth: number): string {
  if (doc.getTextWidth(text) <= maxWidth) return text
  let out = text
  while (out.length > 1 && doc.getTextWidth(`${out}...`) > maxWidth) out = out.slice(0, -1)
  return `${out.trim()}...`
}

function drawFittedText(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  size: number,
  weight: 'normal' | 'bold',
  align: 'left' | 'center' | 'right'
) {
  doc.setFont('helvetica', weight)
  let current = size
  doc.setFontSize(current)
  while (current > 3.8 && doc.getTextWidth(text) > maxWidth) {
    current -= 0.25
    doc.setFontSize(current)
  }
  doc.text(fitText(doc, text, maxWidth), x, y, { align })
}

function drawWrapped(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number,
  size: number,
  weight: 'normal' | 'bold',
  color: [number, number, number]
): number {
  doc.setFont('helvetica', weight)
  doc.setFontSize(size)
  doc.setTextColor(color[0], color[1], color[2])
  const lines = doc.splitTextToSize(text || '', maxWidth) as string[]
  const shown = lines.slice(0, maxLines)
  if (lines.length > maxLines && shown.length > 0) {
    shown[shown.length - 1] = fitText(doc, `${shown[shown.length - 1]}...`, maxWidth)
  }
  shown.forEach((line, i) => doc.text(line, x, y + i * lineHeight))
  return shown.length
}

function drawHeader(
  doc: jsPDF,
  student: ClassBillStudent,
  settings: SchoolSettings,
  className: string,
  x: number,
  y: number,
  w: number,
  issueDate: string,
  logoDataUrl: string | null
) {
  const pad = 4
  const logoSize = 17
  const top = y + pad
  const centerX = x + w / 2

  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, imageFormat(logoDataUrl), x + pad, top, logoSize, logoSize)
    } catch {
      drawLogoPlaceholder(doc, settings, x + pad, top, logoSize)
    }
  } else {
    drawLogoPlaceholder(doc, settings, x + pad, top, logoSize)
  }

  doc.setTextColor(DARK[0], DARK[1], DARK[2])
  drawFittedText(doc, (settings.school_name || 'EL-ELYON LEARNING CENTRE').toUpperCase(), centerX, top + 6, w - 42, 11, 'bold', 'center')
  drawFittedText(doc, settings.address || '', centerX, top + 10.5, w - 38, 6.4, 'normal', 'center')

  const contact = `TEL: ${settings.phone || '-'} | EMAIL: ${settings.email || '-'}`
  drawFittedText(doc, contact, centerX, top + 14.7, w - 38, 6.2, 'normal', 'center')
  drawFittedText(doc, `${student.bill?.academic_year || ''} ACADEMIC YEAR`, centerX, top + 19, w - 38, 6.8, 'bold', 'center')

  const titleY = y + 23.5
  doc.setFillColor(PURPLE[0], PURPLE[1], PURPLE[2])
  doc.rect(x + pad, titleY, w - pad * 2, 8, 'F')
  doc.setTextColor(WHITE[0], WHITE[1], WHITE[2])
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10)
  doc.text('FEE BILL', centerX, titleY + 5.4, { align: 'center' })

  drawInfoBlock(doc, student, settings, className, x, y, w, issueDate)
}

function drawLogoPlaceholder(doc: jsPDF, settings: SchoolSettings, x: number, y: number, size: number) {
  doc.setFillColor(PURPLE[0], PURPLE[1], PURPLE[2])
  doc.roundedRect(x, y, size, size, 2.2, 2.2, 'F')
  doc.setTextColor(WHITE[0], WHITE[1], WHITE[2])
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(13)
  doc.text((settings.school_name || 'E').charAt(0).toUpperCase(), x + size / 2, y + size / 2 + 1.8, { align: 'center' })
}

function drawInfoBlock(
  doc: jsPDF,
  student: ClassBillStudent,
  settings: SchoolSettings,
  className: string,
  x: number,
  y: number,
  w: number,
  issueDate: string
) {
  const pad = 4
  const innerX = x + pad
  const innerW = w - pad * 2
  const colW = (innerW - 4) / 2
  const leftX = innerX
  const rightX = innerX + colW + 4
  const top = y + 34.5

  const drawField = (
    label: string,
    value: string,
    fx: number,
    fy: number,
    maxWidth: number,
    maxLines: number
  ) => {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(5.8)
    doc.setTextColor(PURPLE[0], PURPLE[1], PURPLE[2])
    doc.text(label.toUpperCase(), fx, fy)
    drawWrapped(doc, value, fx, fy + 3.1, maxWidth, 3.0, maxLines, 7, 'normal', DARK)
  }

  // Left: NAME (up to two lines), CLASS and ISSUE DATE. The lower fields move
  // down only when the name wraps, so short names keep the compact layout.
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7)
  const nameLines = Math.max(1, Math.min(2, (doc.splitTextToSize(student.full_name || '', colW) as string[]).length))
  const nameExtra = (nameLines - 1) * 3.0
  drawField('Name', student.full_name, leftX, top, colW, 2)
  drawField('Class', className, leftX, top + 7.2 + nameExtra, colW, 1)
  drawField('Issue Date', displayDate(issueDate), leftX, top + 14.4 + nameExtra, colW, 1)

  // Right: TERM, SESSION and NEXT TERM from Settings. These rows align with
  // NAME/CLASS/ISSUE DATE even when a long name pushes the left rows down.
  drawField('Term', termLabel(student.bill?.term || ''), rightX, top, colW, 1)
  drawField('Session', `${student.bill?.academic_year || ''} ACADEMIC YEAR`, rightX, top + 7.2 + nameExtra, colW, 1)
  drawField('Next Term', displayDate(settings.next_term_starts), rightX, top + 14.4 + nameExtra, colW, 1)
}

function drawFeeTable(doc: jsPDF, student: ClassBillStudent, settings: SchoolSettings, x: number, y: number, w: number) {
  const pad = 4
  const innerX = x + pad
  const innerW = w - pad * 2
  const items = student.bill?.items ?? []
  const subtotal = items.reduce((sum, item) => sum + Number(item.amount || 0), 0)
  const totalForTerm = subtotal + Number(student.arrears || 0)

  const tableHeadY = y + 60
  const tableHeadH = 7
  const bodyStart = tableHeadY + tableHeadH
  const notesH = 18
  const wordsH = 12
  const totalH = 8
  const notesY = y + BILL_H - pad - notesH
  const wordsY = notesY - 4 - wordsH
  const totalY = wordsY - 4 - totalH
  const tableBottom = totalY - 2
  const subtotalH = 5
  const bodyAvailable = Math.max(4, tableBottom - bodyStart - subtotalH)

  const noW = 9
  const amountW = 29
  const descX = innerX + noW + 2
  const descW = innerW - noW - amountW - 4
  const amountX = innerX + innerW - 2

  doc.setFillColor(PURPLE[0], PURPLE[1], PURPLE[2])
  doc.rect(innerX, tableHeadY, innerW, tableHeadH, 'F')
  doc.setTextColor(WHITE[0], WHITE[1], WHITE[2])
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(6.2)
  doc.text('S/NO', innerX + 2, tableHeadY + 4.6)
  doc.text('DESCRIPTION', descX, tableHeadY + 4.6)
  doc.text('AMOUNT (GHC)', amountX, tableHeadY + 4.6, { align: 'right' })

  const rowCount = 1 + items.length
  const rowH = Math.min(6.2, bodyAvailable / Math.max(1, rowCount))
  const fontSize = rowH >= 4.8 ? 6.1 : rowH >= 3.6 ? 5.7 : rowH >= 2.6 ? 5.2 : 4.5
  let rowY = bodyStart

  const drawRow = (no: string, description: string, amount: number, isBold: boolean, shade: boolean) => {
    if (shade) {
      doc.setFillColor(SOFT_PURPLE[0], SOFT_PURPLE[1], SOFT_PURPLE[2])
      doc.rect(innerX, rowY, innerW, rowH, 'F')
    }
    doc.setDrawColor(LIGHT[0], LIGHT[1], LIGHT[2])
    doc.setLineWidth(0.12)
    doc.line(innerX, rowY + rowH, innerX + innerW, rowY + rowH)

    doc.setTextColor(DARK[0], DARK[1], DARK[2])
    doc.setFont('helvetica', isBold ? 'bold' : 'normal')
    doc.setFontSize(fontSize)
    const baseline = rowY + rowH / 2 + fontSize * 0.11

    doc.text(no, innerX + 2, baseline)
    doc.text(ghc(amount), amountX, baseline, { align: 'right' })

    doc.setFontSize(Math.min(fontSize, 5.7))
    const lines = doc.splitTextToSize(description, descW) as string[]
    if (lines.length > 1 && rowH >= 5.1) {
      doc.text(fitText(doc, lines[0], descW), descX, baseline - 1.3)
      doc.text(fitText(doc, lines[1], descW), descX, baseline + 1.3)
    } else {
      doc.text(fitText(doc, description, descW), descX, baseline)
    }
    rowY += rowH
  }

  drawRow('A', 'ARREARS (EARLIER TERMS)', Number(student.arrears || 0), false, true)
  if (items.length === 0) {
    drawRow('', 'No fee items for this term.', 0, false, false)
  } else {
    items.forEach((item, index) => {
      drawRow(String(index + 1), item.description, Number(item.amount || 0), false, false)
    })
  }

  // Sub-total is current-term fee items only; arrears are shown separately.
  doc.setFillColor(SOFT_PURPLE[0], SOFT_PURPLE[1], SOFT_PURPLE[2])
  doc.rect(innerX, rowY, innerW, subtotalH, 'F')
  doc.setDrawColor(LIGHT[0], LIGHT[1], LIGHT[2])
  doc.line(innerX, rowY + subtotalH, innerX + innerW, rowY + subtotalH)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(6.1)
  doc.setTextColor(DARK[0], DARK[1], DARK[2])
  doc.text('SUB-TOTAL (ITEMS ONLY)', descX, rowY + 3.4)
  doc.text(ghc(subtotal), amountX, rowY + 3.4, { align: 'right' })

  // TOTAL FOR TERM bar, right aligned.
  const barW = innerW * 0.64
  const barX = innerX + innerW - barW
  doc.setFillColor(PURPLE[0], PURPLE[1], PURPLE[2])
  doc.rect(barX, totalY, barW, totalH, 'F')
  doc.setTextColor(WHITE[0], WHITE[1], WHITE[2])
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7.4)
  doc.text('TOTAL FOR TERM', barX + 3, totalY + 5.3)
  doc.setFontSize(8.2)
  doc.text(ghc(totalForTerm), barX + barW - 3, totalY + 5.3, { align: 'right' })

  // Amount in words.
  doc.setDrawColor(LIGHT[0], LIGHT[1], LIGHT[2])
  doc.setLineWidth(0.2)
  doc.rect(innerX, wordsY, innerW, wordsH)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(6.0)
  doc.setTextColor(PURPLE[0], PURPLE[1], PURPLE[2])
  doc.text('BILL AMOUNT IN WORDS', innerX + 2.5, wordsY + 3.7)
  drawWrapped(doc, amountInWords(totalForTerm).toUpperCase(), innerX + 2.5, wordsY + 7.3, innerW - 5, 2.8, 2, 6.6, 'normal', DARK)

  // Notes / school account information.
  doc.setDrawColor(LIGHT[0], LIGHT[1], LIGHT[2])
  doc.rect(innerX, notesY, innerW, notesH)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(6.0)
  doc.setTextColor(PURPLE[0], PURPLE[1], PURPLE[2])
  doc.text('SCHOOL ACCOUNT INFORMATION / OTHER NOTES', innerX + 2.5, notesY + 3.7)
  const note = settings.bill_footer_note || DEFAULT_BILL_FOOTER_NOTE
  drawWrapped(doc, note, innerX + 2.5, notesY + 7.5, innerW - 5, 2.75, 3, 5.85, 'normal', GREY)
}

function drawBill(
  doc: jsPDF,
  student: ClassBillStudent,
  data: ClassBillData,
  x: number,
  y: number,
  w: number,
  h: number,
  options: BuildClassBillOptions
) {
  doc.setDrawColor(PURPLE[0], PURPLE[1], PURPLE[2])
  doc.setLineWidth(0.55)
  doc.rect(x, y, w, h)

  drawHeader(doc, student, data.settings, data.class_name, x, y, w, options.issueDate, options.logoDataUrl ?? null)
  drawFeeTable(doc, student, data.settings, x, y, w)
}

function drawDivider(doc: jsPDF) {
  const x = PAGE_W / 2
  doc.setDrawColor(PURPLE[0], PURPLE[1], PURPLE[2])
  doc.setLineWidth(0.35)
  doc.setLineDashPattern([1.4, 1.3], 0)
  doc.line(x, PAGE_MARGIN + 2, x, PAGE_H - PAGE_MARGIN - 2)
  doc.setLineDashPattern([], 0)
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve())
    else setTimeout(resolve, 0)
  })
}

/**
 * Builds one PDF for one class. Students without a bill should be filtered by
 * the caller; they are also filtered here as a safety net.
 *
 * The build yields to the browser every few bills so the progress message
 * (e.g. "Building BS6: 12 of 19 bills") actually paints while it works.
 */
export async function buildClassBillPdf(data: ClassBillData, options: BuildClassBillOptions): Promise<Blob> {
  const students = data.students.filter((student) => student.bill != null)
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true })

  if (students.length === 0) {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(14)
    doc.setTextColor(DARK[0], DARK[1], DARK[2])
    doc.text('No students with bills for this term.', PAGE_W / 2, PAGE_H / 2, { align: 'center' })
    return doc.output('blob')
  }

  for (let index = 0; index < students.length; index++) {
    const student = students[index]
    if (index > 0 && index % 2 === 0) doc.addPage('a4', 'landscape')
    const left = index % 2 === 0
    const x = left ? PAGE_MARGIN : PAGE_MARGIN + BILL_W + BILL_GAP
    drawBill(doc, student, data, x, PAGE_MARGIN, BILL_W, BILL_H, options)
    if (!left) drawDivider(doc)
    options.onProgress?.(index + 1, students.length)

    // Let React paint the progress text; otherwise the synchronous drawing
    // loop would finish before the browser gets a chance to repaint.
    if (options.onProgress && (index === 0 || (index + 1) % 4 === 0)) {
      await nextFrame()
    }
  }

  return doc.output('blob')
}

export function classBillFileName(className: string, academicYear: string, term: string): string {
  const safeClass = (className || 'Class').replace(/\//g, '-').replace(/[\\:*?"<>|]/g, '-').trim()
  const safeYear = (academicYear || '').replace(/\//g, '-')
  const safeTerm = (term || '').replace(/\s+/g, '')
  return `Bills-${safeClass}-${safeYear}-${safeTerm}.pdf`
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1200)
}
