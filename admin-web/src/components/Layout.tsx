import { useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { Spinner, Empty } from './ui';

const NAV = [
  { to: '/', label: 'Dashboard', icon: '▦', end: true },
  { to: '/residents', label: 'Residents', icon: '👥' },
  { to: '/planner', label: 'Day planner', icon: '🗓' },
  { to: '/dispatch', label: 'Dispatch', icon: '🚚' },
  { to: '/claims', label: 'Payments', icon: '💵' },
  { to: '/invoices', label: 'Invoices', icon: '🧾' },
  { to: '/reports', label: 'Reports', icon: '📊' },
  { to: '/announcements', label: 'Announcements', icon: '📢' },
  { to: '/settings', label: 'Settings', icon: '⚙️' },
  { to: '/audit', label: 'Audit log', icon: '🛡' },
];

export function Layout({ children }: { children: ReactNode }) {
  const { email, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();

  return (
    <div className="flex min-h-full">
      {/* Sidebar */}
      <aside className={`fixed inset-y-0 left-0 z-40 w-60 transform bg-slate-900 text-slate-200 transition-transform md:static md:translate-x-0 ${open ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex h-14 items-center gap-2 px-4 text-white">
          <span className="text-lg">💧</span>
          <span className="font-semibold leading-tight">Ghauri Town<br /><span className="text-xs font-normal text-slate-400">Services — Admin</span></span>
        </div>
        <nav className="mt-2 space-y-0.5 px-2">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2 text-sm ${isActive ? 'bg-brand-600 text-white' : 'text-slate-300 hover:bg-slate-800'}`
              }
            >
              <span className="w-5 text-center">{n.icon}</span>
              {n.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-black/30 md:hidden" onClick={() => setOpen(false)} />}

      {/* Main */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4">
          <button className="rounded p-2 text-slate-500 hover:bg-slate-100 md:hidden" onClick={() => setOpen(true)} aria-label="Menu">☰</button>
          <div className="hidden text-sm font-medium text-slate-500 md:block">
            {NAV.find((n) => (n.end ? loc.pathname === n.to : loc.pathname.startsWith(n.to) && n.to !== '/'))?.label ?? 'Dashboard'}
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden text-sm text-slate-500 sm:block">{email}</span>
            <button onClick={signOut} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50">Sign out</button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}

export function AsyncView<T>({ state, children }: { state: { data: T | null; loading: boolean; error: string | null }; children: (data: T) => ReactNode }) {
  if (state.loading && state.data === null) {
    return <div className="flex justify-center py-16 text-brand-600"><Spinner /></div>;
  }
  if (state.error && state.data === null) {
    return <Empty title="Could not load" hint={state.error} />;
  }
  if (state.data === null) return null;
  return <>{children(state.data)}</>;
}
