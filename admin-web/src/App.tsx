import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { ToastProvider } from './components/Toast';
import { Layout } from './components/Layout';
import { Spinner } from './components/ui';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { Residents } from './pages/Residents';
import { ResidentDetail } from './pages/ResidentDetail';
import { DayPlanner } from './pages/DayPlanner';
import { Dispatch } from './pages/Dispatch';
import { Claims } from './pages/Claims';
import { Invoices } from './pages/Invoices';
import { Reports } from './pages/Reports';
import { Settings } from './pages/Settings';
import { AuditLog } from './pages/AuditLog';
import { Announcements } from './pages/Announcements';
import { PrivacyPolicy } from './pages/public/PrivacyPolicy';
import { DeleteAccount } from './pages/public/DeleteAccount';

function Protected() {
  const { session, isAdmin, loading, signOut, email } = useAuth();
  if (loading) return <div className="flex min-h-full items-center justify-center text-brand-600"><Spinner /></div>;
  if (!session) return <Login />;
  if (!isAdmin) {
    return (
      <div className="mx-auto mt-24 max-w-md rounded-xl bg-white p-6 text-center shadow ring-1 ring-slate-200">
        <h1 className="text-lg font-semibold">Not an administrator</h1>
        <p className="mt-2 text-sm text-slate-500">
          {email} is signed in but is not a super admin for Ghauri Town Services.
        </p>
        <button onClick={signOut} className="mt-4 rounded-lg border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50">Sign out</button>
      </div>
    );
  }
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/residents" element={<Residents />} />
        <Route path="/residents/:id" element={<ResidentDetail />} />
        <Route path="/planner" element={<DayPlanner />} />
        <Route path="/dispatch" element={<Dispatch />} />
        <Route path="/claims" element={<Claims />} />
        <Route path="/invoices" element={<Invoices />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/announcements" element={<Announcements />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/audit" element={<AuditLog />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <Routes>
          {/* Public pages required by Google Play — no auth. */}
          <Route path="/privacy-policy" element={<PrivacyPolicy />} />
          <Route path="/delete-account" element={<DeleteAccount />} />
          <Route
            path="/*"
            element={
              <AuthProvider>
                <Protected />
              </AuthProvider>
            }
          />
        </Routes>
      </ToastProvider>
    </BrowserRouter>
  );
}
