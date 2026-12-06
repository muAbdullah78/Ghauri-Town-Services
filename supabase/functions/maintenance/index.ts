// maintenance: daily housekeeping, woken by pg_cron (via pg_net) with the shared secret header x-gts-secret.
//
// Deletes payment screenshots the database says have expired (reviewed claims older than 90 days, and
// uploads never attached to a claim). Keeps the free plan's storage from filling up and matches the
// retention promised in the privacy policy.

import { createClient } from '@supabase/supabase-js';
import { json, requireEnv, safeEqual, serviceKey } from '../_shared/http.ts';

const db = createClient(requireEnv('SUPABASE_URL'), serviceKey(), { auth: { persistSession: false, autoRefreshToken: false } });
const secret = requireEnv('PUSH_WEBHOOK_SECRET');
const TIME_BUDGET_MS = 20_000;

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, 405);
  if (!safeEqual(req.headers.get('x-gts-secret') ?? '', secret)) return json({ error: 'FORBIDDEN' }, 403);

  const started = Date.now();
  let removed = 0;
  while (Date.now() - started < TIME_BUDGET_MS) {
    const { data, error } = await db.rpc('service_expired_screenshots', { p_limit: 200 });
    if (error) {
      console.error('listing expired screenshots failed', error.message);
      return json({ error: 'LIST_FAILED', removed }, 500);
    }
    const paths = (data ?? []) as string[];
    if (paths.length === 0) break;

    const { error: removeError } = await db.storage.from('payment-proofs').remove(paths);
    if (removeError) {
      console.error('screenshot removal failed', removeError.message);
      return json({ error: 'REMOVE_FAILED', removed }, 500);
    }
    const { error: markError } = await db.rpc('service_mark_screenshots_deleted', { p_paths: paths });
    if (markError) {
      console.error('marking screenshots deleted failed', markError.message);
      return json({ error: 'MARK_FAILED', removed }, 500);
    }
    removed += paths.length;
    if (paths.length < 200) break;
  }
  return json({ removed });
});
