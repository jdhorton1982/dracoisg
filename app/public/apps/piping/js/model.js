/* Iso Sketch - document model.

   A document holds sheets. A sheet holds elements. Elements are:

     pipe   a straight run in 3D, stored as origin + unit direction + length
     fit    a fitting. Turn fittings (elbow/tee/cross) sit at a vertex.
            Inline fittings (flange/valve/reducer/cap) sit on the centerline,
            which is how a single-line isometric actually draws them.
     olet   a branch connection anywhere along a pipe, with a stub
     call   a callout circle with a leader
     note   free text
     cont   a continuation marker pointing at another sheet

   Inline fittings and olets keep a host pipe and a parameter t, so they ride
   along when the pipe is edited. Their absolute position is resolved on demand.
*/
window.IsoSketch = window.IsoSketch || {};
(function (A) {
  'use strict';

  var G = A.Geom, C = A.Catalog;
  var seq = 1;
  function uid(pfx) { return (pfx || 'e') + (Date.now().toString(36).slice(-4)) + (seq++).toString(36); }

  var SHEET_W = 1700, SHEET_H = 1100;   /* hundredths of a paper inch, 17 x 11 */
  var START = [240, 820];               /* where a continued run picks up */

  /* Scale presets: sheet units per model inch. 100 units = 1 paper inch. */
  var SCALES = [
    { k: '1/2"=1\'-0"', v: 100 / 24 },
    { k: '3/8"=1\'-0"', v: 100 / 32 },
    { k: '1/4"=1\'-0"', v: 100 / 48 },
    { k: '3/16"=1\'-0"', v: 100 / 64 },
    { k: '1/8"=1\'-0"', v: 100 / 96 },
    { k: '3/32"=1\'-0"', v: 100 / 128 },
    { k: '1/16"=1\'-0"', v: 100 / 192 },
    { k: '1/32"=1\'-0"', v: 100 / 384 }
  ];

  function newPage(name, scale) {
    return {
      id: uid('p'),
      name: name || 'Sheet 1',
      scale: scale || 100 / 48,
      origin: [520, 620],
      elements: []
    };
  }

  function newDoc() {
    var d = {
      version: 1,
      meta: {
        project: '', client: '', lineNo: '', service: '', drawingNo: '', rev: '0',
        date: new Date().toISOString().slice(0, 10),
        drawnBy: '', checkedBy: '', area: '', sheetNote: '',
        /* The welding procedure(s) the sheet is built to, for the title block. */
        wps: '',
        /* The customer's logo for the title block, as a data URL so the
           drawing file carries it - a print made on another machine that has
           no path to the image is a print with an empty box in the corner. */
        logo: '',
        /* Whose logo the title block shows: 'isosketch' (default), 'custom'
           (the image above, with "Built with IsoSketch.io" under it) or
           'none' (credit line only). */
        logoMode: 'isosketch',
        /* General notes, typed by the user. The drawing numbers them. */
        notes: [],
        /* Revision history, oldest first - the order someone enters them in.
           The block prints it newest first. { rev, date, desc, by } */
        revisions: [],
        /* The piping as it stood when each revision was issued - what the
           compare overlay lays the current drawing over. See A.Compare. */
        issued: []
      },
      /* Welders and WPSs for the weld log's qualification checks. */
      qual: { welders: [], wps: [] },
      /* Item codes from the company's catalogue, the line list, and the
         hydrotest packages the sheets belong to. */
      codes: [], lines: [], packages: [],
      settings: {
        grid: 6, allow45: false, theme: 'dark', sheetInk: 'light',
        showGrid: true, showDims: true, showBom: true, showWelds: true,
        showTitleBlock: true, showNorth: true, northAt: 'bl', deductTakeouts: true, bomScope: 'doc', autoGaskets: true,
        /* Graphic scale bar on the drawing, beside the title block's SCALE. */
        showScale: true,
        /* Below-ground pipe as a hidden (dashed) line, grade marks where it
           meets above-ground pipe, and the line-type key. */
        showGrade: true,
        /* Off by default. The legend took a third of the column on sheets
           where the fitter already knew every symbol on it; it is still there
           in Setup for the drawing that needs it. */
        showLegend: false,
        /* Which revision of the sheet layout this drawing has been brought up
           to. migrate() reads it to apply a changed default once, rather than
           on every open, so a setting somebody has since chosen is kept. */
        layoutRev: 2, specsRev: 3,
        /* Which way north faces on the sheet, in ninety-degree steps. 0 is the
           classic isometric with north up-left. The MODEL does not turn - east
           is east whatever this says - so changing it re-orients an existing
           drawing rather than moving anything in it. */
        northRot: 0,
        /* The arrow SYMBOL turned on its own, in degrees, for a sheet drawn
           over an imported print whose north is already decided. Zero on a
           drawing made here. See drawNorth in render.js. */
        northArrowRot: 0,
        showTags: true, showLineNos: true, autoValveTags: true, valveSeq: {},
        showSupports: true, supportPrefix: 'SP-', nextSupport: 1, showSupportElev: true,
        showElevs: 'cl', showFlow: true, boltNoteAll: false,
        /* Where elevations are written: 'all' as the rules place them, or
           'ends' at the free ends of the runs only. */
        elevAt: 'all',
        /* A field-drawn isometric has no plant datum; its elevations are
           relative to where the drawing started and are labelled REL. */
        fieldIso: false,
        showSpools: true, spoolPrefix: 'SPL-',
        showNotes: true, notesOn: 'first',
        showRevBlock: true, showRevTris: true, showClouds: true,
        showHighlights: true, hlColor: '#f5e050', hlWidth: 26,
        /* Plant elevation at model z = 0. Without it EL 0'-0" is a number,
           not an elevation, and nobody can set a shoe from it. */
        datum: 0,
        paper: 'tabloid',
        /* Field-fit allowance added to a piece that ends at a field weld,
           inches. 0 is the drawing's own length; shops commonly add 2-6". */
        fwAllow: 0,
        /* NDE percentage a spec calls for when it does not say. 5% random is
           B31.3 normal fluid service; set it per spec in the weld log. */
        ndePct: 5,
        showSkew: true, showStamps: true,
        /* Pipe bends: radius as a multiple of NPS, 3D unless a bend says. */
        bendR: 3,
        /* Dimensioning. 'leg' is one figure per leg; 'string' breaks each leg
           at the components on it. Overall adds a figure over a straight run
           made of several legs. Coordinates label turns, free ends, supports
           and nozzles with plant east and north. */
        dimStyle: 'leg', dimOverall: false, showCoords: 'off', coordE: 0, coordN: 0,
        showInsul: true, showSlope: true, instSeq: {},
        calloutR: 24, showWeldInfo: true, showNdeTri: true, showNdeLegend: true, itemTags: true, itemR: 13, autoValveFlanges: true, weldPrefix: 'W-', nextWeld: 1, nextMat: 1, nextFlange: 1, oletStub: 8
      },
      specs: JSON.parse(JSON.stringify(C.DEFAULT_SPECS)),
      active: { spec: 'CS1', size: '6', sched: '40', size2: '2', kind: 'flangeWn', olet: 'weldolet', ends: 'BW', support: 'supShoe', fitColor: 'pipe' },
      pages: [newPage('Sheet 1')],
      current: 0
    };
    return d;
  }

  function page(doc) { return doc.pages[doc.current]; }
  function byId(pg, id) {
    for (var i = 0; i < pg.elements.length; i++) if (pg.elements[i].id === id) return pg.elements[i];
    return null;
  }
  function pipes(pg) { return pg.elements.filter(function (e) { return e.k === 'pipe'; }); }

  function specOf(doc, id) {
    for (var i = 0; i < doc.specs.length; i++) if (doc.specs[i].id === id) return doc.specs[i];
    return doc.specs[0] || { id: '', name: '', mat: '', fittingMat: '', sched: '40', rating: '150#' };
  }

  /* ---- geometry of an element ---- */

  function pipeStart(e) { return e.p.slice(); }
  function pipeEnd(e) { return G.add(e.p, G.mul(e.d, e.len)); }
  function pointOnPipe(e, t) { return G.add(e.p, G.mul(e.d, e.len * t)); }

  /* Absolute position and direction, resolving a host pipe when there is one. */
  function resolve(pg, e) {
    if ((e.k === 'fit' || e.k === 'olet' || e.k === 'sup') && e.host) {
      var h = byId(pg, e.host);
      if (h && h.k === 'pipe') {
        var p = pointOnPipe(h, e.t == null ? 0.5 : e.t);
        var d = e.rev ? G.mul(h.d, -1) : h.d.slice();
        return { p: p, d: d, run: h };
      }
    }
    return { p: (e.p || [0, 0, 0]).slice(), d: (e.d || [1, 0, 0]).slice(), run: null };
  }

  function isTurn(e) {
    var c = C.comp(e.kind);
    return !!(c.turn || c.branch);
  }

  /* ---- snap points ---- */
  /* kinds: 'end' pipe end, 'vertex' fitting vertex, 'tip' olet stub tip, 'mid' pipe midpoint */
  function snapPoints(pg) {
    var out = [];
    pg.elements.forEach(function (e) {
      if (e.k === 'pipe') {
        out.push({ p: pipeStart(e), kind: 'end', el: e, t: 0 });
        out.push({ p: pipeEnd(e), kind: 'end', el: e, t: 1 });
        out.push({ p: pointOnPipe(e, 0.5), kind: 'mid', el: e, t: 0.5 });
      } else if (e.k === 'fit') {
        var r = resolve(pg, e);
        out.push({ p: r.p, kind: 'vertex', el: e });
        /* The symbol draws legs sticking out of the vertex and that is what
           people aim at - a tee's branch especially, which had nothing on it at
           all and so could not be built off. Each leg gets an aim point at the
           tip of its stub that snaps back to the vertex, where the centerlines
           actually meet, and carries the leg direction so whatever lands there
           comes out pointing the right way. */
        var cc = C.comp(e.kind);
        var legs = [];
        if (cc.turn || cc.branch) {
          if (e.d) {
            legs.push(e.d.slice());
            if (cc.branch) legs.push(G.mul(e.d, -1));
          }
          if (e.d2) {
            legs.push(e.d2.slice());
            if (cc.legs === 4) legs.push(G.mul(e.d2, -1));
          }
        } else if (cc.inline && e.d) {
          /* Both ends of a reducer, a valve, a flange; the one connecting end
             of a cap or a blind, which closes off the other way. */
          if ((cc.legs || 2) >= 2) legs.push(e.d.slice());
          legs.push(G.mul(e.d, -1));
        }
        /* Only where there is no pipe to snap to. A fitting riding a run
           already sits on snap points the pipe provides, and putting ports over
           them would steal the click that hosts the next component onto that
           pipe - which is a worse bug than the one this fixes. */
        if (e.host) legs.length = 0;
        if (legs.length) {
          var symR = (A.Symbols && A.Symbols.symR) ? A.Symbols.symR(e.size) : 12;
          var reach = symR * 1.5 / (pg.scale || 1);
          legs.forEach(function (lv) {
            out.push({ p: r.p, at: G.add(r.p, G.mul(lv, reach)), kind: 'port', el: e, dir: lv });
          });
        }
      } else if (e.k === 'olet') {
        var o = resolve(pg, e);
        out.push({ p: o.p, kind: 'vertex', el: e });
        out.push({ p: G.add(o.p, G.mul(e.d, e.stub || 8)), kind: 'tip', el: e });
      } else if (e.k === 'sup') {
        out.push({ p: resolve(pg, e).p, kind: 'vertex', el: e });
      } else if (e.k === 'fw') {
        out.push({ p: e.p.slice(), kind: 'vertex', el: e });
      }
    });
    return out;
  }

  /* ---- where a flange is welded to its pipe ----
     Not the flange's own point. That point is the bolted face - the middle of
     the symbol, where two flanges meet on a gasket - and nothing is welded
     there. A weld neck is welded where its hub meets the pipe, behind the
     back face, on the side away from the bolting; a slip-on at its back face.
     The symbol is drawn that way round (symbols.js: faces either side of the
     point, hub on the -run side), so the weld is measured off the same
     drawing distances, in sheet units, and turned back into model inches.
     An orifice flange pair is welded on both outer sides. A blind, a
     threaded or a lap-joint flange, a gasket and a bolt set are not welded:
     no tips. */
  var FLANGE_WELD_AT = { flangeWn: 0.89, flangeSo: 0.36, orificeFl: 0.36 };
  function flangeWeldTips(pg, e, r) {
    var n = FLANGE_WELDS[e.kind] == null ? 1 : FLANGE_WELDS[e.kind];
    if (!n) return [];
    var symR = (A.Symbols && A.Symbols.symR) ? A.Symbols.symR(e.size) : 12;
    var pl = G.len2 ? G.len2(G.proj(r.d)) : Math.sqrt(Math.pow(G.proj(r.d)[0], 2) + Math.pow(G.proj(r.d)[1], 2));
    var k = FLANGE_WELD_AT[e.kind] == null ? 0.6 : FLANGE_WELD_AT[e.kind];
    var off = symR * k / ((pg.scale || 1) * (pl > 0.2 ? pl : 1));
    var dirs = n >= 2 ? [G.mul(r.d, -1), r.d] : [G.mul(r.d, -1)];
    return dirs.map(function (lv) { return { p: G.add(r.p, G.mul(lv, off)), dir: lv }; });
  }

  /* Points where metal meets metal. Used for weld dots and for pointing callouts. */
  function weldPoints(pg) {
    var pts = [], seen = {};
    /* A pipe bend is the pipe going round the corner - nothing is welded
       there, so its vertex gets no dot. Nor is a flange's face: a pipe ending
       at a flange ends at the bolted face, and the flange's weld dot goes
       where it is welded (flangeWeldTips), so the pipe end must not put a
       second dot on the face. */
    var key = function (p) { return p.map(function (v) { return Math.round(v * 100); }).join(','); };
    pg.elements.forEach(function (e) {
      if (e.k === 'fit' && e.kind === 'bend' && !e.host && e.p) seen[key(e.p)] = 1;
      else if (e.k === 'fit' && (C.comp(e.kind).group === 'Flange' || C.comp(e.kind).flangeLike)) seen[key(resolve(pg, e).p)] = 1;
    });
    var NW = C.NOWELD_ENDS || { GRV: 1 };
    function push(p, why, grv, d) {
      var k = p.map(function (v) { return Math.round(v * 100); }).join(',');
      if (seen[k]) return null;
      seen[k] = 1;
      pts.push({ p: p, why: why, grv: !!grv, d: d });
      return pts[pts.length - 1];
    }
    /* Grooved: no weld, so no weld dot and no weld count - a coupling mark
       is drawn instead where two grooved pipes meet with nothing between. */
    pg.elements.forEach(function (e) {
      if (e.k === 'pipe') {
        /* A pipe joint that is not a weld still gets its mark - a bell, a
           coupling - drawn from `je` instead of a dot. */
        var g = !!NW[e.ends];
        [pipeStart(e), pipeEnd(e)].forEach(function (q) { var w = push(q, 'pipe', g, e.d); if (w && g) { w.je = e.ends; w.sz = e.size; } });
      }
      else if (e.k === 'fit') {
        var c = C.comp(e.kind);
        if (c.group === 'Flange' || c.flangeLike) { flangeWeldTips(pg, e, resolve(pg, e)).forEach(function (t) { push(t.p, 'flange'); }); }
        else if (c.group === 'Expansion' || c.betweenFaces) return;   /* its welds, if any, are at its ends */
        else if (c.inline) push(resolve(pg, e).p, 'inline', c.group === 'Grooved' || !!NW[e.ends] || (c.group === 'Fire' && !c.fireValve));
      } else if (e.k === 'olet') push(resolve(pg, e).p, 'olet', !!C.comp(e.kind).noWeld);
    });
    return pts;
  }

  /* ---- editing ---- */

  function add(pg, el) {
    if (!el.id) el.id = uid(el.k);
    pg.elements.push(el);
    return el;
  }

  function remove(pg, id) {
    var gone = byId(pg, id);
    /* A map bubble deleted by hand stays deleted: the map remembers the joint
       it was for and does not bubble it again. */
    if (gone && gone.k === 'call' && gone.key && pg.map) {
      pg.map.skip = pg.map.skip || {};
      pg.map.skip[gone.key] = 1;
    }
    /* Same for an item balloon taken off by hand. */
    if (gone && gone.k === 'item' && gone.key) {
      pg.itemSkip = pg.itemSkip || {};
      pg.itemSkip[gone.key] = 1;
    }
    pg.elements = pg.elements.filter(function (e) {
      if (e.id === id) return false;
      if ((e.k === 'fit' || e.k === 'olet' || e.k === 'sup') && e.host === id) return false;  /* orphans go too */
      if (e.mate === id) return false;       /* a valve's own mating flanges go with it */
      return true;
    });
    /* A mating flange removed on its own: the valve is no longer fully mated. */
    if (gone && gone.mate) {
      var v = byId(pg, gone.mate);
      if (v && !pg.elements.some(function (e) { return e.mate === v.id; })) delete v.mated;
    }
  }

  /* ---- a flanged valve's mating flanges ----
     A flanged valve in a welded line is two bolted joints: a flange each side,
     welded to the pipe, bolted to the valve. Placing the valve places both,
     tied to it - they slide with it, go when it goes, and the BOM, the weld map
     and the flange map read them as the joints they are. Placed just clear of
     the valve's own symbol, which is how they read on an isometric; the
     symbols are not to scale and the take-out is the BOM's business. */
  function addMates(doc, pg, v, kind) {
    var host = byId(pg, v.host);
    if (!host || !(host.len > 0) || v.t == null) return [];
    var symR = (A.Symbols && A.Symbols.symR) ? A.Symbols.symR(v.size) : 12;
    var dt = (symR * 2.6 / (pg.scale || 1)) / host.len;
    var made = [];
    [-1, 1].forEach(function (sgn) {
      var t = v.t + sgn * dt;
      if (t < -0.001 || t > 1.001) return;      /* valve on the end of the run: that side bolts to something else */
      t = Math.max(0, Math.min(1, t));
      /* On grooved pipe the flange is a grooved flange adapter, not a weld neck. */
      var grv = host.ends === 'GRV', pe = host.ends === 'BF' || host.ends === 'EF';
      /* On HDPE the mating "flange" is a fused flange adapter with its backup ring. */
      var f = makeFit(doc, kind || (grv ? 'grvFlgAdapter' : pe ? 'hdpeFlgAdapter' : doc.settings.valveFlange || 'flangeWn'), pointOnPipe(host, t), host.d);
      f.host = host.id; f.t = t; f.size = v.size; f.sched = v.sched || host.sched; f.spec = v.spec || host.spec;
      f.ends = grv ? 'GRV' : pe ? host.ends : 'BW'; f.rev = sgn < 0; f.mate = v.id;
      add(pg, f); made.push(f);
    });
    if (made.length) v.mated = true;
    return made;
  }
  function removeMates(pg, v) {
    var n = 0;
    pg.elements = pg.elements.filter(function (e) { if (e.mate === v.id) { n++; return false; } return true; });
    delete v.mated;
    return n;
  }

  /* Cut a pipe at parameter t and return the two halves. Hosted children are
     re-pointed at whichever half they now sit on. */
  function splitPipe(pg, pipe, t) {
    if (t <= 0.001 || t >= 0.999) return [pipe, null];
    var cut = pointOnPipe(pipe, t);
    var lenA = pipe.len * t, lenB = pipe.len - lenA;
    var b = JSON.parse(JSON.stringify(pipe));
    b.id = uid('pipe');
    b.p = cut; b.len = lenB;
    pipe.len = lenA;
    pg.elements.push(b);
    pg.elements.forEach(function (e) {
      if ((e.k === 'fit' || e.k === 'olet' || e.k === 'sup') && e.host === pipe.id) {
        if (e.t > t) { e.host = b.id; e.t = (e.t - t) / (1 - t); }
        else { e.t = e.t / t; }
      }
    });
    return [pipe, b];
  }

  /* Find the pipe (and t) nearest to a sheet-space point. */
  function hitPipe(pg, sheetPt, scale, origin, tol) {
    var best = null;
    pipes(pg).forEach(function (e) {
      var a = G.toSheet(pipeStart(e), scale, origin);
      var b = G.toSheet(pipeEnd(e), scale, origin);
      var n = G.nearestOnSeg(a, b, sheetPt);
      if (n.d <= (tol || 14) && (!best || n.d < best.d)) best = { pipe: e, t: n.t, d: n.d, p: n.p };
    });
    return best;
  }

  /* Insert an elbow (or the right turn fitting) at a vertex between two legs. */
  /* By the angle turned. A rolling offset turns through whatever angle its
     offsets make, which is rarely exactly 45 or 90; anything up to 60 is cut
     from a 45, anything more from a 90. Carrying straight on is no turn at
     all - a joint, not an elbow. */
  function turnKindFor(d1, d2) {
    var c = G.dot(G.norm(d1), G.norm(d2));
    if (c < -0.99) return null;                  /* straight back on itself */
    if (c > 0.999) return null;                  /* straight on */
    if (Math.abs(c) < 0.01) return 'elbow90';    /* 90 degrees */
    return c >= 0.5 ? 'elbow45' : 'elbow90';
  }
  /* The angle a run turns through at a corner, degrees. */
  function turnAngle(d1, d2) {
    var c = Math.max(-1, Math.min(1, G.dot(G.norm(d1), G.norm(d2))));
    return Math.acos(c) * 180 / Math.PI;
  }

  var PIPE_ENDS = { GRV: 1, BF: 1, EF: 1, MJ: 1, PO: 1 };
  function makePipe(doc, p, d, len) {
    var sp = specOf(doc, doc.active.spec);
    var e = {
      k: 'pipe', p: p.slice(), d: d.slice(), len: len,
      size: doc.active.size, sched: doc.active.sched, spec: sp.id, tag: ''
    };
    if (doc.active.color) e.color = doc.active.color;
    /* Grooved pipe: its ends are rolled for couplings, not bevelled for welds.
       HDPE is fused (butt or electrofusion), ductile iron push-on or MJ. */
    var pe = doc.active.ends || sp.ends;
    if (PIPE_ENDS[pe]) e.ends = pe;
    else if (pe === 'FLG' || pe === 'THD' || pe === 'SW' || pe === 'BW') { /* bevelled, threaded or socket: the default */ }
    if (sp.ends === 'PO' && pe === 'MJ') e.ends = 'PO';   /* DI pipe is push-on; its fittings are MJ */
    /* Below ground (buried): drawn as a hidden line, its own BOM line, and a
       grade mark where it comes up to meet the above-ground piping. */
    if (doc.active.ug) { e.ug = true; if (doc.active.cover) e.cover = doc.active.cover; }
    return e;
  }

  /* Where buried pipe meets above-ground pipe: every point a below-ground
     pipe end shares with an above-ground one. Returns [{ p, ag, ug }] with
     p the model point and ag / ug the two pipes, for the grade marks. */
  function gradeBreaks(pg) {
    var at = {};
    pipes(pg).forEach(function (e) {
      [pipeStart(e), pipeEnd(e)].forEach(function (q, i) {
        var k = ptKey3(q);
        (at[k] = at[k] || []).push({ e: e, end: i, p: q });
      });
    });
    var out = [];
    Object.keys(at).forEach(function (k) {
      var L = at[k], ug = L.filter(function (x) { return !!x.e.ug; }), ag = L.filter(function (x) { return !x.e.ug; });
      if (ug.length && ag.length) out.push({ p: L[0].p, ag: ag[0].e, agEnd: ag[0].end, ug: ug[0].e });
    });
    return out;
  }

  /* The angle a turning fitting turns the run through: 0 straight on, 90 a
     square corner. Its two legs point away from the vertex, so straight on is
     legs pointing opposite ways. */
  function fitTurnAngle(e) {
    if (!e || !e.d || !e.d2) return null;
    var c = Math.max(-1, Math.min(1, -G.dot(G.norm(e.d), G.norm(e.d2))));
    return Math.acos(c) * 180 / Math.PI;
  }

  function makeFit(doc, kind, p, d, d2) {
    var sp = specOf(doc, doc.active.spec);
    var e = {
      k: 'fit', kind: kind, p: p.slice(), d: d.slice(),
      size: doc.active.size, size2: doc.active.size2, sched: doc.active.sched,
      spec: sp.id, ends: doc.active.ends || sp.ends || 'BW', tag: '', rev: false
    };
    if (d2) e.d2 = d2.slice();
    applyFitColor(doc, e);
    var c = C.comp(kind);
    /* Every flange has a bolt hole orientation whether or not anyone says so.
       Recording the default means a rotated one is a change from something,
       rather than a field nobody filled in. */
    if (c.group === 'Flange') { e.bolt = 'straddle'; e.boltNote = ''; if (sp.face && sp.face !== 'RF') e.face = sp.face; }
    if (kind === 'bend') e.bendR = doc.settings.bendR || 3;
    if (kind === 'nozzle') { e.ends = 'FLG'; e.equip = ''; e.noz = ''; }
    if (c.group === 'Grooved') e.ends = 'GRV';
    /* Ductile iron: pipe is push-on, fittings and valves mechanical joint. */
    if (e.ends === 'PO') e.ends = sp.fitEnds || 'MJ';
    /* HDPE parts are fused on: by butt fusion unless the line is electrofused. */
    if (c.hdpe) e.ends = c.efJoint || e.ends === 'EF' ? 'EF' : 'BF';
    if (c.ej === 'rubber') e.ends = 'FLG';
    if (c.ej === 'grooved') e.ends = 'GRV';
    if (c.ej === 'tied' || c.ej === 'universal') e.tieRods = true;
    /* A valve arrives tagged. Numbering it later means going back over the
       drawing to find the ones that were missed, which is when they get missed. */
    if (C.isValveLike(kind) && doc.settings.autoValveTags) {
      var px = C.valvePrefix(kind);
      var seq = doc.settings.valveSeq || (doc.settings.valveSeq = {});
      seq[px] = (seq[px] || 0) + 1;
      e.tag = px + '-' + seq[px];
    }
    return e;
  }

  /* ---------------------------------------------------------------------
     A fitting cut into an existing run belongs to that run.

     Its size, schedule and spec come from the PIPE, never from whatever the
     top bar happens to say at the moment somebody clicks. The top bar is what
     you are about to draw; the pipe is what is already there, and a tee welded
     into a 6" header is a 6" tee whichever size is selected for the branch you
     are drawing off it.
     --------------------------------------------------------------------- */
  function adoptFromHost(e, pipe) {
    if (!e || !pipe) return e;
    e.size = pipe.size;
    e.sched = pipe.sched;
    e.spec = pipe.spec;
    /* A grooved run takes grooved fittings and valves. */
    if (pipe.ends === 'GRV' && e.k === 'fit') {
      var gc = C.comp(e.kind);
      if (gc.group === 'Fitting' || C.isValve(e.kind) || (gc.group === 'Expansion' && gc.ej !== 'rubber')) e.ends = 'GRV';
    }
    /* A fused HDPE run takes fused fittings; its valves stay flanged (they
       bolt to flange adapters). A ductile iron run takes MJ fittings and valves. */
    if ((pipe.ends === 'BF' || pipe.ends === 'EF') && e.k === 'fit' && C.comp(e.kind).group === 'Fitting') e.ends = pipe.ends;
    if ((pipe.ends === 'PO' || pipe.ends === 'MJ') && e.k === 'fit') {
      var dc = C.comp(e.kind);
      if (dc.group === 'Fitting' || C.isValve(e.kind)) e.ends = 'MJ';
    }
    return e;
  }

  /* ---------------------------------------------------------------------
     Branching off the middle of a run: cut the pipe and drop a tee in.

     THIS LIVES HERE AND NOT IN tools.js BECAUSE IT IS A RULE, NOT AN
     INTERACTION. It was in tools.js and it was wrong: the tee was built from
     `doc.active.size`, which is the size of the branch about to be drawn, and
     the header size was never taken from the pipe being cut. Branch a 2" line
     off a 6" header and you got a tee whose header was 2" - drawn small, and
     listed in the BOM as an equal 2" tee rather than a 6" x 2" reducing tee.
     That is the wrong part ordered, off a drawing that looks deliberate.

     The Component tool had the rule right all along, which is exactly why the
     fault survived: the same fitting placed the other way was correct, so the
     drawing disagreed with itself depending on how it had been made.

     Written as one function so both routes share it and a check can call it
     with no DOM in the way - see scripts/check-tee-sizes.js.
     --------------------------------------------------------------------- */
  function insertBranchTee(doc, pg, hostPipe, t, p, branchDir) {
    splitPipe(pg, hostPipe, t);

    /* EQUAL OR REDUCING IS DECIDED BY THE TWO SIZES, NOT ASSUMED.
       This always made a `tee`, whose BOM line is `TEE, {ends}, {size}` with no
       branch size in it - so a 6" x 2" branch was ordered as a 6" equal tee and
       the legend called it "Tee, Equal". The catalog has carried `teeRed` all
       along; nothing was choosing it. */
    var branchSize = doc.active.size;
    var kind = String(branchSize) === String(hostPipe.size) ? 'tee' : 'teeRed';

    var tee = makeFit(doc, kind, p, hostPipe.d, branchDir);
    adoptFromHost(tee, hostPipe);      /* the header is the run being cut */
    tee.size2 = branchSize;            /* the branch is what is being drawn */
    return add(pg, tee);
  }

  function makeOlet(doc, kind, host, t, d) {
    var sp = specOf(doc, doc.active.spec);
    var e = {
      k: 'olet', kind: kind, host: host, t: t, d: d.slice(),
      size2: doc.active.size2, sched: doc.active.sched, spec: sp.id,
      stub: doc.settings.oletStub, tag: '', label: ''
    };
    applyFitColor(doc, e);
    /* An instrument arrives with its loop tag, the way a valve does. */
    var inst = C.comp(kind).inst;
    if (inst) {
      var seq = doc.settings.instSeq || (doc.settings.instSeq = {});
      seq[inst] = (seq[inst] || 100) + 1;
      e.tag = inst + '-' + seq[inst];
      if (C.nps(e.size2) > 1) e.size2 = '1/2';
      e.stub = Math.max(e.stub || 8, 10);
    }
    return e;
  }

  /* The callout itself is the shared module's, so a bubble drawn here and a
     bubble drawn over a PDF page in redline are the same object. */
  /* A support rides a run at a position, like an olet. Which way it goes off the
     pipe is gravity's call, not the user's: hangers and U-bolts go up, anything
     that stands on steel goes down. */
  /* Which way a support faces. North on an isometric is a fixed direction on
     the sheet, not something the reader can work out from a hexagon, so the
     letter is written next to the mark. Blank means nobody has said, which is
     different from facing north. */
  /* ---- NDE completed: the triangle beside a weld bubble ----

     A weld map read off the wall has to answer "was it shot?" without the
     table, and the X-ray number above the bubble only says a number was
     issued. A filled triangle in the method's colour says the examination
     was performed and accepted. One triangle per method, so a weld that got
     RT and PT shows both.

     The colour is per METHOD, set once for the job in Setup > Callouts, so
     every RT on every sheet is the same colour and the legend can say what
     each one means. A job that uses its own scheme (purple for PAUT, say)
     changes it there; a method the list does not have can be added. The
     shape is what carries it on a mono plot - the code is written inside. */
  var NDE_DEFAULTS = [
    { code: 'RT',   name: 'Radiography',            color: '#7b2cbf' },
    { code: 'UT',   name: 'Ultrasonic',             color: '#0277bd' },
    { code: 'PAUT', name: 'Phased array UT',        color: '#00897b' },
    { code: 'TOFD', name: 'Time of flight',         color: '#5d4037' },
    { code: 'MT',   name: 'Magnetic particle',      color: '#e65100' },
    { code: 'PT',   name: 'Liquid penetrant',       color: '#c2185b' },
    { code: 'VT',   name: 'Visual',                 color: '#2e7d32' },
    { code: 'PMI',  name: 'Positive material ID',   color: '#546e7a' },
    { code: 'HT',   name: 'Hardness',               color: '#f9a825' }
  ];
  function ndeProcs(doc) {
    var l = doc && doc.settings && doc.settings.ndeProcs;
    return (l && l.length) ? l : NDE_DEFAULTS;
  }
  function ndeProc(doc, code) {
    var k = String(code || '').trim().toUpperCase();
    return ndeProcs(doc).filter(function (p) { return String(p.code).toUpperCase() === k; })[0] || null;
  }
  /* The completed methods on a weld, in the order the job lists them, each
     with its colour. A code the list no longer carries still draws (grey) -
     an examination that happened does not un-happen because somebody tidied
     the Setup list. */
  function ndeMarks(doc, e) {
    var done = (e && e.ndeDone) || [];
    if (!done.length) return [];
    var order = ndeProcs(doc).map(function (p) { return String(p.code).toUpperCase(); });
    return done.slice().sort(function (a, b) {
      var ia = order.indexOf(String(a).toUpperCase()), ib = order.indexOf(String(b).toUpperCase());
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    }).map(function (c) {
      var p = ndeProc(doc, c);
      return { code: String(c).toUpperCase(), color: (p && p.color) || '#78909c' };
    });
  }

  var SUPPORT_FACES = ['', 'N', 'S', 'E', 'W'];

  /* ---- valve stem orientation ----

     Which way the handwheel points. It is drawn rather than lettered, because
     the six directions all project to six different directions on an isometric
     and a picture of the stem is the statement.

     A stem is always PERPENDICULAR to the run - a handwheel cannot come out of
     the end of the pipe - so a direction along the run is not offered, and one
     that has become parallel because the run was turned later is ignored at
     draw time rather than drawn through the pipe. */
  var VALVE_STEMS = [
    { v: '', t: 'Not stated', d: null },
    { v: 'UP', t: 'Up', d: [0, 0, 1] },
    { v: 'DN', t: 'Down', d: [0, 0, -1] },
    { v: 'N', t: 'North', d: [0, 1, 0] },
    { v: 'S', t: 'South', d: [0, -1, 0] },
    { v: 'E', t: 'East', d: [1, 0, 0] },
    { v: 'W', t: 'West', d: [-1, 0, 0] }
  ];

  function stemVec(key) {
    for (var i = 0; i < VALVE_STEMS.length; i++) {
      if (VALVE_STEMS[i].v === key) return VALVE_STEMS[i].d ? VALVE_STEMS[i].d.slice() : null;
    }
    return null;
  }

  function stemLabel(key) {
    for (var i = 0; i < VALVE_STEMS.length; i++) if (VALVE_STEMS[i].v === key) return VALVE_STEMS[i].t;
    return '';
  }

  /* True when this stem can exist on a run pointing that way. */
  function stemFitsRun(key, runDir) {
    var s = stemVec(key);
    if (!s || !runDir) return false;
    return Math.abs(G.dot(s, G.norm(runDir))) < 0.001;
  }

  /* The stem to actually draw: what was asked for, if it is still possible. */
  function stemFor(e, runDir) {
    if (!e.stem) return null;
    return stemFitsRun(e.stem, runDir) ? stemVec(e.stem) : null;
  }

  /* Turn a valve's handwheel about the run: 90 degrees (quarter turn) or 180
     (to the other side). The stem drawn now - stated, or the default - is
     where it turns from. Returns the new key, or null on a run no stem
     direction fits square to (a 45). */
  function turnStem(e, runDir, deg) {
    var d = G.norm(runDir);
    var cur = stemFor(e, d) || (Math.abs(d[2]) > 0.5 ? [1, 0, 0] : [0, 0, 1]);
    var nx = deg === 180 ? G.mul(cur, -1) : G.cross(d, cur);
    var best = null, bd = 0.9;
    VALVE_STEMS.forEach(function (s) { if (s.d && G.dot(s.d, nx) > bd) { bd = G.dot(s.d, nx); best = s.v; } });
    return best;
  }

  function makeSupport(doc, kind, host, t) {
    var st = doc.settings;
    var e = {
      k: 'sup', kind: kind, host: host, t: t, face: '',
      d: (C.comp(kind).up ? [0, 0, 1] : [0, 0, -1]),
      tag: st.supportPrefix + st.nextSupport, note: '',
      /* tos null means "derive it from the type's height"; setting it makes the
         steel elevation the fixed thing and the height the answer, which is the
         way round a fabricator actually works - the structural drawing gives
         the steel, and the shoe is what gets made to suit. */
      tos: null, hgt: null
    };
    applyFitColor(doc, e);
    st.nextSupport++;
    return e;
  }

  /* ---- elevations ----
     Model z is measured from wherever the drawing started. Everything anyone
     builds from is measured from the plant datum, so every elevation the app
     reports goes through here. */
  function elev(doc, z) { return (doc.settings.datum || 0) + z; }

  /* Pipe centerline, bottom and top of pipe at a support, in plant elevation. */
  function supportElevs(doc, pg, e) {
    var r = resolve(pg, e);
    var host = r.run || (e.host ? byId(pg, e.host) : null);
    var od = host ? C.od(host.size) : 0;
    var cl = elev(doc, r.p[2]);
    /* Which side the steel is on is the support's own direction, so a
       support somebody flipped reports the elevation of the steel it is
       actually on. The catalog's `up` is only the default for a new one. */
    var up = e.d ? e.d[2] > 0 : !!C.comp(e.kind).up;
    var face = up ? cl + od / 2 : cl - od / 2;          /* top or bottom of pipe */
    var h = e.hgt == null ? (C.comp(e.kind).supH || 0) : e.hgt;
    var steel = e.tos == null ? (up ? face + h : face - h) : e.tos;
    return {
      cl: cl, bop: cl - od / 2, top: cl + od / 2, face: face,
      steel: steel, height: Math.abs(steel - face), up: up, od: od
    };
  }

  /* ---- field welds and spools ----

     A spool is what leaves the shop in one piece, and what ends a spool is a
     field weld. So the field welds are the input and the spool numbers fall out
     of them - asking someone to tag every pipe with a spool number instead
     would be asking them to do the arithmetic by hand and then keep it right.

     A field weld sits at a joint, never mid-pipe, because that is where welds
     are. Placing one snaps it to the nearest joint for the same reason. */
  function makeFieldWeld(doc, p3) {
    return { k: 'fw', p: p3.slice(), tag: '' };
  }

  function ptKey3(p) {
    return [0, 1, 2].map(function (i) { return Math.round(p[i] * 8); }).join(',');
  }

  /* Pipes joined end to end, cut wherever a field weld sits on the joint.
     Returns a list of spools, each a list of pipe ids. */
  function spools(pg) {
    var pipes = pg.elements.filter(function (e) { return e.k === 'pipe'; });
    var cut = {};
    pg.elements.forEach(function (e) { if (e.k === 'fw') cut[ptKey3(e.p)] = 1; });

    var byId = {}, adj = {};
    pipes.forEach(function (p) { byId[p.id] = p; adj[p.id] = []; });
    var atPoint = {};
    pipes.forEach(function (p) {
      [pipeStart(p), pipeEnd(p)].forEach(function (q) {
        var k = ptKey3(q);
        (atPoint[k] = atPoint[k] || []).push(p.id);
      });
    });
    Object.keys(atPoint).forEach(function (k) {
      if (cut[k]) return;                       /* a field weld ends the spool here */
      var ids = atPoint[k];
      for (var i = 0; i < ids.length; i++) {
        for (var j = i + 1; j < ids.length; j++) {
          adj[ids[i]].push(ids[j]); adj[ids[j]].push(ids[i]);
        }
      }
    });

    var seen = {}, out = [];
    pipes.forEach(function (p) {
      if (seen[p.id]) return;
      var group = [], stack = [p.id];
      seen[p.id] = 1;
      while (stack.length) {
        var id = stack.pop();
        group.push(id);
        (adj[id] || []).forEach(function (n) { if (!seen[n]) { seen[n] = 1; stack.push(n); } });
      }
      out.push(group);
    });
    return out;
  }

  /* Stamp a number on every pipe, in the order the spools appear on the sheet. */
  function numberSpools(doc) {
    var n = 0, px = doc.settings.spoolPrefix || 'SPL-';
    doc.pages.forEach(function (pg) {
      spools(pg).forEach(function (group) {
        n++;
        var tag = px + n;
        group.forEach(function (id) { var p = byId(pg, id); if (p) p.spool = tag; });
      });
    });
    return n;
  }

  /* ---- revisions ----

     The rev the drawing is currently at is the last row of the history, not a
     separate field someone has to remember to bump. Two places holding the same
     number is two places to disagree, and the one in the title block is the one
     everybody reads. Before there is any history it falls back to meta.rev, so
     a drawing that never gets revised still says rev 0. */
  function currentRev(doc) {
    var rows = (doc.meta.revisions || []).filter(function (r) {
      return r && String(r.rev || '').trim();
    });
    return rows.length ? String(rows[rows.length - 1].rev).trim() : (doc.meta.rev || '0');
  }

  /* The one after this one. Numbers count up, letters walk the alphabet, and
     anything else is left alone for the user to type - a job that revises
     0, A, B, 1 is doing something no rule of mine is going to guess right. */
  function nextRev(cur) {
    var s = String(cur == null ? '' : cur).trim();
    if (!s) return '1';
    if (/^\d+$/.test(s)) return String(parseInt(s, 10) + 1);
    if (/^[A-Za-z]$/.test(s)) {
      var up = s === s.toUpperCase();
      var c = s.toUpperCase();
      if (c === 'Z') return s + '1';
      var n2 = String.fromCharCode(c.charCodeAt(0) + 1);
      return up ? n2 : n2.toLowerCase();
    }
    return s;
  }

  /* A triangle marks what changed, so it carries the rev it belongs to. It is
     placed in sheet space beside the change, like a callout. */
  function makeRevTri(doc, p2) {
    return { k: 'revtri', p: p2.slice(), text: currentRev(doc) };
  }

  /* A cloud round the area that changed. It draws its own triangle rather than
     dropping a separate one beside it: a cloud and a triangle that can be moved
     apart, or left saying different revs, is two things to keep in step and no
     way to notice when they are not. One entity, one rev, one thing to delete. */
  function makeCloud(doc, p2, w, h) {
    return {
      k: 'cloud', p: p2.slice(),
      w: Math.max(40, w || 0), h: Math.max(40, h || 0),
      text: currentRev(doc), tri: true, triAt: 'tr'
    };
  }

  /* ---- highlighter ----
     For showing which lines are in a hydrotest pack. Sheet space, like the
     callouts, because it marks the drawing rather than the pipe: highlighting
     a run and then moving that run is not a request to drag the highlight
     along with it.

     Translucent and drawn under everything, so what it covers stays readable.
     A highlight that hides the line it points at has the job backwards. */
  /* ---- pipe colours ----
     For telling systems apart on one sheet - a header in one colour, the
     branch lines in another - or for marking what is new work on an as-built.
     The default is the sheet's ink, so a drawing that never chose a colour
     prints black. */
  var PIPE_COLORS = [
    { v: '', t: 'Ink' },
    { v: '#d0021b', t: 'Red' }, { v: '#1163d6', t: 'Blue' }, { v: '#1f9a56', t: 'Green' },
    { v: '#e8761a', t: 'Orange' }, { v: '#7b3fc4', t: 'Purple' }
  ];

  /* ---- fitting colours ----
     A fitting, olet or support takes a colour the same way a pipe does:
     ink (unset), one of PIPE_COLORS, or 'pipe' - the colour of the run it
     sits on, live, so recolouring a run recolours what is on it. New ones
     take the drawing's fitting colour (doc.active.fitColor, 'pipe' unless
     changed): draw a red line and its elbows and valves come out red too.
     Fittings drawn before this have no colour and stay ink. */
  function applyFitColor(doc, e) {
    var fc = doc.active.fitColor == null ? 'pipe' : doc.active.fitColor;
    if (fc) e.color = fc;
  }
  function pipeAt(pg, p) {
    var best = null, bd = 1e9;
    pipes(pg).forEach(function (pp) {
      [pipeStart(pp), pipeEnd(pp)].forEach(function (q) {
        var d = Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]) + Math.abs(q[2] - p[2]);
        if (d < bd) { bd = d; best = pp; }
      });
    });
    return bd < 1 ? best : null;
  }
  /* The colour to draw it in, or null for the sheet's ink. */
  function fitColor(pg, e) {
    if (!e || !e.color) return null;
    if (e.color !== 'pipe') return e.color;
    var host = e.host ? byId(pg, e.host) : null;
    if (host && host.k === 'pipe') return host.color || null;
    if (host && host.k === 'fit') return fitColor(pg, host);
    var pp = e.p ? pipeAt(pg, e.p) : null;
    return pp ? (pp.color || null) : null;
  }

  var HL_COLORS = [
    { v: '#f5e050', t: 'Yellow' }, { v: '#f58ac0', t: 'Pink' },
    { v: '#6fd88b', t: 'Green' },  { v: '#f7a95c', t: 'Orange' },
    { v: '#6cc4f0', t: 'Blue' }
  ];

  function makeHighlight(doc, p2) {
    return {
      k: 'hl', pts: [p2.slice()],
      color: doc.settings.hlColor || HL_COLORS[0].v,
      w: doc.settings.hlWidth || 26
    };
  }

  /* ---- slope ----
     A rate as people write it - 1/8"/FT, 1/4 PER FT, 1%, 1:100 - as inches
     of fall per foot of run. Null when it does not read as a rate. */
  function slopeRate(str) {
    var t = String(str || '').toUpperCase().replace(/\s+/g, ' ').trim();
    var m;
    if ((m = t.match(/^(\d+(?:\.\d+)?)\s*%/))) return parseFloat(m[1]) / 100 * 12;
    if ((m = t.match(/^1\s*:\s*(\d+(?:\.\d+)?)/))) return 12 / parseFloat(m[1]);
    if ((m = t.match(/^(\d+)\s*\/\s*(\d+)/))) return parseInt(m[1], 10) / parseInt(m[2], 10);
    if ((m = t.match(/^(\d+(?:\.\d+)?)/))) return parseFloat(m[1]);
    return null;
  }

  /* ---- stamps ----
     The rubber stamp on a print: AS-BUILT, FIELD VERIFIED, APPROVED, VOID,
     with who and when. Sheet space, like a cloud - it stamps the paper, not
     the pipe. The colours are what the ink would be: red for as-built and
     void, the ones a reader must not miss. */
  var STAMP_KINDS = [
    { v: 'asbuilt',  t: 'AS-BUILT',                c: '#d0021b' },
    { v: 'verified', t: 'FIELD VERIFIED',          c: '#1163d6' },
    { v: 'approved', t: 'APPROVED',                c: '#1f9a56' },
    { v: 'noted',    t: 'APPROVED AS NOTED',       c: '#1f9a56' },
    { v: 'ifc',      t: 'ISSUED FOR CONSTRUCTION', c: '#1163d6' },
    { v: 'redline',  t: 'REDLINE',                 c: '#d0021b' },
    { v: 'hold',     t: 'HOLD',                    c: '#e8761a' },
    { v: 'void',     t: 'VOID',                    c: '#d0021b' }
  ];
  function stampKind(v) {
    for (var i = 0; i < STAMP_KINDS.length; i++) if (STAMP_KINDS[i].v === v) return STAMP_KINDS[i];
    return STAMP_KINDS[0];
  }
  /* ---- markups as punch items ----
     Any mark-up can be made a punch item: open or closed, who raised it and
     when, a comment, and photos. Everything else about it is unchanged. */
  var MARKUP_RE = /^(cloud|note|revtri|stamp|hl|meas)$/;
  function isMarkup(e) { return !!(e && MARKUP_RE.test(e.k)); }
  function markupAnchor(e) {
    if (e.k === 'cloud') return [e.p[0] + e.w, e.p[1]];
    if (e.k === 'hl' || e.k === 'meas') { var q = e.pts || [[0, 0]]; return q[q.length - 1]; }
    /* A note's point is the start of its text: the flag stands before it. */
    if (e.k === 'note' && e.p) return [e.p[0] - 46, e.p[1] + 4];
    return e.p || [0, 0];
  }
  /* Who put it there and when - stamped once, the first time it is saved. */
  function tagAuthors(doc) {
    var who = doc.settings.userName || '', when = new Date().toISOString().slice(0, 10);
    doc.pages.forEach(function (pg) {
      pg.elements.forEach(function (e) { if (isMarkup(e) && !e.at) { e.at = when; if (who) e.author = who; } });
    });
  }
  /* A measurement: two sheet points. Its length is the sheet distance at the
     page's calibration (set by measuring something of known length on an
     imported print), or at the drawing scale when it has none. */
  function makeMeas(doc, a, b) { return { k: 'meas', pts: [a.slice(), b.slice()] }; }
  function measLen(pg, e) {
    var q = e.pts || [], d = q[1] ? Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) : 0;
    return d * (pg.cal || 1 / (pg.scale || 1));
  }

  /* ---- calibrating a sheet to an imported print ----
     A print comes in as a picture, so the program cannot know its scale.
     Calibrating it: two points on the sheet a known real length apart (a
     dimensioned leg, a column spacing) give the print's scale - model inches
     per sheet unit - in pg.cal. Measurements read at it straight away.

     With `draw` the sheet's own drawing scale is set to the same thing, so a
     redline drawn over the print comes out at the print's scale: type 20' and
     the leg is as long as 20' is on that print, not 20' at 1/4"=1'-0".
     Piping already on the sheet is rescaled about its first point, so a run
     drawn before calibrating stays where it was started.

     Measure along a pipe that runs on an iso axis (or plumb). Those are drawn
     true length on an isometric; a skewed leg is not. And isos are often not
     to scale, so calibrate on a dimension near where the redline goes. */
  function calAnchor(pg) {
    for (var i = 0; i < pg.elements.length; i++) {
      var e = pg.elements[i];
      if (e.k === 'pipe') return pipeStart(e);
      if ((e.k === 'fit' && !e.host) || e.k === 'fw' || e.k === 'cont') { if (e.p && e.p.length === 3) return e.p; }
    }
    return null;
  }
  function setPageScale(pg, sc) {
    if (!(sc > 0) || !isFinite(sc)) return false;
    var a = calAnchor(pg);
    if (a) {
      var s = G.toSheet(a, pg.scale, pg.origin), q = G.proj(a);
      pg.origin = [s[0] - q[0] * sc, s[1] - q[1] * sc];
    }
    pg.scale = sc;
    return true;
  }
  function calibrate(pg, a, b, real, draw) {
    var d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!(real > 0) || !(d > 0)) return false;
    pg.cal = real / d;
    pg.calRef = { pts: [a.slice(), b.slice()], len: real };
    if (draw) {
      if (!pg.calDraw) pg.calPrevScale = pg.scale;
      pg.calDraw = true;
      setPageScale(pg, 1 / pg.cal);
    } else if (pg.calDraw) {
      calDrawOff(pg);
    }
    return true;
  }
  /* Stop drawing at the print's scale: back to the drawing scale the sheet
     had before (or 1/4"=1'-0"). The calibration itself stays for measuring. */
  function calDrawOff(pg) {
    setPageScale(pg, pg.calPrevScale || 100 / 48);
    delete pg.calDraw; delete pg.calPrevScale;
  }
  function calDrawOn(pg) {
    if (!pg.cal) return false;
    if (!pg.calDraw) pg.calPrevScale = pg.scale;
    pg.calDraw = true;
    return setPageScale(pg, 1 / pg.cal);
  }
  function clearCal(pg) {
    if (pg.calDraw) calDrawOff(pg);
    delete pg.cal; delete pg.calRef;
  }
  /* "1" = 8'-4"" - the print's scale, said the way a title block says it. */
  function calText(pg) {
    if (!pg.cal) return '';
    return '1" = ' + G.feetInches(pg.cal * 100);
  }

  function makeStamp(doc, p2, kind) {
    return {
      k: 'stamp', p: p2.slice(), kind: kind || doc.settings.stampKind || 'asbuilt',
      by: doc.settings.stampBy || doc.meta.drawnBy || '', date: new Date().toISOString().slice(0, 10),
      company: doc.settings.stampCompany || '', note: '', s: 1
    };
  }

  function makeCallout(doc, kind, c, tip) {
    return A.Callouts.make(kind, c, tip, doc.settings);
  }

  /* ---- weld maps and heat maps ----

     A map is a SHEET THAT FOLLOWS ANOTHER SHEET. It draws the source sheet's
     isometric underneath, with no dimensions or elevations, and carries its
     own bubbles: one per joint for a weld map, one per piece of material for
     a heat map. The bubbles are keyed to what they mark - a joint by its 3D
     point, a piece by its element id - so when the drawing changes, syncMap
     adds a bubble for what is new, drops the one for what is gone, and
     leaves alone every number, welder, heat and NDE result already typed.

     It is a sheet rather than a layer because that is what a weld map IS on
     a job: a separate drawing in the package, numbered, issued, filed with
     the NDE reports. And it is derived rather than copied because a copy is
     wrong the first time somebody moves an elbow on the original. */
  var MAP_KINDS = {
    weld:   { label: 'WELD MAP',   callout: 'weld',     suffix: '-WM' },
    heat:   { label: 'HEAT MAP',   callout: 'material', suffix: '-HM' },
    flange: { label: 'FLANGE MAP', callout: 'flange',   suffix: '-FM' }
  };

  function mapSource(doc, pg) {
    if (!pg || !pg.map) return null;
    for (var i = 0; i < doc.pages.length; i++) if (doc.pages[i].id === pg.map.of) return doc.pages[i];
    return null;
  }

  function newMapPage(doc, src, kind) {
    var pg = newPage((src.name || 'Sheet') + ' ' + MAP_KINDS[kind].label, src.scale);
    pg.origin = src.origin.slice();
    pg.map = { kind: kind, of: src.id, origin: src.origin.slice() };
    return pg;
  }

  /* ---- every weld on the sheet ----

     NOT the weld dots. weldPoints() marks where metal meets metal, once per
     place, which is what a dot on the drawing is for. A weld MAP counts
     welds, and an elbow at a corner is one place with two welds on it, a
     tee three, a valve in a run two. So this walks the fittings and counts
     their legs, then adds the plain pipe-to-pipe joints that have no fitting
     at them, and the olets.

     Flanged and threaded ends make no weld. A slip-on flange is one joint
     (two fillets, one weld number - that is how a weld map numbers it). A
     blind, a spectacle blind, a gasket and a bolt set are bolted on and have
     no weld at all.

     Each weld gets a tip a little way out along its leg, so two welds on one
     elbow point at two different places rather than both at the corner. */
  var FLANGE_WELDS = { flangeWn: 1, flangeSo: 1, flangeThd: 0, flangeBl: 0, flangeLj: 0, orificeFl: 2, specBlind: 0, gasket: 0, gasketRing: 0, insKit: 0, boltSet: 0 };

  function weldJoints(pg) {
    var out = [], seen = {};
    var fw = {}, fitAt = {}, oletTip = {};
    pg.elements.forEach(function (e) {
      if (e.k === 'fw') fw[ptKey3(e.p)] = 1;
      else if (e.k === 'fit') fitAt[ptKey3(resolve(pg, e).p)] = 1;
      else if (e.k === 'olet') oletTip[ptKey3(G.add(resolve(pg, e).p, G.mul(e.d, e.stub || 8)))] = 1;
    });
    var symR = (A.Symbols && A.Symbols.symR) ? A.Symbols.symR : function () { return 12; };

    pg.elements.forEach(function (e) {
      if (e.k === 'fit') {
        if (e.kind === 'bend') return;          /* bent from the pipe: no weld */
        var c = C.comp(e.kind), r = resolve(pg, e);
        var ends = e.ends || 'BW', n = 0;
        if (c.group === 'Flange' || c.flangeLike) { n = FLANGE_WELDS[e.kind] == null ? 1 : FLANGE_WELDS[e.kind]; ends = c.hdpe ? (e.ends === 'EF' ? 'EF' : 'BF') : 'BW'; }
        else if (c.group === 'Grooved' || c.betweenFaces || ends === 'FLG' || ends === 'THD' || ends === 'GRV' || ends === 'MJ' || ends === 'PO') n = 0;
        else if (c.group === 'Fire' && !c.fireValve) n = 0;     /* pumps, headers, FDC, hydrant: connected by their own ends */
        else n = c.welds != null ? c.welds : (c.legs || 2);
        if (!n) return;
        var field = !!fw[ptKey3(r.p)];
        /* A flange's weld is where its hub meets the pipe, not out past the
           bolted face - the tip goes on the weld itself. */
        if (c.group === 'Flange' || c.flangeLike) {
          flangeWeldTips(pg, e, r).forEach(function (t, i) {
            out.push({ key: 'f:' + e.id + ':' + i, p: t.p, at: t.p, dir: t.dir,
                       jt: ends, sz: e.size, field: field, why: C.label(e.kind) });
          });
          return;
        }
        var legs = [];
        if (c.turn) legs = [r.d, e.d2 || [0, 0, 1]];
        else if (c.branch) { legs = [r.d, G.mul(r.d, -1), e.d2 || [0, 0, 1]]; if ((c.legs || 3) >= 4) legs.push(G.mul(e.d2 || [0, 0, 1], -1)); }
        else legs = (c.legs || 2) >= 2 ? [r.d, G.mul(r.d, -1)] : [G.mul(r.d, -1)];
        legs = legs.slice(0, n);
        var reach = symR(e.size) * 1.6 / (pg.scale || 1);
        legs.forEach(function (lv, i) {
          out.push({ key: 'f:' + e.id + ':' + i, p: G.add(r.p, G.mul(lv, reach)), at: r.p, dir: lv,
                     jt: ends, sz: e.size, field: field, why: C.label(e.kind) });
        });
      } else if (e.k === 'olet') {
        var oc = C.comp(e.kind);
        if (oc.noWeld) return;        /* a mechanical tee is clamped on */
        var o = resolve(pg, e);
        var multi = (oc.welds || 1) > 1;
        out.push({ key: 'o:' + e.id, p: o.p, at: o.p, dir: o.run ? o.run.d : e.d, jt: oc.efJoint ? 'EF' : multi ? 'FW' : 'OLET', sz: multi && o.run ? o.run.size : e.size2,
                   field: !!fw[ptKey3(o.p)], why: C.label(e.kind) + (multi ? ', end fillet' : '') });
        /* A split tee is two longitudinal seams and two end fillets. */
        for (var wi = 1; wi < (oc.welds || 1); wi++) {
          out.push({ key: 'o:' + e.id + ':' + wi, p: o.p, at: o.p, dir: o.run ? o.run.d : e.d, jt: wi < 3 ? 'LS' : 'FW', sz: o.run ? o.run.size : e.size2,
                     field: !!fw[ptKey3(o.p)], why: C.label(e.kind) + (wi < 3 ? ', sleeve seam' : ', end fillet') });
        }
      }
    });

    /* Plain joints: two pipe ends meeting with no fitting between them, or a
       pipe landing on an olet stub. */
    var ends = {};
    pg.elements.forEach(function (e) {
      if (e.k !== 'pipe') return;
      [pipeStart(e), pipeEnd(e)].forEach(function (q) {
        var k = ptKey3(q);
        var j = (ends[k] = ends[k] || { p: q, n: 0, sz: e.size, dir: e.d });
        j.n++;
        if (e.ends === 'GRV') j.grv = true;
        if (e.ends === 'MJ' || e.ends === 'PO') j.mech = true;       /* bell and spigot: no weld */
        if (e.ends === 'BF' || e.ends === 'EF') j.fuse = e.ends;
      });
    });
    Object.keys(ends).forEach(function (k) {
      if (fitAt[k]) return;
      var j = ends[k];
      if (j.grv || j.mech) return;               /* a grooved coupling or a bell, not a weld */
      if (j.n >= 2 || oletTip[k]) {
        out.push({ key: 'p:' + k, p: j.p, at: j.p, dir: j.dir, jt: j.fuse || 'BW', sz: j.sz, field: !!fw[k],
                   why: j.fuse === 'EF' ? 'Electrofusion coupling' : j.fuse === 'BF' ? 'Pipe to pipe, butt fusion' : 'Pipe to pipe' });
      }
    });
    return out;
  }

  /* ---- thrust blocks ----
     Thrust on a buried pressure line where it changes direction, branches,
     stops or steps down, and the concrete bearing area that takes it:
       bend      T = 2 P A sin(theta / 2)     theta = deflection angle
       tee       T = P A(branch)              against the outlet
       dead end  T = P A                      cap, plug, blind, closed valve
       reducer   T = P (A1 - A2)              toward the small end
       bearing area = T x SF / soil bearing strength
     A is the pipe's area on its OUTSIDE diameter (the conservative choice for
     push-on and MJ joints). P is the test pressure - NFPA 24 tests a fire main
     at 200 psi or 50 psi over working, whichever is more - so that is the
     default. Soil values are the horizontal bearing strengths used for thrust
     blocking (ODOT standard drawing RD250); a geotechnical figure, where
     there is one, governs. */
  var SOILS = [
    { v: 0, t: 'Muck, peat (not suitable)' }, { v: 1000, t: 'Soft clay - 1,000 psf' }, { v: 2000, t: 'Sand - 2,000 psf' },
    { v: 3000, t: 'Sand and gravel - 3,000 psf' }, { v: 4000, t: 'Sand and gravel cemented with clay - 4,000 psf' },
    { v: 10000, t: 'Hard shale - 10,000 psf' }
  ];
  function thrustOf(doc, pg, e) {
    if (!e || e.k !== 'fit') return null;
    var st = doc.settings || {};
    var P = parseFloat(st.tbTest) || 200, S = st.tbSoil == null ? 2000 : parseFloat(st.tbSoil), SF = parseFloat(st.tbSF) || 1.5;
    var sp = specOf(doc, e.spec) || {}, mat = sp.mat;
    var c = C.comp(e.kind), r = resolve(pg, e);
    function area(sz) { var D = C.odFor(sz, mat); return Math.PI * D * D / 4; }
    var T = 0, dir = null, why = '';
    if (c.turn && e.kind !== 'bend') {
      var ang = fitTurnAngle(e); if (ang == null) ang = e.kind === 'elbow45' ? 45 : 90;
      T = 2 * P * area(e.size) * Math.sin(ang * Math.PI / 360);
      dir = G.norm(G.mul(G.add(G.norm(r.d), G.norm(e.d2 || [0, 0, 1])), -1));
      why = Math.round(ang) + '\u00b0 bend';
    } else if (c.branch) {
      T = P * area(c.dual && e.size2 ? e.size2 : e.size);
      dir = G.mul(G.norm(e.d2 || [0, 0, 1]), -1); why = 'tee';
    } else if (e.kind === 'redCon' || e.kind === 'redEcc' || e.kind === 'swage' || e.kind === 'bushing') {
      T = P * Math.max(0, area(e.size) - area(e.size2 || e.size)); dir = r.d; why = 'reducer';
    } else if ((c.legs || 2) < 2 || e.kind === 'flangeBl' || c.closure) {
      T = P * area(e.size); dir = r.d; why = 'dead end';
    } else if (C.isValve(e.kind)) {
      /* The block is the pad under the valve that anchors it. */
      T = P * area(e.size); dir = [0, 0, -1]; why = 'valve, closed';
    } else return null;
    return { T: T, area: S > 0 ? T * SF / S : Infinity, dir: dir, why: why, P: P, S: S, SF: SF };
  }
  function thrustNo(pg, e) {
    var n = 0, k = 0;
    pg.elements.forEach(function (o) { if (o.k === 'fit' && o.tb) { n++; if (o === e) k = n; } });
    return k;
  }

  /* ---- every grooved joint on the sheet ----
     Each one is a coupling (or an adapter, or a mechanical tee) somebody
     installs and somebody inspects. A coupling placed on the drawing is
     its own joint. Every other grooved joint - two grooved pipes meeting, a
     grooved fitting's or valve's ends - gets an implied coupling of the
     run's kind (rigid unless set flexible), unless a placed coupling is
     already sitting at it. `implied` marks those, for the BOM. */
  function grooveJoints(pg, doc) {
    var out = [], placed = [];
    var symR = (A.Symbols && A.Symbols.symR) ? A.Symbols.symR : function () { return 12; };
    var defKind = (doc && doc.settings && doc.settings.grvCoup) || 'rigid';
    pg.elements.forEach(function (e) {
      if (e.k !== 'fit' && e.k !== 'olet') return;
      var c = C.comp(e.kind);
      if (!c.grvJoint) return;
      var r = resolve(pg, e);
      out.push({ key: 'g:' + e.id, p: r.p, dir: r.run ? r.run.d : r.d, kind: c.grvJoint, el: e, sz: e.k === 'olet' ? e.size2 : e.size,
                 why: c.label, spec: e.spec });
      if (c.inline) placed.push({ p: r.p, el: e });
    });
    function covered(p, tol) { return placed.some(function (x) { return G.len(G.sub(x.p, p)) <= tol; }); }
    function slack(sz) { return 2 * symR(sz) * 2.2 / (pg.scale || 1) + 2; }
    function hostKind(e) {
      var h = e.host ? byId(pg, e.host) : null;
      return (h && h.grvCoup) || e.grvCoup || defKind;
    }
    /* Grooved fittings, valves and expansion joints: a coupling at each end. */
    pg.elements.forEach(function (e) {
      if (e.k !== 'fit' || e.ends !== 'GRV') return;
      var c = C.comp(e.kind);
      if (c.group === 'Grooved' || c.group === 'Flange' || e.kind === 'bend') return;
      var r = resolve(pg, e);
      var to = A.Bom && A.Bom.fitTakeout ? A.Bom.fitTakeout(e, e.size) : C.takeout(e.kind, e.size, e.size2, e.ends);
      var legs = [];
      if (c.turn) legs = [r.d, e.d2 || [0, 0, 1]];
      else if (c.branch) { legs = [r.d, G.mul(r.d, -1), e.d2 || [0, 0, 1]]; if ((c.legs || 3) >= 4) legs.push(G.mul(e.d2 || [0, 0, 1], -1)); }
      else legs = (c.legs || 2) >= 2 ? [r.d, G.mul(r.d, -1)] : [G.mul(r.d, -1)];
      legs.forEach(function (lv, i) {
        var q = G.add(r.p, G.mul(lv, c.inline || c.turn || c.branch ? to : 0));
        var sz = (c.branch && i === 2 && e.size2 && c.dual) ? e.size2 : (c.dual && c.inline && i === 0 ? e.size : e.size);
        if (c.dual && c.inline && i === 1) sz = e.size2 || e.size;
        if (covered(q, to + slack(sz))) return;
        out.push({ key: 'gi:' + e.id + ':' + i, p: q, dir: lv, kind: hostKind(e), implied: true, sz: sz, spec: e.spec,
                   why: C.label(e.kind) + ' end' });
      });
    });
    /* Two grooved pipes end to end with nothing between them. */
    var ends = {}, fitAt = {};
    pg.elements.forEach(function (e) { if (e.k === 'fit') fitAt[ptKey3(resolve(pg, e).p)] = 1; });
    pg.elements.forEach(function (e) {
      if (e.k !== 'pipe') return;
      [pipeStart(e), pipeEnd(e)].forEach(function (q) {
        var k = ptKey3(q);
        var j = (ends[k] = ends[k] || { p: q, n: 0, grv: false, pipe: e });
        j.n++; if (e.ends === 'GRV') { j.grv = true; j.pipe = e; }
      });
    });
    Object.keys(ends).forEach(function (k) {
      var j = ends[k];
      if (!j.grv || j.n < 2 || fitAt[k]) return;
      if (covered(j.p, slack(j.pipe.size))) return;
      out.push({ key: 'gp:' + k, p: j.p, dir: j.pipe.d, kind: j.pipe.grvCoup || defKind, implied: true, sz: j.pipe.size, spec: j.pipe.spec,
                 why: 'Pipe to pipe' });
    });
    return out;
  }

  /* The joint type and size at a weld point, read off what meets there. */
  function jointAt(doc, src, p3) {
    var key = ptKey3(p3), jt = 'BW', sz = '';
    src.elements.forEach(function (e) {
      if (e.k === 'pipe') {
        if (ptKey3(pipeStart(e)) === key || ptKey3(pipeEnd(e)) === key) sz = sz || e.size;
      } else if (e.k === 'fit') {
        if (ptKey3(resolve(src, e).p) !== key) return;
        var c = C.comp(e.kind);
        if (c.group === 'Flange') jt = 'FLG';
        else if (e.ends && e.ends !== 'BW') jt = e.ends;
        sz = sz || e.size;
      } else if (e.k === 'olet') {
        if (ptKey3(resolve(src, e).p) === key) { jt = 'OLET'; sz = sz || e.size2; }
      }
    });
    var field = src.elements.some(function (e) { return e.k === 'fw' && ptKey3(e.p) === key; });
    return { jt: jt, sz: sz, field: field };
  }

  /* Somewhere near the joint that is not on top of another bubble. Four
     candidates at the diagonals, the one farthest from every bubble already
     placed wins. A rule, not a layout engine: the bubble drags like any
     other, and this only has to put it somewhere readable to start with. */
  /* Where a bubble may land: inside the frame, clear of the log table's
     column and of the heading. Sheet units; the renderer's own numbers are
     the same ones, and a bubble placed off the paper is a bubble nobody
     sees until they print. */
  var MAP_AREA = { x0: 70, x1: 1010, y0: 90, y1: 930 };

  /* SQUARE OFF THE RUN. The bubble sits at ninety degrees to the pipe at
     the joint, on whichever side is clearer, so the leader crosses the line
     once and the bubble never sits along the run where the next joint's
     bubble wants to be. `dir` is the run's direction on the sheet; without
     one, the diagonals are tried. The square-off candidates get a bonus so
     they win unless they are plainly on top of something. */
  /* A leader that comes STRAIGHT OFF the joint, square to the run on the
     paper. Distances are tried out along the perpendicular on both sides,
     nearest first, and the first one clear of every other bubble wins; only
     if none is clear does the least-crowded one get used. Returns the bubble
     centre and the leader as {n, d}: unit normal and signed distance, which
     is what is stored, so the bubble can follow its weld when the drawing
     moves and still leave square. */
  function segX(a, b, c, d) {
    function o(p, q, r) { return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); }
    var d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
    return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
  }
  /* The map table, when it has been moved off the column onto the drawing:
     a bubble placed under it is a bubble nobody can see or grab. Set by
     syncMap for the map being synced. */
  var AVOID = null;
  function tableRect(pg) {
    var t = pg && pg.map && pg.map.tbl;
    if (!t || t.hidden || t.x == null) return null;
    return { x: t.x, y: t.y, w: t.w || 620, h: t.h || 400 };
  }

  function placeLead(q, taken, r, dir, segs, lines) {
    if (!dir || !(dir[0] || dir[1])) {
      var c0 = placeBubble(q, taken, r, null);
      return { c: c0, n: G.norm2(G.sub2(c0, q)), d: G.len2(G.sub2(c0, q)) };
    }
    var n = G.norm2(G.perp2(G.norm2(dir)));
    /* Prefer the side that points up the sheet - bubbles hang above a line
       more readably than below it - then alternate. */
    if (n[1] > 0) n = [-n[0], -n[1]];
    var steps = [1.15, 1.5, 1.9, 2.4, 3, 3.7, 4.5];
    /* r is the placement reach (3.2 bubble radii). Clear means the circles do
       not touch each other, and the bubble is not sitting on the piping. */
    var cr = r / 3.2, clear = cr * 2.5, pipeClear = cr * 1.45, best = null, bestScore = -1e9;
    for (var i = 0; i < steps.length; i++) {
      for (var sgn = 1; sgn >= -1; sgn -= 2) {
        var d = r * steps[i] * sgn;
        var c = [q[0] + n[0] * d, q[1] + n[1] * d];
        if (c[0] < MAP_AREA.x0 || c[0] > MAP_AREA.x1 || c[1] < MAP_AREA.y0 || c[1] > MAP_AREA.y1) continue;
        if (AVOID && c[0] > AVOID.x - cr && c[0] < AVOID.x + AVOID.w + cr && c[1] > AVOID.y - cr && c[1] < AVOID.y + AVOID.h + cr) continue;
        var m = 1e9;
        taken.forEach(function (t) { m = Math.min(m, Math.hypot(t[0] - c[0], t[1] - c[1])); });
        var pm = 1e9;
        (segs || []).forEach(function (sg) { pm = Math.min(pm, G.nearestOnSeg(sg[0], sg[1], c).d); });
        /* The leader itself: no crossing another leader, no running through
           another bubble. */
        var cross = 0;
        (lines || []).forEach(function (ln) { if (segX(q, c, ln[0], ln[1])) cross++; });
        taken.forEach(function (t) { if (G.nearestOnSeg(q, c, t).d < cr * 1.05) cross++; });
        if (m >= clear && pm >= pipeClear && !cross) return { c: c, n: n, d: d };
        var score = Math.min(m / clear, pm / pipeClear) * 100 - i * 3 - cross * 60;
        if (score > bestScore) { bestScore = score; best = { c: c, n: n, d: d }; }
      }
    }
    return best || { c: [q[0] + n[0] * r, q[1] + n[1] * r], n: n, d: r };
  }

  /* Put a bubble where its leader says, from wherever its tip is now. */
  function applyLead(e) {
    if (e.free && e.off) e.c = G.add2(e.t, e.off);
    else if (e.lead && e.lead.n) e.c = [e.t[0] + e.lead.n[0] * e.lead.d, e.t[1] + e.lead.n[1] * e.lead.d];
  }

  /* The run direction on the paper at a sheet point, from the nearest pipe
     on `pg` - for a hand-placed bubble, which has no joint record to ask. */
  function runDirAt(pg, q) {
    var h = hitPipe(pg, q, pg.scale, pg.origin, 40);
    return h ? G.proj(h.pipe.d) : null;
  }

  /* ---- item balloons: the BOM's item numbers, on the drawing ----

     Like a CAD isometric: a circle with the item number and an arrow to the
     thing, so somebody holding the print can find BOM item 7 on the sheet.
     One balloon per fitting, valve, olet and support; one per pipe BOM line
     (on its longest run); and one STACKED balloon per bolted joint - the
     flange, the gasket and the stud bolts, one circle each, in a column.

     The balloons are elements (k:'item'), so they can be dragged clear and
     remembered, but they hold NO NUMBER: the renderer reads the item numbers
     from the BOM every time it draws, so a BOM that renumbers - a new size
     added, a line removed - never leaves a balloon saying the old number.
     Kept in step with the drawing on every redraw, like a map's bubbles. */
  function itemTargets(doc, pg) {
    var sc = pg.scale, or = pg.origin, out = [];
    var Bm = A.Bom;
    if (!Bm) return out;
    var auto = !!doc.settings.autoGaskets;
    var covered = {};
    if (auto) {
      Bm.jointPairs(pg).forEach(function (j) {
        var p = null, dir = null;
        if (j.host) {
          p = pointOnPipe(j.host, j.t); dir = j.host.d;
          if (j.side && j.els.length === 1) {
            var sr = (A.Symbols && A.Symbols.symR) ? A.Symbols.symR(j.els[0].size) : 12;
            p = G.add(p, G.mul(j.host.d, j.side * sr * 1.9 / (sc || 1)));
          }
        } else {
          var r0 = resolve(pg, j.els[0]); p = r0.p; dir = r0.d;
        }
        /* The flanges in a joint are on its stack, not balloons of their own;
           a valve in it keeps its own balloon and the joint stack is the
           gasket and bolting. */
        j.els.forEach(function (fe) { if (C.comp(fe.kind).group === 'Flange') covered[fe.id] = 1; });
        out.push({ key: j.key, p: G.toSheet(p, sc, or), dir: dir ? G.proj(dir) : null,
                   flanges: j.els.filter(function (fe) { return C.comp(fe.kind).group === 'Flange'; }).map(function (fe) { return fe.id; }) });
      });
    }
    var bestPipe = {};
    pg.elements.forEach(function (e) {
      if (e.k === 'pipe') {
        var pk = [e.spec, e.size, e.sched, ({ GRV: 1, BF: 1, EF: 1, MJ: 1, PO: 1 })[e.ends] ? e.ends : ''].join('|') + (e.ug ? '|UG' : '');
        if (!bestPipe[pk] || e.len > bestPipe[pk].len) bestPipe[pk] = e;
        return;
      }
      if (e.k !== 'fit' && e.k !== 'olet' && e.k !== 'sup') return;
      if (covered[e.id]) return;
      if (e.k === 'fit') {
        var c = C.comp(e.kind);
        if (c.noBom) return;
        if (auto && Bm.JOINT_GOODS && Bm.JOINT_GOODS[e.kind]) return;
      }
      var r = resolve(pg, e);
      if (!r || !r.p) return;
      out.push({ key: 'it:' + e.id, p: G.toSheet(r.p, sc, or), dir: r.d ? G.proj(r.d) : null });
    });
    Object.keys(bestPipe).forEach(function (pk) {
      var pp = bestPipe[pk];
      out.push({ key: 'pp:' + pk, p: G.toSheet(pointOnPipe(pp, 0.5), sc, or), dir: G.proj(pp.d) });
    });
    return out;
  }

  function syncItems(doc, pg) {
    if (!pg || pg.map || pg.spool || pg.pkg || pg.index) return { added: 0, removed: 0 };
    if (!doc.settings.itemTags) return { added: 0, removed: 0 };
    var skip = pg.itemSkip || {};
    var have = {}, taken = [], lines = [];
    pg.elements.forEach(function (e) {
      if (e.k === 'item' && e.key) have[e.key] = e;
      if (e.k === 'call' || e.k === 'item') { taken.push(e.c); if (e.t) lines.push([e.t, e.c]); }
    });
    var sc = pg.scale, or = pg.origin;
    var segs = pipes(pg).map(function (pp) { return [G.toSheet(pipeStart(pp), sc, or), G.toSheet(pipeEnd(pp), sc, or)]; });
    var R = (doc.settings.itemR || 13) * 3.2, want = {}, added = 0, removed = 0;
    AVOID = null;
    /* Placed in reading order, so the first balloons take the best spots
       top-left to bottom-right, the way the eye scans the sheet. */
    itemTargets(doc, pg).sort(function (a, b) {
      var ba = Math.floor(a.p[1] / 120), bb = Math.floor(b.p[1] / 120);
      return ba !== bb ? ba - bb : a.p[0] - b.p[0];
    }).forEach(function (t) {
      if (skip[t.key]) return;
      want[t.key] = 1;
      var e = have[t.key];
      if (!e) {
        var L = placeLead(t.p, taken, R, t.dir, segs, lines);
        e = { k: 'item', key: t.key, c: L.c, t: t.p.slice(), lead: { n: L.n, d: L.d } };
        add(pg, e); taken.push(e.c); lines.push([e.t, e.c]); added++;
      } else {
        e.t = t.p.slice();
        applyLead(e);
      }
    });
    pg.elements = pg.elements.filter(function (e) {
      if (e.k === 'item' && e.key && !want[e.key]) { removed++; return false; }
      return true;
    });
    return { added: added, removed: removed };
  }

  /* Every balloon back where the program would put it - after a lot of
     drawing has moved the piping out from under the ones placed early. */
  function resetItems(doc, pg) {
    pg.elements = pg.elements.filter(function (e) { return e.k !== 'item'; });
    delete pg.itemSkip;
    return syncItems(doc, pg);
  }

  /* Square every leader on a sheet: re-place each bubble straight off its
     joint, keeping the side it was on where that side is clear. */
  function squareLeads(doc, pg, ids) {
    var src = pg.map ? mapSource(doc, pg) : pg;
    AVOID = tableRect(pg);
    var R = (doc.settings.calloutR || 24) * 3.2;
    var taken = [], n = 0, lines = [];
    var segs = src ? pipes(src).map(function (pp) { return [G.toSheet(pipeStart(pp), src.scale, src.origin), G.toSheet(pipeEnd(pp), src.scale, src.origin)]; }) : [];
    var list = pg.elements.filter(function (e) { return e.k === 'call' && (!ids || ids.indexOf(e.id) >= 0); });
    pg.elements.forEach(function (e) { if (e.k === 'call' && list.indexOf(e) < 0) { taken.push(e.c); lines.push([e.t, e.c]); } });
    list.forEach(function (e) {
      var dir = (src && runDirAt(src, e.t)) || null;
      var L = placeLead(e.t, taken, R, dir, segs, lines);
      e.lead = { n: L.n, d: L.d }; delete e.free; delete e.off;
      applyLead(e); taken.push(e.c); lines.push([e.t, e.c]); n++;
    });
    return n;
  }

  function placeBubble(q, taken, r, dir) {
    var cands = [];
    if (dir && (dir[0] || dir[1])) {
      var n = G.norm2(G.perp2(dir));
      cands.push({ o: [n[0] * r, n[1] * r], bonus: r }, { o: [-n[0] * r, -n[1] * r], bonus: r });
      cands.push({ o: [n[0] * r * 1.8, n[1] * r * 1.8], bonus: r * 0.5 }, { o: [-n[0] * r * 1.8, -n[1] * r * 1.8], bonus: r * 0.5 });
    }
    [[-r, -r], [r, -r], [r, r], [-r, r], [0, -r * 1.3], [0, r * 1.3], [-r * 1.3, 0], [r * 1.3, 0]].forEach(function (o) {
      cands.push({ o: o, bonus: 0 });
    });
    var best = null, bestD = -1;
    cands.forEach(function (cd) {
      var o = cd.o, c = [q[0] + o[0], q[1] + o[1]], d = 1e9;
      if (c[0] < MAP_AREA.x0 || c[0] > MAP_AREA.x1 || c[1] < MAP_AREA.y0 || c[1] > MAP_AREA.y1) d = -1e9;
      else {
        taken.forEach(function (t) { d = Math.min(d, Math.hypot(t[0] - c[0], t[1] - c[1])); });
        d = Math.min(d, 4 * r) + cd.bonus;
      }
      if (d > bestD) { bestD = d; best = c; }
    });
    if (bestD < 0) {
      /* Nowhere clear and inside: clamp the first candidate in rather than
         give up. */
      best = [Math.max(MAP_AREA.x0, Math.min(MAP_AREA.x1, q[0] - r)),
              Math.max(MAP_AREA.y0, Math.min(MAP_AREA.y1, q[1] - r))];
    }
    return best;
  }

  /* Reading order on the sheet - left to right, then top to bottom in bands -
     so W-1 is where a reader starts and the numbers walk across the drawing
     rather than following the order the pipe happened to be drawn in. */
  function readingOrder(items, sc, or) {
    return items.slice().sort(function (a, b) {
      var pa = G.toSheet(a.p, sc, or), pb = G.toSheet(b.p, sc, or);
      var ba = Math.floor(pa[1] / 120), bb = Math.floor(pb[1] / 120);
      return ba !== bb ? ba - bb : pa[0] - pb[0];
    });
  }

  /* The next number for a bubble of this kind, ACROSS THE WHOLE DOCUMENT.

     It used to look at the one map sheet being built, so the weld map of
     sheet 2 started again at W-1 and the weld map of the line carried two
     W-1s, two W-2s - a map nobody can log NDE against. A weld number is
     unique to the line, not to the sheet: the map of sheet 1 takes W-1 to
     W-n and the map of sheet 2 carries on from W-(n+1), in the order the
     sheets sit in the set, because the maps are made in that order.

     Every callout of the kind counts, hand-placed ones included, so a bubble
     somebody dropped by hand on sheet 1 is never reissued by the map of
     sheet 3. The document's own counter (settings.nextWeld and its
     siblings, which the hand tool advances) is folded in and moved past
     whatever was issued here, so the two cannot hand out the same number. */
  var COUNTER_OF = { weld: 'nextWeld', flange: 'nextFlange', material: 'nextMat' };
  function nextMapNo(doc, kind) {
    var n = 0;
    doc.pages.forEach(function (p) {
      (p.elements || []).forEach(function (e) {
        if (e.k !== 'call' || (e.kind || 'weld') !== kind) return;
        var m = String(e.text || '').match(/(\d+)\s*$/);
        if (m) n = Math.max(n, parseInt(m[1], 10));
      });
    });
    var ck = COUNTER_OF[kind];
    if (ck && doc.settings && doc.settings[ck] != null) n = Math.max(n, doc.settings[ck] - 1);
    if (ck && doc.settings) doc.settings[ck] = n + 2;
    return n + 1;
  }

  /* Bring a map up to date with its source. Returns { added, removed }. */
  function syncMap(doc, pg) {
    var src = mapSource(doc, pg);
    if (!src) return { added: 0, removed: 0, orphan: true };
    AVOID = tableRect(pg);
    /* Unlocked: the map stops following its drawing. Nothing is added or
       taken away; every bubble is the user's to move, renumber or delete. */
    if (pg.map.frozen) return { added: 0, removed: 0, frozen: true };
    /* Bubbles somebody deleted - a joint the map counted that is not a weld
       on this job. Remembered by key so the next sync does not put them
       back. */
    var skip = pg.map.skip || {};
    var kind = pg.map.kind, sc = src.scale, or = src.origin;

    /* If the drawing was re-centred since the last sync, every bubble moves
       with it - they are placed in sheet space, and the thing they point at
       has moved on the sheet. */
    var o0 = pg.map.origin || or;
    var dx = or[0] - o0[0], dy = or[1] - o0[1];
    if (dx || dy) {
      pg.elements.forEach(function (e) {
        if (e.k === 'call') { e.c = [e.c[0] + dx, e.c[1] + dy]; e.t = [e.t[0] + dx, e.t[1] + dy]; }
        else if (e.k === 'note' || e.k === 'revtri' || e.k === 'stamp') e.p = [e.p[0] + dx, e.p[1] + dy];
        else if (e.k === 'cloud') e.p = [e.p[0] + dx, e.p[1] + dy];
        else if (e.k === 'hl' || e.k === 'meas') e.pts = (e.pts || []).map(function (q) { return [q[0] + dx, q[1] + dy]; });
      });
    }
    pg.map.origin = or.slice();
    pg.scale = sc; pg.origin = or.slice();

    var have = {}, taken = [], lines = [];
    pg.elements.forEach(function (e) {
      if (e.k === 'call' && e.key) have[e.key] = e;
      if (e.k === 'call') { taken.push(e.c); if (e.t) lines.push([e.t, e.c]); }
    });
    var want = {}, added = 0, removed = 0;
    var R = (doc.settings.calloutR || 24) * 3.2;
    var segs = pipes(src).map(function (pp) { return [G.toSheet(pipeStart(pp), sc, or), G.toSheet(pipeEnd(pp), sc, or)]; });

    if (kind === 'weld') {
      var px = doc.settings.weldPrefix || 'W-';
      readingOrder(weldJoints(src), sc, or).forEach(function (w) {
        var key = w.key;
        if (skip[key]) return;
        want[key] = 1;
        var e = have[key];
        if (!e) {
          var q = G.toSheet(w.p, sc, or);
          var Lw = placeLead(q, taken, R, w.dir ? G.proj(w.dir) : null, segs, lines);
          e = {
            k: 'call', kind: 'weld', c: Lw.c, t: q, lead: { n: Lw.n, d: Lw.d },
            text: px + nextMapNo(doc, 'weld'), text2: '', split: false,
            r: doc.settings.calloutR || 24, fill: false, key: key
          };
          add(pg, e); taken.push(e.c); lines.push([e.t, e.c]); added++;
        } else {
          e.t = G.toSheet(w.p, sc, or);
          applyLead(e);
        }
        e.jt = w.jt; e.sz = w.sz; e.field = w.field; e.why = w.why;
      });
    } else if (kind === 'flange') {
      /* One hexagon per bolted joint: every flange on the sheet, and both
         faces of a flanged valve. Gaskets and bolt sets are the joint's
         parts, not joints of their own. */
      var joints = [];
      src.elements.forEach(function (el) {
        if (el.k !== 'fit') return;
        var c = C.comp(el.kind), r = resolve(src, el);
        if (c.group === 'Flange' && el.kind !== 'gasket' && el.kind !== 'boltSet') {
          joints.push({ key: 'fl:' + el.id, p: r.p, dir: r.d, el: el, why: C.label(el.kind) });
        } else if (C.isValveLike(el.kind) && el.ends === 'FLG' && !el.mated) {
          var reach = (A.Symbols ? A.Symbols.symR(el.size) : 12) * 1.9 / (sc || 1);
          joints.push({ key: 'fl:' + el.id + ':0', p: G.add(r.p, G.mul(r.d, -reach)), dir: r.d, el: el, why: C.label(el.kind) + ', inlet' });
          joints.push({ key: 'fl:' + el.id + ':1', p: G.add(r.p, G.mul(r.d, reach)), dir: r.d, el: el, why: C.label(el.kind) + ', outlet' });
        }
      });
      /* Grooved joints are bolted up and inspected too - couplings, flange
         adapters and mechanical tees - numbered GC- in the same series. */
      grooveJoints(src, doc).forEach(function (g) {
        var nm = { rigid: 'Grooved coupling, rigid', flex: 'Grooved coupling, flexible', reducing: 'Grooved reducing coupling',
                   flange: 'Grooved flange adapter', mechTee: 'Mechanical tee' }[g.kind] || 'Grooved joint';
        joints.push({ key: 'gj:' + g.key, p: g.p, dir: g.dir, el: g.el || { size: g.sz, spec: g.spec }, sz: g.sz, grv: true,
                      why: nm + (g.implied ? ' (' + g.why.toLowerCase() + ')' : '') });
      });
      readingOrder(joints, sc, or).forEach(function (j) {
        if (skip[j.key]) return;
        want[j.key] = 1;
        var q = G.toSheet(j.p, sc, or);
        var sp = specOf(doc, j.el.spec);
        var e = have[j.key];
        if (!e) {
          var Lf = placeLead(q, taken, R, G.proj(j.dir), segs, lines);
          e = {
            k: 'call', kind: 'flange', c: Lf.c, t: q, lead: { n: Lf.n, d: Lf.d },
            text: (j.grv ? 'GC-' : 'FL-') + nextMapNo(doc, 'flange'), text2: '', split: false,
            r: doc.settings.calloutR || 24, fill: false, key: j.key
          };
          add(pg, e); taken.push(e.c); lines.push([e.t, e.c]); added++;
        } else {
          e.t = q;
          applyLead(e);
        }
        e.sz = j.sz || j.el.size; e.rating = j.grv ? '' : (sp.rating || ''); e.why = j.why; if (j.grv) e.grv = true;
      });
    } else {
      var items = [];
      src.elements.forEach(function (el) {
        if (el.k !== 'pipe' && el.k !== 'fit' && el.k !== 'olet') return;
        if (el.k === 'fit' && (el.kind === 'gasket' || el.kind === 'boltSet')) return;
        if ((el.k === 'fit' || el.k === 'olet') && C.comp(el.kind).grvJoint && el.kind !== 'grvMechTee' && el.kind !== 'grvMechTeeThd') return;   /* a coupling has no heat number */
        items.push({ el: el, p: el.k === 'pipe' ? pointOnPipe(el, 0.5) : resolve(src, el).p,
                     dir: el.k === 'pipe' ? el.d : resolve(src, el).d });
      });
      readingOrder(items, sc, or).forEach(function (it) {
        var el = it.el;
        var key = 'i:' + el.id;
        if (skip[key]) return;
        want[key] = 1;
        var q = G.toSheet(it.p, sc, or);
        var sp = specOf(doc, el.spec);
        var e = have[key];
        if (!e) {
          var Lm = placeLead(q, taken, R, G.proj(it.dir), segs, lines);
          e = {
            k: 'call', kind: 'material', c: Lm.c, t: q, lead: { n: Lm.n, d: Lm.d },
            text: 'HT-' + nextMapNo(doc, 'material'), text2: '', split: false,
            r: doc.settings.calloutR || 24, fill: false, key: key
          };
          add(pg, e); taken.push(e.c); lines.push([e.t, e.c]); added++;
        } else {
          e.t = q;
          applyLead(e);
        }
        e.sz = el.k === 'olet' ? el.size2 : el.size;
        e.item = el.k === 'pipe'
          ? 'PIPE ' + el.size + '" SCH ' + el.sched
          : C.label(el.kind) + (el.k === 'olet' ? ' ' + el.size2 + '"' : ' ' + el.size + '"');
        e.mat = C.partMat ? C.partMat(sp, el.k === 'pipe' ? 'pipe' : el.kind) : (el.k === 'pipe' ? (sp.mat || '') : (sp.fittingMat || sp.mat || ''));
      });
    }

    pg.elements = pg.elements.filter(function (e) {
      if (e.k === 'call' && e.key && !want[e.key]) { removed++; return false; }
      return true;
    });
    return { added: added, removed: removed };
  }

  /* Every map in the document that follows this page, brought up to date. */
  function syncMapsOf(doc, src) {
    doc.pages.forEach(function (p) { if (p.map && p.map.of === src.id) syncMap(doc, p); });
  }

  /* ---- pages ---- */

  function addPage(doc, name) {
    var src = page(doc);
    var pg = newPage(name || ('Sheet ' + (doc.pages.length + 1)), src ? src.scale : undefined);
    doc.pages.push(pg);
    return pg;
  }

  function removePage(doc, idx) {
    if (doc.pages.length <= 1) return false;
    doc.pages.splice(idx, 1);
    if (doc.current >= doc.pages.length) doc.current = doc.pages.length - 1;
    return true;
  }

  function movePage(doc, from, to) {
    if (to < 0 || to >= doc.pages.length) return;
    var pg = doc.pages.splice(from, 1)[0];
    doc.pages.splice(to, 0, pg);
    doc.current = to;
  }

  function pageNumber(doc, pageId) {
    for (var i = 0; i < doc.pages.length; i++) if (doc.pages[i].id === pageId) return i + 1;
    return 0;
  }

  /* Carry a run onto another sheet: mark the break here, and leave the next
     sheet WAITING for the person to say where the run starts on it.

     It used to drop the "continued from" mark and a stub at a fixed spot in
     the lower left of a new sheet, which was rarely where anybody wanted the
     run on that sheet - so the first job on every continuation sheet was
     moving it. Now the sheet carries `pendingCont`; the first click with the
     pipe tool there is where the run begins, and the mark goes on with the
     first leg, pointing back the way that leg came (M.completeCont).

     `toPg` continues onto a sheet that already exists; with none, a new sheet
     is added at the end. `pipe` is the run being continued, so the next leg
     comes out the same size, schedule, spec and colour. */
  function continueOnNewSheet(doc, at3, dir, toPg, pipe) {
    var from = page(doc);
    var to = toPg || addPage(doc);
    if (!toPg) to.scale = from.scale;
    add(from, {
      k: 'cont', mode: 'to', p: at3.slice(), d: dir.slice(),
      to: to.id, label: 'CONTINUED ON SHT ' + pageNumber(doc, to.id)
    });
    to.pendingCont = { from: from.id, at: at3.slice(), dir: dir.slice() };
    if (pipe) {
      to.pendingCont.size = pipe.size; to.pendingCont.sched = pipe.sched;
      to.pendingCont.spec = pipe.spec;
      if (pipe.color) to.pendingCont.color = pipe.color;
    }
    doc.current = doc.pages.indexOf(to);
    return to;
  }

  /* The first leg of the run on a sheet that is waiting for its
     continuation: put the "continued from" mark where the run starts, its
     arrow pointing back against the leg. */
  function completeCont(doc, pg, startP, firstDir) {
    var pc = pg && pg.pendingCont;
    if (!pc) return null;
    var m = add(pg, {
      k: 'cont', mode: 'from', p: startP.slice(), d: G.mul(firstDir, -1),
      to: pc.from, label: 'CONTINUED FROM SHT ' + pageNumber(doc, pc.from)
    });
    delete pg.pendingCont;
    return m;
  }

  /* ---- breaking a drawing onto another sheet ----
     Cut the run at a point on `pipe` and move everything on the far side of
     it - pipe, fittings, branches, supports, field welds - onto a new sheet,
     in the same model space, with a continuation mark at the break on each.
     The far side is everything reachable from the cut without going back
     through the near half. Returns the new sheet, or null when the point is
     too close to an end to cut. */
  function breakOntoNewSheet(doc, pg, pipe, t, moveStart) {
    var halves = splitAt(pg, pipe, t);
    if (!halves || !halves[1]) return null;
    var P = pipeStart(halves[1]);
    /* Which half goes: the end half by default, the start half when asked. */
    var near = moveStart ? halves[1] : halves[0], far = moveStart ? halves[0] : halves[1];
    var outDir = moveStart ? G.mul(far.d, -1) : far.d.slice();
    var set = {};
    reach(pg, P, near.id).forEach(function (e) { set[e.id] = 1; });
    if (set[near.id]) { delete set[near.id]; }
    pg.elements.forEach(function (e) {
      if ((e.k === 'fit' || e.k === 'olet' || e.k === 'sup') && e.host && set[e.host]) set[e.id] = 1;
      if (e.mate && set[e.mate]) set[e.id] = 1;
    });
    /* Field welds and stamps of the geometry on the far side. */
    var farPts = {};
    pg.elements.forEach(function (e) { if (set[e.id]) connPoints(pg, e).forEach(function (q) { farPts[ptKey3(q)] = 1; }); });
    pg.elements.forEach(function (e) { if (e.k === 'fw' && e.p && farPts[ptKey3(e.p)] && !G.eq3(e.p, P, 0.05)) set[e.id] = 1; });
    var idx = doc.pages.indexOf(pg);
    var base = String(pg.name || 'Sheet').replace(/\s*-\s*cont\.\s*\d+\s*$/i, '');
    var k = 1;
    doc.pages.forEach(function (q) { var m = String(q.name || '').match(/-\s*cont\.\s*(\d+)\s*$/i); if (m && q.name.indexOf(base) === 0) k = Math.max(k, parseInt(m[1], 10) + 1); });
    var to = newPage(base + ' - cont. ' + k, pg.scale);
    to.origin = pg.origin.slice();
    var keep = [];
    pg.elements.forEach(function (e) { (set[e.id] ? to.elements : keep).push(e); });
    pg.elements = keep;
    doc.pages.splice(idx + 1, 0, to);
    var fromNo = idx + 1, toNo = idx + 2;
    /* Sheet numbers after this one have moved up by one; continuation labels
       read their numbers from the page ids, so they follow. */
    add(pg, { k: 'cont', mode: 'to', p: P.slice(), d: outDir, to: to.id, label: 'CONTINUED ON SHT ' + toNo });
    add(to, { k: 'cont', mode: 'from', p: P.slice(), d: G.mul(outDir, -1), to: pg.id, label: 'CONTINUED FROM SHT ' + fromNo });
    return to;
  }

  /* ---- extents, used for fitting the view and for the "does it fit" check ---- */
  function extents(pg) {
    var min = [1e9, 1e9], max = [-1e9, -1e9], any = false;
    function grow(s) {
      any = true;
      min[0] = Math.min(min[0], s[0]); min[1] = Math.min(min[1], s[1]);
      max[0] = Math.max(max[0], s[0]); max[1] = Math.max(max[1], s[1]);
    }
    var sc = pg.scale, or = pg.origin;
    pg.elements.forEach(function (e) {
      if (e.k === 'pipe') { grow(G.toSheet(pipeStart(e), sc, or)); grow(G.toSheet(pipeEnd(e), sc, or)); }
      else if (e.k === 'fit' || e.k === 'olet' || e.k === 'sup' || e.k === 'fw' || e.k === 'cont') {
        var r = resolve(pg, e); grow(G.toSheet(r.p, sc, or));
      } else if (e.k === 'call') { grow(e.c); grow(e.t); }
      else if (e.k === 'note') grow(e.p);
    });
    if (!any) return { min: [0, 0], max: [SHEET_W, SHEET_H], w: SHEET_W, h: SHEET_H, empty: true };
    return { min: min, max: max, w: max[0] - min[0], h: max[1] - min[1], empty: false };
  }

  /* ---- history ---- */
  function History(limit) {
    this.limit = limit || 60;
    this.stack = [];
    this.idx = -1;
  }
  History.prototype.push = function (doc) {
    var snap = JSON.stringify(doc);
    if (this.idx >= 0 && this.stack[this.idx] === snap) return;
    this.stack = this.stack.slice(0, this.idx + 1);
    this.stack.push(snap);
    /* A drawing with imported pages under it is megabytes per snapshot, and
       eighty of those is memory the machine may not have. Fewer steps on a
       big drawing, rather than a crash on the eightieth edit. */
    var limit = snap.length > 1.5e6 ? Math.min(this.limit, 15) : this.limit;
    while (this.stack.length > limit) this.stack.shift();
    this.idx = this.stack.length - 1;
  };
  History.prototype.canUndo = function () { return this.idx > 0; };
  History.prototype.canRedo = function () { return this.idx < this.stack.length - 1; };
  History.prototype.undo = function () {
    if (!this.canUndo()) return null;
    this.idx--; return JSON.parse(this.stack[this.idx]);
  };
  History.prototype.redo = function () {
    if (!this.canRedo()) return null;
    this.idx++; return JSON.parse(this.stack[this.idx]);
  };

  /* ---- serialization ---- */
  function migrate(doc) {
    var base = newDoc();
    var had = doc.settings || {};
    doc.settings = Object.assign({}, base.settings, had);
    /* Layout revision 2: the legend went off by default. A drawing saved
       before that keeps whatever it had ONLY if somebody had turned the
       legend off themselves; one that never recorded a revision was showing
       the legend because that was the default, not because it was wanted. */
    if (had.layoutRev == null) {
      doc.settings.showLegend = false;
      doc.settings.layoutRev = 2;
    }
    /* Item balloons (1.0.7) are on for a new drawing. One saved before them
       was issued without, and opening it is not a reason to add forty
       balloons to a sheet somebody already signed - Setup turns them on. */
    if (had.itemTags == null) doc.settings.itemTags = false;
    var hadMeta = doc.meta || {};
    doc.meta = Object.assign({}, base.meta, hadMeta);
    /* A drawing from before the logo choice keeps the title block it was
       issued with: its own logo if it had one, otherwise no logo cell (the
       fields do not narrow under somebody's signature). */
    if (hadMeta.logoMode == null) doc.meta.logoMode = hadMeta.logo ? 'custom' : 'none';
    doc.active = Object.assign({}, base.active, doc.active || {});
    if (!Array.isArray(doc.meta.notes)) doc.meta.notes = [];
    if (!Array.isArray(doc.meta.revisions)) doc.meta.revisions = [];
    if (!Array.isArray(doc.meta.issued)) doc.meta.issued = [];
    if (!Array.isArray(doc.codes)) doc.codes = [];
    if (!Array.isArray(doc.lines)) doc.lines = [];
    if (!Array.isArray(doc.packages)) doc.packages = [];
    doc.qual = doc.qual || {};
    if (!Array.isArray(doc.qual.welders)) doc.qual.welders = [];
    if (!Array.isArray(doc.qual.wps)) doc.qual.wps = [];
    if (!doc.specs || !doc.specs.length) doc.specs = base.specs;
    /* Specs revision 2: every spec names its flange, valve, bolt and gasket
       materials, and the stainless 304 and 316 specs are standard. A drawing
       from before gets the new specs added and the new fields filled in on
       the defaults it already has - without touching anything typed into a
       field that was already there. The old SS-150 default, if it was never
       edited, becomes SS316-150. */
    if (!(had.specsRev >= 2)) {
      var byId = {};
      doc.specs.forEach(function (sp) { byId[sp.id] = sp; });
      C.DEFAULT_SPECS.forEach(function (def) {
        var sp = byId[def.id];
        if (!sp) { doc.specs.push(JSON.parse(JSON.stringify(def))); return; }
        if (def.id === 'SS1' && sp.name === 'SS-150' && sp.mat === 'A312 TP316L' && sp.fittingMat === 'A403 WP316L') {
          Object.keys(def).forEach(function (k) { sp[k] = def[k]; });
          return;
        }
        ['flangeMat', 'valveMat', 'boltMat', 'gasket'].forEach(function (k) { if (sp[k] == null) sp[k] = def[k]; });
      });
      doc.specs.forEach(function (sp) {
        if (sp.boltMat == null) sp.boltMat = C.CS_PARTS.boltMat;
        if (sp.gasket == null) sp.gasket = C.CS_PARTS.gasket;
      });
      doc.settings.specsRev = 2;
    }
    /* Specs revision 3: the grooved spec. */
    if (!(doc.settings.specsRev >= 3)) {
      if (!doc.specs.some(function (sp) { return sp.id === 'GR1'; })) {
        var gr = C.DEFAULT_SPECS.filter(function (d) { return d.id === 'GR1'; })[0];
        if (gr) doc.specs.push(JSON.parse(JSON.stringify(gr)));
      }
      doc.settings.specsRev = 3;
    }
    /* Specs revision 4: HDPE (IPS and DIPS), the ductile iron fire main and
       the grooved sprinkler spec. */
    if (!(doc.settings.specsRev >= 4)) {
      ['HD1', 'HD2', 'DI1', 'FP1'].forEach(function (id) {
        if (doc.specs.some(function (sp) { return sp.id === id; })) return;
        var d = C.DEFAULT_SPECS.filter(function (x) { return x.id === id; })[0];
        if (d) doc.specs.push(JSON.parse(JSON.stringify(d)));
      });
      doc.settings.specsRev = 4;
    }
    /* Specs revision 5 (1.0.8): material types - ERW carbon steel, FBE
       coated line pipe and HDPE DR17 added alongside what is there. */
    if (!(doc.settings.specsRev >= 5)) {
      ['CE1', 'CE3', 'FB1', 'FB6', 'HD3'].forEach(function (id) {
        if (doc.specs.some(function (sp) { return sp.id === id; })) return;
        var d = C.DEFAULT_SPECS.filter(function (x) { return x.id === id; })[0];
        if (d) doc.specs.push(JSON.parse(JSON.stringify(d)));
      });
      doc.settings.specsRev = 5;
    }
    if (!doc.pages || !doc.pages.length) doc.pages = base.pages;
    doc.pages.forEach(function (p) {
      if (!p.id) p.id = uid('p');
      if (!p.origin) p.origin = [520, 620];
      if (!p.scale) p.scale = 100 / 48;
      p.elements = (p.elements || []).filter(Boolean);
    });
    if (doc.current == null || doc.current >= doc.pages.length) doc.current = 0;
    return doc;
  }

  /* Where the north arrow sits. A vocabulary rather than a renderer detail:
     the settings pane spells these and the sheet places them, and two copies
     of a list like this is how one of them gains an option the other has never
     heard of. The corners are the DRAWING AREA's - see northPos() in render. */
  var NORTH_AT = { bl: 'Bottom left', tl: 'Top left', tr: 'Top right', br: 'Bottom right' };

  /* =====================================================================
     EDITING OPERATIONS behind the right-click menu and the end grips.
     Each one changes the page in place and returns what it did; the caller
     snapshots, so every one of them is a single Undo.
     ===================================================================== */

  var EPS = 0.01;

  /* Where an element connects to its neighbours. Inline components that ride
     a pipe connect nothing - they go wherever the pipe goes. */
  function connPoints(pg, e) {
    if (e.k === 'pipe') return [pipeStart(e), pipeEnd(e)];
    if (e.k === 'fit' && !e.host) return [resolve(pg, e).p];
    if (e.k === 'olet') return [G.add(resolve(pg, e).p, G.mul(e.d, e.stub || 8))];
    if (e.k === 'fw' || e.k === 'cont') return e.p ? [e.p.slice()] : [];
    return [];
  }

  function at(pg, p, exceptId) {
    return pg.elements.filter(function (e) {
      if (e.id === exceptId) return false;
      return connPoints(pg, e).some(function (q) { return G.eq3(q, p, EPS); });
    });
  }

  /* An end with nothing joined to it - the end you drew past. */
  function pipeEndFree(pg, pipe, which) {
    var p = which === 'start' ? pipeStart(pipe) : pipeEnd(pipe);
    return !at(pg, p, pipe.id).some(function (o) { return o.k !== 'fw' && o.k !== 'cont'; });
  }

  /* Everything reachable from a point through joined ends, never crossing
     `stopId`. Hosted components are not listed; they ride their pipe. */
  function reach(pg, from, stopId) {
    var seen = {}, out = [], queue = [from];
    while (queue.length) {
      var p = queue.shift();
      at(pg, p, stopId).forEach(function (e) {
        if (seen[e.id]) return;
        seen[e.id] = true; out.push(e);
        if (e.k === 'olet') {
          var h = byId(pg, e.host);
          if (h && h.id !== stopId && !seen[h.id]) { seen[h.id] = true; out.push(h); queue.push(pipeStart(h), pipeEnd(h)); }
        }
        connPoints(pg, e).forEach(function (q) { queue.push(q); });
        if (e.k === 'pipe') {
          pg.elements.forEach(function (o) {
            if (o.k === 'olet' && o.host === e.id) queue.push(connPoints(pg, o)[0]);
          });
        }
      });
    }
    return out;
  }

  /* The whole run a pipe belongs to: every leg and fitting joined to it. */
  function runOf(pg, pipe) {
    var list = [pipe].concat(reach(pg, pipeStart(pipe), pipe.id));
    var ids = {};
    list.forEach(function (e) { ids[e.id] = true; });
    reach(pg, pipeEnd(pipe), pipe.id).forEach(function (e) { if (!ids[e.id]) { ids[e.id] = true; list.push(e); } });
    return list;
  }

  function deleteRun(pg, pipe) {
    var list = runOf(pg, pipe);
    list.forEach(function (e) { remove(pg, e.id); });
    return list.length;
  }

  /* Whole inches: a trim lands where the click was, to the inch, and Set
     length is there for anything finer. */
  function roundIn(v) { return Math.max(1, Math.round(v)); }

  /* Cut the pipe at t and throw away the piece toward `which` end. What rode
     on the thrown-away piece goes with it - except whatever sat right on that
     end (the flange or cap that closes the run), which moves back to the new
     end, because the run still ends in it. */
  function trimPipe(pg, pipe, t, which) {
    var L0 = pipe.len;
    var keep = roundIn(which === 'end' ? L0 * t : L0 * (1 - t));
    if (keep >= L0) return { removed: 0, len: L0 };
    var cutAbs = which === 'end' ? keep : L0 - keep;   /* distance from the start */
    var gone = [];
    pg.elements.forEach(function (e) {
      if ((e.k !== 'fit' && e.k !== 'olet' && e.k !== 'sup') || e.host !== pipe.id) return;
      var abs = (e.t == null ? 0.5 : e.t) * L0;
      if (which === 'end') {
        if (e.t >= 0.999) e.t = 1;
        else if (abs > cutAbs + EPS) gone.push(e.id);
        else e.t = abs / keep;
      } else {
        if (e.t <= 0.001) e.t = 0;
        else if (abs < cutAbs - EPS) gone.push(e.id);
        else e.t = (abs - cutAbs) / keep;
      }
    });
    if (which === 'start') pipe.p = G.add(pipe.p, G.mul(pipe.d, cutAbs));
    pipe.len = keep;
    pg.elements = pg.elements.filter(function (e) { return gone.indexOf(e.id) < 0; });
    return { removed: gone.length, len: keep, cut: L0 - keep };
  }

  /* Split at the click, to the inch. */
  function splitAt(pg, pipe, t) {
    var a = roundIn(pipe.len * t);
    if (a <= 0 || a >= pipe.len) return null;
    return splitPipe(pg, pipe, a / pipe.len);
  }

  /* Move everything joined to one end of `pipe` by `vec`, from the positions
     recorded in `orig` (id -> copy), so a grip drag can be applied again and
     again from where it started. Refuses a loop: if the far side comes back
     round to the pipe's other end, moving it would tear the run. */
  function captureBeyond(pg, pipe, which) {
    var from = which === 'start' ? pipeStart(pipe) : pipeEnd(pipe);
    var other = which === 'start' ? pipeEnd(pipe) : pipeStart(pipe);
    var list = reach(pg, from, pipe.id);
    var loop = list.some(function (e) { return connPoints(pg, e).some(function (q) { return G.eq3(q, other, EPS); }); });
    var orig = {};
    list.forEach(function (e) { orig[e.id] = { p: e.p ? e.p.slice() : null }; });
    /* Hand-placed bubbles pointing at the part that moves go with it, so a
       weld callout still points at its weld. Map bubbles are re-placed by the
       map itself. */
    var sc = pg.scale, or = pg.origin, calls = [];
    var segs = list.filter(function (e) { return e.k === 'pipe'; }).map(function (e) {
      return [G.toSheet(pipeStart(e), sc, or), G.toSheet(pipeEnd(e), sc, or)];
    });
    var pts = [];
    list.forEach(function (e) { connPoints(pg, e).forEach(function (q) { pts.push(G.toSheet(q, sc, or)); }); });
    pg.elements.forEach(function (c) {
      if (c.k !== 'call' || c.key || !c.t || c.t.length !== 2) return;
      var near = pts.some(function (q) { return G.dist2(q, c.t) < 8; }) ||
                 segs.some(function (sg) { return G.nearestOnSeg(sg[0], sg[1], c.t).d < 8; });
      if (near) calls.push({ id: c.id, c: c.c.slice(), t: c.t.slice() });
    });
    return { list: list, orig: orig, loop: loop, calls: calls, pg: pg };
  }
  function moveCaptured(cap, vec) {
    cap.list.forEach(function (e) {
      var o = cap.orig[e.id];
      if (o && o.p && !(e.host && (e.k === 'fit' || e.k === 'olet' || e.k === 'sup'))) e.p = G.add(o.p, vec);
    });
    if (cap.calls && cap.calls.length) {
      var pg = cap.pg, z = G.toSheet([0, 0, 0], pg.scale, [0, 0]), v = G.toSheet(vec, pg.scale, [0, 0]);
      var d2 = [v[0] - z[0], v[1] - z[1]];
      cap.calls.forEach(function (k) {
        var c = byId(pg, k.id);
        if (c) { c.c = G.add2(k.c, d2); c.t = G.add2(k.t, d2); }
      });
    }
  }

  /* Stretch or shrink one end of a pipe to `len`, keeping what rides on it
     where it is along the metal, and carrying everything beyond that end
     along with it. `o` is the pipe as it was when the drag began. */
  function resizePipe(pg, pipe, o, which, len, cap, hosted) {
    len = Math.max(1, len);
    var s = len - o.len;
    if (which === 'end') {
      pipe.p = o.p.slice(); pipe.len = len;
      if (cap && !cap.loop) moveCaptured(cap, G.mul(o.d, s));
    } else {
      pipe.p = G.sub(o.p, G.mul(o.d, s)); pipe.len = len;
      if (cap && !cap.loop) moveCaptured(cap, G.mul(o.d, -s));
    }
    (hosted || []).forEach(function (h) {
      var e = byId(pg, h.id);
      if (!e) return;
      if (which === 'end') e.t = h.t >= 0.999 ? 1 : Math.min(1, h.t * o.len / len);
      else e.t = h.t <= 0.001 ? 0 : Math.min(1, Math.max(0, (h.t * o.len + s) / len));
    });
  }

  /* Draw order. Within its own kind - a cloud over another cloud, a
     highlight over another highlight. A highlight brought to the front also
     goes over the piping, which is the one place it changes what is seen. */
  function reorder(pg, ids, front) {
    var set = {};
    ids.forEach(function (id) { set[id] = true; });
    var moved = pg.elements.filter(function (e) { return set[e.id]; });
    var rest = pg.elements.filter(function (e) { return !set[e.id]; });
    moved.forEach(function (e) { if (e.k === 'hl') { if (front) e.front = true; else delete e.front; } });
    pg.elements = front ? rest.concat(moved) : moved.concat(rest);
    return moved.length;
  }

  /* ---- clipboard ----
     A copy is plain JSON of the picked elements plus whatever rides on any
     picked pipe. Bubbles a map made for itself are not copied - they belong
     to the map and it would only make them again. */
  function copyEls(pg, ids) {
    var set = {};
    ids.forEach(function (id) { set[id] = true; });
    pg.elements.forEach(function (e) {
      if ((e.k === 'fit' || e.k === 'olet' || e.k === 'sup') && e.host && set[e.host]) set[e.id] = true;
    });
    var out = pg.elements.filter(function (e) {
      if (!set[e.id]) return false;
      if (e.k === 'call' && e.key) return false;
      if ((e.k === 'fit' || e.k === 'olet' || e.k === 'sup') && e.host && !set[e.host]) return false;
      return true;
    });
    return JSON.parse(JSON.stringify(out));
  }

  /* Paste: new ids, hosts re-pointed, 3D items moved by `d3` (model inches)
     and sheet items by `d2` (sheet units). Returns the new elements. */
  function pasteEls(pg, clip, d2, d3) {
    var idMap = {}, made = [];
    var copy = JSON.parse(JSON.stringify(clip || []));
    copy.forEach(function (e) { var n = uid(e.k); idMap[e.id] = n; e.id = n; });
    copy.forEach(function (e) {
      if (e.host) e.host = idMap[e.host] || e.host;
      if (e.mate) { if (idMap[e.mate]) e.mate = idMap[e.mate]; else delete e.mate; }
      if (e.k === 'pipe' || (e.k === 'fit' && !e.host) || e.k === 'fw' || e.k === 'cont') {
        if (e.p) e.p = G.add(e.p, d3);
      } else if (e.k === 'call') {
        if (e.c) e.c = G.add2(e.c, d2);
        if (e.t && e.t.length === 2) e.t = G.add2(e.t, d2);
        delete e.key;
      } else if (e.k === 'note' || e.k === 'revtri' || e.k === 'cloud' || e.k === 'stamp') {
        if (e.p) e.p = G.add2(e.p, d2);
      } else if (e.k === 'hl' || e.k === 'meas') {
        e.pts = (e.pts || []).map(function (q) { return G.add2(q, d2); });
      }
      pg.elements.push(e); made.push(e);
    });
    return made;
  }

  /* ---- change a component into its neighbour in the same family ---- */
  var SWAPS = [
    ['elbow90', 'elbow90sr', 'elbow45', 'bend'],
    ['tee', 'teeRed', 'cross'],
    ['redCon', 'redEcc', 'swage', 'bushing', 'redInsert'],
    ['flangeWn', 'flangeSo', 'flangeThd', 'flangeBl', 'orificeFl', 'specBlind'],
    ['valveGate', 'valveGlobe', 'valveBall', 'valveCheck', 'valveBfly', 'valvePlug', 'valveNeedle', 'valveRelief'],
    ['capBw', 'plug', 'coupling', 'union', 'nipple', 'halfCoup', 'hexNipple'],
    ['weldolet', 'threadolet', 'sockolet', 'elbolet', 'nipolet', 'saddle', 'stubIn'],
    ['supRest', 'supShoe', 'supGuide', 'supAnchor', 'supTrunnion', 'supDummy', 'supUbolt', 'supHanger']
  ];
  function swapsFor(kind) {
    for (var i = 0; i < SWAPS.length; i++) if (SWAPS[i].indexOf(kind) >= 0) {
      return SWAPS[i].filter(function (k) { return k !== kind && !!(C.COMPONENTS && C.COMPONENTS[k]); });
    }
    return [];
  }

  A.Model = {
    SHEET_W: SHEET_W, SHEET_H: SHEET_H, SCALES: SCALES, NORTH_AT: NORTH_AT,
    uid: uid, newDoc: newDoc, newPage: newPage, migrate: migrate,
    page: page, byId: byId, pipes: pipes, specOf: specOf,
    pipeStart: pipeStart, pipeEnd: pipeEnd, pointOnPipe: pointOnPipe, resolve: resolve, isTurn: isTurn,
    snapPoints: snapPoints, weldPoints: weldPoints,
    add: add, remove: remove, splitPipe: splitPipe, hitPipe: hitPipe, turnKindFor: turnKindFor,
    adoptFromHost: adoptFromHost, insertBranchTee: insertBranchTee,
    makePipe: makePipe, makeFit: makeFit, makeOlet: makeOlet, makeSupport: makeSupport,
    makeFieldWeld: makeFieldWeld, spools: spools, numberSpools: numberSpools, makeCallout: makeCallout,
    SUPPORT_FACES: SUPPORT_FACES, VALVE_STEMS: VALVE_STEMS,
    stemVec: stemVec, stemLabel: stemLabel, stemFitsRun: stemFitsRun, stemFor: stemFor, turnStem: turnStem,
    fitTurnAngle: fitTurnAngle, slopeRate: slopeRate, breakOntoNewSheet: breakOntoNewSheet,
    STAMP_KINDS: STAMP_KINDS, stampKind: stampKind, makeStamp: makeStamp, isMarkup: isMarkup, markupAnchor: markupAnchor,
    tagAuthors: tagAuthors, makeMeas: makeMeas, measLen: measLen,
    calibrate: calibrate, clearCal: clearCal, calDrawOn: calDrawOn, calDrawOff: calDrawOff, calText: calText, setPageScale: setPageScale, turnAngle: turnAngle,
    currentRev: currentRev, nextRev: nextRev, makeRevTri: makeRevTri, makeCloud: makeCloud,
    HL_COLORS: HL_COLORS, makeHighlight: makeHighlight, PIPE_COLORS: PIPE_COLORS, fitColor: fitColor,
    addPage: addPage, removePage: removePage, movePage: movePage, pageNumber: pageNumber,
    continueOnNewSheet: continueOnNewSheet, completeCont: completeCont, extents: extents, elev: elev, supportElevs: supportElevs,
    NDE_DEFAULTS: NDE_DEFAULTS, ndeProcs: ndeProcs, ndeProc: ndeProc, ndeMarks: ndeMarks,
    syncItems: syncItems, resetItems: resetItems, itemTargets: itemTargets,
    MAP_KINDS: MAP_KINDS, mapSource: mapSource, newMapPage: newMapPage, syncMap: syncMap, syncMapsOf: syncMapsOf,
    weldJoints: weldJoints, thrustOf: thrustOf, thrustNo: thrustNo, SOILS: SOILS, placeLead: placeLead, applyLead: applyLead, runDirAt: runDirAt, squareLeads: squareLeads,
    addMates: addMates, removeMates: removeMates, grooveJoints: grooveJoints,
    pipeEndFree: pipeEndFree, runOf: runOf, gradeBreaks: gradeBreaks, deleteRun: deleteRun, trimPipe: trimPipe, splitAt: splitAt,
    captureBeyond: captureBeyond, resizePipe: resizePipe, reorder: reorder, copyEls: copyEls, pasteEls: pasteEls, swapsFor: swapsFor,
    History: History
  };
})(window.IsoSketch);
