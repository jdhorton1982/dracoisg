/** Module icon monograms and accents (Draco Industrial design system, AppTile).
 *  Draco names modules by what they do; keys match public.modules.key. */
export const APP_ICON: Record<string, { initials: string; color: string }> = {
  project_management: { initials: 'PM', color: 'var(--mod-project)' },
  submittals: { initials: 'SB', color: 'var(--mod-project)' },
  welding_qc: { initials: 'WQ', color: 'var(--mod-welding)' },
  electrical_qc: { initials: 'EQ', color: 'var(--mod-electrical)' },
  mechanical_qc: { initials: 'MQ', color: 'var(--mod-mechanical)' },
  turnaround_qc: { initials: 'TQ', color: 'var(--mod-turnaround)' },
  civil_qc: { initials: 'CQ', color: 'var(--mod-civil)' },
  shop_qc: { initials: 'FS', color: 'var(--mod-shop)' },
  quality_program: { initials: 'QP', color: 'var(--mod-quality)' },
  row_progress: { initials: 'RW', color: 'var(--mod-row)' },
  piping_drawings: { initials: 'PD', color: 'var(--mod-piping-dwg)' },
  electrical_drawings: { initials: 'ED', color: 'var(--mod-electrical-dwg)' },
  materials: { initials: 'MM', color: 'var(--mod-materials)' },
  field_ops: { initials: 'FO', color: 'var(--mod-field)' },
  weld_audit: { initials: 'WA', color: 'var(--mod-welding)' },
};

export function appIcon(key: string) {
  return APP_ICON[key] ?? { initials: key.slice(0, 2).toUpperCase(), color: 'var(--mod-field)' };
}
