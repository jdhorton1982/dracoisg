/* Iso Sketch - isometric projection, direction snapping, and small geometry helpers.

   Model space is real 3D inches: +X east, +Y north, +Z up.
   Sheet space is hundredths of a paper inch, y down. An 11x17 sheet is 1700 x 1100.

   Projection:  sx = (x - y) * cos30
                sy = -(x + y) * sin30 - z
*/
window.IsoSketch = window.IsoSketch || {};
(function (A) {
  'use strict';

  var C30 = Math.cos(Math.PI / 6);   /* 0.8660254 */
  var S30 = 0.5;
  var K = 0.5522847498;              /* circle-to-bezier constant */
  var R2 = Math.SQRT2;

  /* ---- vector helpers ---- */
  function v3(a, b, c) { return [a, b, c]; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function mul(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function len(a) { return Math.sqrt(dot(a, a)); }
  function norm(a) { var l = len(a) || 1; return mul(a, 1 / l); }
  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }
  function eq3(a, b, tol) {
    tol = tol == null ? 1e-4 : tol;
    return Math.abs(a[0] - b[0]) < tol && Math.abs(a[1] - b[1]) < tol && Math.abs(a[2] - b[2]) < tol;
  }

  /* 2D */
  function add2(a, b) { return [a[0] + b[0], a[1] + b[1]]; }
  function sub2(a, b) { return [a[0] - b[0], a[1] - b[1]]; }
  function mul2(a, s) { return [a[0] * s, a[1] * s]; }
  function dot2(a, b) { return a[0] * b[0] + a[1] * b[1]; }
  function len2(a) { return Math.sqrt(a[0] * a[0] + a[1] * a[1]); }
  function norm2(a) { var l = len2(a) || 1; return [a[0] / l, a[1] / l]; }
  function perp2(a) { return [-a[1], a[0]]; }
  function dist2(a, b) { return len2(sub2(a, b)); }

  /* ---- which way north faces on the sheet ----

     Model space never moves: +X is east, +Y is north, +Z is up, and a drawing
     saved on one setting reads identically on another. What turns is the PLAN,
     in ninety-degree steps, before the isometric transform - so the whole sheet
     turns together.

     THAT IS THE ONLY HONEST WAY TO DO IT. Turning the north arrow on its own
     would take four lines and produce a drawing that lies: the arrow would say
     north while every run, dimension and elevation on the sheet still pointed
     the old way. Rotating here means the arrow follows the geometry rather than
     being decoration next to it, and the pointer follows too, because `unproj`
     turns the same amount back.

     0 is the classic orientation with north up-left. */
  var PLAN_ROT = 0;
  var PLAN_ROTS = [0, 90, 180, 270];

  function setPlanRotation(deg) {
    var d = ((Math.round((deg || 0) / 90) * 90) % 360 + 360) % 360;
    PLAN_ROT = d;
    return PLAN_ROT;
  }
  function planRotation() { return PLAN_ROT; }

  /* Turn the plan by PLAN_ROT. Exact integer swaps rather than sin/cos, so a
     point on an axis stays exactly on it and snapping is not fighting rounding
     at the fifteenth decimal place. */
  function rotPlan(p) {
    switch (PLAN_ROT) {
      case 90:  return [-p[1],  p[0], p[2]];
      case 180: return [-p[0], -p[1], p[2]];
      case 270: return [ p[1], -p[0], p[2]];
      default:  return p;
    }
  }
  function unrotPlan(p) {
    switch (PLAN_ROT) {
      case 90:  return [ p[1], -p[0], p[2]];
      case 180: return [-p[0], -p[1], p[2]];
      case 270: return [-p[1],  p[0], p[2]];
      default:  return p;
    }
  }

  /* ---- projection ---- */
  function proj(p0) {
    var p = rotPlan(p0);
    return [(p[0] - p[1]) * C30, -(p[0] + p[1]) * S30 - p[2]];
  }

  /* Screen point (model 2D, before sheet scale) back to 3D at a given elevation. */
  function unproj(s, z) {
    z = z || 0;
    var a = s[0] / C30;             /* x - y */
    var b = -(s[1] + z) / S30;      /* x + y */
    /* Back out the plan rotation, so a click lands on the model point that is
       under the pointer rather than the one that would have been there at the
       default orientation. */
    return unrotPlan([(a + b) / 2, (b - a) / 2, z]);
  }

  /* ---- the drawing directions ---- */
  var AXES = [
    { key: 'E', v: [1, 0, 0], label: 'East' },
    { key: 'W', v: [-1, 0, 0], label: 'West' },
    { key: 'N', v: [0, 1, 0], label: 'North' },
    { key: 'S', v: [0, -1, 0], label: 'South' },
    { key: 'U', v: [0, 0, 1], label: 'Up' },
    { key: 'D', v: [0, 0, -1], label: 'Down' }
  ];

  /* The twelve 45 degree combinations, for rolling offsets. */
  var DIAGONALS = (function () {
    var out = [], pairs = [[0, 1], [0, 2], [1, 2]];
    var nameOf = ['E', 'N', 'U'], negOf = ['W', 'S', 'D'];
    pairs.forEach(function (pr) {
      [1, -1].forEach(function (sa) {
        [1, -1].forEach(function (sb) {
          var v = [0, 0, 0];
          v[pr[0]] = sa / R2; v[pr[1]] = sb / R2;
          out.push({
            key: (sa > 0 ? nameOf[pr[0]] : negOf[pr[0]]) + '-' + (sb > 0 ? nameOf[pr[1]] : negOf[pr[1]]),
            v: v, diag: true,
            label: '45° ' + (sa > 0 ? nameOf[pr[0]] : negOf[pr[0]]) + '/' + (sb > 0 ? nameOf[pr[1]] : negOf[pr[1]])
          });
        });
      });
    });
    return out;
  })();

  var ALL_DIRS = AXES.concat(DIAGONALS);

  function dirs(allow45) { return allow45 ? ALL_DIRS : AXES; }

  function dirKey(v) {
    var best = null, bestD = -2;
    ALL_DIRS.forEach(function (d) {
      var s = dot(d.v, norm(v));
      if (s > bestD) { bestD = s; best = d; }
    });
    return bestD > 0.999 ? best.key : null;
  }

  function dirByKey(k) {
    for (var i = 0; i < ALL_DIRS.length; i++) if (ALL_DIRS[i].key === k) return ALL_DIRS[i];
    return null;
  }

  function dirLabel(v) {
    var k = dirKey(v);
    var d = k && dirByKey(k);
    return d ? d.label : 'skew';
  }

  /* Two unit vectors spanning the plane normal to d, chosen so symbols read
     the way they do on a hand-drawn isometric. */
  function perpAxes(d) {
    var ax = [Math.abs(d[0]), Math.abs(d[1]), Math.abs(d[2])];
    var nz = ax.filter(function (v) { return v > 1e-6; }).length;
    if (nz === 1) {
      if (ax[2] > 0.5) return [[1, 0, 0], [0, 1, 0]];        /* vertical run */
      if (ax[0] > 0.5) return [[0, 1, 0], [0, 0, 1]];        /* east/west run */
      return [[1, 0, 0], [0, 0, 1]];                          /* north/south run */
    }
    /* diagonal: the missing axis, plus the in-plane difference vector */
    var missing = ax[0] < 1e-6 ? [1, 0, 0] : (ax[1] < 1e-6 ? [0, 1, 0] : [0, 0, 1]);
    var second = norm(cross(d, missing));
    return [missing, second];
  }

  /* ---- sheet transform ---- */
  /* A page places the model with a scale (sheet units per model inch) and an origin. */
  function toSheet(p3, scale, origin) {
    var s = proj(p3);
    return [s[0] * scale + origin[0], s[1] * scale + origin[1]];
  }
  function toModel2(sheetPt, scale, origin) {
    return [(sheetPt[0] - origin[0]) / scale, (sheetPt[1] - origin[1]) / scale];
  }
  function sheetToModel3(sheetPt, scale, origin, z) {
    return unproj(toModel2(sheetPt, scale, origin), z);
  }

  /* ---- length snapping ---- */
  function snapLen(L, grid, diag) {
    var step = diag ? grid * R2 : grid;
    if (!step) return L;
    return Math.round(L / step) * step;
  }

  /* Choose the drawing direction and length that best match where the cursor is.
     from3  start point in model inches
     to2    cursor in model 2D (already un-scaled)
     opts   { allow45, grid, minLen } */
  function pickDir(from3, to2, opts) {
    opts = opts || {};
    var list = dirs(opts.allow45);
    var base = proj(from3);
    var delta = sub2(to2, base);
    var best = null;
    list.forEach(function (d) {
      var pd = proj(d.v);
      var d2 = dot2(pd, pd);
      if (d2 < 1e-9) return;
      var L = dot2(delta, pd) / d2;
      if (L <= 0) return;
      var resid = len2(sub2(delta, mul2(pd, L)));
      if (!best || resid < best.resid) best = { dir: d, len: L, resid: resid };
    });
    if (!best) {
      best = { dir: list[0], len: opts.grid || 12, resid: 0 };
    }
    var L = snapLen(best.len, opts.grid, best.dir.diag);
    if (L < (opts.minLen || 1)) L = opts.grid ? (best.dir.diag ? opts.grid * R2 : opts.grid) : (opts.minLen || 12);
    return { dir: best.dir, v: best.dir.v, len: L, p: add(from3, mul(best.dir.v, L)) };
  }

  /* ---- 2D primitives used by the symbol library ---- */

  /* An ellipse given a center and two conjugate semi-diameters, as an SVG path.
     Used for flange faces and anything else that is really a disc in 3D. */
  function ellipsePath(c, u, v) {
    function pt(a, b) { return [c[0] + a[0] + b[0], c[1] + a[1] + b[1]]; }
    function f(p) { return p[0].toFixed(2) + ' ' + p[1].toFixed(2); }
    var ku = mul2(u, K), kv = mul2(v, K);
    var P = [
      [u[0], u[1]], [v[0], v[1]], [-u[0], -u[1]], [-v[0], -v[1]]
    ];
    var s = 'M ' + f(pt(P[0], [0, 0]));
    s += ' C ' + f(pt(P[0], kv)) + ' ' + f(pt(P[1], ku)) + ' ' + f(pt(P[1], [0, 0]));
    s += ' C ' + f(pt(P[1], mul2(ku, -1))) + ' ' + f(pt(P[2], kv)) + ' ' + f(pt(P[2], [0, 0]));
    s += ' C ' + f(pt(P[2], mul2(kv, -1))) + ' ' + f(pt(P[3], mul2(ku, -1))) + ' ' + f(pt(P[3], [0, 0]));
    s += ' C ' + f(pt(P[3], ku)) + ' ' + f(pt(P[0], mul2(kv, -1))) + ' ' + f(pt(P[0], [0, 0]));
    return s + ' Z';
  }

  function polyPath(pts, close) {
    var s = pts.map(function (p, i) {
      return (i ? 'L ' : 'M ') + p[0].toFixed(2) + ' ' + p[1].toFixed(2);
    }).join(' ');
    return close ? s + ' Z' : s;
  }

  /* Closest point on segment ab to p, returned as {t, p, d}. */
  function nearestOnSeg(a, b, p) {
    var ab = sub2(b, a), l2 = dot2(ab, ab);
    var t = l2 < 1e-9 ? 0 : Math.max(0, Math.min(1, dot2(sub2(p, a), ab) / l2));
    var q = add2(a, mul2(ab, t));
    return { t: t, p: q, d: dist2(q, p) };
  }

  /* ---- number formatting ---- */
  var FRACS = [
    [1, '1'], [0.9375, '15/16'], [0.875, '7/8'], [0.8125, '13/16'], [0.75, '3/4'],
    [0.6875, '11/16'], [0.625, '5/8'], [0.5625, '9/16'], [0.5, '1/2'], [0.4375, '7/16'],
    [0.375, '3/8'], [0.3125, '5/16'], [0.25, '1/4'], [0.1875, '3/16'], [0.125, '1/8'],
    [0.0625, '1/16'], [0, '']
  ];

  function fracOf(x) {
    var best = FRACS[FRACS.length - 1], bd = 1;
    for (var i = 0; i < FRACS.length; i++) {
      var d = Math.abs(x - FRACS[i][0]);
      if (d < bd) { bd = d; best = FRACS[i]; }
    }
    return best;
  }

  /* 150.5 -> 12'-6 1/2"  (or 3823 mm on a metric drawing - the model is
     always in inches; only what is shown and typed changes) */
  var UNITS = { mode: 'imperial', metric: 'mm' };
  /* `metric` is the unit a metric drawing shows and reads a bare number in:
     mm (the default, and what every metric drawing before it used), cm or m. */
  function setUnits(m, mu) {
    UNITS.mode = m === 'metric' ? 'metric' : 'imperial';
    UNITS.metric = mu === 'cm' || mu === 'm' ? mu : 'mm';
  }
  function trimNum(v, dp) { return String(Number(v.toFixed(dp))); }
  function feetInches(inches) {
    if (UNITS.mode === 'metric') {
      if (UNITS.metric === 'm') return trimNum(inches * 0.0254, 3) + ' m';
      if (UNITS.metric === 'cm') return trimNum(inches * 2.54, 1) + ' cm';
      return Math.round(inches * 25.4) + ' mm';
    }
    var neg = inches < 0;
    var v = Math.abs(inches);
    var ft = Math.floor(v / 12);
    var rem = v - ft * 12;
    var whole = Math.floor(rem + 1e-6);
    var f = fracOf(rem - whole);
    if (f[1] === '1') { whole += 1; f = ['', '']; }
    if (whole >= 12) { ft += 1; whole -= 12; }
    var s = ft + "'-" + whole + (f[1] ? ' ' + f[1] : '') + '"';
    return (neg ? '-' : '') + s;
  }

  /* 150.5 -> 12.54 (feet, for BOM totals) */
  function toFeet(inches) { return inches / 12; }

  A.Geom = {
    C30: C30, S30: S30, R2: R2, UNITS: UNITS, setUnits: setUnits,
    v3: v3, add: add, sub: sub, mul: mul, dot: dot, len: len, norm: norm, cross: cross, eq3: eq3,
    add2: add2, sub2: sub2, mul2: mul2, dot2: dot2, len2: len2, norm2: norm2, perp2: perp2, dist2: dist2,
    proj: proj, unproj: unproj,
    PLAN_ROTS: PLAN_ROTS, setPlanRotation: setPlanRotation, planRotation: planRotation,
    AXES: AXES, DIAGONALS: DIAGONALS, ALL_DIRS: ALL_DIRS,
    dirs: dirs, dirKey: dirKey, dirByKey: dirByKey, dirLabel: dirLabel, perpAxes: perpAxes,
    toSheet: toSheet, toModel2: toModel2, sheetToModel3: sheetToModel3,
    snapLen: snapLen, pickDir: pickDir,
    ellipsePath: ellipsePath, polyPath: polyPath, nearestOnSeg: nearestOnSeg,
    feetInches: feetInches, toFeet: toFeet
  };
})(window.IsoSketch);
