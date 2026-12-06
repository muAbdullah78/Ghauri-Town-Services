import { useEffect, useState } from 'react';
import { api, getConfig, type Phase, type PlantConfig } from '../lib/api';
import { errText, useAsync } from '../lib/useAsync';
import { AsyncView } from '../components/Layout';
import { Badge, Button, Card, Field, Input, Select, Textarea } from '../components/ui';
import { Modal, ConfirmButtons } from '../components/Modal';
import { useToast } from '../components/Toast';
import { money } from '../lib/format';

export function Settings() {
  const config = useAsync(() => getConfig(), []);
  const phases = useAsync(() => api.getPhases(), []);
  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold">Settings</h1>
      <AsyncView state={phases}>{(list) => <PhasesCard phases={list} reload={phases.reload} />}</AsyncView>
      <AsyncView state={config}>{(c) => <ConfigCard config={c} reload={config.reload} />}</AsyncView>
    </div>
  );
}

// ------------------------------------------------------------------ phases & normal prices
function PhasesCard({ phases, reload }: { phases: Phase[]; reload: () => void }) {
  const [edit, setEdit] = useState<Phase | 'new' | null>(null);
  const missing = phases.filter((p) => p.active && (p.full_price === null || p.half_price === null));
  return (
    <Card title="Phases and normal prices" actions={<Button variant="secondary" onClick={() => setEdit('new')}>Add phase</Button>}>
      {missing.length > 0 && (
        <p className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          No price set for: {missing.map((p) => p.name).join(', ')}. Residents in these phases cannot book until you set prices.
        </p>
      )}
      <div className="-mx-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
            <tr><th className="px-4 py-2">Order</th><th className="px-4 py-2">Phase</th><th className="px-4 py-2 text-right">Full</th><th className="px-4 py-2 text-right">Half</th><th className="px-4 py-2 text-right">Households</th><th className="px-4 py-2" /></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {phases.map((p) => (
              <tr key={p.id} className={p.active ? '' : 'text-slate-400'}>
                <td className="px-4 py-2">{p.sort_order}</td>
                <td className="px-4 py-2 font-medium">{p.name} {!p.active && <Badge>hidden</Badge>}</td>
                <td className="px-4 py-2 text-right">{p.full_price !== null ? money(p.full_price) : '—'}</td>
                <td className="px-4 py-2 text-right">{p.half_price !== null ? money(p.half_price) : '—'}</td>
                <td className="px-4 py-2 text-right">{p.households}</td>
                <td className="px-4 py-2 text-right"><button className="text-sm text-brand-600 hover:underline" onClick={() => setEdit(p)}>Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-slate-400">Price changes apply to new bookings only. To charge a different price on one day, use Day planner → Prices.</p>
      <PhaseModal phase={edit} nextOrder={Math.max(0, ...phases.map((p) => p.sort_order)) + 10} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />
    </Card>
  );
}

function PhaseModal({ phase, nextOrder, onClose, onSaved }: { phase: Phase | 'new' | null; nextOrder: number; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: '', order: '', active: true, full: '', half: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (phase === 'new') setF({ name: '', order: String(nextOrder), active: true, full: '', half: '' });
    else if (phase) setF({ name: phase.name, order: String(phase.sort_order), active: phase.active, full: phase.full_price?.toString() ?? '', half: phase.half_price?.toString() ?? '' });
  }, [phase, nextOrder]);
  if (!phase) return null;

  const priceOf = (s: string) => (s.trim() === '' ? null : Math.round(Number(s)));
  const full = priceOf(f.full);
  const half = priceOf(f.half);
  const bothOrNone = (full === null) === (half === null);
  const valid = f.name.trim().length >= 1 && f.name.trim().length <= 40 && bothOrNone
    && (full === null || full >= 1) && (half === null || half >= 1) && Number.isFinite(Number(f.order));

  async function save() {
    if (!valid || !phase) return;
    setBusy(true);
    try {
      await api.upsertPhase({ p_id: phase === 'new' ? null : phase.id, p_name: f.name.trim(), p_sort_order: Math.round(Number(f.order)), p_active: f.active, p_full_price: full, p_half_price: half });
      toast.push('success', 'Phase saved');
      onSaved();
    } catch (e) {
      toast.push('error', errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={phase === 'new' ? 'Add phase' : `Edit ${phase.name}`}>
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2"><Field label="Name" required hint="e.g. Phase 4BC/2"><Input value={f.name} maxLength={40} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field></div>
        <Field label="Full tanker price (Rs)"><Input type="number" min={1} value={f.full} onChange={(e) => setF({ ...f, full: e.target.value })} /></Field>
        <Field label="Half tanker price (Rs)"><Input type="number" min={1} value={f.half} onChange={(e) => setF({ ...f, half: e.target.value })} /></Field>
        <Field label="Display order" hint="Lower shows first"><Input type="number" value={f.order} onChange={(e) => setF({ ...f, order: e.target.value })} /></Field>
        <Field label="Visible to residents">
          <Select value={f.active ? 'yes' : 'no'} onChange={(e) => setF({ ...f, active: e.target.value === 'yes' })}>
            <option value="yes">Yes</option>
            <option value="no">No (hidden from registration)</option>
          </Select>
        </Field>
      </div>
      {!bothOrNone && <p className="mt-2 text-xs text-red-600">Enter both prices, or leave both empty.</p>}
      {phase !== 'new' && !f.active && phase.households > 0 && (
        <p className="mt-2 text-xs text-amber-700">{phase.households} households are in this phase. Hiding it only stops new registrations choosing it; they keep booking normally.</p>
      )}
      <ConfirmButtons onCancel={onClose} onConfirm={save} loading={busy} confirmLabel="Save" />
    </Modal>
  );
}

// ------------------------------------------------------------------ plant config
const PLACEHOLDERS = ['{name}', '{plant}', '{queue}', '{date}', '{tanker}', '{price}', '{balance}', '{window}'];

function ConfigCard({ config, reload }: { config: PlantConfig; reload: () => void }) {
  const toast = useToast();
  const [f, setF] = useState(() => toForm(config));
  const [busy, setBusy] = useState(false);
  useEffect(() => setF(toForm(config)), [config]);

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function save() {
    // Send only what changed, so two admins editing different fields don't overwrite each other.
    const now = toForm(config);
    const changes: Partial<PlantConfig> = {};
    const num = (s: string) => Math.round(Number(s));
    if (f.plant_name !== now.plant_name) changes.plant_name = f.plant_name.trim();
    if (f.plant_phone !== now.plant_phone) changes.plant_phone = f.plant_phone.trim() || null;
    if (f.default_capacity !== now.default_capacity) changes.default_capacity = num(f.default_capacity);
    if (f.default_start_time !== now.default_start_time) changes.default_start_time = f.default_start_time;
    if (f.default_minutes_per_delivery !== now.default_minutes_per_delivery) changes.default_minutes_per_delivery = num(f.default_minutes_per_delivery);
    if (f.default_vehicles !== now.default_vehicles) changes.default_vehicles = num(f.default_vehicles);
    if (f.default_cutoff_time !== now.default_cutoff_time) changes.default_cutoff_time = f.default_cutoff_time;
    if (f.max_bookings_per_household_per_day !== now.max_bookings_per_household_per_day) changes.max_bookings_per_household_per_day = num(f.max_bookings_per_household_per_day);
    if (f.booking_horizon_days !== now.booking_horizon_days) changes.booking_horizon_days = num(f.booking_horizon_days);
    if (f.wa_template_confirm !== now.wa_template_confirm) changes.wa_template_confirm = f.wa_template_confirm;
    if (f.wa_template_dispatched !== now.wa_template_dispatched) changes.wa_template_dispatched = f.wa_template_dispatched;
    if (f.wa_template_delivered !== now.wa_template_delivered) changes.wa_template_delivered = f.wa_template_delivered;
    if (f.invoice_prefix !== now.invoice_prefix) changes.invoice_prefix = f.invoice_prefix.trim().toUpperCase();
    if (Object.keys(changes).length === 0) { toast.push('info', 'Nothing changed'); return; }
    setBusy(true);
    try {
      await api.updateConfig(changes);
      toast.push('success', 'Settings saved');
      reload();
    } catch (e) {
      toast.push('error', errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Plant settings" actions={<Button onClick={save} loading={busy}>Save settings</Button>}>
      <div className="space-y-6">
        <section className="grid gap-3 sm:grid-cols-2">
          <Field label="Plant name" required><Input value={f.plant_name} maxLength={80} onChange={set('plant_name')} /></Field>
          <Field label="Plant phone" hint="Shown to residents and on invoices"><Input value={f.plant_phone} onChange={set('plant_phone')} placeholder="0300 1234567" /></Field>
        </section>

        <section>
          <h3 className="mb-1 text-sm font-semibold text-slate-700">Defaults for new days</h3>
          <p className="mb-3 text-xs text-slate-500">Used when a new day enters the booking window. Days already created keep their own settings — change those in the Day planner.</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Tankers per day (capacity)"><Input type="number" min={0} max={1000} value={f.default_capacity} onChange={set('default_capacity')} /></Field>
            <Field label="Deliveries start"><Input type="time" value={f.default_start_time} onChange={set('default_start_time')} /></Field>
            <Field label="Booking cutoff (same day)" hint="Bookings for a day close at this time on that day. Use the Day planner for a previous-evening cutoff."><Input type="time" value={f.default_cutoff_time} onChange={set('default_cutoff_time')} /></Field>
            <Field label="Minutes per delivery"><Input type="number" min={1} max={240} value={f.default_minutes_per_delivery} onChange={set('default_minutes_per_delivery')} /></Field>
            <Field label="Tankers on the road"><Input type="number" min={1} max={50} value={f.default_vehicles} onChange={set('default_vehicles')} /></Field>
          </div>
        </section>

        <section>
          <h3 className="mb-3 text-sm font-semibold text-slate-700">Booking rules</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Max bookings per household per day"><Input type="number" min={1} max={10} value={f.max_bookings_per_household_per_day} onChange={set('max_bookings_per_household_per_day')} /></Field>
            <Field label="Days ahead residents can book"><Input type="number" min={1} max={30} value={f.booking_horizon_days} onChange={set('booking_horizon_days')} /></Field>
            <Field label="Invoice number prefix" hint="Letters/numbers, up to 8"><Input value={f.invoice_prefix} maxLength={8} onChange={set('invoice_prefix')} /></Field>
          </div>
        </section>

        <section>
          <h3 className="mb-1 text-sm font-semibold text-slate-700">WhatsApp message templates</h3>
          <p className="mb-3 text-xs text-slate-500">Placeholders: {PLACEHOLDERS.map((p) => <code key={p} className="mr-1 rounded bg-slate-100 px-1">{p}</code>)}</p>
          <div className="space-y-3">
            <Field label="Confirmation (before dispatch)"><Textarea rows={3} maxLength={1000} value={f.wa_template_confirm} onChange={set('wa_template_confirm')} /></Field>
            <Field label="On the way"><Textarea rows={3} maxLength={1000} value={f.wa_template_dispatched} onChange={set('wa_template_dispatched')} /></Field>
            <Field label="Delivered"><Textarea rows={3} maxLength={1000} value={f.wa_template_delivered} onChange={set('wa_template_delivered')} /></Field>
          </div>
        </section>
      </div>
    </Card>
  );
}

function toForm(c: PlantConfig) {
  return {
    plant_name: c.plant_name, plant_phone: c.plant_phone ?? '',
    default_capacity: String(c.default_capacity), default_start_time: c.default_start_time.slice(0, 5),
    default_minutes_per_delivery: String(c.default_minutes_per_delivery), default_vehicles: String(c.default_vehicles),
    default_cutoff_time: c.default_cutoff_time.slice(0, 5),
    max_bookings_per_household_per_day: String(c.max_bookings_per_household_per_day),
    booking_horizon_days: String(c.booking_horizon_days),
    wa_template_confirm: c.wa_template_confirm, wa_template_dispatched: c.wa_template_dispatched,
    wa_template_delivered: c.wa_template_delivered, invoice_prefix: c.invoice_prefix,
  };
}
