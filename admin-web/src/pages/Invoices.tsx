import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiError, type LedgerType, type PaymentMethod } from '../lib/api';
import { supabase } from '../lib/supabase';
import { toBackendError } from '../lib/errors';
import { errText, useAsync } from '../lib/useAsync';
import { AsyncView } from '../components/Layout';
import { Button, Empty, Field, Input, Spinner } from '../components/ui';
import { Modal, ConfirmButtons } from '../components/Modal';
import { useToast } from '../components/Toast';
import { dateShort, dateTime, money, todayKarachi } from '../lib/format';

interface InvoiceFull {
  id: string;
  invoice_number: string;
  month: string;
  opening_balance: number;
  charges_total: number;
  payments_total: number;
  adjustments_total: number;
  closing_balance: number;
  items: { id: string; date: string; type: LedgerType; description: string; amount: number; payment_method: PaymentMethod | null }[];
  household_snapshot: { name: string; phone: string | null; street: string; house_number: string; portion: string | null; phase_name: string };
  plant_snapshot: { name: string; phone: string | null };
  generated_at: string;
}

function previousMonth(): string {
  const [y, m] = todayKarachi().split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 7);
}
function monthLabel(ym: string): string {
  return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${ym}-01T00:00:00Z`));
}

/** Monthly invoices are immutable snapshots. They are generated automatically on the 1st; this page can also generate them manually. */
export function Invoices() {
  const [params, setParams] = useSearchParams();
  const month = params.get('month') || previousMonth();
  const openId = params.get('open');
  const state = useAsync(() => api.listInvoices(`${month}-01`), [month]);
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const finished = month < todayKarachi().slice(0, 7);

  function setOpen(id: string | null) {
    const next = new URLSearchParams(params);
    next.set('month', month);
    if (id) next.set('open', id); else next.delete('open');
    setParams(next);
  }

  async function generate() {
    setBusy(true);
    try {
      const r = await api.generateInvoices(`${month}-01`);
      toast.push('success', r.created === 0 ? 'No new invoices — all households are already invoiced.' : `${r.created} invoice(s) generated`);
      setConfirm(false);
      state.reload();
    } catch (e) {
      toast.push('error', errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Invoices</h1>
          <p className="text-sm text-slate-500">Generated automatically on the 1st of each month for the month before. Once a month is invoiced, its khata entries can no longer be edited — corrections are posted as reversals in the current month.</p>
        </div>
        <div className="flex items-end gap-2">
          <Field label="Month"><Input type="month" value={month} max={todayKarachi().slice(0, 7)} onChange={(e) => e.target.value && setParams({ month: e.target.value })} /></Field>
          <Button onClick={() => setConfirm(true)} disabled={!finished}>Generate</Button>
        </div>
      </div>
      {!finished && <p className="text-sm text-amber-700">{monthLabel(month)} has not finished yet, so it cannot be invoiced.</p>}

      <AsyncView state={state}>
        {(rows) => rows.length === 0 ? <Empty title={`No invoices for ${monthLabel(month)}`} hint={finished ? 'Use Generate to create them now.' : undefined} /> : (
          <div className="overflow-x-auto rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr><th className="px-4 py-2">Invoice</th><th className="px-4 py-2">Household</th><th className="px-4 py-2 text-right">Opening</th><th className="px-4 py-2 text-right">Charges</th><th className="px-4 py-2 text-right">Payments</th><th className="px-4 py-2 text-right">Adj.</th><th className="px-4 py-2 text-right">Closing</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((i) => (
                  <tr key={i.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen(i.id)}>
                    <td className="px-4 py-2 font-medium text-brand-700">{i.invoice_number}</td>
                    <td className="px-4 py-2"><Link to={`/residents/${i.household_id}`} onClick={(e) => e.stopPropagation()} className="hover:underline">{i.name}</Link></td>
                    <td className="px-4 py-2 text-right">{money(i.opening_balance)}</td>
                    <td className="px-4 py-2 text-right">{money(i.charges_total)}</td>
                    <td className="px-4 py-2 text-right">{money(i.payments_total)}</td>
                    <td className="px-4 py-2 text-right">{money(i.adjustments_total)}</td>
                    <td className={`px-4 py-2 text-right font-semibold ${i.closing_balance > 0 ? 'text-red-600' : 'text-emerald-600'}`}>{money(i.closing_balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AsyncView>

      <Modal open={confirm} onClose={() => setConfirm(false)} title={`Generate invoices for ${monthLabel(month)}?`}>
        <p className="text-sm text-slate-600">
          One invoice per household with activity or a balance. Households already invoiced are skipped.
          After this, khata entries dated in {monthLabel(month)} are locked. Residents with the app are notified.
        </p>
        <ConfirmButtons onCancel={() => setConfirm(false)} onConfirm={generate} loading={busy} confirmLabel="Generate" />
      </Modal>

      <InvoiceView id={openId} onClose={() => setOpen(null)} />
    </div>
  );
}

const TYPE_LABEL: Record<LedgerType, string> = {
  delivery_charge: 'Delivery', payment: 'Payment', manual_charge: 'Charge', adjustment: 'Adjustment', opening_balance: 'Opening balance',
};

function InvoiceView({ id, onClose }: { id: string | null; onClose: () => void }) {
  const [inv, setInv] = useState<InvoiceFull | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setInv(null); setErr(null);
    if (!id) return;
    supabase.from('invoices').select('*').eq('id', id).single().then(({ data, error }) => {
      if (error) setErr(new ApiError(toBackendError(error)).message);
      else setInv(data as InvoiceFull);
    });
  }, [id]);

  if (!id) return null;
  return (
    <Modal open onClose={onClose} title="Invoice" wide>
      {err ? <p className="text-sm text-red-600">{err}</p> : !inv ? <div className="flex justify-center py-10"><Spinner /></div> : (
        <>
          <div id="invoice-print" className="text-sm">
            <div className="flex justify-between border-b border-slate-200 pb-3">
              <div>
                <div className="text-lg font-bold">{inv.plant_snapshot.name}</div>
                {inv.plant_snapshot.phone && <div className="text-slate-500">{inv.plant_snapshot.phone}</div>}
              </div>
              <div className="text-right">
                <div className="font-semibold">{inv.invoice_number}</div>
                <div className="text-slate-500">{monthLabel(inv.month.slice(0, 7))}</div>
                <div className="text-xs text-slate-400">Generated {dateTime(inv.generated_at)}</div>
              </div>
            </div>
            <div className="py-3">
              <div className="font-medium">{inv.household_snapshot.name}</div>
              <div className="text-slate-600">{inv.household_snapshot.phase_name}, Street {inv.household_snapshot.street}, House {inv.household_snapshot.house_number}{inv.household_snapshot.portion ? ` (${inv.household_snapshot.portion})` : ''}</div>
              {inv.household_snapshot.phone && <div className="text-slate-600">{inv.household_snapshot.phone}</div>}
            </div>
            <table className="w-full">
              <thead className="border-y border-slate-200 text-left text-xs uppercase text-slate-500">
                <tr><th className="py-1.5">Date</th><th className="py-1.5">Type</th><th className="py-1.5">Description</th><th className="py-1.5 text-right">Amount</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr><td className="py-1.5" colSpan={3}>Opening balance</td><td className="py-1.5 text-right">{money(inv.opening_balance)}</td></tr>
                {inv.items.map((it) => (
                  <tr key={it.id}>
                    <td className="whitespace-nowrap py-1.5">{dateShort(it.date)}</td>
                    <td className="py-1.5">{TYPE_LABEL[it.type]}{it.payment_method ? ` (${it.payment_method})` : ''}</td>
                    <td className="py-1.5">{it.description}</td>
                    <td className="py-1.5 text-right">{it.amount > 0 ? '+' : '−'}{money(Math.abs(it.amount))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="ml-auto mt-3 w-64 space-y-1 border-t border-slate-200 pt-2">
              <Line k="Charges" v={money(inv.charges_total)} />
              <Line k="Payments" v={`−${money(inv.payments_total)}`} />
              <Line k="Adjustments" v={money(inv.adjustments_total)} />
              <div className="flex justify-between border-t border-slate-200 pt-1 font-bold">
                <span>{inv.closing_balance >= 0 ? 'Amount due' : 'Advance (credit)'}</span><span>{money(Math.abs(inv.closing_balance))}</span>
              </div>
            </div>
          </div>
          <div className="no-print mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>Close</Button>
            <Button onClick={() => printInvoice()}>Print / Save PDF</Button>
          </div>
        </>
      )}
    </Modal>
  );
}

function Line({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between"><span className="text-slate-500">{k}</span><span>{v}</span></div>;
}

/** Prints only the invoice: copies its HTML into a fresh window with the page's stylesheet. */
function printInvoice() {
  const el = document.getElementById('invoice-print');
  if (!el) return;
  const w = window.open('', '_blank', 'width=800,height=900');
  if (!w) { window.print(); return; }
  const styles = Array.from(document.querySelectorAll('link[rel="stylesheet"], style')).map((n) => n.outerHTML).join('');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Invoice</title>${styles}</head><body style="background:white;padding:32px">${el.outerHTML}</body></html>`);
  w.document.close();
  let printed = false;
  const go = () => {
    if (printed || w.closed) return;
    printed = true;
    w.focus();
    w.print();
  };
  w.onload = go;
  // Some browsers don't fire onload for document.write; fall back after a short delay.
  window.setTimeout(go, 800);
}
