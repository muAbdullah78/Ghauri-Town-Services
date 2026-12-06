import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type FinanceOverview } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { AsyncView } from './Layout';
import { Badge, Card, Empty } from './ui';
import { dateShort, money } from '../lib/format';

// Two series, fixed categorical order (validated: CVD ΔE 26.6, normal ΔE 35.2). Collected sits under 3:1 contrast
// on white, so the numbers are always available in the table below the chart.
const BILLED = '#257de0';
const COLLECTED = '#f47230';

const monthName = (ymd: string, long = false) =>
  new Intl.DateTimeFormat('en-GB', { month: long ? 'long' : 'short', year: long ? 'numeric' : undefined, timeZone: 'UTC' })
    .format(new Date(`${ymd}T00:00:00Z`));

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'red' | 'green' }) {
  return (
    <div className="rounded-lg bg-slate-50 p-3">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={`mt-0.5 text-xl font-bold ${tone === 'red' ? 'text-red-700' : tone === 'green' ? 'text-emerald-700' : 'text-slate-800'}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

/** Money and household records for the dashboard: collected vs owed, ageing, oldest dues, trend. */
export function MoneyOverview() {
  const state = useAsync(() => api.financeOverview(), []);
  return <AsyncView state={state}>{(f) => <Body f={f} />}</AsyncView>;
}

function Body({ f }: { f: FinanceOverview }) {
  const rate = f.month.billed > 0 ? Math.round((f.month.collected / f.month.billed) * 100) : null;
  const lastRate = f.last_month.billed > 0 ? Math.round((f.last_month.collected / f.last_month.billed) * 100) : null;
  const agingRows = [
    { label: 'Up to 30 days', amount: f.aging.d0_30 },
    { label: '31–60 days', amount: f.aging.d31_60 },
    { label: '61–90 days', amount: f.aging.d61_90 },
    { label: 'Over 90 days', amount: f.aging.d90_plus },
  ];
  const agingMax = Math.max(1, ...agingRows.map((r) => r.amount));

  return (
    <div className="space-y-6">
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={`Money — ${monthName(f.month.from, true)}`}>
          <div className="grid grid-cols-2 gap-3">
            <Tile label="Billed (deliveries + charges)" value={money(f.month.billed)} sub={`Last month ${money(f.last_month.billed)}`} />
            <Tile label="Collected" value={money(f.month.collected)} sub={`Cash ${money(f.month.collected_cash)} · Online ${money(f.month.collected_online)}`} />
            <Tile label="Collection rate" value={rate === null ? '—' : `${rate}%`} sub={lastRate === null ? 'Collected ÷ billed' : `Last month ${lastRate}%`} />
            <Tile label="Deliveries" value={String(f.deliveries.delivered)} sub={`Full ${f.deliveries.full} · Half ${f.deliveries.half} · Cancelled ${f.deliveries.cancelled}`} />
          </div>
        </Card>

        <Card title="Collected vs owed (all time)" actions={<Link to="/reports" className="text-sm text-brand-600 hover:underline">Full list</Link>}>
          <div className="grid grid-cols-2 gap-3">
            <Tile label="Owed to the plant" value={money(f.outstanding.owed_total)} sub={`${f.outstanding.owed_households} household${f.outstanding.owed_households === 1 ? '' : 's'}`} tone={f.outstanding.owed_total > 0 ? 'red' : undefined} />
            <Tile label="Advance held" value={money(f.outstanding.advance_total)} sub={`${f.outstanding.advance_households} household${f.outstanding.advance_households === 1 ? '' : 's'}`} tone={f.outstanding.advance_total > 0 ? 'green' : undefined} />
          </div>
          <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">How old the dues are</h3>
          <table className="mt-2 w-full text-sm">
            <tbody>
              {agingRows.map((r, i) => (
                <tr key={r.label}>
                  <td className="w-28 py-1 pr-2 text-slate-600">{r.label}</td>
                  <td className="py-1">
                    <div className="h-2 rounded-full bg-slate-100">
                      {r.amount > 0 && (
                        <div className="h-2 rounded-full" style={{ width: `${Math.max(2, (r.amount / agingMax) * 100)}%`, background: i >= 2 ? '#b91c1c' : BILLED }} />
                      )}
                    </div>
                  </td>
                  <td className={`w-28 py-1 pl-3 text-right font-medium ${i >= 2 && r.amount > 0 ? 'text-red-700' : 'text-slate-700'}`}>{money(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-slate-400">Payments are counted against the oldest charges first.</p>
        </Card>
      </div>

      <Trend f={f} />

      <Card title="Oldest dues" actions={<span className="text-xs text-slate-500">Top 10, oldest unpaid first</span>}>
        {f.oldest_dues.length === 0 ? <Empty title="Nobody owes anything" /> : (
          <div className="-m-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-2">Household</th><th className="px-4 py-2">Phone</th>
                  <th className="px-4 py-2">Unpaid since</th><th className="px-4 py-2">Last payment</th><th className="px-4 py-2 text-right">Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {f.oldest_dues.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2">
                      <Link to={`/residents/${d.id}`} className="font-medium hover:underline">{d.name}</Link>
                      {!d.has_app && <span className="ml-2"><Badge tone="slate">No app</Badge></span>}
                      {d.status === 'suspended' && <span className="ml-2"><Badge tone="red">Suspended</Badge></span>}
                      <div className="text-xs text-slate-500">{d.phase_name}, St {d.street}, H {d.house_number}{d.portion ? ` (${d.portion})` : ''}</div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2">{d.phone ? <a className="hover:underline" href={`tel:${d.phone}`}>{d.phone}</a> : '—'}</td>
                    <td className="whitespace-nowrap px-4 py-2">
                      {dateShort(d.oldest_unpaid)} <Badge tone={d.days > 60 ? 'red' : d.days > 30 ? 'amber' : 'slate'}>{d.days} days</Badge>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-slate-600">{d.last_payment_date ? dateShort(d.last_payment_date) : 'Never'}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-right font-semibold text-red-700">{money(d.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Dues by phase">
          {f.by_phase.length === 0 ? <Empty title="No dues" /> : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-slate-500"><tr><th className="py-1">Phase</th><th className="py-1 text-right">Households</th><th className="py-1 text-right">Owed</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {f.by_phase.map((p) => (
                  <tr key={p.phase_name}><td className="py-1.5">{p.phase_name}</td><td className="py-1.5 text-right">{p.households}</td><td className="py-1.5 text-right font-medium">{money(p.owed)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="Households">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Tile label="Active" value={String(f.households.approved)} />
            <Tile label="New this month" value={String(f.households.new_this_month)} />
            <Tile label="Waiting approval" value={String(f.households.pending)} />
            <Tile label="Suspended" value={String(f.households.suspended)} />
            <Tile label="Without the app" value={String(f.households.without_app)} sub="Added by the plant" />
          </div>
        </Card>
      </div>
    </div>
  );
}

/** Billed vs collected per month: paired bars, hover for exact values, table view for every number. */
function Trend({ f }: { f: FinanceOverview }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...f.trend.flatMap((t) => [t.billed, t.collected]));
  const h = 160;
  return (
    <Card
      title="Billed vs collected — last 6 months"
      actions={(
        <div className="flex items-center gap-3 text-xs text-slate-600">
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: BILLED }} />Billed</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLLECTED }} />Collected</span>
        </div>
      )}
    >
      <div className="relative">
        <div className="flex items-end justify-between gap-2 border-b border-slate-200" style={{ height: h }} role="img"
          aria-label={`Billed and collected per month: ${f.trend.map((t) => `${monthName(t.month)} billed ${money(t.billed)}, collected ${money(t.collected)}`).join('; ')}`}>
          {f.trend.map((t, i) => (
            <div key={t.month} className="relative flex h-full flex-1 items-end justify-center gap-0.5 rounded-t hover:bg-slate-50"
              onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <div className="w-3 rounded-t sm:w-4" style={{ height: `${(t.billed / max) * 100}%`, minHeight: t.billed > 0 ? 2 : 0, background: BILLED }} />
              <div className="w-3 rounded-t sm:w-4" style={{ height: `${(t.collected / max) * 100}%`, minHeight: t.collected > 0 ? 2 : 0, background: COLLECTED }} />
              {hover === i && (
                <div className="pointer-events-none absolute bottom-full z-10 mb-1 whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs text-white shadow-lg">
                  <div className="font-semibold">{monthName(t.month, true)}</div>
                  <div className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: BILLED }} />Billed {money(t.billed)}</div>
                  <div className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: COLLECTED }} />Collected {money(t.collected)}</div>
                </div>
              )}
            </div>
          ))}
        </div>
        <div className="mt-1 flex justify-between gap-2">
          {f.trend.map((t) => <div key={t.month} className="flex-1 text-center text-xs text-slate-500">{monthName(t.month)}</div>)}
        </div>
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-xs text-slate-500">Show as table</summary>
        <table className="mt-2 w-full">
          <thead className="text-left text-xs uppercase text-slate-500"><tr><th className="py-1">Month</th><th className="py-1 text-right">Billed</th><th className="py-1 text-right">Collected</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {f.trend.map((t) => (
              <tr key={t.month}><td className="py-1">{monthName(t.month, true)}</td><td className="py-1 text-right">{money(t.billed)}</td><td className="py-1 text-right">{money(t.collected)}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </Card>
  );
}
