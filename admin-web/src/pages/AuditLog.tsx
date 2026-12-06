import { Fragment, useState } from 'react';
import { supabase } from '../lib/supabase';
import { ApiError } from '../lib/api';
import { toBackendError } from '../lib/errors';
import { useAsync } from '../lib/useAsync';
import { AsyncView } from '../components/Layout';
import { Badge, Button, Empty, Field, Input, Select } from '../components/ui';
import { dateTime } from '../lib/format';

interface AuditRow {
  id: number;
  actor_user_id: string | null;
  actor_role: 'super_admin' | 'resident' | 'system';
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata: Record<string, unknown>;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
}

const PAGE = 50;
const ENTITIES = ['household', 'booking', 'ledger_entry', 'payment_claim', 'day_plan', 'phase', 'plant_config', 'invoice_month'];

/** Append-only record of every change. Readable only by admins (RLS); nobody can edit or delete it. */
export function AuditLog() {
  const [entity, setEntity] = useState('');
  const [action, setAction] = useState('');
  const [entityId, setEntityId] = useState('');
  const [filters, setFilters] = useState({ entity: '', action: '', entityId: '' });
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<number | null>(null);

  const state = useAsync(async () => {
    let q = supabase.from('audit_log').select('*').order('id', { ascending: false }).range(page * PAGE, page * PAGE + PAGE);
    if (filters.entity) q = q.eq('entity_type', filters.entity);
    if (filters.action) q = q.ilike('action', `%${filters.action.replace(/[%_\\]/g, (m) => `\\${m}`)}%`);
    if (filters.entityId) q = q.eq('entity_id', filters.entityId);
    const { data, error } = await q;
    if (error) throw new ApiError(toBackendError(error));
    return data as AuditRow[];
  }, [filters, page]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Audit log</h1>
        <p className="text-sm text-slate-500">Every approval, booking, payment, price change and correction — who did it and when. Entries cannot be edited or deleted.</p>
      </div>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setPage(0); setFilters({ entity, action: action.trim(), entityId: entityId.trim() }); }}>
        <Field label="Type">
          <Select value={entity} onChange={(e) => setEntity(e.target.value)}>
            <option value="">All</option>
            {ENTITIES.map((x) => <option key={x} value={x}>{x.replace('_', ' ')}</option>)}
          </Select>
        </Field>
        <Field label="Action contains"><Input value={action} onChange={(e) => setAction(e.target.value)} placeholder="e.g. cancel" /></Field>
        <Field label="Record ID"><Input value={entityId} onChange={(e) => setEntityId(e.target.value)} placeholder="uuid or date" /></Field>
        <Button type="submit">Filter</Button>
      </form>
      <AsyncView state={state}>
        {(rows) => {
          const shown = rows.slice(0, PAGE);
          return shown.length === 0 ? <Empty title="No entries" /> : (
            <>
              <div className="overflow-x-auto rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                    <tr><th className="px-4 py-2">When</th><th className="px-4 py-2">Who</th><th className="px-4 py-2">Action</th><th className="px-4 py-2">Record</th><th /></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {shown.map((r) => (
                      <Fragment key={r.id}>
                        <tr className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen(open === r.id ? null : r.id)}>
                          <td className="whitespace-nowrap px-4 py-2">{dateTime(r.created_at)}</td>
                          <td className="px-4 py-2"><Badge tone={r.actor_role === 'super_admin' ? 'violet' : r.actor_role === 'system' ? 'slate' : 'blue'}>{r.actor_role.replace('_', ' ')}</Badge></td>
                          <td className="px-4 py-2 font-mono text-xs">{r.action}</td>
                          <td className="px-4 py-2 text-xs text-slate-500">{r.entity_type} {r.entity_id ? <span className="font-mono">{r.entity_id.slice(0, 13)}</span> : ''}</td>
                          <td className="px-4 py-2 text-right text-xs text-slate-400">{open === r.id ? '▲' : '▼'}</td>
                        </tr>
                        {open === r.id && (
                          <tr className="bg-slate-50">
                            <td colSpan={5} className="px-4 py-3">
                              <div className="mb-2 text-xs text-slate-500">
                                Actor: <span className="font-mono">{r.actor_user_id ?? 'system'}</span> · Record: <span className="font-mono">{r.entity_id ?? '—'}</span>
                                {r.ip && <> · IP {r.ip}</>}
                              </div>
                              <pre className="max-h-80 overflow-auto rounded bg-white p-3 text-xs ring-1 ring-slate-200">{JSON.stringify(r.metadata, null, 2)}</pre>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex justify-between">
                <Button variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</Button>
                <Button variant="secondary" disabled={rows.length <= PAGE} onClick={() => setPage(page + 1)}>Older</Button>
              </div>
            </>
          );
        }}
      </AsyncView>
    </div>
  );
}
