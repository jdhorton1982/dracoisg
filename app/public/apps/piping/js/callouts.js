/* Iso Sketch - callout bubbles and text notes.

   Deliberately standalone. This module knows nothing about isometrics, sheets,
   or the document model, and it depends only on Geom for path helpers - so the
   same bubbles can be drawn over a PDF page in the redline tool as are drawn on
   an isometric sheet here.

   It works in whatever coordinate system the parent <svg> declares. On an
   isometric sheet that is hundredths of a paper inch; over a PDF page it is
   whatever viewBox the overlay sets. Callers store coordinates to suit
   themselves and this file never has to know which.

   A callout is:
     { kind: 'weld' | 'material',
       c: [x, y],          circle center
       t: [x, y],          what the arrow points at
       text, text2,        the number, and a second line
       split,              divide the circle, number over heat
       fill,               marked in - the weld is made, the heat is verified
       r,                  requested radius; a minimum, not a fixed size
       stencil,            the welder's stencil, drawn in a box on a stub
       ndeDone,            NDE methods performed and accepted: ['RT', 'PT']
       weldRecordId }      the row in the weld log this tag resolves to, or null
*/
window.IsoSketch = window.IsoSketch || {};
(function (A) {
  'use strict';

  var G = A.Geom;
  var NS = 'http://www.w3.org/2000/svg';

  /* ---- small SVG helpers, shared with the renderer ---- */
  function el(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    if (attrs) for (var k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  function text(parent, str, x, y, opts) {
    opts = opts || {};
    var t = el('text', {
      x: x, y: y,
      'font-size': opts.size || 13,
      'font-family': opts.mono ? 'Consolas, "Courier New", monospace' : 'Arial, Helvetica, sans-serif',
      'font-weight': opts.bold ? '700' : '400',
      'text-anchor': opts.anchor || 'start',
      fill: opts.fill || '#000',
      'letter-spacing': opts.track || 0,
      transform: opts.rotate ? 'rotate(' + opts.rotate + ' ' + x + ' ' + y + ')' : null,
      'pointer-events': 'none'
    }, parent);
    t.textContent = str == null ? '' : String(str);
    return t;
  }

  function arrowHead(parent, tip, dir, size, color) {
    var p = G.perp2(dir);
    var b = [tip[0] - dir[0] * size, tip[1] - dir[1] * size];
    var pts = [tip, [b[0] + p[0] * size * 0.34, b[1] + p[1] * size * 0.34],
                    [b[0] - p[0] * size * 0.34, b[1] - p[1] * size * 0.34]];
    el('path', { d: G.polyPath(pts, true), fill: color, stroke: 'none' }, parent);
  }

  /* ---- text metrics ----
     W-1 and AFB-165 have to sit in the same bubble, so the text is measured
     rather than assumed. */
  var measCtx = null;
  function textWidth(str, size, bold) {
    if (!measCtx) measCtx = document.createElement('canvas').getContext('2d');
    measCtx.font = (bold ? '700 ' : '400 ') + size + 'px Arial, Helvetica, sans-serif';
    return measCtx.measureText(str == null ? '' : String(str)).width;
  }

  /* The largest size at or below max that keeps str inside maxW. */
  function fitSize(str, maxW, max, min, bold) {
    str = str == null ? '' : String(str);
    if (!str) return max;
    var w = textWidth(str, max, bold);
    if (w <= maxW || w <= 0) return max;
    return Math.max(min, max * (maxW / w));
  }

  /* Below this a number stops being readable on a printed 11x17. */
  var MIN_TEXT = 9;

  /* How much the bubble has to open before str fits at the legibility floor.
     1 means it already fits, and a short weld number never moves the circle. */
  function growFor(str, usableW, bold) {
    str = str == null ? '' : String(str);
    if (!str) return 1;
    var w = textWidth(str, MIN_TEXT, bold);
    return w > usableW ? w / usableW : 1;
  }

  /* ---- outline shape ----
     A weld and a heat number are circles. A flange is a hexagon, which reads
     as the nut it is about - and stays a hexagon on a mono plot or a fax,
     where the green has gone the same grey as the red and the blue. */
  function isHex(e) { return e.kind === 'flange'; }

  /* ---- the welder's stencil ----

     A BOX ON A STUB, not a second line under the number. The bubble already
     has an under-circle slot and a bottom half, and both belong to the heat
     number - a weld can need the heat AND the welder, and two bare lines under
     one bubble read as one wrapped note. The box is the same argument the valve
     tag and the support hexagon already make here: a different fact gets a
     different outline, so it survives a mono plot where the red has gone the
     same grey as the blue.

     Stencils only. NOT the welder's name: the stencil is what is stamped next
     to the weld on the steel and what the WPQ is filed under, and a drawing
     that says "Dave" cannot be checked against anything. */
  var STEN_MIN = 9, STEN_MAX = 14;

  /* Offsets, so the tag can be dragged clear the way every other placed label
     in this program can. Kept local: this module does not depend on the
     renderer, and this is four lines of it. */
  function lblOff(e, key) {
    var o = e.lbl && e.lbl[key];
    return o ? o : [0, 0];
  }

  /* Away from the leader, and square to the reader.

     Snapped to left or right rather than following the leader exactly, because
     the text in the box is horizontal: a stub coming off at 40 degrees puts a
     level box in a place that reads as unrelated to the bubble. Straight out
     the side, short stub, and the eye makes the connection. */
  function stencilLayout(e, r) {
    var ts = Math.max(STEN_MIN, Math.min(STEN_MAX, r * 0.46));
    var bw = textWidth(e.stencil, ts, true) + ts * 1.25;
    var bh = ts * 1.55;
    var v = G.sub2(e.t, e.c);
    /* Opposite the arrow. A tip straight above or below leaves the sign of
       v[0] meaningless, so fall back to the right rather than to a coin toss
       that moves when the leader is nudged a pixel. */
    var side = Math.abs(v[0]) < 1 ? 1 : (v[0] > 0 ? -1 : 1);
    var stub = Math.max(9, r * 0.34);
    var off = lblOff(e, 'sten');
    var cx = e.c[0] + side * (r + stub + bw / 2) + off[0];
    var cy = e.c[1] + off[1];
    return { ts: ts, bw: bw, bh: bh, cx: cx, cy: cy, side: side,
             edge: [e.c[0] + side * r, e.c[1]] };
  }


  /* ---- NDE completed: triangles beside the bubble ----

     One filled triangle per method performed and accepted, in the colour the
     host hands over for that method (o.nde: [{ code, color }]). This module
     does not know the job's colour scheme; the renderer looks it up.

     WHERE: on the line of the X-ray number when there is one, right after
     it; otherwise off the bubble away from the arrow and the stencil box.
     Draggable clear like the stencil (lbl.nde). */
  var SPOTS = [[1, 0], [-1, 0], [0.7071, -0.7071], [-0.7071, -0.7071], [0.7071, 0.7071], [-0.7071, 0.7071]];
  function ndeLayout(e, r, n, info) {
    var s = Math.max(18, r * 1.05), ht = s * 0.866, gap = Math.max(2.5, s * 0.14);
    var v = G.sub2(e.t, e.c), L = G.len2(v), u = L > 0.01 ? [v[0] / L, v[1] / L] : [0, 1];
    var off = lblOff(e, 'nde');
    var c0, dir;
    if (e.nde && info !== false) {
      /* Beside the X-ray number, on its line: "RT-0412 ▲RT". The number says
         an examination was issued, the triangle that it was done and passed,
         and they read as one statement. Same place the number is drawn. */
      var ts = Math.max(9, Math.min(13, r * 0.46));
      var up = u[1] < -0.55;
      var ny = up ? e.c[1] + r + ts + 3 : e.c[1] - r - 6;
      var tw = textWidth(e.nde, ts, true);
      dir = 1;
      c0 = [e.c[0] + tw / 2 + 4 + s / 2 + off[0], ny - ts * 0.36 + ht / 6 + off[1]];
    } else {
      /* Otherwise off the bubble where nothing else is: away from the arrow,
         and never on the side the stencil box sits. */
      var stSide = e.stencil ? (Math.abs(v[0]) < 1 ? 1 : (v[0] > 0 ? -1 : 1)) : 0;
      var best = null;
      SPOTS.forEach(function (d, i) {
        var sc = -(d[0] * u[0] + d[1] * u[1]);
        if (stSide && d[1] === 0 && d[0] === stSide) sc -= 3;
        else if (stSide && Math.sign(d[0]) === stSide) sc -= 0.5;
        if (d[1] > 0 && e.date && info !== false) sc -= 0.3;   /* the date can drop under the bubble */
        sc -= i * 0.001;                                       /* stable on a tie */
        if (!best || sc > best.sc) best = { sc: sc, d: d };
      });
      var d = best.d;
      dir = d[0] >= 0 ? 1 : -1;
      var reach = r + (d[1] === 0 ? s * 0.6 : s * 0.5);
      c0 = [e.c[0] + d[0] * reach + off[0], e.c[1] + d[1] * reach + off[1]];
    }
    var centers = [];
    for (var i = 0; i < n; i++) centers.push([c0[0] + dir * i * (s + gap), c0[1]]);
    var xs = centers.map(function (q) { return q[0]; });
    return { s: s, ht: ht, centers: centers,
             box: { x: Math.min.apply(null, xs) - s / 2 - 2, y: c0[1] - ht * 2 / 3 - 2,
                    w: Math.abs(xs[xs.length - 1] - xs[0]) + s + 4, h: ht + 4 } };
  }

  /* Black or white code on the triangle, whichever reads on that colour. */
  function inkOn(hex) {
    var m = String(hex || '').replace('#', '');
    if (m.length === 3) m = m[0] + m[0] + m[1] + m[1] + m[2] + m[2];
    var n = parseInt(m, 16);
    if (isNaN(n) || m.length !== 6) return '#ffffff';
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) > 160 ? '#111111' : '#ffffff';
  }

  function drawNdeTris(sub, e, r, marks, interactive, paper, info) {
    var L = ndeLayout(e, r, marks.length, info);
    marks.forEach(function (m, i) {
      var c = L.centers[i];
      var pts = [[c[0], c[1] - L.ht * 2 / 3], [c[0] + L.s / 2, c[1] + L.ht / 3], [c[0] - L.s / 2, c[1] + L.ht / 3]];
      el('path', { d: G.polyPath(pts, true), fill: m.color, stroke: paper || '#ffffff', 'stroke-width': 1.2,
                   'stroke-linejoin': 'round', class: 'isk-nde-tri', 'data-nde': m.code }, sub);
      var ts = fitSize(m.code, L.s * 0.6, L.s * 0.34, 4.5, true);
      text(sub, m.code, c[0], c[1] + L.ht * 0.2, { size: ts, fill: inkOn(m.color), anchor: 'middle', bold: true });
    });
    if (interactive) {
      el('rect', { x: L.box.x, y: L.box.y, width: L.box.w, height: L.box.h, fill: 'transparent',
                   class: 'ax-hit ax-hit-lbl', 'data-id': e.id, 'data-lbl': 'nde' }, sub);
    }
  }

  /* Flat top and bottom, points left and right: the widest part of the shape
     is the horizontal centreline, which is where the number goes. */
  function hexPts(c, r) {
    var out = [];
    for (var i = 0; i < 6; i++) {
      var a = Math.PI / 3 * i;
      out.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]);
    }
    return out;
  }

  /* The usable widths are the chords at the far edge of each text band, taken
     at the largest allowed size, so they stay valid as the text shrinks.

     A hexagon is narrower than its circumcircle everywhere except the two
     points, so it gets its own set. Measured honestly: at the sizes these
     bubbles actually run at, the circle's widths would have fitted too - the
     text band sits near the centreline where a hexagon is still wide, and it
     is only out at the flats that the shape loses much. So this is margin
     rather than a fix, and it costs a slightly larger bubble on a long
     number. Kept because the numbers describe the shape that is drawn, and a
     width table that quietly belongs to a different outline is the sort of
     thing that is right until someone moves the text. */
  var W_CIRCLE = { single: 1.62, top: 1.49, bot: 1.34 };
  var W_HEX    = { single: 1.50, top: 1.32, bot: 1.18 };

  /* Resolve a callout to the geometry needed to draw or hit-test it. */
  function layout(e, defaultR) {
    var r = e.r || defaultR || 24;
    var W = isHex(e) ? W_HEX : W_CIRCLE;
    var out = { split: !!e.split, hex: isHex(e) };
    if (e.split) {
      r *= Math.max(growFor(e.text, r * W.top, true), growFor(e.text2, r * W.bot, false));
      out.sTop = fitSize(e.text, r * W.top, r * 0.5, MIN_TEXT, true);
      out.sBot = fitSize(e.text2, r * W.bot, r * 0.5, MIN_TEXT, false);
      out.gap = r * 0.10;
    } else {
      r *= growFor(e.text, r * W.single, true);
      out.s1 = fitSize(e.text, r * W.single, r * 0.7, MIN_TEXT, true);
    }
    out.r = r;
    return out;
  }

  /* True when pt is inside the bubble. For hosts doing their own hit-testing.
     Kept as the circumcircle for a hexagon: a click in one of the six corners
     it does not cover is a click nobody meant for anything else. */
  function hitCircle(e, pt, defaultR) {
    return G.dist2(e.c, pt) <= layout(e, defaultR).r;
  }

  /* ---- construction ---- */
  /* settings: { weldPrefix, nextWeld, nextMat, calloutR } - counters advance. */
  function make(kind, c, tip, settings) {
    settings = settings || {};
    var txt;
    if (kind === 'weld') {
      txt = (settings.weldPrefix || 'W-') + (settings.nextWeld == null ? 1 : settings.nextWeld);
      if (settings.nextWeld != null) settings.nextWeld++;
    } else if (kind === 'flange') {
      /* Named rather than left to fall through to HT-, which is what it did
         before the hexagon existed and would have numbered flanges as heats. */
      txt = 'FL-' + (settings.nextFlange == null ? 1 : settings.nextFlange);
      if (settings.nextFlange != null) settings.nextFlange++;
    } else {
      txt = 'HT-' + (settings.nextMat == null ? 1 : settings.nextMat);
      if (settings.nextMat != null) settings.nextMat++;
    }
    return {
      k: 'call', kind: kind,
      c: c.slice(), t: tip.slice(),
      text: txt, text2: '', split: false,
      r: settings.calloutR || 24, fill: false,
      weldRecordId: null
    };
  }

  /* ---- drawing ----
     o: { defaultR, weld, mat, paper, interactive, selected, group,
          nde: [{ code, color }] - NDE methods completed, drawn as triangles }
     Colors are passed in so the host owns the palette - dark paper here, a
     white PDF page there. */
  function draw(parent, e, o) {
    o = o || {};
    var color = e.kind === 'weld' ? (o.weld || '#d0021b')
              : e.kind === 'flange' ? (o.flange || '#188a4d')
              : (o.mat || '#0b57d0');
    var paper = o.paper || '#ffffff';
    var lay = layout(e, o.defaultR);
    var r = lay.r, hex = lay.hex;

    var sub = el('g', { class: 'ax-el ax-call', 'data-id': e.id, 'data-k': 'call' }, parent);

    /* One place decides what the outline is, so the halo, the body and the hit
       target cannot end up disagreeing about the shape. */
    function outline(attrs, rr, parentNode) {
      if (hex) attrs.d = G.polyPath(hexPts(e.c, rr), true);
      else { attrs.cx = e.c[0]; attrs.cy = e.c[1]; attrs.r = rr; }
      return el(hex ? 'path' : 'circle', attrs, parentNode || sub);
    }

    if (o.selected) outline({ fill: '#ff9500', opacity: 0.3, stroke: 'none' }, r + 7);

    /* leader, drawn from the circle edge so it never crosses the number */
    var v = G.sub2(e.t, e.c), L = G.len2(v);
    if (L > r + 4) {
      var u = G.norm2(v);
      var start = [e.c[0] + u[0] * r, e.c[1] + u[1] * r];
      el('path', { d: G.polyPath([start, e.t]), stroke: color, 'stroke-width': 1.8, fill: 'none' }, sub);
      arrowHead(sub, e.t, u, 13, color);
    }

    outline({
      fill: e.fill ? color : paper, 'fill-opacity': e.fill ? 0.22 : 1,
      stroke: color, 'stroke-width': 2.4
    }, r);

    if (lay.split) {
      el('path', {
        d: G.polyPath([[e.c[0] - r, e.c[1]], [e.c[0] + r, e.c[1]]]),
        stroke: color, 'stroke-width': 1.6
      }, sub);
      text(sub, e.text, e.c[0], e.c[1] - lay.gap,
           { size: lay.sTop, fill: color, anchor: 'middle', bold: true });
      text(sub, e.text2, e.c[0], e.c[1] + lay.gap + lay.sBot * 0.92,
           { size: lay.sBot, fill: color, anchor: 'middle' });
    } else {
      text(sub, e.text, e.c[0], e.c[1] + lay.s1 * 0.35,
           { size: lay.s1, fill: color, anchor: 'middle', bold: true });
      if (e.text2) {
        text(sub, e.text2, e.c[0], e.c[1] + r + 15, { size: 12, fill: color, anchor: 'middle' });
      }
    }

    /* ---- what the weld log says, around the bubble ----
       The X-ray (NDE) number over the circle and the date welded along the
       leader, so a weld map read off the wall answers "who, when, shot?"
       without the table. Above the circle unless the leader leaves upward,
       in which case under it, so the number never sits on the line. Off with
       o.info === false (Setup > Callouts). */
    if (e.kind === 'weld' && o.info !== false) {
      var ts = Math.max(9, Math.min(13, r * 0.46));
      var lv = G.sub2(e.t, e.c), lL = G.len2(lv), lu = lL > 0.01 ? G.norm2(lv) : [0, 1];
      if (e.nde) {
        var up = lu[1] < -0.55;
        var ny = up ? e.c[1] + r + ts + 3 : e.c[1] - r - 6;
        if (!up && lay.split === false && e.text2) { /* text2 sits below; above is free */ }
        text(sub, e.nde, e.c[0], ny, { size: ts, fill: color, anchor: 'middle', bold: true });
      }
      if (e.date) {
        var dw = textWidth(e.date, ts * 0.85, false);
        var span = lL - r;
        if (span > dw + 14) {
          /* Midway along the visible leader, lifted off it, reading left to right. */
          var a0 = [e.c[0] + lu[0] * r, e.c[1] + lu[1] * r];
          var mid = [(a0[0] + e.t[0]) / 2, (a0[1] + e.t[1]) / 2];
          var ang = Math.atan2(lu[1], lu[0]) * 180 / Math.PI;
          if (ang > 90) ang -= 180; else if (ang < -90) ang += 180;
          var nrm = G.perp2(lu); if (nrm[1] > 0) nrm = [-nrm[0], -nrm[1]];
          var dp = [mid[0] + nrm[0] * 4, mid[1] + nrm[1] * 4];
          text(sub, e.date, dp[0], dp[1], { size: ts * 0.85, fill: color, anchor: 'middle', rotate: ang.toFixed(1) });
        } else {
          var below = lu[1] > 0.55;
          text(sub, e.date, e.c[0], below ? e.c[1] - r - 6 - (e.nde ? ts + 2 : 0) : e.c[1] + r + ts + 3,
               { size: ts * 0.92, fill: color, anchor: 'middle' });
        }
      }
    }

    /* ---- the welder's stencil ----
       Weld bubbles only. A heat number has no welder, and a stencil box beside
       a blue circle would be read as one by somebody scanning the sheet. */
    if (e.kind === 'weld' && e.stencil) {
      var st = stencilLayout(e, r);
      var x0 = st.cx - st.bw / 2, y0 = st.cy - st.bh / 2;
      /* Stub to the nearer edge of the box, so dragging the tag across the
         bubble does not draw the line through the number. */
      var near = st.cx > e.c[0] ? x0 : x0 + st.bw;
      el('path', { d: G.polyPath([st.edge, [near, st.cy]]),
                   stroke: color, 'stroke-width': 1.4, fill: 'none' }, sub);
      el('rect', { x: x0, y: y0, width: st.bw, height: st.bh, rx: 2,
                   fill: paper, stroke: color, 'stroke-width': 1.8 }, sub);
      text(sub, e.stencil, st.cx, st.cy + st.ts * 0.36,
           { size: st.ts, fill: color, anchor: 'middle', bold: true });
      if (o.interactive) {
        el('rect', { x: x0, y: y0, width: st.bw, height: st.bh, fill: 'transparent',
                     class: 'ax-hit ax-hit-lbl', 'data-id': e.id, 'data-lbl': 'sten' }, sub);
      }
    }

    /* ---- NDE performed and accepted ---- */
    if (e.kind === 'weld' && o.nde && o.nde.length) drawNdeTris(sub, e, r, o.nde, o.interactive, paper, o.info);

    /* Handles, drawn last so they sit above the leader. The arrow point is the
       part people need and cannot see: without a marker on it there is nothing
       to suggest the thing is draggable at all. */
    if (o.selected) {
      el('rect', {
        x: e.t[0] - 5.5, y: e.t[1] - 5.5, width: 11, height: 11,
        fill: '#ff9500', stroke: paper, 'stroke-width': 1.6, 'pointer-events': 'none'
      }, sub);
    }

    if (o.interactive) {
      /* The tip target grows with the bubble - 9 units was a 0.09in square on
         paper, which is a hard thing to hit on a trackpad. */
      var tipR = Math.max(12, r * 0.45);
      outline({ fill: 'transparent', stroke: 'none', class: 'ax-hit' }, r);
      el('circle', { cx: e.t[0], cy: e.t[1], r: tipR, fill: 'transparent', class: 'ax-hit ax-hit-tip', 'data-tip': '1' }, sub);
    }
    return sub;
  }

  /* ---- text notes ---- */
  function drawNote(parent, e, o) {
    o = o || {};
    var ink = o.ink || '#14181d';
    var size = e.size || 14;
    var lines = String(e.text || '').split('\n');
    var longest = lines.reduce(function (m, l) { return Math.max(m, l.length); }, 0);
    var sub = el('g', { class: 'ax-el ax-note', 'data-id': e.id, 'data-k': 'note' }, parent);

    lines.forEach(function (ln, i) {
      text(sub, ln, e.p[0], e.p[1] + i * size * 1.3, { size: size, fill: ink, bold: !!e.bold });
    });
    var box = {
      x: e.p[0] - 6, y: e.p[1] - size,
      width: Math.max(50, size * 0.62 * longest), height: lines.length * size * 1.3 + 6
    };
    if (o.selected) {
      el('rect', {
        x: box.x, y: box.y, width: box.width, height: box.height,
        fill: 'none', stroke: '#ff9500', 'stroke-width': 1.5
      }, sub);
    }
    if (o.interactive) {
      el('rect', {
        x: box.x, y: box.y, width: box.width, height: box.height,
        fill: 'transparent', class: 'ax-hit'
      }, sub);
    }
    return sub;
  }

  /* textWidth and fitSize were private to the callout bubbles, which is why
     the legend and the BOM guessed at their widths instead of measuring - and
     SVG text neither wraps nor clips, so a label that does not fit simply runs
     out of its cell and over whatever is beside it. */
  A.Svg = { el: el, text: text, arrowHead: arrowHead, NS: NS,
            textWidth: textWidth, fitSize: fitSize };

  A.Callouts = {
    make: make, draw: draw, drawNote: drawNote, layout: layout, hitCircle: hitCircle,
    hexPts: hexPts, stencilLayout: stencilLayout, ndeLayout: ndeLayout, inkOn: inkOn,
    fitSize: fitSize, growFor: growFor, textWidth: textWidth, MIN_TEXT: MIN_TEXT
  };
})(window.IsoSketch);
