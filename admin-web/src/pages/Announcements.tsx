import { useState } from 'react';
import { api, type Announcement } from '../lib/api';
import { errText, useAsync } from '../lib/useAsync';
import { AsyncView } from '../components/Layout';
import { Badge, Button, Card, Empty, Field, Input, Select, Textarea } from '../components/ui';
import { ConfirmButtons, Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { dateLong, dateTime, todayKarachi } from '../lib/format';

function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Plant-wide notices: shown at the top of the resident app's Book tab until their last day, optionally pushed. */
export function Announcements() {
  const state = useAsync(() => api.listAnnouncements(), []);
  const [ending, setEnding] = useState<Announcement | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function end() {
    if (!ending) return;
    setBusy(true);
    try {
      await api.endAnnouncement(ending.id);
      toast.push('success', 'Announcement taken down');
      setEnding(null);
      state.reload();
    } catch (e) {
      toast.push('error', errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold">Announcements</h1>
        <p className="text-sm text-slate-500">Tell every resident about closures, delays or price news. It shows at the top of the app until the last day you choose.</p>
      </div>

      <NewAnnouncement onPosted={state.reload} />

      <Card title="Recent announcements">
        <AsyncView state={state}>
          {(rows) => rows.length === 0 ? <Empty title="No announcements yet" /> : (
            <ul className="-my-2 divide-y divide-slate-100">
              {rows.map((a) => (
                <li key={a.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-800">{a.title}</span>
                      {a.tone === 'warning' && <Badge tone="amber">Important</Badge>}
                      {a.live ? <Badge tone="green">Showing</Badge> : <Badge>{a.ended_at ? 'Taken down' : 'Finished'}</Badge>}
                    </div>
                    <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{a.body}</p>
                    <p className="mt-1 text-xs text-slate-400">
                      Posted {dateTime(a.created_at)} · shown until {dateLong(a.show_until)}
                      {a.notified > 0 ? ` · sent to ${a.notified} resident${a.notified === 1 ? '' : 's'}` : ' · no notification sent'}
                      {a.ended_at ? ` · taken down ${dateTime(a.ended_at)}` : ''}
                    </p>
                  </div>
                  {a.live && <Button variant="secondary" onClick={() => setEnding(a)}>Take down</Button>}
                </li>
              ))}
            </ul>
          )}
        </AsyncView>
      </Card>

      <Modal open={ending !== null} onClose={() => setEnding(null)} title="Take down this announcement?">
        <p className="text-sm text-slate-600">“{ending?.title}” stops showing in the app straight away. Notifications already sent stay on residents' phones.</p>
        <ConfirmButtons onCancel={() => setEnding(null)} onConfirm={end} loading={busy} confirmLabel="Take down" danger />
      </Modal>
    </div>
  );
}

function NewAnnouncement({ onPosted }: { onPosted: () => void }) {
  const today = todayKarachi();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tone, setTone] = useState<'info' | 'warning'>('info');
  const [until, setUntil] = useState(addDays(today, 1));
  const [notify, setNotify] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const t = title.trim();
  const b = body.trim();
  const valid = t.length >= 2 && t.length <= 80 && b.length >= 2 && b.length <= 500 && until >= today && until <= addDays(today, 60);

  async function post() {
    setBusy(true);
    try {
      const a = await api.createAnnouncement({ p_title: t, p_body: b, p_tone: tone, p_show_until: until, p_notify: notify });
      toast.push('success', a.notified > 0 ? `Posted and sent to ${a.notified} resident${a.notified === 1 ? '' : 's'}` : 'Posted');
      setTitle(''); setBody(''); setTone('info'); setUntil(addDays(todayKarachi(), 1)); setNotify(true);
      setConfirming(false);
      onPosted();
    } catch (e) {
      toast.push('error', errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="New announcement">
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (valid) setConfirming(true); }}>
        <div className="sm:col-span-2">
          <Field label="Title" required hint={`${t.length}/80`}>
            <Input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="No deliveries on Friday" />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Message" required hint={`${b.length}/500`}>
            <Textarea rows={3} value={body} maxLength={500} onChange={(e) => setBody(e.target.value)} placeholder="Motor repair at the plant. Deliveries resume on Saturday from 7 AM." />
          </Field>
        </div>
        <Field label="Type">
          <Select value={tone} onChange={(e) => setTone(e.target.value as 'info' | 'warning')}>
            <option value="info">Information</option>
            <option value="warning">Important (shown in orange)</option>
          </Select>
        </Field>
        <Field label="Show until (last day)" hint="Up to 60 days ahead.">
          <Input type="date" value={until} min={today} max={addDays(today, 60)} onChange={(e) => setUntil(e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2">
          <input type="checkbox" className="h-4 w-4 rounded border-slate-300" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
          Also send a notification to every resident's phone
        </label>
        <div className="sm:col-span-2">
          <Button type="submit" disabled={!valid}>Post announcement</Button>
        </div>
      </form>

      <Modal open={confirming} onClose={() => setConfirming(false)} title="Post this announcement?">
        <div className="rounded-lg bg-slate-50 p-3 text-sm">
          <div className="font-medium">{t}</div>
          <p className="mt-1 whitespace-pre-line text-slate-600">{b}</p>
        </div>
        <p className="mt-3 text-sm text-slate-600">
          Shown in the app until {dateLong(until)}.{' '}
          {notify ? 'Every resident with the app also gets a notification. This cannot be unsent.' : 'No notification is sent.'}
        </p>
        <ConfirmButtons onCancel={() => setConfirming(false)} onConfirm={post} loading={busy} confirmLabel={notify ? 'Post and notify' : 'Post'} />
      </Modal>
    </Card>
  );
}
