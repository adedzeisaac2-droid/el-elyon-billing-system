// Client-side CSV generation with an Excel-friendly UTF-8 BOM.

export type CsvValue = string | number | null | undefined

function escapeField(value: CsvValue): string {
  if (value === null || value === undefined) return ''
  const text = String(value)
  // Wrap in quotes when the value contains a comma, quote, or newline.
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`
  }
  return text
}

export function buildCsv(headers: string[], rows: CsvValue[][]): string {
  const lines: string[] = []
  lines.push(headers.map(escapeField).join(','))
  for (const row of rows) {
    lines.push(row.map(escapeField).join(','))
  }
  return lines.join('\r\n')
}

// Prepends the BOM so Excel shows accented and currency characters correctly.
export function downloadCsv(filename: string, headers: string[], rows: CsvValue[][]): void {
  const csv = buildCsv(headers, rows)
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

export function csvFilename(prefix: string): string {
  const d = new Date()
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return `${prefix}-${iso}.csv`
}
