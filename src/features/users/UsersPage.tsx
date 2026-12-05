import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { extractStoragePath, requireToken, rpc } from '../../lib/api'
import { setStaffPhoto } from '../../lib/data'
import { formatDate } from '../../lib/format'
import { compressImage } from '../../lib/image'
import { supabase } from '../../lib/supabase'
import { ROLE_LABELS, type Role, type StaffProfile } from '../../lib/types'
import { ConfirmDialog } from '../../shared/components/ConfirmDialog'
import { Icon } from '../../shared/components/Icon'
import { StatCard } from '../../shared/components/StatCard'
import { EmptyState, ErrorBlock, LoadingBlock, PageHeader } from '../../shared/components/ui'

const ROLE_OPTIONS: Role[] = ['accountant', 'hr', 'admin']
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

function initials(name: string) { return (name || 'U').split(' ').filter(Boolean).map(p=>p[0]).slice(0,2).join('').toUpperCase() }

export function UsersPage() {
  const toast = useToast()
  const { staff: currentUser } = useAuth()

  const [profiles, setProfiles] = useState<StaffProfile[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const [fullName, setFullName] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<Role>('accountant')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editRole, setEditRole] = useState<Role>('accountant')
  const [editPassword, setEditPassword] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [photoBusyId, setPhotoBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const token = requireToken()
      const rows = await rpc<StaffProfile[]>('list_staff', { p_token: token })
      setProfiles((rows ?? []) as StaffProfile[])
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load user accounts.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const resetCreate = () => { setFullName(''); setUsername(''); setPassword(''); setRole('accountant'); setCreateError('') }

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault()
    setCreateError('')
    if (!fullName.trim()) { setCreateError('Full name is required.'); return }
    if (!username.trim() || username.trim().length < 3) { setCreateError('Username must be at least 3 characters.'); return }
    if (password.length < 6) { setCreateError('Password must be at least 6 characters.'); return }
    setCreating(true)
    try {
      const token = requireToken()
      await rpc('create_staff', { p_token: token, p_username: username.trim(), p_password: password, p_full_name: fullName.trim(), p_role: role })
      toast.success('User account created.')
      resetCreate()
      await load()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not create the account.'
      setCreateError(msg); toast.error(msg)
    } finally { setCreating(false) }
  }

  const startEdit = (p: StaffProfile) => { setEditingId(p.id); setEditName(p.full_name); setEditRole(p.role); setEditPassword('') }
  const cancelEdit = () => { setEditingId(null); setEditName(''); setEditPassword('') }

  const saveEdit = async (e: FormEvent) => {
    e.preventDefault()
    if (!editingId) return
    if (!editName.trim()) { toast.error('Full name is required.'); return }
    if (editPassword && editPassword.length < 6) { toast.error('New password must be at least 6 characters.'); return }
    setSavingEdit(true)
    try {
      const token = requireToken()
      await rpc('update_staff', { p_token: token, p_user_id: editingId, p_full_name: editName.trim(), p_role: editRole, p_password: editPassword || null })
      toast.success('User updated.')
      cancelEdit(); await load()
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Could not update the user.') }
    finally { setSavingEdit(false) }
  }

  const toggleActive = async (p: StaffProfile) => {
    if (p.id === currentUser?.user_id && p.is_active) { toast.error('You cannot deactivate your own account.'); return }
    try {
      const token = requireToken()
      await rpc('set_staff_active', { p_token: token, p_user_id: p.id, p_active: !p.is_active })
      toast.success(p.is_active ? 'Account deactivated.' : 'Account reactivated.')
      await load()
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Could not update the account.') }
  }

  const deleteProfile = async (id: string) => {
    if (id === currentUser?.user_id) { toast.error('You cannot delete your own account.'); return }
    try {
      const token = requireToken()
      await rpc('delete_staff', { p_token: token, p_user_id: id })
      toast.success('Account deleted.'); await load()
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Could not delete the account.') }
  }

  const uploadPhoto = async (profile: StaffProfile, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) { toast.error('Please choose a JPG, PNG, or WEBP image.'); e.target.value=''; return }
    if (file.size > 5 * 1024 * 1024) { toast.error('Image is too large. Maximum size is 5 MB.'); e.target.value=''; return }
    setPhotoBusyId(profile.id)
    try {
      const { blob } = await compressImage(file, 300 * 1024, 800)
      const path = `staff/${profile.id}.jpg`
      const { error: uploadError } = await supabase.storage.from('school-assets').upload(path, blob, { contentType: 'image/jpeg', upsert: true })
      if (uploadError) throw uploadError
      const { data } = supabase.storage.from('school-assets').getPublicUrl(path)
      await setStaffPhoto(profile.id, data.publicUrl)
      toast.success('Photo updated.')
      await load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not upload photo.')
    } finally { setPhotoBusyId(null); e.target.value='' }
  }

  const removePhoto = async (profile: StaffProfile) => {
    if (!profile.photo_url) return
    setPhotoBusyId(profile.id)
    try {
      const token = requireToken()
      const path = extractStoragePath(profile.photo_url, 'school-assets')
      await setStaffPhoto(profile.id, null)
      if (path) {
        try { await rpc('admin_delete_storage_object', { p_token: token, p_bucket: 'school-assets', p_object_path: path }) } catch { /* ignore - URL already cleared */ }
      }
      toast.success('Photo removed.')
      await load()
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Could not remove photo.') }
    finally { setPhotoBusyId(null) }
  }

  const activeCount = profiles.filter((p) => p.is_active).length
  const adminCount = profiles.filter((p) => p.role === 'admin').length

  return (
    <>
      <PageHeader title="User Accounts" subtitle="Manage staff access to the portal." />

      <div className="stats-grid">
        <StatCard label="Total accounts" value={profiles.length} icon="users" tone="blue" />
        <StatCard label="Active" value={activeCount} icon="check" tone="green" />
        <StatCard label="Administrators" value={adminCount} icon="user" tone="purple" />
      </div>

      <div className="grid-2">
        <div className="panel">
          <div className="panel-heading">
            <div><h3>Create user</h3><p className="muted">Add an Accountant, HR, or Admin account.</p></div>
            <span className="section-tag">Admin only</span>
          </div>

          <form onSubmit={handleCreate}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="new-user-name">Full name</label>
                <input id="new-user-name" type="text" value={fullName} onChange={(e) => setFullName(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="new-user-username">Username</label>
                <input id="new-user-username" type="text" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="e.g. ama.mensah" />
              </div>
              <div className="field">
                <label htmlFor="new-user-password">Password</label>
                <input id="new-user-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                <small className="muted">At least 6 characters.</small>
              </div>
              <div className="field">
                <label htmlFor="new-user-role">Role</label>
                <select id="new-user-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
                  {ROLE_OPTIONS.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                </select>
              </div>
            </div>
            {createError && <div style={{ marginTop: 14 }}><ErrorBlock message={createError} /></div>}
            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={creating}><Icon name="plus" size={18} />{creating ? 'Creating…' : 'Create account'}</button>
              <button type="button" className="btn btn-light" onClick={resetCreate} disabled={creating}>Clear</button>
            </div>
          </form>
        </div>

        <div className="panel">
          <div className="panel-heading">
            <div><h3>Role access</h3><p className="muted">What each role can do.</p></div>
          </div>
          <ul className="list-clean">
            <li><strong>Administrator</strong><span className="muted"> - full access, including settings, user accounts and delete.</span></li>
            <li><strong>Accountant</strong><span className="muted"> - students, billing, record payments, print receipts, reports/transactions.</span></li>
            <li><strong>HR</strong><span className="muted"> - read-only totals and transactions dashboard. No create/edit/delete/reprint.</span></li>
          </ul>
          <p className="muted small" style={{ marginTop: 12 }}>Staff sign in with username and password. Admin can upload or remove a staff photo.</p>
        </div>
      </div>

      <div className="panel">
        <div className="panel-heading">
          <div><h3>All accounts</h3><p className="muted">Update role, reset a password, activate/deactivate, or manage photos.</p></div>
        </div>

        {loading ? <LoadingBlock label="Loading accounts…" /> : loadError ? <ErrorBlock message={loadError} /> : profiles.length === 0 ? <EmptyState message="No user accounts found." /> : (
          <div className="table-wrap">
            <table className="data-table stack-mobile">
              <thead><tr><th>Photo</th><th>Full name</th><th>Username</th><th>Role</th><th>Status</th><th>Created</th><th className="text-right">Actions</th></tr></thead>
              <tbody>
                {profiles.map((p) => (
                  <tr key={p.id}>
                    <td data-label="Photo">
                      <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                        {p.photo_url ? <img className="thumb" src={p.photo_url} alt={p.full_name} style={{ objectFit: 'cover' }} /> : <div className="thumb">{initials(p.full_name)}</div>}
                      </div>
                    </td>
                    <td className="cell-primary" data-label="Name">
                      {p.full_name}{p.id === currentUser?.user_id && <span className="muted small"> (you)</span>}
                    </td>
                    <td data-label="Username">{p.username}</td>
                    <td data-label="Role"><span className="badge badge-neutral">{ROLE_LABELS[p.role]}</span></td>
                    <td data-label="Status"><span className={`badge ${p.is_active ? 'badge-active' : 'badge-inactive'}`}>{p.is_active ? 'Active' : 'Inactive'}</span></td>
                    <td data-label="Created">{formatDate(p.created_at)}</td>
                    <td data-label="Actions">
                      <div className="table-actions" style={{ flexWrap: 'wrap' }}>
                        <label className={`btn btn-light btn-icon ${photoBusyId===p.id ? 'disabled' : ''}`} title="Upload photo" style={{ cursor: photoBusyId===p.id ? 'wait' : 'pointer' }}>
                          <Icon name="upload" size={16} />
                          <input type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }} disabled={photoBusyId===p.id} onChange={(e) => void uploadPhoto(p, e)} />
                        </label>
                        {p.photo_url && <button type="button" className="btn btn-light btn-icon" title="Remove photo" disabled={photoBusyId===p.id} onClick={() => void removePhoto(p)}><Icon name="close" size={16} /></button>}
                        <button type="button" className="btn btn-light btn-icon" title="Edit" onClick={() => startEdit(p)}><Icon name="edit" size={16} /></button>
                        <button type="button" className={`btn btn-icon ${p.is_active ? 'btn-light' : 'btn-outline'}`} title={p.is_active ? 'Deactivate' : 'Reactivate'} disabled={p.id === currentUser?.user_id} onClick={() => void toggleActive(p)}>
                          <Icon name={p.is_active ? 'close' : 'check'} size={16} />
                        </button>
                        <button type="button" className="btn btn-danger btn-icon" title="Delete" disabled={p.id === currentUser?.user_id} onClick={() => setConfirmDeleteId(p.id)}><Icon name="trash" size={16} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editingId && (
        <div className="modal-backdrop no-print" onClick={cancelEdit}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h3>Edit user</h3>
            <p className="muted small">Leave password blank to keep the current one.</p>
            <form onSubmit={saveEdit} className="stack" style={{ gap: 12, marginTop: 12 }}>
              <div className="field"><label>Full name</label><input value={editName} onChange={(e) => setEditName(e.target.value)} /></div>
              <div className="field"><label>Role</label><select value={editRole} onChange={(e) => setEditRole(e.target.value as Role)}>{ROLE_OPTIONS.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</select></div>
              <div className="field"><label>New password (optional)</label><input type="password" autoComplete="new-password" value={editPassword} onChange={(e) => setEditPassword(e.target.value)} /></div>
              <div className="modal-actions">
                <button type="button" className="btn btn-light" onClick={cancelEdit}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={savingEdit}>{savingEdit ? 'Saving…' : 'Save changes'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {confirmDeleteId && (
        <ConfirmDialog title="Delete account" message="This will permanently remove the user account. This cannot be undone." confirmLabel="Delete" danger onConfirm={() => { const id = confirmDeleteId; setConfirmDeleteId(null); void deleteProfile(id) }} onCancel={() => setConfirmDeleteId(null)} />
      )}
    </>
  )
}
