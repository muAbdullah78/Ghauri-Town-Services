// push: drains the notifications outbox to phones through Firebase Cloud Messaging.
//
// Woken by the database (trigger on new notifications + a 2-minute sweep) with the shared secret header
// x-gts-secret. Users never call it. Each run leases batches from the database, sends to every device of
// the user, and reports back: sent / retry later / failed, removing tokens FCM says are dead.

import { createClient } from '@supabase/supabase-js';
import { json, requireEnv, safeEqual, serviceKey } from '../_shared/http.ts';
import { accessToken, parseServiceAccount, sendToToken } from './fcm.ts';

const db = createClient(requireEnv('SUPABASE_URL'), serviceKey(), { auth: { persistSession: false, autoRefreshToken: false } });
const secret = requireEnv('PUSH_WEBHOOK_SECRET');

interface Item {
  id: number;
  kind: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  attempt: number;
  tokens: string[];
}

const TIME_BUDGET_MS = 20_000;

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, 405);
  if (!safeEqual(req.headers.get('x-gts-secret') ?? '', secret)) return json({ error: 'FORBIDDEN' }, 403);

  const rawKey = Deno.env.get('FIREBASE_SERVICE_ACCOUNT_KEY');
  if (!rawKey) {
    console.error('FIREBASE_SERVICE_ACCOUNT_KEY is not set; notifications stay pending');
    return json({ error: 'NOT_CONFIGURED' }, 500);
  }
  const sa = parseServiceAccount(rawKey);

  const started = Date.now();
  const totals = { sent: 0, retry: 0, failed: 0 };

  while (Date.now() - started < TIME_BUDGET_MS) {
    const { data, error } = await db.rpc('service_claim_push_batch', { p_limit: 50 });
    if (error) {
      console.error('claim failed', error.message);
      return json({ error: 'CLAIM_FAILED' }, 500);
    }
    const items = (data ?? []) as Item[];
    if (items.length === 0) break;

    let oauth: string;
    try {
      oauth = await accessToken(sa);
    } catch (e) {
      // Credentials problem: give the whole batch back for a later retry.
      console.error((e as Error).message);
      await db.rpc('service_finish_push', { p_results: items.map((i) => ({ id: i.id, status: 'retry', error: 'oauth' })) });
      return json({ error: 'OAUTH_FAILED' }, 500);
    }

    const results = await Promise.all(items.map(async (item) => {
      const outcomes = await Promise.all(item.tokens.map((t) => sendToToken(sa, oauth, t, item).then((r) => ({ t, ...r }))));
      const invalid = outcomes.filter((o) => o.result === 'invalid_token').map((o) => o.t);
      const anySent = outcomes.some((o) => o.result === 'sent');
      const anyRetry = outcomes.some((o) => o.result === 'retry');
      const status = anySent ? 'sent' : anyRetry ? 'retry' : 'failed';
      totals[status === 'sent' ? 'sent' : status === 'retry' ? 'retry' : 'failed'] += 1;
      return {
        id: item.id,
        status,
        error: outcomes.find((o) => o.error)?.error ?? null,
        invalid_tokens: invalid,
      };
    }));

    const { error: finishError } = await db.rpc('service_finish_push', { p_results: results });
    if (finishError) {
      console.error('finish failed', finishError.message);
      return json({ error: 'FINISH_FAILED' }, 500);
    }
    if (items.length < 50) break;
  }

  return json(totals);
});
