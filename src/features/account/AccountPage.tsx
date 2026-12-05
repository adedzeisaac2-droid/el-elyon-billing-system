import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { useSettings } from '../../context/SettingsContext'
import { useToast } from '../../context/ToastContext'
import { extractStoragePath, requireToken, rpc } from '../../lib/api'
import { setStaffPhoto } from '../../lib/data'
import { compressImage } from '../../lib/image'
import { supabase } from '../../lib/supabase'
import { ROLE_LABELS } from '../../lib/types'
import { Icon } from '../../shared/components/Icon'
import { ErrorBlock, PageHeader } from '../../shared/components/ui'

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

export function AccountPage() {
  const { staff, signOut, refreshStaff } = useAuth()
  const { settings } = useSettings()
  const toast = useToast()
  const navigate = useNavigate()

  const [currentPassword, setCurrentPassword] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [photoBusy, setPhotoBusy] = useState(false)

  const initials = useMemo(() => (staff?.full_name || 'Staff').split(' ').map((p) => p.charAt(0)).slice(0, 2).join('').toUpperCase(), [staff?.full_name])

  if (!staff) return <ErrorBlock message="Your session could not be loaded. Please sign in again." />

  const uploadPhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) { toast.error('Please choose a JPG, PNG, or WEBP image.'); e.target.value=''; return }
    if (file.size > 5 * 1024 * 1024) { toast.error('Image is too large. Maximum size is 5 MB.'); e.target.value=''; return }
    setPhotoBusy(true)
    try {
      const { blob } = await compressImage(file, 300 * 1024, 800)
      const path = `staff/${staff.user_id}.jpg`
      const { error: uploadError } = await supabase.storage.from('school-assets').upload(path, blob, { contentType: 'image/jpeg', upsert: true })
      if (uploadError) throw uploadError
      const { data } = supabase.storage.from('school-assets').getPublicUrl(path)
      await setStaffPhoto(staff.user_id, data.publicUrl)
      await refreshStaff()
      toast.success('Profile photo updated.')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not upload photo.')
    } finally { setPhotoBusy(false); e.target.value='' }
  }

  const removePhoto = async () => {
    if (!staff.photo_url) return
    setPhotoBusy(true)
    try {
      const token = requireToken()
      const path = extractStoragePath(staff.photo_url, 'school-assets')
      await setStaffPhoto(staff.user_id, null)
      if (path) { try { await rpc('admin_delete_storage_object', { p_token: token, p_bucket: 'school-assets', p_object_path: path }) } catch { /* ignore */ } }
      await refreshStaff()
      toast.success('Profile photo removed.')
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Could not remove photo.') }
    finally { setPhotoBusy(false) }
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (password.length < 6) { toast.error('Password must be at least 6 characters.'); return }
    if (password !== confirm) { toast.error('Passwords do not match.'); return }
    setBusy(true)
    try {
      const token = requireToken()
      await rpc('change_own_password', { p_token: token, p_old_password: currentPassword, p_new_password: password })
      toast.success('Password changed. Please sign in again.')
      await signOut()
      navigate('/', { replace: true })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not change password.')
    } finally { setBusy(false) }
  }

  return (
    <>
      <PageHeader title="My Account" subtitle="Your profile and password." />

      <div className="grid-2">
        <div className="panel">
          <div className="panel-heading">
            <div><h3>Profile</h3><p className="muted">Your account details and photo.</p></div>
          </div>

          <div className="row" style={{ gap: 16, alignItems: 'center', marginBottom: 16, flexWrap: 'wrap' }}>
            {staff.photo_url ? <img src={staff.photo_url} alt={staff.full_name} style={{ width: 84, height: 84, borderRadius: 18, objectFit: 'cover', border: '1px solid #dbe7f0' }} /> : <div className="avatar avatar-lg">{initials}</div>}
            <div>
              <strong style={{ display: 'block', fontSize: '1.05rem' }}>{staff.full_name}</strong>
              <span className="muted">{ROLE_LABELS[staff.role]}</span>
              <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                <label className={`btn btn-light ${photoBusy ? 'disabled' : ''}`} style={{ cursor: photoBusy ? 'wait' : 'pointer' }}>
                  <Icon name="upload" size={16} /> {photoBusy ? 'Uploading…' : 'Upload photo'}
                  <input type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }} disabled={photoBusy} onChange={uploadPhoto} />
                </label>
                {staff.photo_url && <button type="button" className="btn btn-danger" onClick={removePhoto} disabled={photoBusy}><Icon name="trash" size={16} /> Remove</button>}
              </div>
              <small className="muted" style={{ display: 'block', marginTop: 8 }}>JPG/PNG/WEBP, max 5 MB (compressed before upload).</small>
            </div>
          </div>

          <div className="info-list">
            <div><span className="muted">Username</span><strong>{staff.username || '—'}</strong></div>
            <div><span className="muted">School</span><strong>{settings.school_name}</strong></div>
          </div>
        </div>

        <div className="panel">
          <div className="panel-heading">
            <div><h3>Change password</h3><p className="muted">Use a password you can remember.</p></div>
          </div>

          <form onSubmit={handleSubmit} className="stack" style={{ gap: 14 }}>
            <div className="field">
              <label htmlFor="current-password">Current password</label>
              <input id="current-password" type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" />
            </div>
            <div className="field">
              <label htmlFor="new-password">New password</label>
              <input id="new-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
            </div>
            <div className="field">
              <label htmlFor="confirm-password">Confirm new password</label>
              <input id="confirm-password" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
            </div>
            <div>
              <button type="submit" className="btn btn-primary" disabled={busy}><Icon name="check" size={16} /> {busy ? 'Saving…' : 'Change password'}</button>
            </div>
          </form>
        </div>
      </div>
    </>
  )
}
