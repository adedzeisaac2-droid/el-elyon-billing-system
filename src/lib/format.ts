// Formatting helpers for money, dates and periods.

export function formatMoney(amount: number | null | undefined, symbol = 'GH₵'): string {
  const value = Number(amount ?? 0)
  const safe = Number.isFinite(value) ? value : 0
  const formatted = safe
    .toFixed(2)
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${symbol} ${formatted}`
}

export function formatNumber(value: number | null | undefined): string {
  const n = Number(value ?? 0)
  return (Number.isFinite(n) ? n : 0).toLocaleString('en-GB')
}

// Accepts "YYYY-MM-DD" (or any Date-parseable value) and returns DD/MM/YYYY.
export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—'
  let d: Date
  if (value instanceof Date) {
    d = value
  } else if (/^\d{4}-\d{2}-\d{2}/.test(value)) {
    const [y, m, day] = value.slice(0, 10).split('-').map(Number)
    d = new Date(y, m - 1, day)
  } else {
    d = new Date(value)
  }
  if (Number.isNaN(d.getTime())) return '—'
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const yyyy = d.getFullYear()
  return `${dd}/${mm}/${yyyy}`
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—'
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return `${formatDate(d)} ${time}`
}

export function todayISO(): string {
  const d = new Date()
  return toISODate(d)
}

export function toISODate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function startOfMonthISO(reference = new Date()): string {
  return toISODate(new Date(reference.getFullYear(), reference.getMonth(), 1))
}

export function endOfMonthISO(reference = new Date()): string {
  return toISODate(new Date(reference.getFullYear(), reference.getMonth() + 1, 0))
}

export function addDaysISO(reference: Date, days: number): string {
  const d = new Date(reference)
  d.setDate(d.getDate() + days)
  return toISODate(d)
}

// Monday-based start of the current week.
export function startOfWeekISO(reference = new Date()): string {
  const d = new Date(reference)
  const day = (d.getDay() + 6) % 7
  d.setDate(d.getDate() - day)
  return toISODate(d)
}

export function formatMethod(method: string | null | undefined): string {
  switch (method) {
    case 'cash':
      return 'Cash'
    case 'bank':
      return 'Bank'
    case 'momo_manual':
      return 'Mobile Money'
    case 'other':
      return 'Other'
    default:
      return method ?? '—'
  }
}

// Converts a number into words (used on printed bills).
export function amountInWords(amount: number, currencyName = 'cedis'): string {
  const total = Math.abs(Number(amount) || 0)
  let whole = Math.floor(total)
  let pesewas = Math.round((total - whole) * 100)
  // Guard against floating point rounding (e.g. 25.999 -> 100 pesewas).
  if (pesewas >= 100) {
    whole += 1
    pesewas = 0
  }

  const currency = whole === 1 ? singular(currencyName) : currencyName
  let out = `${numberToWords(whole)} ${currency}`
  if (pesewas > 0) {
    out += ` and ${numberToWords(pesewas)} ${pesewas === 1 ? 'pesewa' : 'pesewas'}`
  }
  return `${capitalise(out)} only`
}

function singular(word: string): string {
  return word.endsWith('s') ? word.slice(0, -1) : word
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function numberToWords(num: number): string {
  const ones = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
    'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
  const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

  if (num < 20) return ones[num]
  if (num < 100) {
    const t = Math.floor(num / 10)
    const r = num % 10
    return tens[t] + (r ? `-${ones[r]}` : '')
  }
  if (num < 1000) {
    const h = Math.floor(num / 100)
    const r = num % 100
    return `${ones[h]} hundred${r ? ` and ${numberToWords(r)}` : ''}`
  }
  if (num < 1_000_000) {
    const th = Math.floor(num / 1000)
    const r = num % 1000
    return `${numberToWords(th)} thousand${r ? ` ${numberToWords(r)}` : ''}`
  }
  if (num < 1_000_000_000) {
    const m = Math.floor(num / 1_000_000)
    const r = num % 1_000_000
    return `${numberToWords(m)} million${r ? ` ${numberToWords(r)}` : ''}`
  }
  const b = Math.floor(num / 1_000_000_000)
  const r = num % 1_000_000_000
  return `${numberToWords(b)} billion${r ? ` ${numberToWords(r)}` : ''}`
}
