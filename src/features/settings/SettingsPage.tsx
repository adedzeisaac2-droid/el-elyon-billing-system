import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useSettings } from '../../context/SettingsContext'
import { useToast } from '../../context/ToastContext'
import { supabase } from '../../lib/supabase'
import { activateTerm, clearSchoolData, exportBackup, getTermPreview, type TermPreview } from '../../lib/data'
import { compressImage } from '../../lib/image'
import { DEFAULT_BILL_FOOTER_NOTE, type Term } from '../../lib/types'
import { Icon } from '../../shared/components/Icon'
import { ErrorBlock, PageHeader, SuccessBlock } from '../../shared/components/ui'
import * as XLSX from 'xlsx'

interface SettingsForm {
  school_name: string
  address: string
  phone: string
  email: string
  motto: string
  current_academic_year: string
  current_term: Term
  next_term_starts: string
  bill_footer_note: string
  receipt_footer_text: string
  currency_symbol: string
  allow_overpayment: boolean
}

async function uploadAsset(file: File, folder: string, maxBytes: number): Promise<string> {
  const { blob } = await compressImage(file, maxBytes)
  const path = `${folder}/${Date.now()}.jpg`
  const { error: uploadError } = await supabase.storage.from('school-assets').upload(path, blob, { contentType: 'image/jpeg', upsert: true })
  if (uploadError) throw uploadError
  const { data } = supabase.storage.from('school-assets').getPublicUrl(path)
  return data.publicUrl
}

const CONFIRM_TEXT = 'DELETE ALL LEARNER DATA'

export function SettingsPage() {
  const { settings, save, refresh } = useSettings()
  const toast = useToast()

  const [form, setForm] = useState<SettingsForm>({
    school_name: settings.school_name,
    address: settings.address,
    phone: settings.phone,
    email: settings.email ?? '',
    motto: settings.motto,
    current_academic_year: settings.current_academic_year,
    current_term: settings.current_term,
    next_term_starts: settings.next_term_starts ?? '',
    bill_footer_note: settings.bill_footer_note ?? DEFAULT_BILL_FOOTER_NOTE,
    receipt_footer_text: settings.receipt_footer_text,
    currency_symbol: settings.currency_symbol,
    allow_overpayment: settings.allow_overpayment,
  })
  const [logoUrl, setLogoUrl] = useState<string | null>(settings.logo_url)
  const [heroUrl, setHeroUrl] = useState<string | null>(settings.hero_photo_url ?? null)
  const [uploadingLogo, setUploadingLogo] = useState(false)
  const [uploadingHero, setUploadingHero] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  // Term activation
  const [termYear, setTermYear] = useState(settings.current_academic_year)
  const [termTerm, setTermTerm] = useState<Term>(settings.current_term)
  const [preview, setPreview] = useState<TermPreview | null>(null)
  const [termBusy, setTermBusy] = useState(false)
  const [termMsg, setTermMsg] = useState('')
  const [termErr, setTermErr] = useState('')
  const [confirmTerm, setConfirmTerm] = useState(false)

  // Danger zone
  const [backupBusy, setBackupBusy] = useState(false)
  const [backupDone, setBackupDone] = useState(false)
  const [clearText, setClearText] = useState('')
  const [clearBusy, setClearBusy] = useState(false)
  const [clearErr, setClearErr] = useState('')
  const [clearResult, setClearResult] = useState<string>('')
  const [showClearConfirm, setShowClearConfirm] = useState(false)

  useEffect(() => {
    setForm({
      school_name: settings.school_name,
      address: settings.address,
      phone: settings.phone,
      email: settings.email ?? '',
      motto: settings.motto,
      current_academic_year: settings.current_academic_year,
      current_term: settings.current_term,
      next_term_starts: settings.next_term_starts ?? '',
      bill_footer_note: settings.bill_footer_note ?? DEFAULT_BILL_FOOTER_NOTE,
      receipt_footer_text: settings.receipt_footer_text,
      currency_symbol: settings.currency_symbol,
      allow_overpayment: settings.allow_overpayment,
    })
    setLogoUrl(settings.logo_url)
    setHeroUrl(settings.hero_photo_url ?? null)
    setTermYear(settings.current_academic_year)
    setTermTerm(settings.current_term)
  }, [settings])

  useEffect(() => { void loadPreview() }, [])
  const loadPreview = async () => {
    try { setPreview(await getTermPreview()) } catch { /* ignore */ }
  }

  const handleLogo = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setError(''); setSaved(false); setUploadingLogo(true)
    try {
      const url = await uploadAsset(file, 'logo', 200 * 1024)
      setLogoUrl(url)
      toast.success('Logo uploaded. Save settings to apply it.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not upload the logo.')
    } finally { setUploadingLogo(false); e.target.value = '' }
  }

  const handleHero = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setError(''); setSaved(false); setUploadingHero(true)
    try {
      const url = await uploadAsset(file, 'hero', 500 * 1024)
      setHeroUrl(url)
      toast.success('Hero photo uploaded. Save settings to apply it.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not upload the hero photo.')
    } finally { setUploadingHero(false); e.target.value = '' }
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(''); setSaved(false)
    if (!form.school_name.trim()) { setError('School name is required.'); return }
    setSaving(true)
    try {
      await save({ ...form, logo_url: logoUrl, hero_photo_url: heroUrl } as any)
      toast.success('Settings saved.')
      setSaved(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save settings.')
    } finally { setSaving(false) }
  }

  const handleBackup = async () => {
    setBackupBusy(true); setClearErr('')
    try {
      const data = await exportBackup()
      const wb = XLSX.utils.book_new()
      const addSheet = (name: string, rows: any[]) => {
        const ws = XLSX.utils.json_to_sheet(rows && rows.length ? rows : [{}])
        if (!rows || rows.length === 0) XLSX.utils.sheet_add_aoa(ws, [['(no rows)']], { origin: 'A1' })
        XLSX.utils.book_append_sheet(wb, ws, name)
      }
      addSheet('students', data.students || [])
      addSheet('parents', data.parents || [])
      addSheet('bills', data.bills || [])
      addSheet('bill_items', data.bill_items || [])
      addSheet('payments', data.payments || [])
      addSheet('receipts', data.receipts || [])
      const stamp = new Date().toISOString().slice(0, 10)
      XLSX.writeFile(wb, `el-elyon-backup-${stamp}.xlsx`)
      setBackupDone(true)
      toast.success('Backup downloaded.')
    } catch (err) {
      setClearErr(err instanceof Error ? err.message : 'Could not download backup.')
    } finally { setBackupBusy(false) }
  }

  const handleClear = async () => {
    setClearBusy(true); setClearErr(''); setClearResult('')
    try {
      const res = await clearSchoolData(clearText)
      const d = res.deleted
      const msg = `Deleted: ${d.students} students, ${d.parents} parents, ${d.bills} bills, ${d.bill_items} bill items, ${d.payments} payments, ${d.receipts} receipts, ${d.parent_sessions} parent sessions.`
      setClearResult(msg)
      setClearText(''); setBackupDone(false); setShowClearConfirm(false)
      await loadPreview()
      toast.success('Learner data cleared.')
    } catch (err) {
      setClearErr(err instanceof Error ? err.message : 'Could not clear data.')
    } finally { setClearBusy(false) }
  }

  const handleActivateTerm = async () => {
    setTermBusy(true); setTermErr(''); setTermMsg('')
    try {
      const res = await activateTerm(termYear.trim(), termTerm)
      setTermMsg(`Term activated: ${res.new_academic_year} · ${res.new_term}. Previous: ${res.previous_academic_year ?? '—'} ${res.previous_term ?? ''}. Students still owing from previous term: ${res.owing_students_from_previous_term}.`)
      setConfirmTerm(false)
      await loadPreview()
      await refresh()
      toast.success('Term activated.')
    } catch (err) {
      setTermErr(err instanceof Error ? err.message : 'Could not activate term.')
    } finally { setTermBusy(false) }
  }

  return (
    <>
      <PageHeader title="School Settings" subtitle="Branding, term and receipt preferences." />

      <div className="panel">
        <div className="panel-heading">
          <div>
            <h3>School profile</h3>
            <p className="muted">These details appear on the landing page, sidebar, headers and printed receipts.</p>
          </div>
          <span className="section-tag">Admin only</span>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="school-name">School name</label>
              <input id="school-name" type="text" value={form.school_name} onChange={(e) => setForm((f) => ({ ...f, school_name: e.target.value }))} />
            </div>
            <div className="field">
              <label htmlFor="school-phone">Phone</label>
              <input id="school-phone" type="tel" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} placeholder="e.g. 0241234567" />
            </div>
            <div className="field">
              <label htmlFor="school-email">Email</label>
              <input id="school-email" type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} placeholder="e.g. info@school.edu.gh" />
            </div>
            <div className="field full">
              <label htmlFor="school-address">Address</label>
              <input id="school-address" type="text" value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} />
            </div>
            <div className="field full">
              <label htmlFor="school-motto">Motto</label>
              <input id="school-motto" type="text" value={form.motto} onChange={(e) => setForm((f) => ({ ...f, motto: e.target.value }))} />
            </div>

            <div className="field">
              <label htmlFor="currency-symbol">Currency symbol</label>
              <input id="currency-symbol" type="text" value={form.currency_symbol} onChange={(e) => setForm((f) => ({ ...f, currency_symbol: e.target.value }))} placeholder="e.g. GH₵" />
            </div>
            <div className="field">
              <label htmlFor="allow-overpayment">Allow overpayment</label>
              <div className="row" style={{ gap: 10, minHeight: 46 }}>
                <input id="allow-overpayment" type="checkbox" checked={form.allow_overpayment} onChange={(e) => setForm((f) => ({ ...f, allow_overpayment: e.target.checked }))} style={{ width: 18, height: 18, minHeight: 0 }} />
                <span className="muted small">Permit payments larger than the billed amount and keep the credit.</span>
              </div>
            </div>

            <div className="field">
              <label htmlFor="next-term-starts">Next term starts</label>
              <input id="next-term-starts" type="date" value={form.next_term_starts} onChange={(e) => setForm((f) => ({ ...f, next_term_starts: e.target.value }))} />
              <small className="muted">Shown as "NEXT TERM" on the printed class bills.</small>
            </div>

            <div className="field full">
              <label htmlFor="receipt-footer">Receipt footer text</label>
              <textarea id="receipt-footer" value={form.receipt_footer_text} onChange={(e) => setForm((f) => ({ ...f, receipt_footer_text: e.target.value }))} placeholder="e.g. Thank you for your payment." />
            </div>

            <div className="field full">
              <label htmlFor="bill-footer-note">Bill footer note</label>
              <textarea id="bill-footer-note" value={form.bill_footer_note} onChange={(e) => setForm((f) => ({ ...f, bill_footer_note: e.target.value }))} placeholder={DEFAULT_BILL_FOOTER_NOTE} />
              <small className="muted">Printed in the "School account information / other notes" box on class bill PDFs.</small>
            </div>

            <div className="field">
              <label>School logo</label>
              <div className="stack" style={{ gap: 10 }}>
                <div className="row" style={{ gap: 14, alignItems: 'center' }}>
                  {logoUrl ? <img src={logoUrl} alt="School logo" style={{ width: 72, height: 72, borderRadius: 14, objectFit: 'contain', border: '1px solid #cfe3ee', background: '#fff' }} /> : <div className="thumb thumb-lg" aria-hidden="true">{settings.school_name.charAt(0) || 'E'}</div>}
                  <div style={{ flex: 1 }}>
                    <input type="file" accept="image/*" onChange={handleLogo} disabled={uploadingLogo} />
                    <small className="muted">{uploadingLogo ? 'Uploading.' : 'Recommended: PNG with transparent background. Compressed before upload.'}</small>
                  </div>
                </div>
                {logoUrl && <button type="button" className="btn btn-danger" style={{ alignSelf: 'flex-start' }} onClick={() => setLogoUrl(null)}><Icon name="trash" size={16} />Remove logo</button>}
              </div>
            </div>

            <div className="field">
              <label>Landing page hero photo</label>
              <div className="stack" style={{ gap: 10 }}>
                {heroUrl ? <img src={heroUrl} alt="Hero preview" style={{ width: '100%', maxWidth: 360, height: 160, objectFit: 'cover', borderRadius: 14, border: '1px solid #cfe3ee' }} /> : <div style={{ width: '100%', maxWidth: 360, height: 120, borderRadius: 14, border: '1px dashed #b9dced', background: '#f7fcff', display:'flex', alignItems:'center', justifyContent:'center', color:'#64748B', fontSize:'0.85rem' }}>No hero photo uploaded</div>}
                <input type="file" accept="image/*" onChange={handleHero} disabled={uploadingHero} />
                <small className="muted">{uploadingHero ? 'Uploading.' : 'Recommended: landscape photo, at least 1200px wide, under 500 KB (compressed automatically).'}</small>
                {heroUrl && <button type="button" className="btn btn-danger" style={{ alignSelf: 'flex-start' }} onClick={() => setHeroUrl(null)}><Icon name="trash" size={16} />Remove hero photo</button>}
              </div>
            </div>
          </div>

          {error && <div style={{ marginTop: 14 }}><ErrorBlock message={error} /></div>}
          {saved && !error && <div style={{ marginTop: 14 }}><SuccessBlock>Settings saved.</SuccessBlock></div>}

          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={saving || uploadingLogo || uploadingHero}>
              <Icon name="check" size={18} />{saving ? 'Saving...' : 'Save settings'}
            </button>
          </div>
        </form>
      </div>

      <div className="panel">
        <div className="panel-heading">
          <div>
            <h3>Academic term</h3>
            <p className="muted">Activate the current academic year and term. This does not delete or change any bills, payments, or students.</p>
          </div>
          <span className="section-tag">Admin only</span>
        </div>

        <div className="notice" style={{ marginBottom: 14 }}>
          <strong>Current active term:</strong> {settings.current_academic_year} · {settings.current_term}
          {preview && <div className="muted small" style={{ marginTop: 6 }}>Students still owing from the current term: <strong style={{ color: preview.owing_students_from_current_term > 0 ? 'var(--red)' : 'inherit' }}>{preview.owing_students_from_current_term}</strong></div>}
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="term-year">Academic year</label>
            <input id="term-year" type="text" value={termYear} onChange={(e) => setTermYear(e.target.value)} placeholder="e.g. 2026/2027" />
            <small className="muted">Format: YYYY/YYYY (second = first + 1).</small>
          </div>
          <div className="field">
            <label htmlFor="term-term">Term</label>
            <select id="term-term" value={termTerm} onChange={(e) => setTermTerm(e.target.value as Term)}>
              {(['Term 1','Term 2','Term 3'] as Term[]).map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
        </div>

        {preview && preview.owing_students_from_current_term > 0 && (
          <div className="notice notice-red" style={{ marginTop: 14 }}>
            Warning: <strong>{preview.owing_students_from_current_term}</strong> student(s) still owe money from the current term ({preview.current_academic_year} · {preview.current_term}). Activating a new term will not delete those balances.
          </div>
        )}

        {termErr && <div style={{ marginTop: 14 }}><ErrorBlock message={termErr} /></div>}
        {termMsg && <div style={{ marginTop: 14 }}><SuccessBlock>{termMsg} <Link to="/bills">Go to Bills</Link> to create bills for the new term.</SuccessBlock></div>}

        <div className="form-actions">
          {!confirmTerm ? (
            <button type="button" className="btn btn-primary" onClick={() => setConfirmTerm(true)} disabled={termBusy}>Activate term</button>
          ) : (
            <div className="row wrap" style={{ gap: 10 }}>
              <span className="muted small">Confirm activation of <strong>{termYear} · {termTerm}</strong>?</span>
              <button type="button" className="btn btn-primary" onClick={handleActivateTerm} disabled={termBusy}>{termBusy ? 'Activating...' : 'Yes, activate term'}</button>
              <button type="button" className="btn btn-light" onClick={() => setConfirmTerm(false)} disabled={termBusy}>Cancel</button>
            </div>
          )}
        </div>
      </div>

      <div className="panel danger-zone">
        <div className="panel-heading">
          <div>
            <h3>Danger zone</h3>
            <p className="muted">Clear learner data only. Staff accounts, school settings, classes, and fee setup are kept. Use on a test copy first.</p>
          </div>
          <span className="section-tag">Admin only</span>
        </div>

        <div className="stack" style={{ gap: 14 }}>
          <div>
            <p className="muted small" style={{ marginBottom: 8 }}><strong>Step 1:</strong> Download a full backup (Excel: students, parents, bills, bill_items, payments, receipts). The clear button stays disabled until a backup downloads.</p>
            <button type="button" className="btn btn-light" onClick={handleBackup} disabled={backupBusy}><Icon name="download" size={16} /> {backupBusy ? 'Preparing backup...' : 'Download a full backup first'}</button>
            {backupDone && <span className="muted small" style={{ marginLeft: 10 }}>Backup downloaded.</span>}
          </div>

          <div>
            <p className="muted small" style={{ marginBottom: 8 }}><strong>Step 2:</strong> Type the exact confirmation text:</p>
            <code style={{ display: 'inline-block', padding: '6px 10px', background: '#fff', border: '1px solid #ecd7d7', borderRadius: 8, marginBottom: 8 }}>{CONFIRM_TEXT}</code>
            <input type="text" value={clearText} onChange={(e) => setClearText(e.target.value)} placeholder="Type confirmation text exactly" />
          </div>

          <div>
            <p className="muted small" style={{ marginBottom: 8 }}><strong>Step 3:</strong> Clear learner data (requires the exact text and a final confirmation).</p>
            <button type="button" className="btn btn-danger" disabled={!backupDone || clearText !== CONFIRM_TEXT || clearBusy} onClick={() => setShowClearConfirm(true)}>
              <Icon name="trash" size={16} /> Clear learner data
            </button>
          </div>

          {clearErr && <ErrorBlock message={clearErr} />}
          {clearResult && <SuccessBlock>{clearResult}</SuccessBlock>}
        </div>
      </div>

      {showClearConfirm && (
        <div className="modal-backdrop no-print" onClick={() => setShowClearConfirm(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h3>Final confirmation</h3>
            <p>This will permanently delete learner data from this database:</p>
            <ul style={{ margin: '10px 0 10px 18px' }}>
              <li><strong>{preview?.total_students ?? 0}</strong> students</li>
              <li><strong>{preview?.total_bills ?? 0}</strong> bills (and bill items)</li>
              <li><strong>{preview?.total_payments ?? 0}</strong> payments (and receipts)</li>
              <li>Parents with no remaining students, and parent sessions</li>
            </ul>
            <p className="muted small">Staff accounts, school settings, classes, and fee setup will NOT be deleted. This cannot be undone.</p>
            <div className="modal-actions">
              <button type="button" className="btn btn-light" onClick={() => setShowClearConfirm(false)} disabled={clearBusy}>Cancel</button>
              <button type="button" className="btn btn-danger" onClick={handleClear} disabled={clearBusy}>{clearBusy ? 'Clearing...' : 'Yes, clear learner data'}</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
