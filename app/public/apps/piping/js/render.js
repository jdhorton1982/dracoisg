/* Iso Sketch - sheet renderer.

   One function draws a page. The interactive canvas and the print/export path
   both call it, so what you see is what comes out of the printer.
*/
window.IsoSketch = window.IsoSketch || {};
(function (A) {
  'use strict';

  var G = A.Geom, C = A.Catalog, M = A.Model, S = A.Symbols, CO = A.Callouts;
  var NS = A.Svg.NS;

  var W = { pipe: 3.2, thick: 3.0, med: 2.0, thin: 1.4, hair: 0.9 };

  /* ---- the sheet's fixed geometry ----

     ONE PLACE, because every block on the sheet used to carry its own copy of
     these numbers - the frame at 50/40, the column at 1030, the title block
     at 930 - and moving the border meant finding all of them. Sheet units are
     hundredths of an inch, so the border sits 1/8" (12.5) in from the paper
     edge all round: the drawing gets the room and the print still clears the
     printer's own unprintable strip on anything that can do borderless 11x17.

     The right-hand column is 620 wide and hangs off the INNER frame line, so
     the title block sits flush in the corner with no paper showing between it
     and the border. Everything else in the column - BOM, legend, notes, the
     revision block - shares that right edge. */
  var LAYOUT = (function () {
    var margin = 12.5, gap = 8, colW = 620, titleH = 130;
    var outer = { x: margin, y: margin, w: M.SHEET_W - 2 * margin, h: M.SHEET_H - 2 * margin };
    var inner = { x: outer.x + gap, y: outer.y + gap, w: outer.w - 2 * gap, h: outer.h - 2 * gap };
    inner.r = inner.x + inner.w;
    inner.b = inner.y + inner.h;
    return {
      outer: outer, inner: inner,
      colW: colW, colX: inner.r - colW, colR: inner.r, colTop: inner.y + 12,
      titleH: titleH, titleY: inner.b - titleH
    };
  })();

  var LIGHT = {
    paper: '#ffffff', ink: '#14181d', grid: '#ccd6e2', gridStrong: '#b3c1d1',
    dim: '#4a5460', weld: '#d0021b', mat: '#0b57d0', flange: '#188a4d', tint: '#f2f5f9', rule: '#333b45'
  };
  var DARK = {
    paper: '#151a21', ink: '#e8eef6', grid: '#2a323d', gridStrong: '#39434f',
    dim: '#9fadbd', weld: '#ff6b6b', mat: '#66a9ff', flange: '#4fd38a', tint: '#1d242d', rule: '#8a97a6'
  };

  function palette(doc) {
    return doc.settings.sheetInk === 'dark' ? DARK : LIGHT;
  }

  /* Bubbles, notes and the SVG primitives live in callouts.js, which the
     redline overlay loads without this file. */
  var el = A.Svg.el, text = A.Svg.text, arrowHead = A.Svg.arrowHead;
  var textWidth = A.Svg.textWidth, fitSize = A.Svg.fitSize;

  /* ---- text that stays inside its box ----
     SVG text does not wrap and does not clip. A legend label or a BOM
     description wider than its column is drawn straight over the column beside
     it, or off the edge of the sheet, and it looks like a layout somebody gave
     up on rather than like text that is too long.

     Shrink first, to a floor. Below the floor stop shrinking and take
     characters off instead: a line nobody can read is worse than a line that
     is short, and 11x17 is often printed reduced. */
  function fitText(g, str, x, y, maxW, opts) {
    opts = opts || {};
    var max = opts.size || 10.5, min = opts.min || 8.5;
    var s = str == null ? '' : String(str);
    var size = fitSize(s, maxW, max, min, opts.bold);
    if (s && textWidth(s, size, opts.bold) > maxW) {
      var ell = String.fromCharCode(8230);
      while (s.length > 1 && textWidth(s + ell, size, opts.bold) > maxW) s = s.slice(0, -1);
      s += ell;
    }
    return text(g, s, x, y, { size: size, bold: opts.bold, fill: opts.fill,
                              anchor: opts.anchor, track: opts.track, mono: opts.mono });
  }

  /* ---- movable labels ----
     Everything here is placed by rule, and a rule cannot know that this run has
     a valve, a support and a spec break within six inches of each other. Each
     label carries an optional offset in sheet units, so it can be dragged clear
     and stay where it was put. Nothing else about it changes. */
  function lblAt(e, key, x, y) {
    var o = e.lbl && e.lbl[key];
    return o ? [x + o[0], y + o[1]] : [x, y];
  }

  /* A transparent handle over the label, rotated with it so a dimension running
     up a riser is grabbed where it looks like it is. */
  function lblGrab(parent, e, key, p, w, size, opts, rot, anchor) {
    if (!opts || !opts.interactive) return;
    var x = anchor === 'middle' ? p[0] - w / 2 : (anchor === 'end' ? p[0] - w : p[0]);
    el('rect', {
      x: x - 4, y: p[1] - size * 1.15, width: w + 8, height: size * 1.7,
      fill: 'transparent', class: 'ax-hit ax-hit-lbl',
      'data-id': e.id, 'data-lbl': key,
      transform: rot == null ? null : 'rotate(' + rot + ' ' + p[0] + ' ' + p[1] + ')'
    }, parent);
  }

  function pipeWidth(sizeKey) {
    var n = C.nps(sizeKey || '2');
    return Math.max(2.2, Math.min(4.4, 2.2 + n * 0.11));
  }

  /* Clip an infinite line to a rect. */
  function clipLine(p, d, r) {
    var t0 = -1e9, t1 = 1e9, lo = [r.x, r.y], hi = [r.x + r.w, r.y + r.h];
    for (var i = 0; i < 2; i++) {
      if (Math.abs(d[i]) < 1e-9) { if (p[i] < lo[i] || p[i] > hi[i]) return null; }
      else {
        var a = (lo[i] - p[i]) / d[i], b = (hi[i] - p[i]) / d[i];
        if (a > b) { var t = a; a = b; b = t; }
        t0 = Math.max(t0, a); t1 = Math.min(t1, b);
      }
    }
    if (t1 <= t0) return null;
    return [[p[0] + d[0] * t0, p[1] + d[1] * t0], [p[0] + d[0] * t1, p[1] + d[1] * t1]];
  }

  /* ---- grid ---- */
  function drawGrid(root, pg, pal, st) {
    var g = el('g', { class: 'ax-grid', 'pointer-events': 'none' }, root);
    var step = st.grid * pg.scale;
    if (step < 7) return;                       /* too dense to read */
    var a = G.mul2(G.proj([1, 0, 0]), step);
    var b = G.mul2(G.proj([0, 1, 0]), step);
    var rect = LAYOUT.inner;
    var diag = Math.sqrt(rect.w * rect.w + rect.h * rect.h);
    var N = Math.min(500, Math.ceil(diag / step) + 3);
    var o = pg.origin;
    var dirs = [
      { d: G.norm2(a), off: b },
      { d: G.norm2(b), off: a },
      { d: G.norm2(G.add2(a, b)), off: a }
    ];
    var path = [], major = [];
    dirs.forEach(function (fam) {
      for (var k = -N; k <= N; k++) {
        var p = [o[0] + fam.off[0] * k, o[1] + fam.off[1] * k];
        var seg = clipLine(p, fam.d, rect);
        if (!seg) continue;
        (k % 5 === 0 ? major : path).push(G.polyPath(seg));
      }
    });
    if (path.length) el('path', { d: path.join(' '), stroke: pal.grid, 'stroke-width': 0.6, fill: 'none' }, g);
    if (major.length) el('path', { d: major.join(' '), stroke: pal.gridStrong, 'stroke-width': 0.9, fill: 'none' }, g);
  }

  /* ---- drawing body ---- */
  function drawPipes(g, doc, pg, pal, opts) {
    var sc = pg.scale, or = pg.origin;
    M.pipes(pg).forEach(function (e) {
      var a = G.toSheet(M.pipeStart(e), sc, or), b = G.toSheet(M.pipeEnd(e), sc, or);
      var sel = opts.selection && opts.selection[e.id];
      var grp = el('g', { class: 'ax-el', 'data-id': e.id, 'data-k': 'pipe' }, g);
      if (sel) el('path', { d: G.polyPath([a, b]), stroke: '#ff9500', 'stroke-width': pipeWidth(e.size) + 7, 'stroke-linecap': 'round', fill: 'none', opacity: 0.45 }, grp);
      /* Below ground: a hidden line, long dashes, so buried pipe reads apart
         from the rack at a glance and on a black-and-white print. */
      var hidden = e.ug && doc.settings.showGrade !== false;
      var pw = pipeWidth(e.size);
      el('path', {
        d: G.polyPath([a, b]), stroke: e.color || pal.ink, 'stroke-width': pw,
        'stroke-linecap': hidden ? 'butt' : 'round', fill: 'none',
        'stroke-dasharray': hidden ? (Math.max(12, pw * 4) + ' ' + Math.max(6, pw * 2)) : null
      }, grp);
      if (opts.interactive) {
        el('path', { d: G.polyPath([a, b]), stroke: 'transparent', 'stroke-width': 16, fill: 'none', class: 'ax-hit' }, grp);
      }

      /* The line number reads along the run, on the opposite side from the
         dimension so the two never sit on top of each other. */
      if (e.tag && doc.settings.showLineNos) {
        var v = G.sub2(b, a), L = G.len2(v);
        if (L >= 40) {
          var u = G.norm2(v), n = G.perp2(u);
          if (n[1] > 0) n = [-n[0], -n[1]];        /* dimension side */
          var mid = lblAt(e, 'ln', (a[0] + b[0]) / 2 - n[0] * 17, (a[1] + b[1]) / 2 - n[1] * 17);
          var ang = Math.atan2(u[1], u[0]) * 180 / Math.PI;
          if (ang > 90) ang -= 180; else if (ang < -90) ang += 180;
          text(grp, e.tag, mid[0], mid[1], {
            size: 11.5, fill: pal.ink, anchor: 'middle', bold: true, rotate: ang.toFixed(1)
          });
          lblGrab(grp, e, 'ln', mid, A.Callouts.textWidth(e.tag, 11.5, true), 11.5, opts, ang.toFixed(1), 'middle');
        }
      }
    });
  }

  /* End grips on the selected pipes: drag one along the run to make the leg
     longer or shorter. Their own pass, after everything else, because the
     elbow or flange sitting on a pipe end would otherwise take the click. */
  function drawGrips(g, pg, opts) {
    if (!opts.interactive || !opts.selection) return;
    var sc = pg.scale, or = pg.origin;
    M.pipes(pg).forEach(function (e) {
      if (!opts.selection[e.id]) return;
      var grp = el('g', { class: 'ax-el', 'data-id': e.id, 'data-k': 'pipe' }, g);
      [['s', M.pipeStart(e)], ['e', M.pipeEnd(e)]].forEach(function (gp) {
        var q = G.toSheet(gp[1], sc, or);
        el('rect', { x: q[0] - 7, y: q[1] - 7, width: 14, height: 14, rx: 2,
                     fill: '#ffffff', stroke: '#ff9500', 'stroke-width': 2.5,
                     class: 'ax-grip', 'data-grip': gp[0], style: 'cursor:move' }, grp);
      });
    });
  }

  function drawFittings(g, doc, pg, pal, opts) {
    var sc = pg.scale, or = pg.origin;
    pg.elements.forEach(function (e) {
      if (e.k === 'sup') return;                 /* drawn in its own pass */
      if (e.k !== 'fit' && e.k !== 'olet') return;
      var r = M.resolve(pg, e);
      var c = G.toSheet(r.p, sc, or);
      var ctx;
      if (e.k === 'olet') {
        ctx = {
          c: c, d: e.d, d2: null, r: S.symR(r.run ? r.run.size : e.size2),
          r2: S.symR(e.size2), scale: sc, stubPx: (e.stub || 8) * sc,
          runDir: r.run ? r.run.d : [1, 0, 0]
        };
      } else {
        ctx = {
          c: c, d: r.d, d2: e.d2 || null, r: S.symR(e.size),
          r2: S.symR(e.size2 || e.size), scale: sc, stubPx: 0, runDir: r.d,
          odRatio: C.od(e.size2 || e.size) / C.od(e.size),
          ends: e.ends || 'BW',
          stem: M.stemFor(e, r.d)
        };
      }
      var parts = S.build(e.kind, ctx);
      /* An inline valve draws no joint of its own, so its end connection is put
         on either side of it - which is what makes a flanged valve in a welded
         line readable as the flanged valve it is. */
      var cmpI = C.comp(e.kind);
      var markEnds = (C.isValveLike(e.kind) && cmpI.ej !== 'grooved' && (e.ends === 'FLG' || e.ends === 'THD' || e.ends === 'SW' || e.ends === 'GRV' || e.ends === 'MJ')) ||
                     ((e.ends === 'GRV' || e.ends === 'MJ' || e.ends === 'EF') && cmpI.inline && cmpI.group === 'Fitting');
      if (e.k === 'fit' && markEnds && !(e.ends === 'FLG' && e.mated)) {
        var av = G.norm2(G.proj(r.d)), off = ctx.r * (cmpI.ej ? (cmpI.ej === 'universal' ? 2.6 : cmpI.ej === 'slip' ? 2.0 : 1.9) : cmpI.group === 'Fitting' ? 1.3 : 1.9);
        ((cmpI.legs || 2) < 2 ? [-1] : [-1, 1]).forEach(function (sgn) {
          var q = [c[0] + av[0] * off * sgn, c[1] + av[1] * off * sgn];
          parts = parts.concat(S.jointMark(q, r.d, ctx.r, e.ends));
        });
      }
      /* A thrust block on the fitting: hatched concrete on the side the
         thrust pushes, tagged with its number and bearing area. */
      var tbLbl = null;
      if (e.k === 'fit' && e.tb && M.thrustOf) {
        var th = M.thrustOf(doc, pg, e);
        if (th && th.dir) {
          var tbk = S.thrustBlock(c, th.dir, ctx.r * (C.isValveLike(e.kind) ? 1.8 : 1));
          parts = parts.concat(tbk.parts);
          tbLbl = { at: tbk.label, t1: 'TB-' + M.thrustNo(pg, e), t2: isFinite(th.area) ? th.area.toFixed(1) + ' SF' : 'SEE ENGR' };
        }
      }
      var grp = el('g', { class: 'ax-el', 'data-id': e.id, 'data-k': e.k }, g);
      if (opts.selection && opts.selection[e.id]) {
        el('circle', { cx: c[0], cy: c[1], r: Math.max(ctx.r, 12) * 1.8, fill: '#ff9500', opacity: 0.28 }, grp);
      }
      if (tbLbl) {
        var tq = lblAt(e, 'tb', tbLbl.at[0], tbLbl.at[1]);
        text(grp, tbLbl.t1, tq[0], tq[1], { size: 9.5, bold: true, fill: pal.ink, anchor: 'middle' });
        text(grp, tbLbl.t2, tq[0], tq[1] + 10, { size: 8.5, fill: pal.dim, anchor: 'middle' });
        if (opts.interactive) lblGrab(grp, e, 'tb', [tq[0], tq[1]], A.Callouts.textWidth(tbLbl.t1, 9.5, true), 9.5, opts, null, 'middle');
      }
      /* The symbol in the fitting's colour (its own, or its run's); its tags
         and notes stay in ink so they read the same on every sheet. */
      var fink = M.fitColor(pg, e) || pal.ink;
      parts.forEach(function (pt) {
        el('path', {
          d: pt.p, fill: pt.f === 'ink' ? fink : (pt.f === 'bg' ? pal.paper : 'none'),
          stroke: fink, 'stroke-width': W[pt.w] || W.thin,
          'stroke-linecap': 'round', 'stroke-linejoin': 'round'
        }, grp);
      });
      /* Bolt holes. Only where they are not the default, unless the drawing has
         been told to state every one - a note that is always true is a note
         nobody reads by the third flange. */
      if (e.k === 'fit' && C.comp(e.kind).group === 'Flange' && e.kind !== 'gasket' && e.kind !== 'boltSet') {
        var bt = e.bolt === 'other' ? (e.boltNote || '') : C.boltNote(e.bolt || 'straddle');
        if (bt && (e.bolt !== 'straddle' || doc.settings.boltNoteAll)) {
          /* On a leader and clear of the dimension and elevation bands. A flange
             sits at whatever t it sits at, and a flanged valve puts one either
             side of mid-run - which is exactly where those labels live, so a
             note tucked in close lands on top of them. */
          var bu = G.norm2(G.proj(r.d));
          var bn = G.perp2(bu);
          if (bn[1] > 0) bn = [-bn[0], -bn[1]];
          /* Lean away from the middle of the run. The dimension, the elevation
             and a valve's tag all sit at mid-span, and a flanged valve puts a
             flange either side of one - so a note that always leans the same
             way walks straight into them. */
          var lean = (e.host && e.t != null && e.t < 0.5) ? -1 : 1;
          var anchor = [c[0] + bn[0] * ctx.r * 1.1, c[1] + bn[1] * ctx.r * 1.1];
          var to = [c[0] + bn[0] * ctx.r * 3.8 + bu[0] * ctx.r * 2.6 * lean,
                    c[1] + bn[1] * ctx.r * 3.8 + bu[1] * ctx.r * 2.6 * lean];
          bu = [bu[0] * lean, bu[1] * lean];
          to = lblAt(e, 'bolt', to[0], to[1]);
          var ba = bu[0] < 0 ? 'end' : 'start';
          var bp = [to[0] + (bu[0] < 0 ? -4 : 4), to[1] - 3];
          el('path', { d: G.polyPath([anchor, to]), stroke: pal.dim, 'stroke-width': 1, fill: 'none' }, grp);
          text(grp, bt, bp[0], bp[1], { size: 9.5, fill: pal.dim, anchor: ba });
          lblGrab(grp, e, 'bolt', bp, A.Callouts.textWidth(bt, 9.5, false), 9.5, opts, null, ba);
        }
      }

      var ci = C.comp(e.kind);
      if (ci.inst) {
        /* ISA balloon: letters over loop number, on the end of the connection. */
        var bvi = G.norm2(G.proj(e.d)), li = Math.max(ctx.stubPx || 0, 22), Rb = 14;
        var bc = lblAt(e, 'tag', c[0] + bvi[0] * (li + Rb), c[1] + bvi[1] * (li + Rb));
        el('circle', { cx: bc[0], cy: bc[1], r: Rb, fill: pal.paper, stroke: pal.ink, 'stroke-width': 1.4 }, grp);
        var tg = String(e.tag || ci.inst).split(/[-\s]+/);
        text(grp, tg[0] || ci.inst, bc[0], bc[1] - 1, { size: 9, bold: true, fill: pal.ink, anchor: 'middle' });
        if (tg[1]) text(grp, tg.slice(1).join('-'), bc[0], bc[1] + 9, { size: 8, fill: pal.ink, anchor: 'middle' });
        if (opts.interactive) el('circle', { cx: bc[0], cy: bc[1], r: Rb, fill: 'transparent', class: 'ax-hit ax-hit-lbl', 'data-id': e.id, 'data-lbl': 'tag' }, grp);
      } else if (e.kind === 'nozzle' && (e.equip || e.noz)) {
        var nzt = [e.equip, e.noz].filter(Boolean).join('  ');
        var nzw = A.Callouts.textWidth(nzt, 11, true) + 14;
        var nb = lblAt(e, 'tag', c[0], c[1] + ctx.r * 3.2 + 12);
        el('rect', { x: nb[0] - nzw / 2, y: nb[1] - 13, width: nzw, height: 18, rx: 9, fill: pal.paper, stroke: pal.ink, 'stroke-width': 1.3 }, grp);
        text(grp, nzt, nb[0], nb[1], { size: 11, bold: true, fill: pal.ink, anchor: 'middle' });
        if (opts.interactive) el('rect', { x: nb[0] - nzw / 2, y: nb[1] - 13, width: nzw, height: 18, fill: 'transparent', class: 'ax-hit ax-hit-lbl', 'data-id': e.id, 'data-lbl': 'tag' }, grp);
      } else if (e.tag && doc.settings.showTags) {
        if (e.k === 'fit' && C.isValveLike(e.kind)) {
          /* Boxed and led, straight up. A valve tag is looked up against a valve
             list, so it has to be findable at a glance rather than read as one
             more note floating near the symbol. */
          var tw = A.Callouts.textWidth(e.tag, 12, true);
          var bw = tw + 14, bh = 18;
          var box = lblAt(e, 'tag', c[0], c[1] - ctx.r * 2.0 - bh);
          var by = box[1];
          el('path', { d: G.polyPath([[c[0], c[1] - ctx.r * 0.9], [box[0], by + bh]]),
                       stroke: pal.dim, 'stroke-width': 1.2, fill: 'none' }, grp);
          el('rect', { x: box[0] - bw / 2, y: by, width: bw, height: bh, rx: 2,
                       fill: pal.paper, stroke: pal.ink, 'stroke-width': 1.4 }, grp);
          text(grp, e.tag, box[0], by + bh - 5, { size: 12, bold: true, fill: pal.ink, anchor: 'middle' });
          /* An expansion joint says how long it is and what it takes up -
             the figures the fitter sets it to and the inspector checks. */
          if (cmpI.ej) {
            var ejl = [parseFloat(e.oal) > 0 ? 'OAL ' + G.feetInches(parseFloat(e.oal)) : '', e.axial ? 'AX ' + e.axial : '', e.lateral ? 'LAT ' + e.lateral : '',
                       e.tieRods ? 'TIED' : ''].filter(Boolean).join('  ');
            if (ejl) text(grp, ejl, box[0], by - 4, { size: 9, fill: pal.dim, anchor: 'middle' });
          }
          if (opts.interactive) {
            el('rect', { x: box[0] - bw / 2, y: by, width: bw, height: bh, fill: 'transparent',
                         class: 'ax-hit ax-hit-lbl', 'data-id': e.id, 'data-lbl': 'tag' }, grp);
          }
        } else {
          var lab = G.norm2(G.proj(e.k === 'olet' ? e.d : r.d));
          var tp = lblAt(e, 'tag', c[0] + lab[0] * (ctx.r + 26), c[1] + lab[1] * (ctx.r + 26) + 4);
          text(grp, e.tag, tp[0], tp[1], { size: 11, fill: pal.dim, anchor: 'middle' });
          lblGrab(grp, e, 'tag', tp, A.Callouts.textWidth(e.tag, 11, false), 11, opts, null, 'middle');
        }
      }
      if (e.k === 'fit' && cmpI.ej && e.shipBars) {
        var sbt = 'REMOVE SHIPPING BARS AFTER INSTALL';
        var sbp = lblAt(e, 'ship', c[0], c[1] + ctx.r * 2.4 + 12);
        text(grp, sbt, sbp[0], sbp[1], { size: 9, bold: true, fill: pal.dim, anchor: 'middle' });
        lblGrab(grp, e, 'ship', sbp, A.Callouts.textWidth(sbt, 9, true), 9, opts, null, 'middle');
      }
      if (opts.interactive) {
        el('circle', { cx: c[0], cy: c[1], r: Math.max(ctx.r, 14), fill: 'transparent', class: 'ax-hit' }, grp);
      }
    });
  }

  /* ---- supports ----
     The mark goes in a hexagon, which is what a support mark is drawn in and
     what keeps it from being read as a valve tag two inches away. */
  function drawSupports(g, doc, pg, pal, opts) {
    if (!doc.settings.showSupports) return;
    var sc = pg.scale, or = pg.origin;
    pg.elements.forEach(function (e) {
      if (e.k !== 'sup') return;
      var r = M.resolve(pg, e);
      var c = G.toSheet(r.p, sc, or);
      var runSize = r.run ? r.run.size : '6';
      var ctx = { c: c, d: e.d, d2: null, r: S.symR(runSize), r2: S.symR(runSize),
                  scale: sc, stubPx: 0, runDir: r.run ? r.run.d : [1, 0, 0], ends: 'BW' };
      var grp = el('g', { class: 'ax-el', 'data-id': e.id, 'data-k': 'sup' }, g);
      if (opts.selection && opts.selection[e.id]) {
        el('circle', { cx: c[0], cy: c[1], r: Math.max(ctx.r, 12) * 2.1, fill: '#ff9500', opacity: 0.26 }, grp);
      }
      var sink = M.fitColor(pg, e) || pal.ink;
      S.build(e.kind, ctx).forEach(function (pt) {
        el('path', {
          d: pt.p, fill: pt.f === 'ink' ? sink : (pt.f === 'bg' ? pal.paper : 'none'),
          stroke: sink, 'stroke-width': W[pt.w] || W.thin,
          'stroke-linecap': 'round', 'stroke-linejoin': 'round'
        }, grp);
      });

      if (e.tag && doc.settings.showTags) {
        var bv = G.norm2(G.proj(e.d));
        var hx = lblAt(e, 'mark', c[0] + bv[0] * ctx.r * 4.2, c[1] + bv[1] * ctx.r * 4.2);
        var rw = Math.max(A.Callouts.textWidth(e.tag, 11, true) / 2 + 7, 13), rh = 11;
        el('path', {
          d: G.polyPath([[hx[0] - rw, hx[1]], [hx[0] - rw * 0.55, hx[1] - rh],
                         [hx[0] + rw * 0.55, hx[1] - rh], [hx[0] + rw, hx[1]],
                         [hx[0] + rw * 0.55, hx[1] + rh], [hx[0] - rw * 0.55, hx[1] + rh]], true),
          fill: pal.paper, stroke: pal.ink, 'stroke-width': 1.4
        }, grp);
        text(grp, e.tag, hx[0], hx[1] + 4, { size: 11, bold: true, fill: pal.ink, anchor: 'middle' });
        if (doc.settings.showSupportElev) {
          var ev = M.supportElevs(doc, pg, e);
          text(grp, (ev.up ? 'EL ' : 'TOS EL ') + G.feetInches(ev.steel),
               hx[0], hx[1] + rh + 12, { size: 9.5, fill: pal.dim, anchor: 'middle' });
        }
        el('path', { d: G.polyPath([[c[0] + bv[0] * ctx.r * 2.6, c[1] + bv[1] * ctx.r * 2.6],
                                    [hx[0] - bv[0] * rh, hx[1] - bv[1] * rh]]),
                     stroke: pal.dim, 'stroke-width': 1.2, fill: 'none' }, grp);
        if (opts.interactive) {
          el('rect', { x: hx[0] - rw, y: hx[1] - rh, width: rw * 2, height: rh * 2, fill: 'transparent',
                       class: 'ax-hit ax-hit-lbl', 'data-id': e.id, 'data-lbl': 'mark' }, grp);
        }
        /* Which way it faces, beside the mark rather than inside it - the
           hexagon is the support's number and crowding a second character in
           there would make both harder to read. Nudgeable like every other
           label, because on a busy run this is one more thing to move. */
        if (e.face) {
          var fp = lblAt(e, 'face', hx[0] + rw + 10, hx[1] + 4);
          text(grp, e.face, fp[0], fp[1], { size: 11, bold: true, fill: pal.ink, anchor: 'middle' });
          lblGrab(grp, e, 'face', fp, A.Callouts.textWidth(e.face, 11, true), 11, opts, null, 'middle');
        }
      }
      if (opts.interactive) {
        el('circle', { cx: c[0], cy: c[1], r: Math.max(ctx.r, 14) * 1.4, fill: 'transparent', class: 'ax-hit' }, grp);
      }
    });
  }

  /* ---- field welds and spool numbers ----
     A field weld is drawn open where a shop weld is a plain dot, because the
     difference is who makes it and where, and that is the difference the sheet
     exists to carry. The spool number is stated once per spool. */
  function drawFieldWelds(g, doc, pg, pal, opts) {
    var sc = pg.scale, or = pg.origin;
    pg.elements.forEach(function (e) {
      if (e.k !== 'fw') return;
      var c = G.toSheet(e.p, sc, or);
      var grp = el('g', { class: 'ax-el', 'data-id': e.id, 'data-k': 'fw' }, g);
      if (opts.selection && opts.selection[e.id]) {
        el('circle', { cx: c[0], cy: c[1], r: 20, fill: '#ff9500', opacity: 0.3 }, grp);
      }
      el('circle', { cx: c[0], cy: c[1], r: 6.5, fill: pal.paper, stroke: pal.ink, 'stroke-width': 2.4 }, grp);
      var lp = lblAt(e, 'fw', c[0] + 11, c[1] - 9);
      text(grp, e.tag || 'FW', lp[0], lp[1], { size: 10, bold: true, fill: pal.ink });
      lblGrab(grp, e, 'fw', lp, A.Callouts.textWidth(e.tag || 'FW', 10, true), 10, opts, null, 'start');
      if (opts.interactive) {
        el('circle', { cx: c[0], cy: c[1], r: 13, fill: 'transparent', class: 'ax-hit' }, grp);
      }
    });
  }

  function drawSpools(g, doc, pg, pal, opts) {
    if (!doc.settings.showSpools) return;
    var sc = pg.scale, or = pg.origin;
    var grp = el('g', { class: 'ax-spool' }, g);
    var seen = {};
    M.pipes(pg).forEach(function (e) {
      if (!e.spool || seen[e.spool]) return;
      seen[e.spool] = 1;
      var a = G.toSheet(M.pipeStart(e), sc, or), b = G.toSheet(M.pipeEnd(e), sc, or);
      var u = G.norm2(G.sub2(b, a)), n = G.perp2(u);
      if (n[1] > 0) n = [-n[0], -n[1]];
      var p = lblAt(e, 'spool', (a[0] + b[0]) / 2 + n[0] * 52, (a[1] + b[1]) / 2 + n[1] * 52);
      var w = A.Callouts.textWidth(e.spool, 12, true) + 16;
      el('rect', { x: p[0] - w / 2, y: p[1] - 13, width: w, height: 19, rx: 2,
                   fill: pal.paper, stroke: pal.ink, 'stroke-width': 1.8 }, grp);
      text(grp, e.spool, p[0], p[1], { size: 12, bold: true, fill: pal.ink, anchor: 'middle' });
      if (opts.interactive) {
        el('rect', { x: p[0] - w / 2, y: p[1] - 13, width: w, height: 19, fill: 'transparent',
                     class: 'ax-hit ax-hit-lbl', 'data-id': e.id, 'data-lbl': 'spool' }, grp);
      }
    });
  }

  function drawWelds(g, pg, pal) {
    var sc = pg.scale, or = pg.origin;
    var pts = M.weldPoints(pg);
    var grp = el('g', { class: 'ax-welds', 'pointer-events': 'none' }, g);
    /* Grooved pipe to grooved pipe: the coupling housing, not a weld dot. */
    M.grooveJoints(pg).forEach(function (j) {
      if (j.key.indexOf('gp:') !== 0) return;
      S.build('grvCoupRigid', { c: G.toSheet(j.p, sc, or), d: j.dir, r: S.symR(j.sz) }).forEach(function (pt) {
        el('path', { d: pt.p, fill: pal.paper, stroke: pal.ink, 'stroke-width': W.med }, grp);
      });
      if (j.kind === 'flex') {
        var fc = G.toSheet(j.p, sc, or), fs = S.symR(j.sz), fu = G.proj(G.perpAxes(j.dir)[0]);
        el('path', { d: G.polyPath([[fc[0] - fu[0] * fs * 1.15, fc[1] - fu[1] * fs * 1.15], [fc[0] + fu[0] * fs * 1.15, fc[1] + fu[1] * fs * 1.15]]), stroke: pal.ink, 'stroke-width': W.thin }, grp);
      }
    });
    pts.forEach(function (w) {
      /* A pipe joint that is not a weld: its own mark - a bell, a gland, an
         electrofusion sleeve. Grooved ones are drawn above. */
      if (w.grv && w.je && w.je !== 'GRV' && w.je !== 'FLG' && w.je !== 'THD') {
        S.jointMark(G.toSheet(w.p, sc, or), w.d || [1, 0, 0], S.symR(w.sz || '2'), w.je).forEach(function (pt) {
          el('path', { d: pt.p, fill: pt.f === 'bg' ? pal.paper : 'none', stroke: pal.ink, 'stroke-width': W[pt.w] || W.thin }, grp);
        });
        return;
      }
      if (w.grv) return;
      var c = G.toSheet(w.p, sc, or);
      el('circle', { cx: c[0], cy: c[1], r: 3.6, fill: pal.paper, stroke: pal.ink, 'stroke-width': 1.4 }, grp);
    });
  }

  /* ---- dimensions ----
     'leg' is one figure per leg, beside it. 'string' breaks a leg at what is
     on it - valves, branches, supports, reducers - with a dimension line,
     extension lines and ticks, and the leg's total outside that. Overall
     adds one figure over a straight run made of several legs, which is the
     number a fitter checks the string against. */
  function dimLine(grp, a, b, n, off, pal, label, ticksAt) {
    var A0 = [a[0] + n[0] * off, a[1] + n[1] * off], B0 = [b[0] + n[0] * off, b[1] + n[1] * off];
    el('path', { d: G.polyPath([A0, B0]), stroke: pal.dim, 'stroke-width': 0.8, fill: 'none' }, grp);
    var u = G.norm2(G.sub2(b, a));
    var tk = [ (u[0] + n[0]) * 4, (u[1] + n[1]) * 4 ];
    (ticksAt || [a, b]).forEach(function (q) {
      var Q = [q[0] + n[0] * off, q[1] + n[1] * off];
      el('path', { d: G.polyPath([[q[0] + n[0] * 5, q[1] + n[1] * 5], [q[0] + n[0] * (off + 5), q[1] + n[1] * (off + 5)]]), stroke: pal.dim, 'stroke-width': 0.6, fill: 'none' }, grp);
      el('path', { d: G.polyPath([[Q[0] - tk[0], Q[1] - tk[1]], [Q[0] + tk[0], Q[1] + tk[1]]]), stroke: pal.dim, 'stroke-width': 1.3, fill: 'none' }, grp);
    });
    return [A0, B0];
  }
  function dimText(grp, a, b, n, off, str, pal, size) {
    var u = G.norm2(G.sub2(b, a)), mid = [(a[0] + b[0]) / 2 + n[0] * off, (a[1] + b[1]) / 2 + n[1] * off];
    var ang = Math.atan2(u[1], u[0]) * 180 / Math.PI;
    if (ang > 90) ang -= 180; else if (ang < -90) ang += 180;
    text(grp, str, mid[0], mid[1], { size: size || 11, fill: pal.dim, anchor: 'middle', rotate: ang.toFixed(1) });
  }
  function stationsOf(pg, e) {
    var out = [];
    pg.elements.forEach(function (o) {
      if (o.host !== e.id) return;
      if (o.k === 'fit') {
        var c = C.comp(o.kind);
        if (o.kind === 'gasket' || o.kind === 'boltSet' || o.mate) return;
        if (!c.inline) return;
      } else if (o.k !== 'olet' && o.k !== 'sup') return;
      var s = (o.t == null ? 0.5 : o.t) * e.len;
      if (s > 0.5 && s < e.len - 0.5) out.push(s);
    });
    out.sort(function (a, b) { return a - b; });
    return out.filter(function (s, i) { return i === 0 || s - out[i - 1] > 0.25; });
  }

  function drawDims(g, pg, pal, opts, st) {
    st = st || {};
    var sc = pg.scale, or = pg.origin;
    var grp = el('g', { class: 'ax-dims' }, g);
    var stringMode = st.dimStyle === 'string';
    M.pipes(pg).forEach(function (e) {
      if (e.noDim) return;
      var a = G.toSheet(M.pipeStart(e), sc, or), b = G.toSheet(M.pipeEnd(e), sc, or);
      var v = G.sub2(b, a), L = G.len2(v);
      if (L < 34) return;
      var u = G.norm2(v), n = G.perp2(u);
      if (n[1] > 0) n = [-n[0], -n[1]];
      var stations = stringMode ? stationsOf(pg, e) : [];
      if (stations.length) {
        var pts = [0].concat(stations, [e.len]), sp = pts.map(function (s) { return G.toSheet(M.pointOnPipe(e, s / e.len), sc, or); });
        var grpS = el('g', { 'pointer-events': 'none' }, grp);
        dimLine(grpS, a, b, n, 22, pal, null, sp);
        for (var i = 0; i < pts.length - 1; i++) {
          if (G.len2(G.sub2(sp[i + 1], sp[i])) < 30) continue;
          dimText(grpS, sp[i], sp[i + 1], n, 26, G.feetInches(pts[i + 1] - pts[i]), pal, 10);
        }
        dimLine(grpS, a, b, n, 46, pal);
        dimText(grpS, a, b, n, 50, G.feetInches(e.len), pal, 11);
        return;
      }
      var mid = lblAt(e, 'dim', (a[0] + b[0]) / 2 + n[0] * 13, (a[1] + b[1]) / 2 + n[1] * 13);
      var ang = Math.atan2(u[1], u[0]) * 180 / Math.PI;
      if (ang > 90) ang -= 180; else if (ang < -90) ang += 180;
      var str = G.feetInches(e.len);
      text(grp, str, mid[0], mid[1], {
        size: 12, fill: pal.dim, anchor: 'middle', rotate: ang.toFixed(1)
      });
      lblGrab(grp, e, 'dim', mid, A.Callouts.textWidth(str, 12, false), 12, opts, ang.toFixed(1), 'middle');
    });

    if (st.dimOverall) {
      /* Straight runs of more than one leg, end to end in the same direction. */
      var ps = M.pipes(pg), startAt = {};
      function k3(p) { return p.map(function (x) { return Math.round(x * 8); }).join(','); }
      ps.forEach(function (p) { (startAt[k3(M.pipeStart(p))] = startAt[k3(M.pipeStart(p))] || []).push(p); });
      function next(p) {
        return (startAt[k3(M.pipeEnd(p))] || []).filter(function (q) { return q !== p && G.dot(q.d, p.d) > 0.999; })[0];
      }
      var hasPrev = {};
      ps.forEach(function (p) { var q = next(p); if (q) hasPrev[q.id] = 1; });
      var og = el('g', { 'pointer-events': 'none' }, grp);
      ps.forEach(function (p) {
        if (hasPrev[p.id]) return;
        var chain = [p], q = next(p), guard = 0;
        while (q && guard++ < 200) { chain.push(q); q = next(q); }
        if (chain.length < 2) return;
        var total = 0; chain.forEach(function (c) { total += c.len; });
        var a = G.toSheet(M.pipeStart(p), sc, or), b = G.toSheet(M.pipeEnd(chain[chain.length - 1]), sc, or);
        var u = G.norm2(G.sub2(b, a)), n = G.perp2(u);
        if (n[1] > 0) n = [-n[0], -n[1]];
        var off = stringMode ? 70 : 40;
        var ticks = [a].concat(chain.map(function (c) { return G.toSheet(M.pipeEnd(c), sc, or); }));
        dimLine(og, a, b, n, off, pal, null, [a, b]);
        dimText(og, a, b, n, off + 4, 'OVERALL ' + G.feetInches(total), pal, 11);
        void ticks;
      });
    }
  }

  /* ---- coordinates ----
     Plant east and north at the points a fitter sets out from: every change
     of direction, every free end, every support and nozzle. Under the
     elevation, where there is one, so the three read as one set. */
  function drawCoords(g, doc, pg, pal, opts) {
    var st = doc.settings;
    if (!st.showCoords || st.showCoords === 'off') return;
    var sc = pg.scale, or = pg.origin, E0 = parseFloat(st.coordE) || 0, N0 = parseFloat(st.coordN) || 0;
    var grp = el('g', { class: 'ax-coords' }, g), seen = {};
    function k3(p) { return p.map(function (x) { return Math.round(x * 8); }).join(','); }
    function at(p3, e, key) {
      var k = k3(p3);
      if (seen[k]) return;
      seen[k] = 1;
      var s = G.toSheet(p3, sc, or), q = lblAt(e, key, s[0] + 15, s[1] + 18);
      var l1 = 'E ' + G.feetInches(E0 + p3[0]), l2 = 'N ' + G.feetInches(N0 + p3[1]);
      text(grp, l1, q[0], q[1], { size: 9.5, fill: pal.dim });
      text(grp, l2, q[0], q[1] + 11, { size: 9.5, fill: pal.dim });
      lblGrab(grp, e, key, [q[0], q[1] + 5], A.Callouts.textWidth(l1.length > l2.length ? l1 : l2, 9.5, false), 16, opts, null, 'start');
    }
    var ends = {};
    M.pipes(pg).forEach(function (e) { [M.pipeStart(e), M.pipeEnd(e)].forEach(function (q) { var k = k3(q); ends[k] = (ends[k] || 0) + 1; }); });
    pg.elements.forEach(function (e) {
      if (e.k === 'fit' && !e.host) {
        var c = C.comp(e.kind);
        if (c.turn || c.branch) at(M.resolve(pg, e).p, e, 'co');
      } else if ((e.k === 'sup') || (e.k === 'fit' && e.kind === 'nozzle')) {
        at(M.resolve(pg, e).p, e, 'co');
      } else if (e.k === 'pipe') {
        if (ends[k3(M.pipeStart(e))] === 1) at(M.pipeStart(e), e, 'coA');
        if (ends[k3(M.pipeEnd(e))] === 1) at(M.pipeEnd(e), e, 'coB');
      }
    });
  }

  /* ---- what is on the outside of the pipe ----
     Insulation as a dashed line each side for the length of the leg, heat
     tracing as a chain line alongside, and slope as an arrow pointing
     downhill with the rate and the fall over the leg. The pipe stays drawn
     level; on an isometric the slope is a note, not geometry. */
  var INSUL = { H: 'HOT', C: 'COLD', P: 'PERS PROT', A: 'ACOUSTIC', F: 'FIRE' };
  function drawPipeNotes(g, doc, pg, pal) {
    var st = doc.settings, sc = pg.scale, or = pg.origin;
    var grp = el('g', { class: 'ax-pipenotes', 'pointer-events': 'none' }, g);
    M.pipes(pg).forEach(function (e) {
      var a = G.toSheet(M.pipeStart(e), sc, or), b = G.toSheet(M.pipeEnd(e), sc, or);
      var v = G.sub2(b, a), L = G.len2(v);
      if (L < 20) return;
      var u = G.norm2(v), n = G.perp2(u);
      if (n[1] > 0) n = [-n[0], -n[1]];
      var w = pipeWidth(e.size) / 2;
      function along(f, off) { return [a[0] + v[0] * f - n[0] * off, a[1] + v[1] * f - n[1] * off]; }
      function ang() { var g0 = Math.atan2(u[1], u[0]) * 180 / Math.PI; if (g0 > 90) g0 -= 180; else if (g0 < -90) g0 += 180; return g0.toFixed(1); }
      var trim = Math.min(0.12, 10 / L);
      if (st.showInsul !== false && e.ins) {
        [1, -1].forEach(function (sg) {
          el('path', { d: G.polyPath([along(trim, sg * (w + 4.5)), along(1 - trim, sg * (w + 4.5))]),
                       stroke: pal.ink, 'stroke-width': 0.9, 'stroke-dasharray': '7 4', fill: 'none' }, grp);
        });
        if (L > 60) {
          var p1 = along(0.22, 16);
          text(grp, 'INS ' + (e.insThk ? e.insThk + '" ' : '') + (INSUL[e.ins] || e.ins), p1[0], p1[1] + 3, { size: 9, fill: pal.dim, anchor: 'middle', rotate: ang() });
        }
      }
      /* Casing: a sleeve drawn round the carrier, closed at each end, and
         named - "12\" CASING". */
      if (e.casing) {
        var cw = w + 7, t0 = Math.min(0.08, 6 / L);
        [1, -1].forEach(function (sg) {
          el('path', { d: G.polyPath([along(t0, sg * cw), along(1 - t0, sg * cw)]), stroke: pal.ink, 'stroke-width': 1.3, fill: 'none' }, grp);
        });
        [t0, 1 - t0].forEach(function (f) {
          el('path', { d: G.polyPath([along(f, -cw), along(f, cw)]), stroke: pal.ink, 'stroke-width': 1.3, fill: 'none' }, grp);
        });
        if (L > 60) {
          var pc = along(0.5, -(cw + 10));
          text(grp, e.casing + '" CASING' + (e.casingNote ? ' - ' + e.casingNote : ''), pc[0], pc[1] + 3, { size: 9, bold: true, fill: pal.dim, anchor: 'middle', rotate: ang() });
        }
      }
      if (st.showInsul !== false && e.trace) {
        el('path', { d: G.polyPath([along(trim, -(w + 9)), along(1 - trim, -(w + 9))]),
                     stroke: pal.ink, 'stroke-width': 0.9, 'stroke-dasharray': '12 3 2 3', fill: 'none' }, grp);
        if (L > 60) {
          var p2 = along(0.78, 18);
          text(grp, e.trace, p2[0], p2[1] + 3, { size: 9, bold: true, fill: pal.dim, anchor: 'middle', rotate: ang() });
        }
      }
      if (st.showSlope !== false && e.slope) {
        var dn = e.slopeDir === -1 ? -1 : 1, du = [u[0] * dn, u[1] * dn];
        var c0 = along(0.68, 22);
        var tail = [c0[0] - du[0] * 22, c0[1] - du[1] * 22], head = [c0[0] + du[0] * 22, c0[1] + du[1] * 22];
        el('path', { d: G.polyPath([tail, head]), stroke: pal.ink, 'stroke-width': 1.1, fill: 'none' }, grp);
        arrowHead(grp, head, du, 7, pal.ink);
        var rate = M.slopeRate(e.slope), fall = rate ? rate * e.len / 12 : null;
        var lab = 'SLOPE ' + e.slope + (fall ? '  FALL ' + G.feetInches(fall) : '');
        var t0 = along(0.68, 34);
        text(grp, lab, t0[0], t0[1] + 3, { size: 9, bold: true, fill: pal.dim, anchor: 'middle', rotate: ang() });
      }
      /* Buried: named along the run, with its cover when given. Off the
         middle, where the dimension and a casing name sit. */
      if (st.showGrade !== false && e.ug && L > 60) {
        var pu = along(0.8, -(w + 12));
        text(grp, 'BURIED' + (e.cover ? ' - ' + e.cover + ' COVER' : ''), pu[0], pu[1] + 3, { size: 9, bold: true, fill: pal.dim, anchor: 'middle', rotate: ang() });
      }
    });
    if (st.showGrade !== false) drawGradeMarks(grp, doc, pg, pal);
  }

  /* ---- grade marks ----
     Where a buried run comes up to meet above-ground pipe: a ground line
     across the pipe with earth hatching under it, and GRADE beside it.
     Drawn level on the sheet whichever way the pipe runs (a grade is a
     level surface), a little way into the above-ground pipe so it clears
     the elbow or flange at the joint. */
  function drawGradeMarks(g, doc, pg, pal) {
    var sc = pg.scale, or = pg.origin;
    M.gradeBreaks(pg).forEach(function (br) {
      var q = G.toSheet(br.p, sc, or);
      var far = G.toSheet(br.agEnd === 0 ? M.pipeEnd(br.ag) : M.pipeStart(br.ag), sc, or);
      var v = G.sub2(far, q), L = G.len2(v);
      var u = L > 0 ? G.norm2(v) : [0, -1];
      var off = Math.min(22, L * 0.3);
      var c = [q[0] + u[0] * off, q[1] + u[1] * off];
      var half = 22, mk = el('g', { class: 'ax-grade' }, g);
      el('path', { d: G.polyPath([[c[0] - half, c[1]], [c[0] + half, c[1]]]), stroke: pal.ink, 'stroke-width': 1.6, fill: 'none' }, mk);
      for (var i = 0; i < 5; i++) {
        var x = c[0] - half + 4 + i * 9;
        el('path', { d: G.polyPath([[x, c[1]], [x - 6, c[1] + 6]]), stroke: pal.ink, 'stroke-width': 0.9, fill: 'none' }, mk);
      }
      text(mk, 'GRADE', c[0] + half + 4, c[1] + 3, { size: 8.5, bold: true, fill: pal.dim });
    });
  }

  /* The key to the two line types, drawn on any sheet that has buried pipe.
     Above the graphic scale, bottom right of the drawing area. */
  function drawGradeKey(g, doc, pg, pal, st) {
    if (st.showGrade === false || !M.pipes(pg).some(function (e) { return e.ug; })) return;
    var I = LAYOUT.inner;
    var right = (st && st.northAt === 'br') ? (I.x + LAYOUT.colX) / 2 + 100 : LAYOUT.colX - 28;
    var x0 = right - 200, y = I.b - (st.showScale !== false ? 100 : 44);
    var grp = el('g', { class: 'ax-gradekey', 'pointer-events': 'none' }, g);
    el('rect', { x: x0 - 8, y: y - 14, width: 216, height: 40, fill: pal.paper, stroke: 'none' }, grp);
    el('path', { d: G.polyPath([[x0, y], [x0 + 50, y]]), stroke: pal.ink, 'stroke-width': 3, 'stroke-linecap': 'round', fill: 'none' }, grp);
    text(grp, 'ABOVE GROUND', x0 + 60, y + 3.5, { size: 9, bold: true, fill: pal.ink });
    el('path', { d: G.polyPath([[x0, y + 18], [x0 + 50, y + 18]]), stroke: pal.ink, 'stroke-width': 3, 'stroke-dasharray': '12 6', fill: 'none' }, grp);
    text(grp, 'BELOW GROUND (BURIED)', x0 + 60, y + 21.5, { size: 9, bold: true, fill: pal.ink });
  }

  /* ---- flow ----
     Drawn on the line, not beside it, because that is where a flow arrow goes
     and there is no ambiguity about which run it belongs to. Set at a third of
     the way along rather than the middle: the middle is where a valve or a
     support usually ends up. */
  function drawFlow(g, doc, pg, pal) {
    if (!doc.settings.showFlow) return;
    var sc = pg.scale, or = pg.origin;
    var grp = el('g', { class: 'ax-flow', 'pointer-events': 'none' }, g);
    M.pipes(pg).forEach(function (e) {
      if (!e.flow) return;
      var a = G.toSheet(M.pipeStart(e), sc, or), b = G.toSheet(M.pipeEnd(e), sc, or);
      if (G.len2(G.sub2(b, a)) < 34) return;
      var u = G.norm2(G.sub2(b, a));
      if (e.flow < 0) u = [-u[0], -u[1]];
      var p = M.pointOnPipe(e, e.flow < 0 ? 0.7 : 0.3);
      var tip = G.toSheet(p, sc, or);
      arrowHead(grp, tip, u, 15, pal.ink);
    });
  }

  /* ---- pipe elevations ----

     An isometric states an elevation where the elevation is a fact worth
     stating: once along a horizontal run, and at both ends of anything that
     rises or falls, because those are the points a fitter sets from.

     Labels are keyed by where they land on the sheet and drawn once, so a
     corner shared by two legs does not get two of the same number stacked on
     each other - which is what happens if you label per pipe and hope. */
  function drawElevations(g, doc, pg, pal, opts) {
    var mode = doc.settings.showElevs;
    if (!mode || mode === 'off') return;
    var sc = pg.scale, or = pg.origin;
    var grp = el('g', { class: 'ax-elev' }, g);
    /* A field isometric has no plant datum. Its elevations are measured from
       wherever the drawing started, and saying "EL" on those would let them
       be read as plant elevations by the next person. */
    var field = !!doc.settings.fieldIso;
    var prefix = (mode === 'bop' ? 'BOP ' : '') + (field ? 'REL ' : 'EL ');
    var seen = {};
    var endsOnly = doc.settings.elevAt === 'ends';

    function at(p3, size, rot, off, e, key) {
      var z = M.elev(doc, p3[2]) - (mode === 'bop' ? C.od(size) / 2 : 0);
      var s = G.toSheet(p3, sc, or);
      var q = lblAt(e, key, s[0] + off[0], s[1] + off[1]);
      var k = Math.round(q[0] / 8) + ',' + Math.round(q[1] / 8);
      if (seen[k]) return;
      seen[k] = 1;
      var anchor = rot == null ? 'start' : 'middle';
      var str = prefix + G.feetInches(z);
      text(grp, str, q[0], q[1], {
        size: 10.5, fill: pal.dim, anchor: anchor, rotate: rot == null ? null : rot
      });
      lblGrab(grp, e, key, q, A.Callouts.textWidth(str, 10.5, false), 10.5, opts, rot, anchor);
    }

    /* Where a horizontal run already states an elevation, a riser landing on
       that same point does not need to state it again. Labelling both gives you
       the same number twice within an inch of itself, which is how a drawing
       gets busy without getting clearer. */
    function ptKey(p) { return [0, 1, 2].map(function (i) { return Math.round(p[i] * 8); }).join(','); }
    var stated = {};
    M.pipes(pg).forEach(function (e) {
      if (e.noElev) return;
      var a = M.pipeStart(e), b = M.pipeEnd(e);
      if (Math.abs(a[2] - b[2]) > 0.01) return;
      var sa = G.toSheet(a, sc, or), sb = G.toSheet(b, sc, or);
      if (G.len2(G.sub2(sb, sa)) < 46) return;      /* too short to carry a label */
      stated[ptKey(a)] = 1; stated[ptKey(b)] = 1;
    });

    /* Ends only: the run's free ends - a pipe end that no other pipe end
       shares - and nothing along the way. What a field sketch needs is where
       the line starts and where it finishes; the elevation of every leg
       between is what the risers already imply. */
    if (endsOnly) {
      var shared = {};
      M.pipes(pg).forEach(function (e) {
        [M.pipeStart(e), M.pipeEnd(e)].forEach(function (q) { var k = ptKey(q); shared[k] = (shared[k] || 0) + 1; });
      });
      M.pipes(pg).forEach(function (e) {
        if (e.noElev) return;
        var a = M.pipeStart(e), b = M.pipeEnd(e);
        if (shared[ptKey(a)] === 1) at(a, e.size, null, [15, 4], e, 'elevA');
        if (shared[ptKey(b)] === 1) at(b, e.size, null, [15, 4], e, 'elevB');
      });
      return;
    }

    M.pipes(pg).forEach(function (e) {
      if (e.noElev) return;
      var a = M.pipeStart(e), b = M.pipeEnd(e);
      if (Math.abs(a[2] - b[2]) > 0.01) {
        /* It changes over the run, so each end is worth stating - unless a
           horizontal run meeting it there has already said so. */
        if (!stated[ptKey(a)]) at(a, e.size, null, [15, 4], e, 'elevA');
        if (!stated[ptKey(b)]) at(b, e.size, null, [15, 4], e, 'elevB');
        return;
      }
      var sa = G.toSheet(a, sc, or), sb = G.toSheet(b, sc, or);
      var v = G.sub2(sb, sa);
      if (G.len2(v) < 46) return;
      var u = G.norm2(v), n = G.perp2(u);
      if (n[1] > 0) n = [-n[0], -n[1]];
      var ang = Math.atan2(u[1], u[0]) * 180 / Math.PI;
      if (ang > 90) ang -= 180; else if (ang < -90) ang += 180;
      var mid = M.pointOnPipe(e, 0.5);
      /* Above the dimension, not below the line number. Below the line is where
         shoes, guides and their marks live, and an elevation landing in that
         band sits on top of a support mark on any run that has one. */
      at(mid, e.size, ang.toFixed(1), [n[0] * 35, n[1] * 35], e, 'elev');
    });
  }

  /* Drawn first and under everything: a highlight is what the line IS, and the
     dimensions, tags and bubbles are what someone said about it. stroke-opacity
     rather than opacity, so the selection halo and the hit target underneath do
     not inherit it. */
  /* `layer` 'front' draws only the highlights brought to the front, over the
     piping; otherwise only the rest, under it. */
  function drawHighlights(g, doc, pg, pal, opts, layer) {
    if (!doc.settings.showHighlights) return;
    var grp = el('g', { class: 'ax-hls' }, g);
    pg.elements.forEach(function (e) {
      if (e.k !== 'hl') return;
      if (!!e.front !== (layer === 'front')) return;
      var pts = e.pts || [];
      if (pts.length < 2) return;
      var d = G.polyPath(pts), w = e.w || 26;
      var sub = el('g', { class: 'ax-el ax-hl', 'data-id': e.id, 'data-k': 'hl' }, grp);
      if (opts.selection && opts.selection[e.id]) {
        el('path', { d: d, fill: 'none', stroke: '#ff9500', 'stroke-width': w + 8,
                     'stroke-opacity': 0.55, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, sub);
      }
      el('path', { d: d, fill: 'none', stroke: e.color || '#f5e050', 'stroke-width': w,
                   'stroke-opacity': 0.38, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, sub);
      if (opts.interactive) {
        el('path', { d: d, fill: 'none', stroke: 'transparent',
                     'stroke-width': Math.max(18, w), class: 'ax-hit' }, sub);
      }
    });
  }

  function drawCallouts(g, doc, pg, pal, opts) {
    var grp = el('g', { class: 'ax-callouts' }, g);
    pg.elements.forEach(function (e) {
      if (e.k !== 'call') return;
      CO.draw(grp, e, {
        defaultR: doc.settings.calloutR,
        weld: pal.weld, mat: pal.mat, flange: pal.flange, paper: pal.paper,
        interactive: opts.interactive, info: doc.settings.showWeldInfo !== false,
        nde: (e.kind === 'weld' && doc.settings.showNdeTri !== false) ? M.ndeMarks(doc, e) : null,
        selected: !!(opts.selection && opts.selection[e.id])
      });
    });
  }

  /* ---- item balloons: BOM item numbers on the drawing ----
     A circle with the item number, an arrow to the item. A bolted joint is a
     column of circles - flange, gasket, studs - touching, with the leader off
     the circle nearest the joint, the way a CAD isometric stacks them. The
     numbers come from the BOM at draw time (Bom.itemIndex); the element only
     remembers where the balloon sits. Ink, thin, so it never competes with
     the red weld and blue heat bubbles. */
  function itemNumbers(idx, pg, e) {
    var k = e.key || '';
    if (k.indexOf('jt:') === 0) {
      var nums = (idx.byJoint[k] || []).slice();
      /* The flanges in the joint go on top of its gasket and bolting. */
      var fl = [];
      k.slice(3).split(/[+:]/).forEach(function (id) { (idx.byEl[id] || []).forEach(function (n) { if (fl.indexOf(n) < 0) fl.push(n); }); });
      var flEls = fl.filter(function (n) {
        var row = idx.rows[n - 1]; return row && A.Catalog.comp(row.kind).group === 'Flange' && !/^(gasket|gasketRing|insKit|boltSet)$/.test(row.kind);
      });
      return flEls.sort(function (a, b) { return a - b; }).concat(nums.filter(function (n) { return flEls.indexOf(n) < 0; }));
    }
    if (k.indexOf('it:') === 0) return idx.byEl[k.slice(3)] || [];
    if (k.indexOf('pp:') === 0) return idx.byPipe[k.slice(3)] || [];
    return [];
  }

  function drawItemTags(g, doc, pg, idx, pal, opts) {
    var st = doc.settings;
    if (!st.itemTags) return;
    var tags = pg.elements.filter(function (e) { return e.k === 'item'; });
    if (!tags.length) return;
    var I = A.Bom.itemIndex(doc, idx);
    var r = st.itemR || 13, ink = pal.ink, paper = pal.paper;
    tags.forEach(function (e) {
      var nums = itemNumbers(I, pg, e);
      if (!nums.length) return;
      var sel = !!(opts.selection && opts.selection[e.id]);
      var sub = el('g', { class: 'ax-el ax-item', 'data-id': e.id, 'data-k': 'item' }, g);
      /* Stack away from the arrow: the leader leaves the circle nearest the
         item and the column grows the other way. */
      var dirUp = e.t[1] > e.c[1] ? -1 : 1;
      var centers = nums.map(function (n, i) { return [e.c[0], e.c[1] + dirUp * i * 2 * r]; });
      var near = centers[0];
      if (sel) centers.forEach(function (q) { el('circle', { cx: q[0], cy: q[1], r: r + 6, fill: '#ff9500', opacity: 0.3 }, sub); });
      var v = G.sub2(e.t, near), L = G.len2(v);
      if (L > r + 3) {
        var u = [v[0] / L, v[1] / L];
        el('path', { d: G.polyPath([[near[0] + u[0] * r, near[1] + u[1] * r], e.t]), stroke: ink, 'stroke-width': 1.3, fill: 'none' }, sub);
        arrowHead(sub, e.t, u, 10, ink);
      }
      centers.forEach(function (q, i) {
        el('circle', { cx: q[0], cy: q[1], r: r, fill: paper, stroke: ink, 'stroke-width': 1.6 }, sub);
        var t = String(nums[i]);
        text(sub, t, q[0], q[1] + r * 0.36, { size: fitSize(t, r * 1.55, r * 1.05, 7, true), bold: true, anchor: 'middle', fill: ink });
      });
      if (opts.interactive) {
        centers.forEach(function (q) { el('circle', { cx: q[0], cy: q[1], r: r, fill: 'transparent', class: 'ax-hit' }, sub); });
      }
    });
  }

  /* ---- what the NDE triangles mean ----
     Only the methods actually on this sheet, so the key is short and every
     entry in it is something the reader can find. Drawn whenever a sheet
     carries a triangle - a colour with no key is a colour somebody has to
     ring the office about. */
  function ndeOnSheet(doc, pg) {
    var seen = {}, out = [];
    pg.elements.forEach(function (e) {
      if (e.k !== 'call' || e.kind !== 'weld') return;
      M.ndeMarks(doc, e).forEach(function (m) { if (!seen[m.code]) { seen[m.code] = 1; out.push(m); } });
    });
    var order = M.ndeProcs(doc).map(function (p) { return String(p.code).toUpperCase(); });
    out.sort(function (a, b) { var ia = order.indexOf(a.code), ib = order.indexOf(b.code); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); });
    return out;
  }
  function ndeLegendSize(doc, pg) {
    var list = ndeOnSheet(doc, pg);
    if (!list.length || doc.settings.showNdeTri === false || doc.settings.showNdeLegend === false) return null;
    return { list: list, w: 14 + list.reduce(function (a, m) {
      var p = M.ndeProc(doc, m.code);
      return a + 20 + textWidth(m.code + (p && p.name ? ' ' + p.name : ''), 9.5, false) + 12;
    }, 0) + textWidth('NDE COMPLETE', 9, true) + 10, h: 22 };
  }
  function drawNdeLegend(g, doc, pg, pal, x, y) {
    var L = ndeLegendSize(doc, pg);
    if (!L) return null;
    var grp = el('g', { class: 'ax-ndelegend', 'pointer-events': 'none' }, g);
    el('rect', { x: x, y: y, width: L.w, height: L.h, fill: pal.paper, stroke: pal.rule, 'stroke-width': 1.2 }, grp);
    text(grp, 'NDE COMPLETE', x + 7, y + 14.5, { size: 9, bold: true, fill: pal.dim, track: 0.5 });
    var cx = x + 14 + textWidth('NDE COMPLETE', 9, true);
    L.list.forEach(function (m) {
      var p = M.ndeProc(doc, m.code), s = 12, ht = s * 0.866, cy = y + 11;
      el('path', { d: G.polyPath([[cx + s / 2, cy - ht * 2 / 3], [cx + s, cy + ht / 3], [cx, cy + ht / 3]], true), fill: m.color, stroke: 'none' }, grp);
      var lab = m.code + (p && p.name ? ' ' + p.name : '');
      text(grp, lab, cx + s + 4, y + 14.5, { size: 9.5, fill: pal.ink });
      cx += 20 + textWidth(lab, 9.5, false) + 12;
    });
    return y + L.h;
  }

  function drawNotes(g, pg, pal, opts) {
    pg.elements.forEach(function (e) {
      if (e.k !== 'note') return;
      CO.drawNote(g, e, {
        ink: pal.ink,
        interactive: opts.interactive,
        selected: !!(opts.selection && opts.selection[e.id])
      });
    });
  }

  /* ---- what a break mark says ----

     Derived from the page the break POINTS AT, never from the label stored on it. That label
     was written when the break was made - "CONTINUED ON SHT 2" - and goes stale the moment
     anybody inserts, reorders or deletes a sheet.

     The old code resolved the id but fell back to the stored label when the lookup failed, so
     deleting the sheet a spool continued onto left a break mark still naming sheet 2 - sending
     a fitter to a sheet that is not in the set. A broken reference has to look broken.

     `weld` is this palette's red; there is no `red` key. */
  function contLabel(doc, e) {
    var n = e && e.to ? M.pageNumber(doc, e.to) : 0;
    if (!n) return 'CONTINUED — SHEET MISSING';
    return (e.mode === 'to' ? 'CONTINUED ON SHT ' : 'CONTINUED FROM SHT ') + n;
  }

  function drawConts(g, doc, pg, pal, opts) {
    var sc = pg.scale, or = pg.origin;
    /* A sheet waiting for a continued run: say so on screen (never on the
       print), so nobody wonders why the mark is not there yet. */
    if (pg.pendingCont && opts.interactive) {
      var fromN = M.pageNumber(doc, pg.pendingCont.from);
      if (fromN) {
        var I0 = LAYOUT.inner, msg = 'RUN CONTINUED FROM SHT ' + fromN + ' - press P (Pipe) and click where it starts on this sheet';
        var bw = textWidth(msg, 13, true) + 28;
        var bg = el('g', { class: 'isk-cont-pending', 'pointer-events': 'none' }, g);
        el('rect', { x: I0.x + 20, y: I0.y + 18, width: bw, height: 30, rx: 6, fill: '#fff4d6', stroke: '#e8a000', 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }, bg);
        text(bg, msg, I0.x + 34, I0.y + 38, { size: 13, bold: true, fill: '#7a4b00' });
      }
    }
    pg.elements.forEach(function (e) {
      if (e.k !== 'cont') return;
      var c = G.toSheet(e.p, sc, or);
      var dv = G.norm2(G.proj(e.d));
      var pv = G.perp2(dv);
      var grp = el('g', { class: 'ax-el', 'data-id': e.id, 'data-k': 'cont' }, g);
      /* break marks across the line */
      [-1, 1].forEach(function (s) {
        var b = [c[0] + dv[0] * s * 7, c[1] + dv[1] * s * 7];
        el('path', {
          d: G.polyPath([[b[0] + pv[0] * 13 - dv[0] * 6, b[1] + pv[1] * 13 - dv[1] * 6],
                         [b[0] - pv[0] * 13 + dv[0] * 6, b[1] - pv[1] * 13 + dv[1] * 6]]),
          stroke: pal.ink, 'stroke-width': 2
        }, grp);
      });
      var tip = [c[0] + dv[0] * 68, c[1] + dv[1] * 68];
      el('path', { d: G.polyPath([[c[0] + dv[0] * 18, c[1] + dv[1] * 18], tip]), stroke: pal.ink, 'stroke-width': 1.8, fill: 'none' }, grp);
      arrowHead(grp, tip, dv, 15, pal.ink);
      var lp = [tip[0] + dv[0] * 12, tip[1] + dv[1] * 12];
      var anchor = dv[0] < -0.3 ? 'end' : (dv[0] > 0.3 ? 'start' : 'middle');
      var n = M.pageNumber(doc, e.to);
      text(grp, contLabel(doc, e), lp[0], lp[1] + 4,
           { size: 12, bold: true, fill: n ? pal.ink : pal.weld, anchor: anchor });
      if (opts.interactive) el('circle', { cx: c[0], cy: c[1], r: 16, fill: 'transparent', class: 'ax-hit' }, grp);
    });
  }

  /* THE CORNERS ARE THE DRAWING AREA'S, NOT THE SHEET'S.
     The right-hand column from x 1030 belongs to the BOM, the legend and the
     title block on every sheet that has them, so a "top right" that meant the
     corner of the paper would drop the arrow on top of the BOM. Bounded by
     what is drawable, all four corners are always free and none of them needs
     to be offered conditionally.

     The inset is the arrow's own reach: it extends one size toward north, a
     third of that behind, and the N sits 20 past the tip - and north here
     turns with northRot, so the reach has to be allowed for in every
     direction rather than in the one it happens to point today.

     The four names live on Model rather than here: they are a vocabulary the
     settings pane also has to spell, and Model is the one module both this and
     ui.js already hold a reference to. */
  function northPos(where, furniture) {
    var size = 52, inset = size + 43;
    var I = LAYOUT.inner;
    /* With no column drawn the whole width is drawable, so the right-hand
       corners move out to the frame rather than stopping where a BOM would be. */
    var x0 = I.x, x1 = furniture === false ? I.r : LAYOUT.colX, y0 = I.y, y1 = I.b;
    var left = x0 + inset, right = x1 - inset, top = y0 + inset, bottom = y1 - inset;
    switch (where) {
      case 'tl': return [left, top];
      case 'tr': return [right, top];
      case 'br': return [right, bottom];
      default:   return [left, bottom];
    }
  }

  function drawNorth(g, pal, st, furniture) {
    var at = northPos((st && st.northAt) || 'bl', furniture);
    var n = S.northArrow(at, 52);
    /* THE SYMBOL ALONE, not the plan. `northRot` turns the whole drawing so the
       arrow follows the geometry; this turns only the picture of the arrow,
       and exists for a sheet drawn over somebody else's isometric, where the
       print underneath already decided which way north is and the arrow has
       to agree with IT rather than with the model. On a drawing made here it
       should stay at zero, and the settings pane says so. */
    var turn = (st && st.northArrowRot) || 0;
    var grp = el('g', { class: 'ax-north', 'pointer-events': 'none' }, g);
    var arrow = el('g', {
      transform: turn ? 'rotate(' + turn + ' ' + at[0] + ' ' + at[1] + ')' : null
    }, grp);
    n.parts.forEach(function (pt) {
      el('path', {
        d: pt.p, fill: pt.f === 'ink' ? pal.ink : 'none', stroke: pal.ink,
        'stroke-width': W[pt.w] || W.thin, 'stroke-linejoin': 'round'
      }, arrow);
    });
    /* The N goes where the turned tip now is, but is written upright: a letter
       turned through 180 is an upside-down N, which reads as nothing. */
    var a = turn * Math.PI / 180, dx = n.label[0] - at[0], dy = n.label[1] - at[1];
    var lx = at[0] + dx * Math.cos(a) - dy * Math.sin(a);
    var ly = at[1] + dx * Math.sin(a) + dy * Math.cos(a);
    text(grp, 'N', lx, ly + 5, { size: 17, bold: true, fill: pal.ink, anchor: 'middle' });
  }

  /* ---- graphic scale bar ----
     The SCALE cell in the title block says 1/4"=1'-0"; this shows it, so a
     print that has been reduced or enlarged (an 11x17 run off at 8.5x11, a
     PDF printed "fit to page") can still be read: measure against the bar,
     not the ruler. Isometric axes are drawn true length, so the bar reads
     along any run that lies on an iso axis - not across it, and not on a
     skew. Bottom right of the drawing area, beside the title block; to the
     centre if the north arrow has been put in that corner. Four divisions
     of a round number of feet (metres in metric), sized to 1.2 - 2.6". */
  function drawScaleBar(g, pg, pal, st) {
    var sc = pg.scale;
    if (!(sc > 0)) return;
    var metric = G.UNITS && G.UNITS.mode === 'metric';
    var unitIn = metric ? 39.3701 : 12;
    var steps = metric ? [0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100] : [0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200];
    var step = steps[steps.length - 1];
    for (var i = 0; i < steps.length; i++) { if (4 * steps[i] * unitIn * sc >= 120) { step = steps[i]; break; } }
    var seg = step * unitIn * sc, total = seg * 4, barH = 6;
    var I = LAYOUT.inner;
    var right = (st && st.northAt === 'br') ? (I.x + LAYOUT.colX + total) / 2 : LAYOUT.colX - 28;
    var x0 = right - total, y = I.b - 40;
    var grp = el('g', { class: 'ax-scalebar', 'pointer-events': 'none' }, g);
    /* Paper behind it, so the iso grid does not run through the divisions. */
    var headW = Math.max(total, textWidth('GRAPHIC SCALE  ' + scaleLabel(pg), 9, true) + 8);
    el('rect', { x: x0 - 8, y: y - 17, width: headW + 16, height: 47, fill: pal.paper, stroke: 'none' }, grp);
    for (var s = 0; s < 4; s++) {
      el('rect', { x: x0 + s * seg, y: y, width: seg, height: barH,
                   fill: s % 2 === 0 ? pal.ink : 'none', stroke: pal.ink, 'stroke-width': 1 }, grp);
    }
    function num(v) { return String(Math.round(v * 100) / 100); }
    for (var t = 0; t <= 4; t++) {
      el('line', { x1: x0 + t * seg, y1: y + barH, x2: x0 + t * seg, y2: y + barH + 3, stroke: pal.ink, 'stroke-width': 1 }, grp);
      text(grp, num(t * step), x0 + t * seg, y + barH + 13, { size: 8.5, fill: pal.ink, anchor: 'middle' });
    }
    text(grp, 'GRAPHIC SCALE  ' + scaleLabel(pg), x0, y - 5, { size: 9, bold: true, fill: pal.ink, track: 0.6 });
    text(grp, (metric ? 'METRES' : 'FEET') + ', TRUE LENGTH ALONG ISO AXES', x0 + total / 2, y + barH + 24, { size: 7.5, fill: pal.dim, anchor: 'middle' });
  }

  /* ---- sheet frame ---- */
  function scaleLabel(pg) {
    var best = null;
    M.SCALES.forEach(function (s) {
      var d = Math.abs(s.v - pg.scale);
      if (!best || d < best.d) best = { d: d, k: s.k };
    });
    return best && best.d < 0.01 ? best.k : ('1" = ' + (100 / pg.scale / 12).toFixed(2) + "'");
  }

  function cell(g, pal, x, y, w, h, label, value, opts) {
    opts = opts || {};
    el('rect', { x: x, y: y, width: w, height: h, fill: 'none', stroke: pal.rule, 'stroke-width': 1 }, g);
    text(g, label, x + 6, y + 12, { size: 8, fill: pal.dim, track: 0.6 });
    var v = value == null || value === '' ? '' : String(value);
    /* Fitted, because the cells narrow when a logo takes part of the block and
       a project name that ran to the cell edge before now runs into CLIENT. */
    fitText(g, v, x + 6, y + h - 8, w - 12, { size: opts.size || 13, min: 8.5, bold: opts.bold, fill: pal.ink });
  }

  /* Both spellings of the image reference. Chromium - the screen, the print
     and the Electron shell - reads `href`; an SVG export opened in something
     older wants `xlink:href`, and an export with no logo on it is an export
     that looks like a different drawing. */
  function image(parent, src, x, y, w, h) {
    var img = el('image', { x: x, y: y, width: w, height: h, preserveAspectRatio: 'xMidYMid meet', href: src }, parent);
    img.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', src);
    return img;
  }

  /* The customer's logo takes a cell down the left of the block and the
     field grid gives up that much width, every cell by the same fraction, so
     the proportions somebody is used to reading survive. The block itself
     does not grow: it is the one thing on the sheet whose position a reader
     has memorised. */
  var LOGO_W = 130;

  /* ---- whose logo is in the title block ----
     'isosketch' - the Iso Sketch mark and name (a new drawing's default)
     'custom'    - the customer's own image, with "Built with IsoSketch.io"
                   under it, inside the logo cell
     'none'      - no logo cell; "Built with IsoSketch.io" goes small above
                   the title block's right-hand end
     A drawing from before the choice existed keeps the layout it was issued
     with (M.migrate decides: its own logo, or none). */
  var CREDIT = 'Built with IsoSketch.io';
  function logoMode(m) {
    var md = m.logoMode || (m.logo ? 'custom' : 'none');
    if (md === 'custom' && !m.logo) md = 'isosketch';
    return md;
  }

  /* The Iso Sketch mark, drawn rather than embedded, so it prints as sharp as
     the line work: the amber ring, the dark disc, the three iso axes and the
     amber weld ticks - the same mark as the program's own header. */
  function drawIskMark(g, cx, cy, size) {
    var k = size / 680, ox = cx - 340 * k, oy = cy - 340 * k;
    function P(x, y) { return [ox + x * k, oy + y * k]; }
    el('circle', { cx: cx, cy: cy, r: 256 * k, fill: 'none', stroke: '#f2a73b', 'stroke-width': 30 * k }, g);
    el('circle', { cx: cx, cy: cy, r: 243 * k, fill: '#12171b' }, g);
    [[340, 391, 214, 463], [340, 391, 466, 463], [340, 391, 340, 216]].forEach(function (l) {
      el('path', { d: G.polyPath([P(l[0], l[1]), P(l[2], l[3])]), stroke: '#e8ebed', 'stroke-width': 44 * k, 'stroke-linecap': 'round', fill: 'none' }, g);
    });
    [[281, 400, 303, 436], [399, 400, 377, 436], [322, 347, 358, 325]].forEach(function (l) {
      el('path', { d: G.polyPath([P(l[0], l[1]), P(l[2], l[3])]), stroke: '#f2a73b', 'stroke-width': 15 * k, 'stroke-linecap': 'round', fill: 'none' }, g);
    });
  }

  function drawTitleBlock(g, doc, pg, idx, pal) {
    var x = LAYOUT.colX, y = LAYOUT.titleY, w = LAYOUT.colW, h = LAYOUT.titleH;
    var grp = el('g', { class: 'ax-title', 'pointer-events': 'none' }, g);
    el('rect', { x: x, y: y, width: w, height: h, fill: pal.paper, stroke: pal.rule, 'stroke-width': 2 }, grp);
    var m = doc.meta;

    var fx = x, fw = w, mode = logoMode(m);
    if (mode === 'custom' || mode === 'isosketch') {
      el('rect', { x: x, y: y, width: LOGO_W, height: h, fill: 'none', stroke: pal.rule, 'stroke-width': 1 }, grp);
      if (mode === 'custom') {
        image(grp, m.logo, x + 8, y + 8, LOGO_W - 16, h - 30);
        text(grp, CREDIT, x + LOGO_W / 2, y + h - 9, { size: 8, fill: pal.dim, anchor: 'middle' });
      } else {
        drawIskMark(grp, x + LOGO_W / 2, y + 46, 70);
        text(grp, 'ISO SKETCH', x + LOGO_W / 2, y + 98, { size: 14, bold: true, fill: pal.ink, anchor: 'middle', track: 1.2 });
        text(grp, 'isosketch.io', x + LOGO_W / 2, y + 114, { size: 9.5, fill: pal.dim, anchor: 'middle' });
      }
      fx = x + LOGO_W; fw = w - LOGO_W;
    } else {
      text(grp, CREDIT, x + w - 4, y - 5, { size: 8, fill: pal.dim, anchor: 'end' });
    }
    var k = fw / 620;
    function c(col, row, cw, rh, label, value, opts) {
      cell(grp, pal, fx + col * k, y + row, cw * k, rh, label, value, opts);
    }
    c(0, 0, 400, 34, 'PROJECT', m.project);
    c(400, 0, 220, 34, 'CLIENT', m.client);
    c(0, 34, 330, 34, 'LINE NUMBER', m.lineNo, { bold: true });
    c(330, 34, 290, 34, 'SERVICE / AREA', m.service || m.area);
    c(0, 68, 210, 31, 'DRAWING NO', m.drawingNo, { bold: true });
    c(210, 68, 70, 31, 'REV', M.currentRev(doc), { bold: true });
    c(280, 68, 160, 31, 'SHEET', (idx + 1) + ' OF ' + doc.pages.length, { bold: true });
    c(440, 68, 180, 31, 'SCALE', scaleLabel(pg), { size: 11 });
    c(0, 99, 150, 31, 'DRAWN BY', m.drawnBy, { size: 11 });
    c(150, 99, 150, 31, 'CHECKED BY', m.checkedBy, { size: 11 });
    c(300, 99, 190, 31, 'WPS', m.wps, { size: m.wps && String(m.wps).length > 18 ? 9 : 11 });
    c(490, 99, 130, 31, 'DATE', m.date, { size: 11 });
  }

  function bomValue(r, k) {
    return k === 'qty' ? r.qtyText : (k === 'no' ? r.no : (k === 'unit' ? r.unit : (k === 'code' ? (r.code || '') : r.desc)));
  }

  /* THE THREE NARROW COLUMNS SIZE TO THEIR CONTENT, AND THE DESCRIPTION GETS
     WHAT IS LEFT.
     They were fixed at widths chosen for a worst case that most drawings do
     not have - room for "1,250.5" in QTY on a BOM whose largest quantity is 8 -
     while the description, the only column that ever actually overflows, took
     whatever remained. Measuring gives the slack to the column that needs it.

     The heading is measured too. A column sized to its values alone would clip
     its own title on a BOM of single-digit quantities. */
  function bomCols(rows, total) {
    var narrow = [
      { k: 'no',   label: 'ITEM', a: 'middle', min: 34, pad: 14 },
      { k: 'qty',  label: 'QTY',  a: 'end',    min: 40, pad: 16 },
      { k: 'unit', label: 'UNIT', a: 'middle', min: 34, pad: 14 }
    ];
    /* Item codes get a column only when the drawing has some. */
    if (rows.some(function (r) { return r.code; })) narrow.push({ k: 'code', label: 'CODE', a: 'start', min: 50, pad: 14 });
    var used = 0;
    narrow.forEach(function (c) {
      var wide = textWidth(c.label, 9, true) + 4;
      rows.forEach(function (r) { wide = Math.max(wide, textWidth(bomValue(r, c.k), 10.5, false)); });
      c.w = Math.max(c.min, Math.ceil(wide) + c.pad);
      used += c.w;
    });
    /* A floor on the description, so a pathological quantity cannot squeeze it
       to nothing - it would rather overflow the block than disappear. */
    narrow.push({ k: 'desc', label: 'DESCRIPTION', a: 'start', w: Math.max(240, total - used) });
    return narrow;
  }

  /* THE BLOCK IS AS WIDE AS ITS LONGEST LINE AND NO WIDER.
     At the full 620 a six-item spool carried a column of empty paper down the
     right of the sheet, and the drawing - the thing the sheet is for - was
     squeezed to make room for it. Measured off the rows, the header and the
     totals line, then held between a floor, so a two-item BOM is still a
     block and not a sliver, and the column width, which is as wide as the
     title block it sits above and the most anything in the column gets. */
  var BOM_MIN_W = 360;

  function bomWidth(rows, data) {
    var narrow = 0;
    bomCols(rows, LAYOUT.colW).forEach(function (c) { if (c.k !== 'desc') narrow += c.w; });
    var desc = textWidth('DESCRIPTION', 9, true) + 4;
    rows.forEach(function (r) { desc = Math.max(desc, textWidth(r.desc, 10.5, false)); });
    var need = narrow + Math.ceil(desc) + 14;
    need = Math.max(need, Math.ceil(textWidth(bomTotals(data), 9.5, false)) + 14);
    return Math.max(BOM_MIN_W, Math.min(LAYOUT.colW, need));
  }

  function bomTotals(data) {
    return 'PIPE C-C ' + data.totals.pipeFt.toFixed(1) + ' FT   /   CUT ' + data.totals.cutFt.toFixed(1) +
           ' FT   /   EST PIPE WT ' + data.totals.weight.toFixed(0) + ' LB   /   WELDS ' + data.totals.welds +
           (data.totals.ugFt > 0 ? '   /   BURIED ' + data.totals.ugFt.toFixed(1) + ' FT' : '');
  }

  /* Returns the y the block ended at, so whatever comes next can sit under it.
     `col` is shared with the blocks stacked beneath: the BOM decides how wide
     the stack is and writes it there, so the legend and the notes line up on
     its left edge rather than each picking a width of their own. */
  function drawBomBlock(g, doc, idx, pal, floor, col) {
    var st = doc.settings;
    var top = LAYOUT.colTop;
    floor = floor == null ? LAYOUT.titleY - 15 : floor;
    if (!st.showBom) return top;
    /* The whole drawing's BOM goes on its first DRAWING sheet - an index or a
       package cover put in front of it must not take it off the set. */
    if (st.bomScope === 'doc') {
      var first = 0;
      while (first < doc.pages.length - 1 && (doc.pages[first].index || doc.pages[first].pkg || doc.pages[first].map || doc.pages[first].spool)) first++;
      if (idx !== first) return top;
    }
    var data = A.Bom.build(doc, st.bomScope === 'doc' ? null : idx);
    if (!data.rows.length) return top;

    var rowH = 20, headH = 22, y = top;
    var maxRows = Math.floor((floor - 15 - y - headH - 26) / rowH);
    var rows = data.rows.slice(0, maxRows);
    var hidden = data.rows.length - rows.length;
    var h = headH + rows.length * rowH + (hidden > 0 ? rowH : 0) + 26;
    var w = bomWidth(rows, data), x = LAYOUT.colR - w;
    if (col) col.w = w;

    var grp = el('g', { class: 'ax-bom', 'pointer-events': 'none' }, g);
    el('rect', { x: x, y: y, width: w, height: h, fill: pal.paper, stroke: pal.rule, 'stroke-width': 2 }, grp);
    el('rect', { x: x, y: y, width: w, height: headH, fill: pal.tint, stroke: pal.rule, 'stroke-width': 1 }, grp);

    var cols = bomCols(rows, w);
    var cx = x;
    cols.forEach(function (c2) {
      var tx = c2.a === 'start' ? cx + 6 : (c2.a === 'end' ? cx + c2.w - 6 : cx + c2.w / 2);
      text(grp, c2.label, tx, y + 15, { size: 9, bold: true, fill: pal.dim, anchor: c2.a, track: 0.5 });
      cx += c2.w;
      if (c2.k !== 'desc') el('path', { d: G.polyPath([[cx, y], [cx, y + h - 26]]), stroke: pal.rule, 'stroke-width': 0.8 }, grp);
    });

    rows.forEach(function (r, i) {
      var ry = y + headH + i * rowH;
      if (i % 2) el('rect', { x: x + 1, y: ry, width: w - 2, height: rowH, fill: pal.tint, opacity: 0.55 }, grp);
      var vx = x;
      cols.forEach(function (c2) {
        var val = bomValue(r, c2.k);
        var tx = c2.a === 'start' ? vx + 6 : (c2.a === 'end' ? vx + c2.w - 6 : vx + c2.w / 2);
        /* Only the description is ever fitted. The other three are sized to
           their own content above, so they always fit - and a QUANTITY that
           had been shrunk or shortened to make it fit would be a number that
           lies, which is worse than a layout that looks wrong. */
        if (c2.k === 'desc' || c2.k === 'code') fitText(grp, val, tx, ry + 14, c2.w - 12, { size: c2.k === 'code' ? 9.5 : 10.5, fill: pal.ink, anchor: c2.a });
        else text(grp, val, tx, ry + 14, { size: 10.5, fill: pal.ink, anchor: c2.a });
        vx += c2.w;
      });
    });
    if (hidden > 0) {
      text(grp, '+ ' + hidden + ' more items - see BOM export', x + 6, y + headH + rows.length * rowH + 14,
           { size: 10.5, fill: pal.dim });
    }
    var fy = y + h - 9;
    el('path', { d: G.polyPath([[x, y + h - 26], [x + w, y + h - 26]]), stroke: pal.rule, 'stroke-width': 1 }, grp);
    text(grp, bomTotals(data), x + 6, fy, { size: 9.5, fill: pal.dim });
    return y + h;
  }

  /* ---- symbol legend ----
     Only what is actually on the sheet. A legend listing thirty symbols when
     five are used is noise, and the point is that someone holding the print can
     tell a socket weld tee from a threaded one. Each entry is drawn by the same
     symbol code that drew the drawing, so the two can never disagree. */
  function legendEntries(doc, pg) {
    var seen = {}, out = [];
    pg.elements.forEach(function (e) {
      if (e.k !== 'fit' && e.k !== 'olet') return;
      var ends = e.k === 'fit' && (C.comp(e.kind).group === 'Fitting' || C.comp(e.kind).group === 'Valve')
        ? (e.ends || 'BW') : '';
      var key = e.kind + '|' + ends;
      if (seen[key]) return;
      seen[key] = 1;
      out.push({ kind: e.kind, ends: ends, comp: C.comp(e.kind) });
    });
    var order = { 'Fitting': 0, 'Flange': 1, 'Valve': 2, 'Branch': 3 };
    out.sort(function (a, b) {
      var ga = order[a.comp.group] == null ? 9 : order[a.comp.group];
      var gb = order[b.comp.group] == null ? 9 : order[b.comp.group];
      return ga !== gb ? ga - gb : a.comp.label.localeCompare(b.comp.label);
    });

    /* Revision marks are not components, so they carry a mark name instead of a
       catalog entry and are drawn by their own code below. They go last: the
       list above is what the line is made of, and these are notes about it.

       Listed on the same terms as everything else - only if the sheet actually
       carries one, and only if it is being drawn. A legend entry for a symbol
       that has been switched off is a legend that lies. */
    var st = doc.settings;
    if (st.showClouds && pg.elements.some(function (e) { return e.k === 'cloud'; })) {
      out.push({ mark: 'cloud', label: 'REVISION CLOUD - AREA REVISED' });
    }
    var anyTri = pg.elements.some(function (e) {
      return (st.showRevTris && e.k === 'revtri') ||
             (st.showClouds && e.k === 'cloud' && e.tri !== false);
    });
    if (anyTri) out.push({ mark: 'revtri', label: 'REVISION NUMBER - SEE REVISION BLOCK' });
    return out;
  }

  function drawLegendBlock(g, doc, pg, pal, topY, floor, col) {
    floor = floor == null ? LAYOUT.titleY - 15 : floor;
    if (!doc.settings.showLegend) return topY;
    var items = legendEntries(doc, pg);
    if (!items.length) return topY;

    var w = (col && col.w) || LAYOUT.colW, x = LAYOUT.colR - w;
    var y = topY + (topY > LAYOUT.colTop ? 16 : 0);
    var headH = 22, rowH = 38, cols = 2, cellW = w / cols;
    var maxRows = Math.floor((floor - y - headH - 8) / rowH);
    if (maxRows < 1) return topY;                  /* the BOM has taken the column */
    var shown = items.slice(0, maxRows * cols);
    var hidden = items.length - shown.length;
    var usedRows = Math.ceil(shown.length / cols);
    var h = headH + usedRows * rowH + 8;

    var grp = el('g', { class: 'ax-legend', 'pointer-events': 'none' }, g);
    el('rect', { x: x, y: y, width: w, height: h, fill: pal.paper, stroke: pal.rule, 'stroke-width': 2 }, grp);
    el('rect', { x: x, y: y, width: w, height: headH, fill: pal.tint, stroke: pal.rule, 'stroke-width': 1 }, grp);
    text(grp, 'SYMBOL LEGEND', x + 6, y + 15, { size: 9, bold: true, fill: pal.dim, track: 0.5 });

    var E = [1, 0, 0], U = [0, 0, 1];
    var ev = G.norm2(G.proj(E)), uv = G.norm2(G.proj(U));

    shown.forEach(function (it, i) {
      var cx = x + (i % cols) * cellW;
      var cy = y + headH + Math.floor(i / cols) * rowH;
      var c = [cx + 34, cy + rowH / 2];

      /* A revision mark hangs on nothing, so it gets no host pipe and none of
         the component machinery. Same drawing code as the sheet uses, at the
         same size, so the legend cannot drift from what is on the drawing. */
      if (it.mark) {
        if (it.mark === 'cloud') {
          /* Sized off the box PLUS the scallops, which stick out half a scallop
             all round. Drawn to the same 52 as the fitting symbols it would end
             a hair short of the label column and read as crowding it. */
          el('path', {
            d: cloudPath(c[0] - 21, c[1] - 10, 42, 20, 10.5),
            fill: 'none', stroke: pal.weld, 'stroke-width': 2.2, 'stroke-linejoin': 'round'
          }, grp);
        } else {
          revTriangle(grp, c, M.currentRev(doc), pal, false);
        }
        fitText(grp, it.label, cx + 66, c[1] + 4, cellW - 76, { size: 10.5, fill: pal.ink });
        return;
      }

      var comp = it.comp, L = 21;

      /* the pipe the symbol sits on, so a flange is not floating in space */
      var host = [];
      if (comp.onPipe) host.push([[c[0] - ev[0] * L, c[1] - ev[1] * L], [c[0] + ev[0] * L, c[1] + ev[1] * L]]);
      else if (comp.turn || comp.branch) {
        host.push([c, [c[0] + ev[0] * L, c[1] + ev[1] * L]]);
        host.push([c, [c[0] + uv[0] * L, c[1] + uv[1] * L]]);
        if (comp.branch) host.push([c, [c[0] - ev[0] * L, c[1] - ev[1] * L]]);
      } else if (comp.legs === 1) host.push([[c[0] - ev[0] * L, c[1] - ev[1] * L], c]);
      else host.push([[c[0] - ev[0] * L, c[1] - ev[1] * L], [c[0] + ev[0] * L, c[1] + ev[1] * L]]);
      host.forEach(function (seg) {
        el('path', { d: G.polyPath(seg), stroke: pal.ink, 'stroke-width': 2, 'stroke-linecap': 'round', fill: 'none' }, grp);
      });

      var ctx = comp.onPipe
        ? { c: c, d: U, d2: null, r: 9, r2: 6, scale: 1, stubPx: 15, runDir: E, ends: 'BW', odRatio: 0.6 }
        : { c: c, d: E, d2: (comp.turn || comp.branch) ? U : null, r: 9, r2: 6, scale: 1,
            stubPx: 0, runDir: E, ends: it.ends || 'BW', odRatio: 0.6 };
      S.build(it.kind, ctx).forEach(function (pt) {
        el('path', {
          d: pt.p, fill: pt.f === 'ink' ? pal.ink : (pt.f === 'bg' ? pal.paper : 'none'),
          stroke: pal.ink, 'stroke-width': W[pt.w] || W.thin,
          'stroke-linecap': 'round', 'stroke-linejoin': 'round'
        }, grp);
      });

      var label = comp.label + (it.ends && (comp.group === 'Fitting' || comp.group === 'Valve') ? '  (' + it.ends + ')' : '');
      /* cellW less the symbol column (66) and the gutter that keeps two
         columns apart (10). Without this a long component name - and the
         longest in the catalog are longer than this column - is drawn straight
         across the entry beside it. */
      fitText(grp, label, cx + 66, c[1] + 4, cellW - 76, { size: 10.5, fill: pal.ink });
    });
    var bottom = y + h;

    if (hidden > 0) {
      text(grp, '+ ' + hidden + ' more not shown - the column ran out', x + 6, y + h - 2,
           { size: 9, fill: pal.dim });
    }
    return bottom;
  }

  /* ---- general notes ----
     Typed by the user, numbered by the drawing, wrapped to the block. Numbering
     them here rather than making people type "1." means the numbers stay right
     when a note is inserted in the middle, and a drawing that says "see note 3"
     keeps meaning it. */
  function wrapText(str, maxW, size) {
    var words = String(str == null ? '' : str).split(/\s+/).filter(Boolean);
    var lines = [], cur = '';
    words.forEach(function (w) {
      var test = cur ? cur + ' ' + w : w;
      if (!cur || A.Callouts.textWidth(test, size, false) <= maxW) cur = test;
      else { lines.push(cur); cur = w; }
    });
    if (cur) lines.push(cur);
    return lines.length ? lines : [''];
  }

  function drawNotesBlock(g, doc, idx, pal, topY, floor, col) {
    floor = floor == null ? LAYOUT.titleY - 15 : floor;
    var st = doc.settings;
    if (!st.showNotes) return;
    if (st.notesOn === 'first' && idx !== 0) return;
    var notes = (doc.meta.notes || []).filter(function (n) { return String(n || '').trim(); });
    if (!notes.length) return;

    var w = (col && col.w) || LAYOUT.colW, x = LAYOUT.colR - w;
    var y = topY + (topY > LAYOUT.colTop ? 16 : 0);
    var size = 10.5, lead = 13, headH = 22, textW = w - 46;
    var rows = notes.map(function (n) { return wrapText(n, textW, size); });
    var h = headH + rows.reduce(function (a, r) { return a + r.length * lead + 5; }, 0) + 6;
    if (y + h > floor) {
      /* The column is full. Say so rather than drawing over the title block. */
      var grpX = el('g', { class: 'ax-notes', 'pointer-events': 'none' }, g);
      text(grpX, 'GENERAL NOTES - no room on this sheet, see Setup', x + 6, Math.min(y + 12, LAYOUT.titleY - 22),
           { size: 9, fill: pal.dim });
      return;
    }

    var grp = el('g', { class: 'ax-notes', 'pointer-events': 'none' }, g);
    el('rect', { x: x, y: y, width: w, height: h, fill: pal.paper, stroke: pal.rule, 'stroke-width': 2 }, grp);
    el('rect', { x: x, y: y, width: w, height: headH, fill: pal.tint, stroke: pal.rule, 'stroke-width': 1 }, grp);
    text(grp, 'GENERAL NOTES', x + 6, y + 15, { size: 9, bold: true, fill: pal.dim, track: 0.5 });

    var cy = y + headH + 12;
    rows.forEach(function (lines, i) {
      text(grp, (i + 1) + '.', x + 9, cy, { size: size, bold: true, fill: pal.ink });
      lines.forEach(function (ln, j) {
        text(grp, ln, x + 32, cy + j * lead, { size: size, fill: pal.ink });
      });
      cy += lines.length * lead + 5;
    });
  }

  /* ---- line data ----
     The line list's figures for the line on this drawing: what it carries,
     where from and to, design and test conditions, PWHT, paint, insulation,
     NDE. A fitter needs the test pressure, an inspector the PWHT and NDE,
     and both look here before they look anywhere else. */
  function drawLineDataBlock(g, doc, idx, pal, topY, floor, col) {
    var ld = doc.meta.lineData, st = doc.settings;
    if (!ld || st.showLineData === false) return topY;
    var pairs = [['LINE', ld.line], ['SERVICE', ld.service], ['FROM', ld.from], ['TO', ld.to],
                 ['DESIGN', [ld.designP, ld.designT].filter(Boolean).join(' / ')], ['OPERATING', [ld.operP, ld.operT].filter(Boolean).join(' / ')],
                 ['TEST', [ld.testP, ld.testMedium].filter(Boolean).join(' ')], ['PWHT', ld.pwht], ['PAINT', ld.paint],
                 ['INSULATION', ld.insul], ['NDE', ld.nde], ['P&ID', ld.pid]].filter(function (p) { return p[1] && String(p[1]).trim(); });
    if (!pairs.length) return topY;
    var w = (col && col.w) || LAYOUT.colW, x = LAYOUT.colR - w;
    var y = topY + (topY > LAYOUT.colTop ? 16 : 0), headH = 22, rowH = 16;
    var nRows = Math.ceil(pairs.length / 2), h = headH + nRows * rowH + 8;
    if (y + h > floor) return topY;
    var grp = el('g', { class: 'ax-linedata', 'pointer-events': 'none' }, g);
    el('rect', { x: x, y: y, width: w, height: h, fill: pal.paper, stroke: pal.rule, 'stroke-width': 2 }, grp);
    el('rect', { x: x, y: y, width: w, height: headH, fill: pal.tint, stroke: pal.rule, 'stroke-width': 1 }, grp);
    text(grp, 'LINE DATA', x + 6, y + 15, { size: 9, bold: true, fill: pal.dim, track: 0.5 });
    var half = w / 2;
    pairs.forEach(function (p, i) {
      var cx = x + (i % 2) * half, cy = y + headH + Math.floor(i / 2) * rowH + 12;
      text(grp, p[0], cx + 6, cy, { size: 8.5, bold: true, fill: pal.dim, track: 0.4 });
      fitText(grp, String(p[1]), cx + 82, cy, half - 90, { size: 10, min: 7.5, fill: pal.ink });
    });
    el('path', { d: G.polyPath([[x + half, y + headH], [x + half, y + h - 4]]), stroke: pal.rule, 'stroke-width': 0.6 }, grp);
    return y + h;
  }

  /* ---- revision block ----

     Sits directly on top of the title block and grows upward, which is where a
     revision block belongs and also why it is drawn before the three stacked
     blocks above it: it takes the room it needs and they get what is left.

     Printed newest first. A drawing in someone's hands is being read to answer
     "what changed", and if the list is too long to fit, the row that has to go
     is the oldest one - which is only true if the newest is at the top.

     Returns the y it starts at, or null if nothing was drawn. */
  function drawRevBlock(g, doc, idx, pal) {
    var st = doc.settings;
    if (!st.showRevBlock) return null;
    if (st.revOn === 'first' && idx !== 0) return null;
    var all = (doc.meta.revisions || []).filter(function (r) {
      return r && (String(r.rev || '').trim() || String(r.desc || '').trim());
    });
    if (!all.length) return null;

    var x = LAYOUT.colX, w = LAYOUT.colW;
    var bottom = st.showTitleBlock ? LAYOUT.titleY : LAYOUT.inner.b - 32;
    var rowH = 18, headH = 20;
    /* Leave the top half of the column for the BOM. A revision block that eats
       the whole side of the sheet is worse than one that says how many rows it
       could not show. */
    var maxRows = Math.max(1, Math.floor((bottom - (LAYOUT.colTop + 360) - headH) / rowH));
    var newestFirst = all.slice().reverse();
    var rows = newestFirst.slice(0, maxRows);
    var hidden = newestFirst.length - rows.length;
    var h = headH + rows.length * rowH + (hidden > 0 ? rowH : 0);
    var y = bottom - h;

    var grp = el('g', { class: 'ax-rev', 'pointer-events': 'none' }, g);
    el('rect', { x: x, y: y, width: w, height: h, fill: pal.paper, stroke: pal.rule, 'stroke-width': 2 }, grp);
    el('rect', { x: x, y: y, width: w, height: headH, fill: pal.tint, stroke: pal.rule, 'stroke-width': 1 }, grp);

    var cols = [
      { k: 'rev', w: 52, label: 'REV', a: 'middle' },
      { k: 'date', w: 96, label: 'DATE', a: 'middle' },
      { k: 'desc', w: 386, label: 'DESCRIPTION', a: 'start' },
      { k: 'by', w: 86, label: 'BY', a: 'middle' }
    ];
    var cx = x;
    cols.forEach(function (c2) {
      var tx = c2.a === 'start' ? cx + 6 : cx + c2.w / 2;
      text(grp, c2.label, tx, y + 14, { size: 9, bold: true, fill: pal.dim, anchor: c2.a, track: 0.5 });
      cx += c2.w;
      if (c2.k !== 'by') el('path', { d: G.polyPath([[cx, y], [cx, y + h]]), stroke: pal.rule, 'stroke-width': 0.8 }, grp);
    });

    rows.forEach(function (r, i) {
      var ry = y + headH + i * rowH;
      if (i % 2) el('rect', { x: x + 1, y: ry, width: w - 2, height: rowH, fill: pal.tint, opacity: 0.55 }, grp);
      var vx = x;
      cols.forEach(function (c2) {
        var val = r[c2.k] == null ? '' : String(r[c2.k]);
        var tx = c2.a === 'start' ? vx + 6 : vx + c2.w / 2;
        /* The description is the one field with no natural length, so it is
           clipped to its column rather than run over BY. */
        if (c2.k === 'desc') val = clip(val, c2.w - 12, 10);
        text(grp, val, tx, ry + 13, {
          size: 10, fill: pal.ink, anchor: c2.a, bold: c2.k === 'rev'
        });
        vx += c2.w;
      });
    });
    if (hidden > 0) {
      text(grp, '+ ' + hidden + ' earlier revision' + (hidden === 1 ? '' : 's'),
           x + 6, y + headH + rows.length * rowH + 13, { size: 9.5, fill: pal.dim });
    }
    return y;
  }

  /* Cut a string to a pixel width, with an ellipsis when it had to be cut. */
  function clip(str, maxW, size) {
    str = String(str == null ? '' : str);
    if (A.Callouts.textWidth(str, size, false) <= maxW) return str;
    var s = str;
    while (s.length > 1 && A.Callouts.textWidth(s + '…', size, false) > maxW) s = s.slice(0, -1);
    return s + '…';
  }

  /* ---- revision triangles ----
     The block says what changed; the triangle says where. Placed in sheet space
     beside the change and dragged like a callout. */

  /* One triangle, drawn the same whether it was placed on its own or belongs to
     a cloud - so the two can never end up looking like different marks. */
  function revTriangle(parent, p, str, pal, selected) {
    var s = 15;                                 /* half the base */
    var pts = [[p[0], p[1] - s * 1.08], [p[0] + s, p[1] + s * 0.72], [p[0] - s, p[1] + s * 0.72]];
    el('path', {
      d: G.polyPath(pts, true), fill: pal.paper,
      stroke: selected ? '#ff9500' : pal.ink, 'stroke-width': 2
    }, parent);
    /* The rev is one or two characters, but nothing stops a job numbering them
       A1 or 12, so it is measured like every other label rather than assumed
       to fit. */
    var size = A.Callouts.fitSize(str, s * 1.25, 12, 7.5, true);
    text(parent, str, p[0], p[1] + s * 0.44, { size: size, bold: true, fill: pal.ink, anchor: 'middle' });
    return G.polyPath(pts, true);
  }

  function drawRevTris(g, doc, pg, pal, opts) {
    if (!doc.settings.showRevTris) return;
    var grp = el('g', { class: 'ax-revtris' }, g);
    pg.elements.forEach(function (e) {
      if (e.k !== 'revtri') return;
      var sel = !!(opts.selection && opts.selection[e.id]);
      var sub = el('g', { class: 'ax-el ax-revtri', 'data-id': e.id, 'data-k': 'revtri' }, grp);
      var d = revTriangle(sub, e.p, e.text, pal, sel);
      if (opts.interactive) el('path', { d: d, fill: 'transparent', class: 'ax-hit' }, sub);
    });
  }

  /* ---- revision clouds ----

     Scallops round the area that changed. Each side of the box is cut into
     roughly equal arcs and every arc bulges outward, which is the only thing
     that makes it read as a cloud rather than a decorated rectangle - so the
     direction is asserted in the tests rather than eyeballed.

     Corners are walked clockwise on screen and every arc uses sweep 1, which in
     SVG's y-down space is the outward side of that walk. */
  var CLOUD_SWEEP = 1;

  function cloudPath(x, y, w, h, target) {
    var c = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    var d = 'M ' + x.toFixed(2) + ' ' + y.toFixed(2);
    for (var i = 0; i < 4; i++) {
      var a = c[i], b = c[(i + 1) % 4];
      var len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      var n = Math.max(2, Math.round(len / (target || 26)));
      var ux = (b[0] - a[0]) / n, uy = (b[1] - a[1]) / n;
      var r = Math.hypot(ux, uy) / 2;
      for (var j = 1; j <= n; j++) {
        d += ' A ' + r.toFixed(2) + ' ' + r.toFixed(2) + ' 0 0 ' + CLOUD_SWEEP +
             ' ' + (a[0] + ux * j).toFixed(2) + ' ' + (a[1] + uy * j).toFixed(2);
      }
    }
    return d + ' Z';
  }

  /* Where the triangle hangs, just outside the corner it is asked for. */
  function cloudTriAt(e) {
    var x = e.p[0], y = e.p[1], w = e.w, h = e.h, o = 20;
    if (e.triAt === 'tl') return [x - o, y - o];
    if (e.triAt === 'br') return [x + w + o, y + h + o];
    if (e.triAt === 'bl') return [x - o, y + h + o];
    return [x + w + o, y - o];
  }

  function drawClouds(g, doc, pg, pal, opts) {
    if (!doc.settings.showClouds) return;
    var grp = el('g', { class: 'ax-clouds' }, g);
    pg.elements.forEach(function (e) {
      if (e.k !== 'cloud') return;
      var sel = !!(opts.selection && opts.selection[e.id]);
      var sub = el('g', { class: 'ax-el ax-cloud', 'data-id': e.id, 'data-k': 'cloud' }, grp);
      var d = cloudPath(e.p[0], e.p[1], e.w, e.h, 26);
      /* Never filled. A cloud goes round the drawing, and anything that hides
         what it is drawing attention to has the job exactly backwards. */
      el('path', {
        d: d, fill: 'none', stroke: sel ? '#ff9500' : pal.weld,
        'stroke-width': sel ? 3 : 2.2, 'stroke-linejoin': 'round'
      }, sub);
      if (e.tri !== false) revTriangle(sub, cloudTriAt(e), e.text, pal, sel);
      if (opts.interactive) {
        /* The outline is the handle, not the area it encloses - grabbing the
           middle would steal every click on the pipe inside it. */
        el('path', { d: d, fill: 'none', stroke: 'transparent', 'stroke-width': 18, class: 'ax-hit' }, sub);
        el('rect', {
          x: e.p[0] + e.w - 9, y: e.p[1] + e.h - 9, width: 18, height: 18,
          fill: sel ? '#ff9500' : 'transparent', stroke: sel ? '#ff9500' : 'none',
          /* data-k as well as data-id: elementAt reports the kind from the node
             it matched, and the cloud tool asks what it grabbed before deciding
             whether to draw. Without it the corner grip answers "no idea" and
             grabbing it starts a new cloud instead of resizing this one. */
          class: 'ax-hit ax-grip', 'data-id': e.id, 'data-k': 'cloud', 'data-grip': 'se'
        }, sub);
      }
    });
  }

  /* ---- weld map / heat map furniture ----

     The heading says what the sheet is, in the top left where a reader's eye
     lands first, and names the sheet it was made from - a weld map with no
     drawing number on it is a sheet of numbers nobody can file. The table
     takes the BOM's place in the column: on a map the bill of materials is
     on the sheet it came from, and what belongs beside the bubbles is the log
     they feed. */
  function drawMapHeading(g, doc, pg, pal) {
    var I = LAYOUT.inner, src = M.mapSource(doc, pg);
    var kind = M.MAP_KINDS[pg.map.kind] || M.MAP_KINDS.weld;
    text(g, kind.label, I.x + 16, I.y + 34, { size: 22, bold: true, fill: pal.ink, track: 1.5 });
    var sub = (doc.meta.drawingNo ? doc.meta.drawingNo + kind.suffix + '   ' : '') +
              (src ? 'of sheet ' + M.pageNumber(doc, src.id) + ' - ' + src.name : 'source sheet missing');
    text(g, sub, I.x + 16, I.y + 52, { size: 10.5, fill: pal.dim, track: 0.4 });
  }

  function mapRows(doc, pg) {
    var rows = pg.elements.filter(function (e) {
      /* Hand-placed bubbles count too: on a map made from an imported PDF
         every bubble is placed by hand, and on any map a joint the drawing
         does not show is still a joint that gets logged. */
      return e.k === 'call' && e.kind === M.MAP_KINDS[pg.map.kind].callout;
    });
    rows.sort(function (a, b) {
      return String(a.text).localeCompare(String(b.text), undefined, { numeric: true });
    });
    return rows;
  }

  var MAP_COLS = {
    weld: [
      { k: 'text',    label: 'WELD',   w: 56,  a: 'start' },
      { k: 'why',     label: 'AT',     w: 0,   a: 'start' },
      { k: 'jt',      label: 'JOINT',  w: 44,  a: 'middle' },
      { k: 'sz',      label: 'SIZE',   w: 40,  a: 'middle', fmt: function (v) { return v ? v + '"' : ''; } },
      { k: 'field',   label: 'S/F',    w: 32,  a: 'middle', fmt: function (v) { return v ? 'F' : 'S'; } },
      { k: 'stencil', label: 'WELDER', w: 64,  a: 'start' },
      { k: 'date',    label: 'DATE',   w: 72,  a: 'start' },
      { k: 'nde',     label: 'NDE NO', w: 84,  a: 'start' },
      { k: 'ndeDone', label: 'NDE \u25b2', w: 52, a: 'start', fmt: function (v) { return (v || []).join(' '); } }
    ],
    flange: [
      { k: 'text',       label: 'FLANGE',   w: 56, a: 'start' },
      { k: 'why',        label: 'AT',       w: 110, a: 'start' },
      { k: 'sz',         label: 'SIZE',     w: 40, a: 'middle', fmt: function (v) { return v ? v + '"' : ''; } },
      { k: 'rating',     label: 'RATING',   w: 48, a: 'middle' },
      { k: 'bolts',      label: 'BOLTS',    w: 62, a: 'start' },
      { k: 'torqueSpec', label: 'TORQUE',   w: 54, a: 'start' },
      { k: 'torque',     label: 'ACTUAL',   w: 54, a: 'start' },
      { k: 'wrench',     label: 'WRENCH',   w: 62, a: 'start' },
      { k: 'by',         label: 'BY',       w: 50, a: 'start' },
      { k: 'date',       label: 'DATE',     w: 0,  a: 'start' }
    ],
    heat: [
      { k: 'text',  label: 'MARK',     w: 60,  a: 'start' },
      { k: 'item',  label: 'ITEM',     w: 200, a: 'start' },
      { k: 'text2', label: 'HEAT NO',  w: 130, a: 'start' },
      { k: 'mat',   label: 'MATERIAL', w: 0,   a: 'start' }
    ]
  };

  /* Columns a person fills in. The rest (where the joint is, its size, the
     material from the spec) come from the drawing and are not typed. */
  var MAP_EDIT = { text: 1, stencil: 1, date: 1, nde: 1, bolts: 1, torqueSpec: 1, torque: 1,
                   wrench: 1, by: 1, text2: 1 };
  /* Where the map's table sits and how big it is. Defaults to the right-hand
     column; a complex run can need that room for piping, so the table can be
     dragged anywhere by its header, resized by its corner, set smaller, or
     hidden. When it is made shorter than its rows, the rows wrap into
     another block beside it rather than being cut off. */
  function mapTableBox(pg, floor) {
    var t = (pg.map && pg.map.tbl) || {};
    var x = t.x == null ? LAYOUT.colX : t.x, y = t.y == null ? LAYOUT.colTop : t.y;
    var w = t.w == null ? LAYOUT.colW : t.w;
    var maxH = (x + w > LAYOUT.colX + 2 && y < LAYOUT.titleY) ? floor - 10 - y : LAYOUT.inner.b - 6 - y;
    var h = t.h == null ? maxH : Math.min(t.h, Math.max(60, maxH));
    return { x: x, y: y, w: w, h: Math.max(60, h), fs: t.fs || 1, hidden: !!t.hidden };
  }

  function drawMapTable(g, doc, pg, pal, floor, hitLayer) {
    var B = mapTableBox(pg, floor);
    if (B.hidden) return B.y;
    var rows = mapRows(doc, pg);
    var cols = MAP_COLS[pg.map.kind] || MAP_COLS.weld;
    var fs = B.fs, w = B.w, rowH = 18 * fs, headH = 22 * fs;
    var perBlock = Math.max(1, Math.floor((B.h - headH - 8) / rowH));
    var wrapLeft = B.x + w / 2 > M.SHEET_W / 2;
    /* Never wrap off the paper: as many blocks as fit across from where the
       table is, and the blocks grow taller if that is not enough. */
    var I0 = LAYOUT.inner;
    var room = wrapLeft ? (B.x + w - I0.x) : (I0.r - B.x);
    var maxBlocks = Math.max(1, Math.floor((room + 8) / (w + 8)));
    perBlock = Math.max(perBlock, Math.ceil(rows.length / maxBlocks));
    var nBlocks = Math.max(1, Math.ceil(rows.length / perBlock));

    var fixed = 0;
    cols.forEach(function (c) { fixed += c.w; });
    var k = fixed > w - 60 * fs ? (w - 60 * fs) / fixed : 1;
    var widths = cols.map(function (c) { return c.w ? c.w * k : 0; });
    var used = 0; widths.forEach(function (v) { used += v; });
    widths = widths.map(function (v) { return v || Math.max(40, w - used); });

    var grp = el('g', { class: 'ax-maptable', 'pointer-events': 'none' }, g);
    var bottom = B.y;
    for (var bi = 0; bi < nBlocks; bi++) {
      var x = wrapLeft ? B.x - bi * (w + 8) : B.x + bi * (w + 8), y = B.y;
      var blockRows = rows.slice(bi * perBlock, (bi + 1) * perBlock);
      var h = headH + Math.max(1, blockRows.length) * rowH + 8;
      bottom = Math.max(bottom, y + h);
      el('rect', { x: x, y: y, width: w, height: h, fill: pal.paper, stroke: pal.rule, 'stroke-width': 2 }, grp);
      el('rect', { x: x, y: y, width: w, height: headH, fill: pal.tint, stroke: pal.rule, 'stroke-width': 1 }, grp);
      var cx = x;
      cols.forEach(function (c, i) {
        var cw = widths[i];
        var tx = c.a === 'start' ? cx + 5 : cx + cw / 2;
        fitText(grp, c.label, tx, y + 15 * fs, cw - 6, { size: 9 * fs, min: 6, bold: true, fill: pal.dim, anchor: c.a, track: 0.5 });
        cx += cw;
        if (i < cols.length - 1) el('path', { d: G.polyPath([[cx, y], [cx, y + h - 8]]), stroke: pal.rule, 'stroke-width': 0.8 }, grp);
      });
      if (!rows.length) {
        fitText(grp, 'Nothing on the drawing yet. The table fills as joints are drawn.', x + 6, y + headH + 14 * fs, w - 12,
                { size: 10 * fs, min: 7, fill: pal.dim });
      }
      blockRows.forEach(function (r, i) {
        var ry = y + headH + i * rowH;
        if (i % 2) el('rect', { x: x + 1, y: ry, width: w - 2, height: rowH, fill: pal.tint, opacity: 0.55 }, grp);
        var vx = x;
        cols.forEach(function (c, ci) {
          var cw = widths[ci];
          var v = r[c.k];
          v = c.fmt ? c.fmt(v) : (v == null ? '' : String(v));
          var tx = c.a === 'start' ? vx + 5 : vx + cw / 2;
          fitText(grp, v, tx, ry + 13 * fs, cw - 8, { size: 10 * fs, min: 6.5, bold: c.k === 'text', fill: pal.ink, anchor: c.a });
          /* On screen, every fill-in cell is a click target: click it and
             type, Enter goes down to the next row. Not printed. */
          if (hitLayer && MAP_EDIT[c.k]) {
            el('rect', { x: vx + 1, y: ry + 1, width: cw - 2, height: rowH - 2, fill: 'transparent',
                         class: 'ax-cell', 'data-cell': r.id + '|' + c.k, style: 'cursor:text' }, hitLayer);
          }
          vx += cw;
        });
      });
      if (hitLayer) {
        /* The header moves the table; the corner of the first block sizes it. */
        el('rect', { x: x, y: y, width: w, height: headH, fill: 'transparent', class: 'ax-hit',
                     'data-id': '__maptable', 'data-k': 'maptable', style: 'cursor:move' }, hitLayer);
        if (bi === 0) {
          var gx = x + w, gy = y + Math.min(h, B.h);
          el('rect', { x: gx - 9, y: gy - 9, width: 18, height: 18, rx: 3, fill: '#ffffff', stroke: '#ff9500', 'stroke-width': 2.2,
                       class: 'ax-hit ax-grip', 'data-id': '__maptable', 'data-k': 'maptable', 'data-grip': 'se', style: 'cursor:nwse-resize' }, hitLayer);
        }
      }
    }
    return bottom;
  }


  /* ---- skew triangles ----
     A leg that runs along no single axis is an offset, and the sheet has to
     say which way it goes: an isometric of a pipe going east-and-up looks
     exactly like one going north-and-down. The convention is the hatched
     triangle - drawn in the plane of the offset, its legs dimensioned with
     the offsets themselves. A rolling offset (all three axes) gets two: one
     flat, hatched along north-south, and one standing, hatched vertical. */
  function hatchTri(tri, hdir, gap) {
    var n = G.norm2(G.perp2(hdir)), vals = tri.map(function (p) { return G.dot2(p, n); });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), segs = [];
    for (var k = lo + gap / 2; k < hi; k += gap) {
      var pts = [];
      for (var i = 0; i < 3; i++) {
        var p = tri[i], q = tri[(i + 1) % 3], vp = vals[i], vq = vals[(i + 1) % 3];
        if ((vp - k) * (vq - k) > 0 || vp === vq) continue;
        var t = (k - vp) / (vq - vp);
        pts.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
      if (pts.length >= 2) segs.push(G.polyPath([pts[0], pts[pts.length - 1]]));
    }
    return segs.join(' ');
  }

  function legLabel(grp, a, b, ctr, str, pal) {
    var v = G.sub2(b, a);
    if (G.len2(v) < 22) return;
    var mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    var u = G.norm2(v), n = G.perp2(u);
    if (G.dot2(G.sub2(mid, ctr), n) < 0) n = [-n[0], -n[1]];
    var p = [mid[0] + n[0] * 11, mid[1] + n[1] * 11 + 3.5];
    var ang = Math.atan2(u[1], u[0]) * 180 / Math.PI;
    if (ang > 90) ang -= 180; else if (ang < -90) ang += 180;
    text(grp, str, p[0], p[1], { size: 10, fill: pal.dim, anchor: 'middle', rotate: ang.toFixed(1) });
  }

  function drawSkew(g, doc, pg, pal) {
    if (doc.settings.showSkew === false) return;
    var sc = pg.scale, or = pg.origin;
    var grp = el('g', { class: 'ax-skew', 'pointer-events': 'none' }, g);
    var VERT = G.norm2(G.proj([0, 0, 1])), NSd = G.norm2(G.proj([0, 1, 0]));
    function sh(p) { return G.toSheet(p, sc, or); }
    M.pipes(pg).forEach(function (e) {
      var V = G.mul(e.d, e.len);
      var nz = [0, 1, 2].filter(function (i) { return Math.abs(V[i]) > 0.06; });
      if (nz.length < 2) return;
      var S = M.pipeStart(e), E = M.pipeEnd(e);
      var X = [V[0], 0, 0], Y = [0, V[1], 0], Z = [0, 0, V[2]], tris = [];
      if (nz.length === 2 && nz.indexOf(2) >= 0) {
        var H = nz[0] === 0 ? X : Y;
        tris.push({ pts: [S, G.add(S, H), E], hatch: VERT, legs: [[0, 1, H], [1, 2, Z]], ang: [H, Z] });
      } else if (nz.length === 2) {
        tris.push({ pts: [S, G.add(S, X), E], hatch: NSd, legs: [[0, 1, X], [1, 2, Y]], ang: [X, Y] });
      } else {
        var SXY = G.add(S, G.add(X, Y));
        tris.push({ pts: [S, G.add(S, X), SXY], hatch: NSd, legs: [[0, 1, X], [1, 2, Y]] });
        tris.push({ pts: [S, SXY, E], hatch: VERT, legs: [[1, 2, Z]] });
      }
      tris.forEach(function (t) {
        var p2 = t.pts.map(sh);
        var area = Math.abs((p2[1][0] - p2[0][0]) * (p2[2][1] - p2[0][1]) - (p2[2][0] - p2[0][0]) * (p2[1][1] - p2[0][1])) / 2;
        if (area < 30) return;
        el('path', { d: G.polyPath(p2, true), fill: 'none', stroke: pal.dim, 'stroke-width': 0.9 }, grp);
        var hp = hatchTri(p2, t.hatch, 6);
        if (hp) el('path', { d: hp, fill: 'none', stroke: pal.dim, 'stroke-width': 0.55, opacity: 0.85 }, grp);
        var ctr = [(p2[0][0] + p2[1][0] + p2[2][0]) / 3, (p2[0][1] + p2[1][1] + p2[2][1]) / 3];
        t.legs.forEach(function (l) { legLabel(grp, p2[l[0]], p2[l[1]], ctr, G.feetInches(G.len(l[2])), pal); });
        if (t.ang) {
          var deg = Math.atan2(G.len(t.ang[1]), G.len(t.ang[0])) * 180 / Math.PI;
          var at = [p2[0][0] + (ctr[0] - p2[0][0]) * 0.55, p2[0][1] + (ctr[1] - p2[0][1]) * 0.55 + 3];
          var dstr = (Math.abs(deg - Math.round(deg)) < 0.05 ? Math.round(deg) : deg.toFixed(1)) + '°';
          el('rect', { x: at[0] - 14, y: at[1] - 10, width: 28, height: 13, fill: pal.paper, opacity: 0.9 }, grp);
          text(grp, dstr, at[0], at[1], { size: 9.5, fill: pal.dim, anchor: 'middle', bold: true });
        }
      });
    });
  }

  /* ---- stamps ---- */
  function drawStamps(g, doc, pg, pal, opts) {
    if (doc.settings.showStamps === false) return;
    var grp = el('g', { class: 'ax-stamps' }, g);
    pg.elements.forEach(function (e) {
      if (e.k !== 'stamp' || !e.p) return;
      var K = M.stampKind(e.kind), s = e.s || 1, w = 300 * s, h = 100 * s;
      var x = e.p[0] - w / 2, y = e.p[1] - h / 2;
      var sel = !!(opts.selection && opts.selection[e.id]);
      var sub = el('g', { class: 'ax-el ax-stamp', 'data-id': e.id, 'data-k': 'stamp' }, grp);
      if (sel) el('rect', { x: x - 7, y: y - 7, width: w + 14, height: h + 14, rx: 9, fill: '#ff9500', opacity: 0.25 }, sub);
      el('rect', { x: x, y: y, width: w, height: h, rx: 6 * s, fill: pal.paper, 'fill-opacity': 0.6,
                   stroke: K.c, 'stroke-width': 3.2 * s }, sub);
      el('rect', { x: x + 5 * s, y: y + 5 * s, width: w - 10 * s, height: h - 10 * s, rx: 3 * s,
                   fill: 'none', stroke: K.c, 'stroke-width': 1.2 * s }, sub);
      fitText(sub, K.t, e.p[0], y + 38 * s, w - 30 * s, { size: 26 * s, min: 11 * s, bold: true, fill: K.c, anchor: 'middle', track: 1.6 * s });
      el('path', { d: G.polyPath([[x + 18 * s, y + 47 * s], [x + w - 18 * s, y + 47 * s]]), stroke: K.c, 'stroke-width': 1 * s }, sub);
      var l2 = (e.by ? 'BY ' + e.by : 'BY ______') + '      ' + (e.date ? 'DATE ' + e.date : 'DATE ______');
      fitText(sub, l2.toUpperCase(), e.p[0], y + 65 * s, w - 30 * s, { size: 12.5 * s, min: 7.5 * s, bold: true, fill: K.c, anchor: 'middle' });
      var l3 = [e.company, e.note].filter(function (v) { return v && String(v).trim(); }).join(' – ');
      if (l3) fitText(sub, l3.toUpperCase(), e.p[0], y + 84 * s, w - 30 * s, { size: 11 * s, min: 7 * s, fill: K.c, anchor: 'middle' });
      if (opts.interactive) el('rect', { x: x, y: y, width: w, height: h, fill: 'transparent', class: 'ax-hit' }, sub);
    });
  }

  /* ---- measurements ----
     A dimension line with end ticks and its length. The length reads from the
     page's calibration, so on an imported print it is the print's length. */
  function drawMeasures(g, doc, pg, pal, opts) {
    var list = pg.elements.filter(function (e) { return e.k === 'meas' && e.pts && e.pts[1]; });
    if (!list.length) return;
    var grp = el('g', { class: 'ax-meas' }, g), c = '#0b7a75';
    list.forEach(function (e) {
      var a = e.pts[0], b = e.pts[1], sel = !!(opts.selection && opts.selection[e.id]);
      var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L * 7, ny = dx / L * 7;
      var sub = el('g', { class: 'ax-el', 'data-id': e.id, 'data-k': 'meas' }, grp);
      var col = sel ? '#ff9500' : c;
      el('path', { d: G.polyPath([a, b]), stroke: col, 'stroke-width': sel ? 2.2 : 1.4, fill: 'none' }, sub);
      [a, b].forEach(function (q) {
        el('path', { d: G.polyPath([[q[0] - nx, q[1] - ny], [q[0] + nx, q[1] + ny]]), stroke: col, 'stroke-width': 1.4 }, sub);
      });
      var ang = Math.atan2(dy, dx) * 180 / Math.PI;
      if (ang > 90) ang -= 180; else if (ang < -90) ang += 180;
      var mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      var label = G.feetInches(M.measLen(pg, e)) + (pg.cal ? '' : ' (scale)');
      var t = text(sub, label, mx, my - 5, { size: 11, bold: true, fill: col, anchor: 'middle' });
      if (t) t.setAttribute('transform', 'rotate(' + ang.toFixed(2) + ' ' + mx + ' ' + my + ')');
      if (opts.interactive) {
        el('path', { d: G.polyPath([a, b]), stroke: 'transparent', 'stroke-width': 14, fill: 'none', class: 'ax-hit' }, sub);
        if (sel) [['a', a], ['b', b]].forEach(function (q) {
          el('circle', { cx: q[1][0], cy: q[1][1], r: 7, fill: '#ff9500', 'fill-opacity': 0.35, stroke: '#ff9500', class: 'ax-hit ax-grip', 'data-grip': q[0] }, sub);
        });
      }
    });
  }

  /* ---- punch flags ----
     A mark-up made a punch item carries a small flag: its number, red while
     open, green once closed, and a camera when it has photos. */
  function drawPunchFlags(g, doc, pg, pal, opts) {
    if (doc.settings.showPunch === false) return;
    var grp = null;
    pg.elements.forEach(function (e) {
      if (!M.isMarkup(e) || (!e.status && !(e.photos && e.photos.length))) return;
      grp = grp || el('g', { class: 'ax-punch', 'pointer-events': 'none' }, g);
      var q = M.markupAnchor(e), x = q[0] + 12, y = q[1] - 14;
      var col = e.status === 'closed' ? '#1e9e57' : e.status === 'open' ? '#d6331f' : '#5b6670';
      if (e.status) {
        var lbl = e.punch ? 'P' + e.punch : 'P';
        el('path', { d: 'M' + x + ' ' + (y + 14) + ' L' + x + ' ' + (y - 14), stroke: col, 'stroke-width': 1.6 }, grp);
        var w = 12 + lbl.length * 8.5;
        el('path', { d: 'M' + x + ' ' + (y - 14) + ' h' + w + ' l-6 7.5 l6 7.5 h-' + w + ' z', fill: col }, grp);
        text(grp, lbl, x + 4, y - 2.5, { size: 11, bold: true, fill: '#fff' });
        x += w + 4;
        if (e.status === 'closed') { el('path', { d: 'M' + x + ' ' + (y - 7) + ' l3.5 3.5 l7 -8', stroke: col, 'stroke-width': 2.2, fill: 'none' }, grp); x += 14; }
      }
      if (e.photos && e.photos.length) {
        el('rect', { x: x, y: y - 11, width: 15, height: 10, rx: 2, fill: 'none', stroke: col, 'stroke-width': 1.3 }, grp);
        el('circle', { cx: x + 7.5, cy: y - 6, r: 2.6, fill: 'none', stroke: col, 'stroke-width': 1.2 }, grp);
        if (e.photos.length > 1) text(grp, String(e.photos.length), x + 18, y - 2, { size: 8.5, bold: true, fill: col });
      }
    });
  }

  /* ---- the compare overlay ----
     Screen only. What the drawing had at the revision being compared with
     and no longer has is dashed red; what is new is green; what changed is
     amber, with its old position dashed beside it. */
  function drawCompare(g, doc, pg, pal, cmp) {
    if (!cmp || !A.Compare) return;
    var oldPg = A.Compare.basePageFor(cmp.base, doc, pg);
    cmp.page = pg.id; cmp.diff = null; cmp.missing = !oldPg;
    if (!oldPg) return;
    var diff = A.Compare.diff(oldPg, pg), sc = pg.scale, or = pg.origin;
    cmp.diff = diff;
    var grp = el('g', { class: 'ax-compare', 'pointer-events': 'none' }, g);
    function mark(pgX, e, color, dashed) {
      if (e.k === 'pipe') {
        var a = G.toSheet(M.pipeStart(e), sc, or), b = G.toSheet(M.pipeEnd(e), sc, or);
        if (dashed) el('path', { d: G.polyPath([a, b]), stroke: color, 'stroke-width': 2.6, 'stroke-dasharray': '9 6', fill: 'none' }, grp);
        else el('path', { d: G.polyPath([a, b]), stroke: color, 'stroke-width': 16, 'stroke-linecap': 'round', opacity: 0.32, fill: 'none' }, grp);
      } else {
        var p = e.k === 'fw' ? e.p : M.resolve(pgX, e).p;
        if (!p) return;
        var q = G.toSheet(p, sc, or);
        if (dashed) el('circle', { cx: q[0], cy: q[1], r: 13, fill: 'none', stroke: color, 'stroke-width': 2.2, 'stroke-dasharray': '5 4' }, grp);
        else el('circle', { cx: q[0], cy: q[1], r: 15, fill: color, opacity: 0.3 }, grp);
      }
    }
    diff.removed.forEach(function (e) { mark(oldPg, e, '#d0021b', true); });
    diff.changed.forEach(function (c) { mark(oldPg, c.a, '#d0021b', true); mark(pg, c.b, '#e8a000', false); });
    diff.added.forEach(function (e) { mark(pg, e, '#1f9a56', false); });
  }

  /* ---- spool sheets ---- */
  function spoolArea() {
    var I = LAYOUT.inner;
    /* Clear of the heading, the column, and the north arrow, whichever
       corner it is in. */
    return { x0: I.x + 150, x1: LAYOUT.colX - 70, y0: I.y + 110, y1: I.b - 110 };
  }

  function drawPieceMarks(g, sv, pal) {
    var vp = sv.vpg, sc = vp.scale, or = vp.origin;
    var grp = el('g', { class: 'ax-pieces', 'pointer-events': 'none' }, g);
    sv.pieces.forEach(function (pc) {
      var q = G.toSheet(pc.at, sc, or);
      var u = G.norm2(G.proj(pc.pipe.d)), n = G.perp2(u);
      if (n[1] < 0) n = [-n[0], -n[1]];             /* the side away from the dimension */
      var c = [q[0] + n[0] * 34, q[1] + n[1] * 34];
      var w = A.Callouts.textWidth(pc.mark, 11, true) + 14;
      el('path', { d: G.polyPath([q, [c[0] - n[0] * 9, c[1] - n[1] * 9]]), stroke: pal.ink, 'stroke-width': 0.9 }, grp);
      el('rect', { x: c[0] - w / 2, y: c[1] - 9, width: w, height: 18, rx: 9, fill: pal.paper, stroke: pal.ink, 'stroke-width': 1.5 }, grp);
      text(grp, pc.mark, c[0], c[1] + 4, { size: 11, bold: true, fill: pal.ink, anchor: 'middle' });
    });
    /* Bend marks at the bend, and the centre of gravity. */
    (sv.bends || []).forEach(function (b) {
      var q = G.toSheet(M.resolve(vp, b.el).p, sc, or);
      text(grp, b.mark, q[0] + 10, q[1] + 16, { size: 10.5, bold: true, fill: pal.ink });
    });
    if (sv.mass && sv.mass.cg) {
      var g0 = G.toSheet(sv.mass.cg, sc, or), R0 = 9;
      el('circle', { cx: g0[0], cy: g0[1], r: R0, fill: pal.paper, stroke: pal.ink, 'stroke-width': 1.4 }, grp);
      el('path', { d: 'M ' + g0[0] + ' ' + g0[1] + ' L ' + (g0[0] + R0) + ' ' + g0[1] + ' A ' + R0 + ' ' + R0 + ' 0 0 0 ' + g0[0] + ' ' + (g0[1] - R0) + ' Z', fill: pal.ink }, grp);
      el('path', { d: 'M ' + g0[0] + ' ' + g0[1] + ' L ' + (g0[0] - R0) + ' ' + g0[1] + ' A ' + R0 + ' ' + R0 + ' 0 0 0 ' + g0[0] + ' ' + (g0[1] + R0) + ' Z', fill: pal.ink }, grp);
      text(grp, 'CG', g0[0] + 13, g0[1] - 8, { size: 10, bold: true, fill: pal.ink });
    }
  }

  /* A ruled table in the right-hand column. cols: { label, w, a, k|get };
     w 0 takes what is left. Returns the bottom edge. */
  function colTable(g, pal, y, title, cols, rows, floor, empty, box) {
    var x = box ? box.x : LAYOUT.colX, w = box ? box.w : LAYOUT.colW, rowH = box && box.rowH || 17, headH = 20, titleH = title ? 20 : 0;
    var maxRows = Math.max(0, Math.floor((floor - y - titleH - headH - 10) / rowH));
    var shown = rows.slice(0, maxRows), hidden = rows.length - shown.length;
    var hgt = titleH + headH + Math.max(1, shown.length + (hidden > 0 ? 1 : 0)) * rowH + 6;
    el('rect', { x: x, y: y, width: w, height: hgt, fill: pal.paper, stroke: pal.rule, 'stroke-width': 2 }, g);
    if (title) {
      el('rect', { x: x, y: y, width: w, height: titleH, fill: pal.tint, stroke: pal.rule, 'stroke-width': 1 }, g);
      text(g, title, x + 8, y + 14, { size: 10.5, bold: true, fill: pal.ink, track: 0.8 });
    }
    var hy = y + titleH;
    el('path', { d: G.polyPath([[x, hy + headH], [x + w, hy + headH]]), stroke: pal.rule, 'stroke-width': 0.8 }, g);
    var fixed = 0;
    cols.forEach(function (c) { fixed += c.w; });
    var cx = x;
    cols.forEach(function (c, i) {
      c._w = c.w || Math.max(60, w - fixed);
      text(g, c.label, c.a === 'end' ? cx + c._w - 6 : c.a === 'middle' ? cx + c._w / 2 : cx + 6, hy + 14,
           { size: 8.5, bold: true, fill: pal.dim, anchor: c.a || 'start', track: 0.5 });
      cx += c._w;
      if (i < cols.length - 1) el('path', { d: G.polyPath([[cx, hy], [cx, y + hgt - 4]]), stroke: pal.rule, 'stroke-width': 0.6 }, g);
    });
    if (!rows.length && empty) text(g, empty, x + 8, hy + headH + 12, { size: 9.5, fill: pal.dim });
    shown.forEach(function (r, i) {
      var ry = hy + headH + i * rowH;
      if (i % 2) el('rect', { x: x + 1, y: ry, width: w - 2, height: rowH, fill: pal.tint, opacity: 0.55 }, g);
      var vx = x;
      cols.forEach(function (c) {
        var v = c.get ? c.get(r) : r[c.k];
        v = v == null ? '' : String(v);
        var tx = c.a === 'end' ? vx + c._w - 6 : c.a === 'middle' ? vx + c._w / 2 : vx + 6;
        fitText(g, v, tx, ry + rowH / 2 + 4, c._w - 10, { size: 9.5, min: 7.5, bold: !!c.bold, fill: pal.ink, anchor: c.a || 'start' });
        vx += c._w;
      });
    });
    if (hidden > 0) text(g, '+ ' + hidden + ' more - see the cut list export', x + 8, hy + headH + shown.length * rowH + 12, { size: 9, fill: pal.dim });
    return y + hgt;
  }

  function drawSpoolFrame(g, doc, pg, pal, floor, sv) {
    var I = LAYOUT.inner, src = sv && sv.src;
    text(g, 'SPOOL ' + pg.spool.tag, I.x + 16, I.y + 34, { size: 22, bold: true, fill: pal.ink, track: 1.5 });
    var sub = (doc.meta.drawingNo ? doc.meta.drawingNo + '-' + pg.spool.tag + '   ' : '') +
              (src ? 'from sheet ' + M.pageNumber(doc, src.id) + ' - ' + src.name : 'source sheet missing');
    text(g, sub, I.x + 16, I.y + 52, { size: 10.5, fill: pal.dim, track: 0.4 });
    if (!sv || !sv.vpg) return;
    var allowTot = 0, cutTot = 0;
    sv.pieces.forEach(function (p) { allowTot += p.pc.allow; cutTot += p.pc.cut; });
    var y = LAYOUT.colTop;
    var cut = sv.pieces.map(function (p) {
      var sp = M.specOf(doc, p.pipe.spec);
      return { mark: p.mark, size: p.pipe.size + '"', sched: p.pipe.sched,
               mat: C.partMat(sp, 'pipe') + (p.bends && p.bends.length ? ' + ' + p.bends.length + ' BEND' + (p.bends.length > 1 ? 'S' : '') + ', DEVELOPED' : ''),
               raw: G.feetInches(p.pc.raw), to: G.feetInches(Math.max(0, p.pc.raw - p.pc.len)),
               allow: p.pc.allow ? G.feetInches(p.pc.allow) : '-', cut: G.feetInches(p.pc.cut) };
    });
    y = colTable(g, pal, y, 'CUT LIST', [
      { label: 'PC', w: 38, k: 'mark', bold: true }, { label: 'SIZE', w: 42, k: 'size', a: 'middle' },
      { label: 'SCH', w: 40, k: 'sched', a: 'middle' }, { label: 'MATERIAL', w: 0, k: 'mat' },
      { label: 'C-C', w: 66, k: 'raw', a: 'end' }, { label: 'T/O', w: 54, k: 'to', a: 'end' },
      { label: 'FW ALLOW', w: 62, k: 'allow', a: 'end' }, { label: 'CUT', w: 72, k: 'cut', a: 'end', bold: true }
    ], cut, floor - 140, 'No pipe in this spool.') + 10;
    if (sv.bends && sv.bends.length) {
      y = colTable(g, pal, y, 'BEND TABLE', [
        { label: 'BEND', w: 44, k: 'mark', bold: true }, { label: 'ON', w: 38, k: 'piece' },
        { label: 'ANGLE', w: 56, k: 'ang', a: 'end' }, { label: 'RADIUS', w: 0, k: 'rad' },
        { label: 'START OF BEND FROM PIECE END', w: 190, k: 'at', a: 'end' }, { label: 'ARC', w: 70, k: 'arc', a: 'end' }
      ], sv.bends.map(function (b) {
        var ang = Math.abs(b.angle - Math.round(b.angle)) < 0.05 ? Math.round(b.angle) : b.angle.toFixed(1);
        return { mark: b.mark, piece: b.piece, ang: ang + '\u00b0', rad: b.D + 'D  (' + G.feetInches(b.R) + ')',
                 at: G.feetInches(b.markAt), arc: G.feetInches(b.arc) };
      }), floor - 100) + 10;
    }
    var bomRows = sv.bom.rows.map(function (r) { return { no: r.no, qty: r.qtyText + ' ' + r.unit, desc: r.desc }; });
    y = colTable(g, pal, y, 'SPOOL MATERIAL', [
      { label: '#', w: 30, k: 'no', a: 'middle' }, { label: 'QTY', w: 70, k: 'qty', a: 'end' }, { label: 'DESCRIPTION', w: 0, k: 'desc' }
    ], bomRows, floor - 40) + 10;
    var line = sv.pieces.length + ' piece' + (sv.pieces.length === 1 ? '' : 's') + '   CUT ' + G.feetInches(cutTot) +
               '   SHOP WELDS ' + sv.shopWelds + '   FIELD WELDS ' + sv.fieldWelds +
               (allowTot ? '   FIELD-FIT ALLOWANCE INCLUDED ' + G.feetInches(allowTot) : '');
    if (y < floor - 8) fitText(g, line, LAYOUT.colX + 4, Math.min(y + 8, floor - 6), LAYOUT.colW - 8, { size: 10, min: 8, bold: true, fill: pal.ink });
    if (sv.mass && sv.mass.total > 0 && y + 18 < floor - 6) {
      var cg = sv.mass.cg, st = doc.settings;
      var wl = 'EST. LIFT WEIGHT ' + Math.round(sv.mass.total).toLocaleString('en-US') + ' LB (PIPE ' + Math.round(sv.mass.pipe).toLocaleString('en-US') +
               ', FITTINGS/FLANGES/VALVES ' + Math.round(sv.mass.fittings).toLocaleString('en-US') + ')';
      fitText(g, wl, LAYOUT.colX + 4, y + 26, LAYOUT.colW - 8, { size: 10, min: 8, bold: true, fill: pal.ink });
      if (cg && y + 40 < floor - 6) {
        var cl = 'CG   E ' + G.feetInches((parseFloat(st.coordE) || 0) + cg[0]) + '   N ' + G.feetInches((parseFloat(st.coordN) || 0) + cg[1]) +
                 '   EL ' + G.feetInches(M.elev(doc, cg[2])) + '   (weights are estimates - confirm before rigging)';
        fitText(g, cl, LAYOUT.colX + 4, y + 42, LAYOUT.colW - 8, { size: 9.5, min: 7.5, fill: pal.ink });
      }
    }
  }


  /* ---- hydrotest package cover sheet ---- */
  function drawPackagePage(body, doc, pg, pal) {
    var pk = (doc.packages || []).filter(function (x) { return x.id === pg.pkg.id; })[0];
    var I = LAYOUT.inner, L = { x: I.x + 16, w: LAYOUT.colX - I.x - 40 };
    if (!pk) { text(body, 'This test package has been deleted.', I.x + 40, I.y + 90, { size: 15, bold: true, fill: pal.weld }); return null; }
    var st = A.Pkg.status(doc, pk);
    text(body, 'TEST PACKAGE ' + (pk.no || ''), I.x + 16, I.y + 34, { size: 22, bold: true, fill: pal.ink, track: 1.5 });
    text(body, (pk.name || '') + (doc.meta.project ? '   \u00b7   ' + doc.meta.project : ''), I.x + 16, I.y + 52, { size: 11, fill: pal.dim, track: 0.4 });
    var kv = [['Test pressure', pk.testP], ['Test medium', pk.medium], ['Hold time', pk.hold], ['Test limits', pk.limits],
              ['Gauges (no. / cal due)', pk.gauges], ['Relief valve set at', pk.relief], ['Vents / drains', pk.vents],
              ['Test date', pk.testDate], ['Witnessed by', pk.witness], ['Result', pk.result],
              ['Code minimum test pressure', st.testMin != null ? st.testMin + ' PSIG (' + String(st.testBasis).split(' - ')[0] + ')' : '']].map(function (r) { return { k: r[0], v: r[1] || '' }; });
    var y = colTable(body, pal, I.y + 76, 'TEST DATA', [{ label: 'ITEM', w: 220, k: 'k', bold: true }, { label: 'VALUE', w: 0, k: 'v' }], kv, I.b - 20, null, { x: L.x, w: L.w, rowH: 22 }) + 16;
    var shts = A.Pkg.sheets(doc, pk).map(function (p) {
      var ft = 0; M.pipes(p).forEach(function (q) { ft += q.len / 12; });
      return { no: M.pageNumber(doc, p.id), name: p.name, dwg: doc.meta.drawingNo || '', line: (M.pipes(p).filter(function (q) { return q.tag; })[0] || {}).tag || doc.meta.lineNo || '',
               rev: M.currentRev(doc), ft: ft.toFixed(1) };
    });
    colTable(body, pal, y, 'DRAWINGS IN THIS PACKAGE', [
      { label: 'SHT', w: 44, k: 'no', a: 'middle' }, { label: 'SHEET', w: 0, k: 'name' }, { label: 'DRAWING NO', w: 150, k: 'dwg' },
      { label: 'LINE', w: 150, k: 'line' }, { label: 'REV', w: 44, k: 'rev', a: 'middle' }, { label: 'PIPE FT', w: 70, k: 'ft', a: 'end' }
    ], shts, I.b - 20, 'No sheets in this package yet - pick them in Test packages.', { x: L.x, w: L.w, rowH: 19 });
    return { pk: pk, st: st };
  }

  function drawPackageFrame(g, doc, pg, pal, floor, info) {
    if (!info) return;
    var st = info.st, pk = info.pk, y = LAYOUT.colTop;
    var rows = [['Welds on the package', st.welds], ['Welded', st.welded + ' of ' + st.welds], ['Examined (NDE)', st.examined],
                ['Rejects not cleared', st.rejects], ['Flanged joints', st.joints], ['Flange bolt-ups recorded', st.flangeCalls ? st.torqued + ' of ' + st.flangeCalls : 'no flange map'],
                ['Open markups / punch', st.markupsOpen], ['Test pressure vs code minimum', st.testMin == null ? '-' : st.testLow ? 'BELOW MINIMUM' : 'OK'],
                ['Pipe in package', st.pipeFt.toFixed(1) + ' ft']].map(function (r) { return { k: r[0], v: String(r[1]) }; });
    y = colTable(g, pal, y, 'STATUS', [{ label: 'ITEM', w: 0, k: 'k' }, { label: '', w: 150, k: 'v', a: 'end', bold: true }], rows, floor - 200) + 6;
    var ready = st.ready;
    el('rect', { x: LAYOUT.colX, y: y, width: LAYOUT.colW, height: 30, fill: ready ? '#1f9a56' : pal.paper, stroke: ready ? '#1f9a56' : pal.weld, 'stroke-width': 2 }, g);
    text(g, ready ? 'READY TO TEST' : 'NOT READY - SEE STATUS', LAYOUT.colX + LAYOUT.colW / 2, y + 20, { size: 13, bold: true, fill: ready ? '#ffffff' : pal.weld, anchor: 'middle', track: 1 });
    y += 44;
    var signs = ['Prepared by', 'Contractor QC', 'Client representative', 'Third party / AI'].map(function (r) { return { r: r, n: '', s: '', d: '' }; });
    y = colTable(g, pal, y, 'SIGN-OFF', [{ label: 'ROLE', w: 170, k: 'r', bold: true }, { label: 'NAME', w: 0, k: 'n' }, { label: 'SIGNATURE', w: 150, k: 's' }, { label: 'DATE', w: 90, k: 'd' }],
                 signs, floor - 30, null, { x: LAYOUT.colX, w: LAYOUT.colW, rowH: 30 }) + 10;
    if (y + 30 < floor) {
      var line = 'Tested at ' + (pk.testP || '______') + ' with ' + (pk.medium || '______') + ', held ' + (pk.hold || '______') + '. No leaks, no loss of pressure.';
      fitText(g, line, LAYOUT.colX + 4, y + 8, LAYOUT.colW - 8, { size: 10, min: 7.5, fill: pal.ink });
    }
  }

  /* ---- the drawing index ----
     Every sheet in the set, what it is and where it stands. Full width: the
     column on the right of a drawing is for the BOM, and an index has none. */
  function drawIndexPage(body, doc, pg, pal) {
    var I = LAYOUT.inner, x = I.x + 16, w = I.w - 32;
    text(body, 'DRAWING INDEX', x, I.y + 34, { size: 22, bold: true, fill: pal.ink, track: 1.5 });
    text(body, [doc.meta.drawingNo, doc.meta.project, doc.meta.client].filter(Boolean).join('   \u00b7   ') || 'Every sheet in this drawing', x, I.y + 52, { size: 11, fill: pal.dim, track: 0.4 });
    var rev = M.currentRev ? M.currentRev(doc) : '';
    var rows = doc.pages.map(function (p, i) {
      var type = p.index ? 'Index' : p.pkg ? 'Test package cover' : p.spool ? 'Spool sheet' : p.map ? (M.MAP_KINDS[p.map.kind] || M.MAP_KINDS.weld).label : p.underlay ? 'Marked-up print' : 'Isometric';
      var src = p.map ? M.mapSource(doc, p) : p.spool ? A.Fab.spoolSource(doc, p) : null;
      var pk = !p.pkg && !p.index && A.Pkg ? A.Pkg.of(doc, src || p) : null;
      if (p.pkg) pk = (doc.packages || []).filter(function (q) { return q.id === p.pkg.id; })[0];
      var line = (M.pipes(src || p).filter(function (q) { return q.tag; })[0] || {}).tag || (M.pipes(src || p).length ? doc.meta.lineNo || '' : '');
      var open = p.elements.filter(function (e) { return M.isMarkup(e) && e.status === 'open'; }).length;
      var stamp = p.elements.filter(function (e) { return e.k === 'stamp'; }).map(function (e) { return M.stampKind(e.kind).t; })[0] || '';
      return { no: String(i + 1), name: p.name + (p.spool ? '  (' + p.spool.tag + ')' : ''), type: String(type).toUpperCase(),
               of: src ? 'SHT ' + (doc.pages.indexOf(src) + 1) : '', line: line, rev: rev, pk: pk ? pk.no : '',
               st: [stamp, open ? open + ' OPEN PUNCH' : ''].filter(Boolean).join(' / ') };
    });
    colTable(body, pal, I.y + 76, 'SHEETS', [
      { label: 'SHT', w: 44, k: 'no', a: 'middle', bold: true }, { label: 'SHEET', w: 0, k: 'name' }, { label: 'TYPE', w: 150, k: 'type' },
      { label: 'OF', w: 60, k: 'of', a: 'middle' }, { label: 'LINE', w: 170, k: 'line' }, { label: 'REV', w: 44, k: 'rev', a: 'middle' },
      { label: 'TEST PKG', w: 80, k: 'pk', a: 'middle' }, { label: 'STATUS', w: 190, k: 'st' }
    ], rows, LAYOUT.titleY - 20, null, { x: x, w: w, rowH: 20 });
  }

  /* Lines in a test package, in the package's colour, under the pipe. */
  function drawPackageColour(g, doc, pg) {
    var pk = A.Pkg && A.Pkg.of(doc, pg);
    if (!pk || !pk.showColor || !pk.color) return;
    var sc = pg.scale, or = pg.origin, grp = el('g', { class: 'ax-pkg', 'pointer-events': 'none', opacity: 0.38 }, g);
    M.pipes(pg).forEach(function (e) {
      var a = G.toSheet(M.pipeStart(e), sc, or), b = G.toSheet(M.pipeEnd(e), sc, or);
      el('path', { d: G.polyPath([a, b]), stroke: pk.color, 'stroke-width': 18, 'stroke-linecap': 'round', fill: 'none' }, grp);
    });
  }

  function drawFrame(g, doc, pg, idx, pal, opts) {
    var O = LAYOUT.outer, I = LAYOUT.inner;
    var grp = el('g', { class: 'ax-frame', 'pointer-events': 'none' }, g);
    el('rect', { x: O.x, y: O.y, width: O.w, height: O.h, fill: 'none', stroke: pal.ink, 'stroke-width': 2.6 }, grp);
    el('rect', { x: I.x, y: I.y, width: I.w, height: I.h, fill: 'none', stroke: pal.rule, 'stroke-width': 0.8 }, grp);
    if (doc.settings.showTitleBlock) drawTitleBlock(grp, doc, pg, idx, pal);
    /* The revision block is anchored to the title block, so it is placed first
       and the stack above it is told where the floor now is. */
    var revTop = drawRevBlock(grp, doc, idx, pal);
    var floor = revTop == null ? LAYOUT.titleY - 15 : revTop - 15;
    var col = { w: LAYOUT.colW };
    if (pg.spool) { drawSpoolFrame(grp, doc, pg, pal, floor, opts && opts.sv); return; }
    if (pg.pkg) { drawPackageFrame(grp, doc, pg, pal, floor, opts && opts.pkgInfo); return; }
    if (pg.index) return;
    if (pg.map) {
      drawMapHeading(grp, doc, pg, pal);
      drawMapTable(grp, doc, pg, pal, floor, opts && opts.interactive ? g : null);
      drawNdeLegend(grp, doc, pg, pal, I.x + 16, I.y + 62);
      return;
    }
    var bomBottom = drawBomBlock(grp, doc, idx, pal, floor, col);
    var legendBottom = drawLegendBlock(grp, doc, pg, pal, bomBottom, floor, col);
    var lineBottom = drawLineDataBlock(grp, doc, idx, pal, legendBottom == null ? bomBottom : legendBottom, floor, col);
    drawNotesBlock(grp, doc, idx, pal, lineBottom, floor, col);
    /* State the convention once, so a flange with no note beside it means
       something rather than meaning nobody got round to it. */
    var hasFlange = pg.elements.some(function (e) {
      return e.k === 'fit' && C.comp(e.kind).group === 'Flange' &&
             e.kind !== 'gasket' && e.kind !== 'boltSet';
    });
    /* A drawing with a general notes block states its conventions there. The
       standing line at the bottom is for a drawing that has no block - printing
       both leaves the same sentence on the sheet twice, and the button in Setup
       puts it in the block in one click. */
    var hasNotesBlock = doc.settings.showNotes &&
      (doc.meta.notes || []).some(function (n) { return String(n || '').trim(); }) &&
      (doc.settings.notesOn !== 'first' || idx === 0);
    if (hasFlange && !doc.settings.boltNoteAll && !hasNotesBlock) {
      text(grp, 'BOLT HOLES TO STRADDLE NATURAL CENTERLINES UNLESS NOTED', I.x + 12, I.b - 20,
           { size: 10, fill: pal.dim, track: 0.3 });
    }
    if (doc.meta.sheetNote) {
      text(grp, doc.meta.sheetNote, I.x + 12, I.b - 6, { size: 11, fill: pal.dim });
    }
  }

  /* ---- the imported drawing under a sheet ----

     A page of somebody else's isometric, rendered to a bitmap on import and
     kept in the drawing file, so the markup over it stays over the same
     picture on every machine and in every print. It fills the sheet when the
     sheet's own furniture is off - the print already has a border and a title
     block of its own, and drawing ours on top of theirs is two of everything -
     and sits inside the frame when it is on. */
  function hasFurniture(pg) {
    var u = underlayOf(pg);
    return !(u && u.furniture === false);
  }

  /* The print under a sheet. A map made from an imported PDF has none of its
     own: it shows the print of the sheet it was made from, so the weld map,
     the heat map and the flange map of one PDF are three sheets over one
     picture rather than three copies of a megabyte each. */
  var underlayDoc = null;
  function underlayOf(pg) {
    if (!pg) return null;
    if (pg.underlay) return pg.underlay;
    if (pg.map && underlayDoc) { var src = M.mapSource(underlayDoc, pg); return src && src.underlay || null; }
    return null;
  }

  function underlayBox(pg) {
    var I = LAYOUT.inner;
    return hasFurniture(pg) ? { x: I.x + 2, y: I.y + 2, w: I.w - 4, h: I.h - 4 }
                            : { x: 0, y: 0, w: M.SHEET_W, h: M.SHEET_H };
  }

  /* The print under the sheet. `rot` is a quarter-turn count: a page that
     came in portrait - a landscape isometric saved sideways, which is most of
     them - is turned to lie along the sheet, and a button on the Sheets pane
     turns it further. The image is fitted to the box at its turned size and
     rotated about the box centre, so nothing is stretched. */
  function drawUnderlay(root, pg) {
    var u = underlayOf(pg);
    if (!u || !u.src) return;
    var b = underlayBox(pg);
    var grp = el('g', { class: 'ax-underlay', 'pointer-events': 'none',
                        opacity: u.opacity == null ? 1 : u.opacity }, root);
    var rot = ((u.rot || 0) % 360 + 360) % 360;
    if (!rot || !u.w || !u.h) { image(grp, u.src, b.x, b.y, b.w, b.h); return; }
    var side = rot === 90 || rot === 270;
    /* The image's own width and height, as they will appear once turned. */
    var iw = side ? u.h : u.w, ih = side ? u.w : u.h;
    var k = Math.min(b.w / iw, b.h / ih);
    var dw = iw * k, dh = ih * k;              /* on-sheet size after turning */
    var cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    /* Before rotation the image is dh x dw (unturned), centred on the box. */
    var w0 = side ? dh : dw, h0 = side ? dw : dh;
    var g2 = el('g', { transform: 'rotate(' + rot + ' ' + cx + ' ' + cy + ')' }, grp);
    image(g2, u.src, cx - w0 / 2, cy - h0 / 2, w0, h0);
  }

  /* ---- page ---- */
  function page(doc, idx, opts) {
    opts = opts || {};
    G.setUnits(doc.settings.units, doc.settings.metricUnit);
    var pg = doc.pages[idx];
    var st = doc.settings, pal = palette(doc);
    underlayDoc = doc;
    var furniture = hasFurniture(pg);

    /* Which way north faces. Set here because this runs before anything is
       projected and after every change, so the pointer maths in tools.js is
       working in the same orientation the sheet was last drawn in. A drawing
       opened from a file gets it on its first render rather than needing
       whoever loaded it to remember. */
    G.setPlanRotation(st.northRot || 0);

    var root = el('g', { class: 'ax-sheet' });

    el('rect', { x: 0, y: 0, width: M.SHEET_W, height: M.SHEET_H, fill: pal.paper, class: 'ax-paper' }, root);
    drawUnderlay(root, pg);
    /* No grid over an imported print: it is a drawing aid for laying out a run
       on blank paper, and over somebody's isometric it is a screen of lines
       across the thing being read. */
    if (st.showGrid && !pg.underlay && !pg.map && !pg.spool && !pg.pkg && !pg.index) drawGrid(root, pg, pal, st);

    var body = el('g', { class: 'ax-body' }, root);

    /* A weld map or heat map draws its source sheet's isometric underneath -
       the pipe, the fittings, the welds, the tags that name things - and
       none of the numbers: dimensions and elevations are what the ISO is
       for, and on a map they are a second set of figures competing with the
       bubbles. Drawn without hit targets, so the map's own bubbles are the
       only things the pointer finds. The source's own callouts are left off
       too, or every weld would carry two numbers. */
    if (pg.index) {
      drawIndexPage(body, doc, pg, pal);
      drawHighlights(body, doc, pg, pal, opts);
      drawNotes(body, pg, pal, opts);
      drawClouds(body, doc, pg, pal, opts);
      drawStamps(body, doc, pg, pal, opts); drawPunchFlags(body, doc, pg, pal, opts);
      drawFrame(root, doc, pg, idx, pal, opts);
      return root;
    }
    if (pg.pkg) {
      var pkgInfo = drawPackagePage(body, doc, pg, pal);
      drawHighlights(body, doc, pg, pal, opts);
      drawNotes(body, pg, pal, opts);
      drawClouds(body, doc, pg, pal, opts);
      drawStamps(body, doc, pg, pal, opts); drawMeasures(body, doc, pg, pal, opts); drawPunchFlags(body, doc, pg, pal, opts);
      drawFrame(root, doc, pg, idx, pal, Object.assign({}, opts, { pkgInfo: pkgInfo }));
      return root;
    }
    if (pg.spool) {
      var sv = A.Fab.spoolView(doc, pg, spoolArea());
      if (sv.vpg) {
        var q2 = { interactive: false, selection: {} };
        drawPipes(body, doc, sv.vpg, pal, q2);
        drawFittings(body, doc, sv.vpg, pal, q2);
        drawWelds(body, sv.vpg, pal);
        drawFieldWelds(body, doc, sv.vpg, pal, q2);
        if (st.showDims) drawDims(body, sv.vpg, pal, q2, st);
        drawPipeNotes(body, doc, sv.vpg, pal);
        drawSkew(body, doc, sv.vpg, pal);
        drawFlow(body, doc, sv.vpg, pal);
        drawPieceMarks(body, sv, pal);
      } else {
        text(body, sv.missing ? 'The sheet this spool came from has been deleted.'
                              : 'Spool ' + pg.spool.tag + ' is no longer on its drawing - the spool breakdown changed. Renumber, or delete this sheet.',
             LAYOUT.inner.x + 40, LAYOUT.inner.y + 90, { size: 15, bold: true, fill: pal.weld });
      }
      drawHighlights(body, doc, pg, pal, opts);
      drawHighlights(body, doc, pg, pal, opts, 'front');
      drawNotes(body, pg, pal, opts);
      drawCallouts(body, doc, pg, pal, opts);
      drawClouds(body, doc, pg, pal, opts);
      drawRevTris(body, doc, pg, pal, opts);
      drawStamps(body, doc, pg, pal, opts); drawMeasures(body, doc, pg, pal, opts); drawPunchFlags(body, doc, pg, pal, opts);
      if (st.showNorth) drawNorth(root, pal, st, true);
      drawFrame(root, doc, pg, idx, pal, Object.assign({}, opts, { sv: sv }));
      return root;
    }

    var src = M.mapSource(doc, pg);
    if (pg.map) {
      if (src) {
        var quiet = { interactive: false, selection: {} };
        drawPipes(body, doc, src, pal, quiet);
        drawFittings(body, doc, src, pal, quiet);
        drawSupports(body, doc, src, pal, quiet);
        drawWelds(body, src, pal);
        drawFieldWelds(body, doc, src, pal, quiet);
        if (pg.map.kind === 'weld') drawSpools(body, doc, src, pal, quiet);
        drawFlow(body, doc, src, pal);
        drawConts(body, doc, src, pal, quiet);
      } else {
        text(body, 'The sheet this map was made from has been deleted.', LAYOUT.inner.x + 40, LAYOUT.inner.y + 60,
             { size: 16, bold: true, fill: pal.weld });
      }
      drawHighlights(body, doc, pg, pal, opts);
      drawHighlights(body, doc, pg, pal, opts, 'front');
      drawNotes(body, pg, pal, opts);
      drawCallouts(body, doc, pg, pal, opts);
      drawClouds(body, doc, pg, pal, opts);
      drawRevTris(body, doc, pg, pal, opts);
      drawStamps(body, doc, pg, pal, opts); drawMeasures(body, doc, pg, pal, opts); drawPunchFlags(body, doc, pg, pal, opts);
      if (furniture) {
        if (st.showNorth) drawNorth(root, pal, st, true);
        drawFrame(root, doc, pg, idx, pal, opts);
      } else {
        /* Over a print that carries its own border and title block: the
           heading and the table, none of our frame on top of theirs. */
        var mg = el('g', { class: 'ax-frame', 'pointer-events': 'none' }, root);
        drawMapHeading(mg, doc, pg, pal);
        drawMapTable(mg, doc, pg, pal, M.SHEET_H - 20, opts && opts.interactive ? root : null);
        drawNdeLegend(mg, doc, pg, pal, LAYOUT.inner.x + 16, LAYOUT.inner.y + 62);
      }
      return root;
    }

    drawPackageColour(body, doc, pg);
    drawHighlights(body, doc, pg, pal, opts);
    drawPipes(body, doc, pg, pal, opts);
    drawFittings(body, doc, pg, pal, opts);
    drawSupports(body, doc, pg, pal, opts);
    if (st.showWelds) drawWelds(body, pg, pal);
    drawFieldWelds(body, doc, pg, pal, opts);
    drawSpools(body, doc, pg, pal, opts);
    if (st.showDims) drawDims(body, pg, pal, opts, st);
    drawPipeNotes(body, doc, pg, pal);
    drawSkew(body, doc, pg, pal);
    drawFlow(body, doc, pg, pal);
    drawElevations(body, doc, pg, pal, opts);
    drawCoords(body, doc, pg, pal, opts);
    if (opts.compare) drawCompare(body, doc, pg, pal, opts.compare);
    drawConts(body, doc, pg, pal, opts);
    drawHighlights(body, doc, pg, pal, opts, 'front');
    drawNotes(body, pg, pal, opts);
    if (!pg.pkg && !pg.index) drawItemTags(body, doc, pg, idx, pal, opts);
    drawCallouts(body, doc, pg, pal, opts);
    drawClouds(body, doc, pg, pal, opts);
    drawRevTris(body, doc, pg, pal, opts);
    drawStamps(body, doc, pg, pal, opts); drawMeasures(body, doc, pg, pal, opts); drawPunchFlags(body, doc, pg, pal, opts);
    drawGrips(body, pg, opts);
    /* On an imported print the arrow is off unless the sheet asks for it: the
       print has one already, and a second arrow that disagrees with it is a
       question nobody on site can answer. */
    if (st.showNorth && (furniture || (pg.underlay && pg.underlay.north))) drawNorth(root, pal, st, furniture);
    /* The graphic scale: on our own sheet only. Over an imported print the
       print's scale is whatever it was drawn at, and a bar of ours would
       state one it does not have. */
    if (furniture && st.showScale !== false) drawScaleBar(root, pg, pal, st);
    drawGradeKey(root, doc, pg, pal, st);
    /* The key to the NDE triangles, bottom left, clear of the bolt-hole note. */
    if (!pg.spool) {
      var nl = ndeLegendSize(doc, pg);
      if (nl) drawNdeLegend(el('g', { 'pointer-events': 'none' }, root), doc, pg, pal,
                            furniture ? LAYOUT.inner.x + 12 : 14, (furniture ? LAYOUT.inner.b - 44 : M.SHEET_H - 14) - nl.h);
    }

    if (furniture) drawFrame(root, doc, pg, idx, pal, opts);
    /* No title block of ours on this sheet (an imported print with its own,
       or the block switched off): the credit goes small in the bottom-right
       corner instead, so every sheet out of the program says where it came
       from. */
    if (!furniture || !st.showTitleBlock) {
      text(el('g', { 'pointer-events': 'none' }, root), CREDIT, M.SHEET_W - 18, M.SHEET_H - 18,
           { size: 8, fill: furniture ? pal.dim : '#5b6573', anchor: 'end' });
    }
    return root;
  }

  /* A standalone <svg> for print or export. */
  function sheetSvg(doc, idx) {
    var svg = el('svg', {
      xmlns: NS, version: '1.1',
      width: '17in', height: '11in',
      viewBox: '0 0 ' + M.SHEET_W + ' ' + M.SHEET_H
    });
    svg.appendChild(page(doc, idx, { interactive: false }));
    return svg;
  }

  A.Render = {
    mapRows: mapRows, MAP_EDIT: MAP_EDIT, spoolArea: spoolArea, mapTableBox: mapTableBox,
    palette: palette, page: page, sheetSvg: sheetSvg, el: el, text: text,
    pipeWidth: pipeWidth, arrowHead: arrowHead, W: W, scaleLabel: scaleLabel,
    contLabel: contLabel,
    /* Exported so a checker can CALL them. They decide layout that fails
       silently - an arrow on top of the BOM, a description over the sheet
       edge - and lifting them out by source would test a copy. */
    northPos: northPos, bomCols: bomCols, bomValue: bomValue, fitText: fitText,
    bomWidth: bomWidth, LAYOUT: LAYOUT, hasFurniture: hasFurniture, underlayBox: underlayBox
  };
})(window.IsoSketch);
