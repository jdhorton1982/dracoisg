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
    // Only modules the company has signed up for and that are in force today.
    supabase.from('org_modules')
      .select('module_key, active, starts_at, ends_at, modules(name, sort_order, standalone_url, category, company_wide, status)')
      .eq('org_id', current.org_id).eq('active', true)
      .then(({ data }) => {
        const now = Date.now();
        const rows = (data ?? []) as unknown as {
          module_key: string; starts_at: string; ends_at: string | null;
          modules: { name: string; sort_order: number; standalone_url: string | null; category: string; company_wide: boolean; status: string } | null }[];
        setModules(rows
          .filter((r) => r.modules && r.modules.status !== 'retired'
            && Date.parse(r.starts_at) <= now && (!r.ends_at || Date.parse(r.ends_at) > now))
          .sort((a, b) => (a.modules!.sort_order) - (b.modules!.sort_order))
          .map((r) => ({ module_key: r.module_key, name: r.modules!.name, url: r.modules!.standalone_url,
            category: r.modules!.category, company_wide: r.modules!.company_wide })));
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
