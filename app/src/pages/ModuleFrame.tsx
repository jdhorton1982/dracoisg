import { Navigate, useParams } from 'react-router-dom';

// Company-wide modules that now run on Draco's own project screens.
const ON_PROJECTS = ['project_management', 'job_cost', 'contracts', 'materials'];
// Modules with a company-wide page of their own: every project's records of that kind in one place.
const COMPANY_PAGE: Record<string, string> = { scheduling: 'schedule', document_control: 'documents', submittals: 'submittals' };
import { useOrg } from '../lib/org';
import PipingDrawings from './PipingDrawings';
import QcModule from './QcModule';
import QualityProgram from './QualityProgram';
import ProjectAuditor from './ProjectAuditor';
import { QC_MODULES } from '../lib/qc';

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
  // Drawing programs that run inside Draco, served from Draco's own site.
  if (mod.module_key === 'piping_drawings') return <PipingDrawings />;
  // QC modules on Draco's data, laid out from their source apps' tab lists.
  if (QC_MODULES[mod.module_key]) return <QcModule key={mod.module_key} moduleKey={mod.module_key} />;
  if (mod.module_key === 'quality_program') return <QualityProgram />;
  if (mod.module_key === 'weld_audit') return <ProjectAuditor />;
  if (!mod.url && mod.module_key === 'safety') return <Navigate to="../../forms?m=safety" relative="path" replace />;
  if (!mod.url && COMPANY_PAGE[mod.module_key]) return <Navigate to={`../../projects/${COMPANY_PAGE[mod.module_key]}`} relative="path" replace />;
  if (!mod.url && ON_PROJECTS.includes(mod.module_key)) return <Navigate to="../../projects" relative="path" replace />;
  // Modules whose first part already runs on Draco's screens open there.
  if (!mod.url && mod.module_key === 'estimating') return <Navigate to="../../projects/estimates" relative="path" replace />;
  if (!mod.url && mod.module_key === 'workforce') return <Navigate to="../../projects/crew" relative="path" replace />;
  if (!mod.url && mod.module_key === 'equipment') return <Navigate to="../../projects/equipment" relative="path" replace />;
  if (!mod.url && mod.module_key === 'crm') return <Navigate to="../../projects/clients" relative="path" replace />;
  if (!mod.url && mod.module_key === 'field_ops') return <Navigate to="../../rollup" relative="path" replace />;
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
