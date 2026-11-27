/* Iso Sketch - pointer tools: drawing runs, placing components, callouts, select and move. */
window.IsoSketch = window.IsoSketch || {};
(function (A) {
  'use strict';

  var G = A.Geom, C = A.Catalog, M = A.Model, R = A.Render;

  var T = {
    app: null,
    tool: 'select',
    draft: null,          /* pipe run in progress */
    lockedLen: null,      /* every leg this long until it is cleared */
    pending: null,        /* callout waiting for its circle */
    drag: null,
    pan: null,
    spaceDown: false,
    lastSnap: null,
    elev: 0
  };

  /* ---- length text like 12'-6 1/2 ---- */
  function parseLength(str) {
    if (str == null) return null;
    var s = String(str).trim().replace(/"/g, '');
    if (!s) return null;
    /* Metric with its unit written: 3800 mm, 380 cm, 3.8 m. Always read that
       way, whatever the drawing's units. Stored in inches like everything else. */
    var mm = s.match(/^(\d+(?:\.\d+)?)\s*(mm|cm|m)$/i);
    if (mm) {
      var mul = { mm: 1, cm: 10, m: 1000 }[mm[2].toLowerCase()];
      var vm = parseFloat(mm[1]) * mul / 25.4; return vm > 0 ? vm : null;
    }
    /* A bare number on a metric drawing is in that drawing's unit (mm unless
       it was set to cm or m). */
    if (G.UNITS && G.UNITS.mode === 'metric' && /^\d+(\.\d+)?$/.test(s)) {
      var unit = { mm: 1, cm: 10, m: 1000 }[G.UNITS.metric || 'mm'] || 1;
      var vb = parseFloat(s) * unit / 25.4; return vb > 0 ? vb : null;
    }
    /* Feet and inches spelled out: 12 ft 6 in, 12ft, 6 in, 12 feet 6 inches. */
    if (/[a-z]/i.test(s)) {
      s = s.replace(/\s*(feet|foot|ft\.?)\s*/gi, "'").replace(/\s*(inches|inch|in\.?)\s*$/i, '').trim();
      if (/[a-z]/i.test(s)) return null;
    }
    var ft = 0, rest = s;
    var m = s.match(/^(-?\d+(?:\.\d+)?)\s*'\s*-?\s*(.*)$/);
    if (m) { ft = parseFloat(m[1]); rest = m[2]; }
    else {
      /* Feet and inches with a dash: 12-6, 12-6 1/2, 12-1/2. */
      var m2 = s.match(/^(-?\d+)\s*-\s*(\d+(?:\s+\d+\/\d+)?|\d+\/\d+)$/);

      /* ...and with a space, because that is what people type when the drawing
         they are copying off writes it that way. Refusing `12 6` made the box
         look broken rather than fussy.

         THE SECOND PART MUST START WITH WHOLE INCHES HERE, and that is the
         whole reason this is a separate pattern rather than `[-\s]` bolted into
         the one above. `6 1/2` is six and a half INCHES - it always has been,
         and it is the commonest thing typed into this box. Allowing a bare
         fraction after a space would silently turn it into six FEET and half an
         inch: a leg twelve times too long, from an entry that looked accepted. */
      if (!m2) m2 = s.match(/^(-?\d+)\s+(\d+(?:\s+\d+\/\d+)?)$/);

      if (m2) { ft = parseFloat(m2[1]); rest = m2[2]; }
    }
    rest = (rest || '').trim();
    var inches = 0;
    if (rest) {
      var m3 = rest.match(/^(\d+(?:\.\d+)?)?\s*(?:(\d+)\/(\d+))?$/);
      if (!m3 || (!m3[1] && !m3[2])) return null;
      inches = (m3[1] ? parseFloat(m3[1]) : 0) + (m3[2] ? parseInt(m3[2], 10) / parseInt(m3[3], 10) : 0);
    }
    var v = ft * 12 + inches;
    return isFinite(v) && v > 0 ? v : null;
  }

  /* ---- coordinate helpers ---- */
  function sheetPt(evt) {
    var svg = T.app.svg;
    var pt = svg.createSVGPoint();
    pt.x = evt.clientX; pt.y = evt.clientY;
    var ctm = T.app.viewport.getScreenCTM();
    if (!ctm) return [0, 0];
    var p = pt.matrixTransform(ctm.inverse());
    return [p.x, p.y];
  }

  function tol() { return 15 / (T.app.view.s || 1); }

  /* Nearest snap: existing geometry first, then a point on a pipe, then the grid. */
  function snap(sp, opts) {
    opts = opts || {};
    var app = T.app, doc = app.doc, pg = app.page();
    var sc = pg.scale, or = pg.origin, tl = tol();
    var best = null;

    if (!opts.noPoints) {
      M.snapPoints(pg).forEach(function (s) {
        if (opts.skipMid && s.kind === 'mid') return;
        /* Aim at where the symbol is drawn, snap to where it connects. The
           marker shows the connection point, so the feedback is the truth. */
        var aim = G.toSheet(s.at || s.p, sc, or);
        var d = G.dist2(aim, sp);
        if (d <= tl && (!best || d < best.d)) {
          best = { p: s.p, sheet: G.toSheet(s.p, sc, or), d: d, kind: s.kind, el: s.el, t: s.t, dir: s.dir };
        }
      });
    }
    if (best) return best;

    if (!opts.noPipe) {
      var h = M.hitPipe(pg, sp, sc, or, tl);
      if (h) {
        return { p: M.pointOnPipe(h.pipe, h.t), sheet: h.p, d: h.d, kind: 'onpipe', el: h.pipe, t: h.t };
      }
    }

    var g = doc.settings.grid || 6;
    var p = G.sheetToModel3(sp, sc, or, T.elev);
    p[0] = Math.round(p[0] / g) * g;
    p[1] = Math.round(p[1] / g) * g;
    p[2] = T.elev;
    return { p: p, sheet: G.toSheet(p, sc, or), d: 0, kind: 'grid' };
  }

  /* Snap the far end of a run: prefer an existing point that lines up. */
  function snapEnd(from3, sp) {
    var app = T.app, doc = app.doc, pg = app.page(), sc = pg.scale, or = pg.origin;
    var tl = tol();
    var best = null;
    M.snapPoints(pg).forEach(function (s) {
      if (s.kind === 'mid') return;
      var q = G.toSheet(s.at || s.p, sc, or);
      if (G.dist2(q, sp) > tl) return;
      var v = G.sub(s.p, from3), L = G.len(v);
      if (L < 0.5) return;
      var u = G.norm(v);
      var k = G.dirKey(u);
      if (!k) return;
      if (!doc.settings.allow45 && G.dirByKey(k).diag) return;
      var d = G.dist2(q, sp);
      if (!best || d < best.d) best = { p: s.p, dir: G.dirByKey(k).v, len: L, d: d, exact: true };
    });
    if (best) return best;

    var to2 = G.toModel2(sp, sc, or);
    var pick = G.pickDir(from3, to2, {
      allow45: doc.settings.allow45, grid: doc.settings.grid, minLen: 1
    });
    /* The pointer picks the direction; a locked length decides how far, so a
       run of equal legs is click, click, click rather than type, type, type. */
    if (T.lockedLen) {
      return { p: G.add(from3, G.mul(pick.v, T.lockedLen)), dir: pick.v,
               len: T.lockedLen, exact: true, locked: true };
    }
    return { p: pick.p, dir: pick.v, len: pick.len, exact: false };
  }

  /* ---- overlay ---- */
  function clearOverlay() {
    var o = T.app.overlay;
    while (o.firstChild) o.removeChild(o.firstChild);
  }

  function ghostLine(a, b, color) {
    R.el('path', {
      d: G.polyPath([a, b]), stroke: color || '#ff9500', 'stroke-width': 2.6 / 1,
      'stroke-dasharray': '10 7', fill: 'none', 'pointer-events': 'none'
    }, T.app.overlay);
  }

  function marker(p, color, r) {
    R.el('rect', {
      x: p[0] - (r || 6), y: p[1] - (r || 6), width: (r || 6) * 2, height: (r || 6) * 2,
      fill: 'none', stroke: color || '#00c2a8', 'stroke-width': 2, 'pointer-events': 'none'
    }, T.app.overlay);
  }

  function boxGhost(a, b) {
    R.el('rect', {
      x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]),
      width: Math.abs(b[0] - a[0]), height: Math.abs(b[1] - a[1]),
      fill: '#ff9500', 'fill-opacity': 0.08, stroke: '#ff9500', 'stroke-width': 1.5,
      'stroke-dasharray': '6 4', 'pointer-events': 'none'
    }, T.app.overlay);
  }

  /* Where an element is on the sheet, for the box test. A pipe has to be
     wholly inside; everything else is in when its anchor is. */
  function inBox(pg, e, x0, y0, x1, y1) {
    var sc = pg.scale, or = pg.origin;
    function inside(q) { return q[0] >= x0 && q[0] <= x1 && q[1] >= y0 && q[1] <= y1; }
    if (e.k === 'pipe') return inside(G.toSheet(M.pipeStart(e), sc, or)) && inside(G.toSheet(M.pipeEnd(e), sc, or));
    if (e.k === 'fit' || e.k === 'olet' || e.k === 'sup') return inside(G.toSheet(M.resolve(pg, e).p, sc, or));
    if (e.k === 'fw' || e.k === 'cont') return inside(G.toSheet(e.p, sc, or));
    if (e.k === 'call' || e.k === 'item') return inside(e.c);
    if (e.k === 'note' || e.k === 'revtri' || e.k === 'stamp') return inside(e.p);
    if (e.k === 'cloud') return inside(e.p) && inside([e.p[0] + e.w, e.p[1] + e.h]);
    if (e.k === 'hl' || e.k === 'meas') return (e.pts || []).every(inside);
    return false;
  }

  function finishBox(b) {
    var app = T.app, pg = app.page();
    var x0 = Math.min(b.a[0], b.b[0]), x1 = Math.max(b.a[0], b.b[0]);
    var y0 = Math.min(b.a[1], b.b[1]), y1 = Math.max(b.a[1], b.b[1]);
    if (x1 - x0 < 4 && y1 - y0 < 4) { app.clearSelection(); app.refresh(); return; }
    var n = 0;
    app.selection = {};
    pg.elements.forEach(function (e) {
      if (inBox(pg, e, x0, y0, x1, y1)) { app.selection[e.id] = true; n++; }
    });
    A.UI.props();
    app.refresh();
    app.setStatus(n ? (n + ' item' + (n === 1 ? '' : 's') + ' selected. Delete removes them; Shift+click adds or drops one.')
                    : 'Nothing inside the box. Drag a box round what you want selected.');
  }

  /* Shift holds a measurement level, plumb or on a 30-degree line - the
     directions a print is drawn in. */
  function measSnap(a, b, evt) {
    if (!a || !evt || !evt.shiftKey) return b.slice();
    var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy), best = null, bd = -2;
    [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].forEach(function (deg) {
      var r = deg * Math.PI / 180, c = (dx * Math.cos(r) + dy * Math.sin(r)) / (L || 1);
      if (c > bd) { bd = c; best = r; }
    });
    var p = L * bd;
    return [a[0] + Math.cos(best) * p, a[1] + Math.sin(best) * p];
  }
  function measGhost(a, b) {
    clearOverlay();
    var app = T.app, pg = app.page();
    R.el('path', { d: G.polyPath([a, b]), stroke: '#ff9500', 'stroke-width': 1.6, 'stroke-dasharray': '6 4', fill: 'none', 'pointer-events': 'none' }, app.overlay);
    var len = M.measLen(pg, { pts: [a, b] });
    var t = R.el('text', { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 - 8, fill: '#ff9500', 'font-size': 13, 'font-weight': 700,
                           'text-anchor': 'middle', 'pointer-events': 'none', 'font-family': 'Inter, Arial, sans-serif' }, app.overlay);
    t.textContent = G.feetInches(len);
  }

  /* The calibration line: the reference being picked off the print. Its
     label is the sheet distance at the sheet's present reading; the real
     length is typed once the drag ends. `keep` leaves it showing while the
     dialog asks for that length. */
  function calGhost(a, b, keep) {
    clearOverlay();
    var app = T.app, pg = app.page(), col = '#0a84ff';
    R.el('path', { d: G.polyPath([a, b]), stroke: col, 'stroke-width': 2, 'stroke-dasharray': keep ? '' : '6 4', fill: 'none', 'pointer-events': 'none' }, app.overlay);
    var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L * 7, ny = dx / L * 7;
    if (L < 1e-6 || (dx === 0 && dy === 0)) {
      /* Just the first point so far: a cross that stays put while the view moves. */
      var r = 10 / (app.view.s || 1);
      R.el('path', { d: 'M' + (a[0] - r) + ' ' + a[1] + 'H' + (a[0] + r) + 'M' + a[0] + ' ' + (a[1] - r) + 'V' + (a[1] + r), stroke: col, 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke', fill: 'none', 'pointer-events': 'none' }, app.overlay);
      R.el('circle', { cx: a[0], cy: a[1], r: r * 0.45, stroke: col, 'stroke-width': 1.5, 'vector-effect': 'non-scaling-stroke', fill: 'none', 'pointer-events': 'none' }, app.overlay);
      return;
    }
    [a, b].forEach(function (q) {
      R.el('path', { d: G.polyPath([[q[0] - nx, q[1] - ny], [q[0] + nx, q[1] + ny]]), stroke: col, 'stroke-width': 2, fill: 'none', 'pointer-events': 'none' }, app.overlay);
    });
    var t = R.el('text', { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 - 9, fill: col, 'font-size': 13, 'font-weight': 700,
                           'text-anchor': 'middle', 'pointer-events': 'none', 'font-family': 'Inter, Arial, sans-serif' }, app.overlay);
    t.textContent = keep ? 'Real length?' : ('CALIBRATE  ' + G.feetInches(M.measLen(pg, { pts: [a, b] })) + (pg.cal ? '' : ' (scale)'));
  }

  /* ---- the magnifier ----
     A round loupe beside the pointer while measuring or calibrating, showing
     the sheet (print, markup and the pick line) four times closer with a
     crosshair on the exact point a click would take. Line ends on a print are
     a picture, nothing to snap to - this is how you land on them. It is a
     <use> of the live sheet, so it costs no second render. */
  var LOUPE = 170, LOUPE_K = 4;
  function showLoupe(evt, sp) {
    var app = T.app, stage = app.svg && app.svg.parentNode;
    if (!stage || !document.getElementById('sheetHost')) return;
    var NS = 'http://www.w3.org/2000/svg', lp = T.loupe;
    if (!lp || !lp.wrap.parentNode) {
      var wrap = document.createElement('div');
      wrap.className = 'isk-loupe';
      wrap.style.cssText = 'position:absolute;width:' + LOUPE + 'px;height:' + LOUPE + 'px;border-radius:50%;overflow:hidden;' +
        'border:2px solid #0a84ff;box-shadow:0 4px 18px rgba(0,0,0,.45);background:#fff;pointer-events:none;z-index:6;display:none';
      var sv = document.createElementNS(NS, 'svg');
      sv.setAttribute('width', LOUPE); sv.setAttribute('height', LOUPE);
      ['sheetHost', 'overlay'].forEach(function (id) {
        var u = document.createElementNS(NS, 'use');
        u.setAttribute('href', '#' + id);
        sv.appendChild(u);
      });
      var cross = document.createElementNS(NS, 'g');
      cross.setAttribute('pointer-events', 'none');
      var c = LOUPE / 2;
      cross.innerHTML = '<path d="M0 ' + c + 'H' + (c - 7) + 'M' + (c + 7) + ' ' + c + 'H' + LOUPE + 'M' + c + ' 0V' + (c - 7) + 'M' + c + ' ' + (c + 7) + 'V' + LOUPE +
        '" stroke="#0a84ff" stroke-width="1" fill="none"/><circle cx="' + c + '" cy="' + c + '" r="2" fill="#0a84ff"/>';
      var g = document.createElementNS(NS, 'g');
      g.appendChild(sv.childNodes[0]); g.appendChild(sv.childNodes[0]);
      sv.appendChild(g); sv.appendChild(cross);
      wrap.appendChild(sv);
      if (getComputedStyle(stage).position === 'static') stage.style.position = 'relative';
      stage.appendChild(wrap);
      lp = T.loupe = { wrap: wrap, g: g };
    }
    /* 4x the view, but no more than about 6 px a sheet unit once zoomed in
       hard: past that the print is just bigger pixels. */
    var k = Math.min(app.view.s * LOUPE_K, Math.max(app.view.s * 1.5, 6)), c2 = LOUPE / 2;
    lp.g.setAttribute('transform', 'translate(' + (c2 - sp[0] * k) + ',' + (c2 - sp[1] * k) + ') scale(' + k + ')');
    var rc = stage.getBoundingClientRect(), x = evt.clientX - rc.left, y = evt.clientY - rc.top;
    /* Up and to the right of the pointer, flipped near the edges; above the
       finger on a touch screen so the finger does not cover it. */
    var lx = x + 28, ly = y - LOUPE - 28;
    if (lx + LOUPE > rc.width - 6) lx = x - LOUPE - 28;
    if (ly < 6) ly = evt.pointerType === 'touch' ? 6 : y + 28;
    lp.wrap.style.left = lx + 'px'; lp.wrap.style.top = ly + 'px';
    lp.wrap.style.display = 'block';
  }
  function hideLoupe() {
    if (T.loupe && T.loupe.wrap) T.loupe.wrap.style.display = 'none';
  }

  function cloudGhost(a, b) {
    R.el('rect', {
      x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]),
      width: Math.abs(b[0] - a[0]), height: Math.abs(b[1] - a[1]),
      fill: 'none', stroke: '#d0021b', 'stroke-width': 2, 'stroke-dasharray': '9 6',
      'pointer-events': 'none'
    }, T.app.overlay);
  }

  /* A faint copy of the component about to be placed, sitting where it will
     land and pointing the way it will point. The marker says where the
     click goes; this says what arrives there. */
  function ghostFit(sn) {
    var app = T.app, doc = app.doc, pg = app.page();
    var kind = doc.active.kind, c = C.comp(kind), S = A.Symbols;
    if (!c || !sn || !sn.sheet) return;
    var d = sn.dir ? sn.dir.slice() : (sn.el && sn.el.k === 'pipe' ? sn.el.d.slice() : [1, 0, 0]);
    var size = (sn.el && sn.el.k === 'pipe') ? sn.el.size : doc.active.size;
    var size2 = doc.active.size2 || size;
    var ctx, parts;
    try {
      ctx = {
        c: sn.sheet, d: d, d2: null, r: S.symR(size),
        r2: S.symR(c.branch ? size2 : size), scale: pg.scale, stubPx: 0, runDir: d,
        odRatio: C.od(size2) / C.od(size), ends: doc.active.ends || 'BW', stem: null
      };
      parts = S.build(kind, ctx);
    } catch (e) { return; }
    var g = R.el('g', { opacity: 0.55, 'pointer-events': 'none' }, T.app.overlay);
    (parts || []).forEach(function (pt) {
      R.el('path', { d: pt.p, fill: pt.f === 'ink' ? '#ff9500' : 'none', stroke: '#ff9500',
                     'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g);
    });
  }

  /* What the marker is sitting on, in a word, so a click is never a guess. */
  function snapLabel(sn, p) {
    var what = sn.kind === 'end' ? 'pipe end' : sn.kind === 'onpipe' ? 'on run' : sn.kind === 'mid' ? 'midpoint'
             : sn.kind === 'port' || sn.kind === 'leg' ? 'fitting' : sn.kind === 'grid' ? '' : (sn.kind || '');
    if (!what) return;
    R.text(T.app.overlay, what, p[0] + 10, p[1] - 10, { size: 11, fill: '#00c2a8', anchor: 'start' });
  }

  function ghostText(str, p, color) {
    R.text(T.app.overlay, str, p[0], p[1], {
      size: 16, bold: true, fill: color || '#ff9500', anchor: 'middle'
    });
  }

  /* ---- pipe run ---- */
  function startRun(sn, sp) {
    var app = T.app, pg = app.page(), doc = app.doc;
    /* A sheet waiting for a run continued from another sheet: this click is
       where that run starts. On a sheet with no piping yet the drawing is
       slid so the click lands on the very point the run broke at, so the
       coordinates and elevations carry straight on from the other sheet; on
       a sheet that already has piping the run starts where it is clicked. */
    var pc = pg.pendingCont, contStart = false;
    if (pc && sp && (!sn.el || sn.kind === 'free' || sn.kind === 'grid')) {
      var hasGeo = pg.elements.some(function (e) { return e.k === 'pipe' || e.k === 'fit' || e.k === 'olet' || e.k === 'sup'; });
      if (!hasGeo) {
        var s0 = G.proj(pc.at);
        pg.origin = [sp[0] - s0[0] * pg.scale, sp[1] - s0[1] * pg.scale];
        sn = { p: pc.at.slice(), kind: 'free' };
        T.elev = pc.at[2];
      }
      if (pc.size) doc.active.size = pc.size;
      if (pc.sched) doc.active.sched = pc.sched;
      if (pc.spec) doc.active.spec = pc.spec;
      doc.active.color = pc.color || '';
      if (app.syncTop) app.syncTop();
      contStart = true;
    }
    T.draft = { pts: [sn.p.slice()], startSnap: sn, made: [], cont: contStart };
    if (sn.kind === 'onpipe' && sn.el && sn.t > 0.02 && sn.t < 0.98) {
      T.draft.splitHost = { pipe: sn.el, t: sn.t };
    } else if ((sn.kind === 'end' || sn.kind === 'mid') && sn.el && sn.el.k === 'pipe') {
      T.draft.endOf = sn.el;
    }
    app.setStatus(contStart
      ? 'Run continued from sheet ' + M.pageNumber(doc, pc.from) + '. Click the next point (or type a length) - the CONTINUED FROM mark goes on with this first leg.'
      : 'Run started. Click the next point, or type a length and press Enter. Enter on its own, Esc or right-click ends the run.');
    app.setLengthEntry(true);
    if (contStart) app.refresh();
  }

  function extendRun(to3, dirV) {
    var app = T.app, doc = app.doc, pg = app.page();
    var from = T.draft.pts[T.draft.pts.length - 1];
    var len = G.len(G.sub(to3, from));
    if (len < 0.25) return;
    var d = dirV || G.norm(G.sub(to3, from));

    /* branch off the middle of an existing pipe: split it and drop in a tee.
       The rule for what size that tee is lives in M.insertBranchTee - the
       header follows the pipe being cut, the branch follows what is being
       drawn - because getting it from doc.active alone made every branch off a
       larger header come out as an equal tee of the branch's size. */
    if (T.draft.pts.length === 1 && T.draft.splitHost) {
      var sh = T.draft.splitHost;
      var tee = M.insertBranchTee(doc, pg, sh.pipe, sh.t, from, d);
      T.draft.made.push(tee.id);
      T.draft.splitHost = null;
    }

    var pipe = M.makePipe(doc, from, d, len);
    /* One label per run, on the leg it started from. Stamping every segment
       would put the same line number on the sheet six times. */
    if (T.draft.pts.length === 1 && doc.meta.lineNo) pipe.tag = doc.meta.lineNo;
    M.add(pg, pipe);
    T.draft.made.push(pipe.id);

    /* elbow at the corner we just turned */
    var prevDir = T.draft.lastDir;
    if (prevDir) {
      var kind = M.turnKindFor(prevDir, d);
      if (kind && doc.settings.turnWith === 'bend') kind = 'bend';
      if (kind) {
        var f = M.makeFit(doc, kind, from, G.mul(prevDir, -1), d);
        M.add(pg, f);
        T.draft.made.push(f.id);
      }
    } else if (T.draft.endOf && T.draft.pts.length === 1) {
      var host = T.draft.endOf;
      var atEnd = G.eq3(M.pipeEnd(host), from, 0.01);
      var atStart = G.eq3(M.pipeStart(host), from, 0.01);
      if (atEnd || atStart) {
        var inDir = atEnd ? host.d : G.mul(host.d, -1);
        var k2 = M.turnKindFor(inDir, d);
        if (k2 && doc.settings.turnWith === 'bend') k2 = 'bend';
        if (k2) {
          var f2 = M.makeFit(doc, k2, from, G.mul(inDir, -1), d);
          f2.size = host.size;
          M.add(pg, f2);
          T.draft.made.push(f2.id);
        }
      }
    }

    /* The first leg of a continued run: the "continued from" mark goes on at
       its start, pointing back against it. */
    if (T.draft.cont && T.draft.pts.length === 1) {
      var cm = M.completeCont(doc, pg, from, d);
      if (cm) T.draft.made.push(cm.id);
      T.draft.cont = false;
      if (app.rebuildSheets) app.rebuildSheets();
    }

    T.draft.pts.push(to3.slice());
    T.draft.lastDir = d;
    T.elev = to3[2];
    app.refresh();
  }

  function finishRun() {
    if (!T.draft) return;
    var made = T.draft.made.length;
    T.draft = null;
    clearOverlay();
    T.app.setLengthEntry(false);
    if (made) T.app.snapshot();
    T.app.setStatus(made ? 'Run complete.' : 'Run cancelled.');
    T.app.refresh();
  }

  /* Commit a typed length along the direction currently previewed - or, with
     nothing being drawn, lock that length so every leg drawn next comes out
     the same. Returns 'drawn' | 'locked' | 'unlocked' | false. */
  function commitTypedLength(str) {
    var metric = G.UNITS && G.UNITS.mode === 'metric';
    var bad = metric ? 'Could not read that length. Try ' + ({ mm: '3800', cm: '380', m: '3.8' }[G.UNITS.metric || 'mm']) + ', 3.8 m, 380 cm or 3800 mm.'
                     : 'Could not read that length. Try 12-6, 12\'-6", 12 ft 6 in, or 150 (inches).';
    var v = parseLength(str);

    /* Enter on an empty box with a run going ends the run - the same as
       Enter on the sheet, so it works wherever the cursor happens to be. */
    if (T.draft && !String(str == null ? '' : str).trim()) { finishRun(); return 'finished'; }

    if (!T.draft) {
      /* Emptying the box is how you unlock it. */
      if (!String(str == null ? '' : str).trim()) {
        T.lockedLen = null;
        T.app.showLockedLength(null);
        T.app.setStatus('Length unlocked. Legs follow the pointer again.');
        return 'unlocked';
      }
      if (!v) { T.app.setStatus(bad); return false; }
      T.lockedLen = v;
      T.app.showLockedLength(v);
      T.app.setStatus('Every leg will be ' + G.feetInches(v) +
                      '. Pick the Pipe tool and click a direction. Empty the box to unlock.');
      return 'locked';
    }

    if (!v) { T.app.setStatus(bad); return false; }
    var dir = T.previewDir || T.draft.lastDir || [1, 0, 0];
    var from = T.draft.pts[T.draft.pts.length - 1];
    extendRun(G.add(from, G.mul(dir, v)), dir);
    /* A typed length is a real dimension: rescale the sheet so the run fits
       and is shown at a standard scale (skipped over an imported PDF). */
    if (T.app.autoScaleToFit) T.app.autoScaleToFit();
    T.app.setStatus('Leg ' + G.feetInches(v) + ' drawn. Type the next length, click the next point, or Enter / Esc to finish.');
    return 'drawn';
  }

  /* ---- rolling offset ----
     A leg given by its three offsets rather than by pointing at it: so far
     east, so far north, so far up. From the end of the run being drawn, or
     from the free end of the selected pipe. The run carries on from the end
     of it, so the next click is the leg out of the offset. Returns false
     when there is nowhere to start from. */
  function offsetRun(vec) {
    var app = T.app, pg = app.page();
    var L = G.len(vec);
    if (!(L > 0.25)) { app.setStatus('Give at least one offset.'); return false; }
    if (!T.draft) {
      var ids = Object.keys(app.selection), sel = ids.length === 1 ? M.byId(pg, ids[0]) : null;
      if (!sel || sel.k !== 'pipe') return false;
      var useEnd = M.pipeEndFree(pg, sel, 'end') || !M.pipeEndFree(pg, sel, 'start');
      var at = useEnd ? M.pipeEnd(sel) : M.pipeStart(sel);
      app.setTool('pipe');
      startRun({ p: at, kind: 'end', el: sel, t: useEnd ? 1 : 0 });
      /* the corner out of the selected pipe gets its elbow from extendRun's
         end-of-pipe rule */
    }
    var from = T.draft.pts[T.draft.pts.length - 1];
    extendRun(G.add(from, vec), G.norm(vec));
    app.setStatus('Offset ' + G.feetInches(L) + ' travel drawn. Click the next leg, or Enter to finish.');
    return true;
  }

  /* ---- component placement ---- */
  var JOINT_KINDS = { gasket: 1, gasketRing: 1, insKit: 1, boltSet: 1 };
  /* The flange face nearest a sheet point, within reach of it on paper: a
     flange, or a fitting with a flanged face of its own. A valve's own faces
     are reached through its mating flanges. */
  function nearestFlange(pg, sp) {
    var best = null, bd = Infinity;
    pg.elements.forEach(function (o) {
      if (o.k !== 'fit' || JOINT_KINDS[o.kind]) return;
      var oc = C.comp(o.kind);
      if (oc.group !== 'Flange' && !oc.flgFace) return;
      var q = G.toSheet(M.resolve(pg, o).p, pg.scale, pg.origin);
      var d = G.dist2(q, sp), reach = A.Symbols.symR(o.size) * 4;
      if (d <= reach && d < bd) { bd = d; best = o; }
    });
    return best;
  }

  function placeFitting(sp) {
    var app = T.app, doc = app.doc, pg = app.page();
    var kind = doc.active.kind;
    var c = C.comp(kind);
    var sn = snap(sp, { skipMid: false });

    if (c.turn || c.branch) {
      var d = null, d2 = null;
      /* Landing on a leg of an existing fitting means that leg's direction is
         the one that matters - a tee dropped on another tee's branch should
         come out along the branch, not along east. */
      if (sn.dir) d = sn.dir.slice();
      else if (sn.el && sn.el.k === 'pipe') d = sn.el.d.slice();
      else d = [1, 0, 0];
      d2 = branchDirFor(d, sn, sp);
      var f = M.makeFit(doc, kind, sn.p, d, d2);
      /* Same rule as branching off a run: a turn or a branch dropped onto an
         existing pipe takes that pipe's size, schedule and spec. This used to
         set the size only, so a tee placed on a header carrying a different
         schedule was filed under the schedule in the top bar. */
      if (sn.el && sn.el.k === 'pipe') M.adoptFromHost(f, sn.el);
      M.add(pg, f);
      app.snapshot(); app.selectOnly(f.id); app.refresh();
      app.setStatus(C.label(kind) + ' placed. Set the branch direction in Properties if needed.');
      return;
    }

    /* A gasket, ring, insulating kit or bolt set goes IN a flanged joint, so
       it lands on the nearest flange face rather than where the pointer
       happened to be - and never gets slid "clear" of the flange it belongs
       to, which the rule below would do to anything dropped on a pipe end. */
    /* A flange set: two flanges face to face at one point on the run, hubs
       out, the gasket between them - and Connection materials opened on the
       joint so the studs and gasket are set in the same go. */
    if (c.set && sn.el && sn.el.k === 'pipe') {
      var sh = sn.el, st = sn.kind === 'end' ? (sn.t === 0 ? 0 : 1) : (sn.t == null ? 0.5 : sn.t);
      var made = [false, true].map(function (rv) {
        var f = M.makeFit(doc, c.set, M.pointOnPipe(sh, st), sh.d);
        f.host = sh.id; f.t = st; f.rev = rv; M.adoptFromHost(f, sh); f.ends = 'BW';
        return M.add(pg, f);
      });
      var gk = M.makeFit(doc, 'gasket', M.pointOnPipe(sh, st), sh.d);
      gk.host = sh.id; gk.t = st; gk.size = sh.size; gk.spec = sh.spec; gk.sched = sh.sched;
      M.add(pg, gk);
      doc.settings.autoGaskets = true;
      app.snapshot(); app.selectOnly(made[0].id); app.refresh();
      app.setStatus('Flanged joint placed: two ' + C.label(c.set).toLowerCase() + 's, gasket between. Set the studs and gasket in Connection materials.');
      if (A.UI && A.UI.connDialog) A.UI.connDialog(pg, made[0]);
      return;
    }
    if (c.set) { app.setStatus('Click on a pipe to place the flange set.'); return; }

    if (JOINT_KINDS[kind]) {
      var jf = nearestFlange(pg, sp);
      if (jf) {
        var jr = M.resolve(pg, jf);
        var g = M.makeFit(doc, kind, jr.p, jr.d);
        if (jf.host) { g.host = jf.host; g.t = jf.t; g.rev = !!jf.rev; }
        g.size = jf.size; g.sched = jf.sched; g.spec = jf.spec;
        var dup = pg.elements.filter(function (o) {
          return o.k === 'fit' && o.kind === kind && G.len(G.sub(M.resolve(pg, o).p, jr.p)) < 0.05;
        })[0];
        if (dup) { app.selectOnly(dup.id); app.refresh(); app.setStatus('That joint already has a ' + C.label(kind).toLowerCase() + '.'); return; }
        M.add(pg, g);
        app.snapshot(); app.selectOnly(g.id); app.refresh();
        app.setStatus(C.label(kind) + ' set in the joint at the ' + jf.size + '" ' + C.label(jf.kind).toLowerCase() +
                      '. Right-click the flange for Connection materials to set the studs and gasket.');
        return;
      }
    }

    /* inline component: ride on the pipe it was dropped on */
    if (sn.el && sn.el.k === 'pipe') {
      var host = sn.el;
      var t = sn.kind === 'end' ? (sn.t === 0 ? 0 : 1) : (sn.t == null ? 0.5 : sn.t);
      var e = M.makeFit(doc, kind, sn.p, host.d);
      e.host = host.id; e.t = t;
      e.size = host.size; e.sched = host.sched; e.spec = host.spec;
      e.rev = (t === 0);

      /* CLEAR OF WHAT IS ALREADY THERE. A pipe end is where the elbow's
         vertex is, so a flange dropped on it landed on top of the elbow -
         and a second flange dropped beside a valve landed on the valve. The
         component is moved along the run past whatever sits at that end:
         the elbow's take-out, or the width of the inline component already
         there. It still rides the pipe at a t, so it still follows the run. */
      var atEnd = (t === 0 || t === 1);
      if (atEnd && host.len > 0) {
        var endPt = t === 0 ? M.pipeStart(host) : M.pipeEnd(host);
        var clear = 0;
        pg.elements.forEach(function (o) {
          if (o.k !== 'fit' || o === e) return;
          var oc = C.comp(o.kind);
          if (oc.turn || oc.branch) {
            if (G.eq3(M.resolve(pg, o).p, endPt, 0.01)) clear = Math.max(clear, A.Bom ? A.Bom.fitTakeout(o, o.size) : C.takeout(o.kind, o.size, o.size2, o.ends));
          } else if (o.host === host.id && o.t != null && Math.abs(o.t - t) < 0.001) {
            clear = Math.max(clear, 2 * A.Symbols.symR(o.size) * 1.9 / (pg.scale || 1));
          }
        });
        if (clear > 0) {
          var dt = Math.min(0.45, clear / host.len);
          e.t = t === 0 ? dt : 1 - dt;
        }
      }

      /* Face the flow. A valve, a reducer or a cap placed on a run with its
         flow arrowed comes out pointing the way the product goes, instead of
         the way the pipe happened to be drawn. No flow set: the old rule,
         which faces the pipe end it was dropped on. */
      if (host.flow) e.rev = host.flow < 0;

      M.add(pg, e);
      /* A flanged valve brings its mating flanges. */
      var mates = [];
      if (C.isValveLike(kind) && e.ends === 'FLG' && doc.settings.autoValveFlanges !== false) mates = M.addMates(doc, pg, e);
      app.snapshot(); app.selectOnly(e.id); app.refresh();
      app.setStatus(C.label(kind) + ' attached at ' + (atEnd ? 'the pipe end' : 'the run') +
                    (e.t !== t ? ', moved clear of what was already there' : '') +
                    (mates.length ? ', with ' + mates.length + ' mating flange' + (mates.length === 1 ? '' : 's') + ' - they move and delete with the valve' : '') + '.');
      return;
    }

    /* A leg of a fitting - a tee's branch, an elbow's outlet - has no pipe on
       it yet, so there is nothing to host on. Sit on the port and take its
       direction, which is what a flange on a tee branch actually is. */
    if (sn.dir) {
      var onPort = M.makeFit(doc, kind, sn.p, sn.dir);
      if (sn.el && sn.el.size) onPort.size = sn.el.size;
      M.add(pg, onPort);
      app.snapshot(); app.selectOnly(onPort.id); app.refresh();
      app.setStatus(C.label(kind) + ' on the ' + G.dirLabel(sn.dir) + ' leg of the ' +
                    C.label(sn.el ? sn.el.kind : '') + '.');
      return;
    }

    /* free placement, oriented east until the user says otherwise */
    var free = M.makeFit(doc, kind, sn.p, [1, 0, 0]);
    M.add(pg, free);
    app.snapshot(); app.selectOnly(free.id); app.refresh();
    app.setStatus(C.label(kind) + ' placed off-pipe. Pick a direction in Properties.');
  }

  /* Which way should a branch point, given where the cursor is? */
  function branchDirFor(runDir, sn, sp) {
    var app = T.app, doc = app.doc, pg = app.page();
    var sc = pg.scale, or = pg.origin;
    var base = G.toSheet(sn.p, sc, or);
    var want = G.sub2(sp, base);
    if (G.len2(want) < 1) want = [0, -1];
    var list = G.dirs(doc.settings.allow45).filter(function (d) {
      return Math.abs(G.dot(d.v, runDir)) < 0.5;      /* not along the run */
    });
    var best = null;
    list.forEach(function (d) {
      var pv = G.norm2(G.proj(d.v));
      var score = G.dot2(pv, G.norm2(want));
      if (!best || score > best.score) best = { score: score, v: d.v };
    });
    return best ? best.v.slice() : [0, 0, 1];
  }

  function placeOlet(sp) {
    var app = T.app, doc = app.doc, pg = app.page();
    var sc = pg.scale, or = pg.origin;
    var h = M.hitPipe(pg, sp, sc, or, 26 / (app.view.s || 1));
    if (!h) { app.setStatus('Click on a pipe to set the branch point.'); return; }
    var p3 = M.pointOnPipe(h.pipe, h.t);
    var d = branchDirFor(h.pipe.d, { p: p3 }, sp);
    var o = M.makeOlet(doc, doc.active.olet, h.pipe.id, h.t, d);
    o.sched = h.pipe.sched; o.spec = h.pipe.spec;
    M.add(pg, o);
    app.snapshot(); app.selectOnly(o.id); app.refresh();
    app.setStatus(C.label(doc.active.olet) + ' ' + doc.active.size2 + '" on ' + h.pipe.size + '" run. R cycles the direction.');
  }

  function placeSupport(sp) {
    var app = T.app, doc = app.doc, pg = app.page();
    var sc = pg.scale, or = pg.origin;
    var h = M.hitPipe(pg, sp, sc, or, 26 / (app.view.s || 1));
    if (!h) { app.setStatus('Click on a pipe where the support goes.'); return; }
    var e = M.makeSupport(doc, doc.active.support, h.pipe.id, h.t);
    M.add(pg, e);
    app.snapshot(); app.selectOnly(e.id); app.refresh();
    app.setStatus(C.label(e.kind) + ' ' + e.tag + ' at ' +
                  G.feetInches(h.t * h.pipe.len) + ' along the run.');
  }

  /* A field weld goes on a joint, never mid-pipe, so the click snaps to the
     nearest one. Clicking a field weld that is already there takes it away,
     which is what someone re-cutting the spool breakdown wants. */
  function placeFieldWeld(sp) {
    var app = T.app, doc = app.doc, pg = app.page();
    var sc = pg.scale, or = pg.origin, tl = 26 / (app.view.s || 1);

    var hit = null;
    pg.elements.forEach(function (e) {
      if (e.k !== 'fw') return;
      if (G.dist2(G.toSheet(e.p, sc, or), sp) < tl) hit = e;
    });
    if (hit) {
      M.remove(pg, hit.id);
      app.snapshot(); app.refresh();
      app.setStatus('Field weld removed. Renumber the spools to take it into account.');
      return;
    }

    var best = null;
    M.weldPoints(pg).forEach(function (w) {
      var d = G.dist2(G.toSheet(w.p, sc, or), sp);
      if (d < tl && (!best || d < best.d)) best = { p: w.p, d: d };
    });
    if (!best) { app.setStatus('Click a joint. Field welds go where two pieces meet, not mid-pipe.'); return; }

    M.add(pg, M.makeFieldWeld(doc, best.p));
    var n = M.numberSpools(doc);
    app.snapshot(); app.refresh();
    app.setStatus('Field weld set. ' + n + ' spool' + (n === 1 ? '' : 's') + ' on this drawing.');
  }

  /* ---- callouts ---- */
  /* Tool name to callout kind, and the colour each one previews in. The
     flange bubble is the green hexagon the host's PDF redline draws, so a
     drawing marked up there and one marked up here read the same. */
  var CALL_KIND = { weld: 'weld', mat: 'material', flg: 'flange' };
  var CALL_NAME = { weld: 'weld', material: 'material', flange: 'flange' };
  var CALL_INK = { weld: '#d0021b', material: '#0b57d0', flange: '#188a4d' };

  /* Unit normal to a run on the paper, the up-the-sheet one. */
  function leadNormal(dir2) {
    var n = G.norm2(G.perp2(G.norm2(dir2)));
    return n[1] > 0 ? [-n[0], -n[1]] : n;
  }
  /* The point on the square-off line nearest to `p`, kept clear of the bubble. */
  function squareAt(tip, n, p, minD) {
    var d = G.dot2(G.sub2(p, tip), n);
    var m = minD || (T.app.doc.settings.calloutR || 24) + 14;
    if (Math.abs(d) < m) d = d < 0 ? -m : m;
    return { d: d, c: [tip[0] + n[0] * d, tip[1] + n[1] * d] };
  }

  function calloutClick(sp, kind) {
    var app = T.app, doc = app.doc, pg = app.page();
    if (!T.pending) {
      /* first click marks what we are pointing at */
      var sc = pg.scale, or = pg.origin, tl = 22 / (app.view.s || 1);
      var tip = sp.slice();
      var best = null;
      /* On a map the metal is on the source sheet. */
      var geo = M.mapSource(doc, pg) || pg;
      M.weldPoints(geo).forEach(function (w) {
        var q = G.toSheet(w.p, sc, or);
        var d = G.dist2(q, sp);
        if (d < tl && (!best || d < best.d)) best = { q: q, d: d };
      });
      if (best) tip = best.q;
      else {
        var h = M.hitPipe(geo, sp, sc, or, tl);
        if (h) tip = h.p;
      }
      /* The run at the tip, so the bubble can come off it square. */
      var rd = M.runDirAt(geo, tip);
      T.pending = { kind: kind, tip: tip, n: rd ? leadNormal(rd) : null };
      app.setStatus('Now click where the ' + CALL_NAME[kind] + ' bubble should sit - it comes off square to the pipe. Hold Shift to put it anywhere.');
      return;
    }
    var at = sp, lead = null;
    if (T.pending.n && !T.shiftDown) {
      var sq = squareAt(T.pending.tip, T.pending.n, sp);
      at = sq.c; lead = { n: T.pending.n, d: sq.d };
    }
    var e = M.makeCallout(doc, T.pending.kind, at, T.pending.tip);
    if (lead) e.lead = lead;
    M.add(pg, e);
    T.pending = null;
    clearOverlay();
    app.snapshot(); app.selectOnly(e.id); app.refresh();
    app.editCallout(e);
  }

  /* ---- select and move ---- */
  function elementAt(evt) {
    var n = evt.target;
    while (n && n !== T.app.svg) {
      if (n.getAttribute && n.getAttribute('data-id')) {
        var t = evt.target.getAttribute ? evt.target : null;
        return {
          id: n.getAttribute('data-id'), k: n.getAttribute('data-k'),
          tip: !!(t && t.getAttribute('data-tip') === '1'),
          grip: t && t.getAttribute('data-grip'),
          lbl: t && t.getAttribute('data-lbl')
        };
      }
      n = n.parentNode;
    }
    return null;
  }

  function beginDrag(hit, sp) {
    var pg = T.app.page();
    var e = M.byId(pg, hit.id);
    if (!e) return;
    T.drag = { el: e, start: sp, moved: false, tip: hit.tip, lbl: hit.lbl, grip: hit.grip,
               orig: JSON.parse(JSON.stringify(e)),
               mates: pg.elements.filter(function (o) { return o.mate === e.id; }).map(function (o) { return { el: o, t: o.t }; }) };
    /* An end grip on a pipe: record what rides on it and what lies beyond
       that end, so every move of the drag is applied from where it began. */
    if (e.k === 'pipe' && (hit.grip === 's' || hit.grip === 'e')) {
      var which = hit.grip === 's' ? 'start' : 'end';
      T.drag.pipeGrip = {
        which: which,
        cap: M.captureBeyond(pg, e, which),
        hosted: pg.elements.filter(function (o) {
          return (o.k === 'fit' || o.k === 'olet' || o.k === 'sup') && o.host === e.id;
        }).map(function (o) { return { id: o.id, t: o.t == null ? 0.5 : o.t }; })
      };
    }
  }

  function applyDrag(sp, evt) {
    var app = T.app, pg = app.page(), sc = pg.scale, or = pg.origin;
    var d = T.drag, e = d.el;
    var delta = G.sub2(sp, d.start);
    if (Math.abs(delta[0]) + Math.abs(delta[1]) > 2) d.moved = true;
    if (!d.moved) return;

    if (d.table) {
      var tb = pg.map.tbl = pg.map.tbl || {};
      var I = R.LAYOUT.inner;
      if (d.grip) {
        tb.w = Math.max(240, Math.min(I.w - 10, d.orig.w + delta[0]));
        tb.h = Math.max(80, d.orig.h + delta[1]);
      } else {
        tb.x = Math.max(I.x, Math.min(I.r - 60, d.orig.x + delta[0]));
        tb.y = Math.max(I.y, Math.min(I.b - 40, d.orig.y + delta[1]));
        if (tb.w == null) tb.w = d.orig.w;
      }
      app.refresh();
      return;
    }

    /* A label moves on its own without disturbing the thing it labels - the
       dimension is still the dimension of that pipe, it is just written
       somewhere the reader can see it. */
    if (d.lbl) {
      var base = (d.orig.lbl && d.orig.lbl[d.lbl]) || [0, 0];
      e.lbl = e.lbl || {};
      e.lbl[d.lbl] = [base[0] + delta[0], base[1] + delta[1]];
      app.refresh();
      return;
    }

    if (d.pipeGrip) {
      var pgp = d.pipeGrip, o = d.orig;
      if (pgp.cap.loop && !pgp.warned) {
        pgp.warned = true;
        app.setStatus('This leg closes a loop - stretching it would tear the run. Use Set length on the right-click menu instead.');
        return;
      }
      if (pgp.cap.loop) return;
      var pd = G.proj(o.d), unit = G.len2(pd) * sc;
      var along = unit > 0.001 ? G.dot2(delta, G.norm2(pd)) / unit : 0;
      var nl = Math.max(1, Math.round(pgp.which === 'end' ? o.len + along : o.len - along));
      M.resizePipe(pg, e, o, pgp.which, nl, pgp.cap, pgp.hosted);
      app.refresh();
      clearOverlay();
      var tipPt = G.toSheet(pgp.which === 'end' ? M.pipeEnd(e) : M.pipeStart(e), sc, or);
      ghostText(G.feetInches(nl), [tipPt[0], tipPt[1] - 18]);
      app.setStatus('Leg ' + G.feetInches(nl) + (pgp.cap.list.length ? ' - everything beyond this end moves with it.' : '.') + ' Let go to keep it.');
      return;
    }

    if (e.k === 'call') {
      if (d.tip) {
        e.t = G.add2(d.orig.t, delta);
        /* A tip moved by hand is pointing somewhere new; the old square-off
           line means nothing there. */
        if (!e.key) { delete e.lead; delete e.free; }
      } else if (d.orig.lead && d.orig.lead.n && !evt.shiftKey) {
        /* The bubble goes where the pointer goes, and SNAPS onto the square
           line off the weld when it comes near it. It used to be held to that
           line outright, so dragging across it - which for half the bubbles
           on a sheet is the natural direction - barely moved them, and they
           read as stuck. */
        var n0 = d.orig.lead.n, want = G.add2(d.orig.c, delta);
        var r0 = A.Callouts.layout(e, app.doc.settings.calloutR).r;
        var sq = squareAt(e.t, n0, want, r0 + 10);
        if (G.dist2(want, sq.c) <= 40) {
          e.lead = { n: n0, d: sq.d }; e.c = sq.c;
          delete e.free; delete e.off;
          app.setStatus('Square to the pipe (90\u00b0). Pull away from the line to put it anywhere.');
        } else {
          e.c = want;
          e.lead = { n: n0, d: (e.lead && e.lead.d) || sq.d };
          if (e.key) { e.free = true; e.off = G.sub2(e.c, e.t); }
          app.setStatus('Free placement. Bring it back near the 90\u00b0 line and it snaps square again.');
        }
      } else {
        e.c = G.add2(d.orig.c, delta);
        /* Free placement: a map bubble remembers where it was put, relative to
           its weld, so it still follows the drawing. */
        if (e.key) { e.free = true; e.off = G.sub2(e.c, e.t); }
        else if (evt.shiftKey) delete e.lead;
      }
      app.refresh(); return;
    }
    if (e.k === 'item') {
      /* The arrow stays on its item (the drawing owns that); the balloon goes
         where it is put and remembers it relative to the item, so it still
         follows when the piping moves. */
      e.c = G.add2(d.orig.c, delta);
      e.free = true; e.off = G.sub2(e.c, e.t);
      app.refresh(); return;
    }
    if (e.k === 'hl') {
      e.pts = (d.orig.pts || []).map(function (q) { return G.add2(q, delta); });
      app.refresh(); return;
    }
    if (e.k === 'meas') {
      e.pts = (d.orig.pts || []).map(function (q, i) {
        return !d.grip || d.grip === (i ? 'b' : 'a') ? measSnap(d.grip ? d.orig.pts[1 - i] : null, G.add2(q, delta), evt) : q.slice();
      });
      app.refresh(); return;
    }
    if (e.k === 'cloud') {
      if (d.grip === 'se') {
        /* Held to a minimum rather than allowed to invert: a cloud dragged
           through its own corner would come out with a negative size and draw
           its scallops inside out. */
        e.w = Math.max(40, d.orig.w + delta[0]);
        e.h = Math.max(40, d.orig.h + delta[1]);
      } else {
        e.p = G.add2(d.orig.p, delta);
      }
      app.refresh(); return;
    }
    if (e.k === 'note' || e.k === 'revtri' || e.k === 'stamp') { e.p = G.add2(d.orig.p, delta); app.refresh(); return; }

    /* 3D elements: move on the ground plane, or vertically with Shift */
    var g = app.doc.settings.grid || 6;
    var move;
    if (evt.shiftKey) {
      var dz = -delta[1] / sc;
      move = [0, 0, Math.round(dz / g) * g];
    } else {
      var m0 = G.unproj([0, 0], 0);
      var m1 = G.unproj([delta[0] / sc, delta[1] / sc], 0);
      move = G.sub(m1, m0);
      move = [Math.round(move[0] / g) * g, Math.round(move[1] / g) * g, 0];
    }
    if (e.k === 'pipe') { e.p = G.add(d.orig.p, move); }
    else if (e.k === 'cont') { e.p = G.add(d.orig.p, move); }
    else if (e.k === 'fit' && !e.host) { e.p = G.add(d.orig.p, move); }
    else if ((e.k === 'fit' || e.k === 'olet' || e.k === 'sup') && e.host) {
      /* slide along the host */
      var host = M.byId(pg, e.host);
      if (host) {
        var pv = G.norm2(G.proj(host.d));
        var along = G.dot2(delta, pv) / (host.len * sc || 1);
        e.t = Math.max(0, Math.min(1, d.orig.t + along));
        (d.mates || []).forEach(function (m) { m.el.t = Math.max(0, Math.min(1, m.t + (e.t - d.orig.t))); });
      }
    }
    app.refresh();
  }

  /* ---- events ---- */
  function onDown(evt) {
    var app = T.app;
    if (T.pinch) return;
    T.shiftDown = !!evt.shiftKey;
    /* Right-click ends the run - the hand is on the mouse, and reaching for
       Esc or Enter with the other one is the thing people asked not to do.
       The same click with a callout half placed cancels it. */
    if (evt.button === 2 && T.draft) { finishRun(); evt.preventDefault(); return; }
    if (evt.button === 2 && T.pending) { T.pending = null; clearOverlay(); app.setStatus('Callout cancelled.'); return; }
    if (evt.button === 1 || evt.button === 2 || T.spaceDown || T.tool === 'pan') {
      T.pan = { x: evt.clientX, y: evt.clientY, tx: app.view.tx, ty: app.view.ty };
      /* The right button does two jobs: dragged, it pans; clicked and let go
         where it went down, it opens the menu for whatever is under it. What
         was under it is read now, before the pan can move the sheet. */
      if (evt.button === 2) T.pan.rc = { hit: elementAt(evt), sp: sheetPt(evt), moved: false };
      evt.preventDefault();
      return;
    }
    if (evt.button !== 0) return;
    /* A fill-in cell of a map table: type straight into it. */
    var cell = evt.target && evt.target.getAttribute && evt.target.getAttribute('data-cell');
    if (cell) {
      var cp = cell.split('|');
      evt.preventDefault();
      app.editCell(cp[0], cp[1]);
      return;
    }
    var sp = sheetPt(evt);

    /* A map is marked up, not drawn on. The pipe goes on the drawing sheet
       and the map follows it; a pipe drawn here would be a pipe on a sheet
       whose geometry is somebody else's. */
    var curPg = app.page();
    if (curPg.spool && ['pipe', 'fit', 'olet', 'sup', 'fw', 'cont', 'weld', 'mat', 'flg'].indexOf(T.tool) >= 0) {
      app.setStatus('This is spool sheet ' + curPg.spool.tag + '. It follows sheet ' + M.pageNumber(app.doc, curPg.spool.of) +
                    ' - change the piping there. Notes, clouds, stamps and highlights go here.');
      return;
    }
    if ((curPg.pkg || curPg.index) && ['pipe', 'fit', 'olet', 'sup', 'fw', 'cont', 'weld', 'mat', 'flg'].indexOf(T.tool) >= 0) {
      app.setStatus('This is a test package cover sheet. It fills itself from the package\u2019s drawings; notes, clouds and stamps go here.');
      return;
    }
    if (curPg.map && ['pipe', 'fit', 'olet', 'sup', 'fw', 'cont'].indexOf(T.tool) >= 0) {
      app.setStatus('This is a ' + M.MAP_KINDS[curPg.map.kind].label.toLowerCase() + '. Draw on sheet ' +
                    M.pageNumber(app.doc, curPg.map.of) + ' and the map follows. Bubbles, notes, clouds and highlights go here.');
      return;
    }

    /* The map's table: its header moves it, its corner sizes it, whatever
       tool is in hand - it is furniture, and the callout tools are the ones
       people have selected on a map. */
    if (curPg.map && T.tool !== 'pan') {
      var tHit = elementAt(evt);
      if (tHit && tHit.id === '__maptable') {
        var B0 = R.mapTableBox(curPg, R.LAYOUT.titleY - 15);
        T.drag = { table: true, grip: tHit.grip, start: sp, moved: false, el: null,
                   orig: { x: B0.x, y: B0.y, w: B0.w, h: B0.h } };
        app.setStatus(tHit.grip ? 'Sizing the table. Make it shorter and the rows wrap into another block beside it.'
                                : 'Moving the table. Put it wherever it is clear of the piping.');
        evt.preventDefault();
        return;
      }
    }

    switch (T.tool) {
      case 'pipe': {
        var sn = T.draft ? snapEnd(T.draft.pts[T.draft.pts.length - 1], sp) : snap(sp);
        if (!T.draft) startRun(sn, sp);
        else extendRun(sn.p, sn.dir);
        break;
      }
      case 'fit': placeFitting(sp); break;
      case 'olet': placeOlet(sp); break;
      case 'sup': placeSupport(sp); break;
      case 'fw': placeFieldWeld(sp); break;
      case 'weld':
      case 'mat':
      case 'flg': {
        /* A bubble already on the sheet takes priority over placing a new one -
           unless we are mid-placement, waiting for the circle. Without this the
           only way to fix one dropped in the wrong spot is to know you must
           switch tools first, and what people actually do is place another. */
        if (!T.pending) {
          var onCall = elementAt(evt);
          if (onCall && onCall.k === 'call') {
            app.selectOnly(onCall.id);
            beginDrag(onCall, sp);
            app.refresh();
            app.setStatus(onCall.tip
              ? 'Moving the arrow point. Let go over the weld it should point at.'
              : 'Moving the bubble. Double-click it to change the number.');
            break;
          }
        }
        calloutClick(sp, CALL_KIND[T.tool]);
        break;
      }
      case 'hl': {
        /* Always a new stroke, never a grab. A highlighter is used over the
           top of what is already highlighted, so treating a press on an
           existing one as "move it" would make the second pass impossible.
           Moving and deleting are what the select tool is for. */
        var hl = M.add(app.page(), M.makeHighlight(app.doc, sp));
        T.hlDraft = hl;
        app.clearSelection();
        app.refresh();
        break;
      }
      case 'cloud': {
        /* An existing cloud takes priority, so one drawn round the wrong area
           can be grabbed and moved instead of drawn over. */
        var onCloud = elementAt(evt);
        if (onCloud && onCloud.k === 'cloud') {
          app.selectOnly(onCloud.id);
          beginDrag(onCloud, sp);
          app.refresh();
          app.setStatus(onCloud.grip
            ? 'Resizing the cloud.'
            : 'Moving the cloud. Double-click it to change the rev.');
          break;
        }
        T.cloudDraft = { a: sp.slice() };
        break;
      }
      case 'revtri': {
        /* A triangle already on the sheet takes priority, same as a bubble -
           what people do with one dropped in the wrong place is drop another. */
        var onTri = elementAt(evt);
        if (onTri && onTri.k === 'revtri') {
          app.selectOnly(onTri.id);
          beginDrag(onTri, sp);
          app.refresh();
          app.setStatus('Moving the triangle. Double-click it to change the rev.');
          break;
        }
        var tri = M.add(app.page(), M.makeRevTri(app.doc, sp));
        app.snapshot(); app.selectOnly(tri.id); app.refresh();
        app.setStatus('Rev ' + tri.text + ' marked. Double-click to change it.');
        break;
      }
      case 'meas': {
        var onMs = elementAt(evt);
        if (onMs && onMs.k === 'meas') {
          app.selectOnly(onMs.id); beginDrag(onMs, sp); app.refresh();
          app.setStatus(onMs.grip ? 'Moving that end.' : 'Moving the measurement.');
          break;
        }
        T.measDraft = { a: sp.slice() };
        break;
      }
      case 'cal': {
        var cpg = app.page();
        if (cpg.map || cpg.spool || cpg.pkg || cpg.index) {
          app.setStatus(cpg.map ? 'Calibrate on the print\u2019s own sheet - this map follows it.' : 'Calibrate an imported print, not this sheet.');
          break;
        }
        /* Second click of a two-click pick: the first point is armed and
           waiting; this press is the other end (finished on release). */
        if (T.calDraft && T.calDraft.armed) { T.calDraft.second = true; break; }
        T.calDraft = { a: sp.slice() };
        break;
      }
      case 'stamp': {
        var onSt = elementAt(evt);
        if (onSt && onSt.k === 'stamp') {
          app.selectOnly(onSt.id); beginDrag(onSt, sp); app.refresh();
          app.setStatus('Moving the stamp. Double-click it to fill it in.');
          break;
        }
        var stp = M.add(app.page(), M.makeStamp(app.doc, sp));
        app.snapshot(); app.selectOnly(stp.id); app.refresh();
        app.editStamp(stp);
        break;
      }
      case 'note': {
        var n = M.add(app.page(), { k: 'note', p: sp, text: 'NOTE', size: 14 });
        app.snapshot(); app.selectOnly(n.id); app.refresh(); app.editNote(n);
        break;
      }
      case 'cont': {
        var s2 = snap(sp, { skipMid: true });
        var dir = s2.el && s2.el.k === 'pipe' ? (s2.t === 0 ? G.mul(s2.el.d, -1) : s2.el.d) : [1, 0, 0];
        var to = M.continueOnNewSheet(app.doc, s2.p, dir, null, s2.el && s2.el.k === 'pipe' ? s2.el : null);
        app.setTool('pipe');
        app.snapshot(); app.refresh(); app.rebuildSheets(); app.fitView();
        if (A.UI && A.UI.props) A.UI.props();
        app.setStatus('Sheet ' + M.pageNumber(app.doc, to.id) + ' added. Click where the run should start on it - the CONTINUED FROM mark follows the first leg.');
        break;
      }
      case 'lasso': {
        T.boxDraft = { a: sp.slice() };
        break;
      }
      default: {
        var hit = elementAt(evt);
        if (hit) {
          if (evt.shiftKey) app.toggleSelect(hit.id);
          else if (!app.selection[hit.id]) app.selectOnly(hit.id);
          beginDrag(hit, sp);
        } else if (evt.shiftKey || T.tool === 'lasso') {
          /* Shift and drag on empty paper, or the Lasso tool anywhere: a box,
             and everything inside it is selected when the button comes up. */
          T.boxDraft = { a: sp.slice() };
        } else {
          /* Empty paper under the Select tool: a drag GRABS THE SHEET and a
             click clears the selection. Pan was on the right button, the
             middle button, Space and the H tool, and the first question asked
             about the program was still "how do I move around" - because the
             thing a person tries first is dragging the paper with the mouse
             they have in their hand. */
          app.clearSelection();
          app.refresh();
          T.pan = { x: evt.clientX, y: evt.clientY, tx: app.view.tx, ty: app.view.ty, grab: true };
          app.svg.style.cursor = 'grabbing';
        }
      }
    }
  }

  function onMove(evt) {
    var app = T.app;
    if (T.pinch) return;
    if (T.pan) {
      if (T.pan.rc && !T.pan.rc.moved) {
        if (Math.abs(evt.clientX - T.pan.x) + Math.abs(evt.clientY - T.pan.y) < 5) return;
        T.pan.rc.moved = true;
      }
      app.view.tx = T.pan.tx + (evt.clientX - T.pan.x);
      app.view.ty = T.pan.ty + (evt.clientY - T.pan.y);
      app.applyView();
      return;
    }
    /* Only the sheet has a position to show. Over the side panel or the bars
       the readout used to keep changing - which, before the readouts had
       fixed widths, made the end of the status bar jitter - and the preview
       followed a pointer that was not on the drawing. A drag that runs off
       the sheet still follows the pointer. */
    var onSheet = evt.target === app.svg || (app.svg && app.svg.contains(evt.target));
    if (!onSheet && !T.drag) { hideLoupe(); return; }

    var sp = sheetPt(evt);
    app.setCoords(sp);
    if ((T.tool === 'cal' || T.tool === 'meas') && !T.drag && onSheet) showLoupe(evt, sp); else hideLoupe();

    if (T.drag) { applyDrag(sp, evt); return; }

    clearOverlay();

    if (T.hlDraft) {
      var pts = T.hlDraft.pts, last = pts[pts.length - 1];
      /* One point every few sheet units. Recording every pointer event stores
         a thousand coordinates for one stroke, all of them inside the width of
         the line they draw, and every one of them is saved and re-rendered. */
      if (G.dist2(last, sp) >= 4) { pts.push(sp.slice()); app.refresh(); }
      return;
    }

    if (T.cloudDraft) { cloudGhost(T.cloudDraft.a, sp); return; }
    if (T.measDraft) { measGhost(T.measDraft.a, measSnap(T.measDraft.a, sp, evt)); return; }
    if (T.calDraft) { calGhost(T.calDraft.a, measSnap(T.calDraft.a, sp, evt)); return; }
    if (T.boxDraft) { boxGhost(T.boxDraft.a, sp); return; }

    if (T.tool === 'pipe') {
      if (T.draft) {
        var from = T.draft.pts[T.draft.pts.length - 1];
        var s = snapEnd(from, sp);
        T.previewDir = s.dir;
        T.previewLen = s.len;
        var pg = app.page();
        var a = G.toSheet(from, pg.scale, pg.origin);
        var b = G.toSheet(s.p, pg.scale, pg.origin);
        ghostLine(a, b);
        marker(b, s.exact ? '#00c2a8' : '#ff9500');
        var mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 16];
        ghostText(G.feetInches(s.len) + '  ' + G.dirLabel(s.dir), mid);
        app.setLengthHint(G.feetInches(s.len), G.dirLabel(s.dir));
      } else {
        var sn = snap(sp);
        marker(sn.sheet, sn.kind === 'grid' ? '#7f8c99' : '#00c2a8');
        snapLabel(sn, sn.sheet);
      }
    } else if (T.tool === 'fit' || T.tool === 'olet' || T.tool === 'sup') {
      var sn2 = (T.tool === 'olet' || T.tool === 'sup')
        ? (function () {
            var pg2 = app.page();
            var h = M.hitPipe(pg2, sp, pg2.scale, pg2.origin, 26 / (app.view.s || 1));
            return h ? { sheet: h.p, kind: 'onpipe' } : null;
          })()
        : snap(sp);
      if (sn2) {
        if (T.tool === 'fit' && sn2.kind !== 'grid') ghostFit(sn2);
        marker(sn2.sheet, sn2.kind === 'grid' ? '#7f8c99' : '#00c2a8');
        snapLabel(sn2, sn2.sheet);
      }
    } else if (T.pending) {
      var pen = T.pending;
      var to = (pen.n && !evt.shiftKey) ? squareAt(pen.tip, pen.n, sp).c : sp;
      ghostLine(pen.tip, to, CALL_INK[pen.kind]);
      marker(pen.tip, CALL_INK[pen.kind], 5);
    }
  }

  function onUp(evt) {
    if (T.pan) {
      if (T.pan.grab) T.app.svg.style.cursor = T.spaceDown ? 'grab' : '';
      var rc = T.pan.rc;
      T.pan = null;
      if (rc && !rc.moved && A.UI.itemMenu) A.UI.itemMenu(rc.hit, rc.sp, evt.clientX, evt.clientY);
      return;
    }
    if (T.hlDraft) {
      var hl = T.hlDraft;
      T.hlDraft = null;
      // A click is not a stroke. Leaving a one-point highlight behind would
      // put an invisible element on the sheet that still has to be selected
      // and deleted by hand.
      if ((hl.pts || []).length < 2) { M.remove(T.app.page(), hl.id); T.app.refresh(); return; }
      T.app.snapshot();
      T.app.refresh();
      T.app.setStatus('Highlighted. Pick the select tool to move or delete it.');
      return;
    }
    if (T.boxDraft) {
      var bd = T.boxDraft; T.boxDraft = null; clearOverlay();
      bd.b = sheetPt(evt);
      finishBox(bd);
      return;
    }
    if (T.measDraft) {
      var appM = T.app, ma = T.measDraft.a, mb = measSnap(ma, sheetPt(evt), evt);
      T.measDraft = null; clearOverlay();
      if (Math.hypot(mb[0] - ma[0], mb[1] - ma[1]) < 6) { appM.setStatus('Drag from one end of what you are measuring to the other.'); return; }
      var ms = M.add(appM.page(), M.makeMeas(appM.doc, ma, mb));
      appM.snapshot(); appM.selectOnly(ms.id); appM.refresh();
      appM.setStatus('Measured ' + G.feetInches(M.measLen(appM.page(), ms)) + (appM.page().cal ? '.' : ' at the drawing scale. On an imported print, measure something you know and type its real length in Properties to calibrate.'));
      return;
    }
    if (T.calDraft) {
      var cd = T.calDraft, appC = T.app, ca = cd.a, cb = measSnap(ca, sheetPt(evt), evt);
      var near = Math.hypot(cb[0] - ca[0], cb[1] - ca[1]) * appC.view.s < 5;   /* under 5 screen px: a click */
      /* A click (no drag) sets the first point and waits for the second, so
         the view can be panned and zoomed in between. A drag does both ends
         at once. */
      if (!cd.armed) {
        if (near) {
          cd.armed = true;
          calGhost(ca, ca);
          appC.setStatus('First point set. Pan or zoom if you need to, then click the other end of the leg. Esc cancels.');
          return;
        }
      } else {
        if (!cd.second) return;
        cd.second = false;
        if (near) { appC.setStatus('That is the first point again. Click the other end of the leg.'); return; }
      }
      T.calDraft = null; hideLoupe();
      calGhost(ca, cb, true);
      if (A.UI.calDialog) A.UI.calDialog(ca, cb);
      return;
    }
    if (T.cloudDraft) {
      var app0 = T.app, a = T.cloudDraft.a, b = sheetPt(evt);
      T.cloudDraft = null;
      clearOverlay();
      var w = Math.abs(b[0] - a[0]), h = Math.abs(b[1] - a[1]);
      /* A click rather than a drag still gets a cloud, sized to something you
         can see and then resize, instead of nothing happening. */
      if (w < 20 || h < 20) { w = 200; h = 140; a = [a[0] - w / 2, a[1] - h / 2]; }
      else { a = [Math.min(a[0], b[0]), Math.min(a[1], b[1])]; }
      var cl = M.add(app0.page(), M.makeCloud(app0.doc, a, w, h));
      app0.snapshot(); app0.selectOnly(cl.id); app0.refresh();
      app0.setStatus('Rev ' + cl.text + ' clouded. Drag the corner to resize it.');
      return;
    }
    if (T.drag) {
      if (T.drag.moved) T.app.snapshot();
      T.drag = null;
      T.app.refresh();
    }
  }

  function onDblClick(evt) {
    var app = T.app;
    if (T.tool === 'pipe' && T.draft) { finishRun(); return; }
    var hit = elementAt(evt);
    if (!hit) return;
    var e = M.byId(app.page(), hit.id);
    if (!e) return;
    if (e.k === 'call') app.editCallout(e);
    else if (e.k === 'note') app.editNote(e);
    else if (e.k === 'revtri' || e.k === 'cloud') app.editRevTri(e);
    else if (e.k === 'stamp') app.editStamp(e);
    else app.focusProperties();
  }

  function onWheel(evt) {
    evt.preventDefault();
    var app = T.app;
    var rect = app.svg.getBoundingClientRect();
    var cx = evt.clientX - rect.left, cy = evt.clientY - rect.top;
    var f = Math.pow(1.0018, -evt.deltaY);
    var ns = Math.max(0.08, Math.min(12, app.view.s * f));
    var k = ns / app.view.s;
    app.view.tx = cx - (cx - app.view.tx) * k;
    app.view.ty = cy - (cy - app.view.ty) * k;
    app.view.s = ns;
    app.applyView();
  }

  /* Embedded, these handlers are on WINDOW and the host page outlives the
     editor being on screen: go back to the item and the drawing board is
     display:none, but every keystroke still arrives here. Without this, V, P,
     C, Delete and Ctrl+Z typed anywhere in the host drive a drawing nobody is
     looking at - and Delete on a hidden sheet removes elements silently, which
     is a lost drawing reported as "it just changed on its own".

     offsetParent is null for a display:none subtree, which is exactly the
     question being asked. Standalone, rootEl is <body> and this is never true. */
  function hidden() {
    var app = T.app;
    if (!(app && app.embed && app.rootEl)) return false;
    /* <body> (and <html>) never have an offsetParent, so testing that made a
       host that embeds the program on the whole page - the browser app and
       the Windows program - look hidden all the time, and every key was
       thrown away: Enter and Esc did not end a run, typed lengths and the
       tool letters did nothing. A host's own container is hidden when it has
       no boxes on screen at all. */
    var el = app.rootEl;
    if (el === document.body || el === document.documentElement) return false;
    return !(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  }

  function onKey(evt) {
    var app = T.app;
    if (hidden()) return;
    var tag = (evt.target.tagName || '').toLowerCase();
    /* A dropdown keeps the focus after a size or spec is picked from it. With
       a run going, Enter and Esc still have to end the run from there. */
    if (tag === 'select' && T.draft && (evt.key === 'Enter' || evt.key === 'Escape')) {
      evt.preventDefault(); evt.target.blur(); finishRun(); return;
    }
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

    /* Typing a length while drawing a pipe: the first digit (or a decimal
       point) goes into the length box and the rest follows it there, so a
       leg is "click, type 12-6, Enter" without reaching for the box. */
    if (T.tool === 'pipe' && !evt.ctrlKey && !evt.metaKey && !evt.altKey && /^[0-9.]$/.test(evt.key)) {
      var li = document.getElementById('lenInput');
      if (li && li.offsetParent !== null) {
        evt.preventDefault();
        li.value = evt.key;
        li.focus();
        try { li.setSelectionRange(li.value.length, li.value.length); } catch (e) {}
        return;
      }
    }

    if (evt.code === 'Space') { T.spaceDown = true; app.svg.style.cursor = 'grab'; }
    if (evt.key === 'Shift') T.shiftDown = true;

    if (evt.key === 'Escape') {
      if (T.draft) finishRun();
      else if (T.hlDraft) { M.remove(app.page(), T.hlDraft.id); T.hlDraft = null; app.refresh(); app.setStatus('Highlight cancelled.'); }
      else if (T.cloudDraft) { T.cloudDraft = null; clearOverlay(); app.setStatus('Cloud cancelled.'); }
      else if (T.measDraft) { T.measDraft = null; clearOverlay(); app.setStatus('Measurement cancelled.'); }
      else if (T.calDraft) { T.calDraft = null; clearOverlay(); hideLoupe(); app.setStatus('Calibration cancelled.'); }
      else if (T.boxDraft) { T.boxDraft = null; clearOverlay(); }
      else if (T.pending) { T.pending = null; clearOverlay(); app.setStatus('Callout cancelled.'); }
      else { app.clearSelection(); app.refresh(); }
      return;
    }
    if (evt.key === 'Enter' && T.draft) { finishRun(); return; }

    if ((evt.key === 'Delete' || evt.key === 'Backspace')) {
      var ids = Object.keys(app.selection);
      if (ids.length) {
        ids.forEach(function (id) { M.remove(app.page(), id); });
        app.clearSelection(); app.snapshot(); app.refresh();
        evt.preventDefault();
      }
      return;
    }

    if ((evt.ctrlKey || evt.metaKey) && evt.key.toLowerCase() === 'z') {
      evt.preventDefault();
      if (evt.shiftKey) app.redo(); else app.undo();
      return;
    }
    if ((evt.ctrlKey || evt.metaKey) && evt.key.toLowerCase() === 'y') { evt.preventDefault(); app.redo(); return; }
    if ((evt.ctrlKey || evt.metaKey) && evt.key.toLowerCase() === 's') { evt.preventDefault(); app.saveFile(); return; }
    if ((evt.ctrlKey || evt.metaKey) && evt.key.toLowerCase() === 'k') { evt.preventDefault(); A.UI.palette(); return; }
    if ((evt.ctrlKey || evt.metaKey) && !evt.shiftKey) {
      var ck = evt.key.toLowerCase();
      if (ck === 'c') { evt.preventDefault(); app.copySel(); return; }
      if (ck === 'x') { evt.preventDefault(); app.cutSel(); return; }
      if (ck === 'v') { evt.preventDefault(); app.paste(); return; }
      if (ck === 'd') { evt.preventDefault(); app.duplicateSel(); return; }
      if (ck === 'a') { evt.preventDefault(); app.selectAll(); return; }
    }
    if (evt.ctrlKey || evt.metaKey) return;
    if (evt.key === '?') { evt.preventDefault(); A.UI.shortcuts(); return; }
    if (evt.key === '\\') { evt.preventDefault(); A.UI.sideAuto(!A.UI.sideAuto()); return; }

    var k = evt.key.toLowerCase();
    if (k === 'v') app.setTool('select');
    else if (k === 'a') app.setTool('lasso');     /* area */
    else if (k === 'p') app.setTool('pipe');
    else if (k === 'c') { app.setTool('fit'); A.UI.showComponents(); }
    else if (k === 'o') { app.setTool('olet'); A.UI.showComponents(); }
    else if (k === 's') { app.setTool('sup'); A.UI.showComponents(); }
    else if (k === 'w') app.setTool('weld');
    else if (k === 'm') app.setTool('mat');
    else if (k === 'b') app.setTool('flg');      /* bolted joint */
    else if (k === 't') app.setTool('note');
    else if (k === 'd') app.setTool('revtri');   /* delta */
    else if (k === 'l') app.setTool('cloud');    /* cLoud */
    else if (k === 'y') app.setTool('hl');       /* the yellow one */
    else if (k === 'h') app.setTool('pan');
    else if (k === 'k') app.setTool('stamp');
    else if (k === 'u') app.setTool('meas');     /* mEasUre */
    else if (k === 'i') app.setTool('cal');      /* calIbrate */
    else if (k === 'j') app.openOffset();
    else if (k === 'f') flipSelected();
    else if (k === 'r') rotateSelected();
    else if (k === 'g') { app.doc.settings.showGrid = !app.doc.settings.showGrid; app.refresh(); app.syncSettings(); }
    else if (k === 'x') { app.doc.settings.showBom = !app.doc.settings.showBom; app.refresh(); app.syncSettings(); }
    else if (evt.key === '[' ) app.stepElev(-1);
    else if (evt.key === ']' ) app.stepElev(1);
  }

  function onKeyUp(evt) {
    if (evt.key === 'Shift') T.shiftDown = false;
    if (evt.code === 'Space') { T.spaceDown = false; T.app.svg.style.cursor = ''; }
  }

  function flipSelected() {
    var app = T.app, pg = app.page(), n = 0;
    Object.keys(app.selection).forEach(function (id) {
      var e = M.byId(pg, id);
      if (!e) return;
      if (e.k === 'fit') { e.rev = !e.rev; if (!e.host) e.d = G.mul(e.d, -1); n++; }
      else if (e.k === 'sup') { e.d = G.mul(e.d || [0, 0, -1], -1); n++; }   /* steel to the other side */
      else if (e.k === 'call') { e.fill = !e.fill; n++; }
      else if (e.k === 'pipe') {
        e.p = M.pipeEnd(e); e.d = G.mul(e.d, -1); n++;
      }
    });
    if (n) { app.snapshot(); app.refresh(); }
  }

  function rotateSelected() {
    var app = T.app, doc = app.doc, pg = app.page(), n = 0;
    var list = G.dirs(doc.settings.allow45);
    Object.keys(app.selection).forEach(function (id) {
      var e = M.byId(pg, id);
      if (!e) return;
      /* A valve: R turns the handwheel a quarter turn about the run. */
      if (e.k === 'fit' && C.isValve(e.kind) && !C.comp(e.kind).noStem) {
        var sk = M.turnStem(e, M.resolve(pg, e).d, 90);
        if (sk) { e.stem = sk; n++; app.setStatus('Handwheel turned to ' + M.stemLabel(sk).toLowerCase() + '. R again for the next quarter.'); }
        return;
      }
      if (e.k === 'olet' || (e.k === 'fit' && e.d2)) {
        var cur = e.k === 'olet' ? e.d : e.d2;
        var run = e.k === 'olet' ? (M.byId(pg, e.host) || {}).d : e.d;
        var opts = list.filter(function (d) { return !run || Math.abs(G.dot(d.v, run)) < 0.5; });
        var i = 0;
        for (var j = 0; j < opts.length; j++) if (G.dot(opts[j].v, cur) > 0.99) i = j;
        var nx = opts[(i + 1) % opts.length].v.slice();
        if (e.k === 'olet') e.d = nx; else e.d2 = nx;
        n++;
      }
    });
    if (n) { app.snapshot(); app.refresh(); }
  }

  /* ---- two fingers: pinch to zoom, drag to pan ----
     On a tablet one finger draws and selects exactly as the mouse does. A
     second finger going down cancels whatever the first one started and the
     pair then zoom about their midpoint and pan with it. Handled in the
     capture phase so the drawing handlers never see the second finger. */
  var touches = {};
  function touchCount() { return Object.keys(touches).length; }
  function pinchState() {
    var ids = Object.keys(touches), a = touches[ids[0]], b = touches[ids[1]];
    return { mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  }
  function touchDown(evt) {
    if (evt.pointerType !== 'touch') return;
    touches[evt.pointerId] = { x: evt.clientX, y: evt.clientY };
    if (touchCount() === 2) {
      evt.stopImmediatePropagation(); evt.preventDefault();
      var app = T.app;
      /* Undo what the first finger began: a drag is put back, a draft dropped. */
      if (T.drag) {
        var d = T.drag, pg = app.page(), cur = M.byId(pg, d.el.id);
        if (cur && d.moved) { Object.keys(cur).forEach(function (k) { delete cur[k]; }); Object.assign(cur, JSON.parse(JSON.stringify(d.orig))); }
        T.drag = null;
      }
      T.boxDraft = null; T.cloudDraft = null; T.measDraft = null; T.calDraft = null; T.pan = null;
      clearOverlay();
      var p = pinchState();
      T.pinch = { mx: p.mx, my: p.my, d: p.d, s: app.view.s, tx: app.view.tx, ty: app.view.ty };
      app.refresh();
    } else if (touchCount() > 2) { evt.stopImmediatePropagation(); }
  }
  function touchMove(evt) {
    if (evt.pointerType !== 'touch' || !touches[evt.pointerId]) return;
    touches[evt.pointerId] = { x: evt.clientX, y: evt.clientY };
    if (!T.pinch || touchCount() < 2) return;
    evt.stopImmediatePropagation(); evt.preventDefault();
    var app = T.app, rect = app.svg.getBoundingClientRect(), p = pinchState(), P = T.pinch;
    var ns = Math.max(0.08, Math.min(12, P.s * p.d / P.d)), k = ns / P.s;
    var cx0 = P.mx - rect.left, cy0 = P.my - rect.top;
    /* The sheet point under the starting midpoint stays under the fingers. */
    app.view.s = ns;
    app.view.tx = (p.mx - rect.left) - (cx0 - P.tx) * k;
    app.view.ty = (p.my - rect.top) - (cy0 - P.ty) * k;
    app.applyView();
  }
  function touchUp(evt) {
    if (evt.pointerType !== 'touch') return;
    var had = !!T.pinch;
    delete touches[evt.pointerId];
    if (had) {
      evt.stopImmediatePropagation();
      if (touchCount() < 2) T.pinch = touchCount() ? 'ending' : null;
    }
    /* The last finger of a pinch lifting must not be read as a click. */
    if (T.pinch === 'ending' && !touchCount()) T.pinch = null;
  }

  function init(app) {
    T.app = app;
    var svg = app.svg;
    svg.addEventListener('pointerdown', touchDown, true);
    window.addEventListener('pointermove', touchMove, true);
    window.addEventListener('pointerup', touchUp, true);
    window.addEventListener('pointercancel', touchUp, true);
    svg.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    svg.addEventListener('dblclick', onDblClick);
    svg.addEventListener('wheel', onWheel, { passive: false });
    svg.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
  }

  A.Tools = {
    init: init, state: T,
    setTool: function (name) {
      if (T.draft) finishRun();
      T.pending = null;
      T.cloudDraft = null;
      T.measDraft = null;
      T.calDraft = null;
      hideLoupe();
      T.boxDraft = null;
      if (T.hlDraft) {
        if ((T.hlDraft.pts || []).length < 2) M.remove(T.app.page(), T.hlDraft.id);
        T.hlDraft = null;
      }
      T.tool = name;
      clearOverlay();
    },
    finishRun: finishRun,
    commitTypedLength: commitTypedLength,
    parseLength: parseLength,
    clearOverlay: clearOverlay,
    flipSelected: flipSelected,
    rotateSelected: rotateSelected,
    /* For the right-click menu: do what a click with that tool would have
       done, at the point that was right-clicked. */
    placeAt: function (tool, sp) {
      T.app.setTool(tool);
      if (tool === 'fit') placeFitting(sp);
      else if (tool === 'olet') placeOlet(sp);
      else if (tool === 'sup') placeSupport(sp);
      else if (tool === 'fw') placeFieldWeld(sp);
      else if (tool === 'weld' || tool === 'mat' || tool === 'flg') calloutClick(sp, CALL_KIND[tool]);
    },
    startRunAt: function (sp) { T.app.setTool('pipe'); startRun(snap(sp)); },
    offsetRun: offsetRun,
    sheetPt: sheetPt
  };
})(window.IsoSketch);
