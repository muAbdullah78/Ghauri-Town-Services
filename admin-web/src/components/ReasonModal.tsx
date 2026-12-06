import { useEffect, useState } from 'react';
import { Modal, ConfirmButtons } from './Modal';
import { Field, Textarea } from './ui';

/** Asks for a mandatory reason (3–300 chars) before a destructive or money-affecting action. */
export function ReasonModal({ open, title, description, confirmLabel, danger, onClose, onConfirm }: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  danger?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setReason(''); }, [open]);
  const valid = reason.trim().length >= 3;

  return (
    <Modal open={open} onClose={onClose} title={title}>
      {description && <p className="mb-3 text-sm text-slate-600">{description}</p>}
      <Field label="Reason" required hint="At least 3 characters. Recorded in the audit log.">
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={300} autoFocus />
      </Field>
      <ConfirmButtons
        onCancel={onClose}
        confirmLabel={confirmLabel}
        danger={danger}
        loading={busy}
        onConfirm={async () => {
          if (!valid) return;
          setBusy(true);
          try { await onConfirm(reason.trim()); } finally { setBusy(false); }
        }}
      />
    </Modal>
  );
}
