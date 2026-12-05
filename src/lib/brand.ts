export const BRAND = {
  poweredBy: 'Sir Isaac Technologies',
  contact: '0596607113',
  schoolName: 'El-Elyon Learning Centre',
} as const

export function currentYear(): number {
  return new Date().getFullYear()
}
