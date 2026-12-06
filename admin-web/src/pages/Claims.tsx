import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, type ClaimRow, type ClaimStatus } from '../lib/api';
import { errText, useAsync } from '../lib/useAsync';
import { AsyncView } from '../components/Layout';
import { Button, ClaimStatusPill, Empty, Field, Input, Spinner, Textarea, cn } from '../components/ui';
import { Modal, ModalFooter } from '../components/Modal';
import { ReasonModal } from '../components/ReasonModal';
import { useToast } from '../components/Toast';
import { balanceLabel, dateLong, dateTime, money } from '../lib/format';

const TABS: { key: ClaimStatus; label: string }[] = [
  { key: 'pending', label: 'To review' }, { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' }, { key: 'withdrawn', label: 'Withdrawn' },
];

/** Payment claims sent from the app. Approving posts a payment to the khata; nothing else does. */
export function Claims() {
  const [params, setParams] = useSearchParams();
  const status = (params.get('status') as ClaimStatus) || 'pending';
  const state = useAsync(() => api.listClaims(status, 200), [status]);
  const [open, setOpen] = useState<ClaimRow | null>(null);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Payments</h1>
        <p className="text-sm text-slate-500">Check every screenshot against your bank / wallet statement before approving. Cash handed over in person is recorded from the resident's page.</p>
      </div>
      <div className="flex gap-1 border-b border-slate-200">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setParams({ status: t.key })}
            className={cn('-mb-px border-b-2 px-3 py-2 text-sm font-medium', status === t.key ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-700')}>
            {t.label}
          </button>
        ))}
      </div>
      <AsyncView state={state}>
        {(rows) => rows.length === 0 ? <Empty title={status === 'pending' ? 'Nothing to review' : 'No claims'} /> : (
          <div className="overflow-x-auto rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr><th className="px-4 py-2">Submitted</th><th className="px-4 py-2">Household</th><th className="px-4 py-2">Method</th><th className="px-4 py-2 text-right">Amount</th><th className="px-4 py-2">Reference</th><th className="px-4 py-2">Status</th><th /></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.claim.id} className="hover:bg-slate-50">
                    <td className="whitespace-nowrap px-4 py-2">{dateTime(r.claim.submitted_at)}</td>
                    <td className="px-4 py-2"><Link className="font-medium hover:underline" to={`/residents/${r.household.id}`}>{r.household.name}</Link><div className="text-xs text-slate-500">{r.household.phase_name}, St {r.household.street}, H {r.household.house_number}</div></td>
                    <td className="px-4 py-2 capitalize">{r.claim.method}</td>
                    <td className="px-4 py-2 text-right font-medium">{money(r.claim.amount)}</td>
                    <td className="px-4 py-2">
                      {r.claim.transaction_ref ?? '—'}
                      {r.duplicate_ref_claims > 0 && <div className="text-xs font-medium text-red-600">⚠ reference used in {r.duplicate_ref_claims} other claim{r.duplicate_ref_claims > 1 ? 's' : ''}</div>}
                    </td>
                    <td className="px-4 py-2"><ClaimStatusPill status={r.claim.status} /></td>
                    <td className="px-4 py-2 text-right"><Button variant={r.claim.status === 'pending' ? 'primary' : 'secondary'} onClick={() => setOpen(r)}>{r.claim.status === 'pending' ? 'Review' : 'View'}</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AsyncView>
      <ReviewModal row={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); state.reload(); }} />
    </div>
  );
}

function ReviewModal({ row, onClose, onDone }: { row: ClaimRow | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [url, setUrl] = useState<string | null>(null);
  const [imgErr, setImgErr] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);

  useEffect(() => {
    setUrl(null); setImgErr(null); setNote('');
    if (!row) return;
    setAmount(String(row.claim.amount));
    if (row.claim.screenshot_path && !row.claim.screenshot_deleted_at) {
      // Signed URL valid for 2 minutes; the bucket itself is private.
      api.signedProofUrl(row.claim.screenshot_path).then(setUrl).catch((e) => setImgErr(errText(e)));
    }
  }, [row]);

  if (!row) return null;
  const c = row.claim;
  const n = Math.round(Number(amount));
  const amountOk = Number.isFinite(n) && n >= 1 && n <= c.amount;

  async function approve() {
    if (!amountOk || !row) return;
    setBusy(true);
    try {
      await api.approveClaim(c.id, n === c.amount ? null : n, note.trim() || null);
      toast.push('success', `Approved ${money(n)} — added to ${row.household.name}'s khata`);
      onDone();
    } catch (e) {
      toast.push('error', errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Modal open={!rejecting} onClose={onClose} title={`Payment claim — ${row.household.name}`} wide>
        <div className="grid gap-5 md:grid-cols-2">
          <div className="flex min-h-64 items-center justify-center rounded-lg bg-slate-100">
            {!c.screenshot_path ? <p className="text-sm text-slate-500">No screenshot (cash claim)</p>
              : c.screenshot_deleted_at ? <p className="p-4 text-center text-sm text-slate-500">Screenshot deleted on {dateLong(c.screenshot_deleted_at)} (kept 90 days after review, as the privacy policy says).</p>
              : imgErr ? <p className="p-4 text-sm text-red-600">{imgErr}</p>
              : !url ? <Spinner />
              : <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="Payment screenshot" className="max-h-[60vh] rounded-lg object-contain" /></a>}
          </div>
          <div className="space-y-2 text-sm">
            <Row k="Claimed">{money(c.amount)} ({c.method})</Row>
            <Row k="Reference">{c.transaction_ref ?? '—'}</Row>
            {row.duplicate_ref_claims > 0 && <p className="rounded bg-red-50 p-2 text-xs text-red-700">This reference number appears in {row.duplicate_ref_claims} other pending/approved claim(s). Possible duplicate screenshot.</p>}
            <Row k="Submitted">{dateTime(c.submitted_at)}</Row>
            {row.booking && <Row k="For booking">#{row.booking.queue_number} on {dateLong(row.booking.date)} ({money(row.booking.price)})</Row>}
            {c.note && <Row k="Resident note">{c.note}</Row>}
            <Row k="Khata now">{balanceLabel(row.household.balance)}</Row>
            {c.status !== 'pending' && (
              <>
                <Row k="Status"><ClaimStatusPill status={c.status} /></Row>
                {c.approved_amount !== null && <Row k="Approved">{money(c.approved_amount)}</Row>}
                {c.rejection_reason && <Row k="Reason">{c.rejection_reason}</Row>}
                {c.review_note && <Row k="Review note">{c.review_note}</Row>}
                <Row k="Reviewed">{dateTime(c.reviewed_at)}</Row>
              </>
            )}
            {c.status === 'pending' && (
              <div className="space-y-3 border-t border-slate-100 pt-3">
                <Field label="Amount to approve (Rs)" hint="Lower it if the screenshot shows less than claimed.">
                  <Input type="number" min={1} max={c.amount} value={amount} onChange={(e) => setAmount(e.target.value)} />
                </Field>
                {!amountOk && <p className="text-xs text-red-600">Between Rs 1 and {money(c.amount)}.</p>}
                <Field label="Note to resident" hint="Optional. The resident sees this, e.g. why a lower amount was approved."><Textarea rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
              </div>
            )}
          </div>
        </div>
        <ModalFooter>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Close</Button>
          {c.status === 'pending' && (
            <>
              <Button variant="danger" onClick={() => setRejecting(true)} disabled={busy}>Reject</Button>
              <Button variant="success" onClick={approve} loading={busy} disabled={!amountOk}>Approve {amountOk ? money(n) : ''}</Button>
            </>
          )}
        </ModalFooter>
      </Modal>
      <ReasonModal
        open={rejecting} title="Reject payment claim" confirmLabel="Reject" danger
        description="The resident sees this reason (e.g. 'Amount not received in account', 'Screenshot unclear')."
        onClose={() => setRejecting(false)}
        onConfirm={async (r) => {
          try {
            await api.rejectClaim(c.id, r);
            toast.push('success', 'Claim rejected');
            setRejecting(false);
            onDone();
          } catch (e) {
            toast.push('error', errText(e));
          }
        }}
      />
    </>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return <div className="flex justify-between gap-3"><span className="text-slate-500">{k}</span><span className="text-right">{children}</span></div>;
}
