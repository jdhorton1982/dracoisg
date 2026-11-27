// Lab uploads: what testing labs send, shared by the public page and the staff screen.
import { functionsUrl } from './supabase';

export const LAB_TESTS = [
  'Soil compaction (nuclear density)', 'Proctor', 'Concrete cylinders', 'Concrete field tests (slump / air / temp)', 'Asphalt density',
  'Asphalt mix', 'Aggregate gradation', 'Radiography (RT)', 'Ultrasonic (UT / PAUT)', 'Magnetic particle (MT)', 'Liquid penetrant (PT)',
  'Hardness', 'PMI', 'Hydrotest chart', 'Holiday / coating', 'Other',
];

export interface LabInfo { company: string; project_label: string; lab_name: string; test_types: string[]; expires_at: string; doc_colors?: Record<string, string> | null }
export interface LabFile { name: string; size: number; type: string; path: string }
export interface LabSubmission {
  id: string; link_id: string; org_id: string; project_id: string | null; project_label: string; lab_name: string; test_type: string; test_date: string;
  reference: string | null; result_summary: string | null; passed: boolean | null; notes: string | null; submitted_by_name: string;
  submitted_by_email: string | null; files: LabFile[]; status: 'uploading' | 'pending' | 'accepted' | 'rejected'; review_note: string | null;
  reviewed_by: string | null; reviewed_at: string | null; created_at: string; completed_at: string | null; document_id: string | null;
}
export interface LabLink {
  id: string; org_id: string; project_id: string | null; lab_name: string; lab_email: string | null; project_label: string; test_types: string[];
  created_at: string; expires_at: string; revoked_at: string | null; last_used_at: string | null; submission_count: number;
}

export const labLinkUrl = (token: string) => `${window.location.origin}/lab/${token}`;

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(functionsUrl('lab-upload') + path, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((b as { error?: string }).error ?? 'Something went wrong. Try again.');
  return b as T;
}
export const labInfo = (t: string) => call<LabInfo>(`/info?t=${encodeURIComponent(t)}`);
export const labSubmit = (body: Record<string, unknown>) =>
  call<{ submission: string; uploads: { path: string; token: string; url: string }[] }>('/submit', { method: 'POST', body: JSON.stringify(body) });
export const labComplete = (t: string, submission: string) => call<{ ok: true }>('/complete', { method: 'POST', body: JSON.stringify({ t, submission }) });
export const fileSize = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
