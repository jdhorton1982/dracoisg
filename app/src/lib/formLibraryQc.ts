// Draco's standard QC forms, one set per trade module. They are the defaults a
// new company works from on day one; a company that wants its own version
// customizes one in Creator, and its published version replaces the standard
// form on its projects (see availableForms in forms.ts).
//
// Conventions the form engine relies on:
//  - number fields with min / max are acceptance criteria (outside = Fail);
//    limits are only set where a code or the form itself fixes them, otherwise
//    the required value is a field of its own so each job enters its spec.
//  - passfail is a graded check; a required yesno answered "No" grades as Fail,
//    so yesno is only required where No really is a failure.
//  - hold_point must be released by someone other than the person who filled
//    the form; witness signatures may be a client or third party.

import type { FormDef, FormField } from './formLibrary';

const sig = (id: string, label: string, extra: Partial<FormField> = {}): FormField => ({ id, type: 'signature', label, required: true, ...extra });
const wit = (id: string, label: string): FormField => ({ id, type: 'signature', label, required: false, witness: true });
const pf = (id: string, label: string): FormField => ({ id, type: 'passfail', label, required: true });
const sec = (id: string, label: string): FormField => ({ id, type: 'section', label });
const t = (id: string, label: string, x: Partial<FormField> = {}): FormField => ({ id, type: 'text', label, width: 'half', ...x });
const n = (id: string, label: string, unit?: string, x: Partial<FormField> = {}): FormField => ({ id, type: 'number', label, unit, width: 'half', ...x });
const d = (id: string, label: string, x: Partial<FormField> = {}): FormField => ({ id, type: 'date', label, width: 'half', ...x });
const pick = (id: string, label: string, options: string[], x: Partial<FormField> = {}): FormField => ({ id, type: 'picklist', label, options, width: 'half', ...x });
const tbl = (id: string, label: string, columns: string[], x: Partial<FormField> = {}): FormField => ({ id, type: 'table', label, columns, ...x });
const area = (id: string, label: string, x: Partial<FormField> = {}): FormField => ({ id, type: 'textarea', label, ...x });
const photo = (id = 'photos', label = 'Photos'): FormField => ({ id, type: 'photo', label });
const checks = (p: string, items: string[]) => items.map((x, i) => pf(`${p}${i}`, x));
const remarks = (): FormField => area('remarks', 'Remarks / deviations');
const gauge = (): FormField[] => [t('gauge', 'Gauge / instrument serial no.', { required: true }), d('gauge_cal', 'Calibration due', { required: true })];
/** The usual QC sign-off: performed by, QC accepts, optional client witness. */
const signoff = (by = 'Inspected by', qc = 'QA/QC acceptance'): FormField[] => [sig('sig_by', by), sig('sig_qc', qc), wit('sig_client', 'Client / third-party witness')];

const F = (module: string, key: string, name: string, prefix: string, description: string, fields: FormField[]): FormDef =>
  ({ key: `${module}.${key}`, module, name, prefix, version: '1', description, fields });

// =============================================================== WELDING QC
const welding: FormDef[] = [
  F('welding_qc', 'fit_up', 'Fit-Up Inspection', 'FU', 'Joint geometry checked against the WPS before welding starts.', [
    { id: 'weld', type: 'weld_number', label: 'Weld no.', required: true, width: 'half' }, t('dwg', 'Drawing / iso / line no.', { required: true }),
    t('wps', 'WPS', { required: true }), t('fitter', 'Fitter'),
    pick('joint', 'Joint type', ['Butt', 'Socket', 'Branch / nozzle', 'Fillet', 'Other'], { required: true }),
    { id: 'heat1', type: 'heat_number', label: 'Heat no. — component 1', width: 'half' }, { id: 'heat2', type: 'heat_number', label: 'Heat no. — component 2', width: 'half' },
    sec('s_geo', 'Geometry'), n('bevel', 'Bevel angle', '°'), n('gap', 'Root gap', 'in'), n('land', 'Root face / land', 'in'), n('hilo', 'Hi-lo (internal misalignment)', 'in'),
    sec('s_chk', 'Checks'), ...checks('c', ['Bevel and adjacent surfaces clean, dry and free of coating', 'Tacks sound and acceptable', 'Alignment within WPS / code limits', 'Correct material and size per drawing', 'Preheat applied where required']),
    remarks(), sig('sig_by', 'Inspected by'), { id: 'hp_release', type: 'hold_point', label: 'Released to weld', required: true },
  ]),
  F('welding_qc', 'visual', 'Visual Weld Inspection', 'VT', 'Completed weld checked for profile and surface defects.', [
    { id: 'weld', type: 'weld_number', label: 'Weld no.', required: true, width: 'half' }, t('dwg', 'Drawing / iso / line no.', { required: true }),
    t('wps', 'WPS', { required: true }), t('welders', 'Welder stencil(s)', { required: true }), d('weld_date', 'Date welded'),
    pick('code', 'Acceptance code', ['ASME B31.3', 'ASME B31.1', 'ASME B31.4 / B31.8', 'API 1104', 'AWS D1.1', 'ASME VIII', 'Project spec']),
    sec('s_chk', 'Visual acceptance'), ...checks('c', ['No cracks', 'No surface porosity beyond limits', 'Undercut within limits', 'Reinforcement / crown height within limits',
      'Complete fusion and penetration (where visible)', 'No arc strikes or spatter left', 'Weld size / profile per drawing']),
    pick('nde', 'NDE required', ['None', 'RT', 'UT', 'MT', 'PT', 'RT + MT', 'Other']), remarks(), photo(), ...signoff(),
  ]),
  F('welding_qc', 'parameters', 'Welding Parameter Check', 'WP', 'Live welding variables checked against the WPS.', [
    { id: 'weld', type: 'weld_number', label: 'Weld no.', required: true, width: 'half' }, t('wps', 'WPS', { required: true }), t('welder', 'Welder stencil', { required: true }),
    pick('process', 'Process', ['SMAW', 'GTAW', 'GMAW', 'FCAW', 'SAW', 'GTAW / SMAW']), t('filler', 'Filler / electrode and lot'),
    tbl('passes', 'Pass readings', ['Pass', 'Amps', 'Volts', 'Travel speed (in/min)', 'Interpass temp (°F)', 'Within WPS']),
    n('preheat_min', 'Preheat minimum per WPS', '°F'), n('preheat', 'Preheat measured', '°F'), pf('in_range', 'All variables within the WPS ranges'),
    remarks(), sig('sig_by', 'Checked by'),
  ]),
  F('welding_qc', 'pressure_test', 'Pressure Test Record', 'PT', 'Hydrostatic or pneumatic test with readings and witness sign-off.', [
    t('test_id', 'Test package / ID', { required: true }), t('system', 'System / line no(s).', { required: true }),
    pick('type', 'Test type', ['Hydrostatic', 'Pneumatic', 'Hydro-pneumatic', 'Service / in-service leak'], { required: true }), pick('medium', 'Test medium', ['Water', 'Air', 'Nitrogen', 'Other']),
    n('design', 'Design pressure', 'psig'), n('test_min', 'Required test pressure', 'psig', { required: true }), n('test_max', 'Maximum allowed pressure', 'psig'),
    n('hold', 'Required hold time', 'min', { required: true }), n('elev', 'Gauge elevation vs. high point', 'ft'), ...gauge(),
    sec('s_bnd', 'Boundaries'), area('bounds', 'Isolation points, blinds, valves and spec breaks', { required: true }),
    ...checks('b', ['Relief valve / overpressure protection installed', 'Vents at high points, drains at low points', 'Instruments and in-line items not rated for test removed or isolated', 'Joints left exposed for inspection']),
    sec('s_log', 'Test log'), tbl('log', 'Readings', ['Time', 'Pressure (psig)', 'Ambient (°F)', 'Metal / water temp (°F)', 'By'], { required: true }),
    n('held', 'Actual hold time', 'min', { required: true }),
    pf('no_leaks', 'Held for the required time with no leaks and no unexplained pressure drop'), remarks(),
    sig('sig_by', 'Tested by'), sig('sig_qc', 'QA/QC witness'), wit('sig_client', 'Client / inspector witness'),
    { id: 'hp_rein', type: 'hold_point', label: 'Test released — system drained and reinstated', required: false },
  ]),
  F('welding_qc', 'pwht', 'Post Weld Heat Treatment Record', 'PWHT', 'Heat treatment cycle against the procedure.', [
    { id: 'weld', type: 'weld_number', label: 'Weld no(s).', required: true, width: 'half' }, t('proc', 'PWHT procedure', { required: true }),
    t('material', 'Material / P-No.'), n('thk', 'Thickness', 'in'), t('method', 'Method (resistance, induction, furnace)'), t('recorder', 'Recorder serial / chart no.'),
    sec('s_req', 'Procedure requirements'), n('soak_min', 'Soak temperature — minimum', '°F', { required: true }), n('soak_max', 'Soak temperature — maximum', '°F', { required: true }),
    n('soak_req', 'Required soak time', 'min', { required: true }), n('rate_max', 'Max heating / cooling rate above 600°F', '°F/hr', { required: true }),
    sec('s_act', 'Actual (from the chart)'), n('soak_low', 'Lowest soak reading', '°F', { required: true }), n('soak_high', 'Highest soak reading', '°F', { required: true }),
    n('soak_time', 'Actual soak time', 'min', { required: true }), n('rate_up', 'Heating rate above 600°F', '°F/hr'), n('rate_down', 'Cooling rate to 600°F', '°F/hr'),
    n('tcs', 'Thermocouples', undefined),
    pf('in_proc', 'Cycle within the procedure limits on every thermocouple'), pick('hardness', 'Hardness test after PWHT', ['Not required', 'Acceptable', 'Rejected']),
    remarks(), sig('sig_by', 'Heat treater'), sig('sig_qc', 'QA/QC review of chart'),
  ]),
  F('welding_qc', 'nde', 'NDE Report', 'NDE', 'Examination results by weld, against the acceptance code.', [
    pick('method', 'Method', ['RT', 'UT / PAUT', 'MT', 'PT', 'VT'], { required: true }), t('procedure', 'NDE procedure / rev', { required: true }),
    pick('code', 'Acceptance code', ['ASME B31.3', 'ASME B31.1', 'ASME B31.4 / B31.8', 'API 1104', 'AWS D1.1', 'ASME VIII', 'Project spec'], { required: true }),
    t('tech', 'Technician / level', { required: true }), t('cert', 'Technician cert no.'), t('equip', 'Source / equipment serial'), t('extent', 'Extent (100%, 10% random...)'),
    tbl('welds', 'Results', ['Weld no.', 'Size / thickness', 'Film / scan no.', 'Indications', 'Accept / reject'], { required: true }),
    pf('all_ok', 'All welds examined accepted (rejects listed for repair)'), remarks(),
    sig('sig_by', 'NDE technician'), sig('sig_lvl3', 'Level II / III review', { required: false }), sig('sig_qc', 'QA/QC review'),
  ]),
  F('welding_qc', 'mtr_review', 'Material Receiving & MTR Review', 'MRR', 'Pipe, fittings and flanges checked against the PO, spec and mill test report.', [
    t('po', 'PO / packing list', { required: true }), t('supplier', 'Supplier / mill'),
    tbl('items', 'Items received', ['Description / size / schedule', 'Spec / grade', 'Heat no.', 'Qty', 'MTR on file'], { required: true }),
    ...checks('c', ['Heat numbers on material match the MTRs', 'Chemistry and mechanical properties meet the specification', 'Markings legible (spec, grade, size, heat)',
      'No damage, pitting, dents or bevel damage', 'Coating / end caps intact where required', 'PMI performed where the spec requires it']),
    pick('dispo', 'Disposition', ['Accepted', 'Accepted with exceptions', 'Rejected', 'On hold'], { required: true }), remarks(), sig('sig_by', 'Received / reviewed by'),
  ]),
  F('welding_qc', 'repair', 'Weld Repair Record', 'WR', 'Defect, excavation, repair and re-examination.', [
    { id: 'weld', type: 'weld_number', label: 'Weld no.', required: true, width: 'half' }, n('rnum', 'Repair no. on this weld', undefined, { required: true }),
    t('report', 'NDE report that rejected it', { required: true }), pick('defect', 'Defect', ['Porosity', 'Slag', 'Lack of fusion', 'Incomplete penetration', 'Crack', 'Undercut', 'Burn-through', 'Other'], { required: true }),
    t('location', 'Location on weld (clock / distance)'), t('wps', 'Repair WPS'), t('welder', 'Repair welder'),
    pf('excavated', 'Defect fully removed — confirmed by MT/PT or visual before rewelding'), pick('re_nde', 'Re-examination', ['Accepted', 'Rejected — second repair', 'Cut out']),
    remarks(), sig('sig_by', 'QC inspector'),
  ]),
];

// ============================================================ ELECTRICAL QC
const electrical: FormDef[] = [
  F('electrical_qc', 'megger', 'Insulation Resistance Test', 'IR', 'Megger readings phase-to-ground and phase-to-phase.', [
    t('cable', 'Cable / equipment ID', { required: true }), t('from_to', 'From / to'), t('size', 'Size / conductors / rating'),
    n('voltage', 'Test voltage', 'V DC', { required: true }), t('duration', 'Duration'), ...gauge(),
    n('min_mohm', 'Minimum acceptable', 'MΩ', { required: true, help: 'From the spec or NETA ATS table for the cable rating.' }),
    tbl('readings', 'Readings (MΩ)', ['Pair', '30 s', '1 min', '10 min'], { required: true, help: 'A-G, B-G, C-G, A-B, B-C, C-A' }),
    n('ambient', 'Ambient', '°F'), n('rh', 'Humidity', '%'), n('pi', 'Polarization index (10 / 1 min)'),
    pf('meets', 'Every reading at or above the minimum acceptable'), remarks(), ...signoff('Tested by'),
  ]),
  F('electrical_qc', 'continuity', 'Continuity & Phasing Test', 'CT', 'Point-to-point continuity, ID and phase rotation.', [
    t('circuit', 'Circuit / cable ID', { required: true }), t('from_to', 'From / to'), ...gauge(),
    tbl('cores', 'Conductors', ['Conductor / core', 'Tag at A', 'Tag at B', 'Ohms', 'OK']),
    ...checks('c', ['Each conductor identified at both ends', 'Ground continuity verified', 'Phase rotation correct (A-B-C)', 'Shields grounded one end / per drawing']),
    remarks(), ...signoff('Tested by'),
  ]),
  F('electrical_qc', 'ground', 'Ground Resistance Test', 'GR', 'Grounding electrode / grid resistance.', [
    t('location', 'Ground rod / grid / location', { required: true }), pick('method', 'Method', ['Fall-of-potential (3-point)', 'Clamp-on', '4-point (soil resistivity)', 'Two-point']), ...gauge(),
    n('max_ohm', 'Maximum allowed', 'Ω', { required: true, help: 'NEC 250.53 is 25 Ω for a single rod; many specs require 5 Ω or less.' }),
    tbl('readings', 'Readings', ['Probe spacing / %', 'Ohms']), n('result_ohm', 'Measured resistance', 'Ω', { required: true }),
    pick('soil', 'Soil condition', ['Dry', 'Moist', 'Wet', 'Frozen']), pf('meets', 'Measured resistance at or below the maximum allowed'), remarks(), ...signoff('Tested by'),
  ]),
  F('electrical_qc', 'cable_pull', 'Cable Pulling Record', 'CPR', 'Pull tension and bend radius against the cable limits.', [
    t('cable', 'Cable ID(s)', { required: true }), t('from_to', 'From / to'), t('type', 'Type / size / insulation'), t('raceway', 'Raceway / tray'),
    n('length', 'Pull length', 'ft'), n('max_tension', 'Max allowable tension', 'lbf', { required: true }), n('tension', 'Max tension recorded', 'lbf', { required: true }),
    n('min_radius', 'Minimum bend radius', 'in'), t('lube', 'Pulling lubricant'), t('dyno', 'Dynamometer serial / cal due'),
    ...checks('c', ['Tension stayed below the maximum allowable', 'Bend radius respected at every pull point', 'Jacket inspected — no damage', 'Ends sealed and tagged']),
    remarks(), ...signoff('Pulled by'),
  ]),
  F('electrical_qc', 'termination', 'Termination & Torque Record', 'TQ', 'Lugs, connections and torque values.', [
    t('equip', 'Equipment / panel', { required: true }), t('cable', 'Cable(s)'), t('wrench', 'Torque wrench serial / cal due'),
    tbl('terms', 'Terminations', ['Terminal / lug', 'Size', 'Specified torque', 'Applied torque', 'Marked']),
    ...checks('c', ['Correct lug and die used, crimp inspected', 'No exposed conductor past the lug', 'Torque-striped / marked', 'Phasing and labeling per drawing', 'Bend radius respected']),
    remarks(), ...signoff('Terminated by'),
  ]),
  F('electrical_qc', 'loop_check', 'Instrument Loop Check', 'LC', 'Field device to control system, end to end.', [
    t('loop', 'Loop / tag no.', { required: true }), t('device', 'Device / transmitter'), t('range', 'Range / units'),
    pick('signal', 'Signal', ['4-20 mA', 'HART', 'Discrete', 'Fieldbus', 'Thermocouple / RTD', 'Other']), t('io', 'Controller / I/O address'),
    tbl('points', 'Injected vs. displayed', ['Input (%)', 'Injected', 'Displayed at DCS/PLC', 'Within tolerance']),
    ...checks('c', ['Wiring and terminations match the loop drawing', 'Alarms and trips annunciate at setpoint', 'Fail-safe action verified', 'Tag and nameplate correct']),
    remarks(), sig('sig_by', 'Instrument tech'), sig('sig_ops', 'Operations / controls witness', { required: false, witness: true }), sig('sig_qc', 'QA/QC acceptance'),
  ]),
  F('electrical_qc', 'pre_energization', 'Pre-Energization Checklist', 'PE', 'Equipment checked before power is applied.', [
    t('equip', 'Equipment / switchgear / panel', { required: true }), t('voltage', 'Voltage / rating'),
    ...checks('c', ['Installation complete, anchored and level', 'Interior cleaned, no debris or tools', 'Bus and connections torqued', 'Insulation resistance tests accepted',
      'Grounding complete and tested', 'Protective device settings applied and verified', 'Covers, barriers and labels installed', 'Arc flash labels posted', 'LOTO cleared and personnel notified']),
    remarks(), sig('sig_by', 'Electrical lead'), { id: 'hp_energize', type: 'hold_point', label: 'Released for energization', required: true },
  ]),
];

// ============================================================ MECHANICAL QC
const mechanical: FormDef[] = [
  F('mechanical_qc', 'alignment', 'Shaft Alignment Report', 'AL', 'As-found and as-left alignment against tolerance.', [
    t('tag', 'Equipment tag', { required: true }), pick('method', 'Method', ['Laser', 'Reverse dial', 'Rim and face', 'Straight edge']), t('instrument', 'Instrument / serial'),
    t('coupling', 'Coupling type'), n('rpm', 'Speed', 'rpm'), t('tol', 'Tolerance standard (OEM / spec)', { required: true }),
    n('tgt_v', 'Cold target offset — vertical', 'mils'), n('tgt_h', 'Cold target offset — horizontal', 'mils'),
    tbl('found', 'As found', ['Plane', 'Offset (mils)', 'Angularity (mils/in)']), tbl('left', 'As left', ['Plane', 'Offset (mils)', 'Angularity (mils/in)'], { required: true }),
    tbl('shims', 'Shims by foot', ['Foot', 'Added (mils)', 'Removed (mils)']), pf('softfoot', 'Soft foot checked and within tolerance'), pf('in_tol', 'As-left within tolerance'),
    remarks(), ...signoff('Aligned by'),
  ]),
  F('mechanical_qc', 'soft_foot', 'Soft Foot Check', 'SF', 'Each foot loosened and measured.', [
    t('tag', 'Equipment tag', { required: true }), n('max', 'Maximum allowed', 'mils', { help: 'Commonly 2 mils.' }),
    tbl('feet', 'Readings', ['Foot', 'As found (mils)', 'Correction', 'As left (mils)']), pf('ok', 'Every foot at or below the maximum'), remarks(), sig('sig_by', 'Checked by'),
  ]),
  F('mechanical_qc', 'grout', 'Grout Placement Record', 'GRT', 'Baseplate grouting: prep, product and placement.', [
    t('tag', 'Equipment / baseplate', { required: true }), t('product', 'Grout product and lot', { required: true }), pick('type', 'Type', ['Epoxy', 'Cementitious']),
    n('ambient', 'Ambient', '°F'), n('substrate', 'Foundation temperature', '°F'), n('grout_temp', 'Grout temperature', '°F'),
    ...checks('c', ['Concrete chipped to sound aggregate and clean', 'Forms sealed and waxed', 'Anchor bolt sleeves filled / packed', 'Placed from one side without air entrapment', 'Cubes / samples taken']),
    tbl('samples', 'Samples', ['Sample no.', 'Age', 'Strength (psi)']), remarks(), sig('sig_by', 'Placed by'), sig('sig_qc', 'QA/QC acceptance'),
  ]),
  F('mechanical_qc', 'bolt_torque', 'Bolt Torque / Flange Joint Record', 'BT', 'Bolting sequence, lubricant and final torque.', [
    t('joint', 'Joint / flange ID', { required: true }), t('size', 'Size / class'), t('gasket', 'Gasket type'), t('bolt', 'Bolt / stud material and size'),
    t('lube', 'Lubricant'), n('target', 'Target torque', 'ft-lb', { required: true }), t('tool', 'Tool serial / cal due'),
    tbl('passes', 'Passes', ['Pass', '% of target', 'Pattern', 'Done by']),
    ...checks('c', ['Flange faces inspected, no damage', 'Gasket correct and new', 'Cross pattern followed', 'Final check pass — no nut turns']),
    remarks(), ...signoff('Bolted by'),
  ]),
  F('mechanical_qc', 'vibration', 'Vibration Readings', 'VB', 'Run-in vibration against acceptance.', [
    t('tag', 'Equipment tag', { required: true }), n('rpm', 'Speed', 'rpm'), t('instrument', 'Analyzer / serial'),
    n('limit', 'Acceptance limit', 'in/s', { required: true, help: 'From OEM, API 610/611 or ISO 10816 for this class.' }),
    tbl('points', 'Readings (velocity)', ['Point', 'H (in/s)', 'V (in/s)', 'A (in/s)'], { required: true }),
    n('bearing_temp', 'Max bearing temperature', '°F'), pf('ok', 'All readings at or below the limit'), remarks(), ...signoff('Measured by'),
  ]),
  F('mechanical_qc', 'run_in', 'Equipment Run-In Test', 'RI', 'Mechanical run-in with operating parameters.', [
    t('tag', 'Equipment tag', { required: true }), t('duration', 'Run duration'), n('suction', 'Suction pressure', 'psig'), n('discharge', 'Discharge pressure', 'psig'),
    n('amps', 'Motor current', 'A'), n('flow', 'Flow', 'gpm'),
    ...checks('c', ['Rotation correct', 'No abnormal noise', 'Seals / packing not leaking beyond limits', 'Bearing temperatures stable', 'Vibration acceptable', 'Lubrication levels correct after run']),
    remarks(), ...signoff('Run by'),
  ]),
];

// ============================================================ TURNAROUND QC
const turnaround: FormDef[] = [
  F('turnaround_qc', 'blind', 'Blind List Entry / Removal', 'BL', 'Each blind installed and removed, verified.', [
    t('blind', 'Blind no.', { required: true }), t('location', 'Location / line', { required: true }), t('size', 'Size / rating'), pick('type', 'Type', ['Spectacle', 'Paddle', 'Spade', 'Skillet']),
    d('installed', 'Installed'), t('inst_by', 'Installed by'), d('removed', 'Removed'), t('rem_by', 'Removed by'),
    pf('gasket', 'Correct gaskets installed on reinstatement'), sig('sig_by', 'Blind coordinator'), { id: 'hp_verify', type: 'hold_point', label: 'Independent verification', required: false },
  ]),
  F('turnaround_qc', 'exchanger', 'Exchanger Closure & Hydrotest', 'EX', 'Bundle reinstalled, joints made up and tested.', [
    t('tag', 'Exchanger tag', { required: true }), t('side', 'Side tested (shell / tube)'),
    ...checks('c', ['Bundle inspected and accepted', 'Gasket seats inspected', 'New gaskets per spec', 'Bolting torqued in sequence']),
    n('test', 'Test pressure', 'psig', { required: true }), n('hold', 'Hold time', 'min'), ...gauge(),
    tbl('log', 'Readings', ['Time', 'Pressure', 'By']), pf('tight', 'No leaks at the tube sheet, channel or shell joints'), remarks(), ...signoff('Tested by'),
  ]),
  F('turnaround_qc', 'vessel_entry', 'Vessel Internal Inspection', 'VI', 'Internal condition found during the outage.', [
    t('tag', 'Vessel tag', { required: true }), pick('reason', 'Reason', ['Planned inspection', 'Repair', 'Cleaning verification', 'Final close-out']),
    tbl('findings', 'Findings', ['Location', 'Condition', 'Measurement', 'Action']),
    ...checks('c', ['Internals installed and secured', 'Trays / packing correct', 'Free of debris, tools and rags', 'Nozzles clear']), photo(), remarks(),
    sig('sig_by', 'Inspector'), { id: 'hp_close', type: 'hold_point', label: 'Final inspection — cleared to box up', required: true },
  ]),
  F('turnaround_qc', 'thickness', 'Thickness Reading Record', 'UT', 'UT thickness against retirement thickness.', [
    t('item', 'Equipment / line / CML', { required: true }), n('nominal', 'Nominal thickness', 'in'), n('tmin', 'Retirement thickness (t-min)', 'in', { required: true }), ...gauge(),
    tbl('readings', 'Readings', ['TML', 'Reading (in)', 'Previous (in)']), pf('above', 'Every reading above t-min'), remarks(), sig('sig_by', 'UT technician'),
  ]),
  F('turnaround_qc', 'relief_valve', 'Relief Valve Test', 'RV', 'Set pressure, seat tightness and reseal.', [
    t('tag', 'PSV tag', { required: true }), t('serial', 'Serial no.'), n('set', 'Set pressure', 'psig', { required: true }),
    n('pop', 'Pop pressure (as found)', 'psig'), n('pop_left', 'Pop pressure (as left)', 'psig', { required: true }),
    pf('seat', 'Seat tight at 90% of set'), pf('sealed', 'Sealed and tagged'), remarks(), sig('sig_by', 'Valve shop'), sig('sig_qc', 'QA/QC acceptance'),
  ]),
  F('turnaround_qc', 'mech_completion', 'Mechanical Completion', 'MC', 'System walk-down before return to operations.', [
    t('system', 'System / package', { required: true }),
    ...checks('c', ['All work orders closed', 'All blinds removed per blind list', 'Pressure tests accepted', 'Insulation and coating reinstated', 'Scaffolding removed', 'Housekeeping complete', 'Punch A items closed']),
    tbl('punch', 'Outstanding punch (B items)', ['Item', 'Responsible', 'Due']), remarks(),
    sig('sig_by', 'Contractor'), sig('sig_qc', 'QA/QC'), { id: 'hp_ops', type: 'hold_point', label: 'Accepted by operations', required: true },
  ]),
];

// ================================================================ SHOP QC
const shop: FormDef[] = [
  F('shop_qc', 'traveler', 'Shop Traveler', 'TR', 'Inspection and hold points through fabrication.', [
    t('item', 'Item / spool no.', { required: true }), t('dwg', 'Drawing / rev'), t('customer', 'Customer / PO'),
    tbl('steps', 'Operations', ['Step', 'Operation', 'Done by / date', 'QC accept / date']),
    ...checks('c', ['Material verified against MTR', 'Fit-up accepted', 'Welding complete, VT accepted', 'NDE complete and accepted', 'Pressure test accepted', 'Dimensional check accepted']),
    sig('sig_qc', 'Shop QC'), { id: 'hp_ai', type: 'hold_point', label: 'Authorized Inspector / customer hold point', required: false },
  ]),
  F('shop_qc', 'receiving', 'Material Receiving Inspection', 'MR', 'Incoming material against PO and MTR.', [
    t('po', 'PO / packing list', { required: true }), t('supplier', 'Supplier'), { id: 'heat', type: 'heat_number', label: 'Heat no.', required: true, width: 'half' },
    t('desc', 'Description / spec / grade', { required: true }), n('qty', 'Quantity'),
    ...checks('c', ['MTR received and matches heat marking', 'Chemistry and mechanicals meet spec', 'Markings legible and correct', 'No visible damage', 'Dimensions within tolerance']),
    pick('dispo', 'Disposition', ['Accepted', 'Rejected', 'On hold']), remarks(), sig('sig_by', 'Received by'),
  ]),
  F('shop_qc', 'dimensional', 'Final Dimensional Inspection', 'DI', 'Finished item against the drawing.', [
    t('item', 'Item / spool no.', { required: true }), t('dwg', 'Drawing / rev'), t('tol', 'Tolerance standard'),
    tbl('dims', 'Dimensions', ['Feature', 'Drawing', 'Measured', 'OK']),
    ...checks('c', ['Flange bolt holes straddle centerline', 'Face-to-face and orientation correct', 'Branches and nozzles located per drawing', 'Marking and tagging complete']),
    remarks(), ...signoff('Inspected by'),
  ]),
  F('shop_qc', 'nameplate', 'Nameplate & Stamping Record', 'NP', 'Nameplate data verified before stamping.', [
    t('item', 'Item / serial / NB no.', { required: true }), t('mawp', 'MAWP / MDMT'), t('code', 'Code / stamp'),
    ...checks('c', ['Data matches the data report', 'Hydrotest accepted before stamping', 'Rubbing taken']), photo('rubbing', 'Nameplate rubbing / photo'),
    sig('sig_qc', 'Shop QC'), { id: 'hp_ai', type: 'hold_point', label: 'Authorized Inspector', required: true },
  ]),
];

// ================================================================ CIVIL QC
const civil: FormDef[] = [
  F('civil_qc', 'density', 'Field Density Test Report', 'FD', 'In-place compaction against the proctor and spec.', [
    t('location', 'Location / station / grid', { required: true }), t('lift', 'Lift / elevation'), t('material', 'Material'),
    t('proctor', 'Proctor no.', { required: true }), n('mdd', 'Max dry density', 'pcf', { required: true }), n('omc', 'Optimum moisture', '%'),
    n('req', 'Required compaction', '%', { required: true }), pick('method', 'Method', ['Nuclear gauge (ASTM D6938)', 'Sand cone (ASTM D1556)', 'Drive cylinder']), ...gauge(),
    tbl('tests', 'Tests', ['Test no.', 'Location', 'Wet density (pcf)', 'Moisture (%)', 'Dry density (pcf)', 'Compaction (%)', 'Pass / fail'], { required: true }),
    pf('meets', 'Every test at or above the required compaction'), remarks(), sig('sig_by', 'Technician'), sig('sig_qc', 'QA/QC review'),
  ]),
  F('civil_qc', 'pre_pour', 'Pre-Pour Inspection', 'PP', 'Forms, steel and embeds checked before concrete.', [
    t('pour', 'Pour ID', { required: true }), t('element', 'Element / location / grid', { required: true }), t('dwg', 'Drawing(s) / rev'), n('cy', 'Planned volume', 'CY'),
    sec('s_c', 'Checks'), ...checks('c', ['Subgrade / bearing approved and proof rolled', 'Vapor retarder lapped and taped', 'Forms true, braced and clean', 'Reinforcing size, spacing and laps per drawing',
      'Clear cover / chairs correct', 'Embeds, anchor bolts and sleeves set and verified', 'Joints and waterstops in place', 'Pump, vibrators and weather protection ready']),
    remarks(), photo(), sig('sig_by', 'Contractor'), wit('sig_eor', 'Engineer / special inspector'), { id: 'hp_pour', type: 'hold_point', label: 'Released to pour', required: true },
  ]),
  F('civil_qc', 'placement', 'Concrete Placement Report', 'CP', 'Delivery tickets, field tests and cylinders.', [
    t('pour', 'Pour ID', { required: true }), t('mix', 'Mix design', { required: true }), n('fc', "Specified f'c", 'psi'), n('cy', 'Volume placed', 'CY'),
    n('ambient', 'Ambient', '°F'), t('weather', 'Weather'),
    tbl('trucks', 'Trucks and field tests', ['Ticket no.', 'Batch time', 'Slump (in)', 'Air (%)', 'Concrete temp (°F)', 'Water added (gal)', 'Cylinders'], { required: true }),
    n('slump_max', 'Max allowed slump', 'in'), n('temp_max', 'Max concrete temperature', '°F'),
    ...checks('c', ['Batch-to-discharge time within spec', 'Consolidated by vibration', 'Finish per spec', 'Curing started']), remarks(), ...signoff('Field technician'),
  ]),
  F('civil_qc', 'proof_roll', 'Proof Roll Report', 'PR', 'Subgrade proof roll and corrections.', [
    t('area', 'Area / station limits', { required: true }), t('equip', 'Equipment and load'),
    pick('obs', 'Observation', ['No deflection', 'Minor deflection', 'Pumping / rutting'], { required: true }),
    tbl('soft', 'Soft areas', ['Location', 'Size', 'Correction']), pf('ok', 'Subgrade accepted after corrections'), photo(), remarks(), ...signoff(),
  ]),
  F('civil_qc', 'utility_test', 'Underground Utility Test', 'UTT', 'Pressure, air, mandrel, vacuum or CCTV test by run.', [
    t('run', 'Run / segment (from - to)', { required: true }), pick('system', 'System', ['Water', 'Sanitary', 'Storm', 'Force main', 'Fire line'], { required: true }),
    pick('test', 'Test', ['Hydrostatic (AWWA C600 / C605)', 'Low-pressure air', 'Mandrel deflection', 'Manhole vacuum', 'CCTV', 'Bacteriological'], { required: true }),
    n('pressure', 'Test pressure', 'psi'), t('duration', 'Duration'), n('allow', 'Allowable leakage / drop'), n('measured', 'Measured leakage / drop'),
    pf('meets', 'Measured within allowable'), remarks(), sig('sig_by', 'Tested by'), wit('sig_city', 'Utility / city inspector'),
  ]),
  F('civil_qc', 'asphalt', 'Asphalt Paving Report', 'AP', 'Placement, temperatures and density.', [
    t('location', 'Location / station limits', { required: true }), t('jmf', 'JMF / mix', { required: true }), t('lift', 'Lift'), n('tons', 'Tons placed', 'tons'),
    n('ambient', 'Ambient', '°F'), n('mat_min', 'Min mat temperature', '°F'),
    tbl('temps', 'Mat temperatures and thickness', ['Time', 'Station', 'Mat temp (°F)', 'Thickness (in)']),
    tbl('density', 'Density', ['Test / core', 'Station', '% Gmm', 'Pass / fail']), n('req_density', 'Required density', '% Gmm'),
    ...checks('c', ['Tack coat applied at specified rate', 'Joints compacted and sealed', 'Smoothness checked']), remarks(), ...signoff(),
  ]),
];

// ============================================================== BUILDING QC
const building: FormDef[] = [
  F('building_qc', 'firestop', 'Firestopping Inspection', 'FS', 'Penetrations and joints against their listed systems.', [
    t('area', 'Area / level / room', { required: true }), t('installer', 'Installer'),
    tbl('items', 'Penetrations and joints', ['ID', 'Wall / floor rating', 'Listed system (UL)', 'Penetrant', 'Accept / reject'], { required: true }),
    ...checks('c', ['Each system matches its listing (annular space, depth, sealant)', 'Labels / identification installed where required', 'Damaged / missing firestopping repaired']),
    photo(), remarks(), sig('sig_by', 'Inspector'), wit('sig_ahj', 'AHJ / third-party inspector'),
  ]),
  F('building_qc', 'above_ceiling', 'Above-Ceiling Inspection', 'AC', 'All trades complete before the ceiling closes.', [
    t('area', 'Area / room', { required: true }),
    ...checks('c', ['Ductwork, piping and conduit complete and supported', 'Seismic bracing installed', 'Firestopping complete', 'Fire / smoke dampers accessible with access doors',
      'Valves and equipment accessible', 'Labels and valve tags installed', 'Sprinkler heads at correct height, no obstructions', 'Insulation complete']),
    tbl('defs', 'Deficiencies', ['Item', 'Trade', 'Corrected']), photo(), remarks(),
    sig('sig_by', 'Inspector'), { id: 'hp_close', type: 'hold_point', label: 'Released to install ceiling', required: true },
  ]),
  F('building_qc', 'wall_closein', 'Wall Close-In Inspection', 'WC', 'In-wall work verified before board.', [
    t('area', 'Area / room / wall', { required: true }), t('rating', 'Wall type / rating'),
    ...checks('c', ['Framing, blocking and backing complete', 'Plumbing tested and supported', 'Electrical / low voltage rough complete', 'Insulation / sound batt installed', 'Fire-rated wall continuous to deck']),
    photo(), remarks(), sig('sig_by', 'Inspector'), { id: 'hp_close', type: 'hold_point', label: 'Released to close', required: true },
  ]),
  F('building_qc', 'bolting', 'Structural Bolting Inspection', 'SB', 'High-strength bolting and pretension verification.', [
    t('area', 'Area / grid / level', { required: true }), t('bolt', 'Bolt (ASTM / diameter)'), pick('joint', 'Joint type', ['Snug-tight', 'Pretensioned', 'Slip-critical']),
    pick('method', 'Pretension method', ['Turn-of-nut', 'Calibrated wrench', 'Twist-off (TC)', 'DTI']), t('verification', 'Pre-installation verification (Skidmore) result'),
    tbl('conns', 'Connections inspected', ['Connection', 'Bolts', 'Accept / reject'], { required: true }), pf('ok', 'Connections accepted'), remarks(), ...signoff(),
  ]),
  F('building_qc', 'roofing', 'Roofing Inspection', 'RF', 'Roof system checked through manufacturer final.', [
    t('area', 'Roof area', { required: true }), pick('system', 'System', ['TPO', 'PVC', 'EPDM', 'Modified bitumen', 'BUR', 'Metal', 'Shingle']),
    pick('stage', 'Stage', ['Deck / substrate', 'Insulation and attachment', 'Membrane and seams', 'Flashings and penetrations', 'Flood test', 'Manufacturer final']),
    ...checks('c', ['Attachment pattern meets uplift requirement', 'Seams probed / tested', 'Flashings terminated and sealed', 'Drains and scuppers clear']),
    photo(), remarks(), ...signoff(),
  ]),
  F('building_qc', 'special_inspection', 'Special Inspection Daily Report', 'SI', 'IBC Chapter 17 special inspection record.', [
    pick('type', 'Inspection type', ['Concrete', 'Reinforcing steel', 'Structural steel - welding', 'Structural steel - bolting', 'Masonry', 'Soils', 'SFRM', 'Anchors'], { required: true }),
    t('area', 'Area / grid / level', { required: true }), area('work', 'Work observed', { required: true }),
    tbl('ncs', 'Discrepancies', ['Item', 'Reference', 'Resolution']), pf('conforms', 'Work observed conforms to the approved documents'),
    photo(), remarks(), sig('sig_by', 'Special inspector'),
  ]),
];

// =========================================================== RESIDENTIAL QC
const residential: FormDef[] = [
  F('residential_qc', 'pre_pour', 'Foundation Pre-Pour Checklist', 'FP', 'Slab or foundation checked before the pour.', [
    t('lot', 'Lot / address', { required: true }), t('plan', 'Plan / elevation'),
    ...checks('c', ['Form survey within tolerance', 'Plumbing ground test passed', 'Vapor barrier lapped and taped', 'Beams / grade beams correct depth', 'Rebar / cables placed and chaired', 'Hold-downs and anchors set', 'City inspection approved']),
    photo(), remarks(), sig('sig_by', 'Superintendent'), { id: 'hp_pour', type: 'hold_point', label: 'Released to pour', required: true },
  ]),
  F('residential_qc', 'framing', 'Framing Walk', 'FW', 'Frame checked before mechanical rough-ins.', [
    t('lot', 'Lot / address', { required: true }),
    ...checks('c', ['Walls plumb, straight and per plan', 'Headers and beams per plan', 'Hold-downs, straps and anchors installed', 'Shear wall nailing per schedule', 'Trusses braced per layout', 'Fire blocking / draft stopping', 'Windows and doors set correctly']),
    tbl('defs', 'Corrections', ['Item', 'Location', 'Trade', 'Corrected']), photo(), remarks(), sig('sig_by', 'Superintendent'),
  ]),
  F('residential_qc', 'pre_drywall', 'Pre-Drywall Inspection', 'PD', 'Everything in the walls verified before board.', [
    t('lot', 'Lot / address', { required: true }),
    ...checks('c', ['Plumbing top-out passed', 'Electrical rough passed', 'HVAC rough passed', 'Insulation installed (grade I/II)', 'Air sealing complete', 'Blocking for fixtures and cabinets', 'City insulation / framing inspections passed']),
    photo(), remarks(), sig('sig_by', 'Superintendent'), { id: 'hp_board', type: 'hold_point', label: 'Released for drywall', required: true },
  ]),
  F('residential_qc', 'quality_walk', 'Final Quality Walk', 'QW', 'Home walked before the homeowner orientation.', [
    t('lot', 'Lot / address', { required: true }),
    ...checks('c', ['Paint and drywall finish acceptable', 'Flooring complete, no damage', 'Cabinets, counters and hardware', 'Doors operate and latch', 'Plumbing fixtures tested, no leaks', 'All lights, outlets and GFCI/AFCI tested',
      'HVAC operating, thermostat set', 'Appliances operating', 'Exterior, grading and drainage', 'Home cleaned']),
    tbl('punch', 'Punch items', ['Item', 'Room', 'Trade', 'Done']), remarks(), sig('sig_by', 'Superintendent'),
  ]),
  F('residential_qc', 'orientation', 'Homeowner Orientation', 'HO', 'Walk-through with the buyer and items noted.', [
    t('lot', 'Lot / address', { required: true }), t('buyer', 'Homeowner(s)', { required: true }),
    ...checks('c', ['Shutoffs located: water, gas, electric', 'HVAC filter and thermostat explained', 'Warranty process explained', 'Manuals and warranties handed over']),
    tbl('items', 'Items noted', ['Item', 'Room', 'Due']), sig('sig_by', 'Builder representative'), sig('sig_buyer', 'Homeowner', { witness: true }),
  ]),
];

// ======================================================== HVAC & PLUMBING QC
const hvac: FormDef[] = [
  F('hvac_plumbing_qc', 'plumbing_test', 'Plumbing Pressure Test', 'PL', 'DWV, storm or domestic water test.', [
    t('system', 'System / area / riser', { required: true }), pick('test', 'Test', ['Water - 10 ft head', 'Air - 5 psi', 'Hydrostatic', 'Pneumatic'], { required: true }),
    n('pressure', 'Test pressure', 'psi'), n('hold', 'Hold time', 'min', { required: true }), ...gauge(),
    tbl('log', 'Readings', ['Time', 'Pressure / level', 'By']), pf('no_drop', 'No drop and no leaks for the hold time'), remarks(), sig('sig_by', 'Plumber'), wit('sig_ahj', 'AHJ inspector'),
  ]),
  F('hvac_plumbing_qc', 'duct_leakage', 'Duct Leakage Test', 'DL', 'SMACNA leakage test against allowable.', [
    t('system', 'System / section', { required: true }), pick('class', 'Pressure class (in. w.c.)', ['1/2', '1', '2', '3', '4', '6', '10']),
    n('test_p', 'Test pressure', 'in. w.c.'), n('area', 'Duct surface area', 'sq ft'), n('allowable', 'Allowable leakage', 'cfm', { required: true }),
    n('measured', 'Measured leakage', 'cfm', { required: true }), t('rig', 'Test rig / orifice serial'),
    pf('meets', 'Measured leakage at or below allowable'), remarks(), ...signoff('Tested by'),
  ]),
  F('hvac_plumbing_qc', 'refrigerant', 'Refrigerant Pressure & Evacuation', 'RE', 'Nitrogen test, evacuation and charge.', [
    t('unit', 'Unit / circuit', { required: true }), t('refrigerant', 'Refrigerant'),
    n('n2', 'Nitrogen test pressure', 'psig', { required: true }), t('n2_hold', 'Nitrogen hold'), n('vacuum', 'Evacuation level', 'microns', { max: 500, required: true }),
    n('decay', 'Decay after isolation (10 min)', 'microns'), n('charge', 'Charge added', 'lb'), t('tech', 'EPA-certified technician / cert no.'),
    pf('tight', 'Held nitrogen pressure with no drop'), remarks(), sig('sig_by', 'Technician'),
  ]),
  F('hvac_plumbing_qc', 'startup', 'Equipment Start-Up Checklist', 'SU', 'Pre-start and start-up of HVAC equipment.', [
    t('tag', 'Equipment tag', { required: true }), pick('type', 'Type', ['AHU', 'RTU', 'Chiller', 'Boiler', 'Pump', 'Fan', 'Cooling tower', 'CRAH / CRAC', 'Other']), t('rep', 'Manufacturer rep'),
    sec('s_pre', 'Pre-start'), ...checks('p', ['Set, anchored and isolated', 'Piping and ductwork connected', 'Power and controls terminated', 'Rotation checked', 'Filters installed', 'Belts / couplings aligned']),
    sec('s_run', 'Running'), n('volts', 'Voltage', 'V'), n('amps', 'Running amps', 'A'), n('fla', 'Nameplate FLA', 'A'),
    pf('run_ok', 'Operating without alarms, abnormal noise or vibration'), remarks(), ...signoff('Started by'),
  ]),
  F('hvac_plumbing_qc', 'med_gas', 'Medical Gas Verification', 'MG', 'NFPA 99 verification by zone.', [
    t('zone', 'Zone / outlets', { required: true }), pick('gas', 'Gas', ['Oxygen', 'Medical air', 'Vacuum', 'Nitrous oxide', 'Nitrogen', 'CO2', 'WAGD'], { required: true }),
    ...checks('c', ['Initial pressure test', 'Cross-connection test', 'Piping purge test', 'Particulate test', 'Purity test', 'Final tie-in test', 'Operational pressure', 'Alarms', 'Labeling and valve identification']),
    t('verifier', 'Verifier (ASSE 6030) and cert no.', { required: true }), remarks(), sig('sig_by', 'Med gas verifier'), sig('sig_qc', 'QA/QC acceptance'),
  ]),
  F('hvac_plumbing_qc', 'backflow', 'Backflow Assembly Test', 'BF', 'Certified test of a backflow assembly.', [
    t('location', 'Location', { required: true }), pick('type', 'Type', ['RPZ', 'DCVA', 'PVB', 'SVB', 'DCDA', 'RPDA'], { required: true }), t('serial', 'Serial / size'),
    n('cv1', 'Check valve 1', 'psid'), n('cv2', 'Check valve 2', 'psid'), n('rv', 'Relief valve opening', 'psid'),
    t('tester', 'Certified tester / cert no.', { required: true }), ...gauge(), pf('passed', 'Assembly passed'), sig('sig_by', 'Tester'),
  ]),
];

// ================================================= POWER LINE & SUBSTATION QC
const utilityTd: FormDef[] = [
  F('utility_td_qc', 'structure', 'Structure Setting Inspection', 'ST', 'Pole or tower set, framed and backfilled.', [
    t('structure', 'Structure no.', { required: true }), pick('type', 'Type', ['Wood pole', 'Steel pole', 'Concrete pole', 'Lattice tower', 'H-frame']), t('class', 'Class / height'),
    n('depth', 'Setting depth', 'ft'), n('depth_req', 'Required depth', 'ft', { required: true }), t('framing', 'Framing unit'),
    ...checks('c', ['Plumb / rake within tolerance', 'Backfill compacted in lifts', 'Framing and hardware per unit', 'Grounding installed', 'Guys and anchors installed']),
    photo(), remarks(), ...signoff(),
  ]),
  F('utility_td_qc', 'sag', 'Stringing & Sag Report', 'SG', 'Sag measured against the sag chart.', [
    t('span', 'Span (structure to structure)', { required: true }), t('conductor', 'Conductor'), t('reel', 'Reel no.'),
    pick('method', 'Method', ['Stopwatch (return wave)', 'Transit / sight', 'Dynamometer', 'Laser']),
    tbl('phases', 'Phases', ['Phase / wire', 'Conductor temp (°F)', 'Chart sag (ft)', 'Measured sag (ft)', 'OK'], { required: true }),
    pf('ok', 'All phases within tolerance of the chart'), remarks(), ...signoff('Measured by'),
  ]),
  F('utility_td_qc', 'splice', 'Compression Splice / Dead-End Record', 'CS', 'Each compression fitting, die and measurement.', [
    t('location', 'Span / structure', { required: true }), t('conductor', 'Conductor'),
    tbl('fittings', 'Fittings', ['Phase', 'Type', 'Die no.', 'Crimps', 'Length after (in)', 'Installer'], { required: true }),
    ...checks('c', ['Conductor cleaned and inhibitor applied', 'Correct die and fitting', 'Flats measured across with go/no-go']), remarks(), ...signoff('Installed by'),
  ]),
  F('utility_td_qc', 'neta', 'Electrical Acceptance Test (NETA ATS)', 'AT', 'Acceptance testing of substation equipment.', [
    t('equipment', 'Equipment', { required: true }), pick('type', 'Type', ['Power transformer', 'Breaker', 'Disconnect switch', 'CT / PT', 'Relay', 'Battery', 'Cable', 'Switchgear'], { required: true }),
    t('serial', 'Serial no.'), t('company', 'Test company'), ...gauge(),
    tbl('tests', 'Tests', ['Test', 'Reading', 'Acceptance limit', 'Pass / fail'], { required: true }),
    pf('ok', 'All tests within acceptance limits'), remarks(), ...signoff('Tested by'),
  ]),
  F('utility_td_qc', 'energization', 'Switching / Energization Checklist', 'EN', 'Readiness and switching order before energizing.', [
    t('order', 'Switching order no.', { required: true }), t('equipment', 'Equipment / circuit', { required: true }),
    ...checks('c', ['Acceptance tests complete and reviewed', 'Protection settings applied and verified', 'Grounds removed and counted', 'Personnel clear and notified', 'Utility / control center authorization received']),
    remarks(), sig('sig_by', 'Switchman'), { id: 'hp_energize', type: 'hold_point', label: 'Authorized to energize', required: true },
  ]),
];

// ========================================================= GAS DISTRIBUTION QC
const gasDist: FormDef[] = [
  F('gas_distribution_qc', 'fusion', 'Fusion Joint Inspection', 'FJ', 'PE fusion joint with operator qualification.', [
    t('joint', 'Joint no.', { required: true }), pick('type', 'Type', ['Butt fusion', 'Electrofusion', 'Socket fusion', 'Saddle fusion'], { required: true }), t('size', 'Size / SDR'),
    t('operator', 'Operator', { required: true }), t('oq', 'OQ card / covered task', { required: true }), d('oq_exp', 'OQ expires'), t('machine', 'Machine / processor serial'),
    n('heater', 'Heater temperature', '°F'), n('interfacial', 'Interfacial pressure', 'psi'), t('cool', 'Cool time'),
    ...checks('c', ['Pipe faced, cleaned and aligned', 'Bead uniform, rolled back to surface', 'No visible gap or misalignment beyond limits', 'Data log saved']), remarks(), sig('sig_by', 'Inspector'),
  ]),
  F('gas_distribution_qc', 'pressure_test', 'Gas Main / Service Pressure Test', 'GP', 'Strength / leak test per 49 CFR 192 Subpart J.', [
    t('segment', 'Main / service / work order', { required: true }), n('maop', 'MAOP', 'psig'), n('test', 'Test pressure', 'psig', { required: true }),
    n('hold', 'Test duration', 'min', { required: true }), pick('medium', 'Medium', ['Air', 'Nitrogen', 'Water']), ...gauge(),
    tbl('log', 'Readings', ['Time', 'Pressure', 'Temp', 'By']), pf('held', 'Held test pressure for the duration with no leakage'), remarks(),
    sig('sig_by', 'Tested by'), sig('sig_qc', 'Utility inspector'),
  ]),
  F('gas_distribution_qc', 'service', 'Service Line Installation', 'SL', 'Service line, tap, EFV and riser.', [
    t('address', 'Address', { required: true }), t('size', 'Size / material'), n('length', 'Length', 'ft'), n('cover', 'Depth of cover', 'in', { required: true }),
    ...checks('c', ['Tap installed per procedure', 'Excess flow valve installed (or exemption noted)', 'Tracer wire installed and continuous', 'Warning tape installed', 'Riser anodeless / protected', 'Curb valve installed where required']),
    photo(), remarks(), sig('sig_by', 'Installer'), sig('sig_qc', 'Inspector'),
  ]),
  F('gas_distribution_qc', 'meter_set', 'Meter Set & Regulator Check', 'MS', 'Meter, regulator, lock-up and clearances.', [
    t('address', 'Address', { required: true }), t('meter', 'Meter no.'), t('regulator', 'Regulator make / model'),
    n('set', 'Delivery pressure set', 'in. w.c.'), n('lockup', 'Lock-up', 'in. w.c.'),
    ...checks('c', ['Regulator vent clear and pointed down', 'Clearances from openings and ignition sources', 'Meter set supported and protected', 'Leak checked at all joints']), remarks(), sig('sig_by', 'Technician'),
  ]),
  F('gas_distribution_qc', 'gas_in', 'Tie-In, Purge & Gas-In Record', 'GI', 'Tie-in and purge to gas, supervised.', [
    t('segment', 'Segment / tie-in', { required: true }), t('procedure', 'Procedure'), t('supervisor', 'Supervised by', { required: true }),
    ...checks('c', ['Pressure test accepted', 'Squeeze-off / isolation in place', 'Bonding across the cut', 'Fire extinguisher and gas monitor at the work']),
    n('purge', 'Final purge reading', '% gas', { min: 90, required: true }), remarks(), sig('sig_by', 'Crew lead'), { id: 'hp_gas', type: 'hold_point', label: 'Released to service', required: true },
  ]),
];

// ========================================================= COMMISSIONING QC
const cx: FormDef[] = [
  F('commissioning_qc', 'prefunctional', 'Pre-Functional Checklist (Cx L3)', 'PFC', 'Installation verified before functional testing.', [
    t('system', 'System', { required: true }), t('tag', 'Equipment tag', { required: true }), t('contractor', 'Contractor'),
    sec('s_doc', 'Documentation'), ...checks('d', ['Approved submittal on site', 'Start-up report complete', 'Factory test report reviewed']),
    sec('s_inst', 'Installation'), ...checks('i', ['Installed per drawings and manufacturer', 'Labels and tags installed', 'Clearances and access maintained', 'Power and controls terminated and tested', 'Piping / ductwork connected and tested']),
    tbl('issues', 'Issues', ['Issue', 'Responsible', 'Closed']), sig('sig_by', 'Contractor'), sig('sig_cx', 'Cx agent'),
  ]),
  F('commissioning_qc', 'functional', 'Functional Performance Test (Cx L4)', 'FPT', 'Sequences and modes tested against design intent.', [
    t('system', 'System', { required: true }), t('script', 'Test script / rev', { required: true }),
    tbl('steps', 'Test steps', ['Step', 'Action', 'Expected response', 'Actual response', 'Pass / fail'], { required: true }),
    pf('ok', 'All steps passed'), tbl('issues', 'Issues', ['Issue', 'Responsible', 'Retest']), remarks(),
    sig('sig_by', 'Contractor'), sig('sig_cx', 'Cx agent'), wit('sig_owner', 'Owner witness'),
  ]),
  F('commissioning_qc', 'ist', 'Integrated Systems Test (Cx L5)', 'IST', 'Failure scenario across systems.', [
    t('scenario', 'Scenario', { required: true }), area('systems', 'Systems involved', { required: true }),
    tbl('events', 'Event timeline', ['Time', 'Event / action', 'Expected', 'Observed']), pf('ok', 'All systems responded as designed with no loss of critical load'),
    remarks(), sig('sig_cx', 'Cx agent'), sig('sig_owner', 'Owner', { witness: true }), { id: 'hp_accept', type: 'hold_point', label: 'Accepted by owner', required: false },
  ]),
  F('commissioning_qc', 'load_bank', 'Load Bank Test', 'LB', 'Generator or UPS at stepped load.', [
    t('equipment', 'Generator / UPS', { required: true }), n('rating', 'Rating', 'kW'), t('bank', 'Load bank serial'),
    tbl('steps', 'Load steps', ['Step', 'Load (kW)', 'Duration', 'Voltage', 'Frequency (Hz)', 'Coolant / temp']),
    n('recovery', 'Transient recovery time', 's'), pf('ok', 'Voltage and frequency stable at every step'), remarks(), ...signoff('Tested by', 'Cx agent'),
  ]),
  F('commissioning_qc', 'ir_scan', 'Infrared Thermography Report', 'IRS', 'Equipment scanned under load.', [
    t('area', 'Equipment / panel / area', { required: true }), n('load', 'Load at time of scan', '%'), t('camera', 'Camera / serial'),
    tbl('findings', 'Findings', ['Component', 'Delta T (°C)', 'Severity', 'Action']), photo('images', 'Thermal images'),
    pf('ok', 'No deficiency requiring immediate repair'), remarks(), sig('sig_by', 'Thermographer'),
  ]),
];

// ====================================================== RIGHT-OF-WAY PROGRESS
// Pipeline spread forms. Depth of cover, coating thickness, holiday voltage and test
// pressures come from the project specification and the operator's procedures, so each
// is entered as "required" beside the reading instead of being fixed here.
const row: FormDef[] = [
  F('row_progress', 'daily', 'Right-of-Way Daily Inspection Report', 'RDR', 'One inspector, one day: crew, stations worked, progress and problems.', [
    t('spread', 'Spread / segment', { required: true }), pick('discipline', 'Discipline', ['Chief', 'Welding', 'Coating', 'Ditch / lowering', 'Backfill', 'HDD / bore', 'Environmental', 'Utility']),
    t('weather', 'Weather'), t('contractor', 'Contractor / crew'), t('sta_from', 'Station from', { required: true }), t('sta_to', 'Station to', { required: true }),
    tbl('progress', 'Progress today', ['Activity', 'Station from', 'Station to', 'Footage / qty', 'Notes'], { required: true }),
    tbl('crew', 'Crew and equipment on site', ['Craft / equipment', 'Number', 'Hours']),
    area('work', 'Work performed', { required: true }), area('issues', 'Problems, delays and nonconformances'),
    { id: 'safety_ok', type: 'yesno', label: 'Tailgate safety meeting held', width: 'half' }, { id: 'visitors', type: 'text', label: 'Visitors / agency contacts', width: 'half' },
    photo(), sig('sig_by', 'Inspector'), sig('sig_chief', 'Chief inspector review'), wit('sig_client', 'Company representative'),
  ]),
  F('row_progress', 'pipe_tally', 'Pipe Stringing Tally', 'PTL', 'Joint-by-joint tally as pipe is strung: heat, length and running station.', [
    t('spread', 'Spread / segment', { required: true }), t('sta_start', 'Starting station', { required: true }),
    t('size', 'Pipe size / wall / grade', { required: true }), t('coating', 'Coating type'),
    tbl('joints', 'Joints strung', ['Joint no.', 'Heat no.', 'Pipe no.', 'Length (ft)', 'Wall', 'Coating OK', 'Station'], { required: true }),
    n('total', 'Total footage this sheet', 'ft'), pf('damage', 'No dents, gouges or coating damage found (or tagged for repair)'),
    remarks(), sig('sig_by', 'Tallied by'), sig('sig_qc', 'Inspector'),
  ]),
  F('row_progress', 'bending', 'Field Bend Record', 'FB', 'Cold field bends: location, angle and checks against the bending procedure.', [
    t('spread', 'Spread / segment', { required: true }), t('machine', 'Bending machine / mandrel'), t('size', 'Pipe size / wall / grade', { required: true }), t('proc', 'Bending procedure no.'),
    tbl('bends', 'Bends made', ['Joint no.', 'Station', 'Type (sag / over / side)', 'Angle (deg)', 'Tangent ends (ft)', 'Ovality OK', 'Coating OK'], { required: true }),
    pf('seam', 'Longitudinal seam on the neutral axis'), pf('wrinkle', 'No wrinkles, buckles or flat spots'), pf('limit', 'Degrees per diameter within the procedure limit'),
    remarks(), ...signoff('Bending foreman'),
  ]),
  F('row_progress', 'lowering', 'Ditch & Lowering-In Inspection', 'LWR', 'Ditch condition, padding, holiday test and depth of cover before the pipe goes in.', [
    t('spread', 'Spread / segment', { required: true }), t('sta_from', 'Station from', { required: true }), t('sta_to', 'Station to', { required: true }), n('footage', 'Footage lowered', 'ft'),
    sec('s_ditch', 'Ditch'), n('cover_req', 'Required depth of cover', 'in', { required: true }), n('cover_min', 'Least cover measured', 'in', { required: true }),
    n('width', 'Ditch bottom width', 'in'), pick('bottom', 'Ditch bottom', ['Native, free of rock', 'Padded', 'Sandbags / benches', 'Rock shield']),
    ...checks('d', ['Ditch bottom free of rock, skids and debris', 'Water pumped out or pipe weighted as specified', 'Foreign line crossings exposed with required clearance']),
    sec('s_pipe', 'Pipe going in'), n('jeep_v', 'Holiday detector voltage', 'V', { required: true }), t('jeep_sn', 'Holiday detector serial / calibration'),
    n('holidays', 'Holidays found and repaired', 'ea'),
    ...checks('p', ['Full circumference jeeped immediately before lowering', 'All holidays repaired and re-tested', 'Slings and cradles non-abrasive, pipe not dragged', 'Pipe rests on the ditch bottom with slack for contraction']),
    tbl('crossings', 'Crossings and tie-ins in this section', ['Station', 'Crossing / feature', 'Clearance (in)', 'Notes']),
    remarks(), photo(), ...signoff(),
  ]),
  F('row_progress', 'field_joint', 'Field Joint Coating Inspection', 'FJC', 'Girth weld coating: surface prep, weather, application, thickness and holiday test.', [
    t('spread', 'Spread / segment', { required: true }), t('coating', 'Coating system / product', { required: true }), t('batch', 'Batch / lot nos.'), t('applicator', 'Applicator / crew'),
    sec('s_cond', 'Conditions'), n('air', 'Air temperature', 'F'), n('steel', 'Steel temperature', 'F', { required: true }), n('rh', 'Relative humidity', '%'), n('dew', 'Dew point', 'F', { required: true }),
    pf('dew_ok', 'Steel temperature at least 5 F above the dew point'),
    sec('s_prep', 'Surface preparation'), t('prep', 'Method / standard (e.g. SSPC-SP 10)'), n('profile_req', 'Required anchor profile', 'mils'), n('profile', 'Measured anchor profile', 'mils'),
    sec('s_joints', 'Joints coated'),
    tbl('joints', 'Welds coated', ['Weld no.', 'Station', 'DFT 1', 'DFT 2', 'DFT 3', 'DFT 4', 'Holiday test', 'Repairs'], { required: true }),
    n('dft_min', 'Required DFT minimum', 'mils', { required: true }), n('dft_max', 'Required DFT maximum', 'mils'), n('jeep_v', 'Holiday detector voltage', 'V', { required: true }), t('gauge', 'DFT gauge serial / calibration'),
    pf('dft_ok', 'Every reading within the required thickness range'), pf('overlap', 'Overlap onto the mill coating as specified'),
    remarks(), ...signoff('Coating inspector'),
  ]),
  F('row_progress', 'backfill', 'Backfill & Cleanup Inspection', 'BKF', 'Padding, backfill, compaction, markers and right-of-way restoration.', [
    t('spread', 'Spread / segment', { required: true }), t('sta_from', 'Station from', { required: true }), t('sta_to', 'Station to', { required: true }), n('footage', 'Footage backfilled', 'ft'),
    ...checks('b', ['Padding material free of rock, to the specified depth over the pipe', 'Rock shield or select fill placed where required', 'Backfill placed without dropping rock on the pipe',
      'Compaction at road, rail and foreign line crossings as specified', 'Trench breakers / water bars installed where required', 'Warning tape and line markers installed',
      'Cathodic protection test leads brought to grade and tagged', 'Crown left over the ditch or grade restored as specified', 'Topsoil replaced, fences and drainage restored', 'Erosion controls in place']),
    tbl('items', 'Items installed in this section', ['Station', 'Item (marker, test station, breaker...)', 'Notes']),
    remarks(), photo(), ...signoff(), wit('sig_land', 'Landowner / agency (where required)'),
  ]),
  F('row_progress', 'hdd', 'HDD / Bore Log', 'HDD', 'Horizontal directional drill or road bore: pilot, ream passes, pullback and returns.', [
    t('crossing', 'Crossing name / no.', { required: true }), t('contractor', 'Drilling contractor'), t('entry', 'Entry station', { required: true }), t('exit', 'Exit station', { required: true }),
    n('length_d', 'Design length', 'ft'), n('length_a', 'Actual length', 'ft'), n('depth_d', 'Design depth below feature', 'ft'), n('depth_a', 'Least actual depth', 'ft'),
    t('size', 'Product pipe size / wall / grade'), t('coating', 'Coating / abrasion-resistant overlay'),
    tbl('passes', 'Passes', ['Date', 'Pass (pilot / ream / swab / pull)', 'Tool size (in)', 'Footage', 'Mud pressure (psi)', 'Returns', 'Pull force (lb)']),
    ...checks('h', ['Pilot hole within the permitted alignment and depth tolerance', 'No inadvertent returns (or reported and contained)', 'Pre-test of the pull section accepted before pullback',
      'Product pipe coating inspected and jeeped before and after pullback', 'Maximum allowable pull force not exceeded']),
    remarks(), photo(), ...signoff('Bore inspector'),
  ]),
  F('row_progress', 'environmental', 'Environmental & Erosion Control Inspection', 'ENV', 'Routine or post-rain inspection of erosion controls, crossings and housekeeping.', [
    t('spread', 'Spread / segment', { required: true }), pick('reason', 'Reason for inspection', ['Routine', 'Rain event', 'Post-storm', 'Complaint / agency']),
    t('sta_from', 'Station from'), t('sta_to', 'Station to'), n('rain', 'Rainfall since last inspection', 'in'), t('permit', 'Permit / plan reference'),
    ...checks('e', ['Silt fence, wattles and other controls in place and working', 'Stabilized construction entrances maintained, no tracking onto roads', 'Wetland and waterbody crossings as permitted',
      'Topsoil segregated and stockpiles protected', 'Fuel, oil and chemicals stored with containment, spill kits on site', 'Trash and debris collected, concrete washout contained',
      'Work kept inside the staked right-of-way and approved access', 'Dust controlled']),
    tbl('actions', 'Corrective actions', ['Station', 'Deficiency', 'Action', 'Due date', 'Closed']),
    remarks(), photo(), sig('sig_by', 'Environmental inspector'), sig('sig_chief', 'Chief inspector review'),
  ]),
];

export const QC_FORM_LIBRARY: FormDef[] = [
  ...welding, ...electrical, ...mechanical, ...turnaround, ...shop, ...civil, ...building, ...residential, ...hvac, ...utilityTd, ...gasDist, ...cx, ...row,
];
