import { TERM_OPTIONS, useSettings } from '../../context/SettingsContext'
import type { Term } from '../../lib/types'

export interface Period {
  academicYear: string
  term: Term
}

interface PeriodFilterProps {
  value: Period
  onChange: (period: Period) => void
  yearOptions?: string[]
  idPrefix?: string
}

export function PeriodFilter({ value, onChange, yearOptions, idPrefix = 'pf' }: PeriodFilterProps) {
  const { settings } = useSettings()

  const years = yearOptions ?? buildYearOptions(settings.current_academic_year)

  return (
    <div className="row wrap" style={{ gap: 10 }}>
      <div className="field" style={{ minWidth: 150 }}>
        <label htmlFor={`${idPrefix}-year`}>Academic year</label>
        <select
          id={`${idPrefix}-year`}
          value={value.academicYear}
          onChange={(e) => onChange({ ...value, academicYear: e.target.value })}
        >
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      </div>
      <div className="field" style={{ minWidth: 130 }}>
        <label htmlFor={`${idPrefix}-term`}>Term</label>
        <select
          id={`${idPrefix}-term`}
          value={value.term}
          onChange={(e) => onChange({ ...value, term: e.target.value as Term })}
        >
          {TERM_OPTIONS.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}

function buildYearOptions(current: string): string[] {
  const start = Number(current.split('/')[0])
  const base = Number.isFinite(start) ? start : new Date().getFullYear()
  const list: string[] = []
  for (let y = base - 2; y <= base + 2; y++) list.push(`${y}/${y + 1}`)
  return list
}
