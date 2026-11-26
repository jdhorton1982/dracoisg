/** App icon monograms and accents from the Draco Industrial design system (AppTile). */
export const APP_ICON: Record<string, { initials: string; color: string }> = {
  hotpass: { initials: 'HP', color: 'var(--app-hotpass)' },
  sparky: { initials: 'SQ', color: 'var(--app-sparky)' },
  millwright: { initials: 'MQ', color: 'var(--app-millwright)' },
  turnaround: { initials: 'TQ', color: 'var(--app-turnaround)' },
  codeshop: { initials: 'CS', color: 'var(--app-codeshop)' },
  rowqc: { initials: 'RW', color: 'var(--app-rowqc)' },
  greentag: { initials: 'GT', color: 'var(--app-greentag)' },
  isosketch: { initials: 'IS', color: 'var(--app-isosketch)' },
  voltsketch: { initials: 'VS', color: 'var(--app-voltsketch)' },
  dracobuild: { initials: 'PM', color: 'var(--app-dracobuild)' },
  fieldops: { initials: 'FO', color: 'var(--app-fieldops)' },
  laydownmc: { initials: 'LM', color: 'var(--app-fieldops)' },
  groundworks: { initials: 'GW', color: 'var(--app-fieldops)' },
  submittalhq: { initials: 'SH', color: 'var(--app-fieldops)' },
  weldaudit: { initials: 'WA', color: 'var(--app-fieldops)' },
};

export function appIcon(key: string) {
  return APP_ICON[key] ?? { initials: key.slice(0, 2).toUpperCase(), color: 'var(--app-fieldops)' };
}
