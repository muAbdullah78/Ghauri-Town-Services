import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type OutstandingRow, type Report } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { AsyncView } from '../components/Layout';
import { Button, Card, Empty, Field, Input } from '../components/ui';
import { dateShort, money, todayKarachi } from '../lib/format';

function monthStart(): string {
  return `${todayKarachi().slice(0, 7)}-01`;
}

/** Spreadsheet-safe CSV: quotes every cell and neutralises leading =,+,-,@ (formula injection). */
function toCsv(rows: (string | number | null)[][]): string {
  return rows.map((r) => r.map((c) => {
    let s = c === null ? '' : String(c);
    if (/^[=+\-@\t\r]/.test(s) && typeof c === 'string') s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  }).join(',')).join('\r\n');
}
function download(name: string, csv: string) {
  const blob = new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}

export function Reports() {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayKarachi());
  const [range, setRange] = useState({ from: monthStart(), to: todayKarachi() });
  const report = useAsync(() => api.report(range.from, range.to), [range.from, range.to]);
  const outstanding = useAsync(() => api.reportOutstanding(), []);

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold">Reports</h1>

      <Card title="Deliveries and money received">
        <div className="mb-4 flex flex-wrap items-end gap-2">
          <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <Button onClick={() => from && to && setRange({ from, to })}>Show</Button>
        </div>
        <AsyncView state={report}>{(r) => <ReportBody r={r} />}</AsyncView>
      </Card>

      <Card
        title="Outstanding dues"
        actions={outstanding.data && outstanding.data.length > 0 && (
          <Button variant="secondary" onClick={() => download(`outstanding-${todayKarachi()}.csv`, outstandingCsv(outstanding.data!))}>Download CSV</Button>
        )}
      >
        <AsyncView state={outstanding}>
          {(rows) => rows.length === 0 ? <Empty title="Nobody owes anything" /> : (
            <div className="-m-4 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                  <tr><th className="px-4 py-2">Household</th><th className="px-4 py-2">Address</th><th className="px-4 py-2">Phone</th><th className="px-4 py-2">Last payment</th><th className="px-4 py-2 text-right">Due</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((o) => (
                    <tr key={o.id}>
                      <td className="px-4 py-2"><Link className="font-medium hover:underline" to={`/residents/${o.id}`}>{o.name}</Link>{o.status !== 'approved' && <span className="ml-1 text-xs text-slate-400">({o.status})</span>}</td>
                      <td className="px-4 py-2 text-slate-600">{o.phase_name}, St {o.street}, H {o.house_number}{o.portion ? ` (${o.portion})` : ''}</td>
                      <td className="px-4 py-2">{o.phone ?? '—'}</td>
                      <td className="px-4 py-2">{o.last_payment_date ? dateShort(o.last_payment_date) : 'never'}</td>
                      <td className="px-4 py-2 text-right font-semibold text-red-600">{money(o.balance)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50 font-semibold">
                  <tr><td className="px-4 py-2" colSpan={4}>{rows.length} households</td><td className="px-4 py-2 text-right text-red-600">{money(rows.reduce((s, o) => s + Number(o.balance), 0))}</td></tr>
                </tfoot>
              </table>
            </div>
          )}
        </AsyncView>
      </Card>
    </div>
  );
}

function outstandingCsv(rows: OutstandingRow[]): string {
  return toCsv([
    ['Name', 'Phone', 'Phase', 'Street', 'House', 'Portion', 'Status', 'Last payment', 'Due (Rs)'],
    ...rows.map((o) => [o.name, o.phone, o.phase_name, o.street, o.house_number, o.portion, o.status, o.last_payment_date, Number(o.balance)]),
  ]);
}

function ReportBody({ r }: { r: Report }) {
  // Merge deliveries and payments by day.
  const days = Array.from(new Set([...r.deliveries.map((d) => d.day), ...r.payments.map((p) => p.day)])).sort();
  const del = new Map(r.deliveries.map((d) => [d.day, d]));
  const pay = new Map(r.payments.map((p) => [p.day, p]));
  const rows = days.map((day) => ({ day, d: del.get(day), p: pay.get(day) }));

  function csv() {
    download(`report-${r.from}-to-${r.to}.csv`, toCsv([
      ['Date', 'Full tankers', 'Half tankers', 'Total tankers', 'Delivered value (Rs)', 'Cash received (Rs)', 'Online received (Rs)', 'Total received (Rs)'],
      ...rows.map(({ day, d, p }) => [day, d?.full_count ?? 0, d?.half_count ?? 0, d?.total_count ?? 0, Number(d?.amount ?? 0), Number(p?.cash ?? 0), Number(p?.online ?? 0), Number(p?.total ?? 0)]),
    ]));
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Tankers delivered" value={String(r.totals.delivered_count)} />
        <Stat label="Value delivered" value={money(r.totals.delivered_amount)} />
        <Stat label="Cash received" value={money(r.payment_totals.cash)} />
        <Stat label="Online received" value={money(r.payment_totals.online)} />
      </div>
      {rows.length === 0 ? <Empty title="No deliveries or payments in this range" /> : (
        <>
          <div className="flex justify-end"><Button variant="secondary" onClick={csv}>Download CSV</Button></div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr><th className="px-3 py-2">Date</th><th className="px-3 py-2 text-right">Full</th><th className="px-3 py-2 text-right">Half</th><th className="px-3 py-2 text-right">Value</th><th className="px-3 py-2 text-right">Cash</th><th className="px-3 py-2 text-right">Online</th><th className="px-3 py-2 text-right">Received</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(({ day, d, p }) => (
                  <tr key={day}>
                    <td className="px-3 py-1.5">{dateShort(day)}</td>
                    <td className="px-3 py-1.5 text-right">{d?.full_count ?? 0}</td>
                    <td className="px-3 py-1.5 text-right">{d?.half_count ?? 0}</td>
                    <td className="px-3 py-1.5 text-right">{money(d?.amount ?? 0)}</td>
                    <td className="px-3 py-1.5 text-right">{money(p?.cash ?? 0)}</td>
                    <td className="px-3 py-1.5 text-right">{money(p?.online ?? 0)}</td>
                    <td className="px-3 py-1.5 text-right font-medium">{money(p?.total ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="text-xs text-slate-400">Deliveries are counted on the day they were marked delivered. Payments that were later voided or reversed are left out entirely, so totals for past dates can go down after a correction.</p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg bg-slate-50 p-3"><div className="text-xs text-slate-500">{label}</div><div className="text-lg font-semibold">{value}</div></div>;
}
