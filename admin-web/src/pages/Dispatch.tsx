import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type BookingStatus, type DispatchItem } from '../lib/api';
import { errText, useAsync } from '../lib/useAsync';
import { AsyncView } from '../components/Layout';
import { AvailabilityPill, BookingStatusPill, Button, Card, Empty, Field, Input } from '../components/ui';
import { Modal, ConfirmButtons } from '../components/Modal';
import { ReasonModal } from '../components/ReasonModal';
import { useToast } from '../components/Toast';
import { balanceLabel, dateLong, money, time, todayKarachi, windowLabel } from '../lib/format';
import { telLink, waLink } from '../lib/whatsapp';

const UNDO: Partial<Record<BookingStatus, BookingStatus>> = { confirmed: 'booked', dispatched: 'confirmed', delivered: 'dispatched' };

/** Today's (or any day's) queue in order, with one-tap WhatsApp messages and status buttons. */
export function Dispatch() {
  const [date, setDate] = useState(todayKarachi());
  const [showCancelled, setShowCancelled] = useState(false);
  const state = useAsync(() => api.dispatchQueue(date), [date]);
  const toast = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deliver, setDeliver] = useState<DispatchItem | null>(null);
  const [cancel, setCancel] = useState<DispatchItem | null>(null);
  const [undo, setUndo] = useState<DispatchItem | null>(null);

  // Refresh every minute so new bookings and resident cancellations appear without reloading.
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') state.reload(); }, 60_000);
    return () => window.clearInterval(t);
  }, [date]); // eslint-disable-line react-hooks/exhaustive-deps

  async function setStatus(item: DispatchItem, status: BookingStatus, cash: number | null = null) {
    setBusyId(item.booking.id);
    try {
      await api.setBookingStatus({ p_booking_id: item.booking.id, p_status: status, p_cash_collected: cash, p_note: null });
      toast.push('success', `#${item.booking.queue_number} → ${status}`);
      state.reload();
      return true;
    } catch (e) {
      toast.push('error', errText(e));
      return false;
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Dispatch</h1>
          <p className="text-sm text-slate-500">Work down the queue in order. WhatsApp buttons open a prepared message; the status buttons notify residents who have the app.</p>
        </div>
        <div className="flex items-end gap-2">
          <Field label="Date"><Input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></Field>
          <Button variant="secondary" onClick={() => setDate(todayKarachi())}>Today</Button>
          <Button variant="ghost" onClick={state.reload} loading={state.loading}>Refresh</Button>
        </div>
      </div>

      <AsyncView state={state}>
        {(q) => {
          const items = q.items.filter((i) => showCancelled || i.booking.status !== 'cancelled');
          const c = q.plan?.counts ?? {};
          return (
            <>
              {q.plan ? (
                <Card>
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
                    <span className="font-semibold">{dateLong(q.date)}</span>
                    <AvailabilityPill a={q.plan.availability} />
                    <span>{q.plan.booked_count}/{q.plan.capacity} booked</span>
                    <span className="text-blue-700">{c.booked ?? 0} waiting</span>
                    <span className="text-violet-700">{c.confirmed ?? 0} confirmed</span>
                    <span className="text-amber-700">{c.dispatched ?? 0} on the way</span>
                    <span className="text-emerald-700">{c.delivered ?? 0} delivered</span>
                    <span className="text-slate-500">{c.cancelled ?? 0} cancelled</span>
                    <label className="ml-auto flex items-center gap-2 text-slate-600">
                      <input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} /> Show cancelled
                    </label>
                  </div>
                </Card>
              ) : <Empty title="No plan for this day" hint="Days are created when they come within the booking horizon." />}

              {items.length === 0 && q.plan && <Empty title="No bookings" />}

              <div className="space-y-2">
                {items.map((it) => {
                  const b = it.booking;
                  const h = it.household;
                  const busy = busyId === b.id;
                  const dead = b.status === 'cancelled';
                  const back = UNDO[b.status];
                  return (
                    <div key={b.id} className={`rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200 ${dead ? 'opacity-60' : ''}`}>
                      <div className="flex flex-wrap items-start gap-4">
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-lg font-bold text-brand-700">{b.queue_number}</div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link to={`/residents/${h.id}`} className="font-semibold hover:underline">{h.name}</Link>
                            <BookingStatusPill status={b.status} />
                            <span className="text-sm capitalize text-slate-600">{b.tanker_type} · {money(b.price)}</span>
                            {b.created_via === 'admin' && <span className="text-xs text-slate-400">phone order</span>}
                          </div>
                          <div className="text-sm text-slate-600">{h.phase_name}, St {h.street}, H {h.house_number}{h.portion ? ` (${h.portion})` : ''}</div>
                          <div className="text-xs text-slate-500">
                            {h.phone ?? 'no phone'} · khata {balanceLabel(h.balance)} ·{' '}
                            {b.delivered_at ? `delivered ${time(b.delivered_at)}` : dead ? `cancelled: ${b.cancel_reason ?? ''}` : `window ${windowLabel(b.window_start, b.window_end)}`}
                          </div>
                          {b.note && <div className="text-xs text-slate-500">Note: {b.note}</div>}
                        </div>
                        {!dead && (
                          <div className="flex flex-wrap items-center gap-2">
                            <WaButton phone={h.phone} text={b.status === 'booked' ? it.messages.confirm : b.status === 'delivered' ? it.messages.delivered : it.messages.dispatched} />
                            {telLink(h.phone) && <a href={telLink(h.phone)!} className="rounded-lg px-2 py-2 text-sm text-brand-600 hover:bg-slate-100">Call</a>}
                            {b.status === 'booked' && <Button variant="secondary" loading={busy} onClick={() => setStatus(it, 'confirmed')}>Confirm</Button>}
                            {(b.status === 'booked' || b.status === 'confirmed') && <Button loading={busy} onClick={() => setStatus(it, 'dispatched')}>Dispatch</Button>}
                            {b.status !== 'delivered' && <Button variant="success" disabled={busy} onClick={() => setDeliver(it)}>Delivered</Button>}
                            {back && <Button variant="ghost" disabled={busy} onClick={() => (b.status === 'delivered' ? setUndo(it) : setStatus(it, back))}>Undo</Button>}
                            {b.status !== 'delivered' && <Button variant="ghost" className="text-red-600" disabled={busy} onClick={() => setCancel(it)}>Cancel</Button>}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          );
        }}
      </AsyncView>

      <DeliverModal item={deliver} onClose={() => setDeliver(null)} onConfirm={async (cash) => { if (deliver && (await setStatus(deliver, 'delivered', cash))) setDeliver(null); }} busy={busyId !== null} />

      <Modal open={undo !== null} onClose={() => setUndo(null)} title="Undo delivery?">
        <p className="text-sm text-slate-600">
          Booking #{undo?.booking.queue_number} goes back to “on the way” and its delivery charge of {money(undo?.booking.price)} is reversed in the khata.
          Cash you recorded when marking it delivered is reversed too. Payments the resident reported from the app (and you approved) stay.
          The resident gets a “Delivery corrected” notification.
        </p>
        <ConfirmButtons onCancel={() => setUndo(null)} danger confirmLabel="Undo delivery" loading={busyId !== null}
          onConfirm={async () => { if (undo && (await setStatus(undo, 'dispatched'))) setUndo(null); }} />
      </Modal>

      <ReasonModal
        open={cancel !== null} title="Cancel booking" confirmLabel="Cancel booking" danger
        description={cancel ? `#${cancel.booking.queue_number} — ${cancel.household.name}. The slot reopens and the resident is notified (if they have the app). Queue numbers of others do not change.` : ''}
        onClose={() => setCancel(null)}
        onConfirm={async (r) => {
          if (!cancel) return;
          try {
            await api.cancelBooking(cancel.booking.id, r);
            toast.push('success', 'Booking cancelled');
            setCancel(null);
            state.reload();
          } catch (e) {
            toast.push('error', errText(e));
          }
        }}
      />
    </div>
  );
}

function WaButton({ phone, text }: { phone: string | null; text: string }) {
  const href = waLink(phone, text);
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-100">
      WhatsApp
    </a>
  );
}

function DeliverModal({ item, onClose, onConfirm, busy }: { item: DispatchItem | null; onClose: () => void; onConfirm: (cash: number | null) => void; busy: boolean }) {
  const [cash, setCash] = useState('');
  useEffect(() => { setCash(''); }, [item]);
  if (!item) return null;
  const n = cash.trim() === '' ? null : Math.round(Number(cash));
  const invalid = n !== null && (!Number.isFinite(n) || n < 1);
  return (
    <Modal open onClose={onClose} title={`Mark #${item.booking.queue_number} delivered`}>
      <p className="mb-3 text-sm text-slate-600">
        {item.household.name} — a charge of <b>{money(item.booking.price)}</b> is added to the khata.
        Current khata: {balanceLabel(item.household.balance)}.
      </p>
      <Field label="Cash collected at the door (Rs)" hint="Leave empty if nothing was collected. Recorded as a cash payment.">
        <Input type="number" min={1} value={cash} onChange={(e) => setCash(e.target.value)} autoFocus />
      </Field>
      {invalid && <p className="mt-1 text-xs text-red-600">Enter a whole amount of at least Rs 1.</p>}
      <ConfirmButtons onCancel={onClose} onConfirm={() => !invalid && onConfirm(n)} loading={busy} confirmLabel="Mark delivered" />
    </Modal>
  );
}
