/* Iso Sketch - piping catalog: sizes, schedules, fitting dimensions, component types. */
window.IsoSketch = window.IsoSketch || {};
(function (A) {
  'use strict';

  /* ---- Nominal pipe sizes (ASME B36.10 / B36.19) ---- */
  var SIZES = [
    { k: '1/2',   nps: 0.5,  od: 0.840 },
    { k: '3/4',   nps: 0.75, od: 1.050 },
    { k: '1',     nps: 1,    od: 1.315 },
    { k: '1-1/4', nps: 1.25, od: 1.660 },
    { k: '1-1/2', nps: 1.5,  od: 1.900 },
    { k: '2',     nps: 2,    od: 2.375 },
    { k: '2-1/2', nps: 2.5,  od: 2.875 },
    { k: '3',     nps: 3,    od: 3.500 },
    { k: '4',     nps: 4,    od: 4.500 },
    { k: '6',     nps: 6,    od: 6.625 },
    { k: '8',     nps: 8,    od: 8.625 },
    { k: '10',    nps: 10,   od: 10.750 },
    { k: '12',    nps: 12,   od: 12.750 },
    { k: '14',    nps: 14,   od: 14.000 },
    { k: '16',    nps: 16,   od: 16.000 },
    { k: '18',    nps: 18,   od: 18.000 },
    { k: '20',    nps: 20,   od: 20.000 },
    { k: '24',    nps: 24,   od: 24.000 }
  ];

  var SIZE_BY_KEY = {};
  SIZES.forEach(function (s) { SIZE_BY_KEY[s.k] = s; });

  /* ---- Wall thickness, inches. Keyed by size then schedule. ---- */
  var WALLS = {
    '1/2':   { '10': 0.083, '40': 0.109, '80': 0.147, '160': 0.188, 'STD': 0.109, 'XS': 0.147, 'XXS': 0.294 },
    '3/4':   { '10': 0.083, '40': 0.113, '80': 0.154, '160': 0.219, 'STD': 0.113, 'XS': 0.154, 'XXS': 0.308 },
    '1':     { '10': 0.109, '40': 0.133, '80': 0.179, '160': 0.250, 'STD': 0.133, 'XS': 0.179, 'XXS': 0.358 },
    '1-1/4': { '10': 0.109, '40': 0.140, '80': 0.191, '160': 0.250, 'STD': 0.140, 'XS': 0.191, 'XXS': 0.382 },
    '1-1/2': { '10': 0.109, '40': 0.145, '80': 0.200, '160': 0.281, 'STD': 0.145, 'XS': 0.200, 'XXS': 0.400 },
    '2':     { '10': 0.109, '40': 0.154, '80': 0.218, '160': 0.344, 'STD': 0.154, 'XS': 0.218, 'XXS': 0.436 },
    '2-1/2': { '10': 0.120, '40': 0.203, '80': 0.276, '160': 0.375, 'STD': 0.203, 'XS': 0.276, 'XXS': 0.552 },
    '3':     { '10': 0.120, '40': 0.216, '80': 0.300, '160': 0.438, 'STD': 0.216, 'XS': 0.300, 'XXS': 0.600 },
    '4':     { '10': 0.120, '40': 0.237, '80': 0.337, '120': 0.438, '160': 0.531, 'STD': 0.237, 'XS': 0.337, 'XXS': 0.674 },
    '6':     { '10': 0.134, '40': 0.280, '80': 0.432, '120': 0.562, '160': 0.719, 'STD': 0.280, 'XS': 0.432, 'XXS': 0.864 },
    '8':     { '10': 0.148, '20': 0.250, '30': 0.277, '40': 0.322, '60': 0.406, '80': 0.500, '100': 0.594, '120': 0.719, '140': 0.812, '160': 0.906, 'STD': 0.322, 'XS': 0.500, 'XXS': 0.875 },
    '10':    { '10': 0.165, '20': 0.250, '30': 0.307, '40': 0.365, '60': 0.500, '80': 0.594, '100': 0.719, '120': 0.844, '140': 1.000, '160': 1.125, 'STD': 0.365, 'XS': 0.500, 'XXS': 1.000 },
    '12':    { '10': 0.180, '20': 0.250, '30': 0.330, '40': 0.406, '60': 0.562, '80': 0.688, '100': 0.844, '120': 1.000, '140': 1.125, '160': 1.312, 'STD': 0.375, 'XS': 0.500, 'XXS': 1.000 },
    '14':    { '10': 0.250, '20': 0.312, '30': 0.375, '40': 0.438, '60': 0.594, '80': 0.750, '100': 0.938, '120': 1.094, '140': 1.250, '160': 1.406, 'STD': 0.375, 'XS': 0.500 },
    '16':    { '10': 0.250, '20': 0.312, '30': 0.375, '40': 0.500, '60': 0.656, '80': 0.844, '100': 1.031, '120': 1.219, '140': 1.438, '160': 1.594, 'STD': 0.375, 'XS': 0.500 },
    '18':    { '10': 0.250, '20': 0.312, '30': 0.438, '40': 0.562, '60': 0.750, '80': 0.938, '100': 1.156, '120': 1.375, '140': 1.562, '160': 1.781, 'STD': 0.375, 'XS': 0.500 },
    '20':    { '10': 0.250, '20': 0.375, '30': 0.500, '40': 0.594, '60': 0.812, '80': 1.031, '100': 1.281, '120': 1.500, '140': 1.750, '160': 1.969, 'STD': 0.375, 'XS': 0.500 },
    '24':    { '10': 0.250, '20': 0.375, '30': 0.562, '40': 0.688, '60': 0.969, '80': 1.219, '100': 1.531, '120': 1.812, '140': 2.062, '160': 2.344, 'STD': 0.375, 'XS': 0.500 }
  };

  /* Stainless "S" schedules, ASME B36.19. A 40S wall is not always a 40 wall
     (12" and up part company), so they are their own columns rather than an
     alias, and a stainless spec defaults to them. */
  var WALLS_S = {
    '1/2': { '5S': 0.065, '10S': 0.083, '40S': 0.109, '80S': 0.147 },
    '3/4': { '5S': 0.065, '10S': 0.083, '40S': 0.113, '80S': 0.154 },
    '1': { '5S': 0.065, '10S': 0.109, '40S': 0.133, '80S': 0.179 },
    '1-1/4': { '5S': 0.065, '10S': 0.109, '40S': 0.140, '80S': 0.191 },
    '1-1/2': { '5S': 0.065, '10S': 0.109, '40S': 0.145, '80S': 0.200 },
    '2': { '5S': 0.065, '10S': 0.109, '40S': 0.154, '80S': 0.218 },
    '2-1/2': { '5S': 0.083, '10S': 0.120, '40S': 0.203, '80S': 0.276 },
    '3': { '5S': 0.083, '10S': 0.120, '40S': 0.216, '80S': 0.300 },
    '4': { '5S': 0.083, '10S': 0.120, '40S': 0.237, '80S': 0.337 },
    '6': { '5S': 0.109, '10S': 0.134, '40S': 0.280, '80S': 0.432 },
    '8': { '5S': 0.109, '10S': 0.148, '40S': 0.322, '80S': 0.500 },
    '10': { '5S': 0.134, '10S': 0.165, '40S': 0.365, '80S': 0.500 },
    '12': { '5S': 0.156, '10S': 0.180, '40S': 0.375, '80S': 0.500 },
    '14': { '5S': 0.156, '10S': 0.188 },
    '16': { '5S': 0.165, '10S': 0.188 },
    '18': { '5S': 0.165, '10S': 0.188 },
    '20': { '5S': 0.188, '10S': 0.218 },
    '24': { '5S': 0.218, '10S': 0.250 }
  };
  Object.keys(WALLS_S).forEach(function (k) {
    if (!WALLS[k]) return;
    Object.keys(WALLS_S[k]).forEach(function (s) { WALLS[k][s] = WALLS_S[k][s]; });
  });

  var SCHEDULES = ['5S', '10S', '10', '20', '30', '40S', '40', '60', '80S', '80', '100', '120', '140', '160', 'STD', 'XS', 'XXS'];

  /* ---- Fitting dimensions (nominal, ASME B16.9 / B16.5 / B16.10). Inches. ---- */

  /* Tee: center to end, run and branch, equal tee. */
  var TEE_CE = {
    '1/2': 1.00, '3/4': 1.12, '1': 1.50, '1-1/4': 1.88, '1-1/2': 2.25, '2': 2.50,
    '2-1/2': 3.00, '3': 3.38, '4': 4.12, '6': 5.62, '8': 7.00, '10': 8.50,
    '12': 10.00, '14': 11.00, '16': 12.00, '18': 13.50, '20': 15.00, '24': 17.00
  };

  /* Concentric / eccentric reducer, end to end, keyed by the LARGE size. */
  var RED_LEN = {
    '3/4': 2.00, '1': 2.00, '1-1/4': 2.00, '1-1/2': 2.50, '2': 3.00, '2-1/2': 3.50,
    '3': 3.50, '4': 4.00, '6': 5.50, '8': 6.00, '10': 7.00, '12': 8.00,
    '14': 13.00, '16': 14.00, '18': 15.00, '20': 20.00, '24': 20.00
  };

  /* Flanged fitting, class 150, center to face. ASME B16.1 / B16.5.

     Not derivable from the weld figure, and not in one direction either: a
     flanged fitting is effectively short radius with flanges on the ends, so
     against a long-radius butt-weld elbow it is LONGER below about 4" and
     SHORTER above it. A 2" is 4.50 against 3.00; a 12" is 12.00 against 18.00.
     Guessing it from 1.5 x NPS would hand back cut lengths that are wrong both
     ways depending on the size, which is the worst kind of wrong. */
  var FLG_CF = {
    '1': 3.50, '1-1/4': 3.75, '1-1/2': 4.00, '2': 4.50, '2-1/2': 5.00, '3': 5.50,
    '4': 6.50, '6': 8.00, '8': 9.00, '10': 11.00, '12': 12.00, '14': 14.00,
    '16': 15.00, '18': 16.50, '20': 18.00, '24': 22.00
  };

  /* Weld neck flange, 150#: length through hub, and OD of flange. */
  var FLANGE_150 = {
    '1/2':   { lth: 1.88, od: 3.50 },  '3/4':   { lth: 2.06, od: 3.88 },
    '1':     { lth: 2.12, od: 4.25 },  '1-1/4': { lth: 2.25, od: 4.62 },
    '1-1/2': { lth: 2.44, od: 5.00 },  '2':     { lth: 2.50, od: 6.00 },
    '2-1/2': { lth: 2.75, od: 7.00 },  '3':     { lth: 2.75, od: 7.50 },
    '4':     { lth: 3.00, od: 9.00 },  '6':     { lth: 3.50, od: 11.00 },
    '8':     { lth: 4.00, od: 13.50 }, '10':    { lth: 4.00, od: 16.00 },
    '12':    { lth: 4.50, od: 19.00 }, '14':    { lth: 5.00, od: 21.00 },
    '16':    { lth: 5.00, od: 23.50 }, '18':    { lth: 5.50, od: 25.00 },
    '20':    { lth: 5.69, od: 27.50 }, '24':    { lth: 6.00, od: 32.00 }
  };

  /* ---- by pressure class ----
     ASME B16.5 weld neck length through hub (Y), inches, by class. Class 150
     and 300 include the 1/16" raised face; 400 and up do not, so the 1/4"
     face is added where they are used. Nominal figures for laying out - the
     manufacturer's data and the drawing's own dimensions govern. */
  var WN_Y = {
    '150#':  FLANGE_150,
    '300#':  { '1/2': 2.06, '3/4': 2.25, '1': 2.44, '1-1/4': 2.56, '1-1/2': 2.69, '2': 2.75, '2-1/2': 3.00, '3': 3.12, '4': 3.38,
               '6': 3.88, '8': 4.38, '10': 4.62, '12': 5.12, '14': 5.62, '16': 5.75, '18': 6.25, '20': 6.38, '24': 6.62 },
    '600#':  { '1/2': 2.06, '3/4': 2.25, '1': 2.44, '1-1/4': 2.62, '1-1/2': 2.75, '2': 2.88, '2-1/2': 3.12, '3': 3.25, '4': 4.00,
               '6': 4.62, '8': 5.25, '10': 6.00, '12': 6.12, '14': 6.50, '16': 7.00, '18': 7.25, '20': 7.50, '24': 8.00 },
    '900#':  { '1/2': 2.38, '3/4': 2.75, '1': 2.88, '1-1/4': 2.88, '1-1/2': 3.25, '2': 4.00, '2-1/2': 4.12, '3': 4.00, '4': 4.50,
               '6': 5.50, '8': 6.38, '10': 7.25, '12': 7.88, '14': 8.38, '16': 8.50, '18': 9.00, '20': 9.75, '24': 11.50 },
    '1500#': { '1/2': 2.38, '3/4': 2.75, '1': 2.88, '1-1/4': 2.88, '1-1/2': 3.25, '2': 4.00, '2-1/2': 4.12, '3': 4.62, '4': 4.88,
               '6': 6.75, '8': 8.38, '10': 10.00, '12': 11.12, '14': 11.75, '16': 12.25, '18': 12.88, '20': 14.00, '24': 16.00 },
    '2500#': { '1/2': 2.88, '3/4': 3.12, '1': 3.50, '1-1/4': 3.75, '1-1/2': 4.38, '2': 5.00, '2-1/2': 5.62, '3': 6.62, '4': 7.50,
               '6': 10.75, '8': 12.50, '10': 16.50, '12': 18.25 }
  };
  /* ASME B16.10 face to face (raised face) / end to end, gate pattern, by
     class. Ball, plug, globe and check valves are close to it at 300# and
     up; it is the figure used for all of them until the valve's own data
     sheet length is entered on the valve. */
  var VALVE_FF_BY = {
    '300#':  { '1/2': 5.50, '3/4': 6.00, '1': 6.50, '1-1/4': 7.00, '1-1/2': 7.50, '2': 8.50, '2-1/2': 9.50, '3': 11.12, '4': 12.00,
               '6': 15.88, '8': 16.50, '10': 18.00, '12': 19.75, '14': 30.00, '16': 33.00, '18': 36.00, '20': 39.00, '24': 45.00 },
    '600#':  { '1/2': 6.50, '3/4': 7.50, '1': 8.50, '1-1/4': 9.00, '1-1/2': 9.50, '2': 11.50, '2-1/2': 13.00, '3': 14.00, '4': 17.00,
               '6': 22.00, '8': 26.00, '10': 31.00, '12': 33.00, '14': 35.00, '16': 39.00, '18': 43.00, '20': 47.00, '24': 55.00 },
    '900#':  { '1/2': 8.50, '3/4': 9.00, '1': 10.00, '1-1/2': 12.00, '2': 14.50, '2-1/2': 16.50, '3': 15.00, '4': 18.00,
               '6': 24.00, '8': 29.00, '10': 33.00, '12': 38.00, '14': 40.50, '16': 44.50, '18': 48.00, '20': 52.00, '24': 61.00 },
    '1500#': { '1/2': 8.50, '3/4': 9.00, '1': 10.00, '1-1/2': 12.00, '2': 14.50, '2-1/2': 16.50, '3': 18.50, '4': 21.50,
               '6': 27.75, '8': 32.75, '10': 39.00, '12': 44.50, '14': 49.50, '16': 54.50 },
    '2500#': { '1/2': 10.38, '3/4': 10.75, '1': 12.12, '1-1/2': 15.12, '2': 17.75, '2-1/2': 20.00, '3': 22.75, '4': 26.50,
               '6': 36.00, '8': 40.25, '10': 50.00, '12': 56.00 }
  };
  /* Butterfly valves are short: API 609 / B16.10 wafer and lug. */
  var BFLY_FF = { '2': 1.75, '2-1/2': 1.88, '3': 1.88, '4': 2.12, '6': 2.25, '8': 2.50, '10': 2.81, '12': 3.19,
                  '14': 3.62, '16': 4.00, '18': 4.50, '20': 5.00, '24': 6.06 };
  function classKey(rating) {
    var m = String(rating || '').match(/(\d{3,4})/);
    var k = m ? m[1] + '#' : '150#';
    return /THD|SW/i.test(String(rating || '')) ? '150#' : k;
  }
  function wnLength(sizeKey, rating) {
    var ck = classKey(rating), t = WN_Y[ck] || FLANGE_150, y = t[sizeKey];
    if (y == null) y = (FLANGE_150[sizeKey] || { lth: 2 }).lth;
    if (typeof y === 'object') y = y.lth;
    return y + (/^(400|600|900|1500|2500)#$/.test(ck) ? 0.25 : 0);
  }
  function valveFF(kind, sizeKey, rating) {
    if (kind === 'valveBfly') return BFLY_FF[sizeKey] || Math.max(1.75, 0.25 * nps(sizeKey) + 1.2);
    var ck = classKey(rating), t = VALVE_FF_BY[ck];
    var v = (t && t[sizeKey]) || VALVE_FF[sizeKey] || 4 * nps(sizeKey);
    return v;
  }

  /* Flanged/butt-weld valve face to face, 150# gate, used as the default. */
  var VALVE_FF = {
    '1/2': 4.25, '3/4': 4.62, '1': 5.00, '1-1/4': 5.50, '1-1/2': 6.50, '2': 7.00,
    '2-1/2': 7.50, '3': 8.00, '4': 9.00, '6': 10.50, '8': 11.50, '10': 13.00,
    '12': 14.00, '14': 15.00, '16': 16.00, '18': 17.00, '20': 18.00, '24': 20.00
  };

  /* ---- Component types ----
     legs      how many ports the symbol has
     branch    true when the second direction is a branch, not a turn
     inline    sits in the middle of a run, oriented along one direction
     onPipe    attaches anywhere along a pipe (olets)
     bom       description template
  */
  var COMPONENTS = {
    pipe:        { label: 'Pipe',              group: 'Pipe',      legs: 2, unit: 'FT', bom: 'PIPE, {size}, SCH {sched}, {mat}, {pipeEnds}' },

    elbow90:     { label: '90° Elbow, LR', group: 'Fitting',  legs: 2, turn: true,  bom: 'ELBOW 90° LR, {ends}, {size}, SCH {sched}, {mat}' },
    elbow90sr:   { label: '90° Elbow, SR', group: 'Fitting',  legs: 2, turn: true,  bom: 'ELBOW 90° SR, {ends}, {size}, SCH {sched}, {mat}' },
    elbow45:     { label: '45° Elbow, LR', group: 'Fitting',  legs: 2, turn: true,  bom: 'ELBOW 45° LR, {ends}, {size}, SCH {sched}, {mat}' },
    bend:        { label: 'Pipe Bend',          group: 'Fitting',  legs: 2, turn: true,  bom: 'PIPE BEND, {size}, SCH {sched}, {mat}' },

    tee:         { label: 'Tee, Equal',         group: 'Fitting',  legs: 3, branch: true, bom: 'TEE, {ends}, {size}, SCH {sched}, {mat}' },
    teeRed:      { label: 'Tee, Reducing',      group: 'Fitting',  legs: 3, branch: true, dual: true, bom: 'TEE REDUCING, {ends}, {size} x {size2}, SCH {sched}, {mat}' },
    cross:       { label: 'Cross',              group: 'Fitting',  legs: 4, branch: true, bom: 'CROSS, {ends}, {size}, SCH {sched}, {mat}' },

    redCon:      { label: 'Reducer, Concentric', group: 'Fitting', legs: 2, inline: true, dual: true, bom: 'REDUCER CONC, {ends}, {size} x {size2}, SCH {sched}, {mat}' },
    redEcc:      { label: 'Reducer, Eccentric',  group: 'Fitting', legs: 2, inline: true, dual: true, bom: 'REDUCER ECC, {ends}, {size} x {size2}, SCH {sched}, {mat}' },
    swage:       { label: 'Swage Nipple',        group: 'Fitting', legs: 2, inline: true, dual: true, bom: 'SWAGE NIPPLE, {size} x {size2}, SCH {sched}, {mat}' },

    capBw:       { label: 'Cap',                 group: 'Fitting', legs: 1, inline: true, bom: 'CAP, {ends}, {size}, SCH {sched}, {mat}' },
    coupling:    { label: 'Coupling',            group: 'Fitting', legs: 2, inline: true, bom: 'COUPLING, {ends}, {size}, {rating}, {mat}' },
    union:       { label: 'Union',               group: 'Fitting', legs: 2, inline: true, bom: 'UNION, {ends}, {size}, {rating}, {mat}' },
    nipple:      { label: 'Nipple',              group: 'Fitting', legs: 2, inline: true, bom: 'NIPPLE, {ends}, {size}, SCH {sched}, {mat}' },
    halfCoup:    { label: 'Half Coupling',       group: 'Fitting', legs: 2, inline: true, bom: 'HALF COUPLING, {ends}, {size}, {rating}, {mat}' },
    bushing:     { label: 'Reducing Bushing',    group: 'Fitting', legs: 2, inline: true, dual: true, bom: 'REDUCING BUSHING, {size} x {size2}, {rating}, {mat}' },
    plug:        { label: 'Pipe Plug',           group: 'Fitting', legs: 1, inline: true, bom: 'PIPE PLUG, {size}, {rating}, {mat}' },
    redInsert:   { label: 'Reducing Insert',     group: 'Fitting', legs: 2, inline: true, dual: true, bom: 'REDUCING INSERT, SW, {size} x {size2}, {rating}, {mat}' },
    streetElbow: { label: '90° Street Elbow',    group: 'Fitting', legs: 2, turn: true, bom: 'STREET ELBOW 90°, {ends}, {size}, {rating}, {mat}' },
    stubEnd:     { label: 'Stub End',            group: 'Fitting', legs: 2, inline: true, welds: 1, bom: 'STUB END, MSS SP-43, {size}, SCH {sched}, {mat}' },
    lateral:     { label: 'Lateral, 45°',        group: 'Fitting', legs: 3, branch: true, bom: 'LATERAL 45°, {ends}, {size}, SCH {sched}, {mat}' },
    hexNipple:   { label: 'Hex Nipple',          group: 'Fitting', legs: 2, inline: true, bom: 'HEX NIPPLE, {ends}, {size}, SCH {sched}, {mat}' },

    flangeWn:    { label: 'Flange, Weld Neck',   group: 'Flange',  legs: 2, inline: true, bom: 'FLANGE WN {face}, {size}, {rating}, SCH {sched} BORE, {mat}' },
    flangeSo:    { label: 'Flange, Slip-On',     group: 'Flange',  legs: 2, inline: true, bom: 'FLANGE SO {face}, {size}, {rating}, {mat}' },
    flangeBl:    { label: 'Flange, Blind',       group: 'Flange',  legs: 1, inline: true, bom: 'FLANGE BLIND {face}, {size}, {rating}, {mat}' },
    flangeThd:   { label: 'Flange, Threaded',    group: 'Flange',  legs: 2, inline: true, bom: 'FLANGE THREADED {face}, {size}, {rating}, {mat}' },
    flangeLj:    { label: 'Flange, Lap Joint',   group: 'Flange',  legs: 2, inline: true, bom: 'FLANGE LAP JOINT, {size}, {rating}, {mat}' },
    orificeFl:   { label: 'Orifice Flange Set',  group: 'Flange',  legs: 2, inline: true, bom: 'ORIFICE FLANGE SET, {size}, {rating}, {mat}' },
    specBlind:   { label: 'Spectacle Blind',     group: 'Flange',  legs: 2, inline: true, bom: 'SPECTACLE BLIND, {size}, {rating}, {mat}' },
    gasket:      { label: 'Gasket',              group: 'Flange',  legs: 2, inline: true, bom: 'GASKET, {gasket}, {size}, {rating}' },
    gasketRing:  { label: 'Ring Joint Gasket',   group: 'Flange',  legs: 2, inline: true, hidden: true, bom: 'RING JOINT GASKET, OCTAGONAL, {size}, {rating}, {ringMat}' },
    insKit:      { label: 'Insulating Flange Kit', group: 'Flange', legs: 2, inline: true, hidden: true, bom: 'INSULATING FLANGE KIT, TYPE E, G-10 GASKET W/ FULL-LENGTH SLEEVES & DOUBLE WASHERS, {size}, {rating}' },
    boltSet:     { label: 'Stud Bolt Set',       group: 'Flange',  legs: 2, inline: true, hidden: true, bom: 'STUD BOLTS W/ 2 NUTS, {size}, {rating}, {bolt}' },
    /* A flanged joint in one placement: two flanges face to face at the same
       point on the run, hubs out, the gasket between, and Connection
       materials opened on it. Not an element of its own - placing one puts
       the two flanges and the gasket down (tools.placeFitting). */
    flangeSetWn: { label: 'Flange Set, Weld Neck (pair + gasket + studs)', group: 'Flange', legs: 2, inline: true, set: 'flangeWn', noBom: true, bom: '' },
    flangeSetSo: { label: 'Flange Set, Slip-On (pair + gasket + studs)',   group: 'Flange', legs: 2, inline: true, set: 'flangeSo', noBom: true, bom: '' },

    valveGate:   { label: 'Gate Valve',          group: 'Valve',   legs: 2, inline: true, bom: 'GATE VALVE, {ends}, {size}, {rating}, {mat}' },
    valveGlobe:  { label: 'Globe Valve',         group: 'Valve',   legs: 2, inline: true, bom: 'GLOBE VALVE, {ends}, {size}, {rating}, {mat}' },
    valveBall:   { label: 'Ball Valve',          group: 'Valve',   legs: 2, inline: true, bom: 'BALL VALVE, {ends}, {size}, {rating}, {mat}' },
    valveCheck:  { label: 'Check Valve',         group: 'Valve',   legs: 2, inline: true, bom: 'CHECK VALVE, {ends}, {size}, {rating}, {mat}' },
    valveBfly:   { label: 'Butterfly Valve',     group: 'Valve',   legs: 2, inline: true, bom: 'BUTTERFLY VALVE, {ends}, {size}, {rating}, {mat}' },
    valvePlug:   { label: 'Plug Valve',          group: 'Valve',   legs: 2, inline: true, bom: 'PLUG VALVE, {ends}, {size}, {rating}, {mat}' },
    valveNeedle: { label: 'Needle Valve',        group: 'Valve',   legs: 2, inline: true, bom: 'NEEDLE VALVE, {ends}, {size}, {rating}, {mat}' },
    valveRelief: { label: 'Relief Valve',        group: 'Valve',   legs: 2, inline: true, bom: 'RELIEF VALVE, {ends}, {size}, {rating}, {mat}' },
    valveControl:{ label: 'Control Valve',       group: 'Valve',   legs: 2, inline: true, bom: 'CONTROL VALVE, {ends}, {size}, {rating}, {mat}' },
    valveDbb:    { label: 'Double Block & Bleed Valve', group: 'Valve', legs: 2, inline: true, bom: 'DOUBLE BLOCK & BLEED VALVE, {ends}, {size}, {rating}, {mat}' },

    /* ---- specialty items ----
       Strainers, a steam trap, and a monolithic insulating joint. A temporary
       (cone) strainer goes between two flange faces, like a gasket: no weld,
       not a joint of its own. */
    strainerY:      { label: 'Y-Strainer',             group: 'Specialty', legs: 2, inline: true, valveLike: true, tagPx: 'STR', bom: 'Y-STRAINER, {ends}, {size}, {rating}, {mat}, SS SCREEN' },
    strainerBasket: { label: 'Basket Strainer',        group: 'Specialty', legs: 2, inline: true, valveLike: true, tagPx: 'STR', bom: 'BASKET STRAINER, {ends}, {size}, {rating}, {mat}, SS BASKET' },
    strainerTemp:   { label: 'Temporary Cone Strainer', group: 'Specialty', legs: 2, inline: true, betweenFaces: true, welds: 0, bom: 'TEMPORARY CONE STRAINER, {size}, {rating}, SS PERFORATED' },
    trapSteam:      { label: 'Steam Trap',             group: 'Specialty', legs: 2, inline: true, valveLike: true, tagPx: 'ST', bom: 'STEAM TRAP, {ends}, {size}, {rating}' },
    insJoint:       { label: 'Insulating Joint, Monolithic', group: 'Specialty', legs: 2, inline: true, valveLike: true, tagPx: 'IJ', bom: 'INSULATING JOINT, MONOLITHIC, {ends}, {size}, {rating}, {mat}' },

    /* Instruments ride a run like an olet - a connection on the pipe with
       the instrument on the end of it - and carry an ISA balloon tag. The
       instrument itself is usually free-issued, so the BOM line is the
       connection. */
    instPI:      { label: 'Pressure Gauge',        group: 'Instrument', onPipe: true, inst: 'PI', bom: 'PRESSURE GAUGE CONNECTION, {size2} ON {size} RUN, {rating}, {mat}' },
    instPT:      { label: 'Pressure Transmitter',  group: 'Instrument', onPipe: true, inst: 'PT', bom: 'PRESSURE TRANSMITTER CONNECTION, {size2} ON {size} RUN, {rating}, {mat}' },
    instTI:      { label: 'Thermowell / Temp Gauge', group: 'Instrument', onPipe: true, inst: 'TI', bom: 'THERMOWELL CONNECTION, {size2} ON {size} RUN, {rating}, {mat}' },
    instTT:      { label: 'Temperature Transmitter', group: 'Instrument', onPipe: true, inst: 'TT', bom: 'TEMPERATURE TRANSMITTER CONNECTION, {size2} ON {size} RUN, {rating}, {mat}' },
    instSP:      { label: 'Sample Point',          group: 'Instrument', onPipe: true, inst: 'SP', bom: 'SAMPLE CONNECTION, {size2} ON {size} RUN, {rating}, {mat}' },
    instVD:      { label: 'Vent / Drain',          group: 'Instrument', onPipe: true, inst: 'VD', bom: 'VENT / DRAIN CONNECTION, {size2} ON {size} RUN, {rating}, {mat}' },

    /* ---- grooved (Victaulic-type) ----
       A grooved line is made up with couplings, not welds. Elbows, tees,
       reducers, caps and valves are the ordinary components with their Ends
       set to Grooved; what is here is what only a grooved system has. A
       coupling at every grooved joint is counted on the BOM by itself (rigid
       unless the run is set to flexible) - place one of these only where the
       joint is something other than the default, or to tag it. `grvJoint` says
       what kind of joint the part makes. Style numbers are Victaulic's, given
       as "or equal" on the BOM so a spec that names another maker still reads. */
    grvCoupRigid: { label: 'Grooved Coupling, Rigid',    group: 'Grooved', legs: 2, inline: true, grvJoint: 'rigid', bom: 'COUPLING, GROOVED, RIGID (VICTAULIC STYLE 107 OR EQ), {size}, {mat}' },
    grvCoupFlex:  { label: 'Grooved Coupling, Flexible', group: 'Grooved', legs: 2, inline: true, grvJoint: 'flex',  bom: 'COUPLING, GROOVED, FLEXIBLE (VICTAULIC STYLE 77 OR EQ), {size}, {mat}' },
    grvRedCoup:   { label: 'Grooved Reducing Coupling',  group: 'Grooved', legs: 2, inline: true, dual: true, grvJoint: 'reducing', bom: 'COUPLING, GROOVED, REDUCING (VICTAULIC STYLE 750 OR EQ), {size} x {size2}, {mat}' },
    grvFlgAdapter:{ label: 'Grooved Flange Adapter',     group: 'Grooved', legs: 2, inline: true, grvJoint: 'flange', flgFace: true, bom: 'FLANGE ADAPTER, GROOVED x {rating} FLG (VICTAULIC STYLE 741 OR EQ), {size}, {mat}' },
    grvMechTee:   { label: 'Mechanical Tee, Grooved Outlet',  group: 'Grooved', onPipe: true, grvJoint: 'mechTee', noWeld: true, bom: 'MECHANICAL TEE, GROOVED OUTLET (VICTAULIC STYLE 921 OR EQ), {size} x {size2}, {mat}' },
    grvMechTeeThd:{ label: 'Mechanical Tee, Threaded Outlet', group: 'Grooved', onPipe: true, grvJoint: 'mechTee', noWeld: true, bom: 'MECHANICAL TEE, THREADED OUTLET (VICTAULIC STYLE 920 OR EQ), {size} x {size2}, {mat}' },

    /* ---- HDPE ----
       Pipe, elbows, tees and reducers are the ordinary components with Ends
       set to Butt fusion or Electrofusion (an HDPE spec sets that). What is
       here is what only an HDPE line has. A flange adapter is fused on and
       bolts up through its ductile iron backup ring; an MJ adapter is fused
       on and goes into a ductile iron mechanical-joint bell. */
    hdpeFlgAdapter: { label: 'Flange Adapter + Backup Ring', group: 'HDPE', legs: 2, inline: true, flgFace: true, flangeLike: true, hdpe: true,
                      bom: 'FLANGE ADAPTER (STUB END), HDPE, {size}, {sched}, {mat}, W/ DUCTILE IRON BACKUP RING, {rating} DRILLING' },
    hdpeMjAdapter:  { label: 'MJ Adapter (HDPE to DI)', group: 'HDPE', legs: 2, inline: true, flangeLike: true, hdpe: true,
                      bom: 'MJ ADAPTER, HDPE x DUCTILE IRON MECHANICAL JOINT, {size}, {sched}, {mat}, W/ MJ ACCESSORY KIT (RESTRAINED GLAND, GASKET, T-BOLTS) & STIFFENER' },
    efCoupling:     { label: 'Electrofusion Coupling', group: 'HDPE', legs: 2, inline: true, hdpe: true, welds: 1, efJoint: true,
                      bom: 'COUPLING, ELECTROFUSION, {size}, {sched}, {mat}' },
    hdpeSaddle:     { label: 'Branch Saddle, Electrofusion', group: 'HDPE', onPipe: true, hdpe: true, efJoint: true,
                      bom: 'BRANCH SADDLE, ELECTROFUSION, {size2} OUTLET ON {size} MAIN, {mat}' },

    /* ---- fire protection ----
       NFPA 24 underground (PIV, OS&Y, check, backflow assemblies, hydrant,
       FDC), NFPA 13 risers (alarm check, dry pipe, flow and pressure
       switches, sprinklers) and NFPA 15/16/20 work (deluge, preaction, foam,
       fire pump, jockey pump, test header). Valves are listed/approved
       (UL/FM) and supervised; the BOM says so. Ends from the spec - MJ on a
       ductile iron main, grooved or flanged on a riser. */
    valvePiv:        { label: 'Post Indicator Valve (PIV)',         group: 'Fire', legs: 2, inline: true, valveLike: true, fireValve: true, tagPx: 'PIV',
                       bom: 'POST INDICATOR VALVE, RESILIENT WEDGE GATE, UL/FM, W/ INDICATOR POST & TAMPER SWITCH, {ends}, {size}, {rating}, {mat}' },
    valveOsy:        { label: 'OS&Y Gate Valve (fire)',              group: 'Fire', legs: 2, inline: true, valveLike: true, fireValve: true, tagPx: 'OSY',
                       bom: 'OS&Y GATE VALVE, RESILIENT WEDGE, UL/FM, W/ TAMPER SWITCH, {ends}, {size}, {rating}, {mat}' },
    valveFireBfly:   { label: 'Butterfly Valve, Indicating (fire)',  group: 'Fire', legs: 2, inline: true, valveLike: true, fireValve: true, tagPx: 'BFV',
                       bom: 'BUTTERFLY VALVE, INDICATING, GEAR OPERATOR, UL/FM, W/ TAMPER SWITCH, {ends}, {size}, {rating}, {mat}' },
    valveFireCheck:  { label: 'Check Valve (fire)',                  group: 'Fire', legs: 2, inline: true, valveLike: true, fireValve: true, noStem: true, tagPx: 'CV',
                       bom: 'CHECK VALVE, SWING, UL/FM, {ends}, {size}, {rating}, {mat}' },
    valveDcda:       { label: 'Double Check Detector Assembly',      group: 'Fire', legs: 2, inline: true, valveLike: true, fireValve: true, noStem: true, tagPx: 'DCDA',
                       bom: 'DOUBLE CHECK DETECTOR ASSEMBLY (DCDA), UL/FM, W/ OS&Y GATES, BYPASS METER & TEST COCKS, {ends}, {size}, {rating}' },
    valveRpda:       { label: 'Reduced Pressure Detector Assembly',  group: 'Fire', legs: 2, inline: true, valveLike: true, fireValve: true, noStem: true, tagPx: 'RPDA',
                       bom: 'REDUCED PRESSURE DETECTOR ASSEMBLY (RPDA), UL/FM, W/ OS&Y GATES, BYPASS METER & TEST COCKS, {ends}, {size}, {rating}' },
    valveAlarmCheck: { label: 'Alarm Check Valve (wet riser)',       group: 'Fire', legs: 2, inline: true, valveLike: true, fireValve: true, noStem: true, tagPx: 'ACV',
                       bom: 'ALARM CHECK VALVE, UL/FM, W/ RETARD CHAMBER, TRIM, GAUGES & ALARM PRESSURE SWITCH, {ends}, {size}, {rating}' },
    valveDryPipe:    { label: 'Dry Pipe Valve',                      group: 'Fire', legs: 2, inline: true, valveLike: true, fireValve: true, noStem: true, tagPx: 'DPV',
                       bom: 'DRY PIPE VALVE, UL/FM, W/ TRIM, ACCELERATOR & LOW AIR SUPERVISORY SWITCH, {ends}, {size}, {rating}' },
    valveDeluge:     { label: 'Deluge Valve',                        group: 'Fire', legs: 2, inline: true, valveLike: true, fireValve: true, noStem: true, tagPx: 'DV',
                       bom: 'DELUGE VALVE, UL/FM, W/ TRIM & RELEASE (ELECTRIC / HYDRAULIC / PNEUMATIC PER DESIGN), {ends}, {size}, {rating}' },
    valvePreaction:  { label: 'Preaction Valve',                     group: 'Fire', legs: 2, inline: true, valveLike: true, fireValve: true, noStem: true, tagPx: 'PAV',
                       bom: 'PREACTION VALVE, UL/FM, W/ TRIM, SUPERVISORY AIR & RELEASING PANEL INTERFACE, {ends}, {size}, {rating}' },
    valvePrvFire:    { label: 'Pressure Reducing Valve (fire)',      group: 'Fire', legs: 2, inline: true, valveLike: true, fireValve: true, tagPx: 'PRV',
                       bom: 'PRESSURE REDUCING VALVE, UL/FM, {ends}, {size}, {rating}' },
    valveHose:       { label: 'Hose Valve, 2-1/2"',                  group: 'Fire', legs: 2, inline: true, valveLike: true, fireValve: true, tagPx: 'HV',
                       bom: 'HOSE VALVE, ANGLE, 2-1/2" NST, UL/FM, W/ CAP & CHAIN, {size} INLET' },
    valveInspTest:   { label: "Inspector's Test & Drain",            group: 'Fire', legs: 2, inline: true, valveLike: true, fireValve: true, tagPx: 'ITD',
                       bom: "INSPECTOR'S TEST & DRAIN VALVE W/ SIGHT GLASS & ORIFICE, UL/FM, {size}" },
    foamProp:        { label: 'Foam Proportioner',                   group: 'Fire', legs: 2, inline: true, valveLike: true, tagPx: 'FPR',
                       bom: 'FOAM PROPORTIONER (RATIO CONTROLLER), UL/FM, {ends}, {size}' },
    firePump:        { label: 'Fire Pump',                           group: 'Fire', legs: 2, inline: true, valveLike: true, tagPx: 'FP', noWt: true,
                       bom: 'FIRE PUMP, UL/FM, NFPA 20, RATED GPM @ PSI PER DATA SHEET, {size} DISCHARGE' },
    jockeyPump:      { label: 'Jockey Pump',                         group: 'Fire', legs: 2, inline: true, valveLike: true, tagPx: 'JP', noWt: true,
                       bom: 'JOCKEY (PRESSURE MAINTENANCE) PUMP, {size}' },
    testHeader:      { label: 'Fire Pump Test Header',               group: 'Fire', legs: 1, inline: true, valveLike: true, tagPx: 'TH',
                       bom: 'FIRE PUMP TEST HEADER W/ 2-1/2" HOSE VALVES, CAPS & CHAINS, {size}' },
    fdc:             { label: 'Fire Department Connection',          group: 'Fire', legs: 1, inline: true, valveLike: true, tagPx: 'FDC',
                       bom: 'FIRE DEPARTMENT CONNECTION, 2-WAY, 2-1/2" NST INLETS W/ CLAPPERS, CAPS & CHAINS, {size} OUTLET' },
    hydrant:         { label: 'Fire Hydrant',                        group: 'Fire', legs: 1, inline: true, valveLike: true, tagPx: 'FH',
                       bom: 'FIRE HYDRANT, DRY BARREL, AWWA C502, UL/FM, 5-1/4" MAIN VALVE, 2 x 2-1/2" HOSE & 1 x 4-1/2" PUMPER NOZZLES, {size} MJ SHOE' },
    sprUpright:      { label: 'Sprinkler, Upright',                  group: 'Fire', onPipe: true, noWeld: true, spr: 'up',
                       bom: 'SPRINKLER, UPRIGHT, STANDARD RESPONSE, UL/FM, {size2} NPT (K-FACTOR & TEMP PER DESIGN)' },
    sprPendent:      { label: 'Sprinkler, Pendent',                  group: 'Fire', onPipe: true, noWeld: true, spr: 'pend',
                       bom: 'SPRINKLER, PENDENT, STANDARD RESPONSE, UL/FM, {size2} NPT, W/ ESCUTCHEON (K-FACTOR & TEMP PER DESIGN)' },
    sprSidewall:     { label: 'Sprinkler, Sidewall',                 group: 'Fire', onPipe: true, noWeld: true, spr: 'side',
                       bom: 'SPRINKLER, HORIZONTAL SIDEWALL, UL/FM, {size2} NPT (K-FACTOR & TEMP PER DESIGN)' },
    flowSwitch:      { label: 'Waterflow Switch (vane)',             group: 'Fire', onPipe: true, noWeld: true, inst: 'FS',
                       bom: 'WATERFLOW SWITCH, VANE TYPE, UL/FM, FOR {size} PIPE' },
    pressSwitch:     { label: 'Alarm Pressure Switch',               group: 'Fire', onPipe: true, inst: 'PS',
                       bom: 'ALARM PRESSURE SWITCH, UL/FM, {size2} CONNECTION ON {size} RUN' },

    /* ---- buried: cathodic protection ----
       A test station brings lead wires up from the pipe, each one fastened by
       an exothermic (Cadweld-type) weld - not a pressure weld, so not on the
       weld map. The station type sets how many leads: potential 2, anode 3,
       insulating joint, casing or foreign-line bond 4. */
    cpTestStation:   { label: 'CP Test Station',                     group: 'Buried', onPipe: true, noWeld: true, inst: 'TS', cp: 'ts',
                       bom: 'CP TEST STATION, {tsType}, W/ TERMINAL BOARD & LOCKING CAP' },
    cpCadweld:       { label: 'Exothermic (Cadweld) Connection',     group: 'Buried', onPipe: true, noWeld: true, cp: 'weld',
                       bom: 'EXOTHERMIC WELD CONNECTION (CADWELD OR EQ), #{wire} AWG TO {size} PIPE, W/ MOLD, WELD METAL & COATING REPAIR CAP' },
    mjKit:           { label: 'MJ Accessory Kit', group: 'Fitting', hidden: true, noBom: true, bom: 'MJ ACCESSORY KIT, {size}' },
    thrustBlock:     { label: 'Thrust Block', group: 'Buried', hidden: true, noBom: true, bom: 'CONCRETE THRUST BLOCK' },
    cpAnode:         { label: 'Galvanic Anode',                      group: 'Buried', onPipe: true, noWeld: true, inst: 'AN', cp: 'anode',
                       bom: 'GALVANIC ANODE, MAGNESIUM H-1, 17 LB PACKAGED, W/ 10 FT #12 AWG LEAD' },

    /* ---- expansion joints ----
       Inline, and they behave like a valve where it counts: Ends from the spec
       (flanged ones bring mating flanges and go on the flange map), a tag
       (EJ-1...), and a face-to-face that comes out of the run. The length is
       the overall length off the maker's data sheet - set it on the joint;
       until then a typical figure is used and the sheet says so. */
    expBellows:   { label: 'Expansion Joint, Bellows',        group: 'Expansion', legs: 2, inline: true, valveLike: true, ej: 'bellows',   bom: 'EXPANSION JOINT, METAL BELLOWS, SINGLE, {ends}, {size}, {rating}, {mat}' },
    expTied:      { label: 'Expansion Joint, Bellows, Tied',  group: 'Expansion', legs: 2, inline: true, valveLike: true, ej: 'tied',      bom: 'EXPANSION JOINT, METAL BELLOWS, TIED, {ends}, {size}, {rating}, {mat}' },
    expUniversal: { label: 'Expansion Joint, Universal',      group: 'Expansion', legs: 2, inline: true, valveLike: true, ej: 'universal', bom: 'EXPANSION JOINT, UNIVERSAL, TIED, {ends}, {size}, {rating}, {mat}' },
    expHinged:    { label: 'Expansion Joint, Hinged',         group: 'Expansion', legs: 2, inline: true, valveLike: true, ej: 'hinged',    bom: 'EXPANSION JOINT, HINGED, {ends}, {size}, {rating}, {mat}' },
    expGimbal:    { label: 'Expansion Joint, Gimbal',         group: 'Expansion', legs: 2, inline: true, valveLike: true, ej: 'gimbal',    bom: 'EXPANSION JOINT, GIMBAL, {ends}, {size}, {rating}, {mat}' },
    expRubber:    { label: 'Expansion Joint, Rubber',         group: 'Expansion', legs: 2, inline: true, valveLike: true, ej: 'rubber',    bom: 'EXPANSION JOINT, RUBBER, {ends}, {size}, {rating}, {mat}' },
    expSlip:      { label: 'Expansion Joint, Slip Type',      group: 'Expansion', legs: 2, inline: true, valveLike: true, ej: 'slip',      bom: 'EXPANSION JOINT, SLIP TYPE, {ends}, {size}, {rating}, {mat}' },
    expGrooved:   { label: 'Expansion Joint, Grooved',        group: 'Expansion', legs: 2, inline: true, valveLike: true, ej: 'grooved',   bom: 'EXPANSION JOINT, GROOVED (VICTAULIC STYLE 150 OR EQ), {size}, {mat}' },

    /* ---- pigging ----
       Launcher and receiver barrels end in a closure - the door the pig goes
       in and out by. Welded to the barrel (one weld), forged, rated to the
       line. Each type is how it opens: a hinged quick-opening door, a
       threaded (screw) cap, a yoke, a clamp ring. A barred tee keeps the pig
       from turning into a branch; a pig signaler shows it went past. */
    closureHinged:   { label: 'Closure, Quick-Opening, Hinged', group: 'Pigging', legs: 1, inline: true, closure: 'hinged',   bom: 'CLOSURE, QUICK-OPENING, HINGED, W/ PRESSURE WARNING DEVICE, {ends}, {size}, {rating}, {mat}' },
    closureThreaded: { label: 'Closure, Threaded (Screw)',      group: 'Pigging', legs: 1, inline: true, closure: 'threaded', bom: 'CLOSURE, THREADED, W/ PRESSURE WARNING DEVICE, {ends}, {size}, {rating}, {mat}' },
    closureYoke:     { label: 'Closure, Yoke Type',             group: 'Pigging', legs: 1, inline: true, closure: 'yoke',     bom: 'CLOSURE, YOKE TYPE, W/ PRESSURE WARNING DEVICE, {ends}, {size}, {rating}, {mat}' },
    closureClamp:    { label: 'Closure, Clamp Ring',            group: 'Pigging', legs: 1, inline: true, closure: 'clamp',    bom: 'CLOSURE, CLAMP RING, W/ PRESSURE WARNING DEVICE, {ends}, {size}, {rating}, {mat}' },
    barredTee:       { label: 'Tee, Barred',                    group: 'Pigging', legs: 3, branch: true, dual: true, bom: 'TEE, BARRED (PIGGABLE), {ends}, {size} x {size2}, SCH {sched}, {mat}' },
    pigSignal:       { label: 'Pig Signaler',                   group: 'Pigging', onPipe: true, inst: 'PSIG', bom: 'PIG SIGNALER (PASSAGE INDICATOR), {size2} CONN ON {size} RUN, {rating}, {mat}' },

    /* Where the line ties into equipment. Not bought - the vessel brings it -
       so it has no BOM line, but it bolts up like a flange and carries the
       equipment and nozzle numbers. */
    nozzle:      { label: 'Equipment Nozzle',      group: 'Equipment', legs: 1, inline: true, noBom: true, bom: 'NOZZLE' },

    weldolet:    { label: 'Weldolet',            group: 'Branch',  onPipe: true, bom: 'WELDOLET, {size2} ON {size} RUN, {rating}, {mat}' },
    threadolet:  { label: 'Threadolet',          group: 'Branch',  onPipe: true, bom: 'THREADOLET, {size2} ON {size} RUN, {rating}, {mat}' },
    sockolet:    { label: 'Sockolet',            group: 'Branch',  onPipe: true, bom: 'SOCKOLET, {size2} ON {size} RUN, {rating}, {mat}' },
    elbolet:     { label: 'Elbolet',             group: 'Branch',  onPipe: true, bom: 'ELBOLET, {size2} ON {size} RUN, {rating}, {mat}' },
    nipolet:     { label: 'Nipolet',             group: 'Branch',  onPipe: true, bom: 'NIPOLET, {size2} ON {size} RUN, {rating}, {mat}' },
    saddle:      { label: 'Reinforcing Saddle',  group: 'Branch',  onPipe: true, bom: 'REINFORCING SADDLE, {size2} ON {size} RUN, {mat}' },
    sweepolet:   { label: 'Sweepolet',           group: 'Branch',  onPipe: true, bom: 'SWEEPOLET, {size2} ON {size} RUN, {rating}, {mat}' },
    latrolet:    { label: 'Latrolet (45°)',      group: 'Branch',  onPipe: true, bom: 'LATROLET 45°, {size2} ON {size} RUN, {rating}, {mat}' },
    hotTap:      { label: 'Split Tee (Hot Tap)', group: 'Branch',  onPipe: true, welds: 4, bom: 'SPLIT TEE, FULL ENCIRCLEMENT (HOT TAP), {size2} FLG OUTLET ON {size} RUN, {rating}, {mat}' },
    stubIn:      { label: 'Stub-In',             group: 'Branch',  onPipe: true, bom: 'STUB-IN, {size2} ON {size} RUN, {mat}' },

    /* Supports hang off a run at a position, the same way an olet does. `up`
       marks the ones that go above the pipe rather than under it - gravity
       decides that, not the user. */
    supRest:     { label: 'Resting Support',    group: 'Support', support: true, supH: 0, bom: 'RESTING SUPPORT, {size} LINE' },
    supShoe:     { label: 'Pipe Shoe',          group: 'Support', support: true, supH: 4, bom: 'PIPE SHOE, {size} LINE, {mat}' },
    supGuide:    { label: 'Guide',              group: 'Support', support: true, supH: 4, bom: 'GUIDE, {size} LINE, {mat}' },
    supAnchor:   { label: 'Anchor',             group: 'Support', support: true, supH: 4, bom: 'ANCHOR, {size} LINE, {mat}' },
    supTrunnion: { label: 'Trunnion',           group: 'Support', support: true, supH: 12, bom: 'TRUNNION, {size} LINE, {mat}' },
    supDummy:    { label: 'Dummy Leg',          group: 'Support', support: true, supH: 12, bom: 'DUMMY LEG, {size} LINE, {mat}' },
    /* A U-bolt goes OVER the pipe and bolts to steel UNDER it, so it is a
       bottom support for elevation purposes - the steel is at BOP - even
       though the symbol's loop sits on top. It was marked `up`, which drew
       the loop over the pipe correctly and then reported the steel as hung
       from above it. */
    supUbolt:    { label: 'U-Bolt',             group: 'Support', support: true, over: true, supH: 0, bom: 'U-BOLT, {size} LINE, {mat}' },
    supHanger:   { label: 'Rod Hanger',         group: 'Support', support: true, up: true, supH: 18, bom: 'ROD HANGER, {size} LINE, {mat}' },
    supSpring:   { label: 'Spring Hanger',      group: 'Support', support: true, up: true, supH: 24, bom: 'SPRING HANGER, {size} LINE, {mat}' }
  };

  var GROUPS = ['Pipe', 'Fitting', 'Flange', 'Valve', 'Specialty', 'Grooved', 'HDPE', 'Fire', 'Buried', 'Expansion', 'Pigging', 'Branch', 'Instrument', 'Support', 'Equipment'];

  /* A threaded elbow is the same elbow with a different joint, which is how a
     piping spec treats it too. Carrying it as a property rather than doubling
     the component list keeps one symbol per shape and lets the BOM say BW, SW
     or THD without a second set of templates. */
  var ENDS = [
    { v: 'BW',  t: 'Butt weld' },
    { v: 'SW',  t: 'Socket weld' },
    { v: 'THD', t: 'Threaded' },
    { v: 'FLG', t: 'Flanged' },
    { v: 'GRV', t: 'Grooved' },
    { v: 'BF',  t: 'Butt fusion (HDPE)' },
    { v: 'EF',  t: 'Electrofusion (HDPE)' },
    { v: 'MJ',  t: 'Mechanical joint (DI)' },
    { v: 'PO',  t: 'Push-on (DI)' }
  ];
  function isGrooved(ends) { return ends === 'GRV'; }
  /* Joints that are not a weld: no weld dot, no weld number. A fusion joint
     (BF) IS logged like a weld - numbered, with the fusion operator, date and
     data-logger record - so it is not here. An electrofusion joint is logged
     too, but at its coupling or fitting, not as a bead on the pipe. */
  var NOWELD_ENDS = { GRV: 1, MJ: 1, PO: 1, EF: 1, FLG: 1, THD: 1 };
  var ENDS_WORD = { BF: 'BUTT FUSION', EF: 'ELECTROFUSION', MJ: 'MJ', PO: 'PUSH-ON' };
  /* Butt fusion and electrofusion: polyethylene joints. */
  function isFused(ends) { return ends === 'BF' || ends === 'EF'; }

  /* Material types - the first thing anyone picks a line spec by. The spec
     dropdown is filtered to the type chosen. A spec can say its type
     (matType); otherwise it is read off the pipe material, so a spec typed
     into an older drawing or imported from CSV still lands somewhere. */
  var MAT_TYPES = [
    { v: 'CS',    t: 'Carbon Steel' },
    { v: 'SMLS',  t: 'Carbon Steel, Seamless' },
    { v: 'FBE',   t: 'Carbon Steel, FBE Coated' },
    { v: 'LTCS',  t: 'Low Temp Carbon Steel' },
    { v: 'ALLOY', t: 'Alloy Steel (Chrome-Moly)' },
    { v: 'SS',    t: 'Stainless Steel' },
    { v: 'HDPE',  t: 'HDPE' },
    { v: 'DI',    t: 'Ductile Iron' }
  ];
  function matTypeOf(sp) {
    if (!sp) return 'CS';
    if (sp.matType && MAT_TYPES.some(function (t) { return t.v === sp.matType; })) return sp.matType;
    var m = String(sp.mat || '').toUpperCase();
    if (isHdpe(m)) return 'HDPE';
    if (isDuctile(m)) return 'DI';
    if (/FBE|FUSION BONDED/.test(m)) return 'FBE';
    if (isStainless(m)) return 'SS';
    if (/A333|A350|LTCS|LOW TEMP/.test(m)) return 'LTCS';
    if (/A335|\bP(5|9|11|22|91)\b|CHROME|CR-MO/.test(m)) return 'ALLOY';
    if (/SMLS|SEAMLESS|A106/.test(m)) return 'SMLS';
    return 'CS';
  }
  function matTypeLabel(v) {
    for (var i = 0; i < MAT_TYPES.length; i++) if (MAT_TYPES[i].v === v) return MAT_TYPES[i].t;
    return v || '';
  }

  /* Valve tag prefixes. A gate and a ball valve do not share a number series on
     any job I have seen, so the counter is per type. */
  var VALVE_PREFIX = {
    valveGate: 'GV', valveGlobe: 'GLV', valveBall: 'BV', valveCheck: 'CV',
    valveBfly: 'BFV', valvePlug: 'PV', valveNeedle: 'NV', valveRelief: 'PSV', valveControl: 'CV', valveDbb: 'DBB'
  };
  function valvePrefix(kind) { var c = COMPONENTS[kind] || {}; return VALVE_PREFIX[kind] || c.tagPx || (c.ej ? 'EJ' : 'V'); }
  /* Valves, and the things that sit in a run the way a valve does. */
  function isValveLike(kind) { var c = COMPONENTS[kind]; return !!c && (c.group === 'Valve' || !!c.valveLike); }
  /* A valve proper - a body with a stem and a handwheel, lever or operator -
     wherever it is filed: the fire valves live in their own group. */
  function isValve(kind) { var c = COMPONENTS[kind]; return !!c && (c.group === 'Valve' || !!c.fireValve); }

  /* Bolt hole orientation. Straddling the natural centerlines is the default
     everywhere, which is why a drawing notes the exception rather than the rule:
     annotating every flange with the thing that is always true is how a note
     stops being read. */
  var BOLT_ORIENT = [
    { v: 'straddle', t: 'Straddle centerlines', note: 'BH STRADDLE' },
    { v: 'oncl',     t: 'On centerline',        note: 'BH ON CL' },
    { v: 'other',    t: 'Other - see note',     note: '' }
  ];
  function boltNote(v) {
    for (var i = 0; i < BOLT_ORIENT.length; i++) if (BOLT_ORIENT[i].v === v) return BOLT_ORIENT[i].note;
    return '';
  }

  var RATINGS = ['150#', '300#', '600#', '900#', '1500#', '2500#', '3000# THD', '6000# SW', '175 PSI', '250 PSI', '300 PSI', '350 PSI'];

  var MATERIALS = [
    'A106 GR B', 'A53 GR B', 'A333 GR 6', 'A335 P11', 'A335 P22',
    'A312 TP304', 'A312 TP304L', 'A312 TP304/304L', 'A312 TP316', 'A312 TP316L', 'A312 TP316/316L',
    'A105', 'A234 WPB', 'A420 WPL6',
    'A403 WP304', 'A403 WP304/304L', 'A403 WP316', 'A403 WP316/316L',
    'A182 F304', 'A182 F304/304L', 'A182 F316', 'A182 F316/316L',
    'A216 WCB', 'A351 CF8', 'A351 CF8M'
  ];

  /* ---- Default line specs. Editable in the app. ---- */
  /* Each spec names the material of every kind of part, because a stainless
     line is not A403 all the way through: the flanges are forgings (A182),
     the valves castings (A351), and the bolting and gasket change with it.
     Grades are dual-certified (304/304L, 316/316L), which is what is
     actually bought and satisfies either grade on a spec. */
  var CS_PARTS = { flangeMat: 'A105', valveMat: 'A216 WCB', boltMat: 'A193-B7 / A194-2H',
                   gasket: 'SPIRAL WOUND 304 SS/GRAPH, CS CENTERING RING' };
  /* Grooved couplings and fittings, and expansion joints, unless a spec says
     otherwise (grvMat, ejMat). */
  var GRV_MAT = 'DUCTILE IRON A536, EPDM GASKET';
  var EJ_MAT = { bellows: 'A240 TP321 BELLOWS, CS ENDS', rubber: 'EPDM/NYLON BODY, PLATED CS FLANGES', slip: 'CS BODY, PTFE PACKING', grooved: 'DUCTILE IRON A536, EPDM GASKETS' };
  var SS304 = { mat: 'A312 TP304/304L', fittingMat: 'A403 WP304/304L', flangeMat: 'A182 F304/304L', valveMat: 'A351 CF8',
                boltMat: 'A193-B8 CL2 / A194-8', gasket: 'SPIRAL WOUND 304 SS/GRAPH, 304 SS INNER RING' };
  var SS316 = { mat: 'A312 TP316/316L', fittingMat: 'A403 WP316/316L', flangeMat: 'A182 F316/316L', valveMat: 'A351 CF8M',
                boltMat: 'A193-B8M CL2 / A194-8M', gasket: 'SPIRAL WOUND 316 SS/GRAPH, 316 SS INNER RING' };
  function spec(base, parts) { var o = {}; [parts, base].forEach(function (src) { for (var k in src) o[k] = src[k]; }); return o; }
  var DEFAULT_SPECS = [
    spec({ id: 'GR1', name: 'CS-GROOVED', desc: 'Carbon steel, grooved (Victaulic-type)', mat: 'A53 GR B', fittingMat: 'DUCTILE IRON A536', sched: '40', rating: '150#', ends: 'GRV',
           grvMat: GRV_MAT }, { flangeMat: 'A105', valveMat: 'DUCTILE IRON A536', boltMat: CS_PARTS.boltMat, gasket: CS_PARTS.gasket }),
    spec({ id: 'CS1', name: 'CS-150', desc: 'Carbon steel, 150#', mat: 'A106 GR B', fittingMat: 'A234 WPB', sched: '40',  rating: '150#', ends: 'BW' }, CS_PARTS),
    spec({ id: 'CS3', name: 'CS-300', desc: 'Carbon steel, 300#', mat: 'A106 GR B', fittingMat: 'A234 WPB', sched: '80',  rating: '300#', ends: 'BW' }, CS_PARTS),
    spec({ id: 'CS6', name: 'CS-600', desc: 'Carbon steel, 600#', mat: 'A106 GR B', fittingMat: 'A234 WPB', sched: '80',  rating: '600#', ends: 'BW' }, CS_PARTS),
    /* Welded (ERW) carbon steel - the A106 specs above are seamless. */
    spec({ id: 'CE1', name: 'CS-150 ERW', desc: 'Carbon steel, ERW, 150#', mat: 'A53 GR B ERW', fittingMat: 'A234 WPB', sched: '40', rating: '150#', ends: 'BW', matType: 'CS' }, CS_PARTS),
    spec({ id: 'CE3', name: 'CS-300 ERW', desc: 'Carbon steel, ERW, 300#', mat: 'API 5L GR B PSL2 ERW', fittingMat: 'A234 WPB', sched: '40', rating: '300#', ends: 'BW', matType: 'CS' }, CS_PARTS),
    /* FBE (fusion bonded epoxy) coated line pipe, buried service. Field
       girth welds get a field joint coating; fittings are coated to match. */
    spec({ id: 'FB1', name: 'CS-150 FBE', desc: 'Carbon steel, FBE coated (buried), 150#', mat: 'API 5L X52 PSL2, FBE COATED 14-16 MILS', fittingMat: 'MSS SP-75 WPHY-52, FBE COATED', sched: 'STD', rating: '150#', ends: 'BW', matType: 'FBE' }, CS_PARTS),
    spec({ id: 'FB6', name: 'CS-600 FBE', desc: 'Carbon steel, FBE coated (buried), 600#', mat: 'API 5L X52 PSL2, FBE COATED 14-16 MILS', fittingMat: 'MSS SP-75 WPHY-52, FBE COATED', sched: 'XS', rating: '600#', ends: 'BW', matType: 'FBE' }, CS_PARTS),
    spec({ id: 'S41', name: 'SS304-150', desc: 'Stainless 304/304L, 150#', sched: '10S', rating: '150#', ends: 'BW' }, SS304),
    spec({ id: 'S43', name: 'SS304-300', desc: 'Stainless 304/304L, 300#', sched: '40S', rating: '300#', ends: 'BW' }, SS304),
    spec({ id: 'SS1', name: 'SS316-150', desc: 'Stainless 316/316L, 150#', sched: '10S', rating: '150#', ends: 'BW' }, SS316),
    spec({ id: 'S63', name: 'SS316-300', desc: 'Stainless 316/316L, 300#', sched: '40S', rating: '300#', ends: 'BW' }, SS316),
    spec({ id: 'LT3', name: 'LT-300', desc: 'Low temp, 300#',     mat: 'A333 GR 6', fittingMat: 'A420 WPL6', sched: '40',  rating: '300#', ends: 'BW' },
         { flangeMat: 'A350 LF2 CL1', valveMat: 'A352 LCC', boltMat: 'A320-L7 / A194-7', gasket: CS_PARTS.gasket }),
    spec({ id: 'HD1', name: 'HDPE-DR11 IPS', desc: 'HDPE PE4710, DR11, IPS OD, butt fusion', mat: 'HDPE PE4710, IPS', fittingMat: 'HDPE PE4710, MOLDED', sched: 'DR11', rating: '150#', ends: 'BF' },
         { flangeMat: 'HDPE PE4710 / DUCTILE IRON BACKUP RING', valveMat: 'DUCTILE IRON', boltMat: 'A193-B7 / A194-2H, HOT DIP GALV', gasket: 'FULL FACE, 1/8" EPDM' }),
    spec({ id: 'HD2', name: 'HDPE-DR11 DIPS', desc: 'HDPE PE4710, DR11, DIPS OD (ties to ductile iron), butt fusion', mat: 'HDPE PE4710, DIPS', fittingMat: 'HDPE PE4710, MOLDED', sched: 'DR11', rating: '150#', ends: 'BF' },
         { flangeMat: 'HDPE PE4710 / DUCTILE IRON BACKUP RING', valveMat: 'DUCTILE IRON', boltMat: 'A193-B7 / A194-2H, HOT DIP GALV', gasket: 'FULL FACE, 1/8" EPDM' }),
    spec({ id: 'HD3', name: 'HDPE-DR17 IPS', desc: 'HDPE PE4710, DR17, IPS OD, butt fusion', mat: 'HDPE PE4710, IPS', fittingMat: 'HDPE PE4710, MOLDED', sched: 'DR17', rating: '150#', ends: 'BF', matType: 'HDPE' },
         { flangeMat: 'HDPE PE4710 / DUCTILE IRON BACKUP RING', valveMat: 'DUCTILE IRON', boltMat: 'A193-B7 / A194-2H, HOT DIP GALV', gasket: 'FULL FACE, 1/8" EPDM' }),
    spec({ id: 'DI1', name: 'DI-FIRE UG', desc: 'Ductile iron fire main, NFPA 24 / AWWA C151, cement lined, push-on pipe, MJ fittings', mat: 'DUCTILE IRON AWWA C151, CEMENT LINED AWWA C104',
           fittingMat: 'DUCTILE IRON AWWA C153, MJ, CEMENT LINED', sched: 'PC350', rating: '350 PSI', ends: 'PO', fitEnds: 'MJ', restrained: true },
         { flangeMat: 'DUCTILE IRON AWWA C115', valveMat: 'DUCTILE IRON, EPOXY COATED', boltMat: 'A193-B7 / A194-2H', gasket: 'FULL FACE, 1/8" SBR' }),
    spec({ id: 'FP1', name: 'FP-SCH10 GRV', desc: 'Fire sprinkler, A795 Sch 10, roll grooved (NFPA 13)', mat: 'A795 SCH 10', fittingMat: 'DUCTILE IRON A536, GROOVED', sched: '10', rating: '300 PSI', ends: 'GRV',
           grvMat: 'DUCTILE IRON A536, EPDM GASKET, UL/FM' }, { flangeMat: 'A105', valveMat: 'DUCTILE IRON A536', boltMat: CS_PARTS.boltMat, gasket: CS_PARTS.gasket }),
    spec({ id: 'TH3', name: 'CS-3000 THD', desc: 'Carbon steel small bore, threaded', mat: 'A106 GR B', fittingMat: 'A105', sched: '80', rating: '3000# THD', ends: 'THD' }, { flangeMat: 'A105', valveMat: 'A105', boltMat: CS_PARTS.boltMat, gasket: CS_PARTS.gasket }),
    spec({ id: 'SW3', name: 'CS-3000 SW', desc: 'Carbon steel small bore, socket weld', mat: 'A106 GR B', fittingMat: 'A105', sched: '80', rating: '3000# THD', ends: 'SW' }, { flangeMat: 'A105', valveMat: 'A105', boltMat: CS_PARTS.boltMat, gasket: CS_PARTS.gasket })
  ];

  /* Which of a spec's materials a part is made of. */
  function partMat(sp, kind) {
    if (!sp) return '';
    var c = COMPONENTS[kind] || {};
    if (kind === 'pipe') return sp.mat || '';
    if (c.group === 'Grooved') return sp.grvMat || GRV_MAT;
    if (c.closure || kind === 'pigSignal') return sp.flangeMat || sp.fittingMat || sp.mat || '';
    if (c.group === 'Expansion') {
      if (sp.ejMat) return sp.ejMat;
      if (c.ej === 'rubber' || c.ej === 'slip' || c.ej === 'grooved') return EJ_MAT[c.ej];
      return isStainless(sp.mat) ? 'A240 TP316L BELLOWS, ' + (sp.flangeMat || 'SS') + ' ENDS' : EJ_MAT.bellows;
    }
    if (kind === 'boltSet') return sp.boltMat || CS_PARTS.boltMat;
    if (kind === 'gasket') return sp.gasket || 'SPIRAL WOUND';
    if (kind === 'gasketRing') return sp.ringMat || (isStainless(sp.mat) ? '316 SS' : 'SOFT IRON');
    if (kind === 'stubEnd') return sp.fittingMat || sp.mat || '';
    if (c.group === 'Specialty') return kind === 'insJoint' ? (sp.flangeMat || sp.mat || '') : (sp.valveMat || sp.fittingMat || sp.mat || '');
    if (c.group === 'Flange') return sp.flangeMat || sp.fittingMat || sp.mat || '';
    if (c.group === 'Valve' || c.fireValve) return sp.valveMat || sp.fittingMat || sp.mat || '';
    /* Olets are forgings (MSS SP-97): A105 on a carbon line, A182 on stainless. */
    if (c.group === 'Branch' || c.group === 'Instrument') return sp.flangeMat || sp.fittingMat || sp.mat || '';
    return sp.fittingMat || sp.mat || '';
  }

  /* ---- Lookups ---- */

  function size(k) { return SIZE_BY_KEY[k] || SIZE_BY_KEY['2']; }
  function nps(k) { return size(k).nps; }
  function od(k) { return size(k).od; }

  /* HDPE is sized by DR (OD / wall) on IPS (steel) or DIPS (ductile iron)
     outside diameters; ductile iron by AWWA C151 pressure class. Walls for
     ductile iron are AWWA C150/C151 nominal thicknesses, for weights - an
     estimate, as every weight here is. */
  var SCHED_DR = ['DR7', 'DR9', 'DR11', 'DR13.5', 'DR17', 'DR21', 'DR26', 'DR32.5'];
  var SCHED_DI = ['PC350', 'PC250', 'PC200', 'PC150'];
  var DI_OD = { '3': 3.96, '4': 4.80, '6': 6.90, '8': 9.05, '10': 11.10, '12': 13.20, '14': 15.30, '16': 17.40, '18': 19.50, '20': 21.60, '24': 25.80 };
  var DI_WALL = { '3': 0.25, '4': 0.25, '6': 0.25, '8': 0.25, '10': 0.26, '12': 0.28, '14': 0.31, '16': 0.34, '18': 0.36, '20': 0.38, '24': 0.43 };
  function isHdpe(mat) { return /HDPE|PE\s?4710|PE\s?3408|POLYETHYLENE/i.test(String(mat || '')); }
  function isDuctile(mat) { return /DUCTILE IRON/i.test(String(mat || '')) && !isHdpe(mat); }
  /* Outside diameter for this material: DIPS sizes and ductile iron pipe are
     on the cast-iron OD series, not steel's. */
  function odFor(k, mat) { return (isDuctile(mat) || /DIPS/i.test(String(mat || ''))) && DI_OD[k] ? DI_OD[k] : od(k); }
  function wall(k, sched, mat) {
    var s = String(sched || '');
    if (/^DR/i.test(s)) return odFor(k, mat) / (parseFloat(s.slice(2)) || 11);
    if (/^PC/i.test(s)) return DI_WALL[k] || 0.25;
    var row = WALLS[k];
    if (!row) return 0.237;
    if (row[sched] != null) return row[sched];
    return row['40'] != null ? row['40'] : row['STD'];
  }

  function id(k, sched) { return od(k) - 2 * wall(k, sched); }

  /* Steel weight, lb per foot. Austenitic stainless is about 2% heavier
     than carbon steel for the same wall (0.289 vs 0.284 lb/in³); pass the
     material and it is allowed for. */
  function isStainless(mat) { return /A312|A358|A403|A182 F3|A351 CF|TP3|WP3|\b3(04|16)/i.test(String(mat || '')); }
  function lbPerFoot(k, sched, mat) {
    var t = wall(k, sched, mat), D = odFor(k, mat);
    /* 10.69 is steel at 0.2836 lb/in3 (12 x pi x density). HDPE 0.0345,
       ductile iron 0.256 (cement lining not counted). */
    if (isHdpe(mat) || /^DR/i.test(String(sched || ''))) return 10.69 * (0.0345 / 0.2836) * (D - t) * t;
    if (isDuctile(mat) || /^PC/i.test(String(sched || ''))) return 10.69 * (0.256 / 0.2836) * (D - t) * t;
    return 10.69 * (D - t) * t * (isStainless(mat) ? 1.02 : 1);
  }

  /* Schedules that actually have a wall listed for this size. */
  /* Pass the line's material and an HDPE line offers DRs, a ductile iron
     line pressure classes; anything else the steel schedules. */
  function schedulesFor(k, mat, ends) {
    /* Butt fusion and electrofusion are HDPE joints whatever spec is picked,
       so fused ends always get the DRs - never SCH 40 on polyethylene. */
    if (isHdpe(mat) || isFused(ends)) return SCHED_DR.slice();
    if (isDuctile(mat)) return DI_OD[k] ? SCHED_DI.slice() : [];
    var row = WALLS[k] || {};
    return SCHEDULES.filter(function (s) { return row[s] != null; });
  }
  /* 'SCH 40', but 'DR11' and 'PC350' as they are written. */
  function schedLabel(s) { return /^(DR|PC)/i.test(String(s || '')) ? String(s) : 'SCH ' + s; }
  /* HDPE pressure class by DR: PE4710 at 73 F, water (AWWA C906 / PPI TR-4,
     design factor 0.63). Shown beside the DR in the schedule pickers so the
     DR is chosen for its pressure, which is how it is specified. The BOM
     keeps the plain DR. */
  var DR_PC = { 'DR7': 335, 'DR9': 250, 'DR11': 200, 'DR13.5': 160, 'DR17': 125, 'DR21': 100, 'DR26': 80, 'DR32.5': 63 };
  function schedOptLabel(s) {
    var k = String(s || '').toUpperCase();
    return DR_PC[k] ? k + ' (PC' + DR_PC[k] + ' PE4710)' : schedLabel(s);
  }

  /* Grooved fittings, centre to end, standard radius (Victaulic No. 10 90s
     and No. 20 tees; No. 11 45s). Typical figures for laying out - the
     submittal governs. */
  var GRV_90 = { '3/4': 2.25, '1': 2.25, '1-1/4': 2.75, '1-1/2': 2.75, '2': 3.25, '2-1/2': 3.75, '3': 4.25, '4': 5.00,
                 '6': 6.50, '8': 7.75, '10': 9.00, '12': 10.00, '14': 11.00, '16': 12.00, '18': 13.50, '20': 15.00, '24': 18.00 };
  var GRV_45 = { '3/4': 1.75, '1': 1.75, '1-1/4': 1.75, '1-1/2': 1.75, '2': 2.00, '2-1/2': 2.25, '3': 2.50, '4': 3.00,
                 '6': 3.50, '8': 4.25, '10': 4.75, '12': 5.25, '14': 5.75, '16': 6.75, '18': 7.25, '20': 7.75, '24': 10.00 };
  /* Expansion joints, overall length - typical, for laying out until the
     maker's data sheet is in. Halved for the take-out each side. */
  function ejOal(kind, sizeKey) {
    var n = nps(sizeKey), c = COMPONENTS[kind] || {};
    switch (c.ej) {
      case 'rubber':    return n <= 4 ? 6 : n <= 12 ? 8 : 10;
      case 'slip':      return Math.max(18, 12 + 1.5 * n);
      case 'grooved':   return n <= 2 ? 9 : n <= 4 ? 11.5 : n <= 8 ? 13 : 15;
      case 'universal': return Math.max(24, 18 + 2 * n);
      case 'hinged':
      case 'gimbal':    return Math.max(12, 8 + n);
      default:          return n <= 3 ? 8 : n <= 6 ? 10 : n <= 12 ? 12 : 14;
    }
  }

  /* Center-to-face take-out, inches. What the fitting eats out of the pipe. */
  function takeout(kind, sizeKey, size2Key, ends, rating) {
    var n = nps(sizeKey);
    /* Flanged turns come off a different table entirely. */
    if (ends === 'FLG' && FLG_CF[sizeKey] &&
        (kind === 'elbow90' || kind === 'elbow90sr' || kind === 'tee' ||
         kind === 'teeRed' || kind === 'cross' || kind === 'streetElbow')) {
      return FLG_CF[sizeKey];
    }
    if (ends === 'FLG' && kind === 'elbow45' && FLG_CF[sizeKey]) return FLG_CF[sizeKey] * 0.5;
    if (ends === 'GRV') {
      if ((kind === 'elbow90' || kind === 'elbow90sr' || kind === 'tee' || kind === 'teeRed' || kind === 'cross') && GRV_90[sizeKey]) return GRV_90[sizeKey];
      if (kind === 'elbow45' && GRV_45[sizeKey]) return GRV_45[sizeKey];
      if (kind === 'capBw') return n <= 4 ? 0.875 : n <= 12 ? 1.0 : 1.25;
    }
    var cc = COMPONENTS[kind];
    if (cc && cc.ej) return ejOal(kind, sizeKey) / 2;
    /* A closure from its weld end to its face: typical, check the data sheet. */
    if (cc && cc.closure) return Math.max(4, 0.9 * n + 2);
    if (cc && cc.grvJoint && cc.inline) return cc.grvJoint === 'flange' ? 1.25 : 0.0625;   /* a coupling: half the pipe-end gap */
    switch (kind) {
      case 'elbow90':   return 1.5 * n;
      case 'elbow90sr': return 1.0 * n;
      case 'elbow45':   return 0.625 * n;
      case 'bend':      return 3.0 * n;
      case 'lateral':   return 2.5 * n + 1;
      case 'stubEnd':   return n <= 2 ? 2.5 : n <= 4 ? 3 : n <= 8 ? 4 : 5;
      case 'flangeLj':  return (FLANGE_150[sizeKey] || { lth: 2 }).lth * 0.45;
      case 'valveDbb':  return valveFF('valveBall', sizeKey, rating) * 0.75;
      case 'strainerY':
      case 'strainerBasket': return valveFF('valveGlobe', sizeKey, rating) * (kind === 'strainerBasket' ? 0.75 : 0.6);
      case 'strainerTemp': return 0.0625;
      case 'trapSteam': return 2.5;
      case 'insJoint':  return Math.max(12, 2 * n + 8) / 2;
      case 'barredTee':
      case 'tee':
      case 'teeRed':
      case 'cross':     return TEE_CE[sizeKey] || 1.5 * n;
      case 'redCon':
      case 'redEcc':
      case 'swage':     return (RED_LEN[sizeKey] || 2 * n) / 2;
      case 'flangeWn':  return wnLength(sizeKey, rating);
      case 'flangeSo':
      case 'flangeThd':
      case 'flangeBl':  return (FLANGE_150[sizeKey] || { lth: 2 }).lth * (classKey(rating) === '150#' ? 1 : 0.85) +
                               (classKey(rating) === '150#' || classKey(rating) === '300#' ? 0 : 0.25);
      case 'valveGate':
      case 'valveGlobe':
      case 'valveBall':
      case 'valveCheck':
      case 'valveBfly':
      case 'valvePlug':
      case 'valveRelief':
      case 'valveControl': return valveFF(kind, sizeKey, rating) / 2;
      case 'valveNeedle': return 2;
      case 'capBw':     return 0.5 * n + 1;
      case 'coupling':
      case 'union':
      case 'halfCoup':  return 1.0;
      case 'bushing':   return 0.5 * n;
      case 'plug':      return 0.5 * n;
      /* An insert sits inside the socket it reduces, so it takes almost nothing
         out of the run - the socket depth is already in the coupling's figure. */
      case 'redInsert': return 0.25 * n;
      case 'streetElbow': return 1.5 * n;
      case 'hexNipple': return 2.0;
      case 'gasket':    return 0.0625;
      case 'specBlind': return 0.25;
      default:          return 0;
    }
  }

  /* ---- turns at any angle ----
     A fitting that turns the run takes R x tan(angle/2) off each leg, R being
     its bend radius: 1.5 x NPS for a long-radius elbow, 1 x NPS short radius,
     and whatever the bender is set to for a pipe bend. At 90 that is the
     table figure; at 45 it is 0.62 x NPS, which is the 45 table; and for the
     odd angle a rolling offset turns - an elbow trimmed to 59 degrees - it is
     the number the fitter actually marks, where the table has nothing. A
     flanged fitting is off the flanged table, which is not a radius. */
  function bendRadius(kind, sizeKey, bendR) {
    var n = nps(sizeKey);
    if (kind === 'bend') return (parseFloat(bendR) || 3) * n;
    if (kind === 'elbow90sr') return 1.0 * n;
    return 1.5 * n;
  }
  function turnTakeout(kind, sizeKey, size2Key, ends, angleDeg, bendR, rating) {
    if (ends === 'FLG' || ends === 'GRV' || kind === 'streetElbow' || angleDeg == null || !(angleDeg > 0.5)) {
      if (kind === 'bend') return bendRadius(kind, sizeKey, bendR);   /* 90 */
      return takeout(kind, sizeKey, size2Key, ends, rating);
    }
    if (kind !== 'elbow90' && kind !== 'elbow90sr' && kind !== 'elbow45' && kind !== 'bend') return takeout(kind, sizeKey, size2Key, ends, rating);
    var a = Math.min(179, angleDeg) * Math.PI / 180;
    return bendRadius(kind, sizeKey, bendR) * Math.tan(a / 2);
  }

  /* ---- estimated weights, lb ----
     For lift weights and centres of gravity, where the question is "is it
     two tons or four" and not the third figure. Butt-weld fittings are
     their own length of the same pipe; flanges and valves are off typical
     150# catalogue figures, scaled up by rating. Labelled EST wherever they
     are shown, because that is what they are. */
  var FLG_WT_150 = { '1/2': 2, '3/4': 3, '1': 4, '1-1/4': 5, '1-1/2': 6, '2': 9, '2-1/2': 12, '3': 14, '4': 19, '6': 30,
                     '8': 46, '10': 64, '12': 96, '14': 120, '16': 150, '18': 170, '20': 210, '24': 290 };
  var GATE_WT_150 = { '1/2': 6, '3/4': 8, '1': 12, '1-1/4': 16, '1-1/2': 20, '2': 40, '2-1/2': 52, '3': 62, '4': 90, '6': 160,
                      '8': 250, '10': 390, '12': 540, '14': 760, '16': 980, '18': 1250, '20': 1550, '24': 2300 };
  var RATING_K = { '150#': 1, '300#': 1.7, '600#': 2.6, '900#': 4, '1500#': 6, '2500#': 9, '3000# THD': 0.6, '6000# SW': 0.9 };
  function estWeight(kind, sizeKey, size2Key, sched, rating, ends, mat, angleDeg, bendR) {
    var c = comp(kind), lbf = lbPerFoot(sizeKey, sched || '40', mat), n = nps(sizeKey);
    var rk = RATING_K[rating] || 1;
    if (c.group === 'Flange') {
      if (kind === 'gasket') return 0.3 * n;
      if (kind === 'boltSet') return 0.9 * n * rk;
      var f = (FLG_WT_150[sizeKey] || 4 * n) * rk;
      return f * (kind === 'flangeSo' || kind === 'flangeThd' ? 0.8 : kind === 'flangeBl' ? 1.15 : kind === 'orificeFl' ? 2.2 : kind === 'specBlind' ? 0.9 : 1);
    }
    if (c.group === 'Valve' || c.fireValve) {
      var v = (GATE_WT_150[sizeKey] || 12 * n * n) * rk;
      var k = { valveGlobe: 1.3, valveBall: 1.0, valveCheck: 0.9, valveBfly: 0.35, valvePlug: 1.1, valveNeedle: 0.1, valveRelief: 1.1, valveControl: 1.6 }[kind] || 1;
      if (ends !== 'FLG') k *= 0.6;
      return v * k;
    }
    if (c.group === 'Branch' || c.group === 'Instrument') { var b = nps(size2Key || '1'); return 1 + 1.6 * b * b; }
    if (c.closure) return (FLG_WT_150[sizeKey] || 4 * n) * rk * 3;
    if (c.group === 'Grooved') return c.onPipe ? 2 + 0.5 * n * n : (1 + 0.3 * n * n) * (c.grvJoint === 'flange' ? 1.6 : 1);
    if (c.group === 'Expansion') {
      var ej = (GATE_WT_150[sizeKey] || 12 * n * n) * rk * ({ rubber: 0.25, slip: 0.9, grooved: 0.35, universal: 1.1 }[c.ej] || 0.55);
      return ends === 'FLG' ? ej : ej * 0.7;
    }
    if (c.group === 'Equipment' || c.support || c.noWt) return 0;
    if (c.group === 'Fire' || c.group === 'HDPE' || c.group === 'Buried') return c.onPipe ? 1 + 0.3 * n : Math.max(1, lbf * 2);
    if (c.turn) {
      var ang = (angleDeg || (kind === 'elbow45' ? 45 : 90)) * Math.PI / 180;
      return lbf * bendRadius(kind, sizeKey, bendR) * ang / 12;
    }
    if (c.branch) return lbf * takeout(kind, sizeKey, size2Key, ends) * ((c.legs || 3) + 0.4) / 12;
    if (kind === 'redCon' || kind === 'redEcc' || kind === 'swage') return lbf * (RED_LEN[sizeKey] || 2 * n) * 0.8 / 12;
    if (kind === 'capBw') return lbf * (0.5 * n + 1) * 1.3 / 12;
    return Math.max(0.5, lbf * takeout(kind, sizeKey, size2Key, ends) * 2 / 12);
  }

  /* Nominal size as DN, for metric drawings. */
  var DN = { '1/2': 15, '3/4': 20, '1': 25, '1-1/4': 32, '1-1/2': 40, '2': 50, '2-1/2': 65, '3': 80, '4': 100, '5': 125, '6': 150,
             '8': 200, '10': 250, '12': 300, '14': 350, '16': 400, '18': 450, '20': 500, '22': 550, '24': 600, '30': 750, '36': 900, '42': 1050, '48': 1200 };
  function dn(k) { return DN[k] || Math.round(nps(k) * 25); }
  function flangeOd(k) { return (FLANGE_150[k] || { od: od(k) * 1.6 }).od; }

  function comp(kind) { return COMPONENTS[kind] || COMPONENTS.pipe; }

  function isSupport(kind) { return !!comp(kind).support; }

  function label(kind) { return comp(kind).label; }

  /* Fill a BOM template. */
  function describe(kind, o) {
    var t = comp(kind).bom || '{kind}';
    /* Buried pipe says so on its BOM line. */
    if (kind === 'pipe' && o && o.ug) t += ', BURIED (BELOW GROUND)';
    return t.replace(/\{(\w+)\}/g, function (m, key) {
      if (key === 'kind') return label(kind);
      var v = o[key];
      if (key === 'face') return v || 'RF';
      if (key === 'pipeEnds') return v === 'GRV' ? 'ROLL GROOVED ENDS' : v === 'BF' ? 'PLAIN ENDS FOR BUTT FUSION' : v === 'EF' ? 'PLAIN ENDS FOR ELECTROFUSION'
        : v === 'PO' ? 'PUSH-ON BELL x SPIGOT' : v === 'MJ' ? 'MJ BELL x SPIGOT' : (v || 'BEVEL ENDS');
      if (key === 'ends' && ENDS_WORD[v]) return ENDS_WORD[v];
      if (v == null || v === '') return '';
      if (key === 'size' || key === 'size2') return A.Geom && A.Geom.UNITS && A.Geom.UNITS.mode === 'metric' ? 'DN' + dn(v) : String(v) + '"';
      return String(v);
    }).replace(/SCH (DR|PC)/g, '$1').replace(/\s+,/g, ',').replace(/,\s*,/g, ',').replace(/,\s*$/, '').trim();
  }

  /* ---- bolting for a flanged joint: ASME B16.5 ----
     Stud count, diameter and length for a pair of B16.5 flanges, by class
     and NPS, [studs, diameter, length RF, length RTJ], inches. Lengths are
     the B16.5 stud lengths, which allow for the raised face (1/16" on 150
     and 300, 1/4" on 400 and up) and for two heavy hex nuts. An empty RTJ
     length is a size B16.5 does not make in ring joint.
     Classes 150, 300, 600, 900, 1500, 2500: Texas Flange, "Bolt and stud
     dimensions, ASME B16.5 flanges" (inch table), cross-checked against
     Wermac's per-class stud tables. Class 400: Wermac (published in mm),
     rounded to the nearest 1/4".
     A flat-faced joint uses the RF length - a stud 1/16" long is the safe
     side. Check against the purchase spec; this is the B16.5 default. */
  var STUDS = {
    150: { '1/2':[4,'1/2','2-1/4',''], '3/4':[4,'1/2','2-1/2',''], '1':[4,'1/2','2-1/2','3'], '1-1/4':[4,'1/2','2-3/4','3-1/4'], '1-1/2':[4,'1/2','2-3/4','3-1/4'], '2':[4,'5/8','3-1/4','3-3/4'], '2-1/2':[4,'5/8','3-1/2','4'], '3':[4,'5/8','3-1/2','4'], '3-1/2':[8,'5/8','3-1/2','4'], '4':[8,'5/8','3-1/2','4'], '5':[8,'3/4','3-3/4','4-1/4'], '6':[8,'3/4','4','4-1/2'], '8':[8,'3/4','4-1/4','4-3/4'], '10':[12,'7/8','4-1/2','5'], '12':[12,'7/8','4-3/4','5-1/4'], '14':[12,'1','5-1/4','5-3/4'], '16':[16,'1','5-1/4','5-3/4'], '18':[16,'1-1/8','5-3/4','6-1/4'], '20':[20,'1-1/8','6-1/4','6-3/4'], '24':[20,'1-1/4','6-3/4','7-1/4'] },
    300: { '1/2':[4,'1/2','2-1/2','3'], '3/4':[4,'5/8','3','3-1/2'], '1':[4,'5/8','3','3-1/2'], '1-1/4':[4,'5/8','3-1/4','3-3/4'], '1-1/2':[4,'3/4','3-1/2','4'], '2':[8,'5/8','3-1/2','4'], '2-1/2':[8,'3/4','4','4-1/2'], '3':[8,'3/4','4-1/4','4-3/4'], '3-1/2':[8,'3/4','4-1/4','5'], '4':[8,'3/4','4-1/2','5'], '5':[8,'3/4','4-3/4','5-1/4'], '6':[12,'3/4','4-3/4','5-1/2'], '8':[12,'7/8','5-1/2','6'], '10':[16,'1','6-1/4','6-3/4'], '12':[16,'1-1/8','6-3/4','7-1/4'], '14':[20,'1-1/8','7','7-1/2'], '16':[20,'1-1/4','7-1/2','8'], '18':[24,'1-1/4','7-3/4','8-1/4'], '20':[24,'1-1/4','8','8-3/4'], '24':[24,'1-1/2','9','10'] },
    400: { '1/2':[4,'1/2','3','3'], '3/4':[4,'5/8','3-1/2','3-1/2'], '1':[4,'5/8','3-1/2','3-1/2'], '1-1/4':[4,'5/8','3-3/4','3-3/4'], '1-1/2':[4,'3/4','4-1/4','4-1/4'], '2':[8,'5/8','4-1/4','4-1/4'], '2-1/2':[8,'3/4','4-3/4','4-3/4'], '3':[8,'3/4','5','5'], '3-1/2':[8,'7/8','5-1/2','5-1/2'], '4':[8,'7/8','5-1/2','5-1/2'], '5':[8,'7/8','5-3/4','5-3/4'], '6':[12,'7/8','6','6'], '8':[12,'1','6-3/4','6-3/4'], '10':[16,'1-1/8','7-1/2','7-1/2'], '12':[16,'1-1/4','8','8'], '14':[20,'1-1/4','8-1/4','8-1/4'], '16':[20,'1-3/8','8-3/4','8-3/4'], '18':[24,'1-3/8','9','9'], '20':[24,'1-1/2','9-1/2','9-3/4'], '24':[24,'1-3/4','10-1/2','11'] },
    600: { '1/2':[4,'1/2','3','3'], '3/4':[4,'5/8','3-1/2','3-1/2'], '1':[4,'5/8','3-1/2','3-1/2'], '1-1/4':[4,'5/8','3-3/4','3-3/4'], '1-1/2':[4,'3/4','4-1/4','4-1/4'], '2':[8,'5/8','4-1/4','4-1/4'], '2-1/2':[8,'3/4','4-3/4','4-3/4'], '3':[8,'3/4','5','5'], '3-1/2':[8,'7/8','5-1/2','5-1/2'], '4':[8,'7/8','5-3/4','5-3/4'], '5':[8,'1','6-1/2','6-1/2'], '6':[12,'1','6-3/4','6-3/4'], '8':[12,'1-1/8','7-1/2','7-3/4'], '10':[16,'1-1/4','8-1/2','8-1/2'], '12':[20,'1-1/4','8-3/4','8-3/4'], '14':[20,'1-3/8','9-1/4','9-1/4'], '16':[20,'1-1/2','10','10'], '18':[20,'1-5/8','10-3/4','10-3/4'], '20':[24,'1-5/8','11-1/4','11-1/2'], '24':[24,'1-7/8','13','13-1/4'] },
    900: { '1/2':[4,'3/4','4-1/4','4-1/4'], '3/4':[4,'3/4','4-1/2','4-1/2'], '1':[4,'7/8','5','5'], '1-1/4':[4,'7/8','5','5'], '1-1/2':[4,'1','5-1/2','5-1/2'], '2':[8,'7/8','5-3/4','5-3/4'], '2-1/2':[8,'1','6-1/4','6-1/4'], '3':[8,'7/8','5-3/4','5-3/4'], '4':[8,'1-1/8','6-3/4','6-3/4'], '5':[8,'1-1/4','7-1/2','7-1/2'], '6':[12,'1-1/8','7-1/2','7-3/4'], '8':[12,'1-3/8','8-3/4','8-3/4'], '10':[16,'1-3/8','9-1/4','9-1/4'], '12':[20,'1-3/8','10','10'], '14':[20,'1-1/2','10-3/4','11'], '16':[20,'1-5/8','11-1/4','11-1/2'], '18':[20,'1-7/8','12-3/4','13-1/4'], '20':[20,'2','13-3/4','14-1/4'], '24':[20,'2-1/2','17-1/4','18'] },
    1500: { '1/2':[4,'3/4','4-1/4','4-1/4'], '3/4':[4,'3/4','4-1/2','4-1/2'], '1':[4,'7/8','5','5'], '1-1/4':[4,'7/8','5','5'], '1-1/2':[4,'1','5-1/2','5-1/2'], '2':[8,'7/8','5-3/4','5-3/4'], '2-1/2':[8,'1','6-1/4','6-1/4'], '3':[8,'1-1/8','7','7'], '4':[8,'1-1/4','7-3/4','7-3/4'], '5':[8,'1-1/2','9-3/4','9-3/4'], '6':[12,'1-3/8','10-1/4','10-1/2'], '8':[12,'1-5/8','11-1/2','11-3/4'], '10':[12,'1-7/8','13-1/4','13-1/2'], '12':[16,'2','14-3/4','15-1/4'], '14':[16,'2-1/4','16','16-3/4'], '16':[16,'2-1/2','17-1/2','18-1/2'], '18':[16,'2-3/4','19-1/2','20-3/4'], '20':[16,'3','21-1/4','22-1/4'], '24':[16,'3-1/2','24-1/4','25-1/2'] },
    2500: { '1/2':[4,'3/4','4-3/4','4-3/4'], '3/4':[4,'3/4','5','5'], '1':[4,'7/8','5-1/2','5-1/2'], '1-1/4':[4,'1','6','6'], '1-1/2':[4,'1-1/8','6-3/4','6-3/4'], '2':[8,'1','7','7'], '2-1/2':[8,'1-1/8','7-3/4','8'], '3':[8,'1-1/4','8-3/4','9'], '4':[8,'1-1/2','10','10-1/4'], '5':[8,'1-3/4','11-3/4','12-1/4'], '6':[8,'2','13-1/2','14'], '8':[12,'2','15','15-1/2'], '10':[12,'2-1/2','19-1/4','20'], '12':[12,'2-3/4','21-1/4','22'] }
  };
  /* Ring numbers, ASME B16.20 / B16.5 ring-joint facings (Wermac). 300, 400
     and 600 share rings; 900 is the 1500 flange up to 2-1/2". */
  var RING_3_6 = { '1/2': 11, '3/4': 13, '1': 16, '1-1/4': 18, '1-1/2': 20, '2': 23, '2-1/2': 26, '3': 31, '3-1/2': 34, '4': 37, '5': 41, '6': 45, '8': 49, '10': 53, '12': 57, '14': 61, '16': 65, '18': 69, '20': 73, '24': 77 };
  var RINGS = {
    150:  { '1': 15, '1-1/4': 17, '1-1/2': 19, '2': 22, '2-1/2': 25, '3': 29, '3-1/2': 33, '4': 36, '5': 40, '6': 43, '8': 48, '10': 52, '12': 56, '14': 59, '16': 64, '18': 68, '20': 72, '24': 76 },
    300: RING_3_6, 400: RING_3_6, 600: RING_3_6,
    900:  { '1/2': 12, '3/4': 14, '1': 16, '1-1/4': 18, '1-1/2': 20, '2': 24, '2-1/2': 27, '3': 31, '4': 37, '5': 41, '6': 45, '8': 49, '10': 53, '12': 57, '14': 62, '16': 66, '18': 70, '20': 74, '24': 78 },
    1500: { '1/2': 12, '3/4': 14, '1': 16, '1-1/4': 18, '1-1/2': 20, '2': 24, '2-1/2': 27, '3': 35, '4': 39, '5': 44, '6': 46, '8': 50, '10': 54, '12': 58, '14': 63, '16': 67, '18': 71, '20': 75, '24': 79 },
    2500: { '1/2': 13, '3/4': 16, '1': 18, '1-1/4': 21, '1-1/2': 23, '2': 26, '2-1/2': 28, '3': 32, '4': 38, '5': 42, '6': 47, '8': 51, '10': 55, '12': 60 }
  };
  var FLANGE_CLASSES = [150, 300, 400, 600, 900, 1500, 2500];
  /* '300#', 'CLASS 300', 300 -> 300. A threaded or socket-weld rating
     (3000#) is not a flange class: 0. */
  function flangeClass(rating) {
    var m = String(rating == null ? '' : rating).match(/(\d{3,4})/);
    if (!m || /THD|SW/i.test(String(rating))) return 0;
    var n = parseInt(m[1], 10);
    return STUDS[n] ? n : 0;
  }
  function ringFor(rating, sizeKey) {
    var r = (RINGS[flangeClass(rating)] || {})[sizeKey];
    return r ? 'R-' + r : '';
  }
  /* The studs for one joint, or null when the class or size is not in B16.5
     (a 3000# line, a 30" flange, a ring joint B16.5 does not make). */
  function bolting(rating, sizeKey, face) {
    var cl = flangeClass(rating), t = cl && STUDS[cl][sizeKey];
    if (!t) return null;
    var rtj = face === 'RTJ', len = rtj ? t[3] : t[2];
    if (!len) return null;
    return { cls: cl, n: t[0], dia: t[1], len: len, face: rtj ? 'RTJ' : (face || 'RF'), ring: rtj ? ringFor(rating, sizeKey) : '' };
  }
  /* 'A193-B7 / A194-2H' -> STUD BOLT, 3/4" x 4-1/4" LG, A193-B7, W/ 2 HEAVY HEX NUTS A194-2H */
  function studDesc(b, boltMat) {
    var p = String(boltMat || CS_PARTS.boltMat).split(/\s*\/\s*/);
    return 'STUD BOLT, ' + b.dia + '" x ' + b.len + '" LG, ' + p[0] + ', W/ 2 HEAVY HEX NUTS' + (p[1] ? ' ' + p.slice(1).join(' / ') : '');
  }

  A.Catalog = {
    SIZES: SIZES, SCHEDULES: SCHEDULES, COMPONENTS: COMPONENTS, GROUPS: GROUPS,
    RATINGS: RATINGS, MATERIALS: MATERIALS, DEFAULT_SPECS: DEFAULT_SPECS, ENDS: ENDS, NOWELD_ENDS: NOWELD_ENDS,
    isHdpe: isHdpe, isDuctile: isDuctile, odFor: odFor, schedLabel: schedLabel, isValve: isValve, SCHED_DR: SCHED_DR, SCHED_DI: SCHED_DI,
    TEE_CE: TEE_CE, RED_LEN: RED_LEN, FLANGE_150: FLANGE_150, VALVE_FF: VALVE_FF, FLG_CF: FLG_CF,
    size: size, nps: nps, od: od, wall: wall, id: id, lbPerFoot: lbPerFoot, isStainless: isStainless,
    CS_PARTS: CS_PARTS, partMat: partMat,
    schedulesFor: schedulesFor, takeout: takeout, flangeOd: flangeOd,
    turnTakeout: turnTakeout, bendRadius: bendRadius, estWeight: estWeight,
    comp: comp, label: label, describe: describe, isSupport: isSupport,
    BOLT_ORIENT: BOLT_ORIENT, boltNote: boltNote,
    VALVE_PREFIX: VALVE_PREFIX, valvePrefix: valvePrefix, isValveLike: isValveLike, isGrooved: isGrooved,
    GRV_90: GRV_90, GRV_45: GRV_45, ejOal: ejOal, WN_Y: WN_Y, VALVE_FF_BY: VALVE_FF_BY, BFLY_FF: BFLY_FF,
    classKey: classKey, wnLength: wnLength, valveFF: valveFF, dn: dn,
    STUDS: STUDS, RINGS: RINGS, FLANGE_CLASSES: FLANGE_CLASSES, flangeClass: flangeClass, ringFor: ringFor, bolting: bolting, studDesc: studDesc,
    MAT_TYPES: MAT_TYPES, matTypeOf: matTypeOf, matTypeLabel: matTypeLabel, isFused: isFused, schedOptLabel: schedOptLabel, DR_PC: DR_PC
  };
})(window.IsoSketch);
