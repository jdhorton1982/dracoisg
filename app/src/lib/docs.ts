// Project document register and Draco Viewer data: documents, revisions,
// markups and replies. Files live in the private "documents" bucket at
// <org>/<document>/<revision>/<file>; upload = begin_document_revision →
// storage upload → finish_document_revision.
import { supabase } from './supabase';

export interface Doc {
  id: string; org_id: string; project_id: string | null; discipline: string | null; module_key: string | null;
  doc_number: string | null; title: string; doc_type: string; status: string; current_revision_id: string | null;
  created_at: string; updated_at: string;
}
export interface Revision {
  id: string; document_id: string; org_id: string; revision: string; storage_path: string; file_name: string;
  mime_type: string; size_bytes: number; change_note: string | null; uploaded_by: string | null; uploaded_at: string;
  approved_by: string | null; approved_at: string | null; superseded_at: string | null;
}
export type MarkupKind = 'pen' | 'highlight' | 'text' | 'callout' | 'cloud' | 'arrow' | 'line' | 'rect' | 'ellipse'
  | 'polygon' | 'measure_length' | 'measure_area' | 'stamp' | 'signature' | 'note'
  | 'shape' | 'textbox' | 'dimension';
export type Pt = [number, number];
export interface MarkupData {
  points?: Pt[]; a?: Pt; b?: Pt; x?: number; y?: number; w?: number; h?: number; text?: string; size?: number;
  width?: number; label?: string; by?: string; date?: string; scale?: number; unit?: string;
  /** Style: dash pattern, fill colour / opacity, font, stacking order. */
  dash?: 'solid' | 'dashed' | 'dotted'; fill?: string | null; fillOpacity?: number;
  font?: 'Helvetica' | 'Times' | 'Courier'; bold?: boolean; italic?: boolean; z?: number;
  /** Visio / Bluebeam shape name. */
  shape?: string;
}
export interface Markup {
  id: string; revision_id: string; org_id: string; page: number; kind: MarkupKind; data: MarkupData;
  color: string | null; comment: string | null; status: 'open' | 'resolved' | 'rejected'; author_id: string | null;
  created_at: string; updated_at: string;
}
export interface Reply { id: string; markup_id: string; body: string; author_id: string | null; created_at: string }

export const DOC_TYPES = ['drawing', 'specification', 'procedure', 'form', 'report', 'submittal', 'certificate', 'correspondence', 'photo', 'template', 'other'];
export const DOC_STATUS = ['draft', 'in_review', 'approved', 'issued', 'as_built', 'superseded', 'void'];
export const STATUS_LABEL: Record<string, string> = { draft: 'Draft', in_review: 'In review', approved: 'Approved', issued: 'Issued for construction',
  as_built: 'As-built', superseded: 'Superseded', void: 'Void' };
export const isPdf = (r: Pick<Revision, 'mime_type' | 'file_name'>) => r.mime_type === 'application/pdf' || /\.pdf$/i.test(r.file_name);
export const isImage = (r: Pick<Revision, 'mime_type' | 'file_name'>) => /^image\/(png|jpe?g|gif|webp)$/.test(r.mime_type) || /\.(png|jpe?g|gif|webp)$/i.test(r.file_name);

async function saveRevisionText(revisionId: string, file: File | Blob, name: string, mime: string) {
  try {
    if (file.size > 40 * 1024 * 1024) return;
    const m = await import('./estimateImport');
    const text = mime === 'application/pdf' ? await m.pdfToText(await file.arrayBuffer()) : await m.fileText(new File([file], name, { type: mime }));
    if (text && text.trim().length > 20) await supabase.rpc('set_revision_text', { p_revision: revisionId, p_text: text.slice(0, 400000) });
  } catch { /* scanned or unreadable: the assistant falls back to the file itself */ }
}

export async function uploadRevision(o: {
  orgId: string; documentId?: string | null; projectId?: string | null; file: File | Blob; fileName: string; title?: string;
  revision?: string; note?: string; docNumber?: string; docType?: string; discipline?: string; moduleKey?: string;
}) {
  const mime = (o.file as File).type || (o.fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');
  const { data, error } = await supabase.rpc('begin_document_revision', {
    p_org: o.orgId, p_document: o.documentId ?? null, p_title: o.title ?? o.fileName, p_file_name: o.fileName, p_mime: mime,
    p_size: o.file.size, p_revision: o.revision ?? null, p_change_note: o.note ?? null, p_project: o.projectId ?? null,
    p_area: null, p_system: null, p_discipline: o.discipline ?? null, p_module: o.moduleKey ?? null,
    p_doc_number: o.docNumber ?? null, p_doc_type: o.docType ?? 'other' });
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as { document_id: string; revision_id: string; storage_path: string };
  const up = await supabase.storage.from('documents').upload(row.storage_path, o.file, { contentType: mime, upsert: false });
  if (up.error) throw up.error;
  const fin = await supabase.rpc('finish_document_revision', { p_revision: row.revision_id });
  if (fin.error) throw fin.error;
  // Text for an assistant to read through the connector. Best effort: the upload stands without it.
  void saveRevisionText(row.revision_id, o.file, o.fileName, mime);
  return row;
}

export async function downloadRevision(r: Revision): Promise<ArrayBuffer> {
  const { data, error } = await supabase.storage.from('documents').download(r.storage_path);
  if (error || !data) throw error ?? new Error('Could not open the file.');
  return data.arrayBuffer();
}

export function nextRevisionLabel(current: string | undefined) {
  if (!current) return '0';
  if (/^\d+$/.test(current)) return String(parseInt(current, 10) + 1);
  if (/^[A-Y]$/i.test(current)) return String.fromCharCode(current.toUpperCase().charCodeAt(0) + 1);
  return `${current}-1`;
}
