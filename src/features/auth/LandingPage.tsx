import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { useSettings } from '../../context/SettingsContext'
import { useToast } from '../../context/ToastContext'
import { isSupabaseConfigured } from '../../lib/supabase'
import { Icon } from '../../shared/components/Icon'
import { ErrorBlock } from '../../shared/components/ui'
import { AppFooter } from '../../shared/components/AppFooter'
import { ThemeToggle } from '../../shared/components/ThemeToggle'

type View = null | 'parent' | 'staff'

export function LandingPage() {
  const { staff, parentSession, signInStaff, signInParent, setupAdmin, hasStaff } = useAuth()
  const { settings } = useSettings()
  const toast = useToast()
  const navigate = useNavigate()
  const [params] = useSearchParams()

  const [selectedRole, setSelectedRole] = useState<View>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Staff form
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  // Parent form
  const [wardName, setWardName] = useState('')
  const [contact, setContact] = useState('')
  // Setup form
  const [adminName, setAdminName] = useState('')
  const [adminUser, setAdminUser] = useState('')
  const [adminPw, setAdminPw] = useState('')
  const [adminPw2, setAdminPw2] = useState('')

  useEffect(() => {
    if (staff) navigate('/dashboard', { replace: true })
    else if (parentSession) navigate('/parent', { replace: true })
  }, [staff, parentSession, navigate])

  useEffect(() => {
    const v = params.get('view')
    if (v === 'parent') setSelectedRole('parent')
    if (v === 'staff') setSelectedRole('staff')
  }, [params])

  useEffect(() => {
    if (hasStaff === false) setSelectedRole('staff')
  }, [hasStaff])

  const onStaffLogin = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    if (!username.trim() || !password) { setError('Please enter your username and password.'); return }
    setBusy(true)
    const res = await signInStaff(username, password)
    setBusy(false)
    if (res.error) { setError(res.error); return }
    toast.success('Welcome back.')
    navigate('/dashboard', { replace: true })
  }

  const onParentLogin = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    if (!wardName.trim() || !contact.trim()) { setError("Enter your ward's full name and your contact number."); return }
    setBusy(true)
    const res = await signInParent(wardName, contact)
    setBusy(false)
    if (res.error) { setError(res.error); return }
    toast.success('Welcome.')
    navigate('/parent', { replace: true })
  }

  const onSetup = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    if (!adminName.trim() || !adminUser.trim() || !adminPw) { setError('Fill in all fields.'); return }
    if (adminPw.length < 6) { setError('Password must be at least 6 characters.'); return }
    if (adminPw !== adminPw2) { setError('Passwords do not match.'); return }
    setBusy(true)
    const res = await setupAdmin(adminName, adminUser, adminPw)
    setBusy(false)
    if (res.error) { setError(res.error); return }
    toast.success('Administrator account created.')
    navigate('/dashboard', { replace: true })
  }

  const showSetup = hasStaff === false && selectedRole === 'staff'
  const showStaff = selectedRole === 'staff' && !showSetup
  const showParent = selectedRole === 'parent'
  const showLogin = showStaff || showParent || showSetup

  const goChoose = () => { setError(''); setSelectedRole(null) }
  const goStaff = () => { setError(''); setSelectedRole('staff') }
  const goParent = () => { setError(''); setSelectedRole('parent') }

  return (
    <div className={`landing ${showLogin ? 'mobile-login-open' : ''}`}>
      <div className="landing-bg" aria-hidden="true">
        <svg className="landing-contours" viewBox="0 0 1200 700" preserveAspectRatio="none">
          <defs>
            <linearGradient id="lg1" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="var(--landing-grad-1)" />
              <stop offset="100%" stopColor="var(--landing-grad-2)" />
            </linearGradient>
          </defs>
          <rect width="1200" height="700" fill="url(#lg1)" />
          {[80,140,200,260,320,380,440,500,560,620].map((r, i) => (
            <circle key={i} cx="980" cy="180" r={r} fill="none" stroke="var(--landing-contour)" strokeWidth="1.2" opacity="0.7" />
          ))}
          {[60,120,180,240,300,360].map((r, i) => (
            <circle key={`b${i}`} cx="120" cy="620" r={r} fill="none" stroke="var(--landing-contour)" strokeWidth="1.2" opacity="0.6" />
          ))}
        </svg>
      </div>

      <div className="landing-shell">
        <header className="landing-nav">
          <div className="landing-brand">
            {settings.logo_url ? (
              <img src={settings.logo_url} alt="School logo" className="landing-logo" />
            ) : (
              <div className="landing-logo-fallback"><Icon name="students" size={22} /></div>
            )}
            <span className="landing-brand-name">{settings.school_name}</span>
          </div>
          <nav className="landing-nav-links">
            <button className={`landing-nav-link ${selectedRole === null ? 'active' : ''}`} onClick={goChoose}>Home</button>
            <button className={`landing-nav-link ${selectedRole === 'parent' ? 'active' : ''}`} onClick={goParent}>Parents</button>
            <button className={`landing-nav-link ${selectedRole === 'staff' ? 'active' : ''}`} onClick={goStaff}>Staff</button>
            <div className="landing-nav-theme"><ThemeToggle compact /></div>
            <a className="landing-contact-btn" href={settings.phone ? `tel:${settings.phone}` : '#contact'}>Contact</a>
          </nav>
        </header>

        <main className={`landing-hero ${showLogin ? 'login-mode' : ''}`}>
          <section className={`landing-left ${showLogin ? 'mobile-hidden' : ''}`}>
            <p className="landing-eyebrow">SCHOOL FEES PORTAL</p>
            <h1 className="landing-title">Welcome to<br /><span className="landing-title-accent">{settings.school_name}</span></h1>
            <p className="landing-sub">Fees, receipts and student records in one place. Simple for parents, powerful for staff.</p>

            <div className="landing-role-cards">
              <button className={`role-card ${showParent ? 'selected' : ''}`} onClick={goParent}>
                <div className="role-card-icon"><Icon name="users" size={22} /></div>
                <div>
                  <div className="role-card-title">Parents</div>
                  <div className="role-card-desc">Check your ward's fees and balance. Tap here</div>
                </div>
              </button>
              <button className={`role-card ${showStaff || showSetup ? 'selected' : ''}`} onClick={goStaff}>
                <div className="role-card-icon"><Icon name="user" size={22} /></div>
                <div>
                  <div className="role-card-title">Staff</div>
                  <div className="role-card-desc">Administrators, accountants and HR. Tap here</div>
                </div>
              </button>
            </div>

            <div className="landing-hero-photo">
              {settings.hero_photo_url ? (
                <img src={settings.hero_photo_url} alt="School" />
              ) : (
                <div className="landing-photo-placeholder">
                  {settings.logo_url ? <img src={settings.logo_url} alt="Logo" className="landing-photo-logo" /> : <Icon name="students" size={48} />}
                  <span>{settings.school_name}</span>
                </div>
              )}
            </div>
          </section>

          <section className={`landing-right ${!showLogin ? 'mobile-hidden-right' : ''}`}>
            <div className="landing-login-card">
              <div className="landing-login-sparkles" aria-hidden="true">
                <span>*</span><span className="s2">*</span><span className="s3">+</span>
              </div>

              {!isSupabaseConfigured && (
                <div style={{ marginBottom: 14 }}>
                  <ErrorBlock message="Supabase is not configured. Copy .env.example to .env.local and add your project URL and anon key." />
                </div>
              )}

              {showSetup ? (
                <>
                  <button type="button" className="mobile-back-btn" onClick={goChoose}><Icon name="arrow-left" size={16} /> Back</button>
                  <p className="landing-form-eyebrow">FIRST-TIME SETUP</p>
                  <h2 className="landing-form-title">Create the administrator account</h2>
                  <p className="landing-form-sub">This runs once. After this, only the administrator can create staff accounts.</p>
                  <form onSubmit={onSetup} className="landing-form">
                    <label className="landing-label">Full name
                      <input className="landing-input" value={adminName} onChange={(e) => setAdminName(e.target.value)} placeholder="e.g. School Administrator" autoComplete="name" />
                    </label>
                    <label className="landing-label">Username
                      <input className="landing-input" value={adminUser} onChange={(e) => setAdminUser(e.target.value)} placeholder="Choose a username" autoComplete="username" />
                    </label>
                    <label className="landing-label">Password
                      <input className="landing-input" type="password" value={adminPw} onChange={(e) => setAdminPw(e.target.value)} placeholder="At least 6 characters" autoComplete="new-password" />
                    </label>
                    <label className="landing-label">Confirm password
                      <input className="landing-input" type="password" value={adminPw2} onChange={(e) => setAdminPw2(e.target.value)} placeholder="Type the password again" autoComplete="new-password" />
                    </label>
                    {error && <ErrorBlock message={error} />}
                    <button type="submit" className="btn-primary-landing" disabled={busy}>{busy ? 'Creating account...' : 'Create administrator'}</button>
                  </form>
                </>
              ) : showParent ? (
                <>
                  <button type="button" className="mobile-back-btn" onClick={goChoose}><Icon name="arrow-left" size={16} /> Back</button>
                  <p className="landing-form-eyebrow">PARENT ACCESS</p>
                  <h2 className="landing-form-title">Sign in as Parent</h2>
                  <p className="landing-form-sub">See your ward's fees, payments and balance.</p>
                  <form onSubmit={onParentLogin} className="landing-form">
                    <label className="landing-label">Ward's full name
                      <input className="landing-input" value={wardName} onChange={(e) => setWardName(e.target.value)} placeholder="e.g. Kofi Mensah" autoComplete="off" />
                    </label>
                    <label className="landing-label">Parent contact number
                      <input className="landing-input" value={contact} onChange={(e) => setContact(e.target.value)} placeholder="e.g. 0241234567" inputMode="numeric" autoComplete="off" />
                    </label>
                    <p className="landing-hint">Your contact number is your password.</p>
                    {error && <ErrorBlock message={error} />}
                    <div className="landing-form-actions">
                      <button type="submit" className="btn-primary-landing" disabled={busy}>{busy ? 'Signing in...' : 'Sign In'}</button>
                      <button type="button" className="btn-outline-landing" onClick={goChoose}>Back</button>
                    </div>
                  </form>
                </>
              ) : showStaff ? (
                <>
                  <button type="button" className="mobile-back-btn" onClick={goChoose}><Icon name="arrow-left" size={16} /> Back</button>
                  <p className="landing-form-eyebrow">STAFF ACCESS</p>
                  <h2 className="landing-form-title">Sign in as Staff</h2>
                  <p className="landing-form-sub">Administrators, accountants and HR.</p>
                  <form onSubmit={onStaffLogin} className="landing-form">
                    <label className="landing-label">Username
                      <input className="landing-input" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Enter your username" autoComplete="username" />
                    </label>
                    <label className="landing-label">Password
                      <div className="landing-input-wrap">
                        <input className="landing-input" type={showPw ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password" autoComplete="current-password" />
                        <button type="button" className="landing-eye" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? 'Hide password' : 'Show password'}>
                          <Icon name={showPw ? 'eye-off' : 'eye'} size={18} />
                        </button>
                      </div>
                    </label>
                    <div className="landing-forgot-row">
                      <button type="button" className="landing-link-btn" onClick={() => setError('Forgot your password? Please contact the administrator to reset it.')}>Forgot password?</button>
                    </div>
                    {error && <ErrorBlock message={error} />}
                    <div className="landing-form-actions">
                      <button type="submit" className="btn-primary-landing" disabled={busy}>{busy ? 'Signing in...' : 'Sign In'}</button>
                      <button type="button" className="btn-outline-landing" onClick={goChoose}>Back</button>
                    </div>
                  </form>
                  <p className="landing-note">Staff accounts are created by the administrator.</p>
                </>
              ) : (
                <>
                  <p className="landing-form-eyebrow">STAFF ACCESS</p>
                  <h2 className="landing-form-title">Sign in as Staff</h2>
                  <p className="landing-form-sub">Administrators, accountants and HR.</p>
                  <form onSubmit={onStaffLogin} className="landing-form">
                    <label className="landing-label">Username
                      <input className="landing-input" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Enter your username" autoComplete="username" />
                    </label>
                    <label className="landing-label">Password
                      <div className="landing-input-wrap">
                        <input className="landing-input" type={showPw ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password" autoComplete="current-password" />
                        <button type="button" className="landing-eye" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? 'Hide password' : 'Show password'}>
                          <Icon name={showPw ? 'eye-off' : 'eye'} size={18} />
                        </button>
                      </div>
                    </label>
                    <div className="landing-forgot-row">
                      <button type="button" className="landing-link-btn" onClick={() => setError('Forgot your password? Please contact the administrator to reset it.')}>Forgot password?</button>
                    </div>
                    {error && <ErrorBlock message={error} />}
                    <div className="landing-form-actions">
                      <button type="submit" className="btn-primary-landing" disabled={busy}>{busy ? 'Signing in...' : 'Sign In'}</button>
                      <button type="button" className="btn-outline-landing desktop-back-btn" onClick={goChoose}>Back</button>
                    </div>
                  </form>
                  <p className="landing-note">Staff accounts are created by the administrator.</p>
                </>
              )}
            </div>
          </section>
        </main>

        <footer className={`landing-footer ${showLogin ? 'mobile-hidden' : ''}`} id="contact">
          <span>{settings.school_name}</span>
          <span className="landing-footer-dot">•</span>
          <span>{settings.address}</span>
          {settings.phone && <><span className="landing-footer-dot">•</span><span>Tel: {settings.phone}</span></>}
        </footer>
      </div>
      <div className={`landing-brand-footer-wrap ${showLogin ? 'mobile-hidden' : ''}`} style={{ position: 'relative', zIndex: 2 }}>
        <AppFooter />
      </div>
    </div>
  )
}





