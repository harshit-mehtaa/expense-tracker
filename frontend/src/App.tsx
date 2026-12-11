import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { PageLoader } from '@/components/shared/LoadingSpinner';
import { AppShell } from '@/components/layout/AppShell';
import LoginPage from '@/pages/Login';
import DashboardPage from '@/pages/Dashboard';
import RemindersPage from '@/pages/Reminders';
import QuickAddPage from '@/pages/QuickAdd';
import TransactionsPage from '@/pages/Transactions';
import AccountsPage from '@/pages/accounts/Accounts';
import InvestmentsPage from '@/pages/investments/Investments';
import InsurancePage from '@/pages/insurance/Insurance';
import BudgetsPage from '@/pages/budgets/Budgets';
import LoansPage from '@/pages/loans/Loans';
import TaxCentrePage from '@/pages/tax/TaxCentre';
import ReportsPage from '@/pages/admin/Reports';
import SettingsPage from '@/pages/Settings';
import MySettingsPage from '@/pages/MySettings';
import AssetsPage from '@/pages/investments/Assets';
import ChangePasswordPage from '@/pages/ChangePassword';
import { ErrorBoundary } from '@/components/shared/ErrorBoundary';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading, user } = useAuth();
  const location = useLocation();
  if (isLoading) return <PageLoader />;
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  if (user?.mustChangePassword && location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />;
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/change-password" element={<ChangePasswordPage />} />

      {/* Full screen, outside the app frame: the phone's "+" opens it. */}
      <Route path="/quick-add" element={<ProtectedRoute><ErrorBoundary><QuickAddPage /></ErrorBoundary></ProtectedRoute>} />

      <Route
        path="/"
        element={
          <ProtectedRoute>
            <AppShell />
          </ProtectedRoute>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="reminders" element={<RemindersPage />} />
        <Route path="transactions" element={<TransactionsPage />} />
        <Route path="recurring" element={<Navigate to="/transactions?tab=recurring" replace />} />
        <Route path="accounts/*" element={<AccountsPage />} />
        <Route path="investments/*" element={<InvestmentsPage />} />
        {/* Deposits are a tab of Accounts & deposits; Import is a tab of Transactions. */}
        <Route path="deposits" element={<Navigate to="/accounts?tab=deposits" replace />} />
        <Route path="import" element={<Navigate to="/transactions?tab=import" replace />} />
        <Route path="gold" element={<Navigate to="/assets?tab=gold" replace />} />
        <Route path="real-estate" element={<Navigate to="/assets?tab=real-estate" replace />} />
        <Route path="assets" element={<AssetsPage />} />
        <Route path="insurance" element={<InsurancePage />} />
        <Route path="budgets" element={<BudgetsPage />} />
        <Route path="loans/*" element={<LoansPage />} />
        {/* Subscriptions moved under Transactions; keep old links and bookmarks working. */}
        <Route path="subscriptions" element={<Navigate to="/transactions?tab=subscriptions" replace />} />
        <Route path="tax/*" element={<TaxCentrePage />} />
        <Route path="profit-loss" element={<Navigate to="/reports" replace />} />
        {/* Family settings (shared) and My settings (personal), as in the reskin. */}
        <Route path="settings" element={<SettingsPage />} />
        <Route path="me" element={<MySettingsPage />} />
        {/* Categories moved under Family settings; keep old links and bookmarks working. */}
        <Route path="categories" element={<Navigate to="/settings?tab=categories" replace />} />

        {/* Family Members is Family settings' admin-only Members tab (gated there). */}
        <Route path="family" element={<Navigate to="/settings?tab=members" replace />} />
        <Route path="reports" element={<ReportsPage />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
