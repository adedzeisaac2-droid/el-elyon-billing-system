import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useToast } from '../../context/ToastContext'
import { requireToken, rpc } from '../../lib/api'
import { listClassesAdmin } from '../../lib/data'
import type { ClassRow } from '../../lib/types'
import { Icon } from '../../shared/components/Icon'
import { EmptyState, ErrorBlock, LoadingBlock, PageHeader } from '../../shared/components/ui'

function errorText(e: unknown): string { return e instanceof Error ? e.message : 'Something went wrong. Please try again.' }

export function ClassesPage() {
  const toast = useToast()
  const [rows, setRows] = useState<ClassRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [sortOrder, setSortOrder] = useState('')
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editName, setEditName] = useState('')
  const [editOrder, setEditOrder] = useState('')
  const [editActive, setEditActive] = useState(true)
  const [confirm, setConfirm] = useState<{ mode: 'deactivate' | 'delete'; row: ClassRow } | null>(null)
  const [deleteText, setDeleteText] = useState('')

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try { setRows(await listClassesAdmin()) } catch (e) { setError(errorText(e)) } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const nextOrder = useMemo(() => {
    const assigned = new Set(rows.map((row) => row.sort_order))
    for (let order = 0; order <= 999; order++) {
      if (!assigned.has(order)) return String(order)
    }
    return ''
  }, [rows])

  const resetAdd = () => { setName(''); setSortOrder('') }
  const startEdit = (r: ClassRow) => { setEditingId(r.id); setEditName(r.name); setEditOrder(String(r.sort_order ?? 0)); setEditActive(!!r.is_active) }
  const cancelEdit = () => { setEditingId(null); setEditName(''); setEditOrder(''); setEditActive(true) }

  const addClass = async (e: FormEvent) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) { toast.error('Class name is required.'); return }
    if (trimmed.length > 40) { toast.error('Class name must be 40 characters or less.'); return }
    const order = sortOrder.trim() === '' ? null : Number(sortOrder)
    if (order !== null && (!Number.isInteger(order) || order < 0 || order > 999)) { toast.error('Order must be a whole number from 0 to 999.'); return }
    setSaving(true)
    try {
      await rpc('create_class', { p_token: requireToken(), p_name: trimmed, p_sort_order: order })
      toast.success('Class added.')
      resetAdd(); await load()
    } catch (err) { toast.error(errorText(err)) } finally { setSaving(false) }
  }

  const saveEdit = async (row: ClassRow) => {
    const trimmed = editName.trim()
    if (!trimmed) { toast.error('Class name is required.'); return }
    if (trimmed.length > 40) { toast.error('Class name must be 40 characters or less.'); return }
    const order = Number(editOrder)
    if (!Number.isInteger(order) || order < 0 || order > 999) { toast.error('Order must be a whole number from 0 to 999.'); return }
    try {
      await rpc('update_class', { p_token: requireToken(), p_id: row.id, p_name: trimmed, p_sort_order: order, p_is_active: editActive })
      toast.success('Class updated.')
      cancelEdit(); await load()
    } catch (err) { toast.error(errorText(err)) }
  }

  const toggleActive = async (row: ClassRow) => {
    if (row.is_active) { setConfirm({ mode: 'deactivate', row }); return }
    try {
      await rpc('update_class', { p_token: requireToken(), p_id: row.id, p_name: row.name, p_sort_order: row.sort_order, p_is_active: true })
      toast.success('Class reactivated.'); await load()
    } catch (err) { toast.error(errorText(err)) }
  }

  const confirmAction = async () => {
    if (!confirm) return
    const row = confirm.row
    try {
      if (confirm.mode === 'deactivate') {
        await rpc('update_class', { p_token: requireToken(), p_id: row.id, p_name: row.name, p_sort_order: row.sort_order, p_is_active: false })
        toast.success('Class deactivated.')
      } else {
        if (deleteText.trim() !== row.name) { toast.error('Type the class name exactly to confirm deletion.'); return }
        await rpc('delete_class', { p_token: requireToken(), p_id: row.id })
        toast.success('Class deleted.')
      }
      setConfirm(null); setDeleteText(''); await load()
    } catch (err) { toast.error(errorText(err)) }
  }

  return (
    <div>
      <PageHeader title="Classes" subtitle="Create and manage the classes used across the portal." />

      <div className="panel">
        <div className="panel-heading">
          <div>
            <span className="section-tag">Add class</span>
            <h3>New class</h3>
            <p className="muted">Classes are created by the admin only. Excel imports do not create classes.</p>
          </div>
        </div>
        <form onSubmit={addClass}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="class-name">Name</label>
              <input id="class-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="e.g. Basic 7" />
            </div>
            <div className="field">
              <label htmlFor="class-order">Order</label>
              <input id="class-order" type="number" min={0} max={999} value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} placeholder={nextOrder} />
              <small className="muted">Leave blank to use the next free number.</small>
            </div>
          </div>
          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={saving}><Icon name="plus" size={16} /> {saving ? 'Adding...' : 'Add class'}</button>
          </div>
        </form>
        <div className="notice" style={{ marginTop: 14 }}>
          A class with students or fee items cannot be deleted. Deactivate it instead. Deactivated classes stay on existing records but cannot be chosen for new students or fee items.
        </div>
      </div>

      <div className="panel" style={{ marginTop: 18 }}>
        <div className="panel-heading">
          <div>
            <span className="section-tag">All classes</span>
            <h3>Class list</h3>
            <p className="muted">The default classes (Nursery to Basic 6) stay until you delete or deactivate them.</p>
          </div>
        </div>
        {loading ? <LoadingBlock /> : error ? <ErrorBlock message={error} /> : rows.length === 0 ? <EmptyState message="No classes yet. Add one above." /> : (
          <div className="table-wrap">
            <table className="data-table stack-mobile">
              <thead><tr><th>Name</th><th>Order</th><th>Students</th><th>Fee items</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const editing = editingId === r.id
                  const canDelete = (r.students_count ?? 0) === 0 && (r.fee_items_count ?? 0) === 0
                  return (
                    <tr key={r.id}>
                      <td data-label="Name" className="cell-primary">
                        {editing ? <input value={editName} onChange={(e) => setEditName(e.target.value)} maxLength={40} /> : r.name}
                      </td>
                      <td data-label="Order" style={{ width: 110 }}>
                        {editing ? <input type="number" min={0} max={999} value={editOrder} onChange={(e) => setEditOrder(e.target.value)} style={{ width: 90 }} /> : r.sort_order}
                      </td>
                      <td data-label="Students">{r.students_count ?? 0}</td>
                      <td data-label="Fee items">{r.fee_items_count ?? 0}</td>
                      <td data-label="Status"><span className={`badge ${r.is_active ? 'badge-active' : 'badge-inactive'}`}>{r.is_active ? 'Active' : 'Inactive'}</span></td>
                      <td data-label="Actions">
                        <div className="table-actions">
                          {editing ? (
                            <>
                              <button type="button" className="btn btn-primary btn-sm" onClick={() => void saveEdit(r)}><Icon name="check" size={14} /> Save</button>
                              <button type="button" className="btn btn-light btn-sm" onClick={cancelEdit}>Cancel</button>
                            </>
                          ) : (
                            <>
                              <button type="button" className="btn btn-light btn-sm" onClick={() => startEdit(r)}><Icon name="edit" size={14} /> Edit</button>
                              <button type="button" className={`btn btn-sm ${r.is_active ? 'btn-outline' : 'btn-light'}`} onClick={() => void toggleActive(r)}>{r.is_active ? 'Deactivate' : 'Activate'}</button>
                              {canDelete && <button type="button" className="btn btn-danger btn-sm" onClick={() => { setDeleteText(''); setConfirm({ mode: 'delete', row: r }) }}><Icon name="trash" size={14} /> Delete</button>}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {confirm && (
        <div className="modal-backdrop no-print" onClick={() => { if (deleteText === '' || confirm.mode !== 'delete') { /* allow */ } setConfirm(null); setDeleteText('') }}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h3>{confirm.mode === 'deactivate' ? 'Deactivate class' : 'Delete class'}</h3>
            {confirm.mode === 'deactivate' ? (
              <p>Deactivate <strong>{confirm.row.name}</strong>? Existing students stay in this class, but it cannot be chosen for new students or fee items.</p>
            ) : (
              <>
                <p>This will permanently delete <strong>{confirm.row.name}</strong>. This is only allowed because it has no students and no fee items.</p>
                <p className="small muted" style={{ marginBottom: 10 }}>Type the class name to confirm: <strong>{confirm.row.name}</strong></p>
                <input value={deleteText} onChange={(e) => setDeleteText(e.target.value)} placeholder="Class name" />
              </>
            )}
            <div className="modal-actions">
              <button type="button" className="btn btn-light" onClick={() => { setConfirm(null); setDeleteText('') }}>Cancel</button>
              <button type="button" className={`btn ${confirm.mode === 'delete' ? 'btn-danger' : 'btn-primary'}`} onClick={() => void confirmAction()} disabled={confirm.mode === 'delete' && deleteText.trim() !== confirm.row.name}>
                {confirm.mode === 'deactivate' ? 'Deactivate class' : 'Delete class'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
