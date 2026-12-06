import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';

interface AuthState {
  session: Session | null;
  isAdmin: boolean;
  loading: boolean;
  email: string | null;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;

    async function resolve(s: Session | null) {
      if (!active) return;
      setSession(s);
      if (s) {
        const { data } = await supabase.rpc('is_admin');
        if (active) setIsAdmin(data === true);
      } else {
        setIsAdmin(false);
      }
      if (active) setLoading(false);
    }

    supabase.auth.getSession().then(({ data }) => resolve(data.session));
    // Defer: supabase-js must not be called synchronously inside its own auth callback (it can deadlock).
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => { window.setTimeout(() => resolve(s), 0); });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const value: AuthState = {
    session,
    isAdmin,
    loading,
    email: session?.user.email ?? null,
    signInWithGoogle: async () => {
      await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.origin },
      });
    },
    signOut: async () => {
      await supabase.auth.signOut();
    },
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used within AuthProvider');
  return v;
}
