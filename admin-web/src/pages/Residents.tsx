import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, type HouseholdStatus } from '../lib/api';
import { errText, useAsync } from '../lib/useAsync';
import { AsyncView } from '../components/Layout';
import { Badge, Button, Card, Empty, HouseholdStatusPill, Input } from '../components/ui';
import { Modal } from '../components/Modal';
import { HouseholdForm } from '../components/HouseholdForm';
import { useToast } from '../components/Toast';
import { balanceLabel, dateShort } from '../lib/format';

const TABS: { key: HouseholdStatus | 'all'; label: string }[] = [
  { key: 'pending', label: 'Pending' },
  { key: 'approved', label: 'Active' },
  { key: 'suspended', label: 'Suspended' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'all', label: 'All' },
];

export function Residents() {
  const [params, setParams] = useSearchParams();
  const status = (params.get('status') as HouseholdStatus | 'all' | null) ?? 'pending';
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [query, setQuery] = useState(search);
  const [adding, setAdding] = useState(false);
  const toast = useToast();
  const nav = useNavigate();

  // Debounce typing.
  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const list = useAsync(() => api.listHouseholds(status === 'all' ? null : status, query || null, 200, 0), [status, query]);
  const phases = useAsync(() => api.getPhases(), []);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">Residents</h1>
        <Button onClick={() => setAdding(true)} disabled={!phases.data}>+ Add household (no app)</Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setParams({ status: t.key })}
            className={`rounded-full px-3 py-1.5 text-sm ${status === t.key ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'}`}
          >
            {t.label}
          </button>
        ))}
        <Input className="ml-auto max-w-xs" placeholder="Search name, street, house, phone…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      <Card>
        <AsyncView state={list}>
          {(d) =>
            d.items.length === 0 ? (
              <Empty
                title={status === 'pending' ? 'No registrations waiting for approval' : 'No households found'}
                hint={status === 'pending' ? 'New app registrations will appear here.' : 'Try another tab or search.'}
              />
            ) : (
              <div className="-m-4 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2">Name</th>
                      <th className="px-4 py-2">Address</th>
                      <th className="px-4 py-2">Phone</th>
                      <th className="px-4 py-2">Status</th>
                      <th className="px-4 py-2 text-right">Khata</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {d.items.map((h) => (
                      <tr key={h.id} className="cursor-pointer hover:bg-slate-50" onClick={() => nav(`/residents/${h.id}`)}>
                        <td className="px-4 py-3">
                          <Link to={`/residents/${h.id}`} className="font-medium text-slate-800 hover:underline" onClick={(e) => e.stopPropagation()}>{h.name}</Link>
                          <div className="mt-0.5 flex flex-wrap gap-1">
                            {!h.has_app && <Badge>No app</Badge>}
                            {h.possible_duplicates > 0 && <Badge tone="amber">Same address ×{h.possible_duplicates}</Badge>}
                            {h.link_candidate_id && <Badge tone="violet">Matches existing</Badge>}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {h.phase_name}, St {h.street}, H {h.house_number}{h.portion ? ` (${h.portion})` : ''}
                        </td>
                        <td className="px-4 py-3 text-slate-600">{h.phone}</td>
                        <td className="px-4 py-3">
                          <HouseholdStatusPill status={h.status} />
                          <div className="mt-0.5 text-xs text-slate-400">{dateShort(h.submitted_at)}</div>
                        </td>
                        <td className={`px-4 py-3 text-right font-medium ${h.balance > 0 ? 'text-red-600' : h.balance < 0 ? 'text-emerald-600' : 'text-slate-500'}`}>
                          {balanceLabel(h.balance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {d.total > d.items.length && <p className="px-4 py-3 text-xs text-slate-400">Showing {d.items.length} of {d.total}. Use search to narrow down.</p>}
              </div>
            )
          }
        </AsyncView>
      </Card>

      <Modal open={adding} onClose={() => setAdding(false)} title="Add household (phone orders / no app)">
        {phases.data && (
          <HouseholdForm
            phases={phases.data}
            submitLabel="Add household"
            onCancel={() => setAdding(false)}
            onSubmit={async (v) => {
              try {
                const h = await api.createHousehold({
                  p_name: v.name, p_phone: v.phone, p_phase_id: v.phase_id, p_street: v.street,
                  p_house_number: v.house_number, p_portion: v.portion || null, p_admin_notes: v.admin_notes || null,
                });
                toast.push('success', `${h.name} added`);
                setAdding(false);
                nav(`/residents/${h.id}`);
              } catch (e) {
                toast.push('error', errText(e));
              }
            }}
          />
        )}
      </Modal>
    </div>
  );
}
