import { Navigate, Route, Routes } from 'react-router-dom'
import { AppLayout } from './shared/components/AppLayout'
import { ParentRoute, RoleRoute, StaffRoute } from './shared/components/ProtectedRoute'
import { LandingPage } from './features/auth/LandingPage'
import { DashboardHome } from './features/dashboard/DashboardHome'
import { StudentsPage } from './features/students/StudentsPage'
import { FeesPage } from './features/fees/FeesPage'
import { BillsPage } from './features/bills/BillsPage'
import { RecordPaymentPage } from './features/payments/RecordPaymentPage'
import { PaymentsPage } from './features/payments/PaymentsPage'
import { StatisticsPage } from './features/statistics/StatisticsPage'
import { DebtorsPage } from './features/reports/DebtorsPage'
import { HrDashboard } from './features/hr/HrDashboard'
import { UsersPage } from './features/users/UsersPage'
import { SettingsPage } from './features/settings/SettingsPage'
import { AccountPage } from './features/account/AccountPage'
import { ParentDashboard } from './features/parent/ParentDashboard'
import { ClassesPage } from './features/classes/ClassesPage'

export function App() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<Navigate to="/" replace />} />
      <Route path="/parent-login" element={<Navigate to="/?view=parent" replace />} />

      <Route path="/parent" element={<ParentRoute><ParentDashboard /></ParentRoute>} />

      <Route element={<StaffRoute><AppLayout /></StaffRoute>}>
        <Route path="/dashboard" element={<DashboardHome />} />
        <Route path="/students" element={<StudentsPage />} />
        <Route path="/fees" element={<RoleRoute roles={['admin']}><FeesPage /></RoleRoute>} />
        <Route path="/bills" element={<RoleRoute roles={['admin', 'accountant']}><BillsPage /></RoleRoute>} />
        <Route path="/record-payment" element={<RoleRoute roles={['admin', 'accountant']}><RecordPaymentPage /></RoleRoute>} />
        <Route path="/payments" element={<RoleRoute roles={['admin', 'accountant']}><PaymentsPage /></RoleRoute>} />
        <Route path="/statistics" element={<RoleRoute roles={['admin']}><StatisticsPage /></RoleRoute>} />
        <Route path="/debtors" element={<RoleRoute roles={['admin']}><DebtorsPage /></RoleRoute>} />
        <Route path="/hr" element={<RoleRoute roles={['hr', 'accountant', 'admin']}><HrDashboard /></RoleRoute>} />
        <Route path="/users" element={<RoleRoute roles={['admin']}><UsersPage /></RoleRoute>} />
        <Route path="/classes" element={<RoleRoute roles={['admin']}><ClassesPage /></RoleRoute>} />
        <Route path="/settings" element={<RoleRoute roles={['admin']}><SettingsPage /></RoleRoute>} />
        <Route path="/account" element={<AccountPage />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
