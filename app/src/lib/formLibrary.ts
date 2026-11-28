// Draco's built-in form library. Safety is the base module every company gets.
// Each form is a field list the form engine renders, checks and turns into a
// signed PDF. Numbers with min / max are acceptance criteria (outside = Fail).
// Gas-test limits follow common OSHA permit-required confined space / hot work
// practice (O2 19.5–23.5 %, LEL ≤ 10 %, H2S ≤ 10 ppm, CO ≤ 35 ppm); companies
// with stricter site rules copy the form in Creator and change the limits.

import { QC_FORM_LIBRARY } from './formLibraryQc';
import APP_FORMS from './formLibraryApps.json';
import GW_FORMS from './formLibraryGw.json';
import SECTION_FORMS from './formLibrarySections.json';

export type FieldType = 'section' | 'text' | 'textarea' | 'number' | 'date' | 'time' | 'passfail' | 'yesno' | 'picklist' | 'multi'
  | 'checkbox' | 'people' | 'table' | 'photo' | 'signature' | 'hold_point' | 'weld_number' | 'heat_number';
export interface FormField {
  id: string; type: FieldType; label: string; required?: boolean; help?: string; options?: string[];
  min?: number; max?: number; unit?: string; columns?: string[];
  /** Table only: fixed row names printed down the first column (a form with a set list of rows to fill across). */
  rows?: string[]; witness?: boolean; on_pdf?: boolean; width?: 'half' | 'full';
  /** Layout carried over from a printed form: how many boxes share this field's row, whether it starts a new row,
   *  which half of a two-column block it sits in, and how many blank rows a table is drawn with. */
  cols?: number; br?: boolean; side?: 'left' | 'right'; minRows?: number;
}
export interface FormDef { key: string; module: string; name: string; prefix: string; version: string; description: string; fields: FormField[] }

const sig = (id: string, label: string, extra: Partial<FormField> = {}): FormField => ({ id, type: 'signature', label, required: true, ...extra });
const pf = (id: string, label: string): FormField => ({ id, type: 'passfail', label, required: true });
const gas = (p: string): FormField[] => [
  { id: `${p}_o2`, type: 'number', label: 'Oxygen (O₂)', unit: '%', min: 19.5, max: 23.5, required: true, width: 'half' },
  { id: `${p}_lel`, type: 'number', label: 'Flammable (LEL)', unit: '% LEL', max: 10, required: true, width: 'half' },
  { id: `${p}_h2s`, type: 'number', label: 'Hydrogen sulfide (H₂S)', unit: 'ppm', max: 10, required: true, width: 'half' },
  { id: `${p}_co`, type: 'number', label: 'Carbon monoxide (CO)', unit: 'ppm', max: 35, required: true, width: 'half' },
  { id: `${p}_time`, type: 'time', label: 'Time tested', required: true, width: 'half' },
  { id: `${p}_monitor`, type: 'text', label: 'Monitor ID / last bump test', width: 'half' },
];

const SAFETY_FORMS: FormDef[] = [
  { key: 'safety.jsa', module: 'safety', name: 'Job Safety Analysis (JSA)', prefix: 'JSA', version: '1',
    description: 'Before work starts: steps, hazards, controls, PPE and crew sign-on.',
    fields: [
      { id: 'location', type: 'text', label: 'Work location', required: true, width: 'half' },
      { id: 'permit', type: 'text', label: 'Related permit no.', width: 'half' },
      { id: 'work', type: 'textarea', label: 'Work to be done', required: true },
      { id: 's_ppe', type: 'section', label: 'PPE required' },
      ...['Hard hat', 'Safety glasses', 'FR clothing', 'Gloves', 'Hearing protection', 'Face shield', 'Fall protection', 'H2S monitor', 'Respirator']
        .map((x, i): FormField => ({ id: `ppe${i}`, type: 'checkbox', label: x, width: 'half' })),
      { id: 's_steps', type: 'section', label: 'Job steps' },
      { id: 'steps', type: 'table', label: 'Steps, hazards and controls', columns: ['Job step', 'Hazards', 'Controls'], required: true },
      { id: 'stop', type: 'yesno', label: 'Crew told they have stop-work authority', required: true },
      { id: 's_crew', type: 'section', label: 'Crew sign-on' },
      { id: 'crew', type: 'people', label: 'Crew members (each reviewed this JSA)', required: true },
      sig('sig_lead', 'Crew lead / foreman'), sig('sig_sup', 'Supervisor review'),
    ] },
  { key: 'safety.hot_work', module: 'safety', name: 'Hot Work Permit', prefix: 'HWP', version: '1',
    description: 'Welding, cutting, grinding: area check, gas test, fire watch.',
    fields: [
      { id: 'location', type: 'text', label: 'Location / equipment', required: true, width: 'half' },
      { id: 'work', type: 'picklist', label: 'Type of hot work', options: ['Welding', 'Cutting / torch', 'Grinding', 'Brazing / soldering', 'Other'], required: true, width: 'half' },
      { id: 'from', type: 'time', label: 'Valid from', required: true, width: 'half' }, { id: 'to', type: 'time', label: 'Valid to', required: true, width: 'half' },
      { id: 's_area', type: 'section', label: 'Area preparation' },
      pf('combustibles', 'Combustibles removed or covered within 35 ft'), pf('drains', 'Drains, openings and sewers covered'),
      pf('ext', 'Fire extinguisher at the work, inspected'), pf('lines', 'Lines / vessels isolated, drained and purged'),
      { id: 's_gas', type: 'section', label: 'Gas test' }, ...gas('g'),
      { id: 'firewatch', type: 'text', label: 'Fire watch (name)', required: true, width: 'half' },
      { id: 'fw_after', type: 'number', label: 'Fire watch after work', unit: 'min', min: 30, required: true, width: 'half', help: 'At least 30 minutes after hot work ends.' },
      sig('sig_issuer', 'Permit issuer'), sig('sig_receiver', 'Permit receiver (performing work)'),
      { id: 'hp_close', type: 'hold_point', label: 'Permit closed out — area checked after fire watch', required: false },
    ] },
  { key: 'safety.confined_space', module: 'safety', name: 'Confined Space Entry Permit', prefix: 'CSE', version: '1',
    description: 'Permit-required confined space: isolation, atmosphere, attendant, rescue.',
    fields: [
      { id: 'space', type: 'text', label: 'Space / vessel ID', required: true, width: 'half' },
      { id: 'purpose', type: 'text', label: 'Purpose of entry', required: true, width: 'half' },
      { id: 's_iso', type: 'section', label: 'Isolation and preparation' },
      pf('iso', 'All energy sources isolated (LOTO) and blinded'), pf('vent', 'Space ventilated and purged'),
      pf('comms', 'Communication between entrant and attendant tested'), { id: 'rescue', type: 'textarea', label: 'Rescue plan and equipment', required: true },
      { id: 's_gas', type: 'section', label: 'Atmosphere — before entry' }, ...gas('g1'),
      { id: 's_people', type: 'section', label: 'People' },
      { id: 'attendant', type: 'text', label: 'Attendant', required: true, width: 'half' },
      { id: 'entrants', type: 'people', label: 'Authorized entrants', required: true },
      sig('sig_sup', 'Entry supervisor'), sig('sig_att', 'Attendant'),
      { id: 'hp_close', type: 'hold_point', label: 'Permit cancelled — all entrants out, space secured', required: false },
    ] },
  { key: 'safety.loto', module: 'safety', name: 'Lockout / Tagout — Energy Isolation', prefix: 'LOTO', version: '1',
    description: 'Every energy source isolated, locked, tagged and verified zero energy.',
    fields: [
      { id: 'equip', type: 'text', label: 'Equipment', required: true, width: 'half' },
      { id: 'reason', type: 'text', label: 'Reason for isolation', required: true, width: 'half' },
      { id: 'points', type: 'table', label: 'Isolation points', columns: ['Energy source', 'Isolation point', 'Lock / tag no.', 'Verified by'], required: true },
      pf('tryout', 'Try-out performed — zero energy verified'), pf('stored', 'Stored energy released (pressure, springs, capacitors)'),
      { id: 'workers', type: 'people', label: 'Workers with personal locks applied', required: true },
      sig('sig_auth', 'Authorized employee'), sig('sig_sup', 'Supervisor'),
      { id: 'hp_release', type: 'hold_point', label: 'Locks removed and equipment returned to service', required: false },
    ] },
  { key: 'safety.gas_test', module: 'safety', name: 'Gas Test Record', prefix: 'GT', version: '1',
    description: 'Atmospheric test with acceptance limits.',
    fields: [{ id: 'location', type: 'text', label: 'Location tested', required: true }, ...gas('g'), sig('sig_tester', 'Tested by')] },
  { key: 'safety.toolbox', module: 'safety', name: 'Toolbox Talk', prefix: 'TBT', version: '1',
    description: 'Safety meeting topic, discussion and attendance.',
    fields: [
      { id: 'topic', type: 'text', label: 'Topic', required: true, width: 'half' }, { id: 'presenter', type: 'text', label: 'Presented by', required: true, width: 'half' },
      { id: 'notes', type: 'textarea', label: 'Discussion / questions raised' },
      { id: 'attendees', type: 'people', label: 'Attendees', required: true }, sig('sig_pres', 'Presenter'),
    ] },
  { key: 'safety.daily_inspection', module: 'safety', name: 'Daily Safety Inspection', prefix: 'DSI', version: '1',
    description: 'Site walk checklist with deficiencies.',
    fields: [
      { id: 'area', type: 'text', label: 'Area inspected', required: true },
      ...['Housekeeping and walkways', 'PPE worn correctly', 'Scaffolds inspected and tagged', 'Excavations protected and inspected', 'Barricades and signs in place',
        'Fire extinguishers charged and accessible', 'Ladders in good condition, tied off', 'Electrical cords and GFCI', 'Permits posted at the work', 'Rigging and slings inspected']
        .map((x, i) => pf(`c${i}`, x)),
      { id: 'defs', type: 'table', label: 'Deficiencies found', columns: ['Deficiency', 'Action', 'Responsible', 'Corrected'] },
      sig('sig_insp', 'Inspected by'),
    ] },
  { key: 'safety.incident', module: 'safety', name: 'Incident / Near Miss Report', prefix: 'INC', version: '1',
    description: 'What happened, immediate actions, cause, corrective actions.',
    fields: [
      { id: 'type', type: 'picklist', label: 'Type', options: ['Near miss', 'First aid', 'Recordable injury', 'Property damage', 'Environmental release', 'Vehicle'], required: true, width: 'half' },
      { id: 'when', type: 'time', label: 'Time of event', required: true, width: 'half' },
      { id: 'location', type: 'text', label: 'Location', required: true },
      { id: 'what', type: 'textarea', label: 'What happened', required: true }, { id: 'immediate', type: 'textarea', label: 'Immediate actions taken', required: true },
      { id: 'cause', type: 'textarea', label: 'Root cause' },
      { id: 'actions', type: 'table', label: 'Corrective actions', columns: ['Action', 'Owner', 'Due date'] },
      { id: 'photo', type: 'photo', label: 'Photo' },
      sig('sig_rep', 'Reported by'), sig('sig_sup', 'Supervisor review'),
    ] },
  { key: 'safety.lift_plan', module: 'safety', name: 'Lift Plan', prefix: 'LIFT', version: '1',
    description: 'Crane, load, rigging and capacity check. Over 75 % of chart is a critical lift.',
    fields: [
      { id: 'crane', type: 'text', label: 'Crane make / model / ID', required: true, width: 'half' }, { id: 'operator', type: 'text', label: 'Operator (certified)', required: true, width: 'half' },
      { id: 'load', type: 'number', label: 'Total load incl. rigging', unit: 'lb', required: true, width: 'half' },
      { id: 'radius', type: 'number', label: 'Max radius', unit: 'ft', required: true, width: 'half' },
      { id: 'pct', type: 'number', label: 'Percent of chart capacity', unit: '%', max: 75, required: true, width: 'half', help: 'Over 75 % needs a critical lift plan.' },
      { id: 'wind', type: 'number', label: 'Wind speed at lift', unit: 'mph', max: 20, required: true, width: 'half' },
      pf('ground', 'Ground conditions and outriggers / mats checked'), pf('rigging', 'Rigging inspected and rated for the load'),
      pf('lines', 'Power lines and obstructions cleared'), pf('zone', 'Lift zone barricaded'),
      sig('sig_op', 'Crane operator'), sig('sig_rig', 'Rigger / signal person'), sig('sig_sup', 'Lift supervisor'),
    ] },
  { key: 'safety.excavation', module: 'safety', name: 'Excavation Inspection (Competent Person)', prefix: 'EXC', version: '1',
    description: 'Daily excavation and trench inspection.',
    fields: [
      { id: 'loc', type: 'text', label: 'Excavation location', required: true, width: 'half' },
      { id: 'depth', type: 'number', label: 'Depth', unit: 'ft', required: true, width: 'half' },
      { id: 'soil', type: 'picklist', label: 'Soil type', options: ['Stable rock', 'Type A', 'Type B', 'Type C'], required: true, width: 'half' },
      { id: 'protect', type: 'picklist', label: 'Protective system', options: ['Sloping', 'Benching', 'Shoring', 'Trench box', 'None (under 5 ft, stable rock)'], required: true, width: 'half' },
      pf('one_call', 'One-call ticket valid and utilities marked'), pf('spoil', 'Spoil pile at least 2 ft from edge'),
      pf('egress', 'Ladder within 25 ft of workers (4 ft and deeper)'), pf('water', 'No water accumulation'), pf('atmos', 'Atmosphere tested if over 4 ft and hazards possible'),
      sig('sig_cp', 'Competent person'),
    ] },
];

/** Every standard form: safety (the base module) plus one set per QC trade. */
// The sheets carried over from the trade apps' own blank-form packs (generated from their
// templates; see formLibraryApps.json). Where one covers the same record as an earlier Draco
// form it takes that form's key, so plans and records that point at the key keep working.
// formLibraryGw.json: the civil / building program forms (QA, CS, EL, ME, FC series).
// formLibrarySections.json: one form per module section that had none, built from the section's own fields.
const APP_KEYS = new Set((APP_FORMS as FormDef[]).map((f) => f.key));
export const FORM_LIBRARY: FormDef[] = [...SAFETY_FORMS, ...QC_FORM_LIBRARY.filter((f) => !APP_KEYS.has(f.key)), ...(APP_FORMS as FormDef[]), ...(GW_FORMS as FormDef[]), ...(SECTION_FORMS as FormDef[])];

export const libraryFor = (module?: string) => FORM_LIBRARY.filter((f) => !module || f.module === module);
export const libraryForm = (key: string) => FORM_LIBRARY.find((f) => f.key === key);
