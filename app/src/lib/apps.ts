/** Module icon monograms and accents (Draco Industrial design system, AppTile).
 *  Draco names modules by what they do; keys match public.modules.key. */
export const APP_ICON: Record<string, { initials: string; color: string }> = {
  crm: { initials: 'BD', color: 'var(--mod-business)' },
  estimating: { initials: 'ES', color: 'var(--mod-business)' },
  contracts: { initials: 'CT', color: 'var(--mod-business)' },
  job_cost: { initials: 'JC', color: 'var(--mod-business)' },
  project_management: { initials: 'PM', color: 'var(--mod-project)' },
  scheduling: { initials: 'SC', color: 'var(--mod-project)' },
  document_control: { initials: 'DC', color: 'var(--mod-project)' },
  workforce: { initials: 'WF', color: 'var(--mod-people)' },
  safety: { initials: 'SF', color: 'var(--mod-safety)' },
  equipment: { initials: 'EF', color: 'var(--mod-people)' },
  submittals: { initials: 'SB', color: 'var(--mod-project)' },
  welding_qc: { initials: 'WQ', color: 'var(--mod-welding)' },
  electrical_qc: { initials: 'EQ', color: 'var(--mod-electrical)' },
  mechanical_qc: { initials: 'MQ', color: 'var(--mod-mechanical)' },
  turnaround_qc: { initials: 'TQ', color: 'var(--mod-turnaround)' },
  civil_qc: { initials: 'CQ', color: 'var(--mod-civil)' },
  shop_qc: { initials: 'FS', color: 'var(--mod-shop)' },
  building_qc: { initials: 'BQ', color: 'var(--mod-building)' },
  residential_qc: { initials: 'RQ', color: 'var(--mod-residential)' },
  hvac_plumbing_qc: { initials: 'HP', color: 'var(--mod-hvac)' },
  utility_td_qc: { initials: 'TD', color: 'var(--mod-utility)' },
  gas_distribution_qc: { initials: 'GD', color: 'var(--mod-gas)' },
  commissioning_qc: { initials: 'CX', color: 'var(--mod-cx)' },
  quality_program: { initials: 'QP', color: 'var(--mod-quality)' },
  row_progress: { initials: 'RW', color: 'var(--mod-row)' },
  piping_drawings: { initials: 'PD', color: 'var(--mod-piping-dwg)' },
  electrical_drawings: { initials: 'ED', color: 'var(--mod-electrical-dwg)' },
  materials: { initials: 'MP', color: 'var(--mod-materials)' },
  field_ops: { initials: 'FO', color: 'var(--mod-people)' },
  weld_audit: { initials: 'PA', color: 'var(--mod-welding)' },   // shown as Project Auditor
};

export function appIcon(key: string) {
  return APP_ICON[key] ?? { initials: key.slice(0, 2).toUpperCase(), color: 'var(--mod-field)' };
}
