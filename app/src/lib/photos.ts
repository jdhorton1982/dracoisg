// Quality control photos: taken on a phone or added from a computer, resized
// so a day's worth uploads on a field connection, stored with the record they
// prove (QC record or form) and printed on its PDF and in the turnover book.

import { supabase } from './supabase';

export interface Photo { path: string; name: string; caption?: string; taken_at?: string; by?: string; w?: number; h?: number }

const MAX = 2000;       // long edge in pixels: enough to read a weld stencil or a gauge face
const QUALITY = 0.82;

/** Is this value a list of stored photos (as opposed to an old inline data URL)? */
export const asPhotos = (v: unknown): Photo[] => (Array.isArray(v) ? v.filter((x): x is Photo => !!x && typeof x === 'object' && 'path' in x) : []);

/** Resize and re-encode as JPEG. Re-encoding also drops the phone's EXIF block (location and device), which should not leave the company by accident. */
export async function prepPhoto(file: File): Promise<{ blob: Blob; w: number; h: number }> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
  const s = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('Could not read the photo.'))), 'image/jpeg', QUALITY));
  return { blob, w: c.width, h: c.height };
}

/** Upload one photo under <org>/<project>/<record>/ in the QC files bucket. */
export async function uploadPhoto(o: { orgId: string; projectId: string; recordId: string; file: File; by?: string }): Promise<Photo> {
  const { blob, w, h } = await prepPhoto(o.file);
  const base = o.file.name.replace(/\.[^.]+$/, '').normalize('NFKD').replace(/[^\w.-]+/g, '_').slice(-60) || 'photo';
  const path = `${o.orgId}/${o.projectId}/${o.recordId}/photo-${Date.now().toString(36)}-${base}.jpg`;
  const { error } = await supabase.storage.from('qc-files').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
  if (error) throw error;
  return { path, name: `${base}.jpg`, taken_at: new Date(o.file.lastModified || Date.now()).toISOString(), by: o.by, w, h };
}

const urls = new Map<string, { url: string; at: number }>();
/** A short-lived link to show a photo (cached for a few minutes). */
export async function photoUrl(path: string): Promise<string | null> {
  const c = urls.get(path); if (c && Date.now() - c.at < 8 * 60_000) return c.url;
  const { data } = await supabase.storage.from('qc-files').createSignedUrl(path, 600);
  if (!data) return null;
  urls.set(path, { url: data.signedUrl, at: Date.now() }); return data.signedUrl;
}

export async function photoBytes(path: string): Promise<ArrayBuffer | null> {
  const { data } = await supabase.storage.from('qc-files').download(path);
  return data ? data.arrayBuffer() : null;
}
