import { useState } from 'react';
import type { Phase } from '../lib/api';
import { Button, Field, Input, Select, Textarea } from './ui';
import { ModalFooter } from './Modal';

export interface HouseholdFormValues {
  name: string;
  phone: string;
  phase_id: string;
  street: string;
  house_number: string;
  portion: string;
  admin_notes: string;
}

export function HouseholdForm({ phases, initial, onSubmit, onCancel, submitLabel }: {
  phases: Phase[];
  initial?: Partial<HouseholdFormValues>;
  onSubmit: (v: HouseholdFormValues) => Promise<void>;
  onCancel: () => void;
  submitLabel: string;
}) {
  const [v, setV] = useState<HouseholdFormValues>({
    name: '', phone: '', phase_id: phases.find((p) => p.active)?.id ?? '', street: '', house_number: '', portion: '', admin_notes: '',
    ...initial,
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof HouseholdFormValues) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try { await onSubmit(v); } finally { setBusy(false); }
      }}
      className="space-y-3"
    >
      <Field label="Name" required><Input value={v.name} onChange={set('name')} maxLength={80} required /></Field>
      <Field label="Mobile number" required hint="e.g. 0300 1234567"><Input value={v.phone} onChange={set('phone')} inputMode="tel" required /></Field>
      <Field label="Phase" required>
        <Select value={v.phase_id} onChange={set('phase_id')} required>
          {phases.map((p) => <option key={p.id} value={p.id}>{p.name}{p.active ? '' : ' (inactive)'}</option>)}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Street" required><Input value={v.street} onChange={set('street')} maxLength={40} required /></Field>
        <Field label="House number" required><Input value={v.house_number} onChange={set('house_number')} maxLength={20} required /></Field>
      </div>
      <Field label="Portion" hint="Optional — e.g. Ground, Upper, Basement"><Input value={v.portion} onChange={set('portion')} maxLength={30} /></Field>
      <Field label="Admin notes" hint="Only visible to admins"><Textarea value={v.admin_notes} onChange={set('admin_notes')} maxLength={500} rows={2} /></Field>
      <ModalFooter>
        <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button type="submit" loading={busy}>{submitLabel}</Button>
      </ModalFooter>
    </form>
  );
}
