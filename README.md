# El-Elyon Learning Centre — Fees & Bills Portal

School fees management web app for **El-Elyon Learning Centre** (Hwidiem, Asante Akim North, Ghana).

Built with **React + Vite + TypeScript** and **Supabase (PostgreSQL + Storage + RPC/RLS)**.  
Authentication is handled by **our own SQL/session-token system** (no Supabase Auth login flow).

## What it does
- Landing page with Parents / Staff login choice (responsive, mobile-friendly).
- Admin: students (add/edit/photo/deactivate/delete with confirmation), classes, fee items, bills, arrears, payments, receipts, debtors list, staff accounts, branding/settings.
- Accountant: search students, record payments, issue/reprint receipts, view/export payment history.
- HR: read-only monitoring/statistics and CSV exports.
- Parent: read-only access to their ward(s) using ward name + contact number (contact number acts as password).

## Tech stack
- React 18 + TypeScript (strict), Vite 5
- React Router v6 (`HashRouter` for GitHub Pages)
- Recharts
- Supabase PostgreSQL + Storage + RPC functions + RLS
- Printing via hidden iframe (A4 bills/debtors lists, 80mm receipts). No print libraries.
- CSV export in browser (UTF-8 BOM)

## Roles
| Role | Access |
|---|---|
| Admin | Full access (students, fees, bills, payments, reports, users, settings) |
| Accountant | Payments/receipts/payment history (no users/settings/fee structure admin) |
| HR | Read-only reports/statistics/exports |
| Parent | Read-only own wards only |

Permissions are enforced by database functions (token + role checks) and RLS (direct table access denied to anon/authenticated).

## Project structure (key files)
- `supabase/migrations/002_custom_auth.sql` — custom auth, sessions, RPCs, RLS lockdown, storage policies (do not rename; this is the migration file in this repo)
- `supabase/migrations/003_hr_import_profiles.sql` — HR totals/transactions, bulk learner import, staff/student photo RPCs (run after 002)
- `supabase/migrations/004_admin_tools.sql` — admin backup/clear/term-activation/audit tools + HR read-parity (run after 003; do not run 004 before 002/003)
- `src/lib/brand.ts` — footer brand constants (company name/phone) and year helper
- `src/shared/components/AppFooter.tsx` — shared footer used on landing/staff/parent pages
- `src/features/auth/LandingPage.tsx` — landing page + staff/parent login + one-time admin setup
- `src/lib/api.ts` — RPC helper + session token storage
- `src/lib/data.ts` — RPC data helpers (no direct `supabase.from()` in app code)
- `src/context/AuthContext.tsx` — staff/parent session state
- `src/features/reports/DebtorsPage.tsx` — printable whole-school/class debtors list + CSV
- `src/features/settings/SettingsPage.tsx` — branding, academic-term activation, backup + danger-zone clear (admin only)
- `src/features/users/UsersPage.tsx` — admin staff account management

## Setup

### 1. Prerequisites
- Node.js 18+ and npm
- A Supabase project

### 2. Create/configure Supabase
1. Create a new Supabase project.
2. In **SQL Editor**, run the baseline schema if you are starting from a fresh DB: [`supabase/schema.sql`](supabase/schema.sql).
3. Run migrations in order:
   - [`supabase/migrations/002_custom_auth.sql`](supabase/migrations/002_custom_auth.sql) — custom auth/sessions/RPCs/RLS lockdown/storage policies.
   - [`supabase/migrations/003_hr_import_profiles.sql`](supabase/migrations/003_hr_import_profiles.sql) — HR totals/transactions, bulk learner import, staff/student photo support.
   - [`supabase/migrations/004_admin_tools.sql`](supabase/migrations/004_admin_tools.sql) — audit log, admin backup export, admin clear-learner-data, admin term activation/preview, and HR read parity for dashboard bills/totals.
4. In **Storage**, confirm buckets exist (migration 002 creates them if missing): `school-assets` (public) and `student-photos` (public).

> Important: the app uses custom RPC auth tokens (stored in localStorage), not Supabase Auth sessions. Do not rely on Supabase Auth users for staff login. All app data access goes through RPC functions (no direct `supabase.from()` table access in app code).

### 3. Local environment
1. Copy `.env.example` to `.env.local` (or `.env`) and set:
   - `VITE_SUPABASE_URL=...`
   - `VITE_SUPABASE_ANON_KEY=...`
2. Install and run:
   ```bash
   npm install
   npm run dev
   ```
3. Build:
   ```bash
   npm run build
   ```

## First-time admin setup (exact steps)
1. Open the app (landing page `/`).
2. Click **Staff**.
3. If no staff user exists, the app shows **“Create the first administrator account”** (one-time setup screen).
4. Enter **Full name**, **Username**, **Password**, and **Confirm password**.
5. Click **Create admin account**. The admin is created and signed in.
6. This setup screen is only shown when there are zero staff users. After that, admins create other staff from **Users**.

## Creating staff accounts (after setup)
1. Sign in as admin.
2. Go to **Users**.
3. Enter full name, username, role (admin/accountant/hr), and a temporary password.
4. Click **Create user**.
5. You can edit name/role, reset password, deactivate/reactivate, or delete users (with confirmation). Admin cannot delete/deactivate their own account.

## Upload logo / hero photo
1. Sign in as admin.
2. Go to **Settings**.
3. Under **Branding**:
   - **School logo**: recommended square image (e.g. 512x512 PNG/JPG), used on landing page and print headers.
   - **Hero photo**: recommended landscape image (e.g. 1600x900 JPG), used on landing page hero.
4. Choose a file (image is compressed in-browser before upload), preview it, then click **Save settings**.
5. Use **Remove** to clear logo/hero (falls back to placeholders).

## Parent login
- On landing page, choose **Parent**.
- Enter **Ward name** and **Parent contact number**.
- The contact number is the password (must match the ward's stored parent contact).
- Parent sees only matching active wards and their balances/payments.

## Deploy (GitHub Pages)
1. Push the repo to GitHub.
2. Ensure Vite `base` is configured for the repo name (see `vite.config.ts`).
3. In GitHub repo settings, enable **Pages** with **GitHub Actions** as source (or use the included workflow).
4. The workflow `.github/workflows/deploy.yml` builds and deploys `dist/`.
5. Set repository secrets/variables for build-time env as needed (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).

## Testing checklist
- [ ] Fresh DB: run `supabase/schema.sql` (if needed) then `supabase/migrations/002_custom_auth.sql`, then `003_hr_import_profiles.sql`, then `004_admin_tools.sql` without errors.
- [ ] Visiting app with zero staff shows one-time admin setup; creating admin signs in; setup does not show again.
- [ ] Admin can create accountant and HR users (username + password); new users can log in.
- [ ] Wrong staff password / unknown username shows a generic login error.
- [ ] Parent login works only with correct ward name + contact number; wrong contact fails; only matching wards are shown.
- [ ] Admin can add a student (with/without photo), edit student, deactivate/reactivate student.
- [ ] Admin can delete a student only after typing the admission number; related bills/payments/receipts are removed (or use deactivate instead).
- [ ] Fee items can be created/updated/deactivated; bills preview/save/print still work.
- [ ] Record payment issues receipt number; payments list shows record; reprint receipt works; admin can delete payment.
- [ ] Debtors List report filters by term/year/min balance; grouped by class (Nursery→Basic 6), alphabetical by last name; subtotals + grand total + debtor count shown.
- [ ] Debtors List prints cleanly on A4 (no sidebar/buttons; table header repeats; class blocks avoid awkward splits) and CSV export matches the filtered list.
- [ ] Settings: upload logo and hero photo, save, refresh page (branding persists); remove logo/hero works.
- [ ] Mobile (small phone): landing/login, tables, and forms have no horizontal page scroll; nav menu works.
- [ ] Logout clears session; protected pages redirect to landing; deleted/deactivated staff session is rejected.
- [ ] `npm run build` passes.

## 004 admin-tools test instructions (manual)
> **Clear-data safety:** test “Clear learner data” on a **test copy** of the database only. It permanently deletes learner data.

1. **Run migrations (in order):** `supabase/schema.sql` (fresh DB only), then `002_custom_auth.sql`, `003_hr_import_profiles.sql`, `004_admin_tools.sql`.
2. **Backup download (admin only):**
   - Sign in as admin → **Settings** → “Danger zone”.
   - Click **Download a full backup first**. Confirm an Excel file downloads with sheets: `students`, `parents`, `bills`, `bill_items`, `payments`, `receipts`.
   - Confirm the **Clear learner data** button remains disabled until a backup has been downloaded and the exact confirmation text is entered.
3. **Clear learner data (test copy only):**
   - In Danger zone, type the exact confirmation text: `DELETE ALL LEARNER DATA` (must match exactly).
   - Click **Clear learner data**; confirm the final dialog shows counts (students/bills/payments) and requires a second click.
   - Confirm result shows deleted counts and dashboards/lists refresh to empty learner data.
   - Confirm staff users can still log in, and **Settings/Classes/Fee items** remain.
4. **Activate term (admin only):**
   - In Settings → “Academic term”, confirm current term is shown.
   - Enter academic year in format `YYYY/YYYY` (second = first + 1, e.g. `2026/2027`) and select Term 1/2/3.
   - Confirm the warning/count shows students owing from the current term before activation.
   - Click **Activate term** and confirm; verify success shows previous/new term and owing-student count.
   - Confirm only `school_settings` term/year changed (no bills/payments/students modified) and **Go to Bills** link works. Create bills manually if needed (activation does not auto-create bills).
5. **HR matches admin (read-only):**
   - Sign in as HR. Open Dashboard/HR view and confirm it shows the same overview cards/charts/balances as Admin for the selected term (same data/functions) plus HR totals/by class/by accountant/transactions.
   - Confirm HR has no admin-only actions (no record/delete payment, no settings danger-zone/term activation, no user management actions).
   - Sign in as Accountant and confirm only transactions/payment-history view is available (no admin/HR summary controls).
6. **Footer / mobile:**
   - Check footer on landing page, staff page, and parent page: `Powered by Sir Isaac Technologies · Contact: 0596607113` and `© <current year> El-Elyon Learning Centre`.
   - On phone width (~390px), confirm footer does not overlap content and stays at the bottom on short pages (no horizontal page scroll).
7. **Security checks:**
   - Run `findstr /s /i /n "supabase.from(" src\*.ts src\*.tsx` (expect no matches).
   - Confirm no `service_role` key is in frontend code.
   - Confirm 004 functions enforce `verify_session` + admin role for backup/clear/activate/preview, and HR read access is limited to read RPCs.

## Notes / assumptions
- Debtors List “balance owed” uses cumulative outstanding balance (`student_balances.balance`) for the student; the selected term/year is used as the report period label/filter context.
- Because app auth is custom-token based (not Supabase Auth), storage uploads use anon storage policies for `school-assets` and `student-photos` (see migration comments). For stricter production security, proxy uploads through a server/service-role endpoint.
- The migration is additive and also includes compatibility cleanup for legacy `payments/receipts` FK references to `profiles`.
- Migration filename note: this repo uses `supabase/migrations/002_custom_auth.sql` (not `002_custom_auth_fixed.sql`); it was left unchanged as requested.
- `clear_school_data` is destructive for learner data and must be tested on a test copy only. It keeps staff accounts/sessions (non-parent), `school_settings`, `classes`, and `fee_items`. Exact confirmation text is `DELETE ALL LEARNER DATA`.
- `activate_term` updates only `school_settings.current_academic_year/current_term`; it does not create bills or modify student/payment/bill records.

## UI notes (frontend)
- Mobile landing (<768px): tapping **Parents** or **Staff** shows only the login form (with a top-left **Back** button). Desktop/tablet (>=768px) keeps the side-by-side layout.
- Theme toggle (Light/Dark/System, default System) is a display-only preference stored in localStorage key elyon-theme; no user data is stored.
- Footer is intentionally black with white/light text for contrast, and printing is forced to a light theme.
