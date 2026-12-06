import { useEffect, useState } from 'react';
import { api, type DayPlan, type DayStatus, type Phase } from '../lib/api';
import { errText, useAsync } from '../lib/useAsync';
import { AsyncView } from '../components/Layout';
import { AvailabilityPill, Button, Card, Field, Input, Select, Textarea } from '../components/ui';
import { Modal, ConfirmButtons } from '../components/Modal';
import { useToast } from '../components/Toast';
import { clockFromTime, dateInputValue, dateLong, karachiTs, money, time, timeInputValue } from '../lib/format';

/**
 * Upcoming days (today .. booking horizon). Each day can be paused, resized, re-timed and given
 * per-phase prices that override the phase's normal price for that day only.
 */
export function DayPlanner() {
  const plans = useAsync(() => api.getDayPlans(), []);
  const phases = useAsync(() => api.getPhases(), []);
  const [edit, setEdit] = useState<DayPlan | null>(null);
  const [prices, setPrices] = useState<DayPlan | null>(null);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Day planner</h1>
        <p className="text-sm text-slate-500">
          Set each day's capacity, timing and cutoff. Pause a day to stop new bookings (existing bookings stay).
          New days are created automatically from the defaults in Settings.
        </p>
      </div>
      <AsyncView state={plans}>
        {(list) => (
          <div className="grid gap-4 md:grid-cols-2">
            {list.map((p) => {
              const overrun = new Date(p.estimated_end_if_full) > new Date(karachiTs(nextDay(p.date), '00:00'));
              return (
                <Card
                  key={p.date}
                  title={<span className="flex items-center gap-2">{dateLong(p.date)} <AvailabilityPill a={p.availability} /></span>}
                  actions={
                    <>
                      <Button variant="ghost" onClick={() => setPrices(p)} disabled={!phases.data}>Prices</Button>
                      <Button variant="secondary" onClick={() => setEdit(p)}>Edit</Button>
                    </>
                  }
                >
                  <div className="mb-3">
                    <div className="mb-1 flex justify-between text-sm">
                      <span className="font-medium">{p.booked_count} / {p.capacity} booked</span>
                      <span className="text-slate-500">{p.remaining} left</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full bg-brand-500" style={{ width: `${p.capacity ? Math.min(100, (p.booked_count / p.capacity) * 100) : 0}%` }} />
                    </div>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                    <dt className="text-slate-500">Start</dt><dd>{clockFromTime(p.start_time)}</dd>
                    <dt className="text-slate-500">Per delivery</dt><dd>{p.minutes_per_delivery} min × {p.vehicles} tanker{p.vehicles > 1 ? 's' : ''}</dd>
                    <dt className="text-slate-500">Booking cutoff</dt><dd>{dateInputValue(p.cutoff_at) === p.date ? time(p.cutoff_at) : `${dateLong(dateInputValue(p.cutoff_at))}, ${time(p.cutoff_at)}`}</dd>
                    <dt className="text-slate-500">Last slot ends (if full)</dt><dd className={overrun ? 'font-medium text-red-600' : ''}>{time(p.estimated_end_if_full)}{overrun ? ' (after midnight!)' : ''}</dd>
                  </dl>
                  {p.price_overrides.length > 0 && <p className="mt-2 text-xs text-violet-700">{p.price_overrides.length} phase price override{p.price_overrides.length > 1 ? 's' : ''} for this day</p>}
                  {p.note && <p className="mt-2 text-xs text-slate-500">Note: {p.note}</p>}
                </Card>
              );
            })}
          </div>
        )}
      </AsyncView>

      <EditDayModal plan={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); plans.reload(); }} />
      {phases.data && <DayPricesModal plan={prices} phases={phases.data} onClose={() => setPrices(null)} onSaved={(p) => { setPrices(p); plans.reload(); }} />}
    </div>
  );
}

function nextDay(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
function prevDay(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function EditDayModal({ plan, onClose, onSaved }: { plan: DayPlan | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ capacity: '', start: '', minutes: '', vehicles: '', cutoffDay: 'same' as 'same' | 'prev', cutoff: '', status: 'open' as DayStatus, note: '' });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!plan) return;
    setF({
      capacity: String(plan.capacity), start: plan.start_time.slice(0, 5), minutes: String(plan.minutes_per_delivery),
      vehicles: String(plan.vehicles), cutoffDay: dateInputValue(plan.cutoff_at) === plan.date ? 'same' : 'prev',
      cutoff: timeInputValue(plan.cutoff_at), status: plan.status, note: plan.note ?? '',
    });
  }, [plan]);

  if (!plan) return null;
  const capacity = Number(f.capacity);
  const shrinking = Number.isFinite(capacity) && capacity < plan.booked_count;

  async function save() {
    if (!plan) return;
    setBusy(true);
    try {
      await api.updateDayPlan({
        p_date: plan.date, p_capacity: Math.round(capacity), p_start_time: f.start,
        p_minutes_per_delivery: Math.round(Number(f.minutes)), p_vehicles: Math.round(Number(f.vehicles)),
        p_cutoff_at: karachiTs(f.cutoffDay === 'same' ? plan.date : prevDay(plan.date), f.cutoff),
        p_status: f.status, p_note: f.note.trim() || null, p_expected_updated_at: plan.updated_at,
      });
      toast.push('success', 'Day updated');
      onSaved();
    } catch (e) {
      toast.push('error', errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={`Edit ${dateLong(plan.date)}`}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Status" required>
          <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as DayStatus })}>
            <option value="open">Open for booking</option>
            <option value="paused">Paused (no new bookings)</option>
          </Select>
        </Field>
        <Field label="Capacity (tankers)" required hint={`${plan.booked_count} already booked`}>
          <Input type="number" min={0} max={1000} value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} />
        </Field>
        <Field label="Deliveries start" required><Input type="time" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field>
        <Field label="Minutes per delivery" required><Input type="number" min={1} max={240} value={f.minutes} onChange={(e) => setF({ ...f, minutes: e.target.value })} /></Field>
        <Field label="Tankers on the road" required hint="Vehicles delivering at the same time"><Input type="number" min={1} max={50} value={f.vehicles} onChange={(e) => setF({ ...f, vehicles: e.target.value })} /></Field>
        <div />
        <Field label="Booking cutoff day" required>
          <Select value={f.cutoffDay} onChange={(e) => setF({ ...f, cutoffDay: e.target.value as 'same' | 'prev' })}>
            <option value="same">Same day</option>
            <option value="prev">Previous day</option>
          </Select>
        </Field>
        <Field label="Cutoff time" required><Input type="time" value={f.cutoff} onChange={(e) => setF({ ...f, cutoff: e.target.value })} /></Field>
      </div>
      <div className="mt-3">
        <Field label="Note" hint="Optional, shown to residents on the calendar (e.g. 'Half day — Eid')"><Textarea rows={2} maxLength={200} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </div>
      {shrinking && (
        <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          Capacity is below the {plan.booked_count} bookings already made. Nobody is removed; the day simply shows as full. Cancel bookings from Dispatch if needed.
        </p>
      )}
      <ConfirmButtons onCancel={onClose} onConfirm={save} loading={busy} confirmLabel="Save" />
    </Modal>
  );
}

function DayPricesModal({ plan, phases, onClose, onSaved }: { plan: DayPlan | null; phases: Phase[]; onClose: () => void; onSaved: (p: DayPlan) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, { full: string; half: string }>>({});

  useEffect(() => {
    if (!plan) return;
    const d: Record<string, { full: string; half: string }> = {};
    for (const ph of phases) {
      const o = plan.price_overrides.find((x) => x.phase_id === ph.id);
      d[ph.id] = { full: o ? String(o.full_price) : '', half: o ? String(o.half_price) : '' };
    }
    setDraft(d);
  }, [plan, phases]);

  if (!plan) return null;

  async function save(phaseId: string, clear: boolean) {
    if (!plan) return;
    const v = draft[phaseId];
    const full = clear ? null : Math.round(Number(v.full));
    const half = clear ? null : Math.round(Number(v.half));
    if (!clear && (!(full! >= 1) || !(half! >= 1))) { toast.push('error', 'Enter both full and half prices.'); return; }
    setBusy(phaseId);
    try {
      const p = await api.setDayPhasePrice({ p_date: plan.date, p_phase_id: phaseId, p_full_price: full, p_half_price: half });
      toast.push('success', clear ? 'Override removed' : 'Price saved for this day');
      onSaved(p);
    } catch (e) {
      toast.push('error', errText(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal open onClose={onClose} title={`Prices for ${dateLong(plan.date)}`} wide>
      <p className="mb-3 text-sm text-slate-500">
        Leave a phase empty to use its normal price (Settings). An override applies to bookings made <b>after</b> you save it;
        existing bookings keep the price they were booked at.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-slate-500">
            <tr><th className="py-2">Phase</th><th className="py-2">Normal</th><th className="py-2">Full (Rs)</th><th className="py-2">Half (Rs)</th><th /></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {phases.filter((p) => p.active).map((ph) => {
              const has = plan.price_overrides.some((x) => x.phase_id === ph.id);
              const v = draft[ph.id] ?? { full: '', half: '' };
              return (
                <tr key={ph.id}>
                  <td className="py-2 font-medium">{ph.name}</td>
                  <td className="py-2 text-slate-500">{ph.full_price !== null ? `${money(ph.full_price)} / ${money(ph.half_price)}` : <span className="text-red-600">not set</span>}</td>
                  <td className="py-2 pr-2"><Input type="number" min={1} value={v.full} onChange={(e) => setDraft({ ...draft, [ph.id]: { ...v, full: e.target.value } })} /></td>
                  <td className="py-2 pr-2"><Input type="number" min={1} value={v.half} onChange={(e) => setDraft({ ...draft, [ph.id]: { ...v, half: e.target.value } })} /></td>
                  <td className="whitespace-nowrap py-2 text-right">
                    <Button variant="secondary" loading={busy === ph.id} onClick={() => save(ph.id, false)}>Save</Button>
                    {has && <Button variant="ghost" disabled={busy !== null} onClick={() => save(ph.id, true)}>Clear</Button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
