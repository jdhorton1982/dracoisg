/* Iso Sketch - bill of materials rollup. */
window.IsoSketch = window.IsoSketch || {};
(function (A) {
  'use strict';

  var G = A.Geom, C = A.Catalog, M = A.Model;

  var GROUP_ORDER = { 'Pipe': 0, 'Fitting': 1, 'Flange': 2, 'Valve': 3, 'Grooved': 3.3, 'Expansion': 3.6, 'Pigging': 3.8, 'Branch': 4, 'Instrument': 5, 'Support': 6, 'Insulation': 7, 'Tracing': 8, 'Specialty': 3.2, 'Casing': 6.5, 'HDPE': 1.5, 'Fire': 3.4, 'Buried': 6.2 };
  var PIPE_END_WORD = { GRV: 1, BF: 1, EF: 1, MJ: 1, PO: 1 };
  /* Test station types and the lead wires each brings up. */
  var TS_TYPES = { P: ['2-WIRE POTENTIAL', 2], AN: ['3-WIRE ANODE', 3], IF: ['4-WIRE INSULATING JOINT / FLANGE', 4], CA: ['4-WIRE CASING', 4], BD: ['4-WIRE FOREIGN LINE BOND', 4] };
  var INSUL_NAME = { H: 'HOT', C: 'COLD', P: 'PERSONNEL PROTECTION', A: 'ACOUSTIC', F: 'FIREPROOFING' };
  var TRACE_NAME = { ET: 'ELECTRIC', ST: 'STEAM', GT: 'GLYCOL', HW: 'HOT WATER' };

  /* ---- the pieces of pipe on one run ----

     A run in the model is centerline to centerline. What gets cut is shorter,
     and often more than one piece: a valve in the middle of a leg is two
     pieces of pipe, and a flanged valve with its mating flanges is two pieces
     ending at the flange hubs, with nothing at all between the flange faces
     and the valve - those are bolted, and the gap on the drawing is only there
     so the symbols can be read.

     Each fitting riding the run occupies a stretch of it. A body that sits in
     the line (a valve, a reducer, a coupling) takes its take-out each side of
     its centre. A flange or a cap takes its length on ONE side only - the side
     its hub is welded to - which is the end of the pipe it sits on, or for a
     mating flange the side away from its valve. Between two occupied stretches
     there is a piece of pipe, unless both faces that look at each other are
     bolted faces, in which case it is a bolted joint and there is none.

     A fitting at a vertex (an elbow, a tee) takes its take-out off the end of
     every pipe that meets there. A field weld at a free end adds the field-fit
     allowance to the piece that ends there, because that is the piece that is
     cut long and trimmed in place.

     Returns { pieces, items } in distances along the pipe from its start:
       piece  { a, b, len, raw, allow, cut, fwA, fwB }
       item   { el, s, a, b, faceL, faceR } */
  /* What a fitting takes off a pipe of this size: a turn by its true angle
     and radius, everything else off the tables. */
  /* The pressure class a part is bought in: its own, else its spec's. */
  function ratingOf(e) {
    if (e && e.rating) return e.rating;
    var d = A.App && A.App.doc, sp = d && e && M.specOf(d, e.spec);
    return (sp && sp.rating) || '150#';
  }
  function fitTakeout(e, pipeSize) {
    var c = C.comp(e.kind);
    /* An expansion joint's overall length off its data sheet, when given;
       a valve's or a closure's face to face the same way. */
    if (c.ej && parseFloat(e.oal) > 0) return parseFloat(e.oal) / 2;
    if (!c.ej && parseFloat(e.ff) > 0) return (c.legs || 2) >= 2 ? parseFloat(e.ff) / 2 : parseFloat(e.ff);
    if (c.turn && e.d2) return C.turnTakeout(e.kind, e.size || pipeSize, e.size2, e.ends, M.fitTurnAngle(e), e.bendR, ratingOf(e));
    return C.takeout(e.kind, e.size || pipeSize, e.size2, e.ends, ratingOf(e));
  }
  /* Arc length of a bend or elbow - the pipe that goes round the corner. */
  function arcLength(e) {
    var ang = M.fitTurnAngle(e);
    if (ang == null) ang = e.kind === 'elbow45' ? 45 : 90;
    return C.bendRadius(e.kind, e.size, e.bendR) * ang * Math.PI / 180;
  }

  function isBoltedFace(e) {
    if (!e) return false;
    var c = C.comp(e.kind);
    if (c.group === 'Flange' || c.flgFace) return true;
    return e.ends === 'FLG';
  }

  function pipeParts(pg, pipe, settings) {
    settings = settings || {};
    var ded = settings.deductTakeouts !== false;
    var L = pipe.len, S = M.pipeStart(pipe), E = M.pipeEnd(pipe);
    var defAllow = parseFloat(settings.fwAllow) || 0;
    var endDed = [0, 0], endFw = [null, null], endFit = [null, null];
    pg.elements.forEach(function (e) {
      if (e.k === 'fit' && !e.host) {
        var r = M.resolve(pg, e);
        [S, E].forEach(function (q, i) {
          if (!G.eq3(r.p, q, 0.01)) return;
          endFit[i] = e;
          if (ded) endDed[i] = Math.max(endDed[i], fitTakeout(e, pipe.size));
        });
      } else if (e.k === 'fw' && e.p) {
        [S, E].forEach(function (q, i) { if (G.eq3(e.p, q, 0.05)) endFw[i] = e; });
      }
    });

    var items = [];
    pg.elements.forEach(function (e) {
      if (e.k !== 'fit' || e.host !== pipe.id) return;
      var c = C.comp(e.kind);
      if (!c.inline) return;
      var t = e.t == null ? 0.5 : e.t, s = t * L;
      var to = ded ? fitTakeout(e, pipe.size) : 0;
      var it = { el: e, s: s, a: s, b: s, faceL: false, faceR: false };
      if (JOINT_GOODS[e.kind]) {
        it.faceL = it.faceR = true;
      } else if (c.group === 'Flange' || (c.legs || 2) < 2) {
        /* One-sided: the hub goes toward the pipe it is welded to. */
        var bolt = c.group === 'Flange';
        var hubLeft;
        if (t >= 0.98) hubLeft = true;            /* on the end: the pipe is behind it */
        else if (t <= 0.02) hubLeft = false;
        else hubLeft = !!e.rev;                   /* a mate: rev is the upstream one */
        if (hubLeft) { it.a = Math.max(0, s - to); it.b = s; it.faceR = bolt; }
        else { it.a = s; it.b = Math.min(L, s + to); it.faceL = bolt; }
      } else {
        it.a = Math.max(0, s - to); it.b = Math.min(L, s + to);
        it.faceL = it.faceR = e.ends === 'FLG';
      }
      items.push(it);
    });
    items.sort(function (p, q) { return p.s - q.s; });

    /* BOLTED CLUSTERS ARE CLOSED UP. A flanged valve and its mating flanges
       are drawn spaced apart so the symbols read; in the steel they touch.
       Left where they were drawn, every piece of pipe either side of the
       valve would come out short by the spacing - inches, on a cut list. So
       a run of items bolted face to face is stacked against its anchor: the
       valve (or whatever is not a flange) stays where it was drawn and the
       flanges close up on it; two flanges alone meet at their midpoint. */
    var k = 0;
    while (k < items.length) {
      var j = k;
      while (j + 1 < items.length && items[j].faceR && items[j + 1].faceL) j++;
      if (j > k) {
        var K = items.slice(k, j + 1), ai = -1;
        for (var q = 0; q < K.length; q++) if (C.comp(K[q].el.kind).group !== 'Flange') { ai = q; break; }
        var w, cur, n;
        if (ai < 0) {
          var m = (K[0].b + K[1].a) / 2;
          w = K[0].b - K[0].a; K[0].b = m; K[0].a = m - w;
          cur = m;
          for (n = 1; n < K.length; n++) { w = K[n].b - K[n].a; K[n].a = cur; K[n].b = cur + w; cur = K[n].b; }
        } else {
          cur = K[ai].a;
          for (n = ai - 1; n >= 0; n--) { w = K[n].b - K[n].a; K[n].b = cur; K[n].a = cur - w; cur = K[n].a; }
          cur = K[ai].b;
          for (n = ai + 1; n < K.length; n++) { w = K[n].b - K[n].a; K[n].a = cur; K[n].b = cur + w; cur = K[n].b; }
        }
        K.forEach(function (it) { it.s = (it.a + it.b) / 2; });
      }
      k = j + 1;
    }

    function allowOf(fw) {
      if (!fw) return 0;
      var v = parseFloat(fw.allow);
      return isNaN(v) ? defAllow : v;
    }
    var pieces = [];
    var prev = { s: 0, b: endDed[0], faceR: false, start: true };
    items.concat([{ s: L, a: L - endDed[1], faceL: false, end: true }]).forEach(function (nx) {
      var gap = nx.a - prev.b;
      if (!(prev.faceR && nx.faceL) && gap > 0.25) {
        var pc = { a: prev.b, b: nx.a, len: gap, raw: nx.s - prev.s, allow: 0,
                   fwA: prev.start ? endFw[0] : null, fwB: nx.end ? endFw[1] : null,
                   fromEl: prev.el || (prev.start ? endFit[0] : null), toEl: nx.el || (nx.end ? endFit[1] : null) };
        pc.allow = allowOf(pc.fwA) + allowOf(pc.fwB);
        pc.cut = pc.len + pc.allow;
        pieces.push(pc);
      }
      prev = nx.end ? prev : nx;
    });
    return { pieces: pieces, items: items };
  }

  /* Cut length for one pipe: the pieces it is cut into, added up. */
  function cutLength(pg, pipe, settings) {
    var t = 0;
    pipeParts(pg, pipe, settings).pieces.forEach(function (pc) { t += pc.cut; });
    return t;
  }

  /* ---- bolted joints ----

     A gasket goes between two flange faces, not behind each one, so counting a
     gasket per flange over-counts every joint where two flanges meet - which on
     a spool is most of them. The count here is of JOINTS.

     Faces hosted on the same pipe are paired in order along the run: a weld neck
     flange drawn ahead of a flanged valve mates with that valve's near face,
     even though the two symbols are spaced apart for legibility rather than
     drawn touching. That spacing is why position matching would not work - on
     an isometric the symbols are not to scale and never were.

     A face with nothing to pair with is still a joint. It is bolting to
     something that is not on this drawing: a nozzle, a piece of equipment, or
     the next spool. Those need a gasket and bolts too. */
  /* What goes INTO a bolted joint rather than making one: placed on the
     drawing these mark where the joint is, they are not a flange face. */
  var JOINT_GOODS = { gasket: 1, gasketRing: 1, insKit: 1, boltSet: 1 };
  /* A joint face carries how the joint is made up when somebody set it
     (Connection materials): class, facing, gasket, bolting, insulating kit. */
  function jointSet(e) {
    return !!(e && (e.insKit != null || e.face || e.gskt || e.boltMat || e.cls));
  }

  function flangedFaces(pg, e) {
    var c = C.comp(e.kind);
    if (c.betweenFaces) return 0;
    if ((c.group === 'Flange' && !JOINT_GOODS[e.kind]) || c.flgFace) return 1;
    if (e.ends === 'FLG' && (c.group === 'Valve' || c.inline || c.turn || c.branch)) {
      return c.legs || 2;
    }
    return 0;
  }

  /* Every bolted joint on the sheet, as the faces that make it: { els, rep }.
     els is the two faces bolted together (one when the other half is not on
     this drawing - a nozzle, a flange off-pipe); rep is the face that says
     how the joint is made up. */
  function jointPairs(pg) {
    var joints = [], hostedSeen = {};

    M.pipes(pg).forEach(function (pipe) {
      var faces = [];
      pg.elements.forEach(function (e) {
        if (e.k !== 'fit' || e.host !== pipe.id) return;
        var n = flangedFaces(pg, e);
        if (!n) return;
        hostedSeen[e.id] = 1;
        /* An inline body has a face each side of it; a flange has just the one. */
        if (n === 1) faces.push({ t: e.t, el: e, side: 0 });
        else { faces.push({ t: e.t - 1e-6, el: e, side: -1 }); faces.push({ t: e.t + 1e-6, el: e, side: 1 }); }
      });
      faces.sort(function (a, b) { return a.t - b.t; });

      var used = [];
      for (var i = 0; i < faces.length; i++) {
        if (used[i]) continue;
        var j = i + 1;
        while (j < faces.length && (used[j] || faces[j].el === faces[i].el)) j++;
        /* The joint is reported by whichever face says how it is made up -
           a ring-joint face or an insulating kit marked on either flange. */
        if (j < faces.length) {
          used[i] = used[j] = true;
          var fi = faces[i].el, fj = faces[j].el;
          joints.push({ els: [fi, fj], rep: jointSet(fj) && !jointSet(fi) ? fj : (jointSet(fi) ? fi : (fj.insKit || fj.face === 'RTJ' ? fj : fi)),
                        host: pipe, t: (faces[i].t + faces[j].t) / 2, side: 0,
                        key: 'jt:' + [fi.id, fj.id].sort().join('+') });
        }
      }
      faces.forEach(function (f, k) {
        if (!used[k]) joints.push({ els: [f.el], rep: f.el, host: pipe, t: f.t, side: f.side,
                                    key: 'jt:' + f.el.id + (f.side ? ':' + (f.side < 0 ? 0 : 1) : '') });
      });
    });

    /* Fittings that sit at a vertex rather than on a run - a flanged elbow, a
       flange placed off-pipe. Every face is its own joint; there is nothing on
       this drawing for them to pair with. */
    pg.elements.forEach(function (e) {
      if (e.k !== 'fit' || hostedSeen[e.id]) return;
      var n = flangedFaces(pg, e);
      for (var i = 0; i < n; i++) joints.push({ els: [e], rep: e, side: n > 1 ? (i ? 1 : -1) : 0, key: 'jt:' + e.id + (n > 1 ? ':' + i : '') });
    });

    return joints;
  }
  function boltedJoints(pg) { return jointPairs(pg).map(function (j) { return j.rep; }); }

  /* ---- what one bolted joint takes ----
     A gasket (a ring gasket on a ring joint, or an insulating kit, which
     brings its own gasket, sleeves and washers) and the stud bolts with two
     heavy hex nuts each - counted, sized and cut to length from ASME B16.5
     for the joint's class and size (Catalog.bolting). Returns BOM rows:
     { key, qty, row }. Class, facing, gasket, bolting and the kit come from
     the joint when somebody set them (Connection materials), else from the
     line spec. Studs are summed by diameter, length and material, the way a
     purchase order lists them; the size column is the stud diameter. */
  /* Mechanical joints on ductile iron (and MJ adapters): an accessory kit -
     gland, gasket, T-bolts and nuts - at every MJ end of every fitting and
     valve, or a wedge-action retainer gland where the spec is restrained.
     A restrained push-on line also takes a restraining gasket at every
     pipe-to-pipe joint. */
  function mechJointGoods(doc, pg) {
    var out = [];
    function kit(sz, rest) {
      out.push({ key: ['mjkit', sz, rest ? 'R' : ''].join('|'), qty: 1, row: { group: 'Fitting', kind: 'mjKit', qty: 0, unit: 'EA', size: sz, size2: '', sched: '', spec: '', mat: '', rating: '', derived: true,
        descOverride: rest ? 'MJ ACCESSORY KIT W/ WEDGE-ACTION RETAINER GLAND (EBAA MEGALUG SERIES 1100 OR EQ), ' + sz + '"'
                           : 'MJ ACCESSORY KIT (GLAND, GASKET, T-BOLTS & NUTS), ' + sz + '"', cc: 0, cut: 0, weight: 0 } });
    }
    pg.elements.forEach(function (e) {
      if (e.k !== 'fit' || e.ends !== 'MJ') return;
      var c = C.comp(e.kind), sp = M.specOf(doc, e.spec) || {};
      if (c.group === 'HDPE' || c.group === 'Flange') return;
      var n = c.legs || 2;
      for (var i = 0; i < n; i++) {
        var sz = c.dual && ((c.inline && i === 1) || (c.branch && i === 2)) ? (e.size2 || e.size) : e.size;
        kit(sz, !!sp.restrained);
      }
    });
    /* Restrained push-on: pipe meeting pipe with no fitting there. */
    var ends = {}, fitAt = {};
    pg.elements.forEach(function (e) { if (e.k === 'fit') fitAt[M.resolve(pg, e).p.map(function (v) { return Math.round(v * 100); }).join(',')] = 1; });
    pg.elements.forEach(function (e) {
      if (e.k !== 'pipe' || e.ends !== 'PO') return;
      var sp = M.specOf(doc, e.spec) || {};
      if (!sp.restrained) return;
      [M.pipeStart(e), M.pipeEnd(e)].forEach(function (q) {
        var k = q.map(function (v) { return Math.round(v * 100); }).join(',');
        (ends[k] = ends[k] || { n: 0, sz: e.size }).n++;
      });
    });
    Object.keys(ends).forEach(function (k) {
      if (ends[k].n < 2 || fitAt[k]) return;
      out.push({ key: ['pogskt', ends[k].sz].join('|'), qty: 1, row: { group: 'Fitting', kind: 'mjKit', qty: 0, unit: 'EA', size: ends[k].sz, size2: '', sched: '', spec: '', mat: '', rating: '', derived: true,
        descOverride: 'RESTRAINED PUSH-ON GASKET (US PIPE FIELD LOK 350 OR EQ), ' + ends[k].sz + '"', cc: 0, cut: 0, weight: 0 } });
    });
    return out;
  }
  function jointRating(doc, e) { return e.cls ? e.cls + '#' : specRating(doc, e.spec); }
  function jointGoods(doc, e, els) {
    var sp = M.specOf(doc, e.spec) || {};
    /* An HDPE flange adapter stacks a stub and a backup ring where a steel
       flange would be: same drilling, longer studs. */
    var hd = (els || [e]).some(function (x) { return C.comp(x.kind).hdpe; });
    var rating = jointRating(doc, e);
    var face = e.face || sp.face || 'RF';
    var kit = e.insKit != null ? !!e.insKit : !!sp.insKit;
    var gk = kit ? 'insKit' : face === 'RTJ' ? 'gasketRing' : 'gasket';
    var gmat = e.gskt || specMat(doc, e.spec, gk);
    var bm = e.boltMat || specMat(doc, e.spec, 'boltSet');
    var ring = face === 'RTJ' && !kit ? C.ringFor(rating, e.size) : '';
    var out = [{ key: ['gskt-' + gk, e.size, rating, gmat, ring].join('|'), qty: 1, row: {
      group: 'Flange', kind: gk, qty: 0, unit: 'EA',
      size: e.size, size2: '', sched: '', spec: specName(doc, e.spec),
      mat: gmat, rating: rating, derived: true, bolt: bm, gasket: gmat, face: face, extra: ring,
      cc: 0, cut: 0, weight: 0 } }];
    var b = C.bolting(rating, e.size, face);
    if (b) {
      out.push({ key: ['stud', b.dia, hd ? 'hdpe' : b.len, bm, kit ? 'kit' : ''].join('|'), qty: b.n, row: {
        group: 'Flange', kind: 'boltSet', qty: 0, unit: 'EA', size: b.dia, size2: '', sched: '', spec: '',
        mat: bm, rating: '', derived: true, stud: b,
        /* An insulating kit's washers stack under the nuts; the stud has to
           be longer by what the kit maker says. Said, not guessed. */
        descOverride: C.studDesc(b, bm).replace(/ x [^"]+" LG/, hd ? ' x LENGTH TO SUIT HDPE ADAPTER & BACKUP RING' : '$&') + (kit ? ', LENGTHEN FOR INSULATING KIT WASHERS' : ''),
        cc: 0, cut: 0, weight: 0 } });
    } else {
      /* Not a B16.5 class and size (3000#, over 24", an MSS or API flange):
         one set per joint, as before, to be sized by whoever orders it. */
      out.push({ key: ['bolt', e.spec, e.size, bm].join('|'), qty: 1, row: {
        group: 'Flange', kind: 'boltSet', qty: 0, unit: 'EA', size: e.size, size2: '', sched: '', spec: specName(doc, e.spec),
        mat: bm, rating: rating, derived: true, bolt: bm, gasket: gmat, cc: 0, cut: 0, weight: 0 } });
    }
    return out;
  }

  /* A butt fusion or electrofusion end is polyethylene, whatever spec the
     part was drawn under. A part fused on a steel spec (ends changed after
     the spec, or a drawing from before 1.0.8) would otherwise come out as
     "SCH 40, A106 GR B ... BUTT FUSION" - a line nobody can buy. Its spec's
     material and schedule are only kept when they are already HDPE. */
  var FUSED_MAT = 'HDPE PE4710, IPS', FUSED_FIT_MAT = 'HDPE PE4710, MOLDED';
  function fusedFix(e, mat, kind) {
    if (!C.isFused(e.ends) || C.isHdpe(mat)) return { mat: mat, sched: e.sched };
    return { mat: kind === 'pipe' ? FUSED_MAT : FUSED_FIT_MAT, sched: /^DR/i.test(String(e.sched || '')) ? e.sched : 'DR11' };
  }

  function specName(doc, id) { var s = M.specOf(doc, id); return s ? s.name : ''; }
  function specRating(doc, id) { var s = M.specOf(doc, id); return s ? s.rating : ''; }
  /* The material of a part, by what kind of part it is - a flange is a
     forging and a valve a casting, whatever the pipe is. */
  function specMat(doc, id, kind) {
    var s = M.specOf(doc, id);
    if (!s) return '';
    return C.partMat(s, kind || 'pipe');
  }

  /* Roll up one sheet, or the whole document when pageIndex is null. */
  function build(doc, pageIndex) {
    var pagesToScan = pageIndex == null ? doc.pages : [doc.pages[pageIndex]];
    var rows = {}, order = [];
    var totals = { pipeFt: 0, cutFt: 0, weight: 0, welds: 0, items: 0, joints: 0, ugFt: 0 };

    /* Where each line came from, for the item balloons on the drawing: the
       element (or bolted joint) that put a quantity on it. Set before each
       put() below, cleared after; a line nobody can point at (an implied
       coupling, wire by the foot) simply has no source. */
    var cur = null;
    function put(key, seed) {
      if (!rows[key]) { rows[key] = seed; order.push(key); }
      if (cur) (rows[key].src = rows[key].src || []).push(cur);
      return rows[key];
    }

    pagesToScan.forEach(function (pg) {
      pg.elements.forEach(function (e) {
        cur = (e.k === 'pipe') ? { pg: pg.id, id: e.id, pk: [e.spec, e.size, e.sched, PIPE_END_WORD[e.ends] ? e.ends : ''].join('|') + (e.ug ? '|UG' : '') }
            : (e.k === 'fit' || e.k === 'olet' || e.k === 'sup') ? { pg: pg.id, id: e.id } : null;
        if (e.k === 'pipe') {
          var pEnds = PIPE_END_WORD[e.ends] ? e.ends : '';
          var pfx = fusedFix(e, specMat(doc, e.spec, 'pipe'), 'pipe');
          /* Buried pipe is its own line: it is bought, coated and inspected
             apart from the pipe in the rack, and taken off by the foot of trench. */
          var key = ['pipe', e.spec, e.size, pfx.sched, pEnds].join('|') + (e.ug ? '|UG' : '');
          if (e.ug) totals.ugFt += G.toFeet(e.len);
          var r = put(key, {
            group: 'Pipe', kind: 'pipe', qty: 0, unit: 'FT', pipeEnds: pEnds, ug: !!e.ug,
            size: e.size, size2: '', sched: pfx.sched, spec: specName(doc, e.spec),
            mat: pfx.mat, rating: specRating(doc, e.spec),
            cc: 0, cut: 0, weight: 0
          });
          var cut = cutLength(pg, e, doc.settings);
          r.cc += e.len;
          r.cut += cut;
          r.qty = G.toFeet(r.cut);
          r.weight = C.lbPerFoot(e.size, pfx.sched, r.mat) * G.toFeet(r.cut);
          totals.pipeFt += G.toFeet(e.len);
          totals.cutFt += G.toFeet(cut);
          totals.weight += C.lbPerFoot(e.size, pfx.sched, r.mat) * G.toFeet(cut);
          /* Insulation and tracing are bought by the foot of pipe they go on,
             centre to centre - the fittings are lagged too. */
          if (e.ins) {
            var ir = put(['ins', e.ins, e.insThk || '', e.size].join('|'), { group: 'Insulation', kind: 'insulation', qty: 0, unit: 'FT', size: e.size, size2: '', sched: '', spec: '', mat: '', rating: '', cc: 0, cut: 0, weight: 0,
              descOverride: 'INSULATION, ' + (INSUL_NAME[e.ins] || e.ins) + (e.insThk ? ', ' + e.insThk + '" THK' : '') + ', ' + e.size + '" PIPE' });
            ir.cc += e.len; ir.qty = G.toFeet(ir.cc);
          }
          /* A carrier in a casing (road and rail crossings): the casing by
             the foot, insulators every few feet, a seal each end. */
          if (e.casing) {
            var csz = e.casing, cft = G.toFeet(e.len), sp8 = parseFloat(doc.settings.casingSpacing) || 8;
            var cr = put(['casing', csz].join('|'), { group: 'Casing', kind: 'casing', qty: 0, unit: 'FT', size: csz, size2: '', sched: '', spec: '', mat: '', rating: '', cc: 0, cut: 0, weight: 0,
              descOverride: 'CASING PIPE, ' + csz + '", ' + (e.casingWt || 'STD WT') + ', A53 GR B, PLAIN ENDS' });
            cr.cc += e.len; cr.qty = G.toFeet(cr.cc);
            var ins = put(['casIns', e.size, csz].join('|'), { group: 'Casing', kind: 'casingIns', qty: 0, unit: 'EA', size: e.size, size2: csz, sched: '', spec: '', mat: '', rating: '', cc: 0, cut: 0, weight: 0,
              descOverride: 'CASING INSULATOR (SPACER), ' + e.size + '" CARRIER IN ' + csz + '" CASING' });
            ins.qty += Math.max(2, Math.ceil(cft / sp8) + 1);
            var seal = put(['casSeal', e.size, csz].join('|'), { group: 'Casing', kind: 'casingSeal', qty: 0, unit: 'EA', size: e.size, size2: csz, sched: '', spec: '', mat: '', rating: '', cc: 0, cut: 0, weight: 0,
              descOverride: 'CASING END SEAL, PULL-ON, ' + e.size + '" x ' + csz + '"' });
            seal.qty += 2;
          }
          if (e.trace) {
            var tr = put(['trace', e.trace].join('|'), { group: 'Tracing', kind: 'tracing', qty: 0, unit: 'FT', size: '', size2: '', sched: '', spec: '', mat: '', rating: '', cc: 0, cut: 0, weight: 0,
              descOverride: 'HEAT TRACING, ' + (TRACE_NAME[e.trace] || e.trace) + ', PIPE LENGTH' });
            tr.cc += e.len; tr.qty = G.toFeet(tr.cc);
          }

        } else if (e.k === 'fit') {
          var c = C.comp(e.kind);
          /* With joints being counted, a gasket drawn on the sheet is showing
             where a joint is, not adding one - and listing it separately puts
             two identical GASKET lines on the same BOM, which reads as a bug
             whichever of them is right. */
          if (doc.settings.autoGaskets && JOINT_GOODS[e.kind]) return;
          if (c.noBom) return;
          var bendTxt = '';
          if (e.kind === 'bend') {
            /* A bend is made from the pipe, so the pipe that goes round it is
               pipe to buy - added to the line it is bent from. The bend line
               itself is the bending, by angle and radius. */
            var ang = M.fitTurnAngle(e), arc = arcLength(e);
            bendTxt = (ang != null ? Math.round(ang) + '\u00b0' : '90\u00b0') + ' x ' + (e.bendR || 3) + 'D RADIUS';
            var pk = ['pipe', e.spec, e.size, e.sched].join('|');
            var pr = put(pk, { group: 'Pipe', kind: 'pipe', qty: 0, unit: 'FT', size: e.size, size2: '', sched: e.sched,
                               spec: specName(doc, e.spec), mat: specMat(doc, e.spec, 'pipe'), rating: specRating(doc, e.spec), cc: 0, cut: 0, weight: 0 });
            pr.cut += arc; pr.qty = G.toFeet(pr.cut);
            pr.weight = C.lbPerFoot(e.size, e.sched, pr.mat) * G.toFeet(pr.cut);
            totals.cutFt += G.toFeet(arc);
            totals.weight += C.lbPerFoot(e.size, e.sched, pr.mat) * G.toFeet(arc);
          }
          /* Fused fittings only (elbows, tees, reducers, caps): a valve or a
             flange adapter on an HDPE line keeps its own material. */
          var ffx = c.group === 'Fitting' ? fusedFix(e, specMat(doc, e.spec, e.kind), e.kind) : { mat: specMat(doc, e.spec, e.kind), sched: e.sched };
          var k2 = ['fit', e.kind, e.spec, e.size, e.size2 || '', ffx.sched, e.ends || 'BW', bendTxt, e.face || '', e.cls || ''].join('|');
          var f = put(k2, {
            group: c.group, kind: e.kind, qty: 0, unit: 'EA',
            size: e.size, size2: c.dual ? e.size2 : '', sched: ffx.sched,
            spec: specName(doc, e.spec), mat: ffx.mat,
            bolt: specMat(doc, e.spec, 'boltSet'), gasket: specMat(doc, e.spec, 'gasket'),
            /* A class set on the joint (Connection materials) is the class of the flange and valve in it. */
            rating: e.cls ? e.cls + '#' : specRating(doc, e.spec), ends: e.ends || 'BW', extra: bendTxt, face: e.face || '',
            cc: 0, cut: 0, weight: 0
          });
          f.qty += 1;

        } else if (e.k === 'sup') {
          var sh = M.byId(pg, e.host);
          var sSize = sh ? sh.size : '';
          var ks = ['sup', e.kind, sSize].join('|');
          var sr = put(ks, {
            group: 'Support', kind: e.kind, qty: 0, unit: 'EA',
            size: sSize, size2: '', sched: '', spec: '', mat: 'CS',
            rating: '', cc: 0, cut: 0, weight: 0
          });
          sr.qty += 1;

        } else if (e.k === 'olet') {
          var host = M.byId(pg, e.host);
          var runSize = host ? host.size : e.size2;
          var k3 = ['olet', e.kind, e.spec, runSize, e.size2].join('|');
          var oc3 = C.comp(e.kind);
          if (oc3.cp === 'ts') {
            /* A test station: the station, a Cadweld for every lead, and the lead wire. */
            var tt = TS_TYPES[e.ts || 'P'] || TS_TYPES.P, lf = parseFloat(e.leadFt) || 15;
            put(['cpts', tt[0]].join('|'), { group: 'Buried', kind: e.kind, qty: 0, unit: 'EA', size: '', size2: '', sched: '', spec: '', mat: '', rating: '', derived: false,
              descOverride: 'CP TEST STATION, ' + tt[0] + ', W/ TERMINAL BOARD & LOCKING CAP', cc: 0, cut: 0, weight: 0 }).qty += 1;
            put(['cpcw', runSize].join('|'), { group: 'Buried', kind: 'cpCadweld', qty: 0, unit: 'EA', size: runSize, size2: '', sched: '', spec: '', mat: '', rating: '', derived: true,
              descOverride: 'EXOTHERMIC WELD CONNECTION (CADWELD OR EQ), #12 AWG TO ' + runSize + '" PIPE, W/ MOLD, WELD METAL & COATING REPAIR CAP', cc: 0, cut: 0, weight: 0 }).qty += tt[1];
            put('cpwire', { group: 'Buried', kind: 'cpCadweld', qty: 0, unit: 'FT', size: '', size2: '', sched: '', spec: '', mat: '', rating: '', derived: true,
              descOverride: 'WIRE, #12 AWG STRANDED CU, HMWPE INSULATION, CP TEST LEAD (COLOR CODED)', cc: 0, cut: 0, weight: 0 }).qty += tt[1] * lf;
            return;
          }
          if (oc3.cp === 'weld') {
            put(['cpcw', runSize].join('|'), { group: 'Buried', kind: 'cpCadweld', qty: 0, unit: 'EA', size: runSize, size2: '', sched: '', spec: '', mat: '', rating: '', derived: false,
              descOverride: 'EXOTHERMIC WELD CONNECTION (CADWELD OR EQ), #12 AWG TO ' + runSize + '" PIPE, W/ MOLD, WELD METAL & COATING REPAIR CAP', cc: 0, cut: 0, weight: 0 }).qty += 1;
            return;
          }
          var o = put(k3, {
            group: /^(Grooved|Pigging|Fire|HDPE|Buried)$/.test(oc3.group) ? oc3.group : 'Branch', kind: e.kind, qty: 0, unit: 'EA',
            size: runSize, size2: e.size2, sched: e.sched,
            spec: specName(doc, e.spec), mat: specMat(doc, e.spec, e.kind),
            rating: specRating(doc, e.spec), cc: 0, cut: 0, weight: 0
          });
          o.qty += 1;
        }
      });
      cur = null;
      totals.welds += M.weldPoints(pg).filter(function (w) { return !w.grv; }).length;

      /* A coupling at every grooved joint nobody placed one at. */
      M.grooveJoints(pg, doc).forEach(function (g) {
        totals.grvJoints = (totals.grvJoints || 0) + 1;
        if (!g.implied) return;
        var gk = g.kind === 'flex' ? 'grvCoupFlex' : 'grvCoupRigid';
        var gr = put(['grvcpl', gk, g.spec, g.sz].join('|'), {
          group: 'Grooved', kind: gk, qty: 0, unit: 'EA', size: g.sz, size2: '', sched: '',
          spec: specName(doc, g.spec), mat: specMat(doc, g.spec, gk), rating: specRating(doc, g.spec), derived: true,
          cc: 0, cut: 0, weight: 0
        });
        gr.qty += 1;
      });

      if (doc.settings.autoGaskets) {
        jointPairs(pg).forEach(function (j) {
          totals.joints += 1;
          cur = { pg: pg.id, joint: j.key };
          jointGoods(doc, j.rep, j.els).forEach(function (g) { put(g.key, g.row).qty += g.qty; });
          cur = null;
        });
      }

      /* HDPE and ductile iron joints that bring their own parts. */
      M.weldJoints(pg).forEach(function (w) {
        if (w.jt === 'EF' && w.key.indexOf('p:') === 0) {
          var pp = pg.elements.filter(function (x) { return x.k === 'pipe' && x.ends === 'EF' && x.size === w.sz; })[0];
          var ex = pp ? M.specOf(doc, pp.spec) : null;
          put(['efcpl', w.sz].join('|'), { group: 'HDPE', kind: 'efCoupling', qty: 0, unit: 'EA', size: w.sz, size2: '', sched: '', spec: '',
            mat: ex ? ex.fittingMat || ex.mat : '', rating: '', derived: true, cc: 0, cut: 0, weight: 0 }).qty += 1;
        }
      });
      mechJointGoods(doc, pg).forEach(function (g) { put(g.key, g.row).qty += g.qty; });

      /* Thrust blocks, one line each - every one is its own size. */
      pg.elements.forEach(function (e) {
        if (e.k !== 'fit' || !e.tb) return;
        var th = M.thrustOf(doc, pg, e);
        if (!th) return;
        put('tb|' + pg.id + '|' + e.id, { group: 'Buried', kind: 'thrustBlock', qty: 0, unit: 'EA', size: e.size, size2: '', sched: '', spec: '', mat: '', rating: '', derived: true,
          descOverride: 'CONCRETE THRUST BLOCK TB-' + M.thrustNo(pg, e) + ' AT ' + e.size + '" ' + th.why.toUpperCase() + ', ' +
            (isFinite(th.area) ? th.area.toFixed(1) + ' SQ FT MIN BEARING' : 'BEARING PER ENGINEER (SOIL NOT SUITABLE)') +
            ' (' + Math.round(th.T).toLocaleString('en-US') + ' LB AT ' + th.P + ' PSI, SOIL ' + th.S + ' PSF, SF ' + th.SF + ')',
          cc: 0, cut: 0, weight: 0 }).qty += 1;
      });
    });

    var list = order.map(function (k) { return rows[k]; });
    list.sort(function (a, b) {
      var ga = GROUP_ORDER[a.group] == null ? 9 : GROUP_ORDER[a.group];
      var gb = GROUP_ORDER[b.group] == null ? 9 : GROUP_ORDER[b.group];
      if (ga !== gb) return ga - gb;
      var na = C.nps(a.size), nb = C.nps(b.size);
      if (na !== nb) return nb - na;
      return (a.kind || '').localeCompare(b.kind || '');
    });

    list.forEach(function (r, i) {
      r.no = i + 1;
      r.desc = r.descOverride || C.describe(r.kind, {
        size: r.size, size2: r.size2, sched: r.sched,
        mat: r.mat, rating: r.rating, spec: r.spec, ends: r.ends, bolt: r.bolt, gasket: r.gasket, pipeEnds: r.pipeEnds, ug: r.ug, face: r.face, ringMat: r.mat
      }) + (r.extra ? ', ' + r.extra : '');
      /* The company's item code, and its own description where the code list
         gives one - the BOM then reads like the purchase order. */
      var cd = codeFor(doc, r);
      if (cd) { r.code = cd.code; if (cd.desc) r.desc = cd.desc + (r.extra ? ', ' + r.extra : ''); }
      if (r.ug && !/BURIED/.test(r.desc)) r.desc += ', BURIED (BELOW GROUND)';
      r.qtyText = r.unit === 'FT' ? r.qty.toFixed(2) : String(r.qty);
      if (r.unit === 'FT' && doc.settings.units === 'metric') { r.qtyText = (r.qty * 0.3048).toFixed(2); r.unit = 'M'; }
    });
    totals.items = list.length;

    return { rows: list, totals: totals };
  }

  /* ---- item numbers for the balloons on a drawing sheet ----
     The BOM the sheet's balloons refer to is the one its BOM block shows:
     the whole drawing's (numbered once, on sheet 1) or this sheet's own, by
     the same setting the block reads. Returns the item numbers per element
     id, per bolted joint key, and per pipe line key (spec|size|sch|ends). */
  function itemIndex(doc, pageIndex) {
    var pg = doc.pages[pageIndex];
    var data = build(doc, doc.settings.bomScope === 'doc' ? null : pageIndex);
    var byEl = {}, byJoint = {}, byPipe = {};
    function add(map, k, no) { var l = map[k] = map[k] || []; if (l.indexOf(no) < 0) l.push(no); }
    data.rows.forEach(function (r) {
      (r.src || []).forEach(function (sx) {
        if (!pg || sx.pg !== pg.id) return;
        if (sx.joint) add(byJoint, sx.joint, r.no);
        else { add(byEl, sx.id, r.no); if (sx.pk) add(byPipe, sx.pk, r.no); }
      });
    });
    [byEl, byJoint, byPipe].forEach(function (m) { Object.keys(m).forEach(function (k) { m[k].sort(function (a, b) { return a - b; }); }); });
    return { byEl: byEl, byJoint: byJoint, byPipe: byPipe, rows: data.rows };
  }

  /* Weld and material callouts, listed for the log sheet. */
  /* Every callout, in sheet order, with the element itself so the register
     can edit it in place. `all` is the three lists in one, in the order they
     sit on the sheets; the three by kind are for the register's headings and
     for the CSV, which writes a block per kind because the columns differ. */
  function callouts(doc, pageIndex) {
    var pages = pageIndex == null ? doc.pages : [doc.pages[pageIndex]];
    var welds = [], mats = [], flanges = [], all = [];
    pages.forEach(function (pg, i) {
      var idx = pageIndex == null ? i : pageIndex;
      pg.elements.forEach(function (e) {
        if (e.k !== 'call') return;
        var row = { sheet: idx + 1, pageIndex: idx, el: e, kind: e.kind,
                    text: e.text, text2: e.text2, stencil: e.stencil || '', filled: !!e.fill,
                    date: e.date || '', nde: e.nde || '', result: e.result || '',
                    desc: e.desc || '', by: e.by || '', note: e.note || '', remark: e.remark || '',
                    bolts: e.bolts || '', torqueSpec: e.torqueSpec || '', torque: e.torque || '', wrench: e.wrench || '',
                    rating: e.rating || '', sz: e.sz || '', jt: e.jt || '', field: !!e.field, why: e.why || '' };
        all.push(row);
        if (e.kind === 'weld') welds.push(row);
        else if (e.kind === 'flange') flanges.push(row);
        else mats.push(row);
      });
    });
    return { welds: welds, mats: mats, flanges: flanges, all: all };
  }

  /* The register on its own. The BOM export carries a short callout block
     for anyone who already reads it that way; this is the full record, one
     block per kind with that kind's columns, for the weld map and the NDE
     log that get kept beside the drawing. */
  function registerCsv(doc, pageIndex) {
    var co = callouts(doc, pageIndex);
    var lines = [];
    function block(title, head, rows, pick) {
      if (!rows.length) return;
      if (lines.length) lines.push('');
      lines.push(title);
      lines.push(head.join(','));
      rows.forEach(function (r) { lines.push(pick(r).map(csvEscape).join(',')); });
    }
    block('WELDS', ['SHEET', 'WELD NO', 'AT', 'JOINT', 'SIZE', 'SHOP/FIELD', 'HEAT NO', 'WELDER STENCIL', 'DATE', 'NDE NO', 'RESULT', 'NDE COMPLETE', 'PWHT', 'HARDNESS HB', 'REMARK', 'MARKED'],
          co.welds, function (r) { return [r.sheet, r.text, r.why, r.jt, r.sz, r.jt ? (r.field ? 'FIELD' : 'SHOP') : '', r.text2, r.stencil, r.date, r.nde, r.result, (r.el.ndeDone || []).join(' '), r.el.pwht || '', r.el.hb || '', r.remark, r.filled ? 'YES' : '']; });
    block('MATERIALS', ['SHEET', 'MARK', 'HEAT NO', 'DESCRIPTION', 'REMARK', 'MARKED'],
          co.mats, function (r) { return [r.sheet, r.text, r.text2, r.desc, r.remark, r.filled ? 'YES' : '']; });
    block('FLANGES', ['SHEET', 'FLANGE NO', 'AT', 'SIZE', 'RATING', 'BOLTS', 'TORQUE REQUIRED', 'TORQUE ACHIEVED', 'WRENCH', 'BOLTED BY', 'DATE', 'NOTE', 'REMARK', 'MARKED'],
          co.flanges, function (r) { return [r.sheet, r.text, r.why, r.sz, r.rating, r.bolts, r.torqueSpec, r.torque, r.wrench, r.by, r.date, r.note, r.remark, r.filled ? 'YES' : '']; });
    return lines.join('\r\n');
  }

  /* Every spool, with what is in it. No weight per spool: the number that gets
     used is the one for the whole line, and a per-spool figure derived from
     pipe alone - no fittings, no valves, no bolts - reads like a lift weight
     while being nothing of the kind. */
  function spoolList(doc, pageIndex) {
    var pages = pageIndex == null ? doc.pages : [doc.pages[pageIndex]];
    var out = [];
    pages.forEach(function (pg, i) {
      var sheetNo = pageIndex == null ? i + 1 : pageIndex + 1;
      var byTag = {};
      M.pipes(pg).forEach(function (p) {
        if (!p.spool) return;
        var r = byTag[p.spool];
        if (!r) {
          r = byTag[p.spool] = { sheet: sheetNo, tag: p.spool, legs: 0, cc: 0, cut: 0, sizes: {} };
          out.push(r);
        }
        var cut = cutLength(pg, p, doc.settings);
        r.legs += 1; r.cc += p.len; r.cut += cut;
        r.sizes[p.size] = 1;
      });
    });
    out.forEach(function (r) {
      var pg = doc.pages[r.sheet - 1];
      if (pg) { var se = spoolEls(pg, r.tag); r.wt = massOf(doc, pg, se.els).total; }
      r.size = Object.keys(r.sizes).sort(function (a, b) { return C.nps(b) - C.nps(a); })[0] || '';
      r.ccFt = G.toFeet(r.cc); r.cutFt = G.toFeet(r.cut);
    });
    out.sort(function (a, b) { return String(a.tag).localeCompare(String(b.tag), undefined, { numeric: true }); });
    return out;
  }

  /* Every support, with where it is. The location is the whole point: a shoe
     welded to the wrong place on the spool is scrap, and "somewhere on the
     bottom run" is not a location. Distance is measured from the start of the
     run it is on, and the elevation is the pipe centerline where it sits. */
  function supportList(doc, pageIndex) {
    var pages = pageIndex == null ? doc.pages : [doc.pages[pageIndex]];
    var out = [];
    pages.forEach(function (pg, i) {
      var sheetNo = pageIndex == null ? i + 1 : pageIndex + 1;
      pg.elements.forEach(function (e) {
        if (e.k !== 'sup') return;
        var host = M.byId(pg, e.host);
        var ev = M.supportElevs(doc, pg, e);
        out.push({
          sheet: sheetNo, tag: e.tag || '', type: C.label(e.kind),
          line: host ? (host.tag || host.size + '" run') : '',
          size: host ? host.size : '',
          at: host ? G.feetInches(e.t * host.len) : '',
          cl: G.feetInches(ev.cl), bop: G.feetInches(ev.bop),
          steel: G.feetInches(ev.steel), height: G.feetInches(ev.height),
          up: ev.up, face: e.face || '', note: e.note || ''
        });
      });
    });
    out.sort(function (a, b) { return String(a.tag).localeCompare(String(b.tag), undefined, { numeric: true }); });
    return out;
  }

  /* Every tagged valve on the drawing, for the valve list. */
  function valveList(doc, pageIndex) {
    var pages = pageIndex == null ? doc.pages : [doc.pages[pageIndex]];
    var out = [];
    pages.forEach(function (pg, i) {
      var sheetNo = pageIndex == null ? i + 1 : pageIndex + 1;
      pg.elements.forEach(function (e) {
        if (e.k !== 'fit') return;
        var c = C.comp(e.kind);
        if (c.group !== 'Valve' || !e.tag) return;
        var sp = M.specOf(doc, e.spec);
        out.push({
          sheet: sheetNo, tag: e.tag, type: c.label, size: e.size,
          ends: e.ends || 'BW', rating: sp.rating || '', spec: sp.name || '',
          stem: M.stemLabel(e.stem || '') === 'Not stated' ? '' : M.stemLabel(e.stem || '')
        });
      });
    });
    out.sort(function (a, b) { return a.tag.localeCompare(b.tag, undefined, { numeric: true }); });
    return out;
  }

  function csvEscape(v) {
    v = v == null ? '' : String(v);
    return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }

  function toCsv(doc, pageIndex) {
    var b = build(doc, pageIndex);
    var head = ['ITEM', 'QTY', 'UNIT', 'CODE', 'DESCRIPTION', 'SIZE', 'SCH', 'SPEC', 'MATERIAL', 'RATING', 'WT (LB)'];
    var lines = [head.join(',')];
    b.rows.forEach(function (r) {
      lines.push([
        r.no, r.qtyText, r.unit, r.code || '', r.desc, r.size + (r.size2 ? ' x ' + r.size2 : ''),
        r.sched, r.spec, r.mat, r.rating, r.weight ? r.weight.toFixed(1) : ''
      ].map(csvEscape).join(','));
    });
    lines.push('');
    lines.push(['', '', '', 'TOTAL PIPE C-C (FT)', b.totals.pipeFt.toFixed(2)].map(csvEscape).join(','));
    lines.push(['', '', '', 'TOTAL PIPE CUT (FT)', b.totals.cutFt.toFixed(2)].map(csvEscape).join(','));
    lines.push(['', '', '', 'EST. PIPE WEIGHT (LB)', b.totals.weight.toFixed(0)].map(csvEscape).join(','));
    lines.push(['', '', '', 'WELD POINTS', b.totals.welds].map(csvEscape).join(','));

    var spls = spoolList(doc, pageIndex);
    if (spls.length) {
      lines.push('');
      lines.push(['SHEET', 'SPOOL', 'LARGEST SIZE', 'LEGS', 'C-C FT', 'CUT FT'].join(','));
      spls.forEach(function (v) {
        lines.push([v.sheet, v.tag, v.size ? v.size + '"' : '', v.legs,
                    v.ccFt.toFixed(2), v.cutFt.toFixed(2)].map(csvEscape).join(','));
      });
    }

    var sups = supportList(doc, pageIndex);
    if (sups.length) {
      lines.push('');
      lines.push(['SHEET', 'SUPPORT MARK', 'TYPE', 'FACES', 'LINE', 'SIZE', 'FROM RUN START',
                  'PIPE CL EL', 'BOP EL', 'STEEL EL', 'HEIGHT', 'NOTE'].join(','));
      sups.forEach(function (v) {
        lines.push([v.sheet, v.tag, v.type, v.face, v.line, v.size ? v.size + '"' : '', v.at,
                    v.cl, v.bop, v.steel, v.height, v.note].map(csvEscape).join(','));
      });
    }

    var valves = valveList(doc, pageIndex);
    if (valves.length) {
      lines.push('');
      lines.push(['SHEET', 'VALVE TAG', 'TYPE', 'SIZE', 'ENDS', 'STEM', 'RATING', 'SPEC'].join(','));
      valves.forEach(function (v) {
        lines.push([v.sheet, v.tag, v.type, v.size + '"', v.ends, v.stem, v.rating, v.spec].map(csvEscape).join(','));
      });
    }

    var co = callouts(doc, pageIndex);
    if (co.all.length) {
      lines.push('');
      /* STENCIL is its own column rather than being folded into the second
         line. The weld log is what gets read against the welder register, and
         a column that sometimes holds a heat number and sometimes a stencil
         cannot be checked against anything. Blank on a material callout,
         because a heat number has no welder. The full record - dates, NDE
         numbers, results - is the register export. */
      lines.push(['SHEET', 'TYPE', 'CALLOUT', 'SECOND LINE', 'STENCIL', 'MARKED'].join(','));
      co.all.forEach(function (w) {
        lines.push([w.sheet, w.kind.toUpperCase(), w.text, w.text2, w.kind === 'weld' ? w.stencil : '',
                    w.filled ? 'YES' : ''].map(csvEscape).join(','));
      });
    }
    return lines.join('\r\n');
  }

  /* =====================================================================
     SPOOL SHEETS

     A spool sheet is a sheet that FOLLOWS a drawing sheet, like a map: it
     shows one spool - what leaves the shop in one piece - on its own, fitted
     to the paper, with every piece of pipe marked and a cut list beside it.
     It is derived, never copied, so a leg changed on the drawing is changed
     on the spool sheet the next time anybody looks at it.
     ===================================================================== */
  function k3(p) { return [0, 1, 2].map(function (i) { return Math.round(p[i] * 8); }).join(','); }

  function pageById(doc, id) {
    for (var i = 0; i < doc.pages.length; i++) if (doc.pages[i].id === id) return doc.pages[i];
    return null;
  }

  function spoolSource(doc, pg) { return pg && pg.spool ? pageById(doc, pg.spool.of) : null; }

  /* The pipes of one spool and everything that belongs with them. */
  /* A fitting where two spools meet - an elbow with the field weld on one
     of its ends - is welded into ONE of them in the shop. It goes with the
     first spool that reaches it, and is drawn and listed there only; the
     next spool starts at its face. */
  function spoolEls(src, tag) {
    var pipes = M.pipes(src).filter(function (p) { return p.spool === tag; });
    var ids = {}, keys = {}, firstAt = {};
    M.pipes(src).forEach(function (p) {
      [M.pipeStart(p), M.pipeEnd(p)].forEach(function (q) {
        var k = k3(q), t = p.spool || '';
        if (firstAt[k] == null || String(t).localeCompare(String(firstAt[k]), undefined, { numeric: true }) < 0) firstAt[k] = t;
      });
    });
    pipes.forEach(function (p) {
      ids[p.id] = 1;
      keys[k3(M.pipeStart(p))] = 1; keys[k3(M.pipeEnd(p))] = 1;
    });
    var els = [];
    src.elements.forEach(function (e) {
      if (e.k === 'pipe') { if (ids[e.id]) els.push(e); return; }
      if ((e.k === 'fit' || e.k === 'olet') && e.host) { if (ids[e.host]) els.push(e); return; }
      if (e.k === 'fit') { var kf = k3(M.resolve(src, e).p); if (keys[kf] && firstAt[kf] === tag) els.push(e); return; }
      if (e.k === 'fw' && e.p) { if (keys[k3(e.p)]) els.push(e); }
    });
    return { pipes: pipes, els: els };
  }

  /* Reading order, the way the weld map numbers things: across, then down. */
  function sheetOrder(list, at) {
    return list.slice().sort(function (a, b) {
      var pa = G.proj(at(a)), pb = G.proj(at(b));
      var ba = Math.floor(pa[1] / 24), bb = Math.floor(pb[1] / 24);
      return ba !== bb ? ba - bb : pa[0] - pb[0];
    });
  }

  /* ---- pieces as they are cut, bends included ----
     Pipe that is bent is ONE length: the straights either side of a bend and
     the arc round it are cut together and bent after. So pieces joined by a
     pipe bend come back as one developed piece, and each bend carries where
     it starts along that piece - the mark the bender works to. */
  function developedPieces(doc, src, pipes) {
    var raw = [];
    sheetOrder(pipes, function (p) { return M.pointOnPipe(p, 0.5); }).forEach(function (pipe) {
      pipeParts(src, pipe, doc.settings).pieces.forEach(function (pc) { raw.push({ pipe: pipe, pc: pc }); });
    });
    var byBend = {};
    raw.forEach(function (r, i) {
      [r.pc.fromEl, r.pc.toEl].forEach(function (el) {
        if (el && el.kind === 'bend') (byBend[el.id] = byBend[el.id] || { el: el, list: [] }).list.push(i);
      });
    });
    function links(i) {
      var pc = raw[i].pc, out = [];
      [pc.fromEl, pc.toEl].forEach(function (el) {
        if (el && el.kind === 'bend' && byBend[el.id] && byBend[el.id].list.length === 2) {
          var l = byBend[el.id].list;
          out.push({ bend: el, other: l[0] === i ? l[1] : l[0] });
        }
      });
      return out;
    }
    var used = {}, out = [], n = 0, bn = 0;
    raw.forEach(function (r0, i0) {
      if (used[i0]) return;
      /* walk to one end of the chain first */
      var start = i0, prev = null, guard = 0, seen = {};
      seen[i0] = 1;
      while (links(i0).length === 2 && guard++ < 500) {
        var ls = links(start).filter(function (l) { return l.bend !== prev; });
        if (!ls.length || seen[ls[0].other]) break;
        prev = ls[0].bend; start = ls[0].other; seen[start] = 1;
        if (links(start).length < 2) break;
      }
      /* then along it, end to end */
      var cur = start, via = null, cursor = 0, bends = [], parts = [], sumRaw = 0, sumAllow = 0;
      guard = 0;
      while (cur != null && !used[cur] && guard++ < 500) {
        used[cur] = 1;
        var pc = raw[cur].pc;
        parts.push(raw[cur]);
        cursor += pc.cut; sumRaw += pc.raw; sumAllow += pc.allow;
        var nextL = links(cur).filter(function (l) { return l.bend !== via && !used[l.other]; })[0];
        if (!nextL) break;
        var exit = nextL.bend, arc = arcLength(exit), ang = M.fitTurnAngle(exit);
        bn++;
        bends.push({ el: exit, mark: 'B' + bn, markAt: cursor, arc: arc, angle: ang == null ? 90 : ang,
                     R: C.bendRadius('bend', exit.size, exit.bendR), D: exit.bendR || 3 });
        cursor += arc;
        via = exit; cur = nextL.other;
      }
      n++;
      var first = parts[0];
      var piece = { no: n, mark: 'P' + n, pipe: first.pipe, parts: parts, bends: bends,
                    pc: { raw: sumRaw, allow: sumAllow, cut: cursor, len: cursor - sumAllow },
                    at: M.pointOnPipe(first.pipe, ((first.pc.a + first.pc.b) / 2) / (first.pipe.len || 1)) };
      bends.forEach(function (b) { b.piece = piece.mark; });
      out.push(piece);
    });
    return out;
  }

  /* Estimated weight and centre of gravity of a set of elements on `pg`. */
  function massOf(doc, pg, els) {
    var W = 0, wPipe = 0, m = [0, 0, 0];
    function addAt(w, p) { if (!(w > 0) || !p) return; W += w; m[0] += w * p[0]; m[1] += w * p[1]; m[2] += w * p[2]; }
    els.forEach(function (e) {
      var sp = M.specOf(doc, e.spec);
      if (e.k === 'pipe') {
        var lbf = C.lbPerFoot(e.size, e.sched, C.partMat(sp, 'pipe'));
        pipeParts(pg, e, doc.settings).pieces.forEach(function (pc) {
          var w = lbf * pc.cut / 12; wPipe += w;
          addAt(w, M.pointOnPipe(e, ((pc.a + pc.b) / 2) / (e.len || 1)));
        });
      } else if (e.k === 'fit' || e.k === 'olet') {
        var r = M.resolve(pg, e), host = e.host ? M.byId(pg, e.host) : null;
        var size = e.k === 'olet' ? (host ? host.size : e.size2) : e.size;
        addAt(C.estWeight(e.kind, size, e.size2, e.sched || (host && host.sched), sp.rating, e.ends, C.partMat(sp, e.kind), M.fitTurnAngle(e), e.bendR), r.p);
      }
    });
    var vp = { id: pg.id, scale: pg.scale, origin: pg.origin, elements: els };
    if (doc.settings.autoGaskets) boltedJoints(vp).forEach(function (e) {
      var sp = M.specOf(doc, e.spec);
      addAt(C.estWeight('boltSet', e.size, '', '', sp.rating) + C.estWeight('gasket', e.size), M.resolve(pg, e).p);
    });
    return { total: W, pipe: wPipe, fittings: W - wPipe, cg: W > 0 ? [m[0] / W, m[1] / W, m[2] / W] : null };
  }

  /* Everything a spool sheet draws, fitted into `area` (sheet units). Writes
     the fitted scale and origin onto the spool sheet itself, so the pointer
     maths on that sheet agrees with what is drawn on it. */
  function spoolView(doc, pg, area) {
    var src = spoolSource(doc, pg);
    if (!src) return { missing: true };
    var tag = pg.spool.tag;
    var sv = spoolEls(src, tag);
    if (!sv.pipes.length) return { src: src, tag: tag, empty: true };
    var min = [1e9, 1e9], max = [-1e9, -1e9];
    function grow(p3) {
      var s = G.proj(p3);
      min[0] = Math.min(min[0], s[0]); min[1] = Math.min(min[1], s[1]);
      max[0] = Math.max(max[0], s[0]); max[1] = Math.max(max[1], s[1]);
    }
    sv.pipes.forEach(function (p) { grow(M.pipeStart(p)); grow(M.pipeEnd(p)); });
    var w = Math.max(1, max[0] - min[0]), h = Math.max(1, max[1] - min[1]);
    var aw = area.x1 - area.x0, ah = area.y1 - area.y0;
    var fit = Math.min(aw / w, ah / h), scale = null;
    M.SCALES.forEach(function (s) { if (scale == null && s.v <= fit) scale = s.v; });
    if (scale == null) scale = fit;                 /* bigger than the smallest preset: NTS */
    var cx = (area.x0 + area.x1) / 2, cy = (area.y0 + area.y1) / 2;
    var mx = (min[0] + max[0]) / 2, my = (min[1] + max[1]) / 2;
    var origin = [cx - mx * scale, cy - my * scale];
    pg.scale = scale; pg.origin = origin;
    var vpg = { id: src.id, name: src.name, scale: scale, origin: origin, elements: sv.els };

    /* Pieces, numbered in reading order of the run they are cut from, with
       pipe bends folded into developed lengths. */
    var pieces = developedPieces(doc, src, sv.pipes), bends = [];
    pieces.forEach(function (p) { bends = bends.concat(p.bends); });
    var mass = massOf(doc, src, sv.els);

    var tmp = { pages: [vpg], specs: doc.specs, settings: doc.settings, meta: doc.meta, active: doc.active };
    var bomData = build(tmp, 0);
    /* Field welds are the field weld marks on its ends - one each, whatever
       fitting they sit on. Everything else that joins inside it is shop. */
    var joints = M.weldJoints(vpg), field = 0, fwN = 0;
    joints.forEach(function (j) { if (j.field) field++; });
    sv.els.forEach(function (e) { if (e.k === 'fw') fwN++; });
    return { src: src, tag: tag, vpg: vpg, pieces: pieces, bends: bends, mass: mass, bom: bomData,
             shopWelds: joints.length - field + Math.max(0, field - fwN), fieldWelds: fwN, scale: scale };
  }

  /* Every spool tag on a sheet, in the order the spools were numbered. */
  function spoolTags(pg) {
    var seen = {}, out = [];
    M.pipes(pg).forEach(function (p) { if (p.spool && !seen[p.spool]) { seen[p.spool] = 1; out.push(p.spool); } });
    out.sort(function (a, b) { return String(a).localeCompare(String(b), undefined, { numeric: true }); });
    return out;
  }

  /* The cut list of a whole drawing, piece by piece - for the CSV. */
  function cutListCsv(doc) {
    var lines = [['SHEET', 'SPOOL', 'PIECE', 'SIZE', 'SCH', 'MATERIAL', 'C-C / RAW', 'TAKE-OUTS', 'FW ALLOW', 'CUT LENGTH', 'CUT (IN)'].join(',')];
    doc.pages.forEach(function (pg, i) {
      if (pg.map || pg.spool) return;
      var byTag = {};
      M.pipes(pg).forEach(function (p) { (byTag[p.spool || '(unnumbered)'] = byTag[p.spool || '(unnumbered)'] || []).push(p); });
      Object.keys(byTag).sort(function (a, b) { return a.localeCompare(b, undefined, { numeric: true }); }).forEach(function (tag) {
        developedPieces(doc, pg, byTag[tag]).forEach(function (p) {
          var pc = p.pc, pipe = p.pipe;
          lines.push([i + 1, tag, p.mark, pipe.size + '"', pipe.sched, specMat(doc, pipe.spec, 'pipe') +
                        (p.bends.length ? ' + ' + p.bends.length + ' BEND' + (p.bends.length > 1 ? 'S' : '') + ' (DEVELOPED)' : ''),
                      G.feetInches(pc.raw), G.feetInches(Math.max(0, pc.raw - pc.len)), pc.allow ? G.feetInches(pc.allow) : '',
                      G.feetInches(pc.cut), pc.cut.toFixed(3)].map(csvEscape).join(','));
          p.bends.forEach(function (b) {
            lines.push(['', '', '  ' + b.mark, 'BEND ' + Math.round(b.angle) + '\u00b0', b.D + 'D (R ' + G.feetInches(b.R) + ')', 'ON ' + p.mark,
                        'START OF BEND AT ' + G.feetInches(b.markAt), 'ARC ' + G.feetInches(b.arc), '', '', ''].map(csvEscape).join(','));
          });
        });
      });
    });
    return lines.join('\r\n');
  }

  A.Fab = { developedPieces: developedPieces, massOf: massOf, pipeParts: pipeParts, spoolSource: spoolSource, spoolEls: spoolEls, spoolView: spoolView,
            spoolTags: spoolTags, cutListCsv: cutListCsv, pageById: pageById, sheetOrder: sheetOrder };

  /* =====================================================================
     PCF - the piping component file

     The plain-text interchange ISOGEN reads, and with it SmartPlant, Plant
     3D, Spoolgen, CADWorx and most fabrication software. One component per
     block: its type on a line of its own, then indented attributes - the end
     points with their bore, a centre point for anything that turns, a branch
     point for anything that branches, and an SKEY naming the symbol.

     Written in millimetres with inch bores, which is what most PCFs in the
     field are. Read in either. Every component carries
     COMPONENT-ATTRIBUTE10 ISOSKETCH:<kind>, so a file written here comes
     back exactly; a file from anywhere else is read off its types and SKEYs.

     The geometry has to close: a pipe ends where the fitting begins, so the
     pieces come from pipeParts with the REAL take-outs whatever the BOM
     setting says, and the field-fit allowance (a shop practice, not a
     dimension) is left out.
     ===================================================================== */
  var PCF_KIND = {
    elbow90: ['ELBOW', 'EL'], elbow90sr: ['ELBOW', 'EL'], elbow45: ['ELBOW', 'EL'], streetElbow: ['ELBOW', 'EL'], bend: ['BEND', 'BE'],
    tee: ['TEE', 'TE'], teeRed: ['TEE', 'TE'], cross: ['CROSS', 'CR'],
    redCon: ['REDUCER-CONCENTRIC', 'RC'], redEcc: ['REDUCER-ECCENTRIC', 'RE'], swage: ['REDUCER-CONCENTRIC', 'RC'],
    bushing: ['REDUCER-CONCENTRIC', 'RC'], redInsert: ['REDUCER-CONCENTRIC', 'RC'],
    capBw: ['CAP', 'KA'], plug: ['CAP', 'PL'], coupling: ['COUPLING', 'CP'], halfCoup: ['COUPLING', 'CP'], union: ['UNION', 'UN'],
    nipple: ['MISC-COMPONENT', 'NI'], hexNipple: ['MISC-COMPONENT', 'NI'],
    flangeWn: ['FLANGE', 'FLWN', 1], flangeSo: ['FLANGE', 'FLSO', 1], flangeThd: ['FLANGE', 'FLSC', 1], flangeBl: ['FLANGE-BLIND', 'FLBL', 1],
    orificeFl: ['FLANGE', 'FOWN', 1], specBlind: ['MISC-COMPONENT', 'SPBL', 1], gasket: ['GASKET', 'GK', 1],
    valveGate: ['VALVE', 'VT'], valveGlobe: ['VALVE', 'VG'], valveBall: ['VALVE', 'VB'], valveCheck: ['VALVE', 'CK'],
    valveBfly: ['VALVE', 'VY'], valvePlug: ['VALVE', 'VP'], valveNeedle: ['VALVE', 'VN'], valveRelief: ['VALVE-ANGLE', 'VR'], valveControl: ['VALVE', 'CV'],
    instPI: ['OLET', 'IPSC', 1], instPT: ['OLET', 'IPSC', 1], instTI: ['OLET', 'ITSC', 1], instTT: ['OLET', 'ITSC', 1], instSP: ['OLET', 'ISSC', 1], instVD: ['OLET', 'IVSC', 1],
    weldolet: ['OLET', 'WTBW', 1], threadolet: ['OLET', 'TOSC', 1], sockolet: ['OLET', 'SKSW', 1], elbolet: ['OLET', 'EBBW', 1],
    nipolet: ['OLET', 'NPSC', 1], saddle: ['OLET', 'SDBW', 1], stubIn: ['TEE-STUB', 'TSBW', 1],
    grvCoupRigid: ['COUPLING', 'CPGR', 1], grvCoupFlex: ['COUPLING', 'CPGR', 1], grvRedCoup: ['REDUCER-CONCENTRIC', 'RCGR', 1],
    grvFlgAdapter: ['FLANGE', 'FLGR', 1], grvMechTee: ['OLET', 'MTGR', 1], grvMechTeeThd: ['OLET', 'MTSC', 1],
    expBellows: ['MISC-COMPONENT', 'EJ'], expTied: ['MISC-COMPONENT', 'EJ'], expUniversal: ['MISC-COMPONENT', 'EJ'], expHinged: ['MISC-COMPONENT', 'EJ'],
    closureHinged: ['MISC-COMPONENT', 'CLQO', 1], closureThreaded: ['MISC-COMPONENT', 'CLTH', 1], closureYoke: ['MISC-COMPONENT', 'CLYK', 1], closureClamp: ['MISC-COMPONENT', 'CLCR', 1],
    barredTee: ['TEE', 'TE'], pigSignal: ['OLET', 'IPSC', 1],
    expGimbal: ['MISC-COMPONENT', 'EJ'], expRubber: ['MISC-COMPONENT', 'EJ'], expSlip: ['MISC-COMPONENT', 'EJ'], expGrooved: ['MISC-COMPONENT', 'EJ']
  };
  var END_SKEY = { BW: 'BW', SW: 'SW', THD: 'SC', FLG: 'FL', GRV: 'GR' };
  var SKEY_END = { BW: 'BW', SW: 'SW', SC: 'THD', FL: 'FLG', GR: 'GRV' };

  function pcfBore(size) { return String(+C.nps(size).toFixed(3)); }

  function pcfWrite(doc, pageIdxs) {
    var m = doc.meta || {};
    var out = ['ISOGEN-FILES ISOGEN.FLS', 'UNITS-BORE INCH', 'UNITS-CO-ORDS MM', 'UNITS-WEIGHT LBS',
               'UNITS-BOLT-DIA INCH', 'UNITS-BOLT-LENGTH INCH',
               'PIPELINE-REFERENCE ' + (m.lineNo || m.drawingNo || 'LINE-1')];
    function attr(k, v) { if (v != null && String(v).trim() !== '') out.push('    ' + k + ' ' + String(v).replace(/\s+/g, ' ').trim()); }
    attr('PROJECT-IDENTIFIER', m.project);
    attr('AREA', m.area);
    attr('REVISION', M.currentRev(doc));
    if (m.date && /^\d{4}-\d\d-\d\d$/.test(m.date)) attr('DATE-DMY', m.date.slice(8, 10) + '/' + m.date.slice(5, 7) + '/' + m.date.slice(0, 4));
    var sp0 = M.specOf(doc, doc.active.spec);
    attr('PIPING-SPEC', sp0 && sp0.name);

    function mm(v) { return (Math.round(v * 25.4 * 10) / 10).toFixed(1); }
    function pt(p, size) { return mm(p[0]) + ' ' + mm(p[1]) + ' ' + mm(p[2]) + ' ' + pcfBore(size); }
    var n = { comps: 0 };
    function comp(type, lines, e, kind, desc) {
      out.push(type);
      lines.forEach(function (l) { out.push('    ' + l); });
      var sp = M.specOf(doc, e.spec);
      if (desc) attr('ITEM-DESCRIPTION', desc);
      attr('PIPING-SPEC', sp && sp.name);
      if (e.sched) attr('COMPONENT-ATTRIBUTE8', 'SCH:' + e.sched);
      if (e.tag) attr('COMPONENT-ATTRIBUTE9', 'TAG:' + e.tag);
      attr('COMPONENT-ATTRIBUTE10', 'ISOSKETCH:' + kind);
      out.push('    FABRICATION-ITEM');
      n.comps++;
    }
    function describe(e, kind, size) {
      var sp = M.specOf(doc, e.spec);
      return C.describe(kind, { size: size || e.size, size2: e.size2, sched: e.sched, mat: C.partMat(sp, kind),
                                rating: sp.rating, ends: e.ends || 'BW', bolt: C.partMat(sp, 'boltSet'), gasket: C.partMat(sp, 'gasket'), pipeEnds: e.ends });
    }
    function skeyOf(kind, ends) {
      var t = PCF_KIND[kind];
      if (!t) return 'MISC';
      return t[2] ? t[1] : t[1] + (END_SKEY[ends || 'BW'] || 'BW');
    }

    var idxs = pageIdxs || doc.pages.map(function (p, i) { return i; });
    var real = Object.assign({}, doc.settings, { deductTakeouts: true, fwAllow: 0 });
    idxs.forEach(function (i) {
      var pg = doc.pages[i];
      if (!pg || pg.map || pg.spool) return;
      pg.elements.forEach(function (e) {
        if (e.k === 'pipe') {
          var parts = pipeParts(pg, e, real);
          parts.pieces.forEach(function (pc) {
            var a = M.pointOnPipe(e, pc.a / e.len), b = M.pointOnPipe(e, pc.b / e.len);
            comp('PIPE', ['END-POINT ' + pt(a, e.size), 'END-POINT ' + pt(b, e.size)], e, 'pipe', describe(e, 'pipe'));
          });
          parts.items.forEach(function (it) {
            if (it.el.kind === 'nozzle') return;      /* the vessel's, not the line's */
            var f = it.el, t = PCF_KIND[f.kind] || ['MISC-COMPONENT', 'MISC'];
            var a3 = M.pointOnPipe(e, it.a / e.len), b3 = M.pointOnPipe(e, it.b / e.len);
            var sz = f.size || e.size, lines;
            if (t[0] === 'CAP' || t[0] === 'FLANGE-BLIND') {
              /* Closed off: the one end is the end that connects. */
              var tEnd = it.a <= 0.01 ? b3 : a3;
              lines = ['END-POINT ' + pt(tEnd, sz)];
            } else if (/^REDUCER/.test(t[0]) || f.kind === 'swage' || f.kind === 'bushing' || f.kind === 'redInsert') {
              var big = f.rev ? b3 : a3, small = f.rev ? a3 : b3;
              lines = ['END-POINT ' + pt(big, sz), 'END-POINT ' + pt(small, f.size2 || sz)];
            } else {
              lines = ['END-POINT ' + pt(a3, sz), 'END-POINT ' + pt(b3, sz)];
            }
            lines.push('SKEY ' + skeyOf(f.kind, f.ends));
            comp(t[0], lines, Object.assign({ sched: e.sched, spec: e.spec }, f), f.kind, describe(Object.assign({ sched: e.sched }, f), f.kind, sz));
          });
        } else if (e.k === 'fit' && !e.host && e.kind !== 'nozzle') {
          var c = C.comp(e.kind), t2 = PCF_KIND[e.kind] || ['MISC-COMPONENT', 'MISC'];
          var r = M.resolve(pg, e), to = fitTakeout(e, e.size);
          var lines2 = [];
          if (c.turn) {
            lines2.push('END-POINT ' + pt(G.add(r.p, G.mul(e.d, to)), e.size));
            lines2.push('END-POINT ' + pt(G.add(r.p, G.mul(e.d2 || [0, 0, 1], to)), e.size));
            lines2.push('CENTRE-POINT ' + pt(r.p, e.size));
            var ang = Math.round(Math.acos(Math.max(-1, Math.min(1, -G.dot(G.norm(e.d), G.norm(e.d2 || [0, 0, 1]))))) * 180 / Math.PI);
            if (ang && ang !== 90) lines2.push('ANGLE ' + ang);
          } else if (c.branch) {
            var bsz = c.dual ? (e.size2 || e.size) : e.size;
            lines2.push('END-POINT ' + pt(G.add(r.p, G.mul(e.d, -to)), e.size));
            lines2.push('END-POINT ' + pt(G.add(r.p, G.mul(e.d, to)), e.size));
            lines2.push('CENTRE-POINT ' + pt(r.p, e.size));
            lines2.push('BRANCH1-POINT ' + pt(G.add(r.p, G.mul(e.d2 || [0, 0, 1], to)), bsz));
            if ((c.legs || 3) >= 4) lines2.push('BRANCH2-POINT ' + pt(G.add(r.p, G.mul(e.d2 || [0, 0, 1], -to)), bsz));
          } else {
            lines2.push('END-POINT ' + pt(G.add(r.p, G.mul(r.d, -to)), e.size));
            if ((c.legs || 2) >= 2) lines2.push('END-POINT ' + pt(G.add(r.p, G.mul(r.d, to)), e.size));
          }
          lines2.push('SKEY ' + skeyOf(e.kind, e.ends));
          comp(t2[0], lines2, e, e.kind, describe(e, e.kind));
        } else if (e.k === 'olet') {
          var o = M.resolve(pg, e), host = M.byId(pg, e.host);
          var runSz = host ? host.size : e.size2;
          comp((PCF_KIND[e.kind] || ['OLET'])[0], [
            'CENTRE-POINT ' + pt(o.p, runSz),
            'BRANCH1-POINT ' + pt(G.add(o.p, G.mul(e.d, e.stub || 8)), e.size2),
            'SKEY ' + skeyOf(e.kind, 'BW')
          ], Object.assign({ size: runSz }, e), e.kind, describe(Object.assign({ size: runSz }, e), e.kind, runSz));
        } else if (e.k === 'sup') {
          var sr = M.resolve(pg, e), sh = M.byId(pg, e.host);
          out.push('SUPPORT');
          out.push('    CO-ORDS ' + pt(sr.p, sh ? sh.size : '2'));
          out.push('    SKEY ' + (C.comp(e.kind).up ? '01HG' : '01SP'));
          attr('ITEM-DESCRIPTION', C.label(e.kind) + (e.tag ? ' ' + e.tag : ''));
          if (e.tag) attr('COMPONENT-ATTRIBUTE9', 'TAG:' + e.tag);
          attr('COMPONENT-ATTRIBUTE10', 'ISOSKETCH:' + e.kind);
          n.comps++;
        } else if (e.k === 'fw' && e.p) {
          var near = M.pipes(pg).filter(function (p) { return G.eq3(M.pipeStart(p), e.p, 0.05) || G.eq3(M.pipeEnd(p), e.p, 0.05); })[0];
          out.push('WELD');
          out.push('    END-POINT ' + pt(e.p, near ? near.size : '2'));
          out.push('    END-POINT ' + pt(e.p, near ? near.size : '2'));
          out.push('    SKEY WF');
          attr('COMPONENT-ATTRIBUTE10', 'ISOSKETCH:fw');
          out.push('    ERECTION-ITEM');
          n.comps++;
        }
      });
    });
    return { text: out.join('\r\n') + '\r\n', count: n.comps };
  }

  /* ---- reading one ---- */
  function nearestSize(inches) {
    var best = C.SIZES[0], bd = 1e9;
    C.SIZES.forEach(function (s) { var d = Math.abs(s.nps - inches); if (d < bd) { bd = d; best = s; } });
    return best.k;
  }

  function snapDir(v) {
    var u = G.norm(v), best = null, bd = 0.9995;
    G.ALL_DIRS.forEach(function (d) { var s = G.dot(d.v, u); if (s > bd) { bd = s; best = d.v; } });
    return best ? best.slice() : u;
  }
  function r16(v) { return Math.round(v * 16) / 16; }

  function kindFromPcf(c) {
    var a = c.attrs['COMPONENT-ATTRIBUTE10'] || '';
    var mm = String(a).match(/ISOSKETCH:(\w+)/);
    if (mm) return mm[1];
    var sk = (c.skey || '').toUpperCase(), t = c.type;
    if (t === 'PIPE') return 'pipe';
    if (t === 'ELBOW') {
      var ang = parseFloat(c.attrs.ANGLE);
      if (isNaN(ang) && c.eps.length === 2 && c.cp) {
        var u = G.norm(G.sub(c.eps[0].p, c.cp)), v = G.norm(G.sub(c.eps[1].p, c.cp));
        ang = 180 - Math.acos(Math.max(-1, Math.min(1, G.dot(u, v)))) * 180 / Math.PI;
      }
      return Math.abs(ang - 45) < 10 ? 'elbow45' : 'elbow90';
    }
    if (t === 'BEND') return 'bend';
    if (t === 'TEE') return (c.bps[0] && c.eps[0] && Math.abs(c.bps[0].bore - c.eps[0].bore) > 0.01) ? 'teeRed' : 'tee';
    if (t === 'CROSS') return 'cross';
    if (t === 'REDUCER-CONCENTRIC') return 'redCon';
    if (t === 'REDUCER-ECCENTRIC') return 'redEcc';
    if (t === 'FLANGE') return /^FLSO/.test(sk) ? 'flangeSo' : /^FLSC|^FLTH/.test(sk) ? 'flangeThd' : /^FO/.test(sk) ? 'orificeFl' : 'flangeWn';
    if (t === 'FLANGE-BLIND') return 'flangeBl';
    if (t === 'GASKET') return 'gasket';
    if (t === 'VALVE') {
      var VP = { CV: 'valveControl', VT: 'valveGate', VG: 'valveGlobe', VB: 'valveBall', CK: 'valveCheck', VC: 'valveCheck', VY: 'valveBfly', VP: 'valvePlug', VN: 'valveNeedle', VR: 'valveRelief' };
      return VP[sk.slice(0, 2)] || 'valveGate';
    }
    if (t === 'VALVE-ANGLE') return 'valveRelief';
    if (t === 'CAP') return /^PL/.test(sk) ? 'plug' : 'capBw';
    if (t === 'COUPLING') return 'coupling';
    if (t === 'UNION') return 'union';
    if (t === 'OLET') return /^TO|^TH/.test(sk) ? 'threadolet' : /^SK|^SO/.test(sk) ? 'sockolet' : /^EB|^EL/.test(sk) ? 'elbolet' : /^NP|^NI/.test(sk) ? 'nipolet' : 'weldolet';
    if (t === 'TEE-STUB') return 'stubIn';
    if (t === 'SUPPORT') return /HG|HA/.test(sk) ? 'supHanger' : 'supShoe';
    if (t === 'WELD') return /^WF|FW/.test(sk) ? 'fw' : null;
    return null;
  }

  function endsFromSkey(sk, kind) {
    var e = SKEY_END[String(sk || '').slice(-2).toUpperCase()];
    if (e) return e;
    var c = C.comp(kind);
    return c.group === 'Flange' ? 'BW' : 'BW';
  }

  function pcfParse(text) {
    var lines = String(text || '').split(/\r?\n/);
    var head = {}, comps = [], cur = null;
    lines.forEach(function (raw) {
      if (!raw.trim()) return;
      var indented = /^\s/.test(raw), line = raw.trim();
      var sp = line.indexOf(' '), key = (sp < 0 ? line : line.slice(0, sp)).toUpperCase(), val = sp < 0 ? '' : line.slice(sp + 1).trim();
      if (!indented) {
        if (/^(ISOGEN-FILES|UNITS-|PIPELINE-REFERENCE|MESSAGE-)/.test(key)) { head[key] = val; cur = key === 'PIPELINE-REFERENCE' ? { head: true } : null; return; }
        cur = { type: key, eps: [], bps: [], cp: null, co: null, skey: '', attrs: {} };
        comps.push(cur);
        return;
      }
      if (!cur) return;
      if (cur.head) { head[key] = val; return; }
      if (key === 'END-POINT' || key === 'CENTRE-POINT' || key === 'CENTER-POINT' || /^BRANCH\d-POINT$/.test(key) || key === 'CO-ORDS') {
        var nums = val.split(/\s+/).map(parseFloat);
        var rec = { p: [nums[0], nums[1], nums[2]], bore: nums[3] };
        if (key === 'END-POINT') cur.eps.push(rec);
        else if (/^BRANCH/.test(key)) cur.bps.push(rec);
        else if (key === 'CO-ORDS') cur.co = rec;
        else cur.cp = rec;
      } else if (key === 'SKEY') cur.skey = val;
      else cur.attrs[key] = val;
    });
    return { head: head, comps: comps };
  }

  /* Build a sheet from a PCF. Returns { page, made, skipped }. */
  function pcfRead(doc, text, name) {
    var P = pcfParse(text), H = P.head;
    if (!P.comps.length) throw new Error('no components found - is this a PCF?');
    var cu = String(H['UNITS-CO-ORDS'] || 'MM').toUpperCase(), bu = String(H['UNITS-BORE'] || 'MM').toUpperCase();
    var kc = /INCH/.test(cu) ? 1 : 1 / 25.4, kb = /INCH/.test(bu) ? 1 : 1 / 25.4;
    var line = H['PIPELINE-REFERENCE'] || '';
    var pg = M.newPage(name || line || 'PCF import');

    var specByName = {};
    doc.specs.forEach(function (s) { specByName[String(s.name).toUpperCase()] = s; });
    var defSpec = M.specOf(doc, doc.active.spec);
    function specFor(c) {
      var nm = String(c.attrs['PIPING-SPEC'] || H['PIPING-SPEC'] || '').toUpperCase();
      return specByName[nm] || defSpec;
    }
    function schedFor(c, size, sp) {
      var a = String(c.attrs['COMPONENT-ATTRIBUTE8'] || '').match(/SCH:(\S+)/);
      var s = a ? a[1] : (sp.sched || doc.active.sched || '40');
      var ok = C.schedulesFor(size);
      return ok.indexOf(s) >= 0 ? s : (ok.indexOf('40') >= 0 ? '40' : ok[0] || s);
    }
    function conv(rec) { return rec ? { p: rec.p.map(function (v) { return r16(v * kc); }), size: nearestSize((rec.bore || 0) * kb) } : null; }

    var made = { pipe: 0, fit: 0, olet: 0, sup: 0, fw: 0 }, skipped = {};
    var straight = [], turns = [], olets = [], sups = [], welds = [];
    P.comps.forEach(function (c) {
      var kind = kindFromPcf(c);
      if (!kind) { skipped[c.type] = (skipped[c.type] || 0) + 1; return; }
      var it = { c: c, kind: kind, eps: c.eps.map(conv), cp: conv(c.cp), bps: c.bps.map(conv), co: conv(c.co), sp: specFor(c) };
      var tagA = String(c.attrs['COMPONENT-ATTRIBUTE9'] || '').match(/TAG:(.+)$/);
      it.tag = tagA ? tagA[1].trim() : '';
      if (kind === 'fw') welds.push(it);
      else if (c.type === 'SUPPORT' || C.comp(kind).support) sups.push(it);
      else if (c.type === 'OLET' || c.type === 'TEE-STUB' || C.comp(kind).onPipe) olets.push(it);
      else if (c.type === 'ELBOW' || c.type === 'BEND' || c.type === 'TEE' || c.type === 'CROSS' || C.comp(kind).turn || C.comp(kind).branch) turns.push(it);
      else if (it.eps.length) straight.push(it);
      else skipped[c.type] = (skipped[c.type] || 0) + 1;
    });

    var TOL = 0.1;
    function same(a, b) { return G.eq3(a, b, TOL); }

    /* Straight items joined through inline components become one run. */
    var parent = straight.map(function (x, i) { return i; });
    function find(i) { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; }
    function dirOf(it) { return it.eps.length >= 2 && !same(it.eps[0].p, it.eps[1].p) ? G.norm(G.sub(it.eps[1].p, it.eps[0].p)) : null; }
    for (var i = 0; i < straight.length; i++) {
      for (var j = i + 1; j < straight.length; j++) {
        var A_ = straight[i], B_ = straight[j];
        if (A_.kind === 'pipe' && B_.kind === 'pipe') continue;   /* pipe to pipe is a weld, two runs */
        var touch = A_.eps.some(function (ea) { return B_.eps.some(function (eb) { return same(ea.p, eb.p); }); });
        if (!touch) continue;
        var da = dirOf(A_), db = dirOf(B_);
        if (da && db && Math.abs(G.dot(da, db)) < 0.999) continue;
        parent[find(i)] = find(j);
      }
    }
    var groups = {};
    straight.forEach(function (it, i) { (groups[find(i)] = groups[find(i)] || []).push(it); });

    function turnAt(p) {
      for (var q = 0; q < turns.length; q++) {
        var t = turns[q];
        if (t.eps.concat(t.bps).some(function (e) { return same(e.p, p); })) return t;
      }
      return null;
    }
    var usedTurnEnd = {};
    function markTurnEnd(t, p) { usedTurnEnd[turns.indexOf(t) + ':' + t.eps.concat(t.bps).map(function (e) { return same(e.p, p) ? 1 : 0; }).join('')] = 1; }

    var runPipes = [];
    Object.keys(groups).forEach(function (g) {
      var list = groups[g];
      var dir = null, base = null;
      list.forEach(function (it) { var d = dirOf(it); if (d && (!dir || it.kind === 'pipe')) { dir = d; base = it.eps[0].p; } });
      if (!dir) { dir = [1, 0, 0]; base = list[0].eps[0].p; }
      dir = snapDir(dir);
      var lo = 1e9, hi = -1e9;
      list.forEach(function (it) { it.eps.forEach(function (e) { var u = G.dot(G.sub(e.p, base), dir); lo = Math.min(lo, u); hi = Math.max(hi, u); }); });
      var p0 = G.add(base, G.mul(dir, lo)), p1 = G.add(base, G.mul(dir, hi));
      var t0 = turnAt(p0), t1 = turnAt(p1);
      if (t0 && t0.cp) { markTurnEnd(t0, p0); p0 = t0.cp.p; }
      if (t1 && t1.cp) { markTurnEnd(t1, p1); p1 = t1.cp.p; }
      var L = G.len(G.sub(p1, p0));
      if (L < 0.25) return;
      var src = list.filter(function (it) { return it.kind === 'pipe'; })[0] || list[0];
      var size = (src.eps[0] && src.eps[0].size) || doc.active.size;
      var pipe = M.makePipe(doc, p0, snapDir(G.sub(p1, p0)), r16(L));
      pipe.size = size; pipe.spec = src.sp.id; pipe.sched = schedFor(src.c, size, src.sp);
      if (line && !runPipes.length) pipe.tag = line;
      M.add(pg, pipe); made.pipe++;
      runPipes.push(pipe);
      list.forEach(function (it) {
        if (it.kind === 'pipe') return;
        var mid = it.eps.length >= 2 ? G.mul(G.add(it.eps[0].p, it.eps[1].p), 0.5) : it.eps[0].p;
        var t = Math.max(0, Math.min(1, G.dot(G.sub(mid, p0), pipe.d) / pipe.len));
        var f = M.makeFit(doc, it.kind, mid, pipe.d);
        f.host = pipe.id; f.t = t; f.size = it.eps[0].size; f.spec = it.sp.id; f.sched = pipe.sched;
        f.ends = endsFromSkey(it.c.skey, it.kind);
        if (C.comp(it.kind).dual && it.eps[1]) {
          f.size2 = it.eps[1].size;
          /* the big end first, as written; if the big end is downstream the
             reducer is turned round */
          if (C.nps(it.eps[1].size) > C.nps(it.eps[0].size)) {
            f.size = it.eps[1].size; f.size2 = it.eps[0].size;
            if (G.dot(G.sub(it.eps[1].p, it.eps[0].p), pipe.d) > 0) f.rev = true;
          } else if (G.dot(G.sub(it.eps[1].p, it.eps[0].p), pipe.d) < 0) f.rev = true;
        }
        if (it.tag) f.tag = it.tag;
        if (C.comp(it.kind).group === 'Flange' && it.eps.length >= 2) {
          /* hub toward the pipe: rev when the hub (first point) is upstream */
          f.rev = G.dot(G.sub(it.eps[1].p, it.eps[0].p), pipe.d) > 0 ? false : true;
          if (t > 0.02 && t < 0.98) f.rev = !f.rev;
        }
        M.add(pg, f); made.fit++;
      });
    });

    /* Turning fittings at their centre, and the legs between them that no
       pipe was written for. */
    turns.forEach(function (t, ti) {
      if (!t.cp) return;
      var cpP = t.cp.p, kind = t.kind, c = C.comp(kind);
      var e1 = t.eps[0] ? G.norm(G.sub(t.eps[0].p, cpP)) : [1, 0, 0];
      var e2 = t.eps[1] ? G.norm(G.sub(t.eps[1].p, cpP)) : [0, 0, 1];
      var f;
      if (c.branch) {
        var run = t.eps.length >= 2 ? G.norm(G.sub(t.eps[1].p, t.eps[0].p)) : e1;
        var br = t.bps[0] ? G.norm(G.sub(t.bps[0].p, cpP)) : [0, 0, 1];
        f = M.makeFit(doc, kind, cpP, snapDir(run), snapDir(br));
        if (t.bps[0]) f.size2 = t.bps[0].size;
      } else {
        f = M.makeFit(doc, kind, cpP, snapDir(e1), snapDir(e2));
      }
      f.size = (t.eps[0] && t.eps[0].size) || doc.active.size; f.spec = t.sp.id;
      f.sched = schedFor(t.c, f.size, t.sp); f.ends = endsFromSkey(t.c.skey, kind);
      if (t.tag) f.tag = t.tag;
      M.add(pg, f); made.fit++;
      /* an end touching another turning fitting directly: a pipe between centres */
      t.eps.concat(t.bps).forEach(function (ep) {
        var reached = runPipes.some(function (p) { return same(M.pipeStart(p), cpP) || same(M.pipeEnd(p), cpP); }) &&
                      runPipes.some(function (p) { var d = G.norm(G.sub(ep.p, cpP)); return (same(M.pipeStart(p), cpP) && G.dot(p.d, d) > 0.99) || (same(M.pipeEnd(p), cpP) && G.dot(p.d, d) < -0.99); });
        if (reached) return;
        var other = null;
        turns.forEach(function (u, ui) { if (ui !== ti && u.cp && u.eps.concat(u.bps).some(function (x) { return same(x.p, ep.p); })) other = u; });
        var to = other ? other.cp.p : ep.p;
        if (other && turns.indexOf(other) < ti) return;  /* made from the other side already */
        var L = G.len(G.sub(to, cpP));
        if (L < 0.25) return;
        var pipe = M.makePipe(doc, cpP, snapDir(G.sub(to, cpP)), r16(L));
        pipe.size = ep.size; pipe.spec = t.sp.id; pipe.sched = f.sched;
        M.add(pg, pipe); made.pipe++; runPipes.push(pipe);
      });
    });

    function hostFor(p3, tol) {
      var best = null;
      M.pipes(pg).forEach(function (pp) {
        var u = G.dot(G.sub(p3, pp.p), pp.d);
        if (u < -tol || u > pp.len + tol) return;
        var q = G.add(pp.p, G.mul(pp.d, Math.max(0, Math.min(pp.len, u))));
        var d = G.len(G.sub(q, p3));
        if (d <= tol && (!best || d < best.d)) best = { pipe: pp, t: Math.max(0, Math.min(1, u / pp.len)), d: d };
      });
      return best;
    }
    olets.forEach(function (o) {
      if (!o.cp || !o.bps[0]) { skipped[o.c.type] = (skipped[o.c.type] || 0) + 1; return; }
      var h = hostFor(o.cp.p, 1.5);
      if (!h) { skipped[o.c.type] = (skipped[o.c.type] || 0) + 1; return; }
      var d = snapDir(G.sub(o.bps[0].p, o.cp.p));
      var ol = M.makeOlet(doc, o.kind, h.pipe.id, h.t, d);
      ol.size2 = o.bps[0].size; ol.spec = o.sp.id; ol.sched = h.pipe.sched;
      ol.stub = Math.max(1, r16(G.len(G.sub(o.bps[0].p, o.cp.p))));
      if (o.tag) ol.tag = o.tag;
      M.add(pg, ol); made.olet++;
    });
    sups.forEach(function (s) {
      var at = s.co || s.eps[0];
      var h = at && hostFor(at.p, 3);
      if (!h) { skipped.SUPPORT = (skipped.SUPPORT || 0) + 1; return; }
      var su = M.makeSupport(doc, C.comp(s.kind).support ? s.kind : 'supShoe', h.pipe.id, h.t);
      if (s.tag) su.tag = s.tag;
      M.add(pg, su); made.sup++;
    });
    welds.forEach(function (w) {
      if (!w.eps[0]) return;
      M.add(pg, M.makeFieldWeld(doc, w.eps[0].p)); made.fw++;
    });
    return { page: pg, made: made, skipped: skipped, line: line };
  }

  A.Pcf = { write: pcfWrite, read: pcfRead, parse: pcfParse };

  /* =====================================================================
     THE WELD LOG

     Every weld on every sheet, checked. A weld map records who welded what
     and when; this reads that record against the welders and the WPSs the
     job has, and says which welds are not covered - a welder not on the
     list, a qualification lapsed by the date welded, a WPS the welder is not
     qualified to, a wall outside the WPS range, a size below the welder's
     diameter limit. Then the NDE: how much of each line class has been
     examined against what the spec calls for, and how much of each welder's
     work, which is what an inspector asks for first.

     Nothing here is stored except what a person types: the welder list and
     the WPS list on the document, a WPS and an NDE percentage on each spec,
     and a WPS on a weld where it differs from its spec's.
     ===================================================================== */
  function qual(doc) {
    doc.qual = doc.qual || {};
    if (!Array.isArray(doc.qual.welders)) doc.qual.welders = [];
    if (!Array.isArray(doc.qual.wps)) doc.qual.wps = [];
    return doc.qual;
  }

  function weldContext(doc, pg, e) {
    var src = pg.map ? M.mapSource(doc, pg) : pg;
    var ctx = { spec: null, size: e.sz || '', sched: '', jt: e.jt || '', field: !!e.field };
    if (!src) return ctx;
    var el = null, m;
    if (e.key && (m = String(e.key).match(/^f:([^:]+):/))) el = M.byId(src, m[1]);
    else if (e.key && (m = String(e.key).match(/^o:(.+)$/))) el = M.byId(src, m[1]);
    if (el) {
      var host = el.host ? M.byId(src, el.host) : null;
      ctx.spec = M.specOf(doc, el.spec || (host && host.spec));
      ctx.size = el.k === 'olet' ? el.size2 : (el.size || ctx.size);
      ctx.sched = el.sched || (host && host.sched) || '';
    } else {
      var h = M.hitPipe(src, e.t || e.c, src.scale, src.origin, 60);
      if (h) { ctx.spec = M.specOf(doc, h.pipe.spec); ctx.size = ctx.size || h.pipe.size; ctx.sched = h.pipe.sched; }
    }
    if (!ctx.spec) ctx.spec = M.specOf(doc, doc.active.spec);
    if (!ctx.size) ctx.size = doc.active.size;
    if (!ctx.sched) ctx.sched = ctx.spec.sched || '40';
    ctx.wall = C.wall(ctx.size, ctx.sched);
    ctx.od = C.od(ctx.size);
    return ctx;
  }

  function weldRows(doc) {
    var rows = [];
    doc.pages.forEach(function (pg, i) {
      if (pg.spool) return;
      pg.elements.forEach(function (e) {
        if (e.k !== 'call' || (e.kind || 'weld') !== 'weld') return;
        rows.push({ sheet: i + 1, pageIndex: i, pg: pg, el: e, ctx: weldContext(doc, pg, e) });
      });
    });
    rows.sort(function (a, b) { return String(a.el.text || '').localeCompare(String(b.el.text || ''), undefined, { numeric: true }); });
    return rows;
  }

  function listOf(s) { return String(s || '').split(/[,;\/\s]+/).map(function (x) { return x.trim().toUpperCase(); }).filter(Boolean); }
  function findWelder(doc, st) {
    var k = String(st || '').trim().toUpperCase();
    return qual(doc).welders.filter(function (w) { return String(w.stencil || '').trim().toUpperCase() === k; })[0] || null;
  }
  function findWps(doc, no) {
    var k = String(no || '').trim().toUpperCase();
    return qual(doc).wps.filter(function (w) { return String(w.no || '').trim().toUpperCase() === k; })[0] || null;
  }
  function weldWps(doc, row) { return row.el.wps || (row.ctx.spec && row.ctx.spec.wps) || ''; }
  function isWelded(e) { return !!(e.stencil || e.date || e.fill); }
  function isExamined(e) { return !!(e.nde || e.result || (e.ndeDone && e.ndeDone.length)); }
  function isReject(e) { return /^REJ/i.test(String(e.result || '')); }

  function checkWeld(doc, row) {
    var e = row.el, ctx = row.ctx, Q = qual(doc), out = [];
    function err(t) { out.push({ level: 'err', text: t }); }
    function warn(t) { out.push({ level: 'warn', text: t }); }
    var today = new Date().toISOString().slice(0, 10);
    var st = String(e.stencil || '').trim();
    if (!st && (e.date || e.nde || e.result)) warn('Has a date or NDE result but no welder stencil');
    var w = st ? findWelder(doc, st) : null;
    if (st && Q.welders.length && !w) err('Welder ' + st + ' is not on the welder list');
    if (w && w.expires) {
      if (e.date && e.date > w.expires) err(st + '’s qualification lapsed ' + w.expires + ', before this weld (' + e.date + ')');
      else if (!e.date && w.expires < today) warn(st + '’s qualification lapsed ' + w.expires);
    }
    if (e.date && e.date > today) warn('Date welded is in the future');
    var wpsNo = weldWps(doc, row);
    if (st && Q.wps.length && !wpsNo) warn('No WPS assigned (set one on the spec or the weld)');
    var wps = wpsNo ? findWps(doc, wpsNo) : null;
    if (wpsNo && Q.wps.length && !wps) err('WPS ' + wpsNo + ' is not on the WPS list');
    if (w && wpsNo) {
      var ql = listOf(w.wps);
      if (ql.length && ql.indexOf(String(wpsNo).trim().toUpperCase()) < 0) err(st + ' is not qualified to ' + wpsNo);
    }
    if (wps) {
      var tmin = parseFloat(wps.thkMin), tmax = parseFloat(wps.thkMax);
      if (!isNaN(tmin) && ctx.wall < tmin - 1e-4) err('Wall ' + ctx.wall.toFixed(3) + '" is under ' + wpsNo + '’s range (' + tmin + '")');
      if (!isNaN(tmax) && ctx.wall > tmax + 1e-4) err('Wall ' + ctx.wall.toFixed(3) + '" is over ' + wpsNo + '’s range (' + tmax + '")');
    }
    if (w) {
      var minOd = parseFloat(w.minOd), maxT = parseFloat(w.maxThk);
      if (!isNaN(minOd) && ctx.od < minOd - 1e-4) err(ctx.size + '" (' + ctx.od.toFixed(3) + '" OD) is below ' + st + '’s qualified diameter (' + minOd + '" OD)');
      if (!isNaN(maxT) && ctx.wall > maxT + 1e-4) err('Wall ' + ctx.wall.toFixed(3) + '" is over ' + st + '’s qualified thickness (' + maxT + '")');
      if (w.process && wps && wps.process && listOf(w.process).length && listOf(wps.process).some(function (p) { return listOf(w.process).indexOf(p) < 0; })) {
        err(st + ' is not qualified for ' + wps.process + ' (' + w.process + ')');
      }
    }
    if (isReject(e)) warn('Rejected - record the repair or cut-out and re-examine');
    /* PWHT and hardness, where the spec calls for them. */
    var sp = ctx.spec || {};
    var hbMax = parseFloat(sp.hbMax), hb = parseFloat(e.hb);
    if (sp.pwht && isWelded(e) && !e.pwht) warn('PWHT required by ' + (sp.name || 'the spec') + ' - no PWHT record');
    if (!isNaN(hbMax) && hbMax > 0 && !isNaN(hb) && hb > hbMax) err('Hardness ' + hb + ' HB is over ' + (sp.name || 'the spec') + '\u2019s maximum of ' + hbMax + ' HB');
    if (sp.pwht && e.pwht && !isNaN(hbMax) && hbMax > 0 && isNaN(hb)) warn('PWHT recorded but no hardness reading');
    return out;
  }

  /* NDE percentages, by line class and by welder. */
  function ndeSummary(doc) {
    var rows = weldRows(doc), bySpec = {}, byWelder = {};
    function reqOf(sp) { var v = parseFloat(sp && sp.ndePct); return isNaN(v) ? (parseFloat(doc.settings.ndePct) || 0) : v; }
    function bump(map, key, label, e, req) {
      var r = map[key] = map[key] || { key: key, label: label, total: 0, welded: 0, examined: 0, rejects: 0, req: 0 };
      r.total++; if (isWelded(e)) r.welded++; if (isExamined(e)) r.examined++; if (isReject(e)) r.rejects++;
      r.req = Math.max(r.req, req);
    }
    rows.forEach(function (r) {
      var sp = r.ctx.spec, req = reqOf(sp);
      bump(bySpec, sp ? sp.id : '-', sp ? sp.name : '-', r.el, req);
      var st = String(r.el.stencil || '').trim().toUpperCase();
      if (st) bump(byWelder, st, st, r.el, req);
    });
    function fin(map) {
      return Object.keys(map).map(function (k) {
        var r = map[k];
        r.pct = r.welded ? r.examined / r.welded * 100 : 0;
        r.need = Math.max(0, Math.ceil(r.req * r.welded / 100 - 1e-9) - r.examined);
        r.repairRate = r.examined ? r.rejects / r.examined * 100 : 0;
        r.ok = r.need === 0;
        return r;
      }).sort(function (a, b) { return String(a.label).localeCompare(String(b.label), undefined, { numeric: true }); });
    }
    return { bySpec: fin(bySpec), byWelder: fin(byWelder), rows: rows };
  }

  function weldLogCsv(doc) {
    var rows = weldRows(doc), lines = [];
    lines.push(['SHEET', 'WELD NO', 'SIZE', 'WALL', 'JOINT', 'SHOP/FIELD', 'SPEC', 'WPS', 'WELDER', 'DATE', 'NDE NO', 'RESULT', 'NDE COMPLETE', 'PWHT', 'HARDNESS HB', 'ISSUES'].join(','));
    rows.forEach(function (r) {
      var e = r.el, iss = checkWeld(doc, r).map(function (x) { return (x.level === 'err' ? 'X ' : '! ') + x.text; }).join('; ');
      lines.push([r.sheet, e.text, r.ctx.size + '"', r.ctx.wall.toFixed(3), e.jt || '', e.jt ? (e.field ? 'FIELD' : 'SHOP') : '',
                  r.ctx.spec ? r.ctx.spec.name : '', weldWps(doc, r), e.stencil || '', e.date || '', e.nde || '', e.result || '', (e.ndeDone || []).join(' '), e.pwht || '', e.hb || '', iss].map(csvEscape).join(','));
    });
    var s = ndeSummary(doc);
    function block(title, list) {
      if (!list.length) return;
      lines.push(''); lines.push(title);
      lines.push(['', 'WELDS', 'WELDED', 'EXAMINED', '% EXAMINED', '% REQUIRED', 'MORE TO EXAMINE', 'REJECTS', 'REPAIR RATE %'].join(','));
      list.forEach(function (r) {
        lines.push([r.label, r.total, r.welded, r.examined, r.pct.toFixed(1), r.req, r.need, r.rejects, r.repairRate.toFixed(1)].map(csvEscape).join(','));
      });
    }
    block('NDE BY LINE CLASS', s.bySpec);
    block('NDE BY WELDER', s.byWelder);
    var Q = qual(doc);
    if (Q.welders.length) {
      lines.push(''); lines.push('WELDERS');
      lines.push(['STENCIL', 'NAME', 'PROCESS', 'WPS QUALIFIED', 'MIN OD (IN)', 'MAX THK (IN)', 'CONTINUITY TO'].join(','));
      Q.welders.forEach(function (w) { lines.push([w.stencil, w.name, w.process, w.wps, w.minOd, w.maxThk, w.expires].map(csvEscape).join(',')); });
    }
    if (Q.wps.length) {
      lines.push(''); lines.push('WPS');
      lines.push(['WPS NO', 'PROCESS', 'P-NO', 'THK MIN (IN)', 'THK MAX (IN)', 'NOTES'].join(','));
      Q.wps.forEach(function (w) { lines.push([w.no, w.process, w.pNo, w.thkMin, w.thkMax, w.notes].map(csvEscape).join(',')); });
    }
    return lines.join('\r\n');
  }

  /* =====================================================================
     WHAT A HOST'S LOGS NEED FROM THIS DRAWING

     A host that keeps its own weld log and flange log (Turnaround QC, Hot
     Pass) asks for the drawing's welds and bolted joints as plain rows, one
     per number, with everything the drawing knows about each. The host
     decides what to create; this only reports.

     A weld number is unique to the line, so a W-7 bubbled on the drawing and
     again on its weld map is one weld: the rows are merged by number, the
     bubble with more filled in winning each field. Spool sheets are views of
     another sheet and are skipped.

     A flange row is one numbered bolted joint (an FL- or GC- hexagon). A
     hexagon on a flange map knows which fitting it marks, so the row carries
     the joint's size, class, facing, gasket and stud bolting from the spec
     and ASME B16.5 - the same figures Connection materials puts on the BOM. */
  function hostLogRows(doc) {
    var welds = {}, flanges = {}, wOrder = [], fOrder = [];
    function merge(into, from) {
      Object.keys(from).forEach(function (k) {
        var v = from[k];
        if (v == null || v === '' || (Array.isArray(v) && !v.length)) return;
        if (into[k] == null || into[k] === '' || (Array.isArray(into[k]) && !into[k].length)) into[k] = v;
      });
    }
    doc.pages.forEach(function (pg, i) {
      if (pg.spool || pg.pkg || pg.index) return;
      var src = M.mapSource(doc, pg) || pg;
      pg.elements.forEach(function (e) {
        if (e.k !== 'call') return;
        var kind = e.kind || 'weld';
        var no = String(e.text || '').trim();
        if (!no || kind === 'material') return;
        var keyNo = no.toUpperCase().replace(/\s+/g, '');
        if (kind === 'weld') {
          var ctx = weldContext(doc, pg, e), sp = ctx.spec || {};
          var row = {
            weld_no: no, sheet: i + 1, size: e.sz || ctx.size || '', schedule: ctx.sched || '',
            wall: ctx.wall ? ctx.wall.toFixed(3) : '', spec: sp.name || '', material: sp.mat || '',
            wps: weldWps(doc, { el: e, ctx: ctx }), joint: e.jt || '', field: !!e.field, at: e.why || '',
            stencil: String(e.stencil || '').trim(), date: e.date || '', heat: e.text2 || '',
            nde: e.nde || '', result: e.result || '', ndeDone: (e.ndeDone || []).slice(),
            ndePct: sp.ndePct != null ? sp.ndePct : doc.settings.ndePct, pwht: e.pwht || '', pwhtReq: !!sp.pwht,
            hb: e.hb || '', remark: e.remark || '', welded: isWelded(e), examined: isExamined(e),
            ndeReports: Object.assign({}, e.ndeRpt || {})
          };
          if (!welds[keyNo]) { welds[keyNo] = row; wOrder.push(keyNo); } else merge(welds[keyNo], row);
        } else if (kind === 'flange') {
          var el = null, m = String(e.key || '').match(/^fl:([^:]+)/);
          if (m) el = M.byId(src, m[1]);
          var spF = M.specOf(doc, (el && el.spec) || doc.active.spec) || {};
          var size = e.sz || (el && el.size) || '';
          var rating = el ? jointRating(doc, el) : (e.rating ? String(e.rating).replace(/#?$/, '#') : (spF.rating || ''));
          var face = (el && el.face) || spF.face || 'RF';
          var goods = el && size ? jointGoods(doc, Object.assign({}, el, { size: size })) : [];
          var gasket = '', studs = '', boltMat = '', boltSize = '', boltCount = '';
          goods.forEach(function (g) {
            if (g.row.kind === 'boltSet') {
              boltMat = g.row.mat || '';
              if (g.row.stud) { boltCount = String(g.row.stud.n); boltSize = g.row.stud.dia + '" x ' + g.row.stud.len + '"'; studs = g.row.stud.n + ' x ' + boltSize + ' ' + boltMat; }
            } else gasket = [g.row.kind === 'insKit' ? 'Insulating kit' : g.row.kind === 'gasketRing' ? 'Ring joint' : '', g.row.mat, g.row.extra].filter(Boolean).join(' ');
          });
          var rowF = {
            joint_no: no, sheet: i + 1, at: e.why || (el ? C.label(el.kind) : ''), grooved: !!e.grv,
            size: size, rating: String(rating || '').replace(/#$/, ''), face: face, spec: spF.name || '',
            gasket: gasket, boltMat: boltMat, boltSize: boltSize, boltCount: boltCount, studs: studs,
            bolts: e.bolts || '', torqueSpec: e.torqueSpec || '', torque: e.torque || '', wrench: e.wrench || '',
            by: e.by || '', date: e.date || '', note: e.note || '', remark: e.remark || '', made: !!(e.torque || e.by || e.date || e.fill)
          };
          if (!flanges[keyNo]) { flanges[keyNo] = rowF; fOrder.push(keyNo); } else merge(flanges[keyNo], rowF);
        }
      });
    });
    function byNo(a, b) { return String(a).localeCompare(String(b), undefined, { numeric: true }); }
    /* Bolted joints drawn on a sheet that nobody has numbered yet - no flange
       map, no hexagon. Counted so the host can say so rather than pretend the
       drawing has no flanges. */
    var unnumbered = 0;
    doc.pages.forEach(function (pg) {
      if (pg.map || pg.spool || pg.pkg || pg.index) return;
      var hasMap = doc.pages.some(function (p) { return p.map && p.map.of === pg.id && p.map.kind === 'flange'; });
      if (hasMap) return;
      var hand = pg.elements.filter(function (e) { return e.k === 'call' && e.kind === 'flange'; }).length;
      unnumbered += Math.max(0, boltedJoints(pg).length - hand);
    });
    return {
      welds: wOrder.sort(byNo).map(function (k) { return welds[k]; }),
      flanges: fOrder.sort(byNo).map(function (k) { return flanges[k]; }),
      unnumberedJoints: unnumbered
    };
  }

  A.WeldLog = { qual: qual, rows: weldRows, check: checkWeld, nde: ndeSummary, csv: weldLogCsv,
                context: weldContext, wpsOf: weldWps, findWelder: findWelder, findWps: findWps,
                isWelded: isWelded, isExamined: isExamined, hostRows: hostLogRows };

  /* =====================================================================
     REVISION COMPARE

     The drawing as it stood when a revision was issued is kept in the file
     - the piping only, a few kilobytes a sheet - so the drawing as it stands
     now can be laid over it: what was taken out shows dashed, what is new
     and what changed show highlighted, and one click clouds every change
     with the current rev. The thing that gets missed on a revised iso is the
     change nobody clouded; this is the check for it.
     ===================================================================== */
  var GEO = { pipe: 1, fit: 1, olet: 1, sup: 1, fw: 1 };

  function snapshotPages(doc) {
    return doc.pages.filter(function (p) { return !p.map && !p.spool; }).map(function (p) {
      return { id: p.id, name: p.name, elements: JSON.parse(JSON.stringify(p.elements.filter(function (e) { return GEO[e.k]; }))) };
    });
  }

  function sigOf(pg, e) {
    var r = (e.k === 'pipe') ? null : M.resolve(pg, e);
    function q(p) { return p ? p.map(function (v) { return Math.round(v * 4) / 4; }).join(',') : ''; }
    if (e.k === 'pipe') return ['pipe', q(e.p), q(M.pipeEnd(e)), e.size, e.sched, e.spec].join('|');
    if (e.k === 'fw') return ['fw', q(e.p)].join('|');
    return [e.k, e.kind, q(r.p), e.size || '', e.size2 || '', e.ends || '', e.spec || '', e.k === 'olet' ? q(e.d) : ''].join('|');
  }

  function diffPage(oldPg, newPg) {
    var out = { added: [], removed: [], changed: [] };
    if (!oldPg) return out;
    var oldById = {}, newById = {};
    oldPg.elements.forEach(function (e) { if (GEO[e.k]) oldById[e.id] = e; });
    newPg.elements.forEach(function (e) { if (GEO[e.k]) newById[e.id] = e; });
    var oldLeft = [], newLeft = [];
    Object.keys(newById).forEach(function (id) {
      var b = newById[id], a = oldById[id];
      if (!a) { newLeft.push(b); return; }
      if (sigOf(oldPg, a) !== sigOf(newPg, b)) out.changed.push({ a: a, b: b });
    });
    Object.keys(oldById).forEach(function (id) { if (!newById[id]) oldLeft.push(oldById[id]); });
    /* Different ids for the same thing (a drawing rebuilt, or from another
       file): match what is left by what it is and where. */
    var bySig = {};
    oldLeft.forEach(function (a) { (bySig[sigOf(oldPg, a)] = bySig[sigOf(oldPg, a)] || []).push(a); });
    newLeft.forEach(function (b) {
      var l = bySig[sigOf(newPg, b)];
      if (l && l.length) { l.pop(); return; }
      out.added.push(b);
    });
    Object.keys(bySig).forEach(function (k) { bySig[k].forEach(function (a) { out.removed.push(a); }); });
    return out;
  }

  /* Where each change is, as boxes on the sheet, run together where they
     touch - one cloud round a rerouted leg, not five. */
  function changeBoxes(oldPg, newPg, diff, sc, or, pad) {
    pad = pad == null ? 22 : pad;
    var boxes = [];
    function boxOf(pg, e) {
      var pts = [];
      if (e.k === 'pipe') pts = [M.pipeStart(e), M.pipeEnd(e)];
      else if (e.k === 'fw') pts = [e.p];
      else pts = [M.resolve(pg, e).p];
      var s = pts.map(function (p) { return G.toSheet(p, sc, or); });
      var x0 = Math.min.apply(null, s.map(function (q) { return q[0]; })), x1 = Math.max.apply(null, s.map(function (q) { return q[0]; }));
      var y0 = Math.min.apply(null, s.map(function (q) { return q[1]; })), y1 = Math.max.apply(null, s.map(function (q) { return q[1]; }));
      return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
    }
    diff.added.forEach(function (e) { boxes.push(boxOf(newPg, e)); });
    diff.changed.forEach(function (c) { boxes.push(boxOf(newPg, c.b)); boxes.push(boxOf(oldPg, c.a)); });
    diff.removed.forEach(function (e) { boxes.push(boxOf(oldPg, e)); });
    var merged = true;
    while (merged) {
      merged = false;
      for (var i = 0; i < boxes.length && !merged; i++) {
        for (var j = i + 1; j < boxes.length; j++) {
          var a = boxes[i], b = boxes[j];
          if (a.x0 <= b.x1 + 10 && b.x0 <= a.x1 + 10 && a.y0 <= b.y1 + 10 && b.y0 <= a.y1 + 10) {
            boxes[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
            boxes.splice(j, 1); merged = true; break;
          }
        }
      }
    }
    return boxes.map(function (b) { return { x: b.x0, y: b.y0, w: Math.max(40, b.x1 - b.x0), h: Math.max(40, b.y1 - b.y0) }; });
  }

  /* The old page to compare a sheet against: same id, or the same place in
     the set when the file came from somewhere else. */
  function basePageFor(base, doc, pg) {
    if (!base || !base.pages) return null;
    for (var i = 0; i < base.pages.length; i++) if (base.pages[i].id === pg.id) return base.pages[i];
    var drawn = doc.pages.filter(function (p) { return !p.map && !p.spool; });
    var k = drawn.indexOf(pg);
    return k >= 0 && base.pages[k] ? base.pages[k] : null;
  }

  A.Compare = { snapshot: snapshotPages, diff: diffPage, boxes: changeBoxes, basePageFor: basePageFor };

  /* =====================================================================
     THE PROJECT THE DRAWING BELONGS TO

     Embedded in a QC host app, the drawing is one record of a
     project that already knows the crew, the procedures, the heats with their
     MTRs, the NDE reports and the weld log. The host hands that over with
     host.setProject(); standalone there is none, and every place below that
     reads it simply says nothing - which is correct, not a degraded mode.

     WHAT THE DRAWING DOES WITH IT
       - Offers it: stencils, WPS numbers and heat numbers are picked, not
         remembered.
       - Checks against it: a stencil nobody on file carries, a lapsed welder,
         a heat with no MTR in the register - said in Properties, never drawn
         on the sheet. A drawing that decorates itself with QA warnings is one
         nobody can issue.
       - Shows it: right-click an NDE triangle for the report behind it, a
         material bubble for its MTR.
       - Takes the log's word for it (applyLog). The weld log is the record;
         the drawing is the map of it. On open, NDE results, accept / reject
         and report numbers the log has are copied onto the matching bubbles.
         The other way, the host's Send to logs only ever fills the log's
         blanks. Neither side overwrites what the other is the authority on.

     The shape (every list optional, every field optional):
       { welders: [{ stencil, name, process, status, continuity, expires }],
         wps:     [{ no, title, rev }],
         heats:   [{ id, heat, desc, spec, size, form, mtrNo, received, verified, status, file }],
         nde:     [{ id, no, method, date, result, tech, welds, file, fields: [[label, value]] }],
         log:     [{ weld_no, status, result, ndeDone: [], rejected: [], reports: { RT: 'RT-0412' },
                     date, stencil, welded }],
         open:    function (kind, rec) { ... }   - 'mtr' or 'nde': show the file in the host }
     ===================================================================== */
  function pkey(v) { return String(v == null ? '' : v).trim().toUpperCase().replace(/\s+/g, ''); }
  function normProject(p) {
    if (!p) return null;
    function arr(a) { return Array.isArray(a) ? a.filter(Boolean) : []; }
    var out = {
      welders: arr(p.welders).map(function (w) { return Object.assign({}, w, { stencil: String(w.stencil || '').trim() }); }).filter(function (w) { return w.stencil; }),
      wps: arr(p.wps).map(function (w) { return Object.assign({}, w, { no: String(w.no || '').trim() }); }).filter(function (w) { return w.no; }),
      heats: arr(p.heats).map(function (x) { return Object.assign({}, x, { heat: String(x.heat || '').trim() }); }).filter(function (x) { return x.heat; }),
      nde: arr(p.nde).map(function (r) { return Object.assign({}, r, { no: String(r.no || '').trim(), method: String(r.method || '').trim().toUpperCase() }); }),
      log: arr(p.log).filter(function (r) { return String(r.weld_no || '').trim(); }),
      open: typeof p.open === 'function' ? p.open : null,
      name: p.name || ''
    };
    return out;
  }
  function welderOf(P, stencil) {
    if (!P) return null;
    var k = String(stencil || '').trim();
    return P.welders.filter(function (w) { return w.stencil === k; })[0] || null;
  }
  function heatOf(P, heat) {
    if (!P || !String(heat || '').trim()) return null;
    var k = pkey(heat);
    return P.heats.filter(function (x) { return pkey(x.heat) === k; })[0] || null;
  }
  function logOf(P, weldNo) {
    if (!P || !String(weldNo || '').trim()) return null;
    var k = pkey(weldNo);
    return P.log.filter(function (r) { return pkey(r.weld_no) === k; })[0] || null;
  }
  function weldListHas(list, weldNo) {
    var k = pkey(weldNo);
    return String(list || '').split(/[,;\n\/]+|\s{2,}/).some(function (x) { return pkey(x) === k; });
  }
  /* The report behind one triangle: the number the bubble (or the log) gives
     for that method first, then any report of that method that lists the weld. */
  function ndeReportsFor(P, e, method) {
    method = String(method || '').toUpperCase();
    var ref = (e.ndeRpt && e.ndeRpt[method]) || '';
    var lg = logOf(P, e.text);
    if (!ref && lg && lg.reports && lg.reports[method]) ref = lg.reports[method];
    var out = [];
    if (P) {
      if (ref) P.nde.forEach(function (r) { if (pkey(r.no) === pkey(ref)) out.push(r); });
      /* One report number often covers several welds, one record a weld: the
         record for THIS weld first. */
      out.sort(function (a, b) { return (weldListHas(b.welds, e.text) ? 1 : 0) - (weldListHas(a.welds, e.text) ? 1 : 0); });
      if (!ref && e.nde) P.nde.forEach(function (r) { if (pkey(r.no) === pkey(e.nde) && (!r.method || r.method === method)) out.push(r); });
      if (!out.length) P.nde.forEach(function (r) { if ((!r.method || r.method === method) && weldListHas(r.welds, e.text)) out.push(r); });
    }
    return { ref: ref || (out[0] && out[0].no) || '', reports: out };
  }

  /* Copy what the log knows onto the bubbles. Returns how many bubbles moved.
     The log wins on NDE and the result; it only fills the drawing's blanks on
     the date and the stencil, which the drawing may well know first. */
  function applyLog(doc, P) {
    if (!P || !P.log.length) return { welds: 0 };
    var n = 0;
    doc.pages.forEach(function (pg) {
      pg.elements.forEach(function (e) {
        if (e.k !== 'call' || (e.kind || 'weld') !== 'weld') return;
        var r = logOf(P, e.text);
        if (!r) return;
        var before = JSON.stringify([e.ndeDone || [], e.result || '', e.nde || '', e.ndeRpt || {}, e.date || '', e.stencil || '', !!e.fill]);
        var done = (e.ndeDone || []).map(function (c) { return String(c).toUpperCase(); });
        var known = M.ndeProcs(doc).map(function (q) { return String(q.code).toUpperCase(); });
        (r.ndeDone || []).forEach(function (c) { c = String(c).toUpperCase(); if (c && known.indexOf(c) >= 0 && done.indexOf(c) < 0) done.push(c); });
        var rej = (r.rejected || []).map(function (c) { return String(c).toUpperCase(); });
        done = done.filter(function (c) { return rej.indexOf(c) < 0; });
        if (done.length) e.ndeDone = done; else delete e.ndeDone;
        if (r.result) e.result = r.result;
        if (r.reports) {
          Object.keys(r.reports).forEach(function (m) {
            var v = String(r.reports[m] || '').trim(); if (!v) return;
            e.ndeRpt = e.ndeRpt || {}; e.ndeRpt[String(m).toUpperCase()] = v;
          });
          var first = Object.keys(r.reports).map(function (m) { return r.reports[m]; }).filter(Boolean)[0];
          if (first && !String(e.nde || '').trim()) e.nde = first;
        }
        if (r.date && !String(e.date || '').trim()) e.date = r.date;
        if (r.stencil && !String(e.stencil || '').trim()) e.stencil = r.stencil;
        if (r.welded && !e.fill) e.fill = true;
        if (JSON.stringify([e.ndeDone || [], e.result || '', e.nde || '', e.ndeRpt || {}, e.date || '', e.stencil || '', !!e.fill]) !== before) n++;
      });
    });
    return { welds: n };
  }
  /* Every heat on the drawing that the register does not have - material
     bubbles and the heat line of weld bubbles. Listed, never refused. */
  function unknownHeats(doc, P) {
    if (!P || !P.heats.length) return [];
    var seen = {}, out = [];
    doc.pages.forEach(function (pg) { pg.elements.forEach(function (e) {
      if (e.k !== 'call' || (e.kind || 'weld') === 'flange') return;
      var h = String(e.text2 || '').trim();
      if (!h || seen[pkey(h)]) return;
      seen[pkey(h)] = 1;
      if (!heatOf(P, h)) out.push(h);
    }); });
    return out;
  }
  A.Project = { norm: normProject, welder: welderOf, heat: heatOf, log: logOf, ndeFor: ndeReportsFor,
                applyLog: applyLog, unknownHeats: unknownHeats, key: pkey };

  /* =====================================================================
     DATA AND SPECS

     Spec sheets, item codes and line lists come out of somebody's
     spreadsheet. They come in here as CSV - Excel's "Save As > CSV" - and
     go back out the same way, so the template for each is simply what the
     drawing already has, exported. Columns are found by their headings, in
     any order, under any of the names people actually use.
     ===================================================================== */
  function parseCsv(text) {
    var rows = [], row = [], f = '', q = false, s = String(text || '').replace(/^﻿/, '');
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (q) {
        if (ch === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += ch;
      } else if (ch === '"' && f.trim() === '') q = true;   /* only a quote that opens a field quotes it - 6" stays 6" */
      else if (ch === ',') { row.push(f); f = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && s[i + 1] === '\n') i++;
        row.push(f); f = '';
        if (row.some(function (c) { return String(c).trim() !== ''; })) rows.push(row);
        row = [];
      } else f += ch;
    }
    row.push(f);
    if (row.some(function (c) { return String(c).trim() !== ''; })) rows.push(row);
    return rows;
  }

  /* Rows as objects keyed by our field names, from whichever heading row
     names at least two of them. */
  function readTable(text, fields) {
    var rows = parseCsv(text), norm = function (h) { return String(h || '').toUpperCase().replace(/[^A-Z0-9%]/g, ''); };
    var map = {};
    Object.keys(fields).forEach(function (k) { fields[k].forEach(function (a) { map[norm(a)] = k; }); });
    for (var hr = 0; hr < Math.min(rows.length, 10); hr++) {
      var cols = rows[hr].map(function (h) { return map[norm(h)] || null; });
      if (cols.filter(Boolean).length >= 2) {
        return rows.slice(hr + 1).map(function (r) {
          var o = {};
          cols.forEach(function (k, i) { if (k && r[i] != null && String(r[i]).trim() !== '') o[k] = String(r[i]).trim(); });
          return o;
        }).filter(function (o) { return Object.keys(o).length; });
      }
    }
    return null;
  }

  var SPEC_FIELDS = {
    name: ['SPEC', 'NAME', 'SPEC NAME', 'LINE CLASS', 'CLASS NAME', 'PIPING SPEC'], desc: ['DESC', 'DESCRIPTION', 'SERVICE'],
    rating: ['RATING', 'CLASS', 'PRESSURE CLASS'], sched: ['SCHED', 'SCHEDULE', 'SCH', 'WALL'], ends: ['ENDS', 'END PREP', 'END'],
    mat: ['PIPE', 'PIPE MAT', 'PIPE MATERIAL'], fittingMat: ['FITTINGS', 'FITTING MAT', 'FITTING MATERIAL', 'FITTING'],
    flangeMat: ['FLANGES', 'FLANGE MAT', 'FLANGE MATERIAL', 'FLANGE'], valveMat: ['VALVES', 'VALVE MAT', 'VALVE MATERIAL', 'VALVE BODY'],
    boltMat: ['BOLTS', 'BOLTING', 'STUD BOLTS', 'BOLT MATERIAL'], gasket: ['GASKET', 'GASKETS'], wps: ['WPS'], ndePct: ['NDE', 'NDE%', 'NDE %', 'RT%', 'RT %'],
    pwht: ['PWHT'], hbMax: ['HARDNESS', 'HB MAX', 'MAX HB', 'HARDNESS MAX'],
    face: ['FACE', 'FLANGE FACE'], designP: ['DESIGN P', 'DESIGN PRESSURE'], allowS: ['ALLOWABLE S', 'ALLOWABLE STRESS', 'S ALLOW'],
    jointE: ['JOINT E', 'JOINT FACTOR', 'E'], corrAllow: ['CA', 'CORROSION ALLOWANCE', 'CORR ALLOW']
  };
  var CODE_FIELDS = {
    spec: ['SPEC', 'LINE CLASS', 'PIPING SPEC'], comp: ['COMPONENT', 'ITEM', 'KIND', 'TYPE', 'PART'],
    size: ['SIZE', 'NPS', 'SIZE 1', 'MAIN SIZE', 'RUN SIZE'], size2: ['SIZE2', 'SIZE 2', 'BRANCH', 'BRANCH SIZE', 'SMALL END'],
    code: ['CODE', 'ITEM CODE', 'COMMODITY CODE', 'COMMODITY', 'PART NO', 'PART NUMBER', 'IDENT'], desc: ['DESCRIPTION', 'DESC', 'LONG DESCRIPTION']
  };
  var LINE_FIELDS = {
    line: ['LINE', 'LINE NO', 'LINE NUMBER', 'LINE #', 'TAG'], size: ['SIZE', 'NPS'], spec: ['SPEC', 'LINE CLASS', 'PIPING SPEC', 'CLASS'],
    service: ['SERVICE', 'FLUID', 'COMMODITY'], from: ['FROM'], to: ['TO'],
    designP: ['DESIGN P', 'DESIGN PRESSURE', 'DESIGN PSIG', 'DP'], designT: ['DESIGN T', 'DESIGN TEMP', 'DESIGN TEMPERATURE', 'DT'],
    operP: ['OPER P', 'OPERATING PRESSURE'], operT: ['OPER T', 'OPERATING TEMP'],
    testP: ['TEST P', 'TEST PRESSURE', 'HYDRO', 'HYDROTEST PRESSURE'], testMedium: ['TEST MEDIUM', 'MEDIUM', 'TEST FLUID', 'TEST TYPE'],
    pwht: ['PWHT'], paint: ['PAINT', 'COATING', 'PAINT SYSTEM'], insul: ['INSUL', 'INSULATION'], nde: ['NDE', 'NDE%', 'RT%'], pid: ['P&ID', 'PID', 'P&ID NO']
  };

  function sizeKey(v) {
    var t = String(v == null ? '' : v).replace(/["\s]/g, '').replace(/^(\d+)\s*-?(\d\/\d)$/, '$1-$2');
    if (C.SIZES.some(function (s) { return s.k === t; })) return t;
    var n = parseFloat(t.replace('-', ' ')), m = t.match(/^(\d+)-(\d)\/(\d)$/);
    if (m) n = parseInt(m[1], 10) + parseInt(m[2], 10) / parseInt(m[3], 10);
    else if ((m = t.match(/^(\d)\/(\d)$/))) n = parseInt(m[1], 10) / parseInt(m[2], 10);
    var best = null;
    C.SIZES.forEach(function (s) { if (!isNaN(n) && Math.abs(s.nps - n) < 0.01) best = s.k; });
    return best || t;
  }

  /* Specs and codes, told apart by whether there is a code column. */
  function importDataCsv(doc, text) {
    var codes = readTable(text, CODE_FIELDS);
    if (codes && codes.some(function (r) { return r.code; })) {
      doc.codes = doc.codes || [];
      var n = 0;
      codes.forEach(function (r) {
        if (!r.code || !r.comp) return;
        var e = { spec: (r.spec || '').toUpperCase(), comp: r.comp, size: r.size ? sizeKey(r.size) : '', size2: r.size2 ? sizeKey(r.size2) : '', code: r.code };
        if (r.desc) e.desc = r.desc;
        doc.codes = doc.codes.filter(function (x) { return !(x.spec === e.spec && x.comp.toUpperCase() === e.comp.toUpperCase() && x.size === e.size && x.size2 === e.size2); });
        doc.codes.push(e); n++;
      });
      return { kind: 'codes', count: n };
    }
    var lines = readTable(text, LINE_FIELDS);
    if (lines && lines.some(function (r) { return r.line; })) {
      doc.lines = doc.lines || [];
      var nl = 0;
      lines.forEach(function (r) {
        if (!r.line) return;
        if (r.size) r.size = sizeKey(r.size);
        doc.lines = doc.lines.filter(function (x) { return x.line !== r.line; });
        doc.lines.push(r); nl++;
      });
      return { kind: 'lines', count: nl };
    }
    var specs = readTable(text, SPEC_FIELDS);
    if (specs && specs.some(function (r) { return r.name; })) {
      var added = 0, updated = 0;
      specs.forEach(function (r) {
        if (!r.name) return;
        var sp = doc.specs.filter(function (x) { return String(x.name).toUpperCase() === r.name.toUpperCase(); })[0];
        if (!sp) { sp = { id: M.uid('sp'), name: r.name, sched: '40', rating: '150#', ends: 'BW', mat: 'A106 GR B', fittingMat: 'A234 WPB' }; Object.keys(C.CS_PARTS).forEach(function (k) { sp[k] = C.CS_PARTS[k]; }); doc.specs.push(sp); added++; }
        else updated++;
        Object.keys(r).forEach(function (k) {
          if (k === 'name') return;
          if (k === 'ndePct' || k === 'hbMax') sp[k] = parseFloat(r[k]) || 0;
          else if (k === 'pwht') sp.pwht = /^(Y|YES|REQ|REQUIRED|TRUE|1)/i.test(r[k]);
          else if (k === 'rating') sp.rating = /#|THD|SW/.test(r[k]) ? r[k] : r[k].replace(/\s*(LB|CL(ASS)?)\s*/i, '') + '#';
          else if (k === 'ends') sp.ends = ({ BW: 'BW', BUTTWELD: 'BW', SW: 'SW', SOCKETWELD: 'SW', THD: 'THD', THREADED: 'THD', SCRD: 'THD', FLG: 'FLG', FLANGED: 'FLG' })[r[k].toUpperCase().replace(/[^A-Z]/g, '')] || sp.ends;
          else sp[k] = r[k];
        });
      });
      return { kind: 'specs', added: added, updated: updated };
    }
    return null;
  }

  function codeFor(doc, r) {
    var list = doc.codes || [];
    if (!list.length) return null;
    var spec = String(r.spec || '').toUpperCase(), desc = String(r.desc || '').toUpperCase();
    var label = C.COMPONENTS[r.kind] ? C.label(r.kind).toUpperCase() : String(r.kind).toUpperCase();
    function compOk(c) { var u = c.toUpperCase(); return u === String(r.kind).toUpperCase() || u === label || (u.length >= 4 && desc.indexOf(u) === 0); }
    var best = null, bestScore = -1;
    list.forEach(function (c) {
      if (!compOk(c.comp)) return;
      if (c.spec && c.spec !== spec) return;
      if (c.size && c.size !== String(r.size || '')) return;
      if (c.size2 && c.size2 !== String(r.size2 || '')) return;
      var sc = (c.spec ? 4 : 0) + (c.size ? 2 : 0) + (c.size2 ? 1 : 0);
      if (sc > bestScore) { bestScore = sc; best = c; }
    });
    return best;
  }

  function setCode(doc, r, code) {
    doc.codes = (doc.codes || []).filter(function (x) {
      return !(x.spec === String(r.spec || '').toUpperCase() && x.comp === r.kind && x.size === String(r.size || '') && x.size2 === String(r.size2 || ''));
    });
    if (String(code || '').trim()) doc.codes.push({ spec: String(r.spec || '').toUpperCase(), comp: r.kind, size: String(r.size || ''), size2: String(r.size2 || ''), code: String(code).trim() });
  }

  function specsCsv(doc) {
    var head = ['SPEC', 'DESCRIPTION', 'RATING', 'SCHEDULE', 'ENDS', 'PIPE', 'FITTINGS', 'FLANGES', 'VALVES', 'BOLTING', 'GASKET', 'WPS', 'NDE %', 'PWHT', 'HARDNESS MAX',
                'FLANGE FACE', 'DESIGN P', 'ALLOWABLE S', 'JOINT FACTOR', 'CORROSION ALLOWANCE'];
    return [head.join(',')].concat(doc.specs.map(function (s) {
      return [s.name, s.desc, s.rating, s.sched, s.ends, s.mat, s.fittingMat, s.flangeMat, s.valveMat, s.boltMat, s.gasket, s.wps, s.ndePct, s.pwht ? 'YES' : '', s.hbMax,
              s.face, s.designP, s.allowS, s.jointE, s.corrAllow].map(csvEscape).join(',');
    })).join('\r\n');
  }
  /* Every line of the BOM as it stands, with its code if it has one - fill
     the CODE column in Excel and import it back. */
  function codesCsv(doc) {
    var b = build(doc, null), lines = [['SPEC', 'COMPONENT', 'SIZE', 'SIZE 2', 'CODE', 'DESCRIPTION'].join(',')];
    b.rows.forEach(function (r) { lines.push([r.spec, r.kind, r.size, r.size2, r.code || '', r.desc].map(csvEscape).join(',')); });
    return lines.join('\r\n');
  }
  function linesCsv(doc) {
    var head = ['LINE NO', 'SIZE', 'SPEC', 'SERVICE', 'FROM', 'TO', 'DESIGN P', 'DESIGN T', 'TEST P', 'TEST MEDIUM', 'PWHT', 'PAINT', 'INSULATION', 'NDE', 'P&ID'];
    var rows = (doc.lines || []).length ? doc.lines : [{ line: doc.meta.lineNo || '6"-P-1201-CS150', size: doc.active.size, spec: (M.specOf(doc, doc.active.spec) || {}).name, service: doc.meta.service || '' }];
    return [head.join(',')].concat(rows.map(function (r) {
      return [r.line, r.size, r.spec, r.service, r.from, r.to, r.designP, r.designT, r.testP, r.testMedium, r.pwht, r.paint, r.insul, r.nde, r.pid].map(csvEscape).join(',');
    })).join('\r\n');
  }

  /* Put a line list entry on the drawing: title block, the spec and size
     drawn next, and the line data block. */
  function applyLine(doc, ln) {
    if (!ln) return;
    doc.meta.lineNo = ln.line;
    if (ln.service) doc.meta.service = ln.service;
    doc.meta.lineData = JSON.parse(JSON.stringify(ln));
    var sp = ln.spec && doc.specs.filter(function (s) { return String(s.name).toUpperCase() === String(ln.spec).toUpperCase(); })[0];
    if (sp) { doc.active.spec = sp.id; if (sp.sched) doc.active.sched = sp.sched; }
    if (ln.size && C.SIZES.some(function (s) { return s.k === ln.size; })) doc.active.size = ln.size;
  }

  A.Data = { parseCsv: parseCsv, importCsv: importDataCsv, codeFor: codeFor, setCode: setCode, specsCsv: specsCsv,
             codesCsv: codesCsv, linesCsv: linesCsv, applyLine: applyLine, sizeKey: sizeKey };

  /* =====================================================================
     HYDROTEST PACKAGES

     A test package is a set of drawing sheets tested together, at one
     pressure, with one medium, signed off once. Its status is read off the
     drawings it holds: how many welds are made, examined, rejected; how
     many bolted joints are torqued; how many markups are still open. That
     is the punch list a package is held up by, and the cover sheet carries
     it with the test record and the signatures.
     ===================================================================== */
  function packageSheets(doc, pk) {
    return (pk.sheets || []).map(function (id) { return pageById(doc, id); }).filter(Boolean);
  }
  function packageOf(doc, pg) {
    return (doc.packages || []).filter(function (pk) { return (pk.sheets || []).indexOf(pg.id) >= 0; })[0] || null;
  }
  function packageStatus(doc, pk) {
    var sheets = packageSheets(doc, pk), ids = {};
    sheets.forEach(function (p) { ids[p.id] = 1; });
    var st = { sheets: sheets.length, welds: 0, welded: 0, examined: 0, rejects: 0, joints: 0, torqued: 0, flangeCalls: 0, markupsOpen: 0, pipeFt: 0 };
    doc.pages.forEach(function (pg) {
      var own = ids[pg.id], ofMap = pg.map && ids[pg.map.of];
      if (!own && !ofMap) return;
      pg.elements.forEach(function (e) {
        if (e.k === 'call' && (e.kind || 'weld') === 'weld') {
          st.welds++; if (isWelded(e)) st.welded++; if (isExamined(e)) st.examined++; if (isReject(e)) st.rejects++;
        } else if (e.k === 'call' && e.kind === 'flange') {
          st.flangeCalls++; if (e.torque || e.fill) st.torqued++;
        }
        if (/^(cloud|note|revtri|stamp|hl|meas)$/.test(e.k) && e.status === 'open') st.markupsOpen++;
      });
      if (own) {
        st.joints += boltedJoints(pg).length;
        M.pipes(pg).forEach(function (p) { st.pipeFt += p.len / 12; });
      }
    });
    /* Welds counted off the drawing when no weld map has been made. */
    if (!st.welds) sheets.forEach(function (pg) { st.welds += M.weldJoints(pg).length; });
    /* Test pressure against the code's minimum. */
    var tm = testMinimum(doc, pk);
    st.testMin = tm.min; st.testBasis = tm.basis; st.testLow = tm.low;
    st.ready = (st.welds > 0 || st.pipeFt > 0) && st.welded === st.welds && st.rejects === 0 && st.markupsOpen === 0 &&
               (st.flangeCalls === 0 || st.torqued === st.flangeCalls) && !st.testLow;
    return st;
  }

  /* ---- minimum test pressure ----
     The code's factor times the design pressure (or MAOP), and for B31.3 the
     ratio of allowable stress at test temperature to design temperature
     (St/S, 1.0 unless entered). A screening figure for the package: the
     engineer of record's test procedure governs. */
  var TEST_CODES = [
    { v: 'B31.3', t: 'ASME B31.3 hydrostatic - 1.5 x design x St/S', f: 1.5, ratio: true },
    { v: 'B31.3P', t: 'ASME B31.3 pneumatic - 1.1 x design', f: 1.1 },
    { v: 'B31.1', t: 'ASME B31.1 hydrostatic - 1.5 x design', f: 1.5 },
    { v: 'B31.4', t: 'ASME B31.4 - 1.25 x design', f: 1.25 },
    { v: '192C1', t: '49 CFR 192 / B31.8 Class 1 - 1.1 x MAOP', f: 1.1 },
    { v: '192C2', t: '49 CFR 192 / B31.8 Class 2 - 1.25 x MAOP', f: 1.25 },
    { v: '192C3', t: '49 CFR 192 / B31.8 Class 3, 4, compressor station - 1.5 x MAOP', f: 1.5 }
  ];
  function num(v) { var m = String(v == null ? '' : v).replace(/,/g, '').match(/-?\d+(\.\d+)?/); return m ? parseFloat(m[0]) : NaN; }
  function testMinimum(doc, pk) {
    var code = TEST_CODES.filter(function (c) { return c.v === (pk.code || 'B31.3'); })[0] || TEST_CODES[0];
    var ld = doc.meta.lineData || {};
    var P = num(pk.designP != null && pk.designP !== '' ? pk.designP : ld.designP);
    var ratio = code.ratio ? (num(pk.stRatio) || 1) : 1;
    if (isNaN(P)) return { min: null, basis: code.t, low: false };
    var min = Math.ceil(P * code.f * ratio);
    var tp = num(pk.testP);
    return { min: min, basis: code.t + (code.ratio && ratio !== 1 ? ' (St/S ' + ratio + ')' : '') + ' on ' + P + ' psig', low: !isNaN(tp) && tp < min, P: P };
  }

  /* ---- wall thickness screening, ASME B31.3 304.1.2 ----
     t = P D / (2 (S E W + P Y)) + c, against the nominal wall less the 12.5%
     mill tolerance, for every size and schedule drawn in each spec. S, E, W,
     Y, c and the design pressure come from the spec (defaults: S 20,000 psi,
     E 1.0, W 1.0, Y 0.4, c 0.0625", design P from the line data). A check
     that a schedule is in the right range - not the design calculation. */
  function wallCheck(doc) {
    var seen = {}, out = [];
    var ld = doc.meta.lineData || {};
    doc.pages.forEach(function (pg) {
      M.pipes(pg).forEach(function (p) {
        var k = [p.spec, p.size, p.sched].join('|');
        if (seen[k]) return; seen[k] = 1;
        var sp = M.specOf(doc, p.spec) || {};
        var P = num(sp.designP != null && sp.designP !== '' ? sp.designP : ld.designP);
        var S = num(sp.allowS) || 20000, E = num(sp.jointE) || 1, W = num(sp.weldW) || 1, Y = num(sp.coefY) || 0.4;
        var c = sp.corrAllow != null && sp.corrAllow !== '' ? num(sp.corrAllow) : 0.0625;
        var D = C.od(p.size), tn = C.wall(p.size, p.sched), tmin = tn * 0.875;
        var r = { spec: sp.name || '', size: p.size, sched: p.sched, P: P, S: S, E: E, c: c, D: D, tn: tn, tmin: tmin };
        if (isNaN(P)) { r.status = 'NO DESIGN P'; out.push(r); return; }
        var tp = P * D / (2 * (S * E * W + P * Y));
        r.treq = tp + c;
        r.status = tmin >= r.treq ? 'OK' : 'UNDER';
        out.push(r);
      });
    });
    return out;
  }
  function packagesCsv(doc) {
    var lines = [['PACKAGE', 'NAME', 'TEST PRESSURE', 'MEDIUM', 'HOLD', 'SHEETS', 'PIPE FT', 'WELDS', 'WELDED', 'EXAMINED', 'REJECTS', 'FLANGES TORQUED', 'OPEN MARKUPS', 'STATUS', 'TEST DATE', 'RESULT'].join(',')];
    (doc.packages || []).forEach(function (pk) {
      var s = packageStatus(doc, pk);
      lines.push([pk.no, pk.name, pk.testP, pk.medium, pk.hold, packageSheets(doc, pk).map(function (p) { return M.pageNumber(doc, p.id); }).join(' '),
                  s.pipeFt.toFixed(1), s.welds, s.welded, s.examined, s.rejects, s.flangeCalls ? s.torqued + '/' + s.flangeCalls : '', s.markupsOpen,
                  pk.result || (s.ready ? 'READY TO TEST' : 'OPEN'), pk.testDate, pk.result].map(csvEscape).join(','));
    });
    return lines.join('\r\n');
  }
  A.Pkg = { sheets: packageSheets, of: packageOf, status: packageStatus, csv: packagesCsv, TEST_CODES: TEST_CODES, testMinimum: testMinimum, wallCheck: wallCheck };

  A.Bom = { build: build, itemIndex: itemIndex, toCsv: toCsv, registerCsv: registerCsv, callouts: callouts, cutLength: cutLength,
            boltedJoints: boltedJoints, jointPairs: jointPairs, jointGoods: jointGoods, jointRating: jointRating, JOINT_GOODS: JOINT_GOODS, valveList: valveList, supportList: supportList,
            spoolList: spoolList, pipeParts: pipeParts, fitTakeout: fitTakeout, arcLength: arcLength };
})(window.IsoSketch);
