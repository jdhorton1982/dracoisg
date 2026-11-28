import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { supabase, type OrgRole } from './supabase';
import { useAuth } from './auth';
import { applyBrand } from './brand';
import type { DocColors } from './docColors';

export interface OrgAccess {
  org_id: string; org_name: string; role: OrgRole; plan_type: string;
  require_mfa: boolean; accessible: boolean;
}
export type PlatformAdminStatus = 'no' | 'mfa' | 'yes';
export interface ActiveModule { module_key: string; name: string; url: string | null; category: string; company_wide: boolean }

interface OrgState {
  loaded: boolean;
  orgs: OrgAccess[];
  current: OrgAccess | null;
  modules: ActiveModule[];
  /** Draco staff: 'yes' may use the platform admin console, 'mfa' must verify MFA first, 'no' is everyone else. */
  platformAdmin: PlatformAdminStatus;
  setCurrent: (orgId: string) => void;
  reload: () => Promise<void>;
  /** Re-read which modules are switched on (after the platform admin changes them). */
  refreshModules: () => void;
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
  const [modulesTick, setModulesTick] = useState(0);
  const [platformAdmin, setPlatformAdmin] = useState<PlatformAdminStatus>('no');

  const reload = useCallback(async () => {
    if (!session) return;
    const { data } = await supabase.rpc('my_org_access');
    setOrgs((data as OrgAccess[]) ?? []);
    setLoaded(true);
    const st = await supabase.rpc('platform_admin_status');
    setPlatformAdmin(st.data === 'yes' || st.data === 'mfa' ? st.data : 'no');
  }, [session]);

  useEffect(() => { reload(); }, [reload, currentLevel]);

  const current = orgs.find((o) => o.org_id === currentId && o.accessible)
    ?? orgs.find((o) => o.accessible) ?? null;

  // The company's colour scheme recolours the whole platform.
  useEffect(() => {
    if (!current) return;
    supabase.from('organizations').select('doc_colors').eq('id', current.org_id).maybeSingle()
      .then(({ data }) => applyBrand((data?.doc_colors as DocColors | null) ?? null));
  }, [current?.org_id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!current) { setModules([]); return; }
    // Only modules in force right now. The server decides that with its own clock: a browser
    // a few seconds behind would otherwise hide a module that was switched on a moment ago.
    supabase.rpc('org_active_modules', { p_org: current.org_id }).then(({ data }) => {
      const rows = (data ?? []) as { module_key: string; name: string; standalone_url: string | null; category: string; company_wide: boolean }[];
      setModules(rows.map((r) => ({ module_key: r.module_key, name: r.name, url: r.standalone_url,
        category: r.category, company_wide: r.company_wide })));
    });
  }, [current?.org_id, modulesTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshModules = useCallback(() => setModulesTick((n) => n + 1), []);

  const setCurrent = useCallback((id: string) => {
    setCurrentId(id);
    try { localStorage.setItem(KEY, id); } catch { /* ignore */ }
  }, []);

  return (
    <OrgContext.Provider value={{ loaded, orgs, current, modules, platformAdmin, setCurrent, reload, refreshModules }}>
      {children}
    </OrgContext.Provider>
  );
}

export function useOrg(): OrgState {
  const ctx = useContext(OrgContext);
  if (!ctx) throw new Error('useOrg outside OrgProvider');
  return ctx;
}
