import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, type Booking, type LedgerEntry } from '../lib/api';
import { errText, useAsync } from '../lib/useAsync';
import { AsyncView } from '../components/Layout';
import { Badge, BookingStatusPill, Button, Card, ClaimStatusPill, Empty, HouseholdStatusPill } from '../components/ui';
import { Modal, ConfirmButtons } from '../components/Modal';
import { ReasonModal } from '../components/ReasonModal';
import { HouseholdForm } from '../components/HouseholdForm';
import { KhataActionModal, type KhataAction } from '../components/KhataActionModal';
import { BookForHouseholdModal } from '../components/BookForHouseholdModal';
import { useToast } from '../components/Toast';
import { balanceLabel, dateLong, dateShort, dateTime, money, windowLabel } from '../lib/format';
import { telLink, waLink } from '../lib/whatsapp';

const LEDGER_LABEL: Record<LedgerEntry['type'], string> = {
  delivery_charge: 'Delivery', payment: 'Payment', manual_charge: 'Charge', adjustment: 'Adjustment', opening_balance: 'Opening balance',
};

type Pending =
  | { kind: 'reject' } | { kind: 'suspend' } | { kind: 'void'; entry: LedgerEntry } | { kind: 'cancel'; booking: Booking }
  | null;

export function ResidentDetail() {
  const { id = '' } = useParams();
  const state = useAsync(() => api.getHousehold(id), [id]);
  const phases = useAsync(() => api.getPhases(), []);
  const toast = useToast();
  const [reason, setReason] = useState<Pending>(null);
  const [khata, setKhata] = useState<KhataAction | null>(null);
  const [editing, setEditing] = useState(false);
  const [booking, setBooking] = useState(false);
  const [confirmApprove, setConfirmApprove] = useState<'new' | 'link' | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    try {
      await fn();
      toast.push('success', ok);
      state.reload();
    } catch (e) {
      toast.push('error', errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AsyncView state={state}>
      {(d) => {
        const h = d.household;
        const verifyMsg = `Assalam o Alaikum ${h.name}, this is Ghauri Town Services. We received your registration for ${h.phase_name}, Street ${h.street}, House ${h.house_number}${h.portion ? ` (${h.portion})` : ''}. Please reply YES to confirm this is your number and address.`;
        const wa = waLink(h.phone, verifyMsg);
        const tel = telLink(h.phone);
        const canTransact = h.status === 'approved' || h.status === 'suspended';

        return (
          <div className="space-y-5">
            <Link to="/residents" className="text-sm text-brand-600 hover:underline">← Residents</Link>

            {/* Header */}
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-xl font-bold">{h.name}</h1>
                    <HouseholdStatusPill status={h.status} />
                    {!h.has_app && <Badge>No app</Badge>}
                    {h.app_account_deleted_at && <Badge tone="red">App account deleted</Badge>}
                  </div>
                  <p className="mt-1 text-sm text-slate-600">
                    {h.phase_name}, Street {h.street}, House {h.house_number}{h.portion ? ` (${h.portion})` : ''}
                  </p>
                  <p className="text-sm text-slate-600">
                    {h.phone ?? '—'}{' '}
                    {tel && <a href={tel} className="ml-2 text-brand-600 hover:underline">Call</a>}
                    {wa && <a href={wa} target="_blank" rel="noreferrer" className="ml-2 text-emerald-600 hover:underline">WhatsApp</a>}
                  </p>
                  {h.rejection_reason && <p className="mt-1 text-sm text-red-600">Rejected: {h.rejection_reason}</p>}
                  {h.suspension_reason && <p className="mt-1 text-sm text-red-600">Suspended: {h.suspension_reason}</p>}
                  {h.admin_notes && <p className="mt-1 text-sm text-slate-500">Note: {h.admin_notes}</p>}
                  <p className="mt-1 text-xs text-slate-400">Registered {dateTime(h.submitted_at)}{h.approved_at ? ` · approved ${dateTime(h.approved_at)}` : ''}</p>
                </div>
                <div className="text-right">
                  <div className="text-xs text-slate-500">Khata balance</div>
                  <div className={`text-2xl font-bold ${h.balance > 0 ? 'text-red-600' : h.balance < 0 ? 'text-emerald-600' : 'text-slate-700'}`}>{balanceLabel(h.balance)}</div>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                {h.status === 'pending' && (
                  <>
                    {wa && <a href={wa} target="_blank" rel="noreferrer" className="inline-flex items-center rounded-lg bg-emerald-50 px-3.5 py-2 text-sm font-medium text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-100">1. Verify on WhatsApp</a>}
                    <Button variant="success" onClick={() => setConfirmApprove('new')} disabled={busy}>Approve</Button>
                    {d.link_candidate && <Button variant="secondary" onClick={() => setConfirmApprove('link')} disabled={busy}>Approve &amp; link to existing</Button>}
                    <Button variant="danger" onClick={() => setReason({ kind: 'reject' })} disabled={busy}>Reject</Button>
                  </>
                )}
                {h.status === 'approved' && (
                  <>
                    <Button onClick={() => setBooking(true)}>Book tanker</Button>
                    <Button variant="danger" onClick={() => setReason({ kind: 'suspend' })} disabled={busy}>Suspend</Button>
                  </>
                )}
                {h.status === 'suspended' && (
                  <Button variant="success" loading={busy} onClick={() => run(() => api.reactivateHousehold(h.id), 'Reactivated')}>Reactivate</Button>
                )}
                {h.status !== 'deleted' && h.status !== 'rejected' && (
                  <Button variant="secondary" onClick={() => setEditing(true)} disabled={!phases.data}>Edit details</Button>
                )}
              </div>
            </Card>

            {/* Duplicate / link warnings */}
            {d.link_candidate && h.status === 'pending' && (
              <div className="rounded-lg bg-violet-50 p-4 text-sm text-violet-800 ring-1 ring-violet-200">
                This phone number matches an existing household without the app:{' '}
                <Link to={`/residents/${d.link_candidate.id}`} className="font-semibold underline">{d.link_candidate.name}</Link>{' '}
                ({d.link_candidate.phase_name}, St {d.link_candidate.street}, H {d.link_candidate.house_number}) — khata {balanceLabel(d.link_candidate.balance)}.
                If it is the same family, choose <b>Approve &amp; link</b> so their history and khata carry over.
              </div>
            )}
            {d.duplicates.length > 0 && (
              <div className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800 ring-1 ring-amber-200">
                Same address as:{' '}
                {d.duplicates.map((x, i) => (
                  <span key={x.id}>{i > 0 && ', '}<Link to={`/residents/${x.id}`} className="font-semibold underline">{x.name}</Link> ({x.status})</span>
                ))}
                . This can be a different portion/family — check before approving.
              </div>
            )}

            {/* Khata */}
            {canTransact && (
              <Card
                title="Khata"
                actions={
                  <>
                    <Button variant="secondary" onClick={() => setKhata('payment')}>Record payment</Button>
                    <Button variant="secondary" onClick={() => setKhata('charge')}>Add charge</Button>
                    <Button variant="ghost" onClick={() => setKhata('adjustment')}>Adjustment</Button>
                    <Button variant="ghost" onClick={() => setKhata('opening')}>Opening balance</Button>
                  </>
                }
              >
                {d.ledger.length === 0 ? <Empty title="No khata entries yet" hint="Use Opening balance to bring over the old notebook balance." /> : (
                  <div className="-m-4 overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                        <tr><th className="px-4 py-2">Date</th><th className="px-4 py-2">Type</th><th className="px-4 py-2">Description</th><th className="px-4 py-2 text-right">Amount</th><th className="px-4 py-2" /></tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {d.ledger.map((e) => {
                          const dead = e.status === 'void' || !!e.reversed_at;
                          return (
                            <tr key={e.id} className={dead ? 'text-slate-400' : ''}>
                              <td className="whitespace-nowrap px-4 py-2">{dateShort(e.entry_date)}</td>
                              <td className="px-4 py-2">
                                {LEDGER_LABEL[e.type]}{e.payment_method ? ` (${e.payment_method})` : ''}
                                {e.status === 'void' && <Badge tone="slate"> void</Badge>}
                                {e.reversed_at && <Badge tone="slate"> reversed</Badge>}
                              </td>
                              <td className={`px-4 py-2 ${dead ? 'line-through' : ''}`}>
                                {e.description}
                                {e.void_reason && <div className="text-xs no-underline">Void reason: {e.void_reason}</div>}
                              </td>
                              <td className={`whitespace-nowrap px-4 py-2 text-right font-medium ${dead ? '' : e.amount > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                                {e.amount > 0 ? '+' : '−'}{money(Math.abs(e.amount))}
                              </td>
                              <td className="px-4 py-2 text-right">
                                {!dead && e.type !== 'delivery_charge' && (
                                  <button className="text-xs text-red-600 hover:underline" onClick={() => setReason({ kind: 'void', entry: e })}>Void</button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    <p className="px-4 py-2 text-xs text-slate-400">+ adds to what the resident owes · − is a payment or credit.</p>
                  </div>
                )}
              </Card>
            )}

            {/* Bookings */}
            <Card title={`Bookings (${d.bookings.length})`}>
              {d.bookings.length === 0 ? <Empty title="No bookings" /> : (
                <div className="-m-4 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                      <tr><th className="px-4 py-2">Date</th><th className="px-4 py-2">#</th><th className="px-4 py-2">Tanker</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Window</th><th className="px-4 py-2 text-right">Price</th><th className="px-4 py-2" /></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {d.bookings.map((b) => (
                        <tr key={b.id}>
                          <td className="whitespace-nowrap px-4 py-2">{dateLong(b.date)}</td>
                          <td className="px-4 py-2 font-semibold">{b.queue_number}</td>
                          <td className="px-4 py-2 capitalize">{b.tanker_type}{b.created_via === 'admin' && <span className="ml-1 text-xs text-slate-400">(by plant)</span>}</td>
                          <td className="px-4 py-2"><BookingStatusPill status={b.status} />{b.cancel_reason && <div className="text-xs text-slate-400">{b.cancel_reason}</div>}</td>
                          <td className="whitespace-nowrap px-4 py-2 text-slate-600">{b.delivered_at ? `Delivered ${dateTime(b.delivered_at)}` : windowLabel(b.window_start, b.window_end)}</td>
                          <td className="px-4 py-2 text-right">{money(b.price)}</td>
                          <td className="px-4 py-2 text-right">
                            {b.status !== 'delivered' && b.status !== 'cancelled' && (
                              <button className="text-xs text-red-600 hover:underline" onClick={() => setReason({ kind: 'cancel', booking: b })}>Cancel</button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            {/* Claims & invoices */}
            <div className="grid gap-5 lg:grid-cols-2">
              <Card title="Payment claims">
                {d.claims.length === 0 ? <Empty title="No payment claims" /> : (
                  <ul className="divide-y divide-slate-100 text-sm">
                    {d.claims.map((c) => (
                      <li key={c.id} className="flex items-center justify-between gap-2 py-2">
                        <div>
                          <div className="font-medium">{money(c.amount)} · {c.method}{c.approved_amount !== null && c.approved_amount !== c.amount ? ` (approved ${money(c.approved_amount)})` : ''}</div>
                          <div className="text-xs text-slate-500">{dateTime(c.submitted_at)}{c.transaction_ref ? ` · ref ${c.transaction_ref}` : ''}</div>
                          {c.rejection_reason && <div className="text-xs text-red-600">{c.rejection_reason}</div>}
                        </div>
                        <ClaimStatusPill status={c.status} />
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              <Card title="Invoices">
                {d.invoices.length === 0 ? <Empty title="No invoices yet" /> : (
                  <ul className="divide-y divide-slate-100 text-sm">
                    {d.invoices.map((i) => (
                      <li key={i.id} className="flex items-center justify-between py-2">
                        <Link to={`/invoices?month=${i.month.slice(0, 7)}&open=${i.id}`} className="text-brand-600 hover:underline">{i.invoice_number}</Link>
                        <span>{money(i.closing_balance)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>

            {/* Modals */}
            <Modal open={confirmApprove !== null} onClose={() => setConfirmApprove(null)} title={confirmApprove === 'link' ? 'Approve and link?' : 'Approve household?'}>
              <p className="text-sm text-slate-600">
                {confirmApprove === 'link' && d.link_candidate
                  ? <>This app account will be attached to the existing household <b>{d.link_candidate.name}</b>. Its bookings and khata carry over. This registration record is removed.</>
                  : <>Have you verified the phone number and address (e.g. on WhatsApp)? Once approved, <b>{h.name}</b> can book tankers.</>}
              </p>
              <ConfirmButtons
                onCancel={() => setConfirmApprove(null)}
                loading={busy}
                confirmLabel="Approve"
                onConfirm={() => run(async () => {
                  const res = await api.approveHousehold(h.id, confirmApprove === 'link' ? d.link_candidate?.id ?? null : null);
                  setConfirmApprove(null);
                  if (res.id !== h.id) window.location.replace(`/residents/${res.id}`);
                }, 'Approved')}
              />
            </Modal>

            <ReasonModal
              open={reason?.kind === 'reject'} title="Reject registration" confirmLabel="Reject" danger
              description="The resident sees this reason and can correct their details and submit again."
              onClose={() => setReason(null)}
              onConfirm={(r) => run(async () => { await api.rejectHousehold(h.id, r); setReason(null); }, 'Rejected')}
            />
            <ReasonModal
              open={reason?.kind === 'suspend'} title="Suspend household" confirmLabel="Suspend" danger
              description="A suspended household cannot make new bookings. Existing bookings stay until you cancel them."
              onClose={() => setReason(null)}
              onConfirm={(r) => run(async () => { await api.suspendHousehold(h.id, r); setReason(null); }, 'Suspended')}
            />
            <ReasonModal
              open={reason?.kind === 'void'} title="Void khata entry" confirmLabel="Void entry" danger
              description={reason?.kind === 'void' ? `${LEDGER_LABEL[reason.entry.type]} of ${money(Math.abs(reason.entry.amount))}: "${reason.entry.description}". If this month is already invoiced, a reversing entry is posted today instead.` : ''}
              onClose={() => setReason(null)}
              onConfirm={(r) => run(async () => { if (reason?.kind === 'void') await api.voidEntry(reason.entry.id, r); setReason(null); }, 'Entry voided')}
            />
            <ReasonModal
              open={reason?.kind === 'cancel'} title="Cancel booking" confirmLabel="Cancel booking" danger
              description={reason?.kind === 'cancel' ? `Booking #${reason.booking.queue_number} on ${dateLong(reason.booking.date)}. The slot reopens for others; the resident is notified.` : ''}
              onClose={() => setReason(null)}
              onConfirm={(r) => run(async () => { if (reason?.kind === 'cancel') await api.cancelBooking(reason.booking.id, r); setReason(null); }, 'Booking cancelled')}
            />

            <KhataActionModal action={khata} householdId={h.id} householdName={h.name} onClose={() => setKhata(null)} onDone={() => { setKhata(null); state.reload(); }} />
            <BookForHouseholdModal open={booking} householdId={h.id} householdName={h.name} phaseId={h.phase_id} onClose={() => setBooking(false)} onDone={() => { setBooking(false); state.reload(); }} />

            <Modal open={editing} onClose={() => setEditing(false)} title="Edit household">
              {phases.data && (
                <HouseholdForm
                  phases={phases.data}
                  submitLabel="Save"
                  initial={{ name: h.name, phone: h.phone ?? '', phase_id: h.phase_id, street: h.street, house_number: h.house_number, portion: h.portion ?? '', admin_notes: h.admin_notes ?? '' }}
                  onCancel={() => setEditing(false)}
                  onSubmit={async (v) => {
                    try {
                      await api.updateHousehold({ p_id: h.id, p_name: v.name, p_phone: v.phone, p_phase_id: v.phase_id, p_street: v.street, p_house_number: v.house_number, p_portion: v.portion || null, p_admin_notes: v.admin_notes || null });
                      toast.push('success', 'Saved');
                      setEditing(false);
                      state.reload();
                    } catch (e) {
                      toast.push('error', errText(e));
                    }
                  }}
                />
              )}
            </Modal>
          </div>
        );
      }}
    </AsyncView>
  );
}
