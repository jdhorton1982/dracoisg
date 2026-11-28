// Starting content for the Quality Program: a company quality manual laid out to the
// ISO 9001:2015 clause structure (clauses 4 to 10), a project quality plan that points
// back to those clauses, and an inspection and test plan for each trade. The wording is
// Draco's own, written for a construction contractor; it is a starting draft for the
// company to edit, not a certified system. {company} is replaced with the company name.

export interface QSection { id: string; clause: string; title: string; body: string }
export type Point = '' | 'H' | 'W' | 'R' | 'S';
export interface ItpLine { activity: string; reference: string; acceptance: string; frequency: string; form_key: string | null; c: Point; cl: Point; tp: Point }
export interface ItpTemplate { module: string; title: string; lines: ItpLine[] }

export const POINTS: { v: Point; label: string }[] = [
  { v: '', label: '—' }, { v: 'H', label: 'H  Hold' }, { v: 'W', label: 'W  Witness' }, { v: 'R', label: 'R  Review' }, { v: 'S', label: 'S  Surveillance' }];
export const POINT_KEY = 'H = Hold point: work stops until released.  W = Witness point: notify, may proceed if not attended.  R = Review of records.  S = Surveillance (random).';

let n = 0;
const s = (clause: string, title: string, body: string): QSection => ({ id: `s${++n}`, clause, title, body: body.trim() });

export function manualTemplate(company: string): QSection[] {
  n = 0;
  const c = company || 'The company';
  return [
    s('1', 'Scope', `This manual describes the quality management system of ${c}. It applies to all construction, fabrication, installation, inspection and testing work the company performs, on every project and at every location.\n\nWhere a contract, owner specification or governing code is stricter than this manual, the stricter requirement applies and is recorded in the project quality plan.`),
    s('2', 'References', `ISO 9001:2015, Quality management systems, Requirements (structure of this manual).\nContract documents, owner specifications and approved drawings for each project.\nGoverning codes and standards named in each project quality plan and inspection and test plan.`),
    s('3', 'Terms', `ITP: inspection and test plan. Lists each inspection, the acceptance standard, the record that proves it, and who must be present.\nHold point (H): work may not continue until the named party releases it in writing.\nWitness point (W): the named party is notified and may attend; work may continue if they do not.\nNCR: nonconformance report.\nPQP: project quality plan.`),
    s('4.1', 'Context of the organization', `${c} performs work for owners and general contractors who rely on documented proof that the work meets the contract. Internal factors that affect quality include crew experience, equipment condition and procedure control. External factors include owner requirements, codes, regulators, weather and supply of materials.\n\nManagement reviews these factors at least once a year and when the type of work changes.`),
    s('4.2', 'Interested parties', `The parties whose requirements shape this system are: owners and their representatives, general contractors, authorities having jurisdiction, third-party inspectors, subcontractors and suppliers, and the company's own employees. Their requirements are captured in contract review (8.2) and in each project quality plan.`),
    s('4.3', 'Scope of the quality management system', `The system covers estimating and contract review, purchasing, receiving, fabrication, field installation, inspection, testing, turnover and warranty. Design is included only where the contract makes the company responsible for it; otherwise clause 8.3 is limited to control of field changes and as-built information.`),
    s('4.4', 'Quality management system and its processes', `Work is controlled through four linked levels of documents:\n1. This quality manual (company-wide policy).\n2. Procedures and work instructions.\n3. Project quality plans and inspection and test plans.\n4. Records: completed forms, test reports, certificates and logs.\n\nRecords are created and kept in Draco. Each ITP line names the form that proves the inspection, so completion can be measured at any time.`),
    s('5.1', 'Leadership and commitment', `Top management is accountable for the effectiveness of this system. Management sets the quality policy and objectives, provides the people and equipment needed, and reviews results. No one is authorized to direct that work proceed past a hold point without release.`),
    s('5.2', 'Quality policy', `${c} will deliver work that meets the contract, the governing codes and the owner's specifications the first time, prove it with complete and truthful records, and correct the cause of any problem so that it does not happen again.\n\nThis policy is explained to every employee at hire and is posted on each project.`),
    s('5.3', 'Roles, responsibilities and authorities', `Company quality manager: owns this manual, approves project quality plans, and has authority to stop work that does not conform. Reports to top management, independent of production.\nProject manager: provides resources and schedule that allow inspections to be done.\nProject QC manager / inspector: carries out the ITPs, signs records, raises NCRs.\nSuperintendents and foremen: build to the drawings and procedures and call for inspections on time.\nEvery employee: has the authority and the duty to stop work they believe is wrong.`),
    s('6.1', 'Actions to address risks and opportunities', `Quality risks are identified at contract review and at the start of each new activity: new procedures, unfamiliar materials, critical lifts, pressure boundaries, energization and similar. Controls are written into the ITP as hold or witness points, added inspections or added qualifications.`),
    s('6.2', 'Quality objectives', `Objectives are set each year and measured. Typical measures:\nWeld repair rate and NDE reject rate.\nFirst-time pass rate on tests and inspections.\nNumber of open NCRs and average days to close.\nITP completion at turnover: every required record signed.\nPunch list items per system at walk-down.`),
    s('6.3', 'Planning of changes', `Changes to this manual are made as a draft, reviewed by the quality manager and issued as a new revision. Each issued revision is kept. Changes to an approved ITP return it to draft until it is approved again.`),
    s('7.1', 'Resources', `Management provides competent people, suitable tools and equipment, and a work environment that allows the work to be done correctly.\n\nMeasuring and test equipment is identified, calibrated against traceable standards at set intervals, and checked before use. Equipment found out of calibration is removed from service and the work it was used on is reviewed.`),
    s('7.2', 'Competence', `People doing work that affects quality are qualified by training, experience or certification as the code or contract requires: welders and welding operators, NDE personnel, inspectors, electricians, equipment operators and others. Qualification records are kept current and are checked before the person starts the work.`),
    s('7.3', 'Awareness', `Every employee is made aware of the quality policy, the requirements of the work in front of them, and what happens when requirements are not met. Project-specific requirements are covered at orientation and in pre-task meetings.`),
    s('7.4', 'Communication', `Quality information moves through: pre-construction and pre-activity meetings, daily reports, inspection requests and notifications to the owner for hold and witness points, NCRs, and management review. Notification periods for owner hold and witness points are stated in the project quality plan.`),
    s('7.5', 'Documented information', `Documents (procedures, drawings, specifications, ITPs) are reviewed and approved before use, identified by number and revision, and available where the work is done. Superseded revisions are marked and removed from use.\n\nRecords are legible, dated, signed by the person who did the inspection, and protected from change after sign-off. Records are retained for the period the contract requires and not less than the company retention period.`),
    s('8.1', 'Operational planning and control', `Each project has a project quality plan and an ITP for each kind of work. The ITP is approved before that work starts. Work is done to approved drawings and procedures, and inspected at the points the ITP lists.`),
    s('8.2', 'Requirements for products and services', `Before a bid is submitted and before a contract or change is accepted, the requirements are reviewed to confirm they are understood, that differences from the bid are resolved, and that the company can meet them. The review is recorded.`),
    s('8.3', 'Design and development', `Where the company is responsible for design, design inputs, reviews, verification and changes are controlled and recorded. Where it is not, field changes are raised as RFIs, approved by the owner's engineer before the work is done, and shown on as-built drawings.`),
    s('8.4', 'Control of externally provided processes, products and services', `Suppliers and subcontractors are selected on their ability to meet requirements and are re-evaluated on performance. Purchase documents state the material specification, grade, certification and inspection required.\n\nMaterial is inspected on receipt against the purchase order and its certificates. Material that is not accepted is tagged and kept apart. Subcontractors work to this system or to their own approved system, and their records form part of the project record.`),
    s('8.5', 'Production and service provision', `Work is carried out under controlled conditions: approved procedures, qualified people, suitable and calibrated equipment, and inspection at the stages in the ITP.\n\nMaterials and work are identified and traceable where the code or contract requires it (heat numbers, weld numbers, test package numbers, cable and equipment tags). Owner-supplied material is checked, protected and reported if damaged. Completed work is protected until turnover.`),
    s('8.6', 'Release of products and services', `Work is not covered up, energized, put under pressure, or turned over until the inspections and tests in the ITP are complete and signed, or a written release is given by the party holding the point. The turnover package contains every record the ITP requires.`),
    s('8.7', 'Control of nonconforming outputs', `Work or material that does not meet requirements is identified, recorded on an NCR and kept from further use. The disposition (rework, repair, use as is, reject) is approved by the people with authority to do so; repair and use-as-is need the owner's agreement where the contract requires it. Reworked and repaired items are inspected again.`),
    s('9.1', 'Monitoring, measurement, analysis and evaluation', `The measures in 6.2 are collected from project records and reviewed monthly. Owner feedback, complaints and back-charges are recorded and reviewed as a measure of satisfaction.`),
    s('9.2', 'Internal audit', `Each active project and each company process is audited at planned intervals by someone independent of the work. Audits check that the project quality plan and ITPs are being followed and that records are complete. Findings are recorded and followed to closure.`),
    s('9.3', 'Management review', `Top management reviews the system at least once a year: audit results, NCR trends, objectives, owner feedback, resources, risks, and the need for change. Decisions and actions are recorded.`),
    s('10.1', 'Improvement', `Opportunities to improve come from audits, NCR trends, lessons learned at project close-out and suggestions from the field. Accepted improvements are built into procedures, ITP templates and training.`),
    s('10.2', 'Nonconformity and corrective action', `For significant or repeated nonconformances the cause is found and action is taken to stop it happening again. The action is recorded and its effectiveness is checked before the corrective action is closed.`),
    s('10.3', 'Continual improvement', `The company uses the results of analysis, audits and management review to keep improving the suitability and effectiveness of this system.`),
  ];
}

export function planTemplate(company: string, project: string): QSection[] {
  n = 0;
  const c = company || 'The company';
  return [
    s('1', 'Purpose and scope', `This project quality plan describes how ${c} will control quality on ${project || 'this project'}. It applies the company quality manual to this project and lists what is specific to it.\n\nScope of work: [describe the work covered].\nOwner / client: [name].\nContract no.: [number].`),
    s('2', 'Governing documents (ISO 9001: 8.2)', `Contract and its exhibits.\nOwner specifications: [list].\nCodes and standards: [list with edition].\nApproved-for-construction drawings.\n\nOrder of precedence where documents conflict: [state it or reference the contract clause].`),
    s('3', 'Project organization and responsibilities (5.3)', `Project manager: [name].\nProject QC manager: [name]. Reports to the company quality manager and has authority to stop work.\nInspectors: [names and certifications].\nOwner representative / inspector: [name].\nThird-party inspection: [agency, if any].`),
    s('4', 'Quality objectives for this project (6.2)', `Every ITP line complete and signed before turnover.\nWeld repair rate at or below [x] %.\nNo work covered, energized or tested past an unreleased hold point.\nNCRs closed within [x] days.`),
    s('5', 'Document and record control (7.5)', `Drawings, specifications and procedures are kept in Draco Document Control; the latest approved revision is the only one used. Inspection and test records are completed on Draco forms and locked on sign-off. The turnover package is assembled from those records.`),
    s('6', 'Personnel qualification (7.2)', `Qualifications required on this project: [welder qualifications, NDE levels, operator qualifications, licences]. Records are verified before the person starts work and are kept with the project record.`),
    s('7', 'Measuring and test equipment (7.1)', `Equipment used for acceptance is calibrated and carries a current certificate: [gauges, recorders, torque wrenches, meggers, density gauges, as applicable]. Serial number and calibration due date are entered on each test record.`),
    s('8', 'Purchasing, receiving and material control (8.4, 8.5)', `Material is received against the purchase order and its certificates and logged. Traceability required on this project: [heat numbers to welds, tags, lot numbers]. Nonconforming material is tagged and held. Storage and preservation requirements: [list].`),
    s('9', 'Subcontractors (8.4)', `Subcontracted work: [list]. Each subcontractor works to this plan and the applicable ITP, or to their own plan approved by ${c}. Their records are part of the project record.`),
    s('10', 'Inspection and testing (8.1, 8.6)', `Inspections and tests are listed in the inspection and test plans attached to this plan. Each ITP is approved before the work starts.\n\nNotice to the owner for hold and witness points: [x] hours.\nInspection requests are made by: [who / how].`),
    s('11', 'Nonconformance and corrective action (8.7, 10.2)', `Nonconformances are recorded as NCRs. Dispositions of repair or use-as-is require approval by: [owner engineer / as contract]. Corrective action is raised for repeated or significant issues.`),
    s('12', 'Audits and surveillance (9.2)', `This project is audited against this plan at [interval]. The owner may audit with reasonable notice.`),
    s('13', 'Turnover (8.6)', `Turnover packages are assembled by [system / area] and contain every record the ITPs require, as-built drawings, material certificates and the punch list at walk-down. Format and number of copies: [per contract].`),
  ];
}

const L = (activity: string, reference: string, acceptance: string, frequency: string, form_key: string | null, c: Point = 'H', cl: Point = '', tp: Point = ''): ItpLine =>
  ({ activity, reference, acceptance, frequency, form_key, c, cl, tp });

export const ITP_TEMPLATES: ItpTemplate[] = [
  { module: 'welding_qc', title: 'Piping fabrication and welding', lines: [
    L('Material receiving and MTR review', 'Purchase order; material specification', 'Heat numbers match MTRs; grade and dimensions as ordered; no damage', 'Each delivery', 'welding_qc.mtr_review', 'H', 'R'),
    L('Welding procedure and welder qualification check', 'ASME IX / API 1104 as specified', 'Approved WPS and PQR for the joint; welder qualified for process, position and thickness', 'Before welding starts', null, 'H', 'R'),
    L('Fit-up inspection', 'WPS; drawing', 'Joint preparation, root gap, alignment and cleanliness within WPS limits', 'Each joint', 'welding_qc.fit_up', 'H', 'S'),
    L('Welding parameter check', 'WPS', 'Amps, volts, travel speed, preheat and interpass within WPS ranges', 'Each welder, each shift', 'welding_qc.parameters', 'W'),
    L('Visual weld inspection', 'Governing code acceptance criteria', 'No cracks, lack of fusion or unacceptable undercut, porosity or reinforcement', 'Each weld', 'welding_qc.visual', 'H', 'S'),
    L('Non-destructive examination', 'Code and line class NDE percentage', 'Acceptable to the governing code; rejects repaired and re-examined', 'As required by line class', 'welding_qc.nde', 'H', 'R', 'W'),
    L('Weld repair', 'WPS; repair procedure', 'Defect removed and confirmed; repair welded and re-examined', 'Each repair', 'welding_qc.repair', 'H', 'R'),
    L('Post weld heat treatment', 'Code; WPS', 'Heating rate, soak temperature and time, and cooling rate as charted', 'Each PWHT cycle', 'welding_qc.pwht', 'H', 'R'),
    L('Pressure test', 'Test package; code', 'Test pressure held for the required time with no leaks or pressure loss', 'Each test package', 'welding_qc.pressure_test', 'H', 'H'),
  ] },
  { module: 'electrical_qc', title: 'Electrical installation and testing', lines: [
    L('Cable pulling', 'Cable schedule; manufacturer limits', 'Pull tension and bend radius within limits; no jacket damage', 'Each pull', 'electrical_qc.cable_pull', 'W'),
    L('Insulation resistance test', 'NETA ATS; specification', 'Readings at or above the specified minimum', 'Each cable / equipment', 'electrical_qc.megger', 'H', 'W'),
    L('Continuity and phasing', 'Drawings', 'Correct conductor to correct terminal; phasing confirmed', 'Each circuit', 'electrical_qc.continuity', 'H'),
    L('Termination and torque', 'Manufacturer torque values', 'Lugs correct size and crimped; torque applied and marked', 'Each termination', 'electrical_qc.termination', 'H', 'S'),
    L('Ground resistance test', 'NEC; specification', 'Resistance at or below the specified maximum', 'Each grid / electrode', 'electrical_qc.ground', 'H', 'W'),
    L('Instrument loop check', 'Loop diagrams', 'Loop responds correctly end to end across its range', 'Each loop', 'electrical_qc.loop_check', 'H', 'W'),
    L('Pre-energization check', 'Energization procedure', 'All tests complete, covers on, grounds removed, permits in place', 'Before each energization', 'electrical_qc.pre_energization', 'H', 'H'),
  ] },
  { module: 'mechanical_qc', title: 'Rotating equipment installation', lines: [
    L('Grout placement', 'Grout manufacturer data; specification', 'Foundation prepared; grout placed without voids; cure as specified', 'Each foundation', 'mechanical_qc.grout', 'H', 'W'),
    L('Soft foot check', 'Manufacturer / API RP 686', 'Movement at each foot within tolerance', 'Each machine', 'mechanical_qc.soft_foot', 'H'),
    L('Shaft alignment', 'Manufacturer / API RP 686', 'Offset and angularity within tolerance at running conditions', 'Each coupling', 'mechanical_qc.alignment', 'H', 'W'),
    L('Bolt torque / flange joint', 'Torque procedure; ASME PCC-1', 'Correct gasket and bolting; torque sequence and value applied', 'Each joint', 'mechanical_qc.bolt_torque', 'H', 'S'),
    L('Vibration readings', 'Manufacturer limits', 'Vibration within limits at each bearing', 'At run-in', 'mechanical_qc.vibration', 'W', 'W'),
    L('Equipment run-in test', 'Manufacturer procedure', 'Temperatures, pressures and vibration stable and within limits for the run period', 'Each machine', 'mechanical_qc.run_in', 'H', 'W'),
  ] },
  { module: 'turnaround_qc', title: 'Turnaround and outage work', lines: [
    L('Blind installation and removal', 'Blind list', 'Each blind installed, tagged and removed against the list', 'Each blind', 'turnaround_qc.blind', 'H', 'R'),
    L('Vessel internal inspection', 'Inspection scope', 'Internals inspected and findings recorded before closure', 'Each vessel', 'turnaround_qc.vessel_entry', 'H', 'H'),
    L('Thickness readings', 'Inspection drawings', 'Readings at each location at or above minimum thickness', 'Each circuit', 'turnaround_qc.thickness', 'W', 'R'),
    L('Exchanger closure and hydrotest', 'Test procedure', 'Gaskets and bolting correct; test held with no leaks', 'Each exchanger', 'turnaround_qc.exchanger', 'H', 'W'),
    L('Relief valve test', 'Set pressure; API 576', 'Pops at set pressure and reseats; tagged and sealed', 'Each valve', 'turnaround_qc.relief_valve', 'H', 'R'),
    L('Mechanical completion', 'Scope of work', 'All work, inspections and punch items complete for the system', 'Each system', 'turnaround_qc.mech_completion', 'H', 'H'),
  ] },
  { module: 'shop_qc', title: 'Shop fabrication', lines: [
    L('Material receiving inspection', 'Purchase order; MTRs', 'Material matches order and certificates; heat numbers recorded', 'Each delivery', 'shop_qc.receiving', 'H'),
    L('Shop traveler', 'Drawing; code', 'Each operation signed off in order; hold points released', 'Each item', 'shop_qc.traveler', 'H', 'R'),
    L('Final dimensional inspection', 'Drawing tolerances', 'Dimensions, orientation and nozzle projections within tolerance', 'Each item', 'shop_qc.dimensional', 'H', 'W'),
    L('Nameplate and stamping', 'Code; drawing', 'Nameplate data correct and attached; stamping applied', 'Each item', 'shop_qc.nameplate', 'H', 'R', 'H'),
  ] },
  { module: 'civil_qc', title: 'Earthwork, concrete and paving', lines: [
    L('Proof roll', 'Specification', 'No pumping or rutting beyond the specified limit', 'Each subgrade area', 'civil_qc.proof_roll', 'H', 'W'),
    L('Field density test', 'ASTM D6938; specification', 'Compaction and moisture within specified range', 'Each lift at specified frequency', 'civil_qc.density', 'H', 'R', 'W'),
    L('Pre-pour inspection', 'Drawings; ACI 301', 'Forms, rebar, embeds, cover and cleanliness correct', 'Each pour', 'civil_qc.pre_pour', 'H', 'H'),
    L('Concrete placement', 'Mix design; ACI 301', 'Slump, air, temperature within limits; cylinders taken; cured as specified', 'Each pour', 'civil_qc.placement', 'H', 'W', 'W'),
    L('Underground utility test', 'Specification', 'Pressure or leakage test passed before backfill', 'Each run', 'civil_qc.utility_test', 'H', 'W'),
    L('Asphalt paving', 'Mix design; specification', 'Temperature, thickness and density within limits', 'Each paving day', 'civil_qc.asphalt', 'H', 'R', 'W'),
  ] },
  { module: 'building_qc', title: 'Building construction', lines: [
    L('Structural bolting', 'RCSC specification', 'Bolts correct grade; pretension verified by the specified method', 'Each connection group', 'building_qc.bolting', 'H', 'R', 'W'),
    L('Special inspection daily report', 'Statement of special inspections', 'Inspected items conform or are reported', 'Each day of special inspection', 'building_qc.special_inspection', 'R', 'R', 'H'),
    L('Wall close-in', 'Drawings', 'In-wall work complete, tested and inspected before cover', 'Each area', 'building_qc.wall_closein', 'H', 'W'),
    L('Above-ceiling inspection', 'Drawings', 'Above-ceiling work complete and supported before ceiling closes', 'Each area', 'building_qc.above_ceiling', 'H', 'W'),
    L('Firestopping', 'Listed system details', 'Listed system installed at each penetration and joint', 'Each rated assembly', 'building_qc.firestop', 'H', 'S', 'W'),
    L('Roofing', 'Manufacturer requirements', 'Substrate, laps, flashing and terminations as required', 'Each roof area', 'building_qc.roofing', 'H', 'W'),
  ] },
  { module: 'residential_qc', title: 'Residential construction', lines: [
    L('Foundation pre-pour', 'Plans', 'Forms, steel, plumbing and embeds correct before concrete', 'Each foundation', 'residential_qc.pre_pour', 'H', '', 'H'),
    L('Framing walk', 'Plans', 'Framing, hardware and openings per plan', 'Each home', 'residential_qc.framing', 'H'),
    L('Pre-drywall inspection', 'Plans', 'Rough-ins complete and inspected before cover', 'Each home', 'residential_qc.pre_drywall', 'H', 'W', 'H'),
    L('Final quality walk', 'Company standards', 'Finishes complete; items found are corrected', 'Each home', 'residential_qc.quality_walk', 'H'),
    L('Homeowner orientation', 'Company standards', 'Home demonstrated; items listed and agreed', 'Each home', 'residential_qc.orientation', 'H', 'H'),
  ] },
  { module: 'hvac_plumbing_qc', title: 'HVAC and plumbing', lines: [
    L('Plumbing pressure test', 'Plumbing code', 'Test pressure held for required time with no loss', 'Each system', 'hvac_plumbing_qc.plumbing_test', 'H', 'W', 'H'),
    L('Duct leakage test', 'SMACNA; specification', 'Leakage at or below the allowed rate', 'Each tested section', 'hvac_plumbing_qc.duct_leakage', 'H', 'W'),
    L('Refrigerant pressure and evacuation', 'Manufacturer requirements', 'Pressure test held; evacuated to the required vacuum', 'Each circuit', 'hvac_plumbing_qc.refrigerant', 'H'),
    L('Backflow assembly test', 'Local authority', 'Assembly passes test by a certified tester', 'Each assembly', 'hvac_plumbing_qc.backflow', 'H', 'R', 'W'),
    L('Medical gas verification', 'NFPA 99', 'Cross-connection, purity and pressure tests pass', 'Each system', 'hvac_plumbing_qc.med_gas', 'H', 'H', 'H'),
    L('Equipment start-up', 'Manufacturer checklist', 'Start-up complete; readings within limits', 'Each unit', 'hvac_plumbing_qc.startup', 'H', 'W'),
  ] },
  { module: 'utility_td_qc', title: 'Power line and substation', lines: [
    L('Structure setting', 'Staking sheets; specification', 'Location, depth, plumb and backfill correct', 'Each structure', 'utility_td_qc.structure', 'H', 'S'),
    L('Compression splice / dead-end', 'Manufacturer instructions', 'Correct die and number of crimps; dimensions after compression within limits', 'Each fitting', 'utility_td_qc.splice', 'H', 'S'),
    L('Stringing and sag', 'Sag tables', 'Sag within tolerance at measured temperature', 'Each sag section', 'utility_td_qc.sag', 'H', 'W'),
    L('Electrical acceptance test', 'NETA ATS', 'Results within NETA and manufacturer limits', 'Each apparatus', 'utility_td_qc.neta', 'H', 'W'),
    L('Switching / energization', 'Switching order', 'All tests complete; clearances released; switching done to the order', 'Each energization', 'utility_td_qc.energization', 'H', 'H'),
  ] },
  { module: 'gas_distribution_qc', title: 'Gas main and service installation', lines: [
    L('Fusion joint inspection', '49 CFR 192; fusion procedure', 'Fuser qualified; joint made to procedure; bead visually acceptable', 'Each joint', 'gas_distribution_qc.fusion', 'H', 'S'),
    L('Service line installation', '49 CFR 192; operator standards', 'Depth, tracer wire, excess flow valve and riser as required', 'Each service', 'gas_distribution_qc.service', 'H', 'S'),
    L('Pressure test', '49 CFR 192 Subpart J', 'Test pressure and duration met with no loss', 'Each main / service', 'gas_distribution_qc.pressure_test', 'H', 'W'),
    L('Tie-in, purge and gas-in', 'Operator procedure', 'Purge complete; gas reading confirmed; tie-in leak tested', 'Each tie-in', 'gas_distribution_qc.gas_in', 'H', 'H'),
    L('Meter set and regulator check', 'Operator standards', 'Meter set built to standard; regulator set and lock-up checked', 'Each meter set', 'gas_distribution_qc.meter_set', 'H'),
  ] },
  { module: 'commissioning_qc', title: 'Commissioning', lines: [
    L('Pre-functional checklist (L3)', 'Commissioning plan', 'Installation complete and ready for start-up', 'Each piece of equipment', 'commissioning_qc.prefunctional', 'H', 'R'),
    L('Infrared thermography', 'NETA; specification', 'No abnormal temperature rise under load', 'Each electrical assembly', 'commissioning_qc.ir_scan', 'H', 'R'),
    L('Load bank test', 'Specification', 'Equipment carries rated load for the test period within limits', 'Each generator / UPS', 'commissioning_qc.load_bank', 'H', 'W'),
    L('Functional performance test (L4)', 'Sequence of operations', 'Each mode and alarm performs to the sequence', 'Each system', 'commissioning_qc.functional', 'H', 'W'),
    L('Integrated systems test (L5)', 'IST script', 'Systems respond together correctly to each failure scenario', 'Whole facility', 'commissioning_qc.ist', 'H', 'H'),
  ] },
  { module: 'row_progress', title: 'Pipeline right-of-way construction', lines: [
    L('Right-of-way daily inspection', 'Construction specification', 'Work in progress conforms; deficiencies reported', 'Each day', 'row_progress.daily', 'R', 'R'),
    L('Pipe stringing tally', 'Alignment sheets', 'Pipe grade, wall and coating as specified at each location; joint and heat numbers recorded', 'Each joint', 'row_progress.pipe_tally', 'H', 'S'),
    L('Field bends', 'Specification; ASME B31.4 / B31.8', 'Bend angle per diameter within limits; no wrinkles or coating damage', 'Each bend', 'row_progress.bending', 'H', 'S'),
    L('Field joint coating', 'Coating manufacturer procedure', 'Surface profile, application and holiday test acceptable', 'Each field joint', 'row_progress.field_joint', 'H', 'W'),
    L('Ditch and lowering-in', 'Specification', 'Depth of cover, padding and holiday test before lowering', 'Each section', 'row_progress.lowering', 'H', 'W'),
    L('HDD / bore', 'Bore plan', 'Bore follows the planned profile; pull-back loads within limits; coating checked', 'Each crossing', 'row_progress.hdd', 'H', 'W'),
    L('Backfill and cleanup', 'Specification; landowner requirements', 'Backfill material and compaction as specified; right-of-way restored', 'Each section', 'row_progress.backfill', 'H', 'S'),
    L('Environmental and erosion control', 'Permits; SWPPP', 'Controls installed and maintained; no off-site sediment', 'Weekly and after rain', 'row_progress.environmental', 'H', 'R'),
  ] },
];
