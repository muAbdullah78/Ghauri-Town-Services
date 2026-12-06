import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../../lib/supabase';
import { toBackendError } from '../../lib/errors';
import { Button, Field, Input, Spinner } from '../../components/ui';
import { balanceLabel } from '../../lib/format';

interface Profile {
  household: { name: string; phase_name: string; street: string; house_number: string; status: string } | null;
  balance: number | null;
  is_admin: boolean;
  plant: { name: string; phone: string | null };
}

type Outcome = 'anonymised' | 'retained_dues' | 'removed_unapproved' | 'no_household';

/**
 * Public web page for account deletion (Google Play requires one reachable without the app).
 * The resident signs in with the same Google account; deletion runs in the `delete-account` edge function.
 */
export function DeleteAccount() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Outcome | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setReady(true); });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => { window.setTimeout(() => setSession(s), 0); });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    setProfile(null);
    if (!session) return;
    supabase.rpc('get_my_profile').then(({ data, error: e }) => {
      if (e) setError(toBackendError(e).message);
      else setProfile(data as Profile);
    });
  }, [session]);

  async function signIn() {
    setError(null);
    const { error: e } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${window.location.origin}/delete-account` } });
    if (e) setError(e.message);
  }

  async function del() {
    setBusy(true);
    setError(null);
    try {
      const { data, error: e } = await supabase.functions.invoke<{ outcome: Outcome }>('delete-account', { method: 'POST' });
      if (e) {
        // FunctionsHttpError carries the response; our function returns { error: CODE }.
        let code = '';
        try { code = (await (e as { context?: Response }).context?.json())?.error ?? ''; } catch { /* not JSON */ }
        throw new Error(code ? toBackendError({ message: code }).message : 'Deletion failed. Please try again later.');
      }
      setDone(data?.outcome ?? 'anonymised');
      await supabase.auth.signOut({ scope: 'local' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deletion failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-full bg-white">
      <div className="mx-auto max-w-xl px-4 py-10 text-[15px] text-slate-700">
        <h1 className="text-2xl font-bold text-slate-900">Delete your Ghauri Town Services account</h1>
        <p className="mt-3">
          You can also do this inside the app: <b>More → Delete my account</b>. Read what happens in our{' '}
          <Link to="/privacy-policy" className="text-brand-600 underline">privacy policy</Link>.
        </p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">
          <li>Your sign-in is removed and upcoming bookings are cancelled.</li>
          <li>If you owe nothing, your name, phone, address and payment screenshots are erased. Notifications are deleted.</li>
          <li>If money is still owed (or a tanker is on its way), the plant keeps your household record and balance
            until it is settled. 30 days after that, your details are erased automatically.</li>
          <li>This cannot be undone. To use the app again you would register again.</li>
        </ul>

        <div className="mt-8 rounded-xl p-5 ring-1 ring-slate-200">
          {!ready ? <div className="flex justify-center"><Spinner /></div>
          : done ? (
            <div>
              <h2 className="text-lg font-semibold text-emerald-700">Your account has been deleted.</h2>
              <p className="mt-2 text-sm">
                {done === 'retained_dues' && 'Your sign-in was removed. Because money is still owed or a tanker is on its way, the plant keeps your household record until that is settled. It is erased automatically 30 days after.'}
                {done === 'anonymised' && 'Your personal details were erased.'}
                {done === 'removed_unapproved' && 'Your registration was removed completely.'}
                {done === 'no_household' && 'Your sign-in was removed. No household was registered with this account.'}
              </p>
            </div>
          ) : !session ? (
            <div>
              <p className="text-sm">Sign in with the Google account you use in the app.</p>
              <Button className="mt-4" onClick={signIn}>Sign in with Google</Button>
            </div>
          ) : !profile ? (
            error ? <p className="text-sm text-red-600">{error}</p> : <div className="flex justify-center"><Spinner /></div>
          ) : profile.is_admin ? (
            <p className="text-sm">This is an administrator account. Administrator accounts cannot be deleted from this page.</p>
          ) : (
            <div className="space-y-4">
              <p className="text-sm">Signed in as <b>{session.user.email}</b>.</p>
              {profile.household ? (
                <div className="rounded-lg bg-slate-50 p-3 text-sm">
                  <div className="font-medium">{profile.household.name}</div>
                  <div className="text-slate-500">{profile.household.phase_name}, Street {profile.household.street}, House {profile.household.house_number}</div>
                  {profile.balance !== null && <div className="mt-1">Khata: <b>{balanceLabel(profile.balance)}</b></div>}
                </div>
              ) : <p className="text-sm text-slate-500">No household is registered with this account.</p>}
              {profile.balance !== null && profile.balance > 0 && (
                <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                  You still owe {balanceLabel(profile.balance).replace(' due', '')}. Deleting your account does not cancel this amount.
                  {profile.plant.phone && <> Contact the plant at {profile.plant.phone}.</>}
                </p>
              )}
              <Field label='Type DELETE to confirm'>
                <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
              </Field>
              {error && <p className="text-sm text-red-600">{error}</p>}
              <div className="flex gap-2">
                <Button variant="danger" disabled={confirm.trim().toUpperCase() !== 'DELETE'} loading={busy} onClick={del}>Delete my account</Button>
                <Button variant="secondary" onClick={() => supabase.auth.signOut({ scope: 'local' })} disabled={busy}>Sign out</Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
