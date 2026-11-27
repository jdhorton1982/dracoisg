import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

if (!url || !key) {
  throw new Error('Missing VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY');
}

export const supabase = createClient(url, key, {
  auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

export type OrgRole = 'owner' | 'admin' | 'manager' | 'inspector' | 'auditor' | 'viewer';
export const ROLES: OrgRole[] = ['owner', 'admin', 'manager', 'inspector', 'auditor', 'viewer'];

export function errorText(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
  return 'Something went wrong';
}

export const SUPABASE_URL = url;
export const functionsUrl = (name: string) => `${url.replace(/\/$/, '')}/functions/v1/${name}`;
