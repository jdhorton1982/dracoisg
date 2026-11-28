#!/usr/bin/env node
/* ===========================================================================
    Draco's trade QC modules that have no source app of their own:
    Civil, Building (commercial / institutional), Residential, HVAC & Plumbing,
    Power Line & Substation, Gas Distribution, Commissioning.

      node scripts/qc-trades.mjs

    Written in the same MODULE_CONFIG shape the welding and electrical apps use,
    so Draco's QC screen runs them exactly as it runs those. Tabs every trade
    shares (documents, contacts, permits, drawings, materials, calibrations,
    NCRs, RFIs, observations, daily reports...) are COPIED from the welding
    module's synced config (app/src/qc/welding_qc.json), so they stay identical
    to the app's own definitions - run sync-qc-config.mjs welding first.
   =========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'app', 'src', 'qc');
const base = JSON.parse(fs.readFileSync(path.join(OUT, 'welding_qc.json'), 'utf8'));
const shared = (k) => { const t = base.MODULE_CONFIG[k]; if (!t) throw new Error(`welding_qc has no ${k} tab`); return structuredClone(t); };
const sharedDesc = (k) => base.TAB_DESCRIPTIONS[k] ?? '';

// ---- column helpers ------------------------------------------------------
const c = (key, label, x = {}) => ({ key, label, ...x });
const d = (key, label, x = {}) => c(key, label, { type: 'date', ...x });
const n = (key, label, x = {}) => c(key, label, { type: 'number', step: 'any', ...x });
const s = (key, label, options, x = {}) => c(key, label, { type: 'select', options: ['', ...options], ...x });
const ta = (key, label, x = {}) => c(key, label, { type: 'textarea', hideInTable: true, ...x });
const f = (key, label, x = {}) => c(key, label, { type: 'file', storeIn: 'bucket', hideInTable: true, ...x });
const h = (x) => ({ hideInTable: true, ...x });
const DRAW = { type: 'select', optionsFrom: [{ module: 'drawings', valueKey: 'dwg_no' }] };
const dwg = (x = {}) => c('drawing_ref', 'Drawing', { ...DRAW, ...x });
const PF = ['Pass', 'Fail', 'Pass after rework', 'Pending'];
const ACC = ['Accepted', 'Accepted as noted', 'Rejected', 'Pending'];
const OPEN = ['Open', 'In progress', 'Closed'];
const result = (opts = PF) => s('result', 'Result', opts);
const by = () => c('inspected_by', 'Inspected By');
const notes = () => ta('notes', 'Notes');
const photo = () => f('photo', 'Photos / Report');

// ---- the shared tabs, copied from the welding app's definitions ----------
const SHARED = ['documents', 'contacts', 'permits', 'oneCalls', 'subcontractors', 'drawings', 'materials', 'equipment', 'calibrations',
  'ncrs', 'observations', 'rfi', 'punchList', 'dailyReports', 'weather', 'safety', 'testPlans', 'pressureTests', 'swppp', 'bmps', 'auditorPunch'];

function build(key, name, industries, groups, tabs, descs, nested = {}) {
  const MODULE_CONFIG = {}, TAB_DESCRIPTIONS = {};
  for (const g of groups) for (const k of g.tabs) {
    if (['info', 'forms', 'turnover'].includes(k)) continue;
    if (tabs[k]) { MODULE_CONFIG[k] = tabs[k]; TAB_DESCRIPTIONS[k] = descs[k] ?? ''; }
    else if (SHARED.includes(k)) { MODULE_CONFIG[k] = shared(k); TAB_DESCRIPTIONS[k] = sharedDesc(k); }
    else throw new Error(`${key}: tab ${k} is in a group but defined nowhere`);
    for (const ch of nested[k] ?? []) { MODULE_CONFIG[ch] = tabs[ch]; TAB_DESCRIPTIONS[ch] = descs[ch] ?? ''; }
  }
  for (const k of Object.keys(tabs)) if (!MODULE_CONFIG[k]) throw new Error(`${key}: tab ${k} is defined but in no group`);
  TAB_DESCRIPTIONS.info = 'Job details, scope, team and access'; TAB_DESCRIPTIONS.forms = 'Fillable, signable forms for this module';
  TAB_DESCRIPTIONS.turnover = 'The turnover book these records compile into';
  const TAB_META = { info: { label: 'Project Information' }, forms: { label: 'Blank Forms' }, turnover: { label: 'Turnover' } };
  for (const [k, t] of Object.entries(MODULE_CONFIG)) TAB_META[k] = { label: t.label };
  const JB_SECTION_ORDER = groups.flatMap((g) => g.tabs).filter((k) => MODULE_CONFIG[k]).flatMap((k) => [[k, MODULE_CONFIG[k].label], ...(nested[k] ?? []).map((ch) => [ch, MODULE_CONFIG[ch].label])]);
  const out = { module: key, source: 'Draco', name, industries, synced_at: new Date().toISOString().slice(0, 10),
    MODULE_CONFIG, TAB_GROUPS: groups, TAB_META, TAB_DESCRIPTIONS, NESTED_TABS: nested, JB_SECTION_ORDER };
  fs.writeFileSync(path.join(OUT, `${key}.json`), JSON.stringify(out, null, 1) + '\n');
  console.log(`${name.padEnd(28)} ${key}.json  ${Object.keys(MODULE_CONFIG).length} tabs in ${groups.length} groups`);
}
const QA = { label: 'Quality Assurance', tabs: ['ncrs', 'observations', 'rfi', 'punchList', 'auditorPunch'] };
const FIELD = (extra = []) => ({ label: 'Field Data', tabs: ['dailyReports', 'weather', 'safety', ...extra] });
const CLOSE = { label: 'Closeout', tabs: ['forms', 'turnover'] };

// =========================================================================
// CIVIL QC - sitework, underground utilities, concrete, paving and roadwork
// =========================================================================
build('civil_qc', 'Civil QC', ['civil', 'government', 'utilities', 'renewables', 'mining'], [
  { label: 'Setup', tabs: ['info', 'documents', 'contacts', 'permits', 'oneCalls', 'subcontractors', 'drawings'] },
  { label: 'Earthwork', tabs: ['proctors', 'fieldDensity', 'proofRolls', 'excavations', 'surveyLayout'] },
  { label: 'Underground Utilities', tabs: ['pipeInstall', 'utilityStructures', 'utilityTests'] },
  { label: 'Concrete', tabs: ['mixDesigns', 'prePour', 'placements'] },
  { label: 'Paving & Roadwork', tabs: ['aggregateBase', 'asphaltMix', 'paving', 'densityCores', 'trafficControl'] },
  { label: 'Foundations', tabs: ['piles', 'drilledShafts'] },
  { label: 'Environmental', tabs: ['swppp', 'bmps'] },
  { label: 'Materials & Equipment', tabs: ['materials', 'equipment', 'calibrations'] },
  QA, FIELD(), CLOSE,
], {
  proctors: { label: 'Proctors', cols: [c('proctor_no', 'Proctor No.'), c('material', 'Material / Source'), s('method', 'Method', ['Standard (ASTM D698)', 'Modified (ASTM D1557)', 'AASHTO T99', 'AASHTO T180']),
    n('max_dry_density', 'Max Dry Density (pcf)'), n('optimum_moisture', 'Optimum Moisture (%)'), c('lab', 'Lab'), d('date', 'Date'), f('report', 'Lab Report')] },
  fieldDensity: { label: 'Field Density Tests', cols: [c('test_no', 'Test No.'), d('date', 'Date'), c('location', 'Location / Station'), c('lift', 'Lift / Elevation'),
    c('proctor_ref', 'Proctor', { type: 'select', optionsFrom: { module: 'proctors', valueKey: 'proctor_no' } }), n('dry_density', 'Dry Density (pcf)'), n('moisture', 'Moisture (%)'),
    n('compaction_pct', 'Compaction (%)'), n('required_pct', 'Required (%)'), result(), h(s('gauge', 'Method', ['Nuclear gauge', 'Sand cone', 'Drive cylinder', 'Electrical (EDG)'])),
    h(c('gauge_serial', 'Gauge Serial')), h(c('tester', 'Tester')), c('retest_of', 'Retest Of', { hideInTable: true }), notes()] },
  proofRolls: { label: 'Proof Rolls', cols: [d('date', 'Date'), c('area', 'Area / Station Limits'), c('equipment', 'Equipment (loaded truck, roller)'), s('observation', 'Observation', ['No deflection', 'Minor deflection', 'Pumping / rutting']),
    c('corrective_action', 'Corrective Action'), result(), by(), photo()] },
  excavations: { label: 'Excavation Inspections', cols: [d('date', 'Date'), c('location', 'Location'), n('depth_ft', 'Depth (ft)'), s('soil_type', 'Soil Type', ['Stable rock', 'Type A', 'Type B', 'Type C']),
    s('protective_system', 'Protective System', ['Sloping', 'Benching', 'Shoring', 'Trench box', 'None required (<5 ft)']), c('competent_person', 'Competent Person'),
    s('atmosphere', 'Atmosphere Tested', ['N/A', 'Yes - acceptable', 'Yes - not acceptable']), result(['Acceptable', 'Not acceptable']), notes(), photo()] },
  surveyLayout: { label: 'Survey & Layout', cols: [d('date', 'Date'), s('type', 'Type', ['Control', 'Staking', 'Grade check', 'As-built', 'Volume']), c('location', 'Location / Station'),
    c('surveyor', 'Surveyor'), n('tolerance_ft', 'Tolerance (ft)'), n('max_deviation_ft', 'Max Deviation (ft)'), result(), f('file', 'Survey File')] },
  pipeInstall: { label: 'Pipe Installation', cols: [c('run_id', 'Run / Line ID'), s('system', 'System', ['Storm', 'Sanitary', 'Water', 'Force main', 'Reclaimed', 'Fire line', 'Gas', 'Conduit']),
    c('from_structure', 'From'), c('to_structure', 'To'), c('size', 'Size'), s('pipe_material', 'Material', ['RCP', 'PVC', 'HDPE', 'DIP', 'CMP', 'Steel', 'PP']), n('length_ft', 'Length (ft)'),
    d('date', 'Date'), h(c('bedding', 'Bedding / Embedment')), h(n('cover_ft', 'Cover (ft)')), h(n('design_slope_pct', 'Design Slope (%)')), h(n('measured_slope_pct', 'Measured Slope (%)')),
    h(s('tracer_wire', 'Tracer Wire / Tape', ['N/A', 'Installed', 'Missing'])), h(s('thrust_restraint', 'Thrust Restraint', ['N/A', 'Blocks', 'Restrained joints'])), result(), by(), notes()] },
  utilityStructures: { label: 'Manholes & Structures', cols: [c('structure_id', 'Structure ID'), s('type', 'Type', ['Manhole', 'Inlet', 'Junction box', 'Vault', 'Headwall', 'Valve box', 'Cleanout']),
    c('location', 'Location / Station'), n('rim_elev', 'Rim Elev.'), n('invert_in', 'Invert In'), n('invert_out', 'Invert Out'), d('date', 'Date'), h(c('precast_supplier', 'Precast Supplier')), result(), photo()] },
  utilityTests: { label: 'Utility Tests', cols: [c('test_id', 'Test ID'), c('run_ref', 'Run / Segment', { type: 'select', optionsFrom: { module: 'pipeInstall', valueKey: 'run_id' } }),
    s('test_type', 'Test', ['Hydrostatic', 'Low-pressure air', 'Mandrel (deflection)', 'Vacuum (manhole)', 'Exfiltration', 'CCTV', 'Disinfection / bacteriological', 'Continuity (tracer)']),
    n('test_pressure', 'Test Pressure'), c('duration', 'Duration'), c('allowable', 'Allowable'), c('measured', 'Measured'), d('date', 'Date'), result(), h(c('witnessed_by', 'Witnessed By')), f('report', 'Report / Video')] },
  mixDesigns: { label: 'Concrete Mix Designs', cols: [c('mix_id', 'Mix ID'), c('supplier', 'Supplier'), n('fc_psi', "f'c (psi)"), c('use', 'Use'), n('wc_ratio', 'w/c'), c('slump_range', 'Slump Range (in)'),
    c('air_range', 'Air Range (%)'), s('status', 'Status', ['Submitted', 'Approved', 'Rejected']), f('submittal', 'Submittal')] },
  prePour: { label: 'Pre-Pour Inspections', cols: [c('pour_id', 'Pour ID'), d('date', 'Date'), c('element', 'Element / Location'), s('forms', 'Forms', ['OK', 'Corrected', 'N/A']),
    s('rebar', 'Reinforcing (size, spacing, cover, laps)', ['OK', 'Corrected', 'N/A']), s('embeds', 'Embeds / Anchor Bolts', ['OK', 'Corrected', 'N/A']), s('subgrade', 'Subgrade / Vapor Barrier', ['OK', 'Corrected', 'N/A']),
    h(s('mep_sleeves', 'MEP Sleeves / Penetrations', ['OK', 'Corrected', 'N/A'])), result(['Released to pour', 'Not released']), by(), photo()] },
  placements: { label: 'Concrete Placements', cols: [c('pour_id', 'Pour ID', { type: 'select', optionsFrom: { module: 'prePour', valueKey: 'pour_id' } }), d('date', 'Date'), c('element', 'Element'),
    c('mix_id', 'Mix', { type: 'select', optionsFrom: { module: 'mixDesigns', valueKey: 'mix_id' } }), n('cubic_yards', 'Cubic Yards'), n('slump_in', 'Slump (in)'), n('air_pct', 'Air (%)'), n('concrete_temp_f', 'Concrete Temp (F)'),
    h(n('ambient_temp_f', 'Ambient Temp (F)')), h(n('unit_weight', 'Unit Weight (pcf)')), h(c('ticket_nos', 'Truck Tickets')), h(c('cylinder_set', 'Cylinder Set No.')), h(c('curing', 'Curing Method')), result(ACC), by(), notes()] },
  cylinders: { label: 'Cylinder Breaks', cols: [c('cylinder_set', 'Set No.'), c('pour_ref', 'Pour', { type: 'select', optionsFrom: { module: 'placements', valueKey: 'pour_id' } }), n('age_days', 'Age (days)'),
    d('break_date', 'Break Date'), n('strength_psi', 'Strength (psi)'), n('required_psi', 'Required (psi)'), result(), c('lab', 'Lab', { hideInTable: true }), f('report', 'Lab Report')] },
  aggregateBase: { label: 'Aggregate Base', cols: [d('date', 'Date'), c('location', 'Location / Station'), c('material', 'Material / Spec'), n('thickness_in', 'Thickness (in)'),
    c('gradation', 'Gradation Test'), c('density_test', 'Density Test No.'), result(), by()] },
  asphaltMix: { label: 'Asphalt Mix Designs (JMF)', cols: [c('jmf_no', 'JMF No.'), c('plant', 'Plant'), s('mix_type', 'Mix Type', ['Surface', 'Intermediate', 'Base', 'SMA', 'Warm mix']),
    c('binder', 'Binder (PG)'), n('binder_pct', 'Binder (%)'), n('target_voids', 'Target Air Voids (%)'), s('status', 'Status', ['Submitted', 'Approved', 'Rejected']), f('submittal', 'Submittal')] },
  paving: { label: 'Paving', cols: [d('date', 'Date'), c('location', 'Location / Station Limits'), c('jmf_ref', 'JMF', { type: 'select', optionsFrom: { module: 'asphaltMix', valueKey: 'jmf_no' } }),
    c('lift', 'Lift'), n('tons', 'Tons'), n('mat_temp_f', 'Mat Temp (F)'), n('thickness_in', 'Thickness (in)'), h(n('ambient_temp_f', 'Ambient (F)')), h(c('tack', 'Tack Coat Rate')),
    h(c('rolling_pattern', 'Rolling Pattern')), h(c('smoothness', 'Smoothness (IRI / straightedge)')), result(ACC), by()] },
  densityCores: { label: 'Density & Cores', cols: [c('core_no', 'Core No.'), d('date', 'Date'), c('location', 'Location / Station'), n('thickness_in', 'Thickness (in)'), n('density_pct', 'Density (% Gmm)'),
    n('required_pct', 'Required (%)'), result(), f('report', 'Lab Report')] },
  trafficControl: { label: 'Traffic Control (MOT)', cols: [d('date', 'Date'), c('location', 'Location'), c('plan_ref', 'TCP / Standard'), s('devices', 'Devices & Signs', ['Compliant', 'Deficient']),
    s('flaggers', 'Flaggers', ['N/A', 'Certified', 'Deficient']), c('deficiencies', 'Deficiencies'), result(['Compliant', 'Corrected', 'Not compliant']), by(), photo()] },
  piles: { label: 'Driven Piles', cols: [c('pile_no', 'Pile No.'), d('date', 'Date'), c('pile_type', 'Type / Size'), n('length_ft', 'Length (ft)'), n('tip_elev', 'Tip Elev.'), c('hammer', 'Hammer'),
    n('final_blows', 'Final Set (blows/in)'), n('required_bearing', 'Required Capacity (k)'), h(c('pda', 'PDA / Dynamic Test')), result(ACC), by()] },
  drilledShafts: { label: 'Drilled Shafts / Piers', cols: [c('shaft_no', 'Shaft No.'), d('date', 'Date'), n('diameter_in', 'Diameter (in)'), n('depth_ft', 'Depth (ft)'), c('bearing_stratum', 'Bearing Stratum'),
    s('bottom_clean', 'Bottom Cleanliness', ['Acceptable', 'Re-cleaned', 'Not acceptable']), h(s('casing', 'Casing', ['None', 'Temporary', 'Permanent'])), h(n('concrete_cy', 'Concrete (CY)')),
    h(c('cage', 'Reinforcing Cage')), h(c('csl', 'CSL / Integrity Test')), result(ACC), by()] },
}, {
  proctors: 'Moisture-density relationships each field test is measured against',
  fieldDensity: 'Every compaction test by location and lift, against its proctor and the required percentage',
  proofRolls: 'Subgrade proof rolls and what was done where it moved', excavations: 'Daily competent-person excavation checks',
  surveyLayout: 'Control, staking, grade checks and as-built verification', pipeInstall: 'Storm, sanitary, water and other pipe runs as laid',
  utilityStructures: 'Manholes, inlets, vaults and boxes with rims and inverts', utilityTests: 'Pressure, air, mandrel, vacuum, CCTV and bacteriological tests by run',
  mixDesigns: 'Approved concrete mixes', prePour: 'Forms, steel, embeds and subgrade checked before each pour', placements: 'Every pour with its field tests and tickets',
  cylinders: 'Compressive strength breaks by set and age', aggregateBase: 'Base course thickness, gradation and density', asphaltMix: 'Job mix formulas',
  paving: 'Asphalt placement by lift: tons, temperatures, thickness', densityCores: 'In-place density by core', trafficControl: 'Work-zone traffic control inspections',
  piles: 'Driving records and final set', drilledShafts: 'Shaft excavation, cleanliness, concrete and integrity',
}, { placements: ['cylinders'] });

// =========================================================================
// BUILDING QC - commercial, institutional, healthcare, federal, data center shells
// =========================================================================
build('building_qc', 'Building QC', ['commercial', 'healthcare', 'government', 'data_centers', 'pharma_life_sciences'], [
  { label: 'Setup', tabs: ['info', 'documents', 'contacts', 'permits', 'subcontractors', 'drawings'] },
  { label: 'Inspections', tabs: ['ahjInspections', 'specialInspections', 'mockups'] },
  { label: 'Structure', tabs: ['prePour', 'placements', 'structuralSteel', 'boltedConnections', 'fieldWelds', 'metalDeck', 'masonry', 'framing'] },
  { label: 'Building Envelope', tabs: ['roofing', 'airBarrier', 'waterproofing', 'windows', 'sealants'] },
  { label: 'Fire & Life Safety', tabs: ['firestopping', 'fireproofing', 'fireDoors'] },
  { label: 'Interiors & Close-in', tabs: ['aboveCeiling', 'wallCloseIn', 'flooring', 'icra'] },
  { label: 'Materials & Equipment', tabs: ['materials', 'equipment', 'calibrations'] },
  QA, FIELD(), CLOSE,
], {
  ahjInspections: { label: 'AHJ Inspections', cols: [d('date', 'Date'), s('inspection', 'Inspection', ['Footing', 'Foundation', 'Under-slab', 'Framing', 'Plumbing rough', 'Mechanical rough', 'Electrical rough',
    'Fire sprinkler rough', 'Above-ceiling', 'Insulation', 'Fire alarm', 'Fire sprinkler final', 'Building final', 'Certificate of occupancy', 'Other']), c('area', 'Area / Level'), c('ahj_inspector', 'AHJ Inspector'),
    result(['Approved', 'Partial approval', 'Correction notice', 'Failed']), c('corrections', 'Corrections'), d('reinspect_date', 'Re-inspection', { hideInTable: true }), f('card', 'Inspection Card / Report')] },
  specialInspections: { label: 'Special Inspections', cols: [c('report_no', 'Report No.'), d('date', 'Date'), s('type', 'Type (IBC Ch. 17)', ['Soils', 'Concrete', 'Reinforcing steel', 'Post-tensioning', 'Structural steel - welding',
    'Structural steel - bolting', 'Masonry', 'Fireproofing (SFRM)', 'Wood / shear walls', 'Anchors / post-installed', 'Smoke control', 'Seismic', 'Other']), c('agency', 'Agency'), c('area', 'Area / Level'),
    result(['Conforming', 'Non-conforming', 'Conforming after correction']), ta('discrepancies', 'Discrepancies'), f('report', 'Report')] },
  mockups: { label: 'Mock-ups', cols: [c('mockup', 'Mock-up'), c('spec_section', 'Spec Section'), d('date', 'Date'), c('reviewed_by', 'Reviewed By'), result(['Approved', 'Approved as noted', 'Rejected']), notes(), photo()] },
  prePour: { label: 'Pre-Pour Inspections', cols: [c('pour_id', 'Pour ID'), d('date', 'Date'), c('element', 'Element / Level / Grid'), s('forms', 'Forms', ['OK', 'Corrected', 'N/A']),
    s('rebar', 'Reinforcing / PT Tendons', ['OK', 'Corrected', 'N/A']), s('embeds', 'Embeds / Anchor Bolts', ['OK', 'Corrected', 'N/A']), s('mep', 'MEP Sleeves & Penetrations', ['OK', 'Corrected', 'N/A']),
    s('vapor', 'Vapor Retarder', ['OK', 'Corrected', 'N/A']), result(['Released to pour', 'Not released']), by(), photo()] },
  placements: { label: 'Concrete Placements', cols: [c('pour_id', 'Pour ID', { type: 'select', optionsFrom: { module: 'prePour', valueKey: 'pour_id' } }), d('date', 'Date'), c('element', 'Element'), c('mix', 'Mix'),
    n('cubic_yards', 'Cubic Yards'), n('slump_in', 'Slump (in)'), n('air_pct', 'Air (%)'), n('concrete_temp_f', 'Concrete Temp (F)'), h(c('cylinder_set', 'Cylinder Set')), h(c('curing', 'Curing')),
    h(c('break_results', 'Break Results (7 / 28 day psi)')), result(ACC), by()] },
  structuralSteel: { label: 'Steel Erection', cols: [c('member', 'Member Mark / Grid'), c('level', 'Level'), d('date', 'Date'), s('plumb', 'Plumb / Alignment', ['Within tolerance', 'Corrected', 'Out of tolerance']),
    s('connections', 'Connections Complete', ['Yes', 'Partial', 'No']), h(c('shims', 'Shims / Grout')), result(ACC), by(), notes()] },
  boltedConnections: { label: 'Bolted Connections', cols: [c('connection', 'Connection / Grid'), d('date', 'Date'), c('bolt', 'Bolt (ASTM / Dia.)'), s('joint_type', 'Joint Type', ['Snug-tight', 'Pretensioned', 'Slip-critical']),
    s('method', 'Pretension Method', ['N/A', 'Turn-of-nut', 'Calibrated wrench', 'Twist-off (TC)', 'DTI']), c('verification', 'Pre-installation Verification (Skidmore)'), result(), by()] },
  fieldWelds: { label: 'Structural Field Welds', cols: [c('weld_id', 'Weld ID / Location'), d('date', 'Date'), c('welder', 'Welder ID'), c('wps', 'WPS'), s('weld_type', 'Type', ['CJP', 'PJP', 'Fillet', 'Plug / slot', 'Stud']),
    s('vt', 'Visual (AWS D1.1)', ['Accept', 'Reject']), s('ndt', 'NDT', ['None required', 'UT', 'MT', 'RT', 'PT']), h(c('ndt_report', 'NDT Report')), result(), by()] },
  metalDeck: { label: 'Metal Deck & Studs', cols: [c('area', 'Area / Level'), d('date', 'Date'), c('deck_type', 'Deck Type / Gauge'), c('attachment', 'Attachment Pattern'), c('sidelap', 'Sidelap Fastening'),
    s('stud_bend_test', 'Shear Stud Bend Test', ['N/A', 'Pass', 'Fail']), result(ACC), by()] },
  masonry: { label: 'Masonry', cols: [c('wall', 'Wall / Location'), d('date', 'Date'), s('item', 'Item', ['Reinforcing', 'Grout lift', 'Mortar', 'Prism test', 'Ties / anchors', 'Flashing / weeps', 'Control joints']),
    c('spec', 'Spec / Mix'), c('test_result', 'Test Result'), result(ACC), by(), photo()] },
  framing: { label: 'Framing', cols: [c('area', 'Area / Level'), d('date', 'Date'), s('system', 'System', ['Wood', 'Cold-formed steel', 'Light-gauge partitions']), c('elements', 'Elements (studs, headers, hold-downs, shear walls)'),
    c('fastening', 'Fastening / Nailing'), result(ACC), by(), photo()] },
  roofing: { label: 'Roofing', cols: [c('area', 'Roof Area'), d('date', 'Date'), s('system', 'System', ['TPO', 'PVC', 'EPDM', 'Modified bitumen', 'BUR', 'Metal', 'Shingle', 'SPF', 'Other']),
    s('inspection', 'Inspection', ['Substrate / deck', 'Insulation & attachment', 'Membrane / seams', 'Flashings & penetrations', 'Flood / leak test', 'Infrared / EFVM', 'Manufacturer final']),
    c('attachment_pattern', 'Attachment Pattern / Uplift'), result(ACC), h(c('warranty', 'Warranty No.')), by(), photo()] },
  airBarrier: { label: 'Air & Vapor Barrier', cols: [c('area', 'Elevation / Area'), d('date', 'Date'), c('product', 'Product / System'), s('check', 'Check', ['Substrate prep', 'Continuity & transitions', 'Penetrations',
    'Adhesion pull (ASTM D4541)', 'Mock-up air leakage (ASTM E783)', 'Whole-building air leakage (ASTM E779)']), c('reading', 'Reading / Value'), result(), by(), photo()] },
  waterproofing: { label: 'Waterproofing', cols: [c('area', 'Area'), d('date', 'Date'), s('type', 'Type', ['Below-grade', 'Plaza / split slab', 'Shower / wet area', 'Elevator pit', 'Planter']),
    c('product', 'Product'), s('test', 'Test', ['None', 'Flood test (24-48 h)', 'Spark / holiday', 'Electronic leak detection']), result(), by(), photo()] },
  windows: { label: 'Windows & Curtain Wall', cols: [c('opening', 'Opening / Mark'), d('date', 'Date'), s('item', 'Item', ['Installation & anchorage', 'Flashing / sill pan', 'Perimeter sealant', 'Field water test (AAMA 501.2)',
    'Air / water (ASTM E1105)', 'Glazing']), c('reading', 'Result Detail'), result(), by(), photo()] },
  sealants: { label: 'Sealants & Joints', cols: [c('location', 'Joint / Location'), d('date', 'Date'), c('product', 'Product'), s('prep', 'Prep / Primer / Backer Rod', ['OK', 'Corrected']),
    s('adhesion_test', 'Field Adhesion (ASTM C1521)', ['N/A', 'Pass', 'Fail']), result(ACC), by()] },
  firestopping: { label: 'Firestopping', cols: [c('penetration_id', 'Penetration / Joint ID'), c('location', 'Wall / Floor / Room'), s('assembly_rating', 'Assembly Rating', ['1 hr', '2 hr', '3 hr', '4 hr', 'Smoke']),
    c('ul_system', 'Listed System (UL / Intertek)'), s('penetrant', 'Penetrant', ['Metal pipe', 'Plastic pipe', 'Cable', 'Duct', 'Mixed', 'Joint', 'Blank opening']), d('date', 'Date'),
    result(['Accepted', 'Rejected', 'Repaired']), h(c('installer', 'Installer')), by(), photo()] },
  fireproofing: { label: 'Fireproofing (SFRM)', cols: [c('member', 'Member / Area'), d('date', 'Date'), c('product', 'Product'), c('design', 'UL Design'), n('required_in', 'Required Thickness (in)'),
    n('measured_in', 'Measured Avg (in)'), n('density_pcf', 'Density (pcf)'), h(c('bond', 'Bond / Cohesion (ASTM E736)')), result(), by()] },
  fireDoors: { label: 'Fire & Smoke Doors', cols: [c('door_no', 'Door No.'), c('location', 'Location'), s('rating', 'Rating', ['20 min', '45 min', '60 min', '90 min', '180 min']), d('date', 'Date'),
    s('labels', 'Labels (door & frame)', ['Present', 'Missing']), s('closing', 'Self-closing & latching', ['OK', 'Deficient']), c('clearances', 'Clearances (NFPA 80)'), result(['Pass', 'Fail', 'Corrected']), by()] },
  aboveCeiling: { label: 'Above-Ceiling', cols: [c('area', 'Area / Room'), d('date', 'Date'), s('trades', 'Trades Complete', ['All', 'Partial']), s('supports', 'Supports / Seismic Bracing', ['OK', 'Deficient']),
    s('firestop', 'Firestopping', ['OK', 'Deficient']), s('labels', 'Labels / Valve Tags', ['OK', 'Deficient']), s('access', 'Access to Equipment', ['OK', 'Deficient']), result(['Released to close', 'Not released']), by(), photo()] },
  wallCloseIn: { label: 'Wall Close-in & Drywall', cols: [c('area', 'Area / Room'), d('date', 'Date'), s('stage', 'Stage', ['Pre-close-in (in-wall)', 'Board & fastening', 'Fire-rated wall labeling', 'Level of finish']),
    c('rating', 'Wall Rating / Type'), result(['Released', 'Not released', 'Accepted']), by(), photo()] },
  flooring: { label: 'Flooring & Slab Tests', cols: [c('area', 'Area / Room'), d('date', 'Date'), s('test', 'Test', ['RH probe (ASTM F2170)', 'Calcium chloride (ASTM F1869)', 'pH', 'Flatness / levelness (FF/FL)', 'Installation inspection']),
    c('reading', 'Reading'), c('limit', 'Manufacturer Limit'), result(), by()] },
  icra: { label: 'Infection Control (ICRA)', cols: [c('permit_no', 'ICRA Permit No.'), c('area', 'Area'), s('class', 'ICRA Class', ['I', 'II', 'III', 'IV']), d('date', 'Date'),
    s('barriers', 'Barriers / Anteroom', ['Intact', 'Deficient']), n('pressure_in_wc', 'Negative Pressure (in. w.c.)'), s('hepa', 'HEPA / Air Scrubbers', ['Running', 'Not running', 'N/A']),
    s('walk_off', 'Walk-off Mats / Housekeeping', ['OK', 'Deficient']), result(['Compliant', 'Corrected', 'Non-compliant']), by()] },
}, {
  ahjInspections: 'Building department inspections and correction notices', specialInspections: 'Statement of special inspections (IBC Chapter 17) reports by type',
  mockups: 'Mock-up reviews and approvals', prePour: 'Released-to-pour checks', placements: 'Pours with field tests', structuralSteel: 'Erection, plumb and connection completion',
  boltedConnections: 'High-strength bolting and pretension verification', fieldWelds: 'Structural field welds to AWS D1.1', metalDeck: 'Deck attachment and shear studs',
  masonry: 'Reinforcing, grout, mortar and prisms', framing: 'Wood and cold-formed steel framing', roofing: 'Roof system inspections to manufacturer final',
  airBarrier: 'Continuity, adhesion and air leakage', waterproofing: 'Below-grade and wet-area waterproofing and flood tests', windows: 'Installation, flashing and field water tests',
  sealants: 'Joint prep and adhesion', firestopping: 'Every penetration and joint against its listed system', fireproofing: 'SFRM thickness and density',
  fireDoors: 'Rated door assemblies to NFPA 80', aboveCeiling: 'Above-ceiling inspections before ceilings close', wallCloseIn: 'In-wall and drywall stages',
  flooring: 'Slab moisture and flatness before flooring', icra: 'Healthcare infection control risk assessment compliance',
});

// =========================================================================
// RESIDENTIAL QC - production and custom homes, multifamily
// =========================================================================
build('residential_qc', 'Residential QC', ['residential'], [
  { label: 'Setup', tabs: ['info', 'lots', 'documents', 'contacts', 'permits', 'subcontractors', 'drawings'] },
  { label: 'Stage Inspections', tabs: ['foundation', 'postTension', 'framing', 'roughIns', 'insulation', 'drywall', 'exterior', 'finals'] },
  { label: 'Energy & Testing', tabs: ['energyTests', 'municipalInspections'] },
  { label: 'Homeowner', tabs: ['orientations', 'warranty'] },
  { label: 'Materials', tabs: ['materials'] },
  QA, FIELD(), CLOSE,
], (() => {
  const LOT = c('lot', 'Lot / Unit', { type: 'select', optionsFrom: { module: 'lots', valueKey: 'lot' } });
  const stage = (label, items) => ({ label, cols: [LOT, d('date', 'Date'), s('item', 'Item', items), c('superintendent', 'Superintendent'), result(), c('deficiencies', 'Deficiencies'), by(), photo()] });
  return {
    lots: { label: 'Lots & Units', cols: [c('lot', 'Lot / Unit'), c('address', 'Address'), c('plan', 'Plan / Elevation'), d('start_date', 'Start'), s('stage', 'Stage', ['Pre-start', 'Foundation', 'Framing', 'Rough-in',
      'Insulation', 'Drywall', 'Trim / finish', 'Final', 'Closed']), c('superintendent', 'Superintendent'), h(c('buyer', 'Buyer')), h(d('close_date', 'Close Date'))] },
    foundation: stage('Foundation', ['Form survey', 'Under-slab plumbing', 'Vapor barrier', 'Reinforcing / cable layout', 'Pre-pour', 'Pour', 'Form board survey']),
    postTension: { label: 'Post-Tension Stressing', cols: [LOT, d('date', 'Date'), c('tendon', 'Tendon'), n('calc_elong_in', 'Calc. Elongation (in)'), n('measured_elong_in', 'Measured (in)'),
      n('gauge_psi', 'Gauge (psi)'), c('ram_serial', 'Ram Serial'), result(), h(c('engineer', 'Engineer'))] },
    framing: stage('Framing', ['Wall layout', 'Sheathing nailing', 'Hold-downs / straps', 'Shear walls', 'Trusses & bracing', 'Fire blocking', 'Windows & doors set', 'Framing walk']),
    roughIns: stage('Rough-ins', ['Plumbing rough & test', 'Electrical rough', 'HVAC rough & duct', 'Gas piping & test', 'Low voltage', 'Fire sprinkler (multifamily)']),
    insulation: { label: 'Insulation', cols: [LOT, d('date', 'Date'), c('location', 'Location (walls, attic, floor)'), c('product', 'Product'), n('r_value', 'R-Value'), s('grade', 'Installation Grade', ['I', 'II', 'III']),
      s('air_sealing', 'Air Sealing', ['Complete', 'Incomplete']), result(), by()] },
    drywall: stage('Drywall', ['Board hang & fastening', 'Fire separation / firewall', 'Tape & finish', 'Texture', 'Pre-paint walk']),
    exterior: stage('Exterior', ['Roof underlayment', 'Roofing', 'Flashing', 'Weather barrier (WRB)', 'Window flashing', 'Siding / brick / stucco', 'Grading & drainage', 'Flatwork']),
    finals: stage('Finals', ['Quality walk', 'Punch complete', 'Appliances & systems check', 'Cleaning', 'Pre-closing walk']),
    energyTests: { label: 'Energy Tests', cols: [LOT, d('date', 'Date'), n('ach50', 'Blower Door (ACH50)'), n('duct_leakage_cfm25', 'Duct Leakage (CFM25)'), n('hers_index', 'HERS Index'), c('rater', 'Rater'),
      result(), f('report', 'Rating Report')] },
    municipalInspections: { label: 'Municipal Inspections', cols: [LOT, d('date', 'Date'), s('inspection', 'Inspection', ['Plumbing ground', 'Foundation', 'Framing', 'Plumbing top-out', 'Electrical rough', 'Mechanical rough',
      'Insulation', 'Drywall / firewall', 'Final', 'Certificate of occupancy']), c('ahj_inspector', 'Inspector'), result(['Approved', 'Correction notice', 'Failed']), c('corrections', 'Corrections'), f('card', 'Inspection Card')] },
    orientations: { label: 'Homeowner Orientations', cols: [LOT, d('date', 'Date'), c('homeowner', 'Homeowner'), c('items', 'Items Noted'), s('status', 'Status', ['Open items', 'All complete']), f('signed_form', 'Signed Form')] },
    warranty: { label: 'Warranty Claims', cols: [c('claim_no', 'Claim No.'), LOT, d('reported', 'Reported'), s('category', 'Category', ['Structural', 'Plumbing', 'Electrical', 'HVAC', 'Roof / water intrusion', 'Drywall / paint',
      'Flooring', 'Cabinets / counters', 'Exterior', 'Other']), c('description', 'Description'), c('assigned_to', 'Assigned To'), s('status', 'Status', OPEN), d('closed', 'Closed', { hideInTable: true }), photo()] },
  };
})(), {
  lots: 'Every lot or unit with its plan and current stage', foundation: 'Pre-pour through form board survey', postTension: 'Tendon stressing records by lot',
  framing: 'Framing stages and walks', roughIns: 'Plumbing, electrical, mechanical and gas rough-ins', insulation: 'R-value, installation grade and air sealing',
  drywall: 'Board through pre-paint', exterior: 'Roof, flashing, WRB and cladding', finals: 'Quality walk to pre-closing', energyTests: 'Blower door, duct leakage and HERS',
  municipalInspections: 'City / county inspections by stage', orientations: 'Homeowner orientations and their items', warranty: 'Warranty requests to closure',
});

// =========================================================================
// HVAC & PLUMBING QC - building mechanical, plumbing, med gas
// =========================================================================
build('hvac_plumbing_qc', 'HVAC & Plumbing QC', ['commercial', 'healthcare', 'data_centers', 'residential', 'government', 'pharma_life_sciences'], [
  { label: 'Setup', tabs: ['info', 'documents', 'contacts', 'permits', 'subcontractors', 'drawings'] },
  { label: 'Plumbing', tabs: ['plumbingTests', 'backflow', 'disinfection', 'medGas', 'fuelGas'] },
  { label: 'HVAC', tabs: ['ductLeakage', 'hydronicTests', 'refrigerant', 'equipmentStartup', 'tab', 'controls', 'dampers'] },
  { label: 'Insulation & Supports', tabs: ['insulation', 'supports'] },
  { label: 'Materials & Equipment', tabs: ['materials', 'equipment', 'calibrations', 'testPlans'] },
  QA, FIELD(), CLOSE,
], {
  plumbingTests: { label: 'Plumbing Tests', cols: [c('test_id', 'Test ID'), d('date', 'Date'), s('system', 'System', ['Sanitary / DWV', 'Storm', 'Domestic cold', 'Domestic hot / recirc', 'Grease', 'Acid waste', 'Process']),
    c('area', 'Area / Riser'), s('test', 'Test', ['Water (10 ft head)', 'Air', 'Hydrostatic', 'Pneumatic']), n('pressure_psi', 'Pressure (psi)'), c('duration', 'Duration'), result(), h(c('witness', 'Witness / AHJ'))] },
  backflow: { label: 'Backflow Tests', cols: [c('device_id', 'Device / Location'), s('type', 'Type', ['RPZ', 'DCVA', 'PVB', 'SVB', 'DCDA', 'RPDA']), c('size', 'Size'), c('serial', 'Serial No.'), d('date', 'Date'),
    c('tester', 'Certified Tester'), c('readings', 'Readings (CV1 / CV2 / RV)'), result(), f('report', 'Test Report')] },
  disinfection: { label: 'Water Disinfection', cols: [c('system', 'System / Area'), d('date', 'Date'), c('method', 'Method (AWWA C651 / C652)'), n('initial_ppm', 'Initial Chlorine (ppm)'),
    n('residual_ppm', 'Residual after Contact (ppm)'), c('contact_time', 'Contact Time'), s('bacti', 'Bacteriological', ['Pending', 'Pass', 'Fail']), f('lab', 'Lab Results')] },
  medGas: { label: 'Medical Gas Verification', cols: [c('zone', 'Zone / Outlet Group'), s('gas', 'Gas', ['Oxygen', 'Medical air', 'Vacuum', 'Nitrous oxide', 'Nitrogen', 'Carbon dioxide', 'WAGD']), d('date', 'Date'),
    s('test', 'Test (NFPA 99)', ['Initial pressure', 'Cross-connection', 'Piping purge', 'Particulate', 'Purity', 'Final tie-in', 'Operational pressure', 'Alarm', 'Labeling']),
    c('reading', 'Reading'), c('verifier', 'Verifier (ASSE 6030)'), result(), f('report', 'Verifier Report')] },
  fuelGas: { label: 'Fuel Gas Tests', cols: [c('system', 'System / Area'), d('date', 'Date'), c('pressure_psi', 'Test Pressure (psi)'), c('duration', 'Duration'), s('medium', 'Medium', ['Air', 'Nitrogen']), result(), h(c('witness', 'Witness / AHJ'))] },
  ductLeakage: { label: 'Duct Leakage Tests', cols: [c('system', 'System / Section'), d('date', 'Date'), s('pressure_class', 'Pressure Class (in. w.c.)', ['1/2', '1', '2', '3', '4', '6', '10']), n('surface_sqft', 'Duct Surface (sq ft)'),
    n('allowable_cfm', 'Allowable Leakage (cfm)'), n('measured_cfm', 'Measured (cfm)'), result(), h(c('tester', 'Tester')), f('report', 'Test Report')] },
  hydronicTests: { label: 'Hydronic Piping Tests', cols: [c('test_id', 'Test ID'), d('date', 'Date'), s('system', 'System', ['Chilled water', 'Heating hot water', 'Condenser water', 'Glycol', 'Steam', 'Condensate']),
    c('area', 'Area'), n('pressure_psi', 'Test Pressure (psi)'), c('duration', 'Duration'), result(), h(c('witness', 'Witness'))] },
  refrigerant: { label: 'Refrigerant Piping', cols: [c('unit', 'Unit / Circuit'), d('date', 'Date'), s('refrigerant', 'Refrigerant', ['R-410A', 'R-454B', 'R-32', 'R-134a', 'R-513A', 'R-1234ze', 'Other']), n('pressure_test_psi', 'Nitrogen Test (psi)'),
    n('vacuum_microns', 'Evacuation (microns)'), c('decay', 'Decay Test'), n('charge_lbs', 'Charge (lb)'), result(), h(c('tech', 'EPA-certified Tech'))] },
  equipmentStartup: { label: 'Equipment Start-up', cols: [c('tag', 'Equipment Tag'), s('type', 'Type', ['AHU', 'RTU', 'Chiller', 'Boiler', 'Pump', 'Cooling tower', 'CRAH / CRAC', 'Fan', 'VAV / terminal', 'Water heater', 'Other']),
    d('date', 'Date'), c('manufacturer_rep', 'Manufacturer Rep'), s('checklist', 'Start-up Checklist', ['Complete', 'Incomplete']), result(['Started', 'Issues', 'Not started']), f('report', 'Start-up Report')] },
  tab: { label: 'Testing, Adjusting & Balancing', cols: [c('terminal', 'Terminal / Outlet'), c('system', 'System'), n('design_cfm', 'Design (cfm / gpm)'), n('measured_cfm', 'Measured'), n('percent', 'Percent of Design'),
    d('date', 'Date'), result(['Within tolerance', 'Out of tolerance']), h(c('balancer', 'Balancer (AABC / NEBB)'))] },
  controls: { label: 'Controls Point-to-Point', cols: [c('point', 'Point / Device'), c('controller', 'Controller'), s('point_type', 'Type', ['AI', 'AO', 'BI', 'BO', 'Network']), d('date', 'Date'),
    s('verified', 'Verified at Front End', ['Yes', 'No']), result(), notes()] },
  dampers: { label: 'Fire & Smoke Dampers', cols: [c('damper', 'Damper Tag'), c('location', 'Location'), s('type', 'Type', ['Fire', 'Smoke', 'Combination', 'Ceiling radiation']), d('date', 'Date'),
    s('access', 'Access Door & Label', ['OK', 'Deficient']), s('drop_test', 'Operational / Drop Test (NFPA 80 / 105)', ['Pass', 'Fail']), result(['Pass', 'Fail', 'Corrected']), by()] },
  insulation: { label: 'Insulation', cols: [c('system', 'System / Area'), d('date', 'Date'), c('material', 'Material'), n('thickness_in', 'Thickness (in)'), s('vapor_jacket', 'Vapor Jacket / Seal', ['OK', 'Deficient', 'N/A']), result(ACC), by()] },
  supports: { label: 'Hangers, Supports & Seismic', cols: [c('area', 'Area / System'), d('date', 'Date'), s('item', 'Item', ['Hanger spacing', 'Rod size', 'Seismic bracing', 'Anchors', 'Vibration isolation', 'Expansion / guides']), result(ACC), by(), photo()] },
}, {
  plumbingTests: 'DWV, storm and domestic water tests', backflow: 'Certified backflow assembly tests', disinfection: 'Chlorination, residuals and bacteriological results',
  medGas: 'NFPA 99 verification by zone and gas', fuelGas: 'Gas piping pressure tests', ductLeakage: 'SMACNA leakage tests against allowable', hydronicTests: 'Chilled, heating and condenser water tests',
  refrigerant: 'Pressure test, evacuation and charge', equipmentStartup: 'Manufacturer start-ups by tag', tab: 'Air and water balance against design',
  controls: 'BAS points verified end to end', dampers: 'Fire and smoke damper inspections', insulation: 'Pipe and duct insulation', supports: 'Hangers, bracing and isolation',
});

// =========================================================================
// POWER LINE & SUBSTATION QC - transmission, distribution, substations
// =========================================================================
build('utility_td_qc', 'Power Line & Substation QC', ['utilities', 'power_plants', 'renewables'], [
  { label: 'Setup', tabs: ['info', 'documents', 'contacts', 'permits', 'oneCalls', 'subcontractors', 'drawings'] },
  { label: 'Line Construction', tabs: ['structures', 'lineFoundations', 'anchors', 'stringing', 'splices', 'lineGrounding', 'clearances'] },
  { label: 'Substation', tabs: ['subFoundations', 'subGrounding', 'subEquipment', 'acceptanceTests', 'cableTerminations', 'energization'] },
  { label: 'Materials & Equipment', tabs: ['materials', 'equipment', 'calibrations'] },
  QA, FIELD(), CLOSE,
], (() => {
  const STR = c('structure', 'Structure No.', { type: 'select', optionsFrom: { module: 'structures', valueKey: 'structure_no' } });
  return {
    structures: { label: 'Structures', cols: [c('structure_no', 'Structure No.'), s('type', 'Type', ['Wood pole', 'Steel pole', 'Concrete pole', 'Lattice tower', 'H-frame', 'Monopole']), c('class_height', 'Class / Height'),
      c('framing', 'Framing Unit'), d('date', 'Date Set'), n('setting_depth_ft', 'Setting Depth (ft)'), s('plumb', 'Plumb / Rake', ['Within tolerance', 'Corrected', 'Out of tolerance']), h(c('backfill', 'Backfill / Compaction')),
      h(c('gps', 'GPS')), result(ACC), by(), photo()] },
    lineFoundations: { label: 'Line Foundations', cols: [STR, d('date', 'Date'), n('diameter_in', 'Diameter (in)'), n('depth_ft', 'Depth (ft)'), c('anchor_bolts', 'Anchor Bolts / Template'), n('concrete_cy', 'Concrete (CY)'),
      c('cylinders', 'Cylinder Set'), result(ACC), by()] },
    anchors: { label: 'Anchors & Guys', cols: [STR, d('date', 'Date'), s('anchor_type', 'Anchor Type', ['Screw / helix', 'Plate', 'Rock', 'Grouted', 'Log']), n('design_load_lbs', 'Design Load (lb)'),
      n('proof_load_lbs', 'Proof Test Load (lb)'), c('guy', 'Guy Wire / Hardware'), result(), by()] },
    stringing: { label: 'Stringing & Sagging', cols: [c('span', 'Span (from-to)'), c('phase', 'Phase / Wire'), c('conductor', 'Conductor'), c('reel_no', 'Reel No.'), d('date', 'Date'), n('temp_f', 'Conductor Temp (F)'),
      n('target_sag_ft', 'Target Sag (ft)'), n('measured_sag_ft', 'Measured Sag (ft)'), s('method', 'Method', ['Stopwatch', 'Transit / sight', 'Dynamometer', 'Laser']), result(), by()] },
    splices: { label: 'Splices & Dead-ends', cols: [c('location', 'Span / Structure'), c('phase', 'Phase'), s('type', 'Type', ['Full-tension splice', 'Dead-end', 'Jumper', 'Repair sleeve']), c('die', 'Die No.'),
      c('crimps', 'Crimps / Length'), n('resistance_micro_ohm', 'Resistance (micro-ohm)'), d('date', 'Date'), c('lineman', 'Installed By'), result(), photo()] },
    lineGrounding: { label: 'Line Grounding', cols: [STR, d('date', 'Date'), c('method', 'Method (rod, counterpoise)'), n('resistance_ohms', 'Resistance (ohms)'), n('required_ohms', 'Required (ohms)'),
      s('test_method', 'Test', ['Fall-of-potential', 'Clamp-on']), result(), by()] },
    clearances: { label: 'Clearances & ROW', cols: [c('location', 'Span / Location'), d('date', 'Date'), s('check', 'Check', ['Ground clearance', 'Crossing clearance', 'Vegetation', 'Building / structure', 'Phase spacing']),
      n('required_ft', 'Required (ft)'), n('measured_ft', 'Measured (ft)'), result(), by()] },
    subFoundations: { label: 'Substation Foundations', cols: [c('foundation', 'Foundation / Equipment'), d('date', 'Date'), c('anchor_bolts', 'Anchor Bolts / Layout'), n('concrete_cy', 'Concrete (CY)'), c('cylinders', 'Cylinder Set'),
      result(ACC), by()] },
    subGrounding: { label: 'Substation Grounding', cols: [c('item', 'Grid Section / Connection'), d('date', 'Date'), s('connection', 'Connection', ['Exothermic', 'Compression', 'Mechanical']), c('conductor', 'Conductor'),
      n('grid_resistance_ohms', 'Grid Resistance (ohms)'), c('test', 'Test (fall-of-potential, continuity)'), result(), by()] },
    subEquipment: { label: 'Equipment Installation', cols: [c('equipment', 'Equipment'), s('type', 'Type', ['Power transformer', 'Breaker', 'Disconnect switch', 'CT / PT', 'Surge arrester', 'Capacitor bank', 'Relay panel', 'Battery / charger', 'Switchgear']),
      c('serial', 'Serial No.'), d('date', 'Date'), s('setting', 'Set & Anchored', ['Yes', 'No']), s('bus', 'Bus / Connections Torqued', ['Yes', 'No']), result(ACC), by()] },
    acceptanceTests: { label: 'Acceptance Tests (NETA ATS)', cols: [c('equipment', 'Equipment'), d('date', 'Date'), s('test', 'Test', ['Insulation resistance', 'Turns ratio (TTR)', 'Winding resistance', 'Power factor / tan delta',
      'Contact resistance', 'Breaker timing', 'Hi-pot / VLF', 'Relay / protection', 'DGA / oil', 'CT / PT ratio & polarity', 'Battery capacity']), c('reading', 'Reading'), c('limit', 'Acceptance Limit'),
      c('test_company', 'Test Company'), result(), f('report', 'Test Report')] },
    cableTerminations: { label: 'Cable & Terminations', cols: [c('cable_id', 'Cable / Circuit'), c('voltage', 'Voltage'), d('date', 'Date'), c('termination', 'Termination / Kit'), c('installer', 'Certified Installer'),
      s('test', 'Test', ['VLF withstand', 'Tan delta', 'Insulation resistance', 'Partial discharge']), result(), f('report', 'Report')] },
    energization: { label: 'Switching & Energization', cols: [c('order_no', 'Switching Order No.'), d('date', 'Date'), c('equipment', 'Equipment / Circuit'), c('authorized_by', 'Authorized By'), c('performed_by', 'Performed By'),
      s('status', 'Status', ['Planned', 'Energized', 'Held', 'De-energized']), notes()] },
  };
})(), {
  structures: 'Poles and towers set: depth, plumb, framing', lineFoundations: 'Drilled piers and foundations for line structures', anchors: 'Anchor proof tests and guys',
  stringing: 'Sag checks by span against the sag chart', splices: 'Compression splices and dead-ends', lineGrounding: 'Structure ground resistance', clearances: 'Clearance and ROW checks',
  subFoundations: 'Equipment foundations', subGrounding: 'Grid connections and resistance', subEquipment: 'Equipment set, anchored and connected',
  acceptanceTests: 'Electrical acceptance testing by equipment', cableTerminations: 'MV / HV terminations and cable tests', energization: 'Switching orders and energization',
});

// =========================================================================
// GAS DISTRIBUTION QC - mains, services, meter sets, regulator stations
// =========================================================================
build('gas_distribution_qc', 'Gas Distribution QC', ['utilities', 'oil_gas_midstream'], [
  { label: 'Setup', tabs: ['info', 'documents', 'contacts', 'permits', 'oneCalls', 'subcontractors', 'drawings'] },
  { label: 'Installation', tabs: ['mains', 'services', 'fusionJoints', 'steelWelds', 'valves', 'meterSets', 'regulatorStations'] },
  { label: 'Testing', tabs: ['pressureTests', 'tracerWire', 'cpReadings', 'leakSurvey'] },
  { label: 'Compliance', tabs: ['oqQualifications', 'gasIn', 'retirements'] },
  { label: 'Materials & Equipment', tabs: ['materials', 'equipment', 'calibrations'] },
  QA, FIELD(), CLOSE,
], {
  mains: { label: 'Mains', cols: [c('segment', 'Segment / Work Order'), c('location', 'Street / Location'), c('size', 'Size'), s('material', 'Material', ['PE 2406', 'PE 4710', 'PA 12', 'Steel', 'Cast iron (replacement)']),
    c('sdr', 'SDR / Wall'), n('length_ft', 'Length (ft)'), n('cover_in', 'Depth of Cover (in)'), d('date', 'Date'), s('method', 'Method', ['Open cut', 'Directional bore', 'Plow', 'Insertion']),
    h(s('tracer', 'Tracer Wire', ['Installed', 'Missing'])), h(s('warning_tape', 'Warning Tape', ['Installed', 'N/A'])), result(ACC), by()] },
  services: { label: 'Service Lines', cols: [c('address', 'Address'), c('size', 'Size'), s('material', 'Material', ['PE', 'Steel', 'Copper']), n('length_ft', 'Length (ft)'), s('tap', 'Tap', ['Tapping tee', 'Electrofusion tee', 'Service saddle', 'Weld-o-let']),
    s('efv', 'Excess Flow Valve', ['Installed', 'Not required', 'Missing']), s('curb_valve', 'Curb Valve', ['Installed', 'N/A']), c('riser', 'Riser'), d('date', 'Date'), result(ACC), by()] },
  fusionJoints: { label: 'Fusion Joints', cols: [c('joint_no', 'Joint No.'), d('date', 'Date'), s('type', 'Type', ['Butt fusion', 'Electrofusion', 'Socket fusion', 'Saddle fusion']), c('size', 'Size'), c('operator', 'Operator'),
    c('oq_card', 'OQ Card No.'), h(c('machine', 'Machine / Processor')), h(n('heater_temp_f', 'Heater Temp (F)')), h(n('interfacial_psi', 'Interfacial Pressure (psi)')), h(c('cool_time', 'Cool Time')),
    h(c('bead', 'Bead Inspection')), result(), f('datalog', 'Data Logger File')] },
  steelWelds: { label: 'Steel Welds', cols: [c('weld_no', 'Weld No.'), d('date', 'Date'), c('size', 'Size'), c('welder', 'Welder'), c('wps', 'WPS'), s('vt', 'Visual', ['Accept', 'Reject']), s('nde', 'NDE', ['None required', 'RT', 'UT']), result(), by()] },
  valves: { label: 'Valves', cols: [c('valve_no', 'Valve No.'), c('location', 'Location'), c('size', 'Size'), s('type', 'Type', ['Ball', 'Plug', 'Gate', 'Curb / service']), d('date', 'Date'), s('operation', 'Operated / Accessible', ['Yes', 'No']),
    c('box', 'Valve Box / Key'), result(ACC)] },
  meterSets: { label: 'Meter Sets', cols: [c('address', 'Address'), c('meter_no', 'Meter No.'), c('regulator', 'Regulator'), n('set_pressure', 'Set Pressure'), n('lockup', 'Lock-up'), s('vent', 'Vent / Clearances', ['OK', 'Deficient']),
    d('date', 'Date'), result(), by()] },
  regulatorStations: { label: 'Regulator Stations', cols: [c('station_id', 'Station ID'), d('date', 'Date'), n('inlet_psig', 'Inlet (psig)'), n('outlet_psig', 'Outlet Set (psig)'), n('lockup_psig', 'Lock-up (psig)'),
    n('relief_set_psig', 'Relief Set (psig)'), c('monitor', 'Monitor / Overpressure Protection'), result(), by(), f('report', 'Inspection Report')] },
  tracerWire: { label: 'Tracer Wire Continuity', cols: [c('segment', 'Segment'), d('date', 'Date'), c('method', 'Method (locator, continuity)'), s('continuity', 'Continuity', ['Continuous', 'Break found']), c('repairs', 'Repairs'), result(), by()] },
  cpReadings: { label: 'Cathodic Protection', cols: [c('test_station', 'Test Station / Location'), d('date', 'Date'), n('pipe_to_soil_mv', 'Pipe-to-Soil (mV)'), s('criterion', 'Criterion', ['-850 mV on', '-850 mV off', '100 mV polarization']),
    c('anode', 'Anode / Rectifier'), result(), by()] },
  leakSurvey: { label: 'Leak Survey', cols: [c('area', 'Area / Segment'), d('date', 'Date'), s('method', 'Method', ['FI / CGI walking', 'Mobile', 'Bar-hole']), c('instrument', 'Instrument'), s('findings', 'Findings', ['No leaks', 'Grade 1', 'Grade 2', 'Grade 3']),
    c('repairs', 'Repairs'), result(), by()] },
  oqQualifications: { label: 'Operator Qualifications (OQ)', cols: [c('employee', 'Employee'), c('company', 'Company'), c('covered_task', 'Covered Task'), c('card_no', 'Card / Record No.'), d('qualified', 'Qualified'),
    d('expires', 'Expires'), c('evaluator', 'Evaluator'), s('status', 'Status', ['Current', 'Expired', 'Suspended']), f('record', 'Qualification Record')] },
  gasIn: { label: 'Tie-ins & Gas-in', cols: [c('segment', 'Segment / Tie-in'), d('date', 'Date'), s('activity', 'Activity', ['Tie-in', 'Purge', 'Gas-in', 'Squeeze-off', 'Stopple / bypass']), c('procedure', 'Procedure'),
    c('purge_reading', 'Purge Reading (% gas)'), c('supervised_by', 'Supervised By'), result(['Complete', 'Held', 'Aborted']), notes()] },
  retirements: { label: 'Abandonments & Retirements', cols: [c('segment', 'Segment / Service'), d('date', 'Date'), c('method', 'Method (cut, cap, purge, fill)'), c('location', 'Location'), s('mapped', 'Mapped / Records Updated', ['Yes', 'No']), result(['Complete', 'Pending'])] },
}, {
  mains: 'Main installation by segment', services: 'Service lines with EFVs, taps and risers', fusionJoints: 'Every fusion joint with its operator, OQ and data log',
  steelWelds: 'Steel welds on distribution', valves: 'Valve installation and accessibility', meterSets: 'Meter and regulator sets', regulatorStations: 'District regulator station checks',
  tracerWire: 'Locatability of plastic pipe', cpReadings: 'Cathodic protection on steel', leakSurvey: 'Post-construction leak survey', oqQualifications: 'Operator qualifications per 49 CFR 192 Subpart N',
  gasIn: 'Tie-ins, purging and gas-in', retirements: 'Abandoned mains and services',
});

// =========================================================================
// COMMISSIONING QC - data centers and mission critical (Cx levels 1-5)
// =========================================================================
build('commissioning_qc', 'Commissioning QC', ['data_centers', 'healthcare', 'pharma_life_sciences', 'power_plants', 'government'], [
  { label: 'Setup', tabs: ['info', 'documents', 'contacts', 'subcontractors', 'drawings', 'cxSystems'] },
  { label: 'Cx Levels', tabs: ['factoryWitness', 'deliveryInspections', 'prefunctional', 'functional', 'ist'] },
  { label: 'Testing', tabs: ['loadBank', 'thermography'] },
  { label: 'Issues & Handover', tabs: ['cxIssues', 'training'] },
  { label: 'Equipment', tabs: ['equipment', 'calibrations'] },
  QA, FIELD(), CLOSE,
], (() => {
  const SYS = c('system', 'System', { type: 'select', optionsFrom: { module: 'cxSystems', valueKey: 'system_id' } });
  return {
    cxSystems: { label: 'Systems Register', cols: [c('system_id', 'System ID'), c('name', 'System'), s('discipline', 'Discipline', ['Electrical', 'Mechanical', 'Controls / BMS / EPMS', 'Fire / life safety', 'Plumbing', 'IT / security']),
      s('cx_level', 'Cx Scope', ['L1-L5', 'L2-L4', 'L3-L4', 'L3 only']), c('owner_rep', 'Responsible'), s('status', 'Status', ['Not started', 'L1', 'L2', 'L3', 'L4', 'L5', 'Accepted'])] },
    factoryWitness: { label: 'L1 Factory Witness Tests', cols: [SYS, c('equipment', 'Equipment'), c('manufacturer', 'Manufacturer / Factory'), d('date', 'Date'), c('witnesses', 'Witnesses'), result(), ta('deviations', 'Deviations'), f('report', 'FWT Report')] },
    deliveryInspections: { label: 'L2 Delivery & Set', cols: [SYS, c('equipment', 'Equipment'), c('serial', 'Serial No.'), d('date', 'Date'), s('damage', 'Damage / Shipping Indicators', ['None', 'Damage noted']),
      s('set', 'Set & Anchored', ['Yes', 'No']), result(ACC), by(), photo()] },
    prefunctional: { label: 'L3 Pre-functional Checklists', cols: [SYS, c('equipment', 'Equipment / Tag'), c('checklist', 'Checklist'), n('percent_complete', 'Complete (%)'), d('date', 'Date'), c('contractor', 'Contractor'),
      result(['Complete', 'Complete with issues', 'Incomplete']), f('checklist_file', 'Signed Checklist')] },
    functional: { label: 'L4 Functional Tests', cols: [SYS, c('test_script', 'Test Script'), c('sequence', 'Sequence / Mode Tested'), d('date', 'Date'), c('cx_agent', 'Cx Agent'), result(['Pass', 'Fail', 'Pass with issues', 'Retest']),
      h(c('retest_of', 'Retest Of')), ta('findings', 'Findings'), f('report', 'Test Report')] },
    ist: { label: 'L5 Integrated Systems Tests', cols: [c('scenario', 'Scenario'), s('type', 'Type', ['Utility failure / generator start', 'UPS transfer', 'ATS / STS transfer', 'Cooling failover', 'Fire alarm / EPO', 'Black building', 'Pull-the-plug']),
      d('date', 'Date'), c('systems', 'Systems Involved'), result(['Pass', 'Fail', 'Pass with issues']), ta('observations', 'Observations'), f('report', 'IST Report')] },
    loadBank: { label: 'Load Bank Tests', cols: [c('equipment', 'Generator / UPS / Hall'), d('date', 'Date'), c('load_steps', 'Load Steps (kW)'), c('duration', 'Duration'), c('temps', 'Max Temps / Delta T'),
      c('voltage_freq', 'Voltage / Frequency Stability'), result(), f('data', 'Data Log')] },
    thermography: { label: 'Infrared Scans', cols: [c('equipment', 'Equipment / Panel'), d('date', 'Date'), n('load_pct', 'Load (%)'), n('delta_t_c', 'Delta T (C)'), s('severity', 'Severity (NETA)', ['None', 'Possible deficiency', 'Probable deficiency', 'Deficiency - repair as time permits', 'Major - repair immediately']),
      result(['No action', 'Corrected', 'Open']), f('image', 'Thermal Image')] },
    cxIssues: { label: 'Cx Issues Log', cols: [c('issue_no', 'Issue No.'), SYS, d('opened', 'Opened'), c('description', 'Description'), s('severity', 'Severity', ['Critical', 'High', 'Medium', 'Low']), c('responsible', 'Responsible'),
      s('status', 'Status', ['Open', 'Resolved - verify', 'Closed']), h(d('closed', 'Closed')), h(c('resolution', 'Resolution'))] },
    training: { label: 'Training & O&M', cols: [SYS, s('item', 'Item', ['Owner training', 'O&M manual', 'As-built drawings', 'Warranty', 'Spare parts', 'Systems manual']), d('date', 'Date'), c('attendees', 'Attendees / Recipient'),
      s('status', 'Status', ['Scheduled', 'Complete', 'Outstanding']), f('record', 'Sign-in / Transmittal')] },
  };
})(), {
  cxSystems: 'Every commissioned system and how far it has progressed', factoryWitness: 'Level 1 factory witness tests', deliveryInspections: 'Level 2 receipt, set and anchorage',
  prefunctional: 'Level 3 installation checklists', functional: 'Level 4 sequences and modes', ist: 'Level 5 integrated systems tests', loadBank: 'Generator and UPS load bank results',
  thermography: 'Infrared scans under load', cxIssues: 'Commissioning issues to closure', training: 'Owner training and handover documents',
});
