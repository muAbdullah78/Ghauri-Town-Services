import { useState } from 'react';
import { useAuth } from '../lib/auth';
import { Button } from '../components/ui';

export function Login() {
  const { signInWithGoogle } = useAuth();
  const [busy, setBusy] = useState(false);

  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 text-center shadow-lg ring-1 ring-slate-200">
        <div className="text-4xl">💧</div>
        <h1 className="mt-3 text-xl font-bold">Ghauri Town Services</h1>
        <p className="mt-1 text-sm text-slate-500">Super admin console</p>
        <Button
          className="mt-6 w-full"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            await signInWithGoogle();
          }}
        >
          Sign in with Google
        </Button>
        <p className="mt-4 text-xs text-slate-400">Only authorised administrators can open the console.</p>
      </div>
    </div>
  );
}
