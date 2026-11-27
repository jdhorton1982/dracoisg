import { industryTree, type Industry } from '../lib/industries';

/** Pick the industries a company works in. Industries with sectors are picked by sector. */
export function IndustryPicker({ industries, value, onChange, disabled }: {
  industries: Industry[]; value: string[]; onChange: (v: string[]) => void; disabled?: boolean;
}) {
  const toggle = (key: string) =>
    onChange(value.includes(key) ? value.filter((k) => k !== key) : [...value, key]);

  return (
    <div className="industry-grid">
      {industryTree(industries).map((ind) => {
        const hasSectors = ind.sectors.length > 0;
        const on = hasSectors ? ind.sectors.some((s) => value.includes(s.key)) : value.includes(ind.key);
        return (
          <div key={ind.key} className={`industry-card ${on ? 'on' : ''}`}>
            {hasSectors ? (
              <>
                <div className="industry-name">{ind.name}</div>
                {ind.description && <div className="industry-desc">{ind.description}</div>}
                <div className="industry-sectors">
                  {ind.sectors.map((s) => (
                    <label key={s.key} className="industry-sector" title={s.description ?? undefined}>
                      <input type="checkbox" checked={value.includes(s.key)} disabled={disabled} onChange={() => toggle(s.key)} />
                      <span>{s.name}</span>
                    </label>
                  ))}
                </div>
              </>
            ) : (
              <label className="industry-check">
                <input type="checkbox" checked={on} disabled={disabled} onChange={() => toggle(ind.key)} />
                <span>
                  <span className="industry-name">{ind.name}</span>
                  {ind.description && <span className="industry-desc">{ind.description}</span>}
                </span>
              </label>
            )}
          </div>
        );
      })}
    </div>
  );
}
