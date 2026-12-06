// delete-account: permanently deletes the CALLER's own account (Google Play account-deletion requirement).
//
// 1. Verifies the caller's access token (the user id comes only from the verified token, never the body).
// 2. Runs the database deletion (anonymise / keep debt record / remove registration) with the service role.
// 3. Deletes the payment screenshots the database says may go.
// 4. Deletes the Supabase Auth user, so the Google login is no longer linked.
//
// Safe to retry: a second call finds no household and only finishes deleting the auth user.

import { createClient } from '@supabase/supabase-js';
import { corsHeaders, json, requireEnv, serviceKey } from '../_shared/http.ts';

const url = requireEnv('SUPABASE_URL');
const admin = createClient(url, serviceKey(), { auth: { persistSession: false, autoRefreshToken: false } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, 405);

  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (!token) return json({ error: 'NOT_SIGNED_IN' }, 401);

  const { data: userData, error: userError } = await admin.auth.getUser(token);
  if (userError || !userData?.user) return json({ error: 'NOT_SIGNED_IN' }, 401);
  const userId = userData.user.id;

  // 2. Database part (raises ADMIN_ACCOUNT for administrators).
  const { data: result, error: dbError } = await admin.rpc('service_delete_account', { p_user_id: userId });
  if (dbError) {
    const code = dbError.message === 'ADMIN_ACCOUNT' ? 'ADMIN_ACCOUNT' : 'DELETE_FAILED';
    console.error('service_delete_account failed', { userId, message: dbError.message });
    return json({ error: code }, code === 'ADMIN_ACCOUNT' ? 403 : 500);
  }

  // 3. Screenshots (only returned when the household was anonymised).
  const paths: string[] = Array.isArray(result?.screenshot_paths) ? result.screenshot_paths : [];
  if (paths.length > 0) {
    const { error: storageError } = await admin.storage.from('payment-proofs').remove(paths);
    if (storageError) {
      // Not fatal for the user; logged with the paths so the files can be removed manually.
      console.error('screenshot removal failed', { userId, paths, message: storageError.message });
    }
  }

  // 4. Auth user (cascades device tokens and notifications; households.auth_user_id is already null).
  const { error: authError } = await admin.auth.admin.deleteUser(userId);
  if (authError && !/not.?found/i.test(authError.message)) {
    console.error('auth user deletion failed', { userId, message: authError.message });
    return json({ error: 'DELETE_FAILED' }, 500);
  }

  return json({ outcome: result?.outcome ?? 'no_household' });
});
