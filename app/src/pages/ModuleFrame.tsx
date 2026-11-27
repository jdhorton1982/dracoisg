import { useParams } from 'react-router-dom';
import { useOrg } from '../lib/org';

// Stage 1 module mount: the module's own web app runs in a frame inside the
// Draco shell. Only modules the org has switched on (org_modules, enforced by
// RLS) are listed in useOrg().modules, so an org can't open one it lacks.
// The module still has its own sign-in until Draco hands it the session.
export default function ModuleFrame() {
  const { moduleKey } = useParams();
  const { modules } = useOrg();
  const mod = modules.find((m) => m.module_key === moduleKey);

  if (!mod) {
    return <div className="card"><h2>Not available</h2><p className="muted">This module isn't switched on for this company.</p></div>;
  }
  if (!mod.url) {
    return (
      <div className="card">
        <h2>{mod.name}</h2>
        <p className="muted">{mod.name} is part of your company's plan and is being built into Draco. It will open right here when it's ready.</p>
      </div>
    );
  }
  return (
    <div className="module-frame">
      <iframe title={mod.name} src={mod.url}
        allow="camera; geolocation; clipboard-write"
        referrerPolicy="strict-origin-when-cross-origin" />
    </div>
  );
}
