import { useEffect, useRef, useState } from 'react';
import { api, newKey, type PaymentMethod } from '../lib/api';
import { errText } from '../lib/useAsync';
import { money } from '../lib/format';
import { Modal, ConfirmButtons } from './Modal';
import { Field, Input, Select, Textarea } from './ui';
import { useToast } from './Toast';

export type KhataAction = 'payment' | 'charge' | 'adjustment' | 'opening';

const TITLES: Record<KhataAction, string> = {
  payment: 'Record a payment received',
  charge: 'Add a manual charge',
  adjustment: 'Add an adjustment',
  opening: 'Set opening balance (old khata)',
};

/** One modal for every money-affecting admin action on a household's khata. */
export function KhataActionModal({ action, householdId, householdName, onClose, onDone }: {
  action: KhataAction | null;
  householdId: string;
  householdName: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [amount, setAmount] = useState('');
  const [direction, setDirection] = useState<'owes' | 'credit'>('owes');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [reference, setReference] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey()); // one idempotency key per opened form: double-clicks post once
  const toast = useToast();

  useEffect(() => {
    if (action) {
      setAmount(''); setDirection(action === 'adjustment' ? 'credit' : 'owes'); setMethod('cash');
      setReference(''); setText(''); key.current = newKey();
    }
  }, [action]);

  if (!action) return null;
  const n = Math.round(Number(amount));
  const amountOk = Number.isFinite(n) && n >= 1 && n <= 10_000_000;
  const reasonRequired = action === 'charge' || action === 'adjustment';
  const textOk = !reasonRequired || text.trim().length >= 3;
  const signed = action === 'opening' || action === 'adjustment' ? (direction === 'owes' ? n : -n) : n;

  async function submit() {
    if (!amountOk || !textOk) return;
    setBusy(true);
    try {
      if (action === 'payment') {
        await api.recordPayment({ p_household_id: householdId, p_amount: n, p_method: method, p_reference: reference.trim() || null, p_note: text.trim() || null, p_idempotency_key: key.current });
      } else if (action === 'charge') {
        await api.addManualCharge({ p_household_id: householdId, p_amount: n, p_reason: text.trim(), p_idempotency_key: key.current });
      } else if (action === 'adjustment') {
        await api.addAdjustment({ p_household_id: householdId, p_amount: signed, p_reason: text.trim(), p_idempotency_key: key.current });
      } else {
        await api.setOpeningBalance({ p_household_id: householdId, p_amount: signed, p_note: text.trim() || null, p_idempotency_key: key.current });
      }
      toast.push('success', 'Saved to khata');
      onDone();
    } catch (e) {
      toast.push('error', errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={TITLES[action]}>
      <p className="mb-3 text-sm text-slate-500">Household: <b className="text-slate-700">{householdName}</b></p>
      <div className="space-y-3">
        <Field label="Amount (Rs)" required>
          <Input type="number" min={1} step={1} value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
        </Field>

        {(action === 'opening' || action === 'adjustment') && (
          <Field label="Direction" required>
            <Select value={direction} onChange={(e) => setDirection(e.target.value as 'owes' | 'credit')}>
              <option value="owes">Resident owes the plant more (+)</option>
              <option value="credit">Reduce what the resident owes / advance credit (−)</option>
            </Select>
          </Field>
        )}

        {action === 'payment' && (
          <>
            <Field label="Method" required>
              <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                <option value="cash">Cash</option>
                <option value="online">Online (bank / Raast / JazzCash / Easypaisa)</option>
              </Select>
            </Field>
            <Field label="Reference" hint="Optional transaction number"><Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={64} /></Field>
          </>
        )}

        <Field
          label={reasonRequired ? 'Reason' : 'Note'}
          required={reasonRequired}
          hint={reasonRequired ? 'Required. The resident sees this in their khata.' : 'Optional'}
        >
          <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={250} />
        </Field>

        {amountOk && (
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
            {action === 'payment' && <>Balance goes <b>down</b> by {money(n)}.</>}
            {action === 'charge' && <>Balance goes <b>up</b> by {money(n)}.</>}
            {(action === 'adjustment' || action === 'opening') && (signed > 0 ? <>Balance goes <b>up</b> by {money(n)}.</> : <>Balance goes <b>down</b> by {money(n)}.</>)}
          </div>
        )}
      </div>
      <ConfirmButtons onCancel={onClose} onConfirm={submit} loading={busy} confirmLabel="Save" />
    </Modal>
  );
}
