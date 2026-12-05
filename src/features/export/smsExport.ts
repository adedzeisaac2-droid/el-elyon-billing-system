import type { SchoolSettings } from '../../lib/types'
import { getBalances, getStudentsDetailed } from '../../lib/data'
import { csvFilename, downloadCsv } from '../../lib/csv'

// Builds a CSV of students (either everyone or only those owing) together with
// their parent's name and contact number, ready to be used for SMS campaigns.
export async function exportOwingCsv(params: {
  settings: SchoolSettings
  scope: 'all' | 'owing'
  classId?: number | null
}): Promise<void> {
  const [rows, students] = await Promise.all([
    getBalances({ classId: params.classId ?? null, status: params.scope === 'owing' ? 'owing' : 'all' }),
    getStudentsDetailed(),
  ])

  const parentByStudent = new Map<number, { name: string; contact: string }>()
  for (const s of students as any[]) {
    parentByStudent.set(s.id, {
      name: s.parents?.full_name ?? s.parent_name ?? '',
      contact: s.parents?.contact_number ?? s.parent_contact ?? '',
    })
  }

  const csvRows = rows.map((r) => {
    const parent = parentByStudent.get(r.student_id)
    return [
      r.student_name,
      r.class_name ?? '',
      parent?.name ?? '',
      parent?.contact ?? '',
      Number(r.balance ?? 0).toFixed(2),
    ]
  })

  downloadCsv(csvFilename('owing-students'), ['Student Name', 'Class', 'Parent Name', 'Parent Contact', 'Amount Owed'], csvRows)
}
