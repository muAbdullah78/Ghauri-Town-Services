import { useEffect, useMemo, useRef, useState } from 'react';
import { api, newKey, type DayPlan, type Phase, type TankerType } from '../lib/api';
import { errText } from '../lib/useAsync';
import { dateLong, money } from '../lib/format';
import { Modal, ConfirmButtons } from './Modal';
import { AvailabilityPill, Field, Input, Select, Textarea } from './ui';
import { useToast } from './Toast';

/** Phone order: book a tanker on behalf of a household. It takes the next queue number like any booking. */
export function BookForHouseholdModal({ open, householdId, householdName, phaseId, onClose, onDone }: {
  open: boolean;
  householdId: string;
  householdName: string;
  phaseId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [plans, setPlans] = useState<DayPlan[] | null>(null);
  const [phases, setPhases] = useState<Phase[] | null>(null);
  const [date, setDate] = useState('');
  const [type, setType] = useState<TankerType>('full');
  const [customPrice, setCustomPrice] = useState('');
  const [override, setOverride] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());
  const toast = useToast();

  useEffect(() => {
    if (!open) return;
    key.current = newKey();
    setType('full'); setCustomPrice(''); setOverride(false); setNote('');
    Promise.all([api.getDayPlans(), api.getPhases()])
      .then(([p, ph]) => {
        setPlans(p); setPhases(ph);
        setDate((p.find((x) => x.availability === 'open') ?? p[0])?.date ?? '');
      })
      .catch((e) => toast.push('error', errText(e)));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const plan = plans?.find((p) => p.date === date);
  const effective = useMemo(() => {
    if (!plan || !phases) return null;
    const o = plan.price_overrides.find((x) => x.phase_id === phaseId);
    const ph = phases.find((x) => x.id === phaseId);
    return type === 'full' ? o?.full_price ?? ph?.full_price ?? null : o?.half_price ?? ph?.half_price ?? null;
  }, [plan, phases, phaseId, type]);
  const blocked = plan && plan.availability !== 'open';

  async function submit() {
    const price = customPrice.trim() === '' ? null : Math.round(Number(customPrice));
    if (price !== null && (!Number.isFinite(price) || price < 0)) { toast.push('error', 'Enter a valid price.'); return; }
    if (price === null && effective === null) { toast.push('error', 'No price set for this phase. Enter a price.'); return; }
    if (blocked && !override) { toast.push('error', 'This day is not open. Tick "Override" to book anyway.'); return; }
    setBusy(true);
    try {
      const b = await api.createBooking({ p_household_id: householdId, p_date: date, p_tanker_type: type, p_price: price, p_override: override, p_note: note.trim() || null, p_idempotency_key: key.current });
      toast.push('success', `Booked — queue #${b.queue_number} on ${dateLong(b.date)}`);
      onDone();
    } catch (e) {
      toast.push('error', errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={`Book a tanker for ${householdName}`}>
      {!plans ? <p className="text-sm text-slate-500">Loading days…</p> : (
        <div className="space-y-3">
          <Field label="Date" required>
            <Select value={date} onChange={(e) => setDate(e.target.value)}>
              {plans.map((p) => (
                <option key={p.date} value={p.date}>
                  {dateLong(p.date)} — {p.availability} · {p.remaining} left
                </option>
              ))}
            </Select>
          </Field>
          {plan && <div className="flex items-center gap-2 text-sm text-slate-500"><AvailabilityPill a={plan.availability} /> {plan.booked_count}/{plan.capacity} booked</div>}
          <Field label="Tanker" required>
            <Select value={type} onChange={(e) => setType(e.target.value as TankerType)}>
              <option value="full">Full tanker</option>
              <option value="half">Half tanker</option>
            </Select>
          </Field>
          <Field label="Price (Rs)" hint={effective !== null ? `Leave empty to use the phase price: ${money(effective)}` : 'No phase price set — enter a price.'}>
            <Input type="number" min={0} value={customPrice} onChange={(e) => setCustomPrice(e.target.value)} placeholder={effective !== null ? String(effective) : ''} />
          </Field>
          {blocked && (
            <label className="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
              <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} className="mt-0.5" />
              <span>Override: this day is <b>{plan?.availability}</b>. Book anyway (recorded in the audit log).</span>
            </label>
          )}
          <Field label="Note" hint="Optional, e.g. 'called at 9am'"><Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={300} /></Field>
        </div>
      )}
      <ConfirmButtons onCancel={onClose} onConfirm={submit} loading={busy} confirmLabel="Book" />
    </Modal>
  );
}
