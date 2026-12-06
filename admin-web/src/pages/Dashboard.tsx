import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { AsyncView } from '../components/Layout';
import { AvailabilityPill, Card } from '../components/ui';
import { MoneyOverview } from '../components/MoneyOverview';
import { clockFromTime, dateLong, money, time } from '../lib/format';

function Stat({ label, value, to, tone }: { label: string; value: string | number; to?: string; tone?: 'amber' | 'red' }) {
  const body = (
    <div className={`rounded-xl bg-white p-4 shadow-sm ring-1 ${tone === 'amber' ? 'ring-amber-300' : tone === 'red' ? 'ring-red-300' : 'ring-slate-200'}`}>
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-bold text-slate-800">{value}</div>
    </div>
  );
  return to ? <Link to={to} className="block transition hover:-translate-y-0.5">{body}</Link> : body;
}

export function Dashboard() {
  const state = useAsync(() => api.dashboard(), []);

  return (
    <AsyncView state={state}>
      {(d) => (
        <div className="space-y-6">
          <div>
            <h1 className="text-xl font-bold">Today — {dateLong(d.today)}</h1>
            <p className="text-sm text-slate-500">
              Start {clockFromTime(d.today_plan.start_time)} · booking closes {time(d.today_plan.cutoff_at)}
            </p>
          </div>

          {(d.prices_missing > 0 || d.stale_undelivered > 0) && (
            <div className="space-y-2">
              {d.prices_missing > 0 && (
                <Link to="/settings" className="block rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800 ring-1 ring-amber-200">
                  ⚠️ {d.prices_missing} active phase(s) have no full/half price set. Residents in those phases cannot book. <u>Set prices</u>
                </Link>
              )}
              {d.stale_undelivered > 0 && (
                <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200">
                  ⚠️ {d.stale_undelivered} booking(s) from past days are still not delivered or cancelled. Open the Dispatch queue for those dates and resolve them.
                </div>
              )}
            </div>
          )}

          <Card title="Today's queue" actions={<AvailabilityPill a={d.today_plan.availability} />}>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div><div className="text-xs text-slate-500">Booked</div><div className="text-xl font-bold">{d.today_plan.booked} / {d.today_plan.capacity}</div></div>
              <div><div className="text-xs text-slate-500">Remaining</div><div className="text-xl font-bold">{d.today_plan.remaining}</div></div>
              <div><div className="text-xs text-slate-500">Delivered</div><div className="text-xl font-bold">{d.today_status.delivered ?? 0}</div></div>
              <div><div className="text-xs text-slate-500">On the way</div><div className="text-xl font-bold">{d.today_status.dispatched ?? 0}</div></div>
            </div>
            <div className="mt-4 flex gap-2">
              <Link to="/dispatch" className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700">Open dispatch</Link>
              <Link to="/planner" className="rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50">Day planner</Link>
            </div>
          </Card>

          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Pending approvals" value={d.pending_households} to="/residents?status=pending" tone={d.pending_households ? 'amber' : undefined} />
            <Stat label="Pending payment claims" value={`${d.pending_claims} · ${money(d.pending_claims_amount)}`} to="/claims" tone={d.pending_claims ? 'amber' : undefined} />
            <Stat label="Outstanding khata" value={money(d.outstanding_total)} to="/reports" />
            <Stat label="Households with dues" value={d.households_with_dues} to="/reports" />
            <Stat label="Active households" value={d.active_households} to="/residents?status=approved" />
            <Stat label="Booked for tomorrow" value={d.tomorrow_booked ?? 0} to="/planner" />
          </div>

          <MoneyOverview />
        </div>
      )}
    </AsyncView>
  );
}
