import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';

type Aal = 'aal1' | 'aal2' | null;

interface AuthState {
  loading: boolean;
  session: Session | null;
  currentLevel: Aal;
  nextLevel: Aal;
  hasVerifiedFactor: boolean;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [currentLevel, setCurrent] = useState<Aal>(null);
  const [nextLevel, setNext] = useState<Aal>(null);
  const [hasVerifiedFactor, setHasFactor] = useState(false);

  const refresh = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    setSession(data.session);
    if (data.session) {
      const aal = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      setCurrent((aal.data?.currentLevel as Aal) ?? null);
      setNext((aal.data?.nextLevel as Aal) ?? null);
      const factors = await supabase.auth.mfa.listFactors();
      setHasFactor((factors.data?.totp ?? []).some((f) => f.status === 'verified'));
    } else {
      setCurrent(null);
      setNext(null);
      setHasFactor(false);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    refresh();
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN') {
        // fire-and-forget audit entry; never blocks sign-in
        setTimeout(() => { supabase.rpc('log_auth_event', { p_action: 'auth.sign_in' }).then(() => {}); }, 0);
      }
      setTimeout(refresh, 0);
    });
    return () => sub.subscription.unsubscribe();
  }, [refresh]);

  const signOut = useCallback(async () => {
    await supabase.rpc('log_auth_event', { p_action: 'auth.sign_out' });
    await supabase.auth.signOut({ scope: 'local' });
  }, []);

  return (
    <AuthContext.Provider value={{ loading, session, currentLevel, nextLevel, hasVerifiedFactor, refresh, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}
