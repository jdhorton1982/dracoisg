import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { supabase, type OrgRole } from './supabase';
import { useAuth } from './auth';

export interface OrgAccess {
  org_id: string; org_name: string; role: OrgRole; plan_type: string;
  require_mfa: boolean; accessible: boolean;
}
export interface ActiveModule { module_key: string; name: string; url: string | null }

interface OrgState {
  loaded: boolean;
  orgs: OrgAccess[];
  current: OrgAccess | null;
  modules: ActiveModule[];
  setCurrent: (orgId: string) => void;
  reload: () => Promise<void>;
}

const OrgContext = createContext<OrgState | null>(null);
const KEY = 'draco-current-org';

export function OrgProvider({ children }: { children: ReactNode }) {
  const { session, currentLevel } = useAuth();
  const [loaded, setLoaded] = useState(false);
  const [orgs, setOrgs] = useState<OrgAccess[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(() => {
    try { return localStorage.getItem(KEY); } catch { return null; }
  });
  const [modules, setModules] = useState<ActiveModule[]>([]);

  const reload = useCallback(async () => {
    if (!session) return;
    const { data } = await supabase.rpc('my_org_access');
    setOrgs((data as OrgAccess[]) ?? []);
    setLoaded(true);
  }, [session]);

  useEffect(() => { reload(); }, [reload, currentLevel]);

  const current = orgs.find((o) => o.org_id === currentId && o.accessible)
    ?? orgs.find((o) => o.accessible) ?? null;

  useEffect(() => {
    if (!current) { setModules([]); return; }
    supabase.from('org_modules').select('module_key, active, modules(name, sort_order, standalone_url)')
      .eq('org_id', current.org_id).eq('active', true)
      .then(({ data }) => {
        const rows = (data ?? []) as unknown as { module_key: string; modules: { name: string; sort_order: number; standalone_url: string | null } | null }[];
        setModules(rows.sort((a, b) => (a.modules?.sort_order ?? 0) - (b.modules?.sort_order ?? 0))
          .map((r) => ({ module_key: r.module_key, name: r.modules?.name ?? r.module_key, url: r.modules?.standalone_url ?? null })));
      });
  }, [current?.org_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const setCurrent = useCallback((id: string) => {
    setCurrentId(id);
    try { localStorage.setItem(KEY, id); } catch { /* ignore */ }
  }, []);

  return (
    <OrgContext.Provider value={{ loaded, orgs, current, modules, setCurrent, reload }}>
      {children}
    </OrgContext.Provider>
  );
}

export function useOrg(): OrgState {
  const ctx = useContext(OrgContext);
  if (!ctx) throw new Error('useOrg outside OrgProvider');
  return ctx;
}
