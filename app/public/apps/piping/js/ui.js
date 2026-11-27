/* Iso Sketch - side panels, palettes and forms. */
window.IsoSketch = window.IsoSketch || {};
(function (A) {
  'use strict';

  var G = A.Geom, C = A.Catalog, M = A.Model;
  var app = null;

  /* ---- tiny DOM helper ---- */
  function h(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      var v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'text') n.textContent = v;
      else if (k === 'html') n.innerHTML = v;
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2).toLowerCase(), v);
      else if (v === true) n.setAttribute(k, '');
      else n.setAttribute(k, v);
    }
    (kids || []).forEach(function (c) {
      if (c == null || c === false) return;
      n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return n;
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); return n; }
  function $(id) { return document.getElementById(id); }

  function sel(options, value, onChange, attrs) {
    var s = h('select', attrs || {});
    options.forEach(function (o) {
      var v = typeof o === 'string' ? o : o.v;
      var t = typeof o === 'string' ? o : o.t;
      s.appendChild(h('option', { value: v, selected: String(v) === String(value) }, [t]));
    });
    s.addEventListener('change', function () { onChange(s.value); });
    return s;
  }

  function row(label, ctrl) { return h('div', { class: 'row' }, [h('label', { text: label }), ctrl]); }
  function wide(ctrl) { return h('div', { class: 'row wide' }, [ctrl]); }

  function textIn(value, onInput, opts) {
    opts = opts || {};
    var i = h('input', { value: value == null ? '' : value, placeholder: opts.ph || '' });
    i.addEventListener('input', function () { onInput(i.value, false); });
    i.addEventListener('change', function () { onInput(i.value, true); });
    return i;
  }

  function check(label, value, onChange) {
    var c = h('input', { type: 'checkbox', checked: !!value });
    c.addEventListener('change', function () { onChange(c.checked); });
    return h('label', { class: 'check' }, [c, h('span', { text: label })]);
  }

  function btn(label, onClick, cls) {
    return h('button', { class: 'btn sm ' + (cls || ''), onclick: onClick }, [label]);
  }

  /* ---- feet / inches / fraction ----
     The free-text box still parses 12-6 1/2, but nobody should have to know a
     format to set a pipe length. Three boxes say what they want. */
  var FRACTIONS = ['0', '1/16', '1/8', '3/16', '1/4', '5/16', '3/8', '7/16',
                   '1/2', '9/16', '5/8', '11/16', '3/4', '13/16', '7/8', '15/16'];

  function fracValue(s) {
    if (!s || s === '0') return 0;
    var p = s.split('/');
    return parseInt(p[0], 10) / parseInt(p[1], 10);
  }

  /* Inches to {ft, in, frac}, snapped to the nearest sixteenth. */
  function splitLength(inches) {
    var v = Math.max(0, inches || 0);
    var ft = Math.floor(v / 12);
    var rem = v - ft * 12;
    var whole = Math.floor(rem + 1e-9);
    var s = Math.round((rem - whole) * 16);
    if (s === 16) { s = 0; whole += 1; }
    if (whole >= 12) { whole -= 12; ft += 1; }
    return { ft: ft, in: whole, frac: FRACTIONS[s] };
  }

  function lengthPicker(inches, onChange) {
    var p = splitLength(inches);
    var ftI = h('input', { type: 'number', min: '0', step: '1', value: p.ft });
    /* NO max ON THE INCHES BOX. It was 11, on the reasoning that twelve inches
       is a foot - true, and not the point. Somebody who wants a 30" spool
       piece types 30 here, and a capped box marks it invalid and refuses to
       step past 11, which reads as "it will not let me type a length".
       Anything over twelve is carried into the feet on the next redraw, so the
       number is tidied rather than rejected. */
    var inI = h('input', { type: 'number', min: '0', step: '1', value: p.in });
    var frS = sel(FRACTIONS.map(function (f) { return { v: f, t: f === '0' ? '—' : f }; }),
                  p.frac, function () { emit(true); });

    function emit(done) {
      var v = (parseFloat(ftI.value) || 0) * 12 + (parseFloat(inI.value) || 0) + fracValue(frS.value);
      if (v > 0) onChange(v, done);
    }
    ftI.addEventListener('input', function () { emit(false); });
    inI.addEventListener('input', function () { emit(false); });
    ftI.addEventListener('change', function () { emit(true); });
    inI.addEventListener('change', function () { emit(true); });

    return h('div', { class: 'lenpick' }, [
      h('div', {}, [ftI, h('span', { class: 'lenunit', text: 'ft' })]),
      h('div', {}, [inI, h('span', { class: 'lenunit', text: 'in' })]),
      h('div', {}, [frS])
    ]);
  }

  function sizeOpts() { return C.SIZES.map(function (s) { return { v: s.k, t: s.k + '"' }; }); }
  /* Schedules for a size on a line: DRs on HDPE, pressure classes on ductile iron. */
  function specMatOf(specId) { var sp = M.specOf(app.doc, specId || app.doc.active.spec); return sp ? sp.mat : ''; }
  /* Fused ends (butt fusion, electrofusion) are HDPE and get DRs whatever the spec. */
  function schedOpts(sizeKey, specId, ends) {
    if (ends === undefined && !specId) ends = app.doc.active.ends;
    return C.schedulesFor(sizeKey, specMatOf(specId), ends).map(function (s) { return { v: s, t: C.schedOptLabel(s) }; });
  }
  /* Spec lists name the material type, so a list of twenty specs reads by material. */
  function specOpts() { return app.doc.specs.map(function (s) { return { v: s.id, t: s.name + '  (' + C.matTypeLabel(C.matTypeOf(s)) + ')' }; }); }
  /* The first HDPE spec on the drawing, for a part that has just been made fused. */
  function hdpeSpec() { return app.doc.specs.filter(function (s) { return C.isHdpe(s.mat); })[0]; }

  /* ---- direction picker ---- */
  function dirPicker(current, onPick, filter) {
    var wrap = h('div', {}, []);
    var g = h('div', { class: 'dirs' });
    var axes = G.AXES.filter(function (d) { return !filter || filter(d.v); });
    axes.forEach(function (d) {
      var on = current && G.dot(d.v, current) > 0.99;
      g.appendChild(h('button', {
        class: 'dirbtn' + (on ? ' active' : ''), text: d.key,
        title: d.label, onclick: function () { onPick(d.v.slice()); }
      }));
    });
    wrap.appendChild(g);
    if (app.doc.settings.allow45) {
      var diag = G.DIAGONALS.filter(function (d) { return !filter || filter(d.v); });
      var cur = '';
      diag.forEach(function (d) { if (current && G.dot(d.v, current) > 0.99) cur = d.key; });
      wrap.appendChild(h('div', { class: 'row wide' }, [
        sel([{ v: '', t: '45° roll...' }].concat(diag.map(function (d) { return { v: d.key, t: d.label }; })), cur,
          function (v) { var d = G.dirByKey(v); if (d) onPick(d.v.slice()); })
      ]));
    }
    return wrap;
  }

  /* ---- properties ---- */
  function props() {
    var pane = clear($('paneProps'));
    var pg = app.page();
    var ids = Object.keys(app.selection);

    if (!ids.length) {
      sheetSummary(pane);
      pane.appendChild(h('h4', { text: 'Drawing defaults' }));
      pane.appendChild(row('Spec', sel(specOpts(), app.doc.active.spec, function (v) {
        app.setActiveSpec(v);
        app.syncTop(); props();
      })));
      pane.appendChild(row('Run size', sel(sizeOpts(), app.doc.active.size, function (v) {
        app.doc.active.size = v; app.syncTop();
      })));
      pane.appendChild(row('Schedule', sel(schedOpts(app.doc.active.size), app.doc.active.sched, function (v) {
        app.doc.active.sched = v; app.syncTop();
      })));
      pane.appendChild(row('Branch size', sel(sizeOpts(), app.doc.active.size2, function (v) {
        app.doc.active.size2 = v; app.syncTop();
      })));
      pane.appendChild(row('Grade', sel([{ v: '', t: 'Above ground' }, { v: 'ug', t: 'Below ground (buried)' }], app.doc.active.ug ? 'ug' : '', function (v) {
        if (v) app.doc.active.ug = true; else { delete app.doc.active.ug; delete app.doc.active.cover; }
        app.syncTop(); props();
      })));
      if (app.doc.active.ug) {
        pane.appendChild(row('Cover', textIn(app.doc.active.cover || '', function (v) {
          var s = String(v).trim(); if (s) app.doc.active.cover = s.toUpperCase(); else delete app.doc.active.cover;
        }, { ph: 'e.g. 36"' })));
      }
      pane.appendChild(row('Pipe colour', pipeSwatches(app.doc.active.color, function (v) {
        app.doc.active.color = v; props();
      })));
      pane.appendChild(row('Fitting colour', fitSwatches(app.doc.active.fitColor == null ? 'pipe' : app.doc.active.fitColor, function (v) {
        app.doc.active.fitColor = v; syncBar(); props();
      })));
      pane.appendChild(h('p', { class: 'note', text:
        'Every run drawn from now on comes out in the pipe colour, and every fitting, valve, olet and support in the fitting colour ("Pipe" = the colour of the run it sits on). Select something to change one that is already drawn.' }));
      return;
    }

    if (ids.length > 1) {
      pane.appendChild(h('div', { class: 'card' }, [
        h('div', { class: 'ico' }, [ico('lasso')]),
        h('div', { class: 't' }, [h('b', { text: ids.length + ' items selected' }), h('small', { text: 'Changes below apply to all of them' })])
      ]));
      pane.appendChild(row('Set size', sel([{ v: '', t: '-' }].concat(sizeOpts()), '', function (v) {
        if (!v) return;
        ids.forEach(function (id) { var e = M.byId(pg, id); if (e && e.size != null) e.size = v; });
        app.snapshot(); app.refresh();
      })));
      pane.appendChild(row('Set sched', sel([{ v: '', t: '-' }].concat(schedOpts(app.doc.active.size)), '', function (v) {
        if (!v) return;
        ids.forEach(function (id) { var e = M.byId(pg, id); if (e && e.sched != null) e.sched = v; });
        app.snapshot(); app.refresh();
      })));
      pane.appendChild(row('Set spec', sel([{ v: '', t: '-' }].concat(specOpts()), '', function (v) {
        if (!v) return;
        ids.forEach(function (id) { var e = M.byId(pg, id); if (e && e.spec != null) e.spec = v; });
        app.snapshot(); app.refresh();
      })));
      pane.appendChild(row('Colour', fitSwatches('', function (v) {
        ids.forEach(function (id) {
          var e = M.byId(pg, id);
          if (!e || (e.k !== 'pipe' && e.k !== 'fit' && e.k !== 'olet' && e.k !== 'sup')) return;
          if (e.k === 'pipe' && v === 'pipe') return;          /* "same as the pipe" means nothing on a pipe */
          if (v) e.color = v; else delete e.color;
        });
        app.snapshot(); app.refresh();
      })));
      pane.appendChild(h('div', { class: 'rowflex' }, [
        btn('Delete all', function () {
          ids.forEach(function (id) { M.remove(pg, id); });
          app.clearSelection(); app.snapshot(); app.refresh();
        }, 'danger')
      ]));
      return;
    }

    var e = M.byId(pg, ids[0]);
    if (!e) { app.clearSelection(); return props(); }

    if (e.k === 'pipe') propsPipe(pane, pg, e);
    else if (e.k === 'fit') propsFit(pane, pg, e);
    else if (e.k === 'olet') propsOlet(pane, pg, e);
    else if (e.k === 'sup') propsSupport(pane, pg, e);
    else if (e.k === 'call') propsCall(pane, pg, e);
    else if (e.k === 'item') propsItem(pane, pg, e);
    else if (e.k === 'note') propsNote(pane, pg, e);
    else if (e.k === 'revtri') propsRevTri(pane, pg, e);
    else if (e.k === 'cloud') propsCloud(pane, pg, e);
    else if (e.k === 'hl') propsHighlight(pane, pg, e);
    else if (e.k === 'cont') propsCont(pane, pg, e);
    else if (e.k === 'stamp') propsStamp(pane, pg, e);
    else if (e.k === 'fw') propsFw(pane, pg, e);
    else if (e.k === 'meas') propsMeas(pane, pg, e);
    if (M.isMarkup(e)) punchSection(pane, pg, e);

    /* The first heading each builder writes is the item's name; the card
       says that better, with the actions beside it. */
    var first = pane.querySelector('h4');
    var card = selectionCard(pane, pg, e);
    if (first) first.parentNode.replaceChild(card, first); else pane.insertBefore(card, pane.firstChild);

    var acts = [];
    if (e.lbl && Object.keys(e.lbl).length) {
      acts.push(btn('Put its labels back', function () {
        delete e.lbl; app.snapshot(); app.refresh(); props();
      }));
    }
    if (acts.length) pane.appendChild(h('div', { class: 'rowflex' }, acts));
  }

  function commonSpecRows(pane, e, sizeLabel) {
    pane.appendChild(row(sizeLabel || 'Size', sel(sizeOpts(), e.size, function (v) {
      e.size = v;
      var ok = C.schedulesFor(v, specMatOf(e.spec), e.ends);
      if (!ok.some(function (s) { return s === e.sched; })) e.sched = ok[0];
      app.snapshot(); app.refresh(); props();
    })));
    pane.appendChild(row('Schedule', sel(schedOpts(e.size, e.spec, e.ends || ''), e.sched, function (v) {
      e.sched = v; app.snapshot(); app.refresh();
    })));
    pane.appendChild(row('Spec', sel(specOpts(), e.spec, function (v) {
      e.spec = v;
      /* Moved to a spec of another material, the schedule moves with it:
         SCH 40 on an HDPE spec, or DR11 on a steel one, is no schedule at all. */
      var sp = M.specOf(app.doc, v) || {};
      var ok = C.schedulesFor(e.size, sp.mat, e.ends);
      if (ok.length && ok.indexOf(e.sched) < 0) e.sched = sp.sched && ok.indexOf(sp.sched) >= 0 ? sp.sched : ok[0];
      app.snapshot(); app.refresh(); props();
    })));
  }

  function propsPipe(pane, pg, e) {
    pane.appendChild(h('h4', { text: 'Pipe' }));
    commonSpecRows(pane, e);
    pane.appendChild(row('Length', lengthPicker(e.len, function (L, done) {
      e.len = L; app.refresh(); if (done) app.snapshot();
    })));
    pane.appendChild(row('Colour', pipeSwatches(e.color, function (v) {
      if (v) e.color = v; else delete e.color;
      app.snapshot(); app.refresh(); props();
    })));
    pane.appendChild(row('Direction', dirPicker(e.d, function (d) {
      e.d = d; app.snapshot(); app.refresh(); props();
    })));
    pane.appendChild(row('Line number', textIn(e.tag, function (v, done) {
      e.tag = v; app.refresh(); if (done) app.snapshot();
    }, { ph: app.doc.meta.lineNo || '6"-P-1201-CS150' })));
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Use the title block', function () {
        e.tag = app.doc.meta.lineNo || ''; app.snapshot(); app.refresh(); props();
      }),
      btn('Clear it', function () { e.tag = ''; app.snapshot(); app.refresh(); props(); })
    ]));
    pane.appendChild(row('Flow', sel([
      { v: '0', t: 'Not shown' },
      { v: '1', t: 'With the run' },
      { v: '-1', t: 'Against the run' }
    ], String(e.flow || 0), function (v) {
      e.flow = parseInt(v, 10); app.snapshot(); app.refresh();
    })));
    pane.appendChild(row('Pipe ends', sel([{ v: '', t: 'Bevelled (welded)' }, { v: 'GRV', t: 'Grooved (couplings)' }], e.ends === 'GRV' ? 'GRV' : '', function (v) {
      if (v) e.ends = v; else { delete e.ends; delete e.grvCoup; }
      app.snapshot(); app.refresh(); props();
    })));
    if (e.ends === 'GRV') {
      pane.appendChild(row('Couplings', sel([{ v: '', t: 'Drawing default (' + ((app.doc.settings.grvCoup || 'rigid') === 'flex' ? 'flexible' : 'rigid') + ')' },
        { v: 'rigid', t: 'Rigid' }, { v: 'flex', t: 'Flexible' }], e.grvCoup || '', function (v) {
        if (v) e.grvCoup = v; else delete e.grvCoup; app.snapshot(); app.refresh();
      })));
      pane.appendChild(h('p', { class: 'note', text: 'Grooved joints are not welds: no weld dot, no weld number. Each one is a coupling on the BOM and a GC- bubble on the flange map. Place a coupling from Components only where a joint differs from this.' }));
    }
    /* Above or below ground. Buried pipe is a dashed (hidden) line, its own
       BOM line, and gets a grade mark where it meets above-ground pipe. */
    pane.appendChild(row('Grade', sel([{ v: '', t: 'Above ground' }, { v: 'ug', t: 'Below ground (buried)' }], e.ug ? 'ug' : '', function (v) {
      if (v) e.ug = true; else { delete e.ug; delete e.cover; }
      app.snapshot(); app.refresh(); props();
    })));
    if (e.ug) {
      pane.appendChild(row('Cover', textIn(e.cover || '', function (v, done) {
        var s = String(v).trim(); if (s) e.cover = s.toUpperCase(); else delete e.cover;
        app.refresh(); if (done) app.snapshot();
      }, { ph: 'e.g. 36" or 3\'-0"' })));
    }
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn(e.ug ? 'Whole run below ground' : 'Whole run above ground', function () {
        var n = 0;
        M.runOf(pg, e).forEach(function (o) {
          if (o.k !== 'pipe') return;
          if (e.ug) { o.ug = true; if (e.cover) o.cover = e.cover; } else { delete o.ug; delete o.cover; }
          n++;
        });
        app.snapshot(); app.refresh(); props();
        app.setStatus(n + ' pipe' + (n === 1 ? '' : 's') + ' on this run set ' + (e.ug ? 'below ground.' : 'above ground.'));
      })
    ]));
    var bigger = C.SIZES.filter(function (z) { return z.nps > C.nps(e.size); }).map(function (z) { return { v: z.k, t: z.k + '"' }; });
    pane.appendChild(row('Casing', sel([{ v: '', t: 'None' }].concat(bigger), e.casing || '', function (v) {
      if (v) e.casing = v; else { delete e.casing; delete e.casingNote; } app.snapshot(); app.refresh(); props();
    })));
    if (e.casing) {
      pane.appendChild(row('Crossing', textIn(e.casingNote || '', function (v, done) { if (String(v).trim()) e.casingNote = String(v).trim().toUpperCase(); else delete e.casingNote; app.refresh(); if (done) app.snapshot(); }, { ph: 'e.g. HWY 380 or BNSF RR' })));
      pane.appendChild(h('p', { class: 'note', text: 'The BOM gets the casing pipe for this leg, an insulator every ' + (app.doc.settings.casingSpacing || 8) + ' ft (and one at each end) and two end seals.' }));
    }
    pane.appendChild(row('Slope', textIn(e.slope || '', function (v, done) {
      if (!done) return;
      if (String(v).trim()) e.slope = String(v).trim().toUpperCase(); else delete e.slope;
      app.snapshot(); app.refresh(); props();
    }, { ph: '1/8"/FT, 1%, 1:100' })));
    if (e.slope) {
      pane.appendChild(row('Falls', sel([{ v: '1', t: 'With the run (' + G.dirLabel(e.d) + ')' }, { v: '-1', t: 'Against the run (' + G.dirLabel(G.mul(e.d, -1)) + ')' }],
        String(e.slopeDir === -1 ? -1 : 1), function (v) { e.slopeDir = parseInt(v, 10); app.snapshot(); app.refresh(); })));
      var rt = M.slopeRate(e.slope);
      pane.appendChild(h('p', { class: 'note', text: rt ? 'Falls ' + G.feetInches(rt * e.len / 12) + ' over this leg. The leg is still drawn level - on an isometric the slope is stated, not drawn.'
                                                       : 'Could not read that as a rate. Try 1/8"/FT, 1% or 1:100.' }));
    }
    pane.appendChild(row('Insulation', sel([{ v: '', t: 'None' }, { v: 'H', t: 'Hot' }, { v: 'C', t: 'Cold' }, { v: 'P', t: 'Personnel protection' }, { v: 'A', t: 'Acoustic' }, { v: 'F', t: 'Fireproofing' }], e.ins || '', function (v) {
      if (v) e.ins = v; else { delete e.ins; delete e.insThk; } app.snapshot(); app.refresh(); props();
    })));
    if (e.ins) pane.appendChild(row('Thickness', textIn(e.insThk || '', function (v, done) { e.insThk = String(v).replace(/"/g, '').trim(); app.refresh(); if (done) app.snapshot(); }, { ph: 'inches, e.g. 2' })));
    pane.appendChild(row('Heat tracing', sel([{ v: '', t: 'None' }, { v: 'ET', t: 'Electric (ET)' }, { v: 'ST', t: 'Steam (ST)' }, { v: 'GT', t: 'Glycol (GT)' }, { v: 'HW', t: 'Hot water (HW)' }], e.trace || '', function (v) {
      if (v) e.trace = v; else delete e.trace; app.snapshot(); app.refresh();
    })));
    pane.appendChild(check('Hide the dimension', e.noDim, function (v) {
      e.noDim = v; app.snapshot(); app.refresh();
    }));
    pane.appendChild(check('Hide the elevation', e.noElev, function (v) {
      e.noElev = v; app.snapshot(); app.refresh();
    }));
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Reverse', function () { e.p = M.pipeEnd(e); e.d = G.mul(e.d, -1); app.snapshot(); app.refresh(); props(); }),
      btn('Split in half', function () {
        M.splitPipe(pg, e, 0.5); app.snapshot(); app.refresh();
      }),
      btn('Continue on new sheet', function () {
        var to = M.continueOnNewSheet(app.doc, M.pipeEnd(e), e.d, null, e);
        app.setTool('pipe');
        app.snapshot(); app.refresh(); app.rebuildSheets(); app.fitView(); props();
        toast('Sheet ' + M.pageNumber(app.doc, to.id) + ': click where the run starts. The CONTINUED FROM mark follows the first leg.', 'ok');
      })
    ]));
    var cut = A.Bom.cutLength(pg, e, app.doc.settings);
    pane.appendChild(h('p', { class: 'note', html:
      'Center to center <b>' + G.feetInches(e.len) + '</b><br>Cut length <b>' + G.feetInches(cut) + '</b><br>' +
      C.lbPerFoot(e.size, e.sched, M.specOf(app.doc, e.spec).mat).toFixed(2) + ' lb/ft &middot; wall ' + C.wall(e.size, e.sched).toFixed(3) + '"' }));
  }

  function propsFit(pane, pg, e) {
    var c = C.comp(e.kind);
    pane.appendChild(h('h4', { text: c.label }));
    fitColourRow(pane, e);
    var kinds = Object.keys(C.COMPONENTS).filter(function (k) {
      var cc = C.COMPONENTS[k];
      return !cc.onPipe && k !== 'pipe' && !cc.hidden && cc.group === c.group;
    }).map(function (k) { return { v: k, t: C.COMPONENTS[k].label }; });
    pane.appendChild(row('Type', sel(kinds, e.kind, function (v) {
      e.kind = v; app.snapshot(); app.refresh(); props();
    })));
    if (e.kind === 'bend') {
      var radOpts = [1.5, 3, 4, 5, 6, 8, 10].map(function (x) { return { v: x, t: x + 'D' }; });
      pane.appendChild(row('Bend radius', sel(radOpts, e.bendR || app.doc.settings.bendR || 3, function (v) {
        e.bendR = parseFloat(v) || 3; app.snapshot(); app.refresh(); props();
      })));
      var ang = M.fitTurnAngle(e);
      pane.appendChild(h('p', { class: 'note', text: 'R ' + G.feetInches(C.bendRadius('bend', e.size, e.bendR)) +
        (ang != null ? ', bent ' + (Math.round(ang * 10) / 10) + '\u00b0' : '') + ', arc ' + G.feetInches(A.Bom.arcLength(e)) +
        '. The pipe either side is cut as one developed length on the spool sheet and cut list.' }));
    }
    if (c.turn && e.kind !== 'bend' && e.d2) {
      var ta = M.fitTurnAngle(e);
      if (ta != null && Math.abs(ta - 90) > 0.5 && Math.abs(ta - 45) > 0.5) {
        pane.appendChild(h('p', { class: 'note', text: 'Turns ' + (Math.round(ta * 10) / 10) + '\u00b0 - a ' + (e.kind === 'elbow45' ? '45' : '90') +
          ' trimmed to suit. Take-out ' + A.Bom.fitTakeout(e, e.size).toFixed(2) + '" each leg.' }));
      }
    }
    if (e.kind === 'nozzle') {
      pane.appendChild(row('Equipment', textIn(e.equip, function (v, done) { e.equip = v; app.refresh(); if (done) app.snapshot(); }, { ph: 'V-101' })));
      pane.appendChild(row('Nozzle', textIn(e.noz, function (v, done) { e.noz = v; app.refresh(); if (done) app.snapshot(); }, { ph: 'N1' })));
    }
    if (c.group === 'Fitting' || C.isValve(e.kind) || (c.group === 'Specialty' && !c.betweenFaces) || (c.group === 'Expansion' && c.ej !== 'grooved')) {
      pane.appendChild(row('Ends', sel(C.ENDS, e.ends || 'BW', function (v) {
        e.ends = v;
        /* A fitting made butt fusion or electrofusion is polyethylene: it goes
           to the drawing's HDPE spec and a DR, so the BOM lists HDPE. */
        if (C.isFused(v) && c.group === 'Fitting' && !C.isHdpe(specMatOf(e.spec))) {
          var hd = hdpeSpec();
          if (hd) { e.spec = hd.id; if (!/^DR/i.test(String(e.sched || ''))) e.sched = hd.sched || 'DR11'; }
        }
        /* A valve made flanged gets its mating flanges; made anything else, it
           loses the ones it was given. */
        if (C.isValveLike(e.kind)) {
          if (v === 'FLG' && !e.mated && e.host && app.doc.settings.autoValveFlanges !== false) M.addMates(app.doc, pg, e);
          else if (v !== 'FLG' && e.mated) M.removeMates(pg, e);
        }
        app.snapshot(); app.refresh(); props();
      })));
    }
    if (C.isValve(e.kind) && !c.noStem) {
      /* Only the directions a handwheel could actually point on this run. A
         stem along the pipe is not a stem, and offering it would let someone
         draw one coming out of the end of the valve. */
      var runDir = M.resolve(pg, e).d;
      var ok = M.VALVE_STEMS.filter(function (s) {
        return s.v === '' || M.stemFitsRun(s.v, runDir);
      }).map(function (s) { return { v: s.v, t: s.t }; });
      pane.appendChild(row('Stem', sel(ok, e.stem || '', function (v) {
        e.stem = v; app.snapshot(); app.refresh(); props();
      })));
      pane.appendChild(wide(h('div', { class: 'rowflex' }, [
        btn('Turn 90\u00b0', function () { var k = M.turnStem(e, runDir, 90); if (k) { e.stem = k; app.snapshot(); app.refresh(); props(); } }),
        btn('Turn 180\u00b0', function () { var k = M.turnStem(e, runDir, 180); if (k) { e.stem = k; app.snapshot(); app.refresh(); props(); } })
      ])));
      /* Set, then the run was turned. The drawing falls back to the default
         rather than putting a handwheel through the pipe, so say so. */
      if (e.stem && !M.stemFitsRun(e.stem, runDir)) {
        pane.appendChild(h('p', { class: 'note', text:
          'This valve is set to stem ' + M.stemLabel(e.stem).toLowerCase() + ', which is along the run ' +
          'it now sits on - so the drawing is showing the default instead. Pick one of the ' +
          'directions above.' }));
      } else {
        pane.appendChild(h('p', { class: 'note', text: e.stem
          ? 'Drawn pointing that way. It is on the valve list too.'
          : 'Left unstated the handwheel still has to be drawn somewhere, so it points up - or ' +
            'east on a riser. That is a default, not a statement, and it prints blank on the valve list.' }));
      }
    }
    if (c.ej) {
      var dOal = C.ejOal(e.kind, e.size);
      pane.appendChild(row('Overall length', textIn(e.oal || '', function (v, done) {
        if (!done) return;
        var L = String(v).trim() ? A.Tools.parseLength(v) : null;
        if (L != null && L > 0) e.oal = L; else delete e.oal;
        app.snapshot(); app.refresh(); props();
      }, { ph: G.feetInches(dOal) + ' typical' })));
      pane.appendChild(row('Axial movement', textIn(e.axial || '', function (v, done) { if (String(v).trim()) e.axial = String(v).trim().toUpperCase(); else delete e.axial; app.refresh(); if (done) app.snapshot(); }, { ph: 'e.g. +1/2" -2"' })));
      pane.appendChild(row('Lateral', textIn(e.lateral || '', function (v, done) { if (String(v).trim()) e.lateral = String(v).trim().toUpperCase(); else delete e.lateral; app.refresh(); if (done) app.snapshot(); }, { ph: 'e.g. 1/4"' })));
      pane.appendChild(row('Design P / T', textIn(e.ejDesign || '', function (v, done) { if (String(v).trim()) e.ejDesign = String(v).trim().toUpperCase(); else delete e.ejDesign; if (done) app.snapshot(); }, { ph: '150 PSIG @ 400F' })));
      pane.appendChild(check('Tie rods / limit rods', !!e.tieRods, function (v) { if (v) e.tieRods = true; else delete e.tieRods; app.snapshot(); app.refresh(); }));
      pane.appendChild(check('Shipping bars - remove after install (noted on the sheet)', !!e.shipBars, function (v) { if (v) e.shipBars = true; else delete e.shipBars; app.snapshot(); app.refresh(); }));
      pane.appendChild(h('p', { class: 'note', text: (parseFloat(e.oal) > 0 ? 'Take-out ' + (parseFloat(e.oal) / 2).toFixed(2) + '" each side, from the overall length.'
        : 'Laid out at a typical ' + G.feetInches(dOal) + ' overall until the data sheet length is entered.') +
        ' Install at the preset length on the data sheet; the movements and TIED print beside its tag.' }));
    }
    if (c.group === 'Grooved' || e.ends === 'GRV') {
      pane.appendChild(h('p', { class: 'note', text: c.grvJoint
        ? 'A grooved joint: no weld. It gets a GC- bubble on the flange map for the bolt-up record.'
        : 'Grooved ends: each end is a coupling on the BOM, not a weld. Take-outs are typical standard-radius grooved fitting figures - check the submittal.' }));
    }
    if (C.isValveLike(e.kind) && !c.ej || c.closure || e.kind === 'insJoint') {
      var ffDef = A.Bom.fitTakeout(Object.assign({}, e, { ff: null }), e.size) * ((c.legs || 2) >= 2 ? 2 : 1);
      pane.appendChild(row(c.closure ? 'Length' : 'Face to face', textIn(e.ff || '', function (v, done) {
        if (!done) return;
        var L = String(v).trim() ? A.Tools.parseLength(v) : null;
        if (L != null && L > 0) e.ff = L; else delete e.ff;
        app.snapshot(); app.refresh(); props();
      }, { ph: G.feetInches(ffDef) + ' (' + C.classKey(M.specOf(app.doc, e.spec).rating) + ' table)' })));
    }
    if (c.group === 'Flange' && e.kind !== 'gasket' && e.kind !== 'boltSet') {
      pane.appendChild(row('Face', sel([{ v: 'RF', t: 'Raised face (RF)' }, { v: 'FF', t: 'Flat face (FF)' }, { v: 'RTJ', t: 'Ring joint (RTJ)' }], e.face || 'RF', function (v) {
        if (v === 'RF') delete e.face; else e.face = v; app.snapshot(); app.refresh(); props();
      })));
      pane.appendChild(check('Insulating flange kit at this joint (replaces the gasket)', !!e.insKit, function (v) {
        if (v) e.insKit = true; else delete e.insKit; app.snapshot(); app.refresh();
      }));
      pane.appendChild(row('Bolt holes', sel(C.BOLT_ORIENT, e.bolt || 'straddle', function (v) {
        e.bolt = v; app.snapshot(); app.refresh(); props();
      })));
      if (e.bolt === 'other') {
        pane.appendChild(row('Note', textIn(e.boltNote, function (v, done) {
          e.boltNote = v; app.refresh(); if (done) app.snapshot();
        }, { ph: 'ROTATE 45 DEG' })));
      }
      pane.appendChild(h('p', { class: 'note', text:
        (e.bolt === 'straddle' && !app.doc.settings.boltNoteAll)
          ? 'Not noted on the sheet, because the general note already says holes straddle unless noted.'
          : 'Noted beside the flange on the sheet.' }));
    }
    commonSpecRows(pane, e, c.dual ? 'Large size' : 'Size');
    if (c.dual) {
      pane.appendChild(row('Second size', sel(sizeOpts(), e.size2, function (v) {
        e.size2 = v; app.snapshot(); app.refresh();
      })));
    }
    var r = M.resolve(pg, e);
    if (e.host) {
      var host = M.byId(pg, e.host);
      pane.appendChild(row('On pipe', h('span', { class: 'muted', text: host ? (host.size + '" run') : 'detached' })));
      var sl = h('input', { type: 'range', min: 0, max: 1, step: 0.005, value: e.t });
      sl.addEventListener('input', function () { e.t = parseFloat(sl.value); app.refresh(); });
      sl.addEventListener('change', function () { app.snapshot(); });
      pane.appendChild(row('Position', sl));
      pane.appendChild(check('Face the other way', e.rev, function (v) {
        e.rev = v; app.snapshot(); app.refresh();
      }));
      pane.appendChild(h('div', { class: 'rowflex' }, [
        btn('Snap to start', function () { e.t = 0; e.rev = true; app.snapshot(); app.refresh(); props(); }),
        btn('Snap to end', function () { e.t = 1; e.rev = false; app.snapshot(); app.refresh(); props(); }),
        btn('Detach', function () {
          e.p = r.p; e.d = r.d; delete e.host; delete e.t; app.snapshot(); app.refresh(); props();
        })
      ]));
    } else {
      pane.appendChild(row('Direction', dirPicker(e.d, function (d) {
        e.d = d; app.snapshot(); app.refresh(); props();
      })));
    }
    if (c.turn || c.branch) {
      pane.appendChild(row(c.branch ? 'Branch' : 'Second leg', dirPicker(e.d2 || [0, 0, 1], function (d) {
        e.d2 = d; app.snapshot(); app.refresh(); props();
      }, function (v) { return Math.abs(G.dot(v, r.d)) < 0.9; })));
    }
    pane.appendChild(row(C.isValve(e.kind) ? 'Valve tag' : 'Tag', textIn(e.tag, function (v, done) {
      e.tag = v; app.refresh(); if (done) app.snapshot();
    }, { ph: C.isValveLike(e.kind) ? C.valvePrefix(e.kind) + '-1' : '' })));
    var sp = M.specOf(app.doc, e.spec);
    pane.appendChild(h('p', { class: 'note', html:
      'BOM line:<br><b>' + C.describe(e.kind, {
        size: e.size, size2: c.dual ? e.size2 : '', sched: e.sched,
        mat: C.partMat(sp, e.kind), rating: sp.rating, ends: e.ends || 'BW',
        bolt: C.partMat(sp, 'boltSet'), gasket: C.partMat(sp, 'gasket')
      }) + '</b><br>Take-out ' + A.Bom.fitTakeout(e, e.size).toFixed(2) + '"' }));
  }

  function propsOlet(pane, pg, e) {
    var host = M.byId(pg, e.host);
    pane.appendChild(h('h4', { text: C.label(e.kind) }));
    fitColourRow(pane, e);
    var kinds = Object.keys(C.COMPONENTS).filter(function (k) { return C.COMPONENTS[k].onPipe; })
      .map(function (k) { return { v: k, t: C.COMPONENTS[k].label }; });
    pane.appendChild(row('Type', sel(kinds, e.kind, function (v) {
      e.kind = v; app.snapshot(); app.refresh(); props();
    })));
    pane.appendChild(row('Run size', h('span', { class: 'muted', text: host ? host.size + '"' : 'no host' })));
    if (C.comp(e.kind).cp === 'ts') {
      pane.appendChild(row('Station type', sel([{ v: 'P', t: 'Potential, 2-wire' }, { v: 'AN', t: 'Anode, 3-wire' }, { v: 'IF', t: 'Insulating joint / flange, 4-wire' },
        { v: 'CA', t: 'Casing, 4-wire' }, { v: 'BD', t: 'Foreign line bond, 4-wire' }], e.ts || 'P', function (v) { e.ts = v; app.snapshot(); app.refresh(); })));
      pane.appendChild(row('Lead length (ft each)', textIn(e.leadFt == null ? '' : e.leadFt, function (v, done) {
        if (!done) return; var n = parseFloat(v); if (n > 0) e.leadFt = n; else delete e.leadFt; app.snapshot(); app.refresh();
      }, { ph: '15' })));
      pane.appendChild(h('p', { class: 'note', text: 'Each lead is fastened to the pipe with an exothermic (Cadweld) weld; the BOM lists the station, a weld per lead and the wire. Not a pressure weld - not on the weld map.' }));
    }
    pane.appendChild(row('Branch size', sel(sizeOpts(), e.size2, function (v) {
      e.size2 = v; app.snapshot(); app.refresh();
    })));
    pane.appendChild(row('Schedule', sel(schedOpts(e.size2, e.spec), e.sched, function (v) {
      e.sched = v; app.snapshot(); app.refresh();
    })));
    pane.appendChild(row('Spec', sel(specOpts(), e.spec, function (v) {
      e.spec = v; app.snapshot(); app.refresh();
    })));
    var sl = h('input', { type: 'range', min: 0, max: 1, step: 0.005, value: e.t });
    sl.addEventListener('input', function () { e.t = parseFloat(sl.value); app.refresh(); });
    sl.addEventListener('change', function () { app.snapshot(); });
    pane.appendChild(row('Position', sl));
    pane.appendChild(row('Branch dir', dirPicker(e.d, function (d) {
      e.d = d; app.snapshot(); app.refresh(); props();
    }, function (v) { return !host || Math.abs(G.dot(v, host.d)) < 0.5; })));
    pane.appendChild(row('Stub out', lengthPicker(e.stub || 8, function (L, done) {
      e.stub = L; app.refresh(); if (done) app.snapshot();
    })));
    pane.appendChild(row('Label', textIn(e.tag, function (v, done) {
      e.tag = v; app.refresh(); if (done) app.snapshot();
    }, { ph: 'BLOWDOWN' })));
    pane.appendChild(h('p', { class: 'note', text:
      'Olets sit anywhere along the run. Press R to swing the branch to the next direction.' }));
  }

  function propsSupport(pane, pg, e) {
    var host = M.byId(pg, e.host);
    pane.appendChild(h('h4', { text: C.label(e.kind) }));
    fitColourRow(pane, e);
    var kinds = Object.keys(C.COMPONENTS).filter(function (k) { return C.COMPONENTS[k].support; })
      .map(function (k) { return { v: k, t: C.COMPONENTS[k].label }; });
    pane.appendChild(row('Type', sel(kinds, e.kind, function (v) {
      e.kind = v;
      /* Gravity decides which way it goes, so changing the type moves it. */
      e.d = C.comp(v).up ? [0, 0, 1] : [0, 0, -1];
      app.snapshot(); app.refresh(); props();
    })));
    pane.appendChild(row('Mark', textIn(e.tag, function (v, done) {
      e.tag = v; app.refresh(); if (done) app.snapshot();
    }, { ph: app.doc.settings.supportPrefix + '1' })));
    /* Which side the steel is. Gravity picks the default by type, but a
       shoe can sit on steel above a line in a rack and a hanger can be
       drawn off a floor-mounted frame, so the person placing it has the
       last word - and F flips it like a fitting. */
    var hung = e.d && e.d[2] > 0;
    pane.appendChild(row('Steel is', sel([
      { v: 'below', t: 'Below the pipe' }, { v: 'above', t: 'Above the pipe (hung)' }
    ], hung ? 'above' : 'below', function (v) {
      e.d = v === 'above' ? [0, 0, 1] : [0, 0, -1];
      app.snapshot(); app.refresh(); props();
    })));
    if (C.comp(e.kind).over) {
      pane.appendChild(h('p', { class: 'note', text:
        'A U-bolt loops over the pipe and bolts to the steel; the symbol draws the loop away from ' +
        'the steel side.' }));
    }
    pane.appendChild(row('Faces', sel(
      M.SUPPORT_FACES.map(function (f) {
        return { v: f, t: f === '' ? 'Not stated' : ({ N: 'North', S: 'South', E: 'East', W: 'West' })[f] };
      }), e.face || '', function (v) { e.face = v; app.snapshot(); app.refresh(); })));
    pane.appendChild(h('p', { class: 'note', text:
      'Which way the support faces, written beside the mark. Left blank it prints nothing - ' +
      'blank is nobody having said, which is not the same as facing north.' }));
    pane.appendChild(row('On line', h('span', { class: 'muted', text: host ? (host.tag || host.size + '" run') : 'no host' })));

    var sl = h('input', { type: 'range', min: 0, max: 1, step: 0.002, value: e.t });
    sl.addEventListener('input', function () { e.t = parseFloat(sl.value); app.refresh(); propsSupportReadout(e, host); });
    sl.addEventListener('change', function () { app.snapshot(); });
    pane.appendChild(row('Position', sl));
    pane.appendChild(row('From run start', lengthPicker(host ? e.t * host.len : 0, function (L, done) {
      if (!host || !host.len) return;
      e.t = Math.max(0, Math.min(1, L / host.len));
      app.refresh(); if (done) { app.snapshot(); props(); }
    })));
    var ev = M.supportElevs(app.doc, pg, e);
    pane.appendChild(h('h4', { text: 'Elevation' }));
    pane.appendChild(row(ev.up ? 'Attach EL' : 'TOS EL', lengthPicker(ev.steel, function (L, done) {
      e.tos = L; app.refresh(); if (done) { app.snapshot(); props(); }
    })));
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Back to the type default', function () {
        e.tos = null; e.hgt = null; app.snapshot(); app.refresh(); props();
      })
    ]));
    pane.appendChild(row('Note', textIn(e.note, function (v, done) {
      e.note = v; if (done) app.snapshot();
    }, { ph: 'field weld to existing steel' })));

    var read = h('p', { class: 'note' });
    pane.appendChild(read);
    e.__read = read;
    propsSupportReadout(e, host);
  }

  function propsSupportReadout(e, host) {
    if (!e.__read) return;
    var pg = app.page(), ev = M.supportElevs(app.doc, pg, e);
    e.__read.innerHTML =
      (host ? 'At <b>' + G.feetInches(e.t * host.len) + '</b> from the start of the run.<br><br>' : '') +
      'Pipe centerline <b>EL ' + G.feetInches(ev.cl) + '</b><br>' +
      (ev.up ? 'Top of pipe <b>EL ' + G.feetInches(ev.top) + '</b><br>'
             : 'Bottom of pipe <b>EL ' + G.feetInches(ev.bop) + '</b><br>') +
      (ev.up ? 'Hung from <b>EL ' + G.feetInches(ev.steel) + '</b>, rod <b>' + G.feetInches(ev.height) + '</b><br>'
             : 'Steel at <b>EL ' + G.feetInches(ev.steel) + '</b>, support <b>' + G.feetInches(ev.height) + '</b> tall<br>') +
      '<br>Set the steel and the height follows &mdash; the structural drawing gives you one and the shop makes the other.' +
      (app.doc.settings.datum || app.doc.settings.fieldIso ? '' : '<br><br><b>Model zero is at elevation zero.</b> Set the datum in ' +
        'Setup or these are offsets, not elevations.');
  }

  var CALL_LABEL = { weld: 'Weld callout', material: 'Material callout', flange: 'Flange callout' };

  /* A plain field on the callout that is in the register but not on the
     sheet. The sheet carries the number; the register carries what happened
     to it - who welded it, when, what the film said - and that belongs in a
     table, not in a bubble that has to stay readable at 1/4" scale. */
  function regField(pane, e, key, label, ph) {
    pane.appendChild(row(label, textIn(e[key], function (v, done) {
      e[key] = v; if (done) app.snapshot();
    }, { ph: ph || '' })));
  }

  /* ---- an item balloon: which BOM lines it points at ---- */
  function propsItem(pane, pg, e) {
    var I = A.Bom.itemIndex(app.doc, app.doc.current);
    var k = e.key || '', nums = [];
    if (k.indexOf('jt:') === 0) {
      nums = (I.byJoint[k] || []).slice();
      k.slice(3).split(/[+:]/).forEach(function (id) { (I.byEl[id] || []).forEach(function (n) {
        var row = I.rows[n - 1];
        if (row && A.Catalog.comp(row.kind).group === 'Flange' && nums.indexOf(n) < 0) nums.push(n);
      }); });
    } else if (k.indexOf('it:') === 0) nums = I.byEl[k.slice(3)] || [];
    else if (k.indexOf('pp:') === 0) nums = I.byPipe[k.slice(3)] || [];
    nums.sort(function (a, b) { return a - b; });
    pane.appendChild(h('h3', { text: k.indexOf('jt:') === 0 ? 'Bolted joint - item balloons' : 'Item balloon' }));
    var t = h('table', { class: 'bomtbl' });
    t.appendChild(h('thead', {}, [h('tr', {}, ['Item', 'Qty', 'Description'].map(function (x) { return h('th', { text: x }); }))]));
    var tb = h('tbody');
    nums.forEach(function (n) {
      var r = I.rows[n - 1]; if (!r) return;
      tb.appendChild(h('tr', {}, [h('td', { class: 'num', text: String(n) }), h('td', { class: 'num', text: r.qtyText + ' ' + r.unit }), h('td', { text: r.desc })]));
    });
    t.appendChild(tb); pane.appendChild(t);
    pane.appendChild(h('p', { class: 'note', text: 'The numbers are the BOM\u2019s and follow it - add or remove a line and every balloon renumbers. ' +
      'Drag the balloon clear; the arrow stays on the item. Qty is the whole BOM line, not just this one.' }));
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Remove this balloon', function () { M.remove(pg, e.id); app.clearSelection(); app.snapshot(); app.refresh(); }, 'danger'),
      btn('Put every balloon back', function () { var r = M.resetItems(app.doc, pg); app.clearSelection(); app.snapshot(); app.refresh(); app.setStatus(r.added + ' item balloons placed afresh.'); })
    ]));
  }

  /* NDE methods as toggles in their own colours: the button IS the triangle
     it will draw, so nobody has to look up which colour means what. */
  function toggleNde(e, code) {
    var l = (e.ndeDone || []).slice(), i = l.indexOf(code);
    if (i >= 0) l.splice(i, 1); else l.push(code);
    if (l.length) e.ndeDone = l; else delete e.ndeDone;
  }
  function ndeChips(e, after) {
    var wrap = h('div', { class: 'dirs isk-nde-chips' });
    var procs = M.ndeProcs(app.doc).slice();
    (e.ndeDone || []).forEach(function (c) {
      if (!procs.some(function (p) { return String(p.code).toUpperCase() === String(c).toUpperCase(); })) procs.push({ code: c, color: '#78909c' });
    });
    procs.forEach(function (p) {
      var code = String(p.code).toUpperCase();
      var on = (e.ndeDone || []).indexOf(code) >= 0;
      wrap.appendChild(h('button', {
        class: 'dirbtn' + (on ? ' active' : ''), title: (p.name || code) + (on ? ' - done (click to clear)' : ' - mark as done'),
        style: on ? 'background:' + p.color + ';border-color:' + p.color + ';color:' + A.Callouts.inkOn(p.color) + ';'
                  : 'border-color:' + p.color + ';color:' + p.color + ';',
        text: '\u25b2 ' + code,
        onclick: function () { toggleNde(e, code); app.snapshot(); app.refresh(); (after || props)(); }
      }));
    });
    return wrap;
  }

  /* ---- the project the drawing belongs to (see A.Project in bom.js) ----
     Everything below reads app.project, which only a host sets. Standalone
     it is null and each helper adds nothing. */
  function projWps() {
    var P = app.project, seen = {}, out = [];
    function add(no, t) { no = String(no || '').trim(); if (!no || seen[no.toUpperCase()]) return; seen[no.toUpperCase()] = 1; out.push({ no: no, t: t || '' }); }
    if (P) P.wps.forEach(function (w) { add(w.no, [w.title, w.rev ? 'rev ' + w.rev : ''].filter(Boolean).join(' - ')); });
    A.WeldLog.qual(app.doc).wps.forEach(function (w) { add(w.no, w.process || ''); });
    return out;
  }
  /* WPS numbers the welds on the drawing name, in drawing order. */
  function wpsOnWelds() {
    var seen = {}, out = [];
    app.doc.pages.forEach(function (pg) { pg.elements.forEach(function (e) {
      if (e.k !== 'call' || (e.kind || 'weld') !== 'weld') return;
      var w = e.wps || ((A.WeldLog.context(app.doc, pg, e).spec || {}).wps) || '';
      String(w).split(/[,;]+/).forEach(function (x) { x = x.trim(); if (x && !seen[x.toUpperCase()]) { seen[x.toUpperCase()] = 1; out.push(x); } });
    }); });
    return out;
  }
  function wpsField(pane, m) {
    var list = projWps();
    var inp = textIn(m.wps, function (v, done) { m.wps = v; app.refresh(); if (done) app.snapshot(); }, { ph: list.length ? list[0].no : 'WPS-101' });
    if (list.length) {
      pane.appendChild(h('datalist', { id: 'isk-proj-wps' }, list.map(function (w) { return h('option', { value: w.no, label: w.t }); })));
      inp.setAttribute('list', 'isk-proj-wps'); inp.setAttribute('autocomplete', 'off');
    }
    pane.appendChild(row('WPS', inp));
    var onW = wpsOnWelds();
    var notes = [];
    if (onW.length) notes.push(btn('Use the welds\u2019 WPS (' + onW.join(', ') + ')', function () { m.wps = onW.join(', '); app.snapshot(); app.refresh(); setup(); }));
    if (notes.length) pane.appendChild(h('div', { class: 'rowflex' }, notes));
    var P = app.project;
    if (P && m.wps) {
      var miss = String(m.wps).split(/[,;]+/).map(function (x) { return x.trim(); }).filter(function (x) {
        return x && !list.some(function (w) { return w.no.toUpperCase() === x.toUpperCase(); });
      });
      if (miss.length && P.wps.length) pane.appendChild(h('p', { class: 'note warn', text: 'Not in the project\u2019s procedures: ' + miss.join(', ') + '.' }));
    }
  }
  /* One line about the welder behind a stencil - in Properties only. Names
     stay off the sheet: the stencil is the record on the steel, and a sheet
     carrying names next to every bubble is a sheet nobody can read. */
  function welderNote(pane, stencil) {
    var P = app.project, w = A.Project.welder(P, stencil);
    if (!w) return;
    var bad = /laps|remov|expired|suspend/i.test(w.status || '');
    pane.appendChild(h('p', { class: 'note' + (bad ? ' warn' : '') }, [
      h('b', { text: w.name || w.stencil }),
      [w.process, w.status, w.continuity ? 'continuity ' + w.continuity : '', w.expires ? 'expires ' + w.expires : ''].filter(Boolean).length
        ? ' \u00b7 ' + [w.process, w.status, w.continuity ? 'continuity ' + w.continuity : '', w.expires ? 'expires ' + w.expires : ''].filter(Boolean).join(' \u00b7 ') : '',
      bad ? ' - check this welder\u2019s qualification before accepting the weld.' : ''
    ]));
  }
  /* The heat number box, offered from the project's Materials / MTR register,
     with what the register says about that heat under it. */
  function heatInput(e, onDone) {
    var P = app.project;
    var inp = textIn(e.text2, function (v, done) {
      e.text2 = v; app.refresh();
      if (done) {
        var hr = A.Project.heat(P, v);
        if (hr && e.kind === 'material' && !String(e.desc || '').trim() && hr.desc) e.desc = hr.desc;
        app.snapshot(); (onDone || props)();
      }
    }, { ph: P && P.heats.length ? 'pick a heat from the MTR register' : 'heat number from the MTR' });
    if (P && P.heats.length) {
      inp.setAttribute('list', 'isk-proj-heats'); inp.setAttribute('autocomplete', 'off');
    }
    return inp;
  }
  function heatList() {
    var P = app.project;
    if (!P || !P.heats.length) return null;
    return h('datalist', { id: 'isk-proj-heats' }, P.heats.map(function (x) {
      return h('option', { value: x.heat, label: [x.desc, x.spec, x.size].filter(Boolean).join(' - ') });
    }));
  }
  function mtrBadge(x) {
    /* A register that does not track a field (one with no "verified"
       box) leaves it out, rather than having it reported as "not". */
    return [x.mtrNo ? 'MTR ' + x.mtrNo : 'no MTR no.',
            x.received == null ? '' : (x.received ? 'MTR on file \u2713' : 'MTR not received'),
            x.verified == null ? '' : (x.verified ? 'verified \u2713' : 'not verified')].filter(Boolean).join(' \u00b7 ');
  }
  function heatNote(pane, heat) {
    var P = app.project;
    if (!P || !P.heats.length || !String(heat || '').trim()) return;
    var x = A.Project.heat(P, heat);
    if (!x) {
      pane.appendChild(h('p', { class: 'note warn' }, ['Heat ', h('b', { text: String(heat).trim() }),
        ' is not in the project\u2019s Materials / MTR register. Recorded as entered - add it to the register with its MTR, or correct the number.']));
      return;
    }
    pane.appendChild(h('p', { class: 'note' + (x.received ? '' : ' warn') }, [
      h('b', { text: x.heat }), ' ' + [x.desc, x.spec, x.size, x.form].filter(Boolean).join(' \u00b7 '),
      h('br'), mtrBadge(x) + (x.status ? ' \u00b7 ' + x.status : '')]));
    if (P.open && x.file) pane.appendChild(h('div', { class: 'rowflex' }, [btn('Open the MTR', function () { P.open('mtr', x); })]));
  }

  /* ---- the NDE report behind a triangle ----
     Right-click a triangle (or the bubble > NDE reports). Shown here, in the
     program, from the project's NDE records; the file opens in the host. */
  function ndeReportDialog(e, method) {
    var P = app.project, code = String(method || '').toUpperCase();
    var proc = M.ndeProc(app.doc, code) || { code: code, color: '#78909c' };
    var found = A.Project.ndeFor(P, e, code);
    var rows = [];
    function kv(k, v) { if (v != null && String(v).trim()) rows.push(h('tr', {}, [h('td', { class: 'muted', style: 'padding:2px 12px 2px 0;white-space:nowrap;vertical-align:top', text: k }), h('td', { style: 'padding:2px 0', text: String(v) })])); }
    var body = [h('h3', {}, [h('span', { style: 'display:inline-block;width:0;height:0;border-left:9px solid transparent;border-right:9px solid transparent;border-bottom:15px solid ' + proc.color + ';margin-right:8px;vertical-align:-1px' }),
                             code + ' - weld ' + (e.text || '?')])];
    var r = found.reports[0];
    if (r) {
      kv('Report', r.no); kv('Method', r.method || code); kv('Date', r.date); kv('Result', r.result); kv('Technician', r.tech); kv('Welds on the report', r.welds);
      (r.fields || []).forEach(function (f) { kv(f[0], f[1]); });
      body.push(h('table', { style: 'border-collapse:collapse;font-size:13px;margin:6px 0 4px' }, rows));
      if (found.reports.length > 1) body.push(h('p', { class: 'note', text: found.reports.length + ' reports match; showing ' + r.no + '. Others: ' + found.reports.slice(1).map(function (x) { return x.no; }).join(', ') + '.' }));
    } else {
      kv('Report no.', found.ref || e.nde || ''); kv('Result on the bubble', e.result);
      if (rows.length) body.push(h('table', { style: 'border-collapse:collapse;font-size:13px;margin:6px 0 4px' }, rows));
      body.push(h('p', { class: 'note' + (P ? ' warn' : ''), text: !P
        ? 'Open this drawing from the project it belongs to, to see the NDE report itself; standalone the drawing only knows the number.'
        : (found.ref ? 'No NDE record numbered ' + found.ref + ' in this project.' : 'No ' + code + ' report in this project lists weld ' + (e.text || '') + '.') +
          ' Type the report number below to tie this triangle to it.' }));
    }
    var refIn = h('input', { value: (e.ndeRpt && e.ndeRpt[code]) || '', placeholder: r ? r.no : 'RT-0412', style: 'width:160px' });
    if (P && P.nde.length) {
      body.push(h('datalist', { id: 'isk-proj-nde' }, P.nde.filter(function (x) { return !x.method || x.method === code; }).map(function (x) {
        return h('option', { value: x.no, label: [x.method, x.date, x.result].filter(Boolean).join(' - ') });
      })));
      refIn.setAttribute('list', 'isk-proj-nde');
    }
    body.push(row('Report for this triangle', refIn));
    var btns = [btn('Save', function () {
      var v = refIn.value.trim();
      e.ndeRpt = e.ndeRpt || {};
      if (v) e.ndeRpt[code] = v; else delete e.ndeRpt[code];
      if (!Object.keys(e.ndeRpt).length) delete e.ndeRpt;
      app.snapshot(); closeModal('isk-ndeview'); props(); ndeReportDialog(e, code);
    }, 'primary')];
    if (r && P && P.open && r.file) btns.unshift(btn('Open the report file', function () { P.open('nde', r); }));
    btns.push(btn('Close', function () { closeModal('isk-ndeview'); }));
    body.push(h('div', { class: 'rowflex wizbtns' }, btns));
    modal('isk-ndeview', 'offset', body);
  }
  function ndeReportMenu(e) {
    var done = (e.ndeDone || []);
    if (!done.length) return null;
    return { label: 'NDE reports', icon: 'weld', sub: done.map(function (c) {
      var f = A.Project.ndeFor(app.project, e, c);
      return { label: '\u25b2 ' + c + (f.ref ? ' - ' + f.ref : ''), run: function () { ndeReportDialog(e, c); } };
    }) };
  }

  function propsCall(pane, pg, e) {
    pane.appendChild(h('h4', { text: CALL_LABEL[e.kind] || 'Callout' }));
    pane.appendChild(row('Type', sel([
      { v: 'weld', t: 'Weld (red circle)' }, { v: 'material', t: 'Material (blue circle)' },
      { v: 'flange', t: 'Flange (green hexagon)' }
    ], e.kind, function (v) {
      e.kind = v; app.snapshot(); app.refresh(); props();
    })));
    pane.appendChild(row(e.kind === 'weld' ? 'Weld no.' : e.kind === 'flange' ? 'Flange no.' : 'Mark',
      textIn(e.text, function (v, done) {
        e.text = v; app.refresh(); if (done) app.snapshot();
      })));
    if (e.kind === 'flange') {
      pane.appendChild(row('Second line', textIn(e.text2, function (v, done) {
        e.text2 = v; app.refresh(); if (done) app.snapshot();
      }, { ph: 'rating or gasket' })));
    } else {
      var hl = heatList(); if (hl) pane.appendChild(hl);
      pane.appendChild(row(e.kind === 'material' ? 'Heat no.' : 'Heat (2nd line)', heatInput(e)));
      heatNote(pane, e.text2);
    }
    pane.appendChild(check('Split the ' + (e.kind === 'flange' ? 'hexagon' : 'circle'), e.split, function (v) {
      e.split = v; app.snapshot(); app.refresh();
    }));

    /* ---- the welder's stencil ----
       Weld bubbles only. A heat number has no welder, and a stencil box beside
       a blue circle is one somebody scanning the sheet would read as a weld. */
    if (e.kind === 'weld') {
      /* Whatever the host handed over. Standalone there is no register to
         check against, so the box is plain text and says nothing about it -
         which is correct, not a degraded mode. */
      var known = (app.welders || []).filter(Boolean);
      (A.WeldLog ? A.WeldLog.qual(app.doc).welders : []).forEach(function (w) {
        var st0 = String(w.stencil || '').trim(); if (st0 && known.indexOf(st0) < 0) known.push(st0);
      });
      var stIn = textIn(e.stencil, function (v, done) {
        e.stencil = v; app.refresh(); if (done) { app.snapshot(); props(); }
      }, { ph: known.length ? known[0] : 'the stencil, e.g. JH-7' });

      if (known.length) {
        var dl = h('datalist', { id: 'isk-welder-stencils' },
                   known.map(function (s) { return h('option', { value: s }); }));
        stIn.setAttribute('list', 'isk-welder-stencils');
        stIn.setAttribute('autocomplete', 'off');
        pane.appendChild(dl);
      }
      pane.appendChild(row('Welder stencil', stIn));
      welderNote(pane, e.stencil);

      /* Said HERE, not on the sheet. A drawing that decorates itself with its
         own QA warnings is one nobody can issue - the properties pane is where
         the question belongs. Same rule the revision triangle already follows
         when it points at a rev the block does not list.

         Matched EXACTLY, because the host checks it exactly and two surfaces
         disagreeing about one stencil is worse than either answer. A stencil is
         an identifier: if the register says JH-7 and the sheet says jh-7, every
         text match downstream disagrees. A near miss gets its own sentence -
         "no welder on file carries jh-7" is a confusing thing to read with JH-7
         sitting in the register two feet away. */
      var typed = String(e.stencil || '').trim();
      if (typed && known.length && known.indexOf(typed) < 0) {
        var near = null;
        for (var i = 0; i < known.length; i++) {
          if (known[i].toLowerCase() === typed.toLowerCase()) { near = known[i]; break; }
        }
        pane.appendChild(h('p', { class: 'note warn' }, near ? [
          'The register records this welder as ',
          h('b', { text: near }),
          ', not ' + typed + '. Two spellings of one stencil is two records that will not tie together.'
        ] : [
          'No welder on file carries the stencil ',
          h('b', { text: typed }),
          '. Recorded as entered rather than refused — if the steel says one thing and the ' +
          'file says another, losing the entry would lose the finding. It is listed on the ' +
          'item as a traceability gap.'
        ]));
      }
    }

    /* ---- the register ----
       Everything below is kept with the callout and listed on the Register
       tab; none of it is drawn on the sheet. */
    pane.appendChild(h('h4', { text: 'In the register' }));
    if (e.kind === 'weld') {
      var Qw = A.WeldLog.qual(app.doc), ctxW = A.WeldLog.context(app.doc, pg, e);
      var spW = ctxW.spec && ctxW.spec.wps;
      var wpsOpts = projWps();
      if (e.wps && !wpsOpts.some(function (w) { return w.no === e.wps; })) wpsOpts.push({ no: e.wps, t: 'not in the project' });
      pane.appendChild(row('WPS', sel([{ v: '', t: spW ? 'From the spec: ' + spW : '-' }].concat(wpsOpts.map(function (w) { return { v: w.no, t: w.no + (w.t ? ' - ' + w.t : '') }; })),
        e.wps || '', function (v) { if (v) e.wps = v; else delete e.wps; app.snapshot(); props(); })));
      regField(pane, e, 'date', 'Date welded', new Date().toISOString().slice(0, 10));
      regField(pane, e, 'nde', 'X-ray / NDE no.', 'RT-0412');
      regField(pane, e, 'result', 'Result', 'ACC / REJ / REPAIRED');
      pane.appendChild(row('NDE complete', ndeChips(e)));
      if ((e.ndeDone || []).length) pane.appendChild(row('NDE reports', h('div', { class: 'rowflex', style: 'margin:0' }, e.ndeDone.map(function (c) {
        var f = A.Project.ndeFor(app.project, e, c);
        return btn('\u25b2 ' + c + (f.ref ? ' ' + f.ref : ''), function () { ndeReportDialog(e, c); });
      }))));
      var lg = A.Project.log(app.project, e.text);
      if (lg) pane.appendChild(h('p', { class: 'note', text: 'In the weld log' + (lg.status ? ': ' + lg.status : '') + '. NDE results and the result come from the log each time the drawing opens.' }));
      pane.appendChild(h('p', { class: 'note', text:
        'Tick each method performed and accepted - a triangle in that method\u2019s colour goes beside the bubble. ' +
        'Colours are set once for the job in Setup \u203a Callouts.' }));
    } else if (e.kind === 'flange') {
      regField(pane, e, 'bolts', 'Bolts', '8 x 3/4" B7');
      regField(pane, e, 'torqueSpec', 'Torque required', '150 ft-lb');
      regField(pane, e, 'torque', 'Torque achieved', '150 ft-lb');
      regField(pane, e, 'wrench', 'Wrench no. / cal.', 'TW-04, cal 2026-08');
      regField(pane, e, 'by', 'Bolted up by', 'stencil or name');
      regField(pane, e, 'date', 'Date', new Date().toISOString().slice(0, 10));
      regField(pane, e, 'note', 'Note', 'gasket, lubricant, witness');
    } else {
      regField(pane, e, 'desc', 'Description', 'A106-B 6" SCH 40');
    }
    regField(pane, e, 'remark', 'Remark', '');
    if (e.kind === 'weld') {
      var issues = A.WeldLog.check(app.doc, { el: e, pg: pg, ctx: A.WeldLog.context(app.doc, pg, e) });
      issues.forEach(function (x) { pane.appendChild(h('p', { class: 'note ' + (x.level === 'err' ? 'warn' : ''), text: (x.level === 'err' ? 'Not covered: ' : 'Check: ') + x.text })); });
      pane.appendChild(h('div', { class: 'rowflex' }, [btn('Open the weld log', function () { app.openWeldLog('welds'); })]));
    }

    pane.appendChild(check('Mark it in (filled)', e.fill, function (v) {
      e.fill = v; app.snapshot(); app.refresh();
    }));
    var sl = h('input', { type: 'range', min: 12, max: 60, step: 1, value: e.r });
    sl.addEventListener('input', function () { e.r = parseFloat(sl.value); app.refresh(); });
    sl.addEventListener('change', function () { app.snapshot(); });
    pane.appendChild(row('Size', sl));
    pane.appendChild(h('p', { class: 'note', html:
      'Drag the circle to move it. The orange square on the arrow point drags too &mdash; put it back on the ' +
      'weld it should be aiming at. Double-click the bubble to retype the number. <b>F</b> fills or clears it.<br><br>' +
      'The stencil box drags on its own, like every other placed label &mdash; the weld it belongs to does not ' +
      'move with it, and the stub stretches to follow.<br><br>' +
      'This works with the Weld and Material tools still selected &mdash; clicking a bubble that is already ' +
      'there picks it up rather than starting another one.' }));
  }

  /* ---- Setup: the job's NDE methods and their colours ----
     Copied into the drawing on the first edit, so the defaults can move in a
     later version without repainting a drawing somebody already issued. */
  function ndeColourEditor() {
    var st = app.doc.settings;
    var box = h('div', { class: 'isk-nde-colours' });
    function own() {
      if (!st.ndeProcs || !st.ndeProcs.length) st.ndeProcs = JSON.parse(JSON.stringify(M.NDE_DEFAULTS));
      return st.ndeProcs;
    }
    box.appendChild(h('div', { class: 'muted', style: 'margin:6px 0 4px;font-size:11px', text: 'NDE triangle colours - one per method' }));
    M.ndeProcs(app.doc).forEach(function (p, i) {
      var col = h('input', { type: 'color', value: p.color, title: 'Colour for ' + p.code,
                            style: 'width:36px;min-width:36px;height:30px;padding:0 2px;flex:none;cursor:pointer' });
      col.addEventListener('input', function () { own()[i].color = col.value; app.refresh(); });
      col.addEventListener('change', function () { app.snapshot(); });
      var code = textIn(p.code, function (v, done) {
        var c = String(v || '').trim().toUpperCase(); if (!c) return;
        var list = own(), was = String(list[i].code).toUpperCase();
        list[i].code = c;
        /* Renaming a method renames it on every weld, or the triangles go grey. */
        if (done && was !== c) app.doc.pages.forEach(function (pg) { pg.elements.forEach(function (e) {
          if (e.ndeDone) e.ndeDone = e.ndeDone.map(function (x) { return String(x).toUpperCase() === was ? c : x; });
        }); });
        app.refresh(); if (done) { app.snapshot(); setup(); }
      }, { ph: 'RT' });
      code.style.width = '64px';
      var name = textIn(p.name || '', function (v, done) { own()[i].name = v; app.refresh(); if (done) app.snapshot(); }, { ph: 'description' });
      box.appendChild(h('div', { class: 'rowflex', style: 'margin:2px 0;align-items:center;flex-wrap:nowrap' }, [
        col, code, name,
        btn('\u2715', function () { own().splice(i, 1); app.snapshot(); app.refresh(); setup(); }, 'danger')
      ]));
    });
    box.appendChild(h('div', { class: 'rowflex' }, [
      btn('Add a method', function () { own().push({ code: 'NEW', name: '', color: '#607d8b' }); app.snapshot(); setup(); }),
      btn('Reset colours', function () { delete st.ndeProcs; app.snapshot(); app.refresh(); setup(); })
    ]));
    return box;
  }

  /* Pipe colour swatches. The first is "ink", drawn as the sheet's line
     colour, so the choice reads as "back to normal" rather than "black". */
  function pipeSwatches(current, onPick) {
    var wrap = h('div', { class: 'dirs' });
    M.PIPE_COLORS.forEach(function (c) {
      var on = String(current || '').toLowerCase() === c.v.toLowerCase();
      wrap.appendChild(h('button', {
        class: 'dirbtn' + (on ? ' active' : ''), title: c.t,
        style: c.v ? 'background:' + c.v + ';color:#fff;' : '',
        text: c.v ? c.t.slice(0, 1) : 'Ink',
        onclick: function () { onPick(c.v); }
      }));
    });
    return wrap;
  }

  /* Fitting colours: the pipe colours plus "Pipe" - the colour of the run it
     sits on, which follows the run when the run is recoloured. */
  function fitSwatches(current, onPick) {
    var wrap = pipeSwatches(current === 'pipe' ? null : current, onPick);
    if (current === 'pipe') wrap.querySelectorAll('.dirbtn').forEach(function (b) { b.classList.remove('active'); });
    wrap.insertBefore(h('button', {
      class: 'dirbtn' + (current === 'pipe' ? ' active' : ''), title: 'Same colour as the pipe it is on',
      text: 'Pipe', onclick: function () { onPick('pipe'); }
    }), wrap.firstChild);
    return wrap;
  }
  function fitColourRow(pane, e) {
    pane.appendChild(row('Colour', fitSwatches(e.color || '', function (v) {
      if (v) e.color = v; else delete e.color;
      app.snapshot(); app.refresh(); props();
    })));
  }
  function fitColourSub(current, apply) {
    return [{ label: 'Same as the pipe', on: current === 'pipe', run: function () { apply('pipe'); } }].concat(colourSub(current === 'pipe' ? null : current, apply));
  }

  /* One row of swatches, reused by the properties pane and by Setup. */
  function hlSwatches(current, onPick) {
    var wrap = h('div', { class: 'dirs' });
    M.HL_COLORS.forEach(function (c) {
      var b = h('button', {
        class: 'dirbtn' + (String(current).toLowerCase() === c.v.toLowerCase() ? ' active' : ''),
        title: c.t, style: 'background:' + c.v + ';color:#12161a;',
        text: c.t.slice(0, 1),
        onclick: function () { onPick(c.v); }
      });
      wrap.appendChild(b);
    });
    return wrap;
  }

  /* ---- calibrating an imported print ----
     The Calibrate tool (I) ends here: it has the two points of a reference
     on the sheet, and asks what that reference really measures. */
  function calDoneMsg(pg) {
    return 'Calibrated: this print reads ' + M.calText(pg) + '.' +
      (pg.calDraw ? ' New pipe on this sheet draws at that scale - type 20-0 and the leg is 20\' on the print.' : ' Measurements read at it; drawing scale unchanged.');
  }
  function calDialog(a, b) {
    var pg = app.page();
    var drawToo = pg.calDraw != null ? !!pg.calDraw : !!pg.underlay;
    var inp = h('input', { placeholder: "e.g. 20-0, 20'-6\" or 246", autocomplete: 'off', spellcheck: 'false', style: 'width:160px' });
    var out = h('div', { class: 'note', style: 'margin-top:8px;min-height:2.6em' });
    var d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    function upd() {
      var v = A.Tools.parseLength(inp.value.trim());
      if (!inp.value.trim()) { out.textContent = 'Type the length that line really is - the dimension printed on that leg.'; return; }
      if (!(v > 0)) { out.textContent = 'That does not read as a length. Try 20-0, 20\'-6" or 246 (inches).'; return; }
      out.textContent = 'The print\u2019s scale will be 1" = ' + G.feetInches(v / d * 100) + '.';
    }
    function done() {
      var v = A.Tools.parseLength(inp.value.trim());
      if (!M.calibrate(pg, a, b, v, drawToo)) { upd(); inp.focus(); return; }
      closeModal('isk-cal');
      app.snapshot(); app.refresh(); refreshActivePane();
      app.setTool(pg.calDraw ? 'pipe' : 'select');
      toast(calDoneMsg(pg), 'ok', 6000);
      app.setStatus(calDoneMsg(pg));
    }
    var wrap = modal('isk-cal', 'offset', [
      h('h3', { text: 'Calibrate this sheet' }),
      h('p', { class: 'note', style: 'margin:0', text:
        'What is the real length of the line you just picked? Use a leg that runs on an iso axis or plumb and has its dimension printed - ' +
        'isos are often not to scale, so pick one near where the redline goes.' + (pg.cal ? ' This replaces the sheet\u2019s calibration of ' + M.calText(pg) + '.' : '') }),
      h('div', { style: 'margin-top:10px' }, [row('Real length', inp)]),
      check('Draw new pipe on this sheet at the print\u2019s scale', drawToo, function (v) { drawToo = v; }),
      out,
      h('div', { class: 'rowflex wizbtns' }, [btn('Calibrate', done, 'primary'), btn('Cancel', function () { closeModal('isk-cal'); })])
    ]);
    wrap._isk_onclose = function () { if (A.Tools.clearOverlay) A.Tools.clearOverlay(); };
    inp.addEventListener('input', upd);
    wrap.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); done(); } });
    upd();
    setTimeout(function () { inp.focus(); }, 0);
  }

  function propsMeas(pane, pg, e) {
    pane.appendChild(h('h4', { text: 'Measurement' }));
    var len = M.measLen(pg, e);
    pane.appendChild(h('p', { html: '<b style="font-size:18px">' + G.feetInches(len) + '</b> <span class="muted">' +
      (pg.cal ? 'at this sheet\u2019s calibration' : 'at the drawing scale (' + (pg.scale ? '1" = ' + G.feetInches(1 / pg.scale * 100) : '') + ')') + '</span>' }));
    pane.appendChild(h('h4', { text: 'Calibrate this sheet' }));
    pane.appendChild(h('p', { class: 'note', text: 'On an imported print the drawing scale is unknown. Measure something whose real length you know - a dimensioned run, a column spacing - and type that length here. Every measurement on this sheet then reads at the print\u2019s scale.' }));
    var inp = h('input', { placeholder: 'e.g. 20-0 or 240', value: '' });
    pane.appendChild(row('Real length', inp));
    var drawToo = pg.calDraw != null ? !!pg.calDraw : !!pg.underlay;
    pane.appendChild(check('Draw new pipe on this sheet at the print\u2019s scale', drawToo, function (v) { drawToo = v; }));
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Calibrate', function () {
        var v = A.Tools.parseLength(inp.value);
        var q = e.pts;
        if (!M.calibrate(pg, q[0], q[1], v, drawToo)) { toast('Type the real length - 20-0, 20\'-6", or inches.', 'warn'); return; }
        app.snapshot(); app.refresh(); props();
        toast(calDoneMsg(pg), 'ok', 5000);
      }, 'primary'),
      pg.cal ? btn('Clear calibration', function () { M.clearCal(pg); app.snapshot(); app.refresh(); props(); }) : null
    ]));
  }
  /* ---- any mark-up as a punch item ---- */
  function punchSection(pane, pg, e) {
    pane.appendChild(h('h4', { text: 'Punch item' + (e.punch ? ' P' + e.punch : '') }));
    pane.appendChild(row('Status', sel([{ v: '', t: 'Not a punch item' }, { v: 'open', t: 'Open' }, { v: 'closed', t: 'Closed' }], e.status || '', function (v) {
      app.setPunch(e, v); props();
    })));
    if (e.status) {
      var ta = h('textarea', { rows: 2, placeholder: 'What needs doing, or what was done' });
      ta.value = e.comment || '';
      ta.addEventListener('change', function () { if (ta.value.trim()) e.comment = ta.value.trim(); else delete e.comment; app.snapshot(); });
      pane.appendChild(row('Comment', ta));
    }
    var who = [e.author ? 'Raised by ' + e.author : 'Raised', e.at ? e.at : ''].filter(Boolean).join(' ');
    if (e.closedAt) who += ' \u00b7 closed ' + (e.closedBy ? 'by ' + e.closedBy + ' ' : '') + e.closedAt;
    if (e.from) who += ' \u00b7 merged from ' + e.from;
    if (e.at) pane.appendChild(h('p', { class: 'note', text: who + '.' }));
    var ph = h('div', { class: 'photos' });
    (e.photos || []).forEach(function (p, i) {
      var im = h('img', { src: p.src, title: (p.name || 'photo') + (p.at ? ' - ' + p.at : ''), onclick: function () { photoView(e, i); } });
      ph.appendChild(im);
    });
    pane.appendChild(ph);
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn((e.photos && e.photos.length ? 'Add photos' : 'Attach photos') + '\u2026', function () { app.addPhotos(e, function () { props(); }); }),
      btn('Mark-up list\u2026', function () { markups(); })
    ]));
  }
  function photoView(e, i) {
    var p = e.photos[i];
    if (!p) return;
    modal('isk-photo', 'wlog', [
      h('div', { style: 'display:flex;justify-content:space-between;align-items:center' }, [
        h('h3', { text: (p.name || 'Photo') + (p.at ? ' - ' + p.at : '') }),
        h('button', { class: 'btn sm quiet icon', onclick: function () { closeModal('isk-photo'); } }, [ico('x')])
      ]),
      h('img', { src: p.src, style: 'max-width:100%;max-height:70vh;display:block;margin:0 auto;border-radius:6px' }),
      h('div', { class: 'rowflex wizbtns' }, [
        i > 0 ? btn('\u2039 Previous', function () { photoView(e, i - 1); }) : null,
        i < e.photos.length - 1 ? btn('Next \u203a', function () { photoView(e, i + 1); }) : null,
        h('span', { style: 'flex:1' }),
        btn('Save a copy', function () { var a = document.createElement('a'); a.href = p.src; a.download = (p.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg'; document.body.appendChild(a); a.click(); a.remove(); }),
        btn('Remove photo', function () { e.photos.splice(i, 1); if (!e.photos.length) delete e.photos; app.snapshot(); app.refresh(); closeModal('isk-photo'); props(); }, 'danger')
      ])
    ]);
  }

  /* ---- publish: pick the sheets, then print or PDF them ---- */
  var pubSel = null;
  function publish() {
    var doc = app.doc, n = doc.pages.length;
    if (!pubSel || pubSel.n !== n) pubSel = { n: n, on: doc.pages.map(function () { return true; }) };
    var body = h('div', { class: 'wlbody' });
    function render() {
      clear(body);
      function setWhere(fn) { doc.pages.forEach(function (p, i) { pubSel.on[i] = !!fn(p, i); }); render(); }
      body.appendChild(h('div', { class: 'rowflex', style: 'flex-wrap:wrap' }, [
        btn('All', function () { setWhere(function () { return true; }); }),
        btn('None', function () { setWhere(function () { return false; }); }),
        btn('Drawings only', function () { setWhere(function (p) { return !p.map && !p.spool && !p.pkg && !p.index; }); }),
        btn('Weld / heat / flange maps', function () { setWhere(function (p) { return p.map; }); }),
        btn('Spool sheets', function () { setWhere(function (p) { return p.spool; }); }),
        btn('Test packages', function () { setWhere(function (p) { return p.pkg || (A.Pkg && A.Pkg.of(doc, p)); }); }),
        btn('This sheet', function () { setWhere(function (p, i) { return i === doc.current; }); })
      ]));
      var list = h('div', { class: 'speclist', style: 'grid-template-columns:repeat(auto-fill,minmax(240px,1fr));max-height:46vh;overflow:auto' });
      doc.pages.forEach(function (p, i) {
        var kind = p.index ? 'index' : p.pkg ? 'test package' : p.spool ? 'spool' : p.map ? 'map' : p.underlay ? 'print' : 'iso';
        list.appendChild(check((i + 1) + '  ' + p.name + '  \u00b7 ' + kind, pubSel.on[i], function (v) { pubSel.on[i] = v; render(); }));
      });
      body.appendChild(list);
      var idxs = []; pubSel.on.forEach(function (v, i) { if (v) idxs.push(i); });
      var hasIndex = doc.pages.some(function (p) { return p.index; });
      body.appendChild(h('div', { class: 'rowflex wizbtns', style: 'align-items:center' }, [
        hasIndex ? null : btn('Add a drawing index sheet', function () { closeModal('isk-pub'); app.makeIndexSheet(); publish(); }),
        h('span', { class: 'muted', text: idxs.length + ' of ' + n + ' sheet' + (n === 1 ? '' : 's') }),
        h('span', { style: 'flex:1' }),
        btn('Print', function () { if (!idxs.length) return; closeModal('isk-pub'); app.publish(idxs, 'print'); }, idxs.length ? '' : 'disabled'),
        btn(app.exportPdf ? 'Export PDF' : 'Save PDF', function () { if (!idxs.length) return; closeModal('isk-pub'); app.publish(idxs, 'pdf'); }, 'primary'),
        btn('Email…', function () { if (!idxs.length) return; closeModal('isk-pub'); emailDialog(); })
      ]));
      if (!app.exportPdf) body.appendChild(h('p', { class: 'note', text: 'Save PDF draws each sheet at 200 dpi into one PDF you can save anywhere. For a vector PDF, choose Print and pick "Save as PDF" as the printer - 11 x 17 landscape, margins none.' }));
    }
    modal('isk-pub', 'wlog', [
      h('div', { style: 'display:flex;justify-content:space-between;align-items:center' }, [
        h('h3', { text: 'Publish sheets' }),
        h('button', { class: 'btn sm quiet icon', onclick: function () { closeModal('isk-pub'); } }, [ico('x')])
      ]), body
    ]);
    render();
  }

  /* ---- Download or email: one place for everything that leaves the program ---- */
  function pdfOut(idxs) { if (app.exportPdf) app.publish(idxs, 'pdf'); else app.savePdf(idxs); }
  function share() {
    var doc = app.doc, cur = doc.current, ext = app.drawingFileExt ? app.drawingFileExt() : '.json';
    function go(fn) { return function () { closeModal('isk-share'); fn(); }; }
    var body = h('div', { class: 'wlbody' }, [
      h('h4', { text: 'Save to your computer' }),
      h('p', { class: 'note', text: window.showSaveFilePicker && !app.isDesktop
        ? 'You pick the folder and the file name.' : 'Goes where your browser saves downloads, unless it asks you where.' }),
      h('div', { class: 'rowflex', style: 'flex-wrap:wrap' }, [
        btn('Drawing file (' + ext + ')', go(function () { app.saveToComputer(); }), 'primary'),
        btn('PDF - every sheet', go(function () { pdfOut(null); })),
        doc.pages.length > 1 ? btn('PDF - this sheet only', go(function () { pdfOut([cur]); })) : null,
        doc.pages.length > 1 ? btn('PDF - choose sheets…', go(function () { publish(); })) : null,
        app.exportWorkbook ? btn('Excel workbook', go(function () { app.exportWorkbook(); })) : null
      ]),
      h('p', { class: 'note', text: 'The drawing file (' + ext + ') re-opens in IsoSketch and keeps everything editable. The PDF is for Bluebeam, document control and anyone without IsoSketch.' }),
      h('h4', { text: 'Email' }),
      h('div', { class: 'rowflex', style: 'flex-wrap:wrap' }, [
        btn('Email this drawing…', go(function () { emailDialog(); }), 'primary'),
        app.libraryDialog ? btn('My drawings (library)…', go(function () { app.libraryDialog(); })) : null
      ])
    ]);
    modal('isk-share', 'wlog', [
      h('div', { style: 'display:flex;justify-content:space-between;align-items:center' }, [
        h('h3', { text: 'Download or email' }),
        h('button', { class: 'btn sm quiet icon', onclick: function () { closeModal('isk-share'); } }, [ico('x')])
      ]), body
    ]);
    var card = $('isk-share').querySelector('.modal'); if (card) card.style.width = 'min(720px, 96vw)';
  }

  /* ---- Email drawings ----
     opts.docs: [{ doc, name }] - defaults to the drawing on screen. The
     library passes several. A host with a mail server (the web app) provides
     app.sendEmail and the email goes straight out, reply-to the person;
     every host can also hand it to the person's own mail program. */
  var MAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
  var MAIL_LIMIT = 18 * 1024 * 1024;
  function mailRecent(add) {
    var k = 'isk-mail-recent', list = [];
    try { list = JSON.parse(localStorage.getItem(k) || '[]') || []; } catch (e) { list = []; }
    if (add) {
      add.forEach(function (a) { a = a.toLowerCase(); list = [a].concat(list.filter(function (x) { return x !== a; })); });
      list = list.slice(0, 25);
      try { localStorage.setItem(k, JSON.stringify(list)); } catch (e) {}
    }
    return list;
  }
  function emailDialog(opts) {
    opts = opts || {};
    var docs = opts.docs && opts.docs.length ? opts.docs
      : [{ doc: app.doc, name: (app.docTitle && app.docTitle()) || app.fileBase(app.doc) }];
    var single = docs.length === 1 && docs[0].doc === app.doc;
    var ext = app.drawingFileExt ? app.drawingFileExt() : '.json';
    var canSend = !!app.sendEmail;
    var nSheets = docs.reduce(function (s, d) { return s + ((d.doc.pages || []).length || 0); }, 0);
    /* About 2.5 MB a sheet sharp, under 1 MB smaller: past five sheets the
       sharp set would crowd an inbox, so smaller is the starting point. */
    var o = { to: '', ccMe: true, pdf: true, pdfWhich: 'all', quality: nSheets > 5 ? 'small' : 'best', file: false, bom: false };
    var names = docs.map(function (d) { return d.name; });
    var rev = single && M.currentRev ? M.currentRev(app.doc) : '';
    o.subject = docs.length === 1 ? names[0] + (rev ? ' - Rev ' + rev : '') : 'Drawings: ' + names.slice(0, 3).join(', ') + (names.length > 3 ? ' +' + (names.length - 3) + ' more' : '');
    o.message = (docs.length === 1 ? 'Attached is ' + names[0] + '.' : 'Attached are ' + docs.length + ' drawings:\n' + names.map(function (n) { return '  - ' + n; }).join('\n')) + '\n\n';
    var built = null, builtKey = null;
    var body = h('div', { class: 'wlbody' });
    var status = h('p', { class: 'note' });
    var dl = h('datalist', { id: 'isk-mail-list' }, mailRecent().map(function (a) { return h('option', { value: a }); }));

    function key() { return [o.pdf, o.pdfWhich, o.quality, o.file, o.bom].join('|'); }
    function recipients(str) { return String(str || '').split(/[\s,;]+/).filter(Boolean); }
    function attach() {
      if (built && builtKey === key()) return Promise.resolve(built);
      var out = [], chain = Promise.resolve(), i = 0;
      docs.forEach(function (d) {
        var base = app.fileBase(d.doc, d.name);
        if (o.pdf) chain = chain.then(function () {
          i++;
          var idxs = single && o.pdfWhich === 'current' ? [app.doc.current] : null;
          return app.pdfBlob(idxs, { doc: d.doc, quality: o.quality === 'small' ? 'small' : null, title: d.name,
            progress: function (a, b) { status.textContent = 'Making ' + (docs.length > 1 ? 'PDF ' + i + ' of ' + docs.length + ', ' : 'the PDF, ') + 'sheet ' + a + ' of ' + b + '…'; } })
            .then(function (b) { out.push({ name: base + '.pdf', type: 'application/pdf', blob: b }); });
        });
        if (o.file) out.push({ name: base + ext, type: 'application/json', blob: new Blob([JSON.stringify(d.doc, null, 1)], { type: 'application/json' }) });
        if (o.bom && A.Bom && A.Bom.toCsv) {
          try { out.push({ name: base + '-BOM.csv', type: 'text/csv', blob: new Blob([A.Bom.toCsv(d.doc, null)], { type: 'text/csv' }) }); } catch (e) {}
        }
      });
      return chain.then(function () {
        out.sort(function (a, b) { return (a.type === 'application/pdf' ? 0 : 1) - (b.type === 'application/pdf' ? 0 : 1); });
        built = out; builtKey = key();
        return out;
      });
    }
    function total(list) { return list.reduce(function (s, a) { return s + a.blob.size; }, 0); }
    function kb(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
    function payload(list) {
      var to = recipients(o.to);
      return { to: to, cc: [], ccMe: o.ccMe, subject: o.subject.trim() || names[0], message: o.message, attachments: list, fileName: docs.length === 1 ? names[0] : 'drawings' };
    }
    function busy(on) { body.querySelectorAll('button').forEach(function (b) { b.disabled = !!on; }); }

    function doSend() {
      var to = recipients(o.to), bad = to.filter(function (a) { return !MAIL_RE.test(a); });
      if (!to.length) { status.textContent = 'Put at least one email address in To.'; return; }
      if (bad.length) { status.textContent = 'Check ' + bad.join(', ') + ' - that is not an email address.'; return; }
      if (to.length > 10) { status.textContent = 'Ten addresses at most per email.'; return; }
      if (!o.pdf && !o.file && !o.bom) { status.textContent = 'Tick at least one attachment.'; return; }
      busy(true);
      attach().then(function (list) {
        var t = total(list);
        if (t > MAIL_LIMIT) {
          busy(false);
          status.textContent = 'The attachments come to ' + kb(t) + ' - over the 18 MB an email can carry. Choose "Smaller file", fewer drawings or "This sheet only", or use "Open in my mail program".';
          return;
        }
        status.textContent = 'Sending (' + kb(t) + ')…';
        return Promise.resolve(app.sendEmail(payload(list))).then(function (r) {
          busy(false);
          if (r && r.ok) {
            mailRecent(to);
            closeModal('isk-mail');
            toast('Emailed to ' + to.join(', ') + (r.message ? ' - ' + r.message : '.'), 'ok', 6000);
          } else status.textContent = (r && r.message) || 'Not sent. Try again, or use "Open in my mail program".';
        });
      }).catch(function (e) { busy(false); status.textContent = 'Not sent: ' + (e.message || e); });
    }
    function doDraft(btnEl) {
      if (!o.pdf && !o.file && !o.bom) { status.textContent = 'Tick at least one attachment.'; return; }
      var to = recipients(o.to).filter(function (a) { return MAIL_RE.test(a); });
      var ready = built && builtKey === key();
      if (!ready) {
        busy(true);
        attach().then(function (list) {
          busy(false);
          btnEl.textContent = 'Ready - open the email ›';
          status.textContent = 'Attachments ready (' + kb(total(list)) + '). Press "Ready - open the email".';
        }, function (e) { busy(false); status.textContent = 'Could not make the attachments: ' + (e.message || e); });
        return;
      }
      app.openEmailDraft(payload(built)).then(function (r) {
        if (!r) return;
        if (r.how === 'eml' && r.ok) {
          mailRecent(to);
          status.textContent = 'Saved an email draft (.eml). Open it - it opens in Outlook or Mail as a new message with the attachments in place, ready to send.';
        } else if (r.how === 'desktop' && r.ok) { mailRecent(to); closeModal('isk-mail'); toast('Opened a new email in your mail program.', 'ok'); }
        else if (r.how === 'share' && r.ok) { mailRecent(to); closeModal('isk-mail'); }
        else if (!r.cancelled && r.message) status.textContent = r.message;
      });
    }

    function render() {
      clear(body);
      var toIn = h('input', { value: o.to, placeholder: 'name@company.com, another@company.com', list: 'isk-mail-list', autocomplete: 'email', style: 'width:100%' });
      toIn.addEventListener('input', function () { o.to = toIn.value; });
      var subIn = h('input', { value: o.subject, style: 'width:100%', maxlength: '200' });
      subIn.addEventListener('input', function () { o.subject = subIn.value; });
      var msg = h('textarea', { rows: '5', style: 'width:100%;resize:vertical', maxlength: '4000' }); msg.value = o.message;
      msg.addEventListener('input', function () { o.message = msg.value; });
      body.appendChild(dl);
      body.appendChild(row('To', toIn));
      if (canSend) body.appendChild(wide(check('Send me a copy', o.ccMe, function (v) { o.ccMe = v; })));
      body.appendChild(row('Subject', subIn));
      body.appendChild(row('Message', msg));
      body.appendChild(h('h4', { text: 'Attach' }));
      var att = h('div', { class: 'rowflex', style: 'flex-wrap:wrap;align-items:center' }, [
        check('PDF' + (docs.length > 1 ? ' of each drawing' : '') + ' (' + nSheets + ' sheet' + (nSheets === 1 ? '' : 's') + ')', o.pdf, function (v) { o.pdf = v; render(); }),
        o.pdf && single && app.doc.pages.length > 1 ? sel([{ v: 'all', t: 'Every sheet' }, { v: 'current', t: 'This sheet only' }], o.pdfWhich, function (v) { o.pdfWhich = v; }) : null,
        o.pdf ? sel([{ v: 'best', t: 'Sharpest' }, { v: 'small', t: 'Smaller file' }], o.quality, function (v) { o.quality = v; }) : null,
        check('Drawing file (' + ext + ')', o.file, function (v) { o.file = v; }),
        A.Bom && A.Bom.toCsv ? check('BOM (CSV)', o.bom, function (v) { o.bom = v; }) : null
      ]);
      body.appendChild(att);
      body.appendChild(h('p', { class: 'note', text: 'The PDF opens in Bluebeam or any PDF viewer. Attach the drawing file only when the other person has IsoSketch and needs to edit it.' }));
      var draftBtn = h('button', { class: 'btn sm' + (canSend ? '' : ' primary') }, [built && builtKey === key() ? 'Ready - open the email ›' : 'Open in my mail program']);
      draftBtn.addEventListener('click', function () { doDraft(draftBtn); });
      body.appendChild(h('div', { class: 'rowflex wizbtns', style: 'align-items:center' }, [
        h('span', { style: 'flex:1' }),
        draftBtn,
        canSend ? btn('Send', doSend, 'primary') : null
      ]));
      body.appendChild(status);
      if (canSend) body.appendChild(h('p', { class: 'note', text: 'Send goes out from IsoSketch with your address as the reply-to, so answers come straight back to you. "Open in my mail program" puts it in your own Outlook or Mail instead, so it shows in your Sent folder.' }));
      setTimeout(function () { if (!o.to) toIn.focus(); }, 30);
    }
    modal('isk-mail', 'wlog', [
      h('div', { style: 'display:flex;justify-content:space-between;align-items:center' }, [
        h('h3', { text: docs.length === 1 ? 'Email ' + names[0] : 'Email ' + docs.length + ' drawings' }),
        h('button', { class: 'btn sm quiet icon', onclick: function () { closeModal('isk-mail'); } }, [ico('x')])
      ]), body
    ], { sticky: true });
    var card = $('isk-mail').querySelector('.modal'); if (card) card.style.width = 'min(680px, 96vw)';
    render();
  }

  /* ---- the mark-up / punch list ---- */
  var mkFilter = 'all', mkRender = null;
  function markups() {
    var doc = app.doc, body = h('div', { class: 'wlbody' });
    function render() {
      clear(body);
      var rows = app.markupRows();
      var open = rows.filter(function (r) { return r.el.status === 'open'; }).length, closed = rows.filter(function (r) { return r.el.status === 'closed'; }).length;
      var nameIn = h('input', { value: doc.settings.userName || '', placeholder: 'Your name or initials', style: 'width:180px' });
      nameIn.addEventListener('change', function () { doc.settings.userName = nameIn.value.trim(); app.snapshot(); });
      body.appendChild(h('div', { class: 'rowflex', style: 'align-items:center;flex-wrap:wrap' }, [
        h('span', { class: 'muted', text: 'Your name' }), nameIn,
        h('span', { style: 'flex:1' }),
        sel([{ v: 'all', t: 'Every mark-up' }, { v: 'punch', t: 'Punch items' }, { v: 'open', t: 'Open punch items' }, { v: 'closed', t: 'Closed punch items' }, { v: 'photos', t: 'With photos' }], mkFilter, function (v) { mkFilter = v; render(); }),
        btn('Merge from a file\u2026', function () { app.mergeMarkups(); }),
        btn('Export CSV', function () { app.exportMarkups(); })
      ]));
      body.appendChild(h('div', { class: 'wlsum' }, [
        h('span', { html: '<b>' + rows.length + '</b> mark-ups' }),
        h('span', { class: open ? 'bad' : '', html: '<b>' + open + '</b> open' }),
        h('span', { class: 'good', html: '<b>' + closed + '</b> closed' })
      ]));
      var shown = rows.filter(function (r) {
        var e = r.el;
        return mkFilter === 'all' || (mkFilter === 'punch' && e.status) || e.status === mkFilter || (mkFilter === 'photos' && e.photos && e.photos.length);
      });
      if (!shown.length) {
        body.appendChild(h('p', { class: 'note', text: rows.length ? 'Nothing matches that filter.' : 'No mark-ups yet. Text, clouds, triangles, highlights, stamps and measurements all show here; select one and set its Status to make it a punch item.' }));
        return;
      }
      var t = h('table', { class: 'wl' });
      t.appendChild(h('thead', {}, [h('tr', {}, ['Punch', 'Sht', 'Type', 'What', 'Status', 'Comment', 'Raised', 'Photos', ''].map(function (x) { return h('th', { text: x }); }))]));
      var tb = h('tbody');
      shown.forEach(function (r) {
        var e = r.el;
        var st = sel([{ v: '', t: '-' }, { v: 'open', t: 'Open' }, { v: 'closed', t: 'Closed' }], e.status || '', function (v) { app.setPunch(e, v); render(); });
        var cm = h('input', { value: e.comment || '', style: 'width:200px', placeholder: e.status ? '' : '' });
        cm.addEventListener('change', function () { if (cm.value.trim()) e.comment = cm.value.trim(); else delete e.comment; app.snapshot(); });
        tb.appendChild(h('tr', { class: e.status === 'open' ? 'bad' : '' }, [
          h('td', { text: e.punch ? 'P' + e.punch : '' }),
          h('td', { text: String(r.sheet) }),
          h('td', { text: app.MARKUP_NAMES[e.k] }),
          h('td', { class: 'nw', text: app.markupText(e, r.pg) }),
          h('td', {}, [st]),
          h('td', {}, [cm]),
          h('td', { class: 'nw', text: [e.author, e.at].filter(Boolean).join(' ') + (e.from ? ' (' + e.from + ')' : '') }),
          h('td', {}, [e.photos && e.photos.length ? h('a', { href: '#', text: e.photos.length + ' \u25b8', onclick: function (ev) { ev.preventDefault(); photoView(e, 0); } }) : h('span', { text: '' })]),
          h('td', {}, [btn('Show', function () {
            closeModal('isk-mk'); app.goPage(r.pageIndex); app.selectOnly(e.id); app.refresh(); props();
          })])
        ]));
      });
      t.appendChild(tb);
      body.appendChild(h('div', { class: 'wlscroll' }, [t]));
    }
    mkRender = render;
    modal('isk-mk', 'wlog', [
      h('div', { style: 'display:flex;justify-content:space-between;align-items:center' }, [
        h('h3', { text: 'Mark-ups & punch list' }),
        h('button', { class: 'btn sm quiet icon', onclick: function () { closeModal('isk-mk'); } }, [ico('x')])
      ]), body
    ]);
    render();
  }

  function propsHighlight(pane, pg, e) {
    pane.appendChild(h('h4', { text: 'Highlight' }));
    pane.appendChild(wide(hlSwatches(e.color, function (v) {
      e.color = v; app.snapshot(); app.refresh(); props();
    })));
    pane.appendChild(row('Width', sel([
      { v: 16, t: 'Thin' }, { v: 26, t: 'Normal' }, { v: 40, t: 'Wide' }
    ], e.w || 26, function (v) { e.w = parseFloat(v); app.snapshot(); app.refresh(); })));
    pane.appendChild(h('p', { class: 'note', text:
      'It marks the sheet, not the pipe, so moving the run does not drag the highlight with it. ' +
      'Drawn under everything, at a third opacity, so what it covers still reads.' }));
  }

  function propsCloud(pane, pg, e) {
    pane.appendChild(h('h4', { text: 'Revision cloud' }));
    pane.appendChild(row('Marks rev', textIn(e.text || '', function (v, done) {
      e.text = v; app.refresh(); if (done) app.snapshot();
    })));
    pane.appendChild(check('Triangle on the cloud', e.tri !== false, function (v) {
      e.tri = v; app.snapshot(); app.refresh(); props();
    }));
    if (e.tri !== false) {
      pane.appendChild(row('Triangle corner', sel([
        { v: 'tr', t: 'Top right' }, { v: 'tl', t: 'Top left' },
        { v: 'br', t: 'Bottom right' }, { v: 'bl', t: 'Bottom left' }
      ], e.triAt || 'tr', function (v) { e.triAt = v; app.snapshot(); app.refresh(); })));
    }
    pane.appendChild(h('p', { class: 'note', text:
      'The triangle belongs to the cloud, so the two cannot be moved apart or left saying ' +
      'different revs. Drag the outline to move it, the corner square to resize.' }));
    revKnownNote(pane, e);
  }

  /* Both the cloud and the loose triangle answer the same question: does the
     rev it marks actually exist in the block? */
  function revKnownNote(pane, e) {
    var known = (app.doc.meta.revisions || []).some(function (r) {
      return r && String(r.rev || '').trim() === String(e.text || '').trim();
    });
    pane.appendChild(h('p', { class: 'note', text: known
      ? 'That revision is in the block, so this and the block agree.'
      : 'No revision numbered "' + (e.text || '') + '" in the block. A mark pointing at a ' +
        'revision nobody listed is a question the fabricator cannot answer.' }));
  }

  function propsRevTri(pane, pg, e) {
    pane.appendChild(h('h4', { text: 'Revision triangle' }));
    pane.appendChild(row('Marks rev', textIn(e.text || '', function (v, done) {
      e.text = v; app.refresh(); if (done) app.snapshot();
    })));
    revKnownNote(pane, e);
  }

  function propsNote(pane, pg, e) {
    pane.appendChild(h('h4', { text: 'Text' }));
    var ta = h('textarea', { rows: 4 });
    ta.value = e.text || '';
    ta.addEventListener('input', function () { e.text = ta.value; app.refresh(); });
    ta.addEventListener('change', function () { app.snapshot(); });
    pane.appendChild(wide(ta));
    pane.appendChild(row('Size', sel([10, 12, 14, 16, 20, 26, 34].map(function (n) { return { v: n, t: n + ' pt' }; }), e.size, function (v) {
      e.size = parseFloat(v); app.snapshot(); app.refresh();
    })));
    pane.appendChild(check('Bold', e.bold, function (v) { e.bold = v; app.snapshot(); app.refresh(); }));
  }

  function propsStamp(pane, pg, e) {
    pane.appendChild(h('h4', { text: 'Stamp' }));
    pane.appendChild(row('Stamp', sel(M.STAMP_KINDS.map(function (k) { return { v: k.v, t: k.t }; }), e.kind, function (v) {
      e.kind = v; app.doc.settings.stampKind = v; app.snapshot(); app.refresh(); props();
    })));
    [['by', 'By'], ['date', 'Date'], ['company', 'Company'], ['note', 'Note']].forEach(function (f) {
      pane.appendChild(row(f[1], textIn(e[f[0]], function (v, done) { e[f[0]] = v; app.refresh(); if (done) app.snapshot(); })));
    });
    pane.appendChild(row('Size', sel([{ v: 0.75, t: 'Small' }, { v: 1, t: 'Standard' }, { v: 1.3, t: 'Large' }], e.s || 1, function (v) {
      e.s = parseFloat(v) || 1; app.snapshot(); app.refresh();
    })));
    pane.appendChild(h('p', { class: 'note', text: 'Drag it into place. Double-click it for the full form. It belongs to this sheet and prints as shown.' }));
  }

  function propsFw(pane, pg, e) {
    pane.appendChild(h('h4', { text: 'Field weld' }));
    var def = parseFloat(app.doc.settings.fwAllow) || 0;
    pane.appendChild(row('Field-fit allowance', textIn(e.allow == null ? '' : G.feetInches(parseFloat(e.allow) || 0), function (v, done) {
      if (!done) return;
      if (!String(v).trim()) delete e.allow;
      else { var L = A.Tools.parseLength(v); if (L != null && L >= 0) e.allow = L; }
      app.snapshot(); app.refresh(); props();
    }, { ph: def ? G.feetInches(def) + ' (drawing default)' : 'none - set a default in Setup' })));
    pane.appendChild(h('p', { class: 'note', text:
      'Extra length left on the piece that ends here, to be trimmed when it is fitted up in place. It is added to that piece on the cut list ' +
      'and the spool sheet, never to the drawing’s dimensions. Blank uses the drawing default.' }));
  }

  function propsCont(pane, pg, e) {
    pane.appendChild(h('h4', { text: 'Continuation' }));
    pane.appendChild(row('Mode', sel([{ v: 'to', t: 'Continued on...' }, { v: 'from', t: 'Continued from...' }], e.mode, function (v) {
      e.mode = v; app.snapshot(); app.refresh();
    })));
    pane.appendChild(row('Sheet', sel(app.doc.pages.map(function (p, i) {
      return { v: p.id, t: (i + 1) + ' - ' + p.name };
    }), e.to, function (v) { e.to = v; app.snapshot(); app.refresh(); })));
    pane.appendChild(row('Direction', dirPicker(e.d, function (d) {
      e.d = d; app.snapshot(); app.refresh(); props();
    })));
    pane.appendChild(row('Label', textIn(e.label, function (v, done) {
      e.label = v; app.refresh(); if (done) app.snapshot();
    })));
    pane.appendChild(h('p', { class: 'note', text:
      'Leave the sheet set and the label follows the sheet number automatically.' }));
  }

  /* ---- component palette ---- */
  function parts() {
    var pane = clear($('paneParts'));
    pane.appendChild(h('p', { class: 'note', html:
      'Pick a component, then click a pipe end or anywhere along a run to attach it.<br><br>' +
      'A threaded or socket-weld fitting is the same fitting with a different joint, so set ' +
      '<b>Ends</b> below and place it as normal &mdash; picking a spec sets it for you. ' +
      'Half coupling, reducing bushing, reducing insert, street elbow, hex nipple and pipe plug ' +
      'are in Fittings.' }));

    C.GROUPS.forEach(function (grp) {
      if (grp === 'Pipe') return;
      var keys = Object.keys(C.COMPONENTS).filter(function (k) {
        return C.COMPONENTS[k].group === grp && !C.COMPONENTS[k].hidden;
      });
      if (!keys.length) return;
      pane.appendChild(h('h4', { text: grp === 'Branch' ? 'Branch connections (olets)'
                                     : grp === 'Support' ? 'Pipe supports' : grp === 'Equipment' ? 'Equipment' : grp === 'Instrument' ? 'Instruments (place like an olet)' : grp === 'Grooved' ? 'Grooved (Victaulic type) - set Ends to Grooved for elbows, tees, valves' : grp === 'Expansion' ? 'Expansion joints' : grp === 'Pigging' ? 'Pigging - closures, barred tee, pig signaler' : grp === 'Specialty' ? 'Specialty - strainers, steam trap, insulating joint' : grp === 'HDPE' ? 'HDPE - set Ends to Butt fusion or Electrofusion for pipe, elbows, tees' : grp === 'Fire' ? 'Fire protection - NFPA 24 underground, NFPA 13 risers, deluge / foam / pumps' : grp === 'Buried' ? 'Buried - cathodic protection (thrust blocks: right-click a fitting)' : grp + 's' }));
      var grid = h('div', { class: 'parts' });
      keys.forEach(function (k) {
        var isOlet = !!C.COMPONENTS[k].onPipe, isSup = !!C.COMPONENTS[k].support;
        var active = isSup ? app.doc.active.support === k
                   : isOlet ? app.doc.active.olet === k : app.doc.active.kind === k;
        grid.appendChild(h('button', {
          class: 'part' + (active ? ' active' : ''), text: C.COMPONENTS[k].label,
          onclick: function () {
            if (isSup) { app.doc.active.support = k; app.setTool('sup'); }
            else if (isOlet) { app.doc.active.olet = k; app.setTool('olet'); }
            else { app.doc.active.kind = k; app.setTool('fit'); }
            parts();
          }
        }));
      });
      pane.appendChild(grid);
    });

    pane.appendChild(h('h4', { text: 'For the next placement' }));
    pane.appendChild(row('Ends', sel(C.ENDS, app.doc.active.ends || 'BW', function (v) {
      app.setActiveEnds(v); app.syncTop(); parts();
    })));
    pane.appendChild(row('Run size', sel(sizeOpts(), app.doc.active.size, function (v) {
      app.doc.active.size = v; app.syncTop();
    })));
    pane.appendChild(row('Branch size', sel(sizeOpts(), app.doc.active.size2, function (v) {
      app.doc.active.size2 = v; app.syncTop();
    })));
  }

  /* ---- BOM ---- */
  function bom() {
    var pane = clear($('paneBom'));
    var st = app.doc.settings;
    pane.appendChild(row('Scope', sel([
      { v: 'doc', t: 'Whole drawing' }, { v: 'sheet', t: 'This sheet only' }
    ], st.bomScope || 'doc', function (v) { st.bomScope = v; app.refresh(); bom(); })));

    var data = A.Bom.build(app.doc, (st.bomScope === 'sheet') ? app.doc.current : null);
    if (!data.rows.length) {
      pane.appendChild(h('div', { class: 'empty', text: 'Nothing to list yet. Draw some pipe.' }));
    } else {
      var t = h('table', { class: 'bom' });
      t.appendChild(h('thead', {}, [h('tr', {}, [
        h('th', { text: '#' }), h('th', { text: 'Qty' }), h('th', { text: 'Code' }), h('th', { text: 'Description' })
      ])]));
      var tb = h('tbody');
      data.rows.forEach(function (r) {
        var ci = h('input', { value: r.code || '', placeholder: '-', style: 'width:76px;min-height:24px;padding:2px 5px;font-size:11px' });
        ci.addEventListener('change', function () { A.Data.setCode(app.doc, r, ci.value); app.snapshot(); app.refresh(); bom(); });
        tb.appendChild(h('tr', {}, [
          h('td', { class: 'num', text: r.no }),
          h('td', { class: 'num', text: r.qtyText + ' ' + r.unit }),
          h('td', {}, [ci]),
          h('td', { text: r.desc })
        ]));
      });
      t.appendChild(tb);
      pane.appendChild(t);

      pane.appendChild(h('div', { class: 'totals' }, [
        h('span', { text: 'Pipe, center to center' }), h('span', { text: data.totals.pipeFt.toFixed(2) + ' ft' }),
        h('span', { text: 'Pipe, cut length' }), h('span', { text: data.totals.cutFt.toFixed(2) + ' ft' }),
        h('span', { text: 'Estimated pipe weight, whole line' }), h('span', { text: data.totals.weight.toFixed(0) + ' lb' }),
        h('span', { text: 'Weld points' }), h('span', { text: String(data.totals.welds) }),
        h('span', { text: 'Bolted joints' }), h('span', { text: String(data.totals.joints) }),
        h('span', { text: 'Line items' }), h('span', { text: String(data.totals.items) })
      ]));
    }

    var spls = A.Bom.spoolList(app.doc, null);
    if (spls.length) {
      pane.appendChild(h('h4', { text: 'Spool list' }));
      var tp = h('table', { class: 'bom' });
      tp.appendChild(h('thead', {}, [h('tr', {}, [
        h('th', { text: 'Spool' }), h('th', { text: 'Size' }),
        h('th', { text: 'Legs' }), h('th', { text: 'Cut ft' }), h('th', { text: 'Est. lb' })
      ])]));
      var tpb = h('tbody');
      spls.forEach(function (v) {
        tpb.appendChild(h('tr', {}, [
          h('td', { text: v.tag }), h('td', { text: v.size ? v.size + '"' : '' }),
          h('td', { class: 'num', text: String(v.legs) }),
          h('td', { class: 'num', text: v.cutFt.toFixed(1) }),
          h('td', { class: 'num', text: v.wt ? Math.round(v.wt).toLocaleString('en-US') : '' })
        ]));
      });
      tp.appendChild(tpb);
      pane.appendChild(tp);
    }

    var sups = A.Bom.supportList(app.doc, null);
    if (sups.length) {
      pane.appendChild(h('h4', { text: 'Support list' }));
      var ts = h('table', { class: 'bom' });
      ts.appendChild(h('thead', {}, [h('tr', {}, [
        h('th', { text: 'Mark' }), h('th', { text: 'Type' }), h('th', { text: 'Faces' }),
        h('th', { text: 'From start' }), h('th', { text: 'BOP' }), h('th', { text: 'Steel' })
      ])]));
      var tsb = h('tbody');
      sups.forEach(function (v) {
        tsb.appendChild(h('tr', {}, [
          h('td', { text: v.tag }), h('td', { text: v.type }),
          h('td', { text: v.face || '—' }),
          h('td', { class: 'num', text: v.at }),
          h('td', { class: 'num', text: v.bop }), h('td', { class: 'num', text: v.steel })
        ]));
      });
      ts.appendChild(tsb);
      pane.appendChild(ts);
    }

    var valves = A.Bom.valveList(app.doc, null);
    if (valves.length) {
      pane.appendChild(h('h4', { text: 'Valve list' }));
      var tv = h('table', { class: 'bom' });
      tv.appendChild(h('thead', {}, [h('tr', {}, [
        h('th', { text: 'Tag' }), h('th', { text: 'Type' }), h('th', { text: 'Size' }),
        h('th', { text: 'Ends' }), h('th', { text: 'Stem' })
      ])]));
      var tvb = h('tbody');
      valves.forEach(function (v) {
        tvb.appendChild(h('tr', {}, [
          h('td', { text: v.tag }), h('td', { text: v.type }),
          h('td', { class: 'num', text: v.size + '"' }), h('td', { text: v.ends }),
          h('td', { text: v.stem || '—' })
        ]));
      });
      tv.appendChild(tvb);
      pane.appendChild(tv);
    }

    var co = A.Bom.callouts(app.doc, null);
    if (co.all.length) {
      pane.appendChild(h('p', { class: 'note', html:
        '<b>' + co.welds.length + '</b> weld, <b>' + co.mats.length + '</b> material and <b>' +
        co.flanges.length + '</b> flange callouts on this drawing. They are listed, with the welder, ' +
        'date and NDE number for each, on the <b>Register</b> tab.' }));
    }

    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Export BOM as CSV', function () { app.exportCsv(); }),
      btn('Export the cut list', function () { app.exportCutList(); })
    ]));
    pane.appendChild(h('p', { class: 'note', html:
      'Cut length subtracts fitting take-outs from the center-to-center run. Turn that off in Setup if you want raw center-to-center.<br><br>' +
      '<b>Gaskets and stud bolts are one per bolted joint</b>, not one per flange &mdash; a gasket goes ' +
      'between two faces. Faces on the same run pair up in order, so a weld neck flange drawn ahead of a ' +
      'flanged valve mates with it even though the symbols are spaced apart. A face with nothing to pair ' +
      'with still counts: it is bolting to a nozzle, a vessel, or the next spool. A gasket drawn on the ' +
      'sheet shows where a joint is rather than adding one, so it is not counted twice. Turn the setting ' +
      'off in Setup and gaskets revert to being counted only where you draw them.' }));
  }

  /* ---- the callout register ----

     Every bubble on every sheet, with what the sheet does not say about it:
     who welded it, when, what the film number was, whether it passed. The
     sheet is the where; this is the record. Edited here or in the bubble's
     own properties - same fields on the same element, so there is nothing
     to keep in step.

     Cards rather than a table. The side panel is 300 units wide and a weld
     row is eight columns, which as a table is eight columns of three letters
     each. */
  var REG_COLS = {
    weld:     [['text', 'Weld no.'], ['text2', 'Heat no.'], ['stencil', 'Welder'], ['date', 'Date'],
               ['nde', 'NDE no.'], ['result', 'Result'], ['ndeDone', 'NDE complete'], ['remark', 'Remark']],
    material: [['text', 'Mark'], ['text2', 'Heat no.'], ['desc', 'Description'], ['remark', 'Remark']],
    flange:   [['text', 'Flange no.'], ['text2', 'Second line'], ['bolts', 'Bolts'], ['torqueSpec', 'Torque required'],
               ['torque', 'Torque achieved'], ['wrench', 'Wrench no. / cal.'], ['by', 'Bolted by'], ['date', 'Date'],
               ['note', 'Note'], ['remark', 'Remark']]
  };
  var regFilter = 'all';

  function register() {
    var pane = $('paneReg');
    if (!pane) return;                        /* a host without the tab */
    pane = clear(pane);
    var doc = app.doc;
    var co = A.Bom.callouts(doc, null);

    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Open the weld log', function () { app.openWeldLog('welds'); }, 'primary'),
      btn('Welders & WPS', function () { app.openWeldLog('welders'); }),
      btn('NDE %', function () { app.openWeldLog('nde'); })
    ]));
    pane.appendChild(row('Show', sel([
      { v: 'all', t: 'Everything' }, { v: 'weld', t: 'Welds' },
      { v: 'material', t: 'Materials' }, { v: 'flange', t: 'Flanges' }
    ], regFilter, function (v) { regFilter = v; register(); })));

    if (!co.all.length) {
      pane.appendChild(h('div', { class: 'empty', text:
        'No callouts yet. Place one with the Weld, Material or Flange call tool and it is listed here.' }));
      return;
    }

    var groups = [['weld', 'Welds', co.welds], ['material', 'Materials', co.mats], ['flange', 'Flanges', co.flanges]];
    groups.forEach(function (grp) {
      var kind = grp[0], rows = grp[2];
      if (regFilter !== 'all' && regFilter !== kind) return;
      if (!rows.length) return;
      pane.appendChild(h('h4', { text: grp[1] + ' (' + rows.length + ')' }));
      var list = h('div', { class: 'speclist' });
      rows.forEach(function (r) {
        var e = r.el;
        var box = h('div', { class: 'specRow reg-' + kind });
        box.appendChild(h('div', { class: 'hd' }, [
          h('b', { text: (e.text || '-') + (e.fill ? '  ●' : '') }),
          h('div', { class: 'rowflex', style: 'margin:0;' }, [
            h('span', { class: 'muted', text: 'Sht ' + r.sheet }),
            btn('Go to', function () {
              if (doc.current !== r.pageIndex) app.goPage(r.pageIndex);
              app.selectOnly(e.id); app.refresh(); app.focusProperties();
            })
          ])
        ]));
        REG_COLS[kind].forEach(function (f) {
          if (f[0] === 'text') return;               /* it is the heading */
          if (f[0] === 'ndeDone') {
            var ch = ndeChips(e, register);
            box.appendChild(row(f[1], ch));
            return;
          }
          box.appendChild(row(f[1], textIn(e[f[0]], function (v, done) {
            e[f[0]] = v;
            /* The number, the heat and the stencil are on the sheet; the rest
               is not, and redrawing the sheet for a date is wasted work. */
            if (f[0] === 'text2' || f[0] === 'stencil') app.refresh();
            if (done) app.snapshot();
          })));
        });
        list.appendChild(box);
      });
      pane.appendChild(list);
    });

    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Export the register as CSV', function () { app.exportRegister(); })
    ]));
    pane.appendChild(h('p', { class: 'note', text:
      'One row per callout, every sheet, with every field here. The welder stencil is drawn beside ' +
      'the weld bubble on the sheet; the date, NDE number and result are in the register only.' }));
  }

  /* ---- sheets ---- */
  function sheets() {
    var pane = clear($('paneSheets'));
    var doc = app.doc;

    pane.appendChild(h('h4', { text: 'Sheets' }));
    doc.pages.forEach(function (p, i) {
      var nm = h('input', { value: p.name, class: 'nm' });
      nm.addEventListener('change', function () { p.name = nm.value; app.snapshot(); app.rebuildSheets(); });
      pane.appendChild(h('div', { class: 'sheetRow' + (i === doc.current ? ' active' : '') }, [
        h('span', { class: 'no', text: String(i + 1) }),
        nm,
        btn('Go', function () { app.goPage(i); }),
        btn('▲', function () { M.movePage(doc, i, i - 1); app.snapshot(); app.rebuildSheets(); }),
        btn('▼', function () { M.movePage(doc, i, i + 1); app.snapshot(); app.rebuildSheets(); }),
        btn('✕', function () {
          if (doc.pages.length === 1) { app.setStatus('A drawing needs at least one sheet.'); return; }
          if (!confirm('Delete "' + p.name + '" and everything on it?')) return;
          M.removePage(doc, i); app.snapshot(); app.rebuildSheets();
        }, 'danger')
      ]));
    });

    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Add sheet', function () { M.addPage(doc); doc.current = doc.pages.length - 1; app.snapshot(); app.rebuildSheets(); }),
      btn('Duplicate this sheet', function () {
        var src = app.page();
        var copy = JSON.parse(JSON.stringify(src));
        copy.id = M.uid('p'); copy.name = src.name + ' copy';
        copy.elements.forEach(function (e) { e.id = M.uid(e.k); });
        doc.pages.splice(doc.current + 1, 0, copy);
        doc.current += 1; app.snapshot(); app.rebuildSheets();
      })
    ]));

    var pg = app.page();
    pane.appendChild(h('h4', { text: 'This sheet' }));
    var scOpts = M.SCALES.map(function (s) { return { v: s.v, t: s.k }; });
    if (pg.calDraw && pg.cal) scOpts.unshift({ v: 'print', t: 'Print\u2019s scale (' + M.calText(pg) + ')' });
    pane.appendChild(row('Scale', sel(scOpts, pg.calDraw && pg.cal ? 'print' : pg.scale, function (v) {
      if (v === 'print') return;
      /* A standard scale picked on a calibrated print: stop drawing at the
         print's scale, keep the calibration for measuring. */
      if (pg.calDraw) { delete pg.calDraw; delete pg.calPrevScale; }
      pg.scale = parseFloat(v); app.snapshot(); app.refresh(); sheets();
    })));
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Center the drawing', function () { app.fitDrawingToSheet(); }),
      btn('Fit view', function () { app.fitView(); })
    ]));

    var ex = M.extents(pg);
    var I = A.Render.LAYOUT.inner;
    var fits = ex.empty || (ex.min[0] > I.x - 3 && ex.min[1] > I.y - 3 && ex.max[0] < I.r + 3 && ex.max[1] < I.b + 3);
    pane.appendChild(h('p', { class: 'note', html: ex.empty ? 'This sheet is empty.' :
      'Drawing extent <b>' + (ex.w / 100).toFixed(1) + '" &times; ' + (ex.h / 100).toFixed(1) + '"</b> on paper.<br>' +
      (fits ? 'It fits inside the border.' :
       '<b style="color:var(--weld)">It runs past the border.</b> Drop the scale, center it, or break the run onto another sheet.') }));

    /* ---- weld map and heat map ---- */
    pane.appendChild(h('h4', { text: 'Weld map and heat map' }));
    if (pg.map) {
      var srcPg = M.mapSource(doc, pg);
      pane.appendChild(h('p', { class: 'note', html:
        'This sheet is the <b>' + M.MAP_KINDS[pg.map.kind].label.toLowerCase() + '</b> of ' +
        (srcPg ? 'sheet <b>' + M.pageNumber(doc, srcPg.id) + ' - ' + srcPg.name + '</b>' : '<b>a sheet that has been deleted</b>') +
        '. It follows that drawing: a joint added there gets a bubble here, one removed loses it. ' +
        'The numbers, welders, dates and heat numbers already entered are kept. Drag bubbles clear, ' +
        'and fill in the log on the Register tab.' }));
      if (srcPg) {
        pane.appendChild(h('div', { class: 'rowflex' }, [
          btn('Go to the drawing', function () { app.goPage(doc.pages.indexOf(srcPg)); })
        ]));
      }
    } else {
      pane.appendChild(h('p', { class: 'note', text:
        'A weld map bubbles every joint on this sheet and logs welder, date and NDE beside it. A heat ' +
        'map tags every length of pipe and every fitting and logs its heat number. Each is its own ' +
        'sheet in the set, drawn from this one, and stays in step with it.' }));
      var maps = doc.pages.filter(function (p) { return p.map && p.map.of === pg.id; });
      pane.appendChild(h('div', { class: 'rowflex' }, [
        btn('Weld map of this sheet', function () { app.makeMap('weld'); }),
        btn('Heat map of this sheet', function () { app.makeMap('heat'); }),
        btn('Flange map of this sheet', function () { app.makeMap('flange'); })
      ]));
      pane.appendChild(h('p', { class: 'note', text:
        'The flange map hexagons every bolted joint and logs bolts, torque required and achieved, the ' +
        'wrench used, who bolted it up and when - the torque sign-off sheet for the line.' }));
      if (maps.length) {
        var ml = h('div', {});
        maps.forEach(function (mp) {
          ml.appendChild(h('div', { class: 'muted', text:
            'Sheet ' + M.pageNumber(doc, mp.id) + ' - ' + mp.name + ' follows this sheet' }));
        });
        pane.appendChild(ml);
      }
    }

    if (!pg.map && !pg.spool && !pg.pkg && !pg.index) {
      pane.appendChild(h('h4', { text: 'Too big for one sheet' }));
      pane.appendChild(h('p', { class: 'note', text:
        'Split to fit walks the run from a free end and breaks it wherever it reaches the edge of the drawing area at this scale, ' +
        'putting the rest on new sheets with continuation marks both sides. To break at a particular point instead, right-click the pipe ' +
        'and pick "Break onto a new sheet here".' }));
      pane.appendChild(h('div', { class: 'rowflex' }, [btn('Split to fit at ' + A.Render.scaleLabel(pg), function () { app.splitToFit(); })]));
    }

    pane.appendChild(h('h4', { text: 'Output' }));
    pane.appendChild(h('p', { class: 'note', text: 'Publish a chosen set of sheets to print or PDF, put a drawing index at the front, send this sheet to CAD as DXF, or every list in the drawing to Excel.' }));
    pane.appendChild(h('div', { class: 'rowflex', style: 'flex-wrap:wrap' }, [
      btn('Publish sheets\u2026', function () { publish(); }, 'primary'),
      btn('Download or email\u2026', function () { share(); }),
      doc.pages.some(function (p) { return p.index; }) ? null : btn('Drawing index', function () { app.makeIndexSheet(); }),
      btn('DXF of this sheet', function () { app.exportDxf(); }),
      btn('DXF of every sheet (zip)', function () { app.exportDxfAll(); }),
      btn('Excel workbook', function () { app.exportWorkbook(); })
    ]));

    pane.appendChild(h('h4', { text: 'Mark-ups & punch list' }));
    var mkRows = app.markupRows(), mkOpen = mkRows.filter(function (r) { return r.el.status === 'open'; }).length;
    pane.appendChild(h('p', { class: 'note', text: mkRows.length ? mkRows.length + ' mark-up' + (mkRows.length === 1 ? '' : 's') + ' on the drawing, ' + mkOpen + ' open punch item' + (mkOpen === 1 ? '' : 's') + '.'
      : 'Any mark-up can be a punch item - open or closed, with a comment and photos. Copies marked up by other people merge back in.' }));
    pane.appendChild(h('div', { class: 'rowflex' }, [btn('Mark-up list\u2026', function () { markups(); }), btn('Merge from a file\u2026', function () { app.mergeMarkups(); })]));

    pane.appendChild(h('h4', { text: 'Test packages' }));
    var myPk = A.Pkg.of(doc, pg);
    pane.appendChild(h('p', { class: 'note', text: myPk ? 'This sheet is in ' + myPk.no + (myPk.name ? ' - ' + myPk.name : '') + '.'
      : 'Group sheets into hydrotest packages: test data, what is still open on them, and a cover sheet with the sign-off.' }));
    pane.appendChild(h('div', { class: 'rowflex' }, [btn('Test packages\u2026', function () { packages(); })]));

    /* ---- spool sheets ---- */
    pane.appendChild(h('h4', { text: 'Spool sheets' }));
    if (pg.spool) {
      pane.appendChild(h('p', { class: 'note', text: 'This is the spool sheet for ' + pg.spool.tag + '. It follows its drawing.' }));
    } else if (!pg.map) {
      var spoolPages = doc.pages.filter(function (p) { return p.spool && p.spool.of === pg.id; });
      pane.appendChild(h('p', { class: 'note', text:
        'One sheet per spool - what leaves the shop in one piece - fitted to the paper, every piece of pipe marked P1, P2..., ' +
        'with a cut list (center to center, take-outs, field-fit allowance, cut length) and the spool\u2019s own material list. ' +
        'Field welds are what break the drawing into spools.' }));
      pane.appendChild(h('div', { class: 'rowflex' }, [
        btn(spoolPages.length ? 'Add sheets for new spools' : 'Make spool sheets', function () { app.makeSpoolSheets(); }),
        btn('Export the cut list (CSV)', function () { app.exportCutList(); })
      ]));
      if (spoolPages.length) pane.appendChild(h('div', { class: 'muted', text: spoolPages.length + ' spool sheet' + (spoolPages.length === 1 ? '' : 's') + ' follow this sheet: ' +
        spoolPages.map(function (p) { return p.spool.tag; }).join(', ') }));
    }

    /* ---- PCF ---- */
    pane.appendChild(h('h4', { text: 'PCF (ISOGEN piping component file)' }));
    pane.appendChild(h('p', { class: 'note', text:
      'The plain-text file SmartPlant, Plant 3D, Spoolgen, CADWorx and most fabrication software read and write. ' +
      'Export sends this drawing\u2019s geometry, sizes and specs; import builds a new sheet from somebody else\u2019s.' }));
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Export this sheet', function () { app.exportPcf(false); }),
      btn('Export all sheets', function () { app.exportPcf(true); }),
      btn('Import a PCF\u2026', function () { app.importPcf(); })
    ]));

    /* ---- the imported drawing under this sheet ---- */
    pane.appendChild(h('h4', { text: 'Imported drawing' }));
    var u = pg.underlay;
    var mapSrc = pg.map ? M.mapSource(doc, pg) : null;
    if (!u && mapSrc && mapSrc.underlay) {
      pane.appendChild(h('p', { class: 'note', html:
        'This map is drawn over the print on sheet <b>' + M.pageNumber(doc, mapSrc.id) + '</b> (' +
        (mapSrc.underlay.name || 'imported PDF') + '). Turn, fade or replace the print there and this map follows.' }));
    } else if (!u) {
      pane.appendChild(h('p', { class: 'note', text:
        'Put a page of somebody else’s isometric under this sheet and mark it up over the top - ' +
        'weld, material and flange bubbles, clouds, highlights, notes, or redrawn runs. ' +
        'A PDF with several pages becomes one sheet per page.' }));
      pane.appendChild(h('div', { class: 'rowflex' }, [
        btn('Import a PDF…', function () { app.importPdf(); })
      ]));
    } else {
      pane.appendChild(h('p', { class: 'note', html:
        '<b>' + (u.name || 'drawing') + '</b>' + (u.of > 1 ? ', page ' + u.page + ' of ' + u.of : '') +
        '. The sheet’s own border, title block and BOM are off, because the print has its own; ' +
        'the markup is what this sheet adds.' }));
      pane.appendChild(check('Draw the border, title block and BOM over it', u.furniture === true, function (v) {
        u.furniture = v; app.snapshot(); app.refresh(); sheets();
      }));
      pane.appendChild(check('North arrow on this sheet', !!u.north, function (v) {
        u.north = v; app.snapshot(); app.refresh();
      }));
      var op = h('input', { type: 'range', min: 0.2, max: 1, step: 0.05, value: u.opacity == null ? 1 : u.opacity });
      op.addEventListener('input', function () { u.opacity = parseFloat(op.value); app.refresh(); });
      op.addEventListener('change', function () { app.snapshot(); });
      pane.appendChild(row('Fade the print', op));
      pane.appendChild(row('Turn the print', h('div', { class: 'rowflex', style: 'margin:0' }, [
        btn('\u21bb 90\u00b0', function () { u.rot = ((u.rot || 0) + 90) % 360; app.snapshot(); app.refresh(); sheets(); }),
        btn('\u21ba 90\u00b0', function () { u.rot = ((u.rot || 0) + 270) % 360; app.snapshot(); app.refresh(); sheets(); }),
        h('span', { class: 'muted', text: (u.rot ? u.rot + '\u00b0' : 'as imported') })
      ])));
      /* The print's scale. Until it is calibrated a redline draws at the
         sheet's drawing scale, which has nothing to do with the print. */
      if (pg.cal) {
        pane.appendChild(h('p', { class: 'note', html:
          '<b>Calibrated: ' + M.calText(pg) + '</b>' +
          (pg.calRef ? ' (from a ' + G.feetInches(pg.calRef.len) + ' reference)' : '') + '. ' +
          (pg.calDraw ? 'New pipe draws at the print\u2019s scale.' : 'Measurements read at it; new pipe draws at the drawing scale.') }));
        pane.appendChild(check('Draw new pipe at the print\u2019s scale', !!pg.calDraw, function (v) {
          if (v) M.calDrawOn(pg); else M.calDrawOff(pg);
          app.snapshot(); app.refresh(); sheets();
        }));
      } else {
        pane.appendChild(h('p', { class: 'note', html:
          '<b>Not calibrated.</b> A redline drawn here uses the sheet\u2019s drawing scale, not the print\u2019s, so a 20\' leg can run off the print. ' +
          'Calibrate with <kbd class="k">I</kbd>: click both ends of a leg whose length is printed (the magnifier helps you land on them), then type that length.' }));
      }
      pane.appendChild(h('div', { class: 'rowflex' }, [
        btn(pg.cal ? 'Recalibrate' : 'Calibrate the print', function () { app.setTool('cal'); }, pg.cal ? '' : 'primary'),
        pg.cal ? btn('Clear calibration', function () { M.clearCal(pg); app.snapshot(); app.refresh(); sheets(); }) : null
      ]));
      /* The print's maps. Same three buttons as a drawn sheet, said here too
         because this is where somebody with a PDF is looking. */
      pane.appendChild(h('p', { class: 'note', html:
        'Bubble it right here with <kbd class="k">W</kbd> weld, <kbd class="k">M</kbd> material and ' +
        '<kbd class="k">B</kbd> flange - click what the bubble points at, then where it sits. Or make a separate ' +
        'map sheet of this print, with the map’s table beside the bubbles:' }));
      pane.appendChild(h('div', { class: 'rowflex' }, [
        btn('Weld map of this print', function () { app.makeMap('weld'); }),
        btn('Heat map', function () { app.makeMap('heat'); }),
        btn('Flange map', function () { app.makeMap('flange'); })
      ]));
      pane.appendChild(h('div', { class: 'rowflex' }, [
        btn('Replace it…', function () { app.importPdf(); }),
        btn('Remove it', function () {
          if (!confirm('Take the imported drawing off this sheet? Your markup stays.')) return;
          delete pg.underlay; app.snapshot(); app.refresh(); sheets();
        }, 'danger')
      ]));
    }

    pane.appendChild(h('h4', { text: 'Continuations' }));
    pane.appendChild(h('p', { class: 'note', text:
      'Select a pipe and use "Continue on new sheet", or pick the Continue tool and click the point where the spool runs off the paper. ' +
      'Iso Sketch adds the break marks on both sheets and keeps the sheet numbers in step.' }));
    var conts = [];
    doc.pages.forEach(function (p, i) {
      p.elements.forEach(function (e) {
        if (e.k === 'cont') conts.push({ from: i + 1, to: M.pageNumber(doc, e.to), mode: e.mode });
      });
    });
    if (conts.length) {
      var ul = h('div', {});
      conts.forEach(function (c) {
        ul.appendChild(h('div', { class: 'muted', text:
          'Sheet ' + c.from + (c.mode === 'to' ? ' → continues on sheet ' : ' ← continues from sheet ') + (c.to || '?') }));
      });
      pane.appendChild(ul);
    }
  }

  /* ---- setup ---- */
  function setup() {
    var pane = clear($('paneSetup'));
    var doc = app.doc, m = doc.meta, st = doc.settings;

    pane.appendChild(h('h4', { text: 'Title block' }));
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Drawing setup card\u2026', function () { wizard({ title: 'Drawing setup', okLabel: 'Save', skipLabel: 'Cancel' }); })
    ]));
    [['project', 'Project'], ['client', 'Client'], ['lineNo', 'Line number'], ['service', 'Service / area'],
     ['drawingNo', 'Drawing no'], ['rev', 'Rev'], ['drawnBy', 'Drawn by'], ['checkedBy', 'Checked by'],
     ['date', 'Date'], ['sheetNote', 'Footer note']].forEach(function (f) {
      /* Once there is a revision history the title block reads the latest row
         from it, so this field would be a second place to type the same number
         and the two would eventually disagree. Show what it resolved to. */
      if (f[0] === 'rev' && (m.revisions || []).some(function (r) { return r && String(r.rev || '').trim(); })) {
        pane.appendChild(row('Rev', h('div', { class: 'note', style: 'margin:0;',
          text: M.currentRev(doc) + ' - the latest revision below' })));
        return;
      }
      pane.appendChild(row(f[1], textIn(m[f[0]], function (v, done) {
        m[f[0]] = v; app.refresh(); if (done) app.snapshot();
      })));
      if (f[0] === 'checkedBy') wpsField(pane, m);
    });

    /* ---- the logo ----
       Read into a data URL and kept in the drawing, so the title block prints
       the same on any machine the file is opened on. */
    var mode = m.logoMode || (m.logo ? 'custom' : 'none');
    if (mode === 'custom' && !m.logo) mode = 'isosketch';
    var logoIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/svg+xml,image/gif,image/webp', hidden: true });
    logoIn.addEventListener('change', function () {
      var f = logoIn.files && logoIn.files[0];
      if (!f) return;
      if (f.size > 1.5 * 1024 * 1024) {
        app.setStatus('That image is ' + (f.size / 1048576).toFixed(1) + ' MB. Use one under 1.5 MB - a logo in a 1.3\u2033 box does not need more.');
        return;
      }
      var fr = new FileReader();
      fr.onload = function () { m.logo = String(fr.result); m.logoMode = 'custom'; app.snapshot(); app.refresh(); setup(); };
      fr.readAsDataURL(f);
    });
    pane.appendChild(row('Title block logo', h('div', { class: 'dirs' }, [
      ['isosketch', 'Iso Sketch'], ['custom', 'Your logo'], ['none', 'No logo']
    ].map(function (o) {
      return h('button', { class: 'dirbtn' + (mode === o[0] ? ' active' : ''), text: o[1], onclick: function () {
        if (o[0] === 'custom' && !m.logo) { logoIn.click(); return; }
        m.logoMode = o[0]; app.snapshot(); app.refresh(); setup();
      } });
    }))));
    var logoRow = h('div', { class: 'rowflex' });
    if (m.logo) {
      logoRow.appendChild(h('img', { src: m.logo, class: 'logoPreview', alt: 'logo' }));
      logoRow.appendChild(btn('Remove my logo', function () {
        m.logo = ''; if (m.logoMode === 'custom') m.logoMode = 'isosketch'; app.snapshot(); app.refresh(); setup();
      }, 'danger'));
    }
    logoRow.appendChild(btn(m.logo ? 'Change my logo\u2026' : 'Use my own logo\u2026', function () { logoIn.click(); }));
    logoRow.appendChild(logoIn);
    pane.appendChild(row('', logoRow));
    pane.appendChild(h('p', { class: 'note', text: mode === 'isosketch'
      ? 'The Iso Sketch logo sits at the left of the title block. Choose your own company logo instead if you like.'
      : 'With your own logo, or none, the sheet carries a small \u201cBuilt with IsoSketch.io\u201d line - under your logo, or above the title block.' }));
    pane.appendChild(h('p', { class: 'note', text:
      'PNG, JPG or SVG. It takes a cell down the left of the title block, fitted to a 1.3″ box, ' +
      'and the fields narrow to make room.' }));

    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Line number on every run', function () {
        var n = 0;
        doc.pages.forEach(function (p) {
          /* One per run, not one per segment: a leg whose start is another
             leg's end is a continuation, not a new line. */
          M.pipes(p).forEach(function (pipe) {
            var isStart = !M.pipes(p).some(function (o) {
              return o !== pipe && G.eq3(M.pipeEnd(o), M.pipeStart(pipe), 0.01);
            });
            if (isStart) { pipe.tag = m.lineNo || ''; n++; }
          });
        });
        app.snapshot(); app.refresh();
        app.setStatus(n ? ('Line number placed on ' + n + ' run' + (n === 1 ? '' : 's') + '.') : 'No runs to label.');
      }),
      btn('Clear every line number', function () {
        doc.pages.forEach(function (p) { M.pipes(p).forEach(function (pipe) { pipe.tag = ''; }); });
        app.snapshot(); app.refresh();
      })
    ]));

    pane.appendChild(h('h4', { text: 'Spools' }));
    pane.appendChild(h('p', { class: 'note', text:
      'A spool is what leaves the shop in one piece, so what ends one is a field weld. Mark the field ' +
      'welds with the Field weld tool and the numbers follow from them - which is the only way they ' +
      'stay right when the breakdown changes.' }));
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Number the spools', function () {
        var n = M.numberSpools(doc);
        app.snapshot(); app.refresh();
        app.setStatus(n + ' spool' + (n === 1 ? '' : 's') + ' numbered.' +
          (n === 1 ? ' Mark a field weld to break it up.' : ''));
      }),
      btn('Clear the numbers', function () {
        doc.pages.forEach(function (p) { M.pipes(p).forEach(function (pipe) { delete pipe.spool; }); });
        app.snapshot(); app.refresh();
      })
    ]));
    pane.appendChild(row('Spool prefix', textIn(st.spoolPrefix || 'SPL-', function (v, done) {
      st.spoolPrefix = v; if (done) app.snapshot();
    })));
    pane.appendChild(row('Corners are', sel([{ v: 'elbow', t: 'Elbows' }, { v: 'bend', t: 'Pipe bends' }], st.turnWith || 'elbow', function (v) {
      st.turnWith = v; app.snapshot();
    })));
    pane.appendChild(row('Pipe bend radius', sel([1.5, 3, 4, 5, 6, 8, 10].map(function (x) { return { v: x, t: x + 'D' }; }), st.bendR || 3, function (v) {
      st.bendR = parseFloat(v) || 3; app.snapshot();
    })));
    pane.appendChild(row('Field-fit allowance', textIn(st.fwAllow ? G.feetInches(st.fwAllow) : '', function (v, done) {
      if (!done) return;
      var L = String(v).trim() ? A.Tools.parseLength(v) : 0;
      if (L != null && L >= 0) { st.fwAllow = L; app.snapshot(); app.refresh(); }
    }, { ph: 'none, e.g. 4' })));
    pane.appendChild(h('p', { class: 'note', text:
      'Added to every piece that ends at a field weld, on the cut list and spool sheets - the extra left on to trim when it is fitted up. ' +
      'A field weld can carry its own in its properties.' }));

    pane.appendChild(h('h4', { text: 'Labels' }));
    pane.appendChild(h('p', { class: 'note', text:
      'Every label the drawing places by rule can be dragged out of the way - dimensions, elevations, ' +
      'line numbers, valve tags, support marks, bolt notes. What it labels does not move, and a leader ' +
      'follows where there is one.' }));
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Put every label back', function () {
        var n = 0;
        doc.pages.forEach(function (p) {
          p.elements.forEach(function (el2) { if (el2.lbl) { delete el2.lbl; n++; } });
        });
        app.snapshot(); app.refresh();
        app.setStatus(n ? (n + ' label' + (n === 1 ? '' : 's') + ' put back where the rules want them.')
                        : 'No labels have been moved.');
      })
    ]));

    pane.appendChild(h('h4', { text: 'Flow' }));
    pane.appendChild(h('p', { class: 'note', text:
      'Flow is not something the drawing knows, so nothing is arrowed until you say. A flow arrow ' +
      'pointing the wrong way is worse than no flow arrow.' }));
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Follow the way each run was drawn', function () {
        var n = 0;
        doc.pages.forEach(function (p) { M.pipes(p).forEach(function (pipe) { pipe.flow = 1; n++; }); });
        app.snapshot(); app.refresh();
        app.setStatus('Flow arrowed on ' + n + ' leg' + (n === 1 ? '' : 's') + '. Check it before you issue.');
      }),
      btn('Reverse them all', function () {
        doc.pages.forEach(function (p) { M.pipes(p).forEach(function (pipe) { if (pipe.flow) pipe.flow = -pipe.flow; }); });
        app.snapshot(); app.refresh();
      }),
      btn('Clear them', function () {
        doc.pages.forEach(function (p) { M.pipes(p).forEach(function (pipe) { pipe.flow = 0; }); });
        app.snapshot(); app.refresh();
      })
    ]));

    pane.appendChild(h('h4', { text: 'Elevations' }));
    pane.appendChild(check('Field isometric - no plant datum', st.fieldIso, function (v) {
      st.fieldIso = v; if (v) st.datum = 0; app.refresh(); app.snapshot(); app.stepElev(0); setup();
    }));
    pane.appendChild(row('Written', sel([
      { v: 'all', t: 'Along every run' }, { v: 'ends', t: 'At the ends of the line only' }
    ], st.elevAt || 'all', function (v) { st.elevAt = v; app.refresh(); app.snapshot(); })));
    pane.appendChild(row('Pipe elevations', sel([
      { v: 'cl', t: 'Centerline' }, { v: 'bop', t: 'Bottom of pipe' }, { v: 'off', t: 'Off' }
    ], st.showElevs || 'cl', function (v) { st.showElevs = v; app.refresh(); app.snapshot(); })));
    if (st.fieldIso) {
      pane.appendChild(h('p', { class: 'note', text:
        'Elevations are measured from where the drawing started and labelled REL, so nobody reads them ' +
        'as plant elevations. Each pipe can also have its own elevation hidden in its properties.' }));
    } else {
      pane.appendChild(row('Model zero is', lengthPicker(st.datum || 0, function (L, done) {
        st.datum = L; app.refresh(); if (done) { app.snapshot(); app.stepElev(0); }
      })));
      pane.appendChild(h('p', { class: 'note', text:
        'The plant elevation where the drawing starts. Every elevation reported - pipe, bottom of pipe, ' +
        'top of steel - is measured from it, so until it is set they are offsets rather than elevations. ' +
        'Each pipe can have its own elevation hidden in its properties.' }));
    }

    pane.appendChild(h('h4', { text: 'Highlighter' }));
    pane.appendChild(h('p', { class: 'note', text:
      'For showing which lines are in a test pack. Pick a colour, then draw with the Y tool.' }));
    pane.appendChild(wide(hlSwatches(st.hlColor, function (v) {
      st.hlColor = v; app.snapshot(); setup(); app.setTool('hl');
    })));
    pane.appendChild(row('Width', sel([
      { v: 16, t: 'Thin' }, { v: 26, t: 'Normal' }, { v: 40, t: 'Wide' }
    ], st.hlWidth || 26, function (v) { st.hlWidth = parseFloat(v); app.snapshot(); })));
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Clear every highlight', function () {
        var n = 0;
        doc.pages.forEach(function (p) {
          p.elements.filter(function (e) { return e.k === 'hl'; })
                    .forEach(function (e) { M.remove(p, e.id); n++; });
        });
        app.snapshot(); app.refresh();
        app.setStatus(n ? (n + ' highlight' + (n === 1 ? '' : 's') + ' removed.') : 'No highlights to clear.');
      }, 'danger')
    ]));

    pane.appendChild(h('h4', { text: 'Revisions' }));
    m.revisions = Array.isArray(m.revisions) ? m.revisions : [];
    if (!m.revisions.length) {
      pane.appendChild(h('p', { class: 'note', text:
        'Nothing yet, so no block is drawn. Add one and it appears above the title block, ' +
        'and the title block starts reading its rev from the latest row.' }));
    }
    var revList = h('div', { class: 'speclist' });
    m.revisions.forEach(function (r, i) {
      var box = h('div', { class: 'specRow' });
      box.appendChild(h('div', { class: 'hd' }, [
        h('b', { text: 'Rev ' + (String(r.rev || '').trim() || '-') +
                       (i === m.revisions.length - 1 ? '  (current)' : '') }),
        h('div', { class: 'rowflex', style: 'margin:0;' }, [
          btn('▲', function () {
            if (i === 0) return;
            var t = m.revisions[i - 1]; m.revisions[i - 1] = m.revisions[i]; m.revisions[i] = t;
            app.snapshot(); app.refresh(); setup();
          }),
          btn('▼', function () {
            if (i === m.revisions.length - 1) return;
            var t = m.revisions[i + 1]; m.revisions[i + 1] = m.revisions[i]; m.revisions[i] = t;
            app.snapshot(); app.refresh(); setup();
          }),
          btn('✕', function () {
            m.revisions.splice(i, 1); app.snapshot(); app.refresh(); setup();
          }, 'danger')
        ])
      ]));
      [['rev', 'Rev'], ['date', 'Date'], ['by', 'By']].forEach(function (f) {
        box.appendChild(row(f[1], textIn(r[f[0]] || '', function (v, done) {
          r[f[0]] = v; app.refresh(); if (done) { app.snapshot(); if (f[0] === 'rev') setup(); }
        })));
      });
      var ta = h('textarea', { rows: 2 });
      ta.value = r.desc || '';
      ta.addEventListener('input', function () { r.desc = ta.value; app.refresh(); });
      ta.addEventListener('change', function () { app.snapshot(); });
      box.appendChild(wide(ta));
      revList.appendChild(box);
    });
    pane.appendChild(revList);
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Add a revision', function () {
        var last = m.revisions[m.revisions.length - 1];
        /* The rev going out is the one to compare the next against. Kept
           unless somebody already recorded it themselves. */
        var outgoing = M.currentRev(doc);
        if (!(m.issued || []).some(function (x) { return String(x.rev) === String(outgoing); })) app.recordIssued(outgoing, true);
        m.revisions.push({
          rev: M.nextRev(last ? last.rev : m.rev),
          date: new Date().toISOString().slice(0, 10),
          desc: '', by: m.drawnBy || ''
        });
        app.snapshot(); app.refresh(); setup();
      }),
      btn('Triangle the current rev', function () { app.setTool('revtri'); }),
      btn('Cloud the current rev', function () { app.setTool('cloud'); }),
      btn('Clear superseded clouds', function () {
        /* What a shop actually does at each issue: last revision's clouds come
           off so the ones left are this revision's. Triangles stay - they are
           the record of what changed and when, and the block still lists it. */
        var cur = M.currentRev(doc), n = 0;
        doc.pages.forEach(function (p) {
          p.elements.filter(function (e) {
            return e.k === 'cloud' && String(e.text || '').trim() !== cur;
          }).forEach(function (e) { M.remove(p, e.id); n++; });
        });
        app.snapshot(); app.refresh();
        app.setStatus(n ? (n + ' cloud' + (n === 1 ? '' : 's') + ' from earlier revisions removed. Rev ' +
                           cur + ' clouds kept.')
                        : 'No clouds from earlier revisions.');
      })
    ]));
    /* ---- compare ---- */
    pane.appendChild(h('h4', { text: 'Compare with an issued revision' }));
    var iss = m.issued || [];
    pane.appendChild(h('p', { class: 'note', html: iss.length
      ? 'Recorded: ' + iss.map(function (x) { return '<b>Rev ' + x.rev + '</b> (' + (x.date || '?') + ')'; }).join(', ') +
        '. Compare lays the drawing as it is now over one of these: what was taken out dashed red, what changed amber, what is new green, and one click clouds it all with the current rev.'
      : 'Nothing recorded yet. When a rev goes out, record it as issued; later the drawing can be laid over it to see - and cloud - every change. Adding a revision records the one before it automatically.' }));
    var cmpRev = h('select', {});
    iss.slice().reverse().forEach(function (x) { cmpRev.appendChild(h('option', { value: x.rev, text: 'Rev ' + x.rev + ' (' + (x.date || '') + ')' })); });
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Record Rev ' + M.currentRev(doc) + ' as issued', function () { app.recordIssued(); setup(); }),
      iss.length ? cmpRev : null,
      iss.length ? btn('Compare', function () { app.compareWithIssued(cmpRev.value); }, 'primary') : null,
      btn('Compare with a file\u2026', function () { app.compareWithFile(); }),
      app.compare ? btn('Stop comparing', function () { app.stopCompare(); setup(); }) : null
    ]));

    pane.appendChild(row('Block shown on', sel([
      { v: 'all', t: 'Every sheet' }, { v: 'first', t: 'The first sheet' }
    ], st.revOn || 'all', function (v) { st.revOn = v; app.refresh(); app.snapshot(); })));
    pane.appendChild(h('p', { class: 'note', text:
      'Newest at the top, because that is what someone picking up the print is looking for - and if ' +
      'the list outgrows the block the row that drops off is the oldest. Triangles go beside what ' +
      'changed; place them with the D tool and drag them like a bubble.' }));

    pane.appendChild(h('h4', { text: 'General notes' }));
    m.notes = Array.isArray(m.notes) ? m.notes : [];
    if (!m.notes.length) {
      pane.appendChild(h('p', { class: 'note', text:
        'Nothing yet, so no block is drawn. Add a note and it appears on the sheet, numbered.' }));
    }
    var list = h('div', { class: 'speclist' });
    m.notes.forEach(function (nText, i) {
      var box = h('div', { class: 'specRow' });
      box.appendChild(h('div', { class: 'hd' }, [
        h('b', { text: 'Note ' + (i + 1) }),
        h('div', { class: 'rowflex', style: 'margin:0;' }, [
          btn('▲', function () {
            if (i === 0) return;
            var t = m.notes[i - 1]; m.notes[i - 1] = m.notes[i]; m.notes[i] = t;
            app.snapshot(); app.refresh(); setup();
          }),
          btn('▼', function () {
            if (i === m.notes.length - 1) return;
            var t = m.notes[i + 1]; m.notes[i + 1] = m.notes[i]; m.notes[i] = t;
            app.snapshot(); app.refresh(); setup();
          }),
          btn('✕', function () {
            m.notes.splice(i, 1); app.snapshot(); app.refresh(); setup();
          }, 'danger')
        ])
      ]));
      var ta = h('textarea', { rows: 2 });
      ta.value = nText || '';
      ta.addEventListener('input', function () { m.notes[i] = ta.value; app.refresh(); });
      ta.addEventListener('change', function () { app.snapshot(); });
      box.appendChild(wide(ta));
      list.appendChild(box);
    });
    pane.appendChild(list);
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Add a note', function () {
        m.notes.push(''); app.snapshot(); setup();
        var tas = $('paneSetup').querySelectorAll('.speclist textarea');
        if (tas.length) tas[tas.length - 1].focus();
      }),
      btn('Add the bolt hole note', function () {
        m.notes.push('BOLT HOLES TO STRADDLE NATURAL CENTERLINES UNLESS NOTED');
        app.snapshot(); app.refresh(); setup();
      })
    ]));
    pane.appendChild(row('Shown on', sel([
      { v: 'first', t: 'The first sheet' }, { v: 'all', t: 'Every sheet' }
    ], st.notesOn || 'first', function (v) { st.notesOn = v; app.refresh(); app.snapshot(); })));
    pane.appendChild(h('p', { class: 'note', text:
      'The block numbers the notes itself, so inserting one in the middle does not leave a drawing ' +
      'that says "see note 3" pointing at the wrong thing. It sits under the BOM and the legend, and ' +
      'says so rather than overprinting the title block if the column is full.' }));

    pane.appendChild(h('h4', { text: 'Grid and snapping' }));
    pane.appendChild(row('Grid step', sel([1, 2, 3, 6, 12, 24, 36].map(function (n) {
      return { v: n, t: n < 12 ? n + '"' : (n / 12) + "'" };
    }), st.grid, function (v) { st.grid = parseFloat(v); app.refresh(); app.snapshot(); })));
    pane.appendChild(check('Allow 45° rolls', st.allow45, function (v) {
      st.allow45 = v; app.snapshot(); props();
    }));

    pane.appendChild(h('h4', { text: 'Dimensions and coordinates' }));
    pane.appendChild(row('Units', sel([{ v: 'ft-in', t: 'Feet-inches, NPS' }, { v: 'mm', t: 'Millimetres, DN' }, { v: 'cm', t: 'Centimetres, DN' }, { v: 'm', t: 'Metres, DN' }], app.lengthFormat(), function (v) {
      app.setLengthFormat(v); setup();
    })));
    if (st.units === 'metric') pane.appendChild(h('p', { class: 'note', text: 'Lengths, dimensions and elevations show and are typed in ' + ({ mm: 'millimetres', cm: 'centimetres', m: 'metres' }[app.lengthFormat()]) + ' (a unit written in the box always wins: 3.8 m, 380 cm, 3800 mm); sizes print as DN on the BOM and pipe goes by the metre. Schedules, pressure classes, weights and pressures stay as they are - those are how the parts are bought.' }));
    pane.appendChild(check('Rescale the sheet to fit typed lengths', st.autoScale !== false, function (v) {
      st.autoScale = v; app.snapshot();
    }));
    pane.appendChild(row('Casing insulators every', textIn(st.casingSpacing || '', function (v, done) {
      if (!done) return; if (parseFloat(v) > 0) st.casingSpacing = parseFloat(v); else delete st.casingSpacing; app.snapshot(); app.refresh();
    }, { ph: '8 (ft)' })));
    pane.appendChild(row('Dimensions', sel([{ v: 'leg', t: 'One per leg' }, { v: 'string', t: 'String - to every component on the leg' }], st.dimStyle || 'leg', function (v) {
      st.dimStyle = v; app.refresh(); app.snapshot();
    })));
    pane.appendChild(check('Overall dimension over straight runs of several legs', !!st.dimOverall, function (v) { st.dimOverall = v; app.refresh(); app.snapshot(); }));
    pane.appendChild(row('Coordinates', sel([{ v: 'off', t: 'Off' }, { v: 'on', t: 'At turns, free ends, supports and nozzles' }], st.showCoords || 'off', function (v) {
      st.showCoords = v; app.refresh(); app.snapshot();
    })));
    pane.appendChild(row('East at model 0', textIn(st.coordE ? G.feetInches(st.coordE) : '', function (v, done) {
      if (!done) return; var L = String(v).trim() ? A.Tools.parseLength(String(v).replace(/^-/, '')) : 0;
      if (L != null) { st.coordE = /^\s*-/.test(v) ? -L : L; app.refresh(); app.snapshot(); }
    }, { ph: "0'-0\" - plant east of where the drawing started" })));
    pane.appendChild(row('North at model 0', textIn(st.coordN ? G.feetInches(st.coordN) : '', function (v, done) {
      if (!done) return; var L = String(v).trim() ? A.Tools.parseLength(String(v).replace(/^-/, '')) : 0;
      if (L != null) { st.coordN = /^\s*-/.test(v) ? -L : L; app.refresh(); app.snapshot(); }
    }, { ph: "0'-0\"" })));
    pane.appendChild(h('p', { class: 'note', text: 'Elevations are set from the plant datum above; east and north here do the same for coordinates.' }));

    pane.appendChild(h('h4', { text: 'What to show' }));

    /* North faces one of four ways. The whole plan turns, not the arrow: a
       drawing re-oriented this way still says east where east is, so it can be
       turned to match the plan it came off without anything in it moving. */
    /* THE LABELS ARE READ OFF THE PROJECTION, NOT GUESSED. They were written
       the obvious way first - 90 up-right, 270 down-left - and both were
       backwards, because turning the PLAN one way swings north on the SHEET the
       other. A picker that names the wrong direction is the same lie as an
       arrow that points the wrong way, arriving one step earlier.
       scripts/check-geometry-options.js pins each one. */
    pane.appendChild(row('North faces', sel([
      { v: 0,   t: 'Up and left (standard)' },
      { v: 90,  t: 'Down and left' },
      { v: 180, t: 'Down and right' },
      { v: 270, t: 'Up and right' }
    ], st.northRot || 0, function (v) {
      st.northRot = parseInt(v, 10) || 0;
      app.refresh(); app.fitView(); app.snapshot();
    })));
    pane.appendChild(h('p', { class: 'note', text:
      'Turns the sheet, not the model. East is still east - the drawing is ' +
      're-oriented, nothing in it is moved.' }));

    /* Where the arrow SITS, which is a different question from which way it
       points. The corners are the drawing area's - the right-hand column
       belongs to the BOM and the title block - so all four are always clear. */
    pane.appendChild(row('North arrow at', sel(
      Object.keys(M.NORTH_AT).map(function (k) { return { v: k, t: M.NORTH_AT[k] }; }),
      st.northAt || 'bl', function (v) { st.northAt = v; app.refresh(); app.snapshot(); })));

    /* The symbol alone. Offered as a number rather than four choices because
       an imported print can have north pointing anywhere at all. */
    var rotIn = h('input', { type: 'number', min: -360, max: 360, step: 5, value: st.northArrowRot || 0 });
    rotIn.addEventListener('input', function () {
      var n = parseFloat(rotIn.value);
      st.northArrowRot = isNaN(n) ? 0 : n;
      app.refresh();
    });
    rotIn.addEventListener('change', function () { app.snapshot(); });
    pane.appendChild(row('Turn the arrow symbol', h('div', { class: 'rowflex', style: 'margin:0;' }, [
      rotIn, h('span', { class: 'muted', text: '° clockwise' })
    ])));
    pane.appendChild(h('p', { class: 'note', text:
      'Turns ONLY the picture of the arrow. On a drawing made here leave it at 0 - "North faces" above ' +
      'turns the arrow and the drawing together, so they cannot disagree. This is for a sheet over an ' +
      'imported print, where the print has already decided which way north is.' }));

    [['showGrid', 'Isometric grid'], ['showDims', 'Pipe dimensions'], ['showWelds', 'Weld points'],
     ['showBom', 'BOM block on the sheet'], ['showLegend', 'Symbol legend on the sheet'],
     ['showTitleBlock', 'Title block'], ['showNorth', 'North arrow'], ['showScale', 'Graphic scale bar on the drawing'], ['showGrade', 'Below-ground pipe dashed, grade marks and line key'],
     ['showLineNos', 'Line numbers along the runs'], ['showTags', 'Valve tags and component tags'],
     ['showSupports', 'Pipe supports'], ['showSupportElev', 'Steel elevation under each support mark'],
     ['showFlow', 'Flow arrows'], ['showSpools', 'Spool numbers'], ['showNotes', 'General notes block'],
     ['showRevBlock', 'Revision block'], ['showRevTris', 'Revision triangles'],
     ['showSkew', 'Skew triangles on offsets'], ['showStamps', 'Stamps'],
     ['showInsul', 'Insulation and heat tracing on the runs'], ['showSlope', 'Slope arrows'],
     ['showClouds', 'Revision clouds'], ['showHighlights', 'Highlighter'],
     ['boltNoteAll', 'Note bolt holes on every flange, not just the odd one'],
     ['deductTakeouts', 'Subtract fitting take-outs from cut length'],
     ['autoGaskets', 'Gaskets and stud bolts from flanged joints'],
     ['autoValveTags', 'Tag a valve as it is placed']].forEach(function (f) {
      pane.appendChild(check(f[1], st[f[0]], function (v) {
        st[f[0]] = v; app.refresh(); app.snapshot();
      }));
    });

    pane.appendChild(h('h4', { text: 'Item balloons (BOM numbers)' }));
    pane.appendChild(check('Item balloons on the drawing - BOM item number and arrow on every item', !!st.itemTags, function (v) {
      st.itemTags = v; app.refresh(); app.snapshot();
    }));
    pane.appendChild(row('Balloon size', sel([10, 12, 13, 15, 18].map(function (n) {
      return { v: n, t: (n / 50).toFixed(2) + '" dia' };
    }), st.itemR || 13, function (v) { st.itemR = parseFloat(v); app.snapshot(); app.refresh(); })));
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Put every balloon back on this sheet', function () {
        var r = M.resetItems(app.doc, app.page()); app.snapshot(); app.refresh();
        app.setStatus(r.added + ' item balloons placed afresh.');
      })
    ]));
    pane.appendChild(h('p', { class: 'note', text: 'One balloon per fitting, valve, olet and support, one per pipe line, and a stacked balloon at each bolted joint (flange, gasket, studs). ' +
      'The numbers are the BOM\u2019s and renumber with it. Drag a balloon clear, or select it and press Delete to take it off.' }));

    pane.appendChild(h('h4', { text: 'Callouts' }));
    pane.appendChild(row('Circle size', sel([16, 20, 24, 28, 34, 40].map(function (n) {
      return { v: n, t: (n / 50).toFixed(2) + '" dia' };
    }), st.calloutR, function (v) { st.calloutR = parseFloat(v); app.snapshot(); })));
    pane.appendChild(check('Flanged valves come with their mating flanges', st.autoValveFlanges !== false, function (v) {
      st.autoValveFlanges = v; app.snapshot();
    }));
    pane.appendChild(check('Welder, date and X-ray no. on weld bubbles', st.showWeldInfo !== false, function (v) {
      st.showWeldInfo = v; app.snapshot(); app.refresh();
    }));
    pane.appendChild(check('NDE triangles beside weld bubbles', st.showNdeTri !== false, function (v) {
      st.showNdeTri = v; app.snapshot(); app.refresh();
    }));
    pane.appendChild(check('Key to the NDE colours on the sheet', st.showNdeLegend !== false, function (v) {
      st.showNdeLegend = v; app.snapshot(); app.refresh();
    }));
    pane.appendChild(ndeColourEditor());
    pane.appendChild(row('Weld prefix', textIn(st.weldPrefix, function (v) { st.weldPrefix = v; })));
    pane.appendChild(row('Next weld no', textIn(st.nextWeld, function (v) {
      var n = parseInt(v, 10); if (!isNaN(n)) st.nextWeld = n;
    })));
    pane.appendChild(row('Next heat no', textIn(st.nextMat, function (v) {
      var n = parseInt(v, 10); if (!isNaN(n)) st.nextMat = n;
    })));

    pane.appendChild(h('h4', { text: 'Line specs' }));
    var list = h('div', { class: 'speclist' });
    doc.specs.forEach(function (s, i) {
      var box = h('div', { class: 'specRow' });
      box.appendChild(h('div', { class: 'hd' }, [
        h('b', { text: s.name || s.id }),
        btn('✕', function () {
          if (doc.specs.length === 1) return;
          doc.specs.splice(i, 1);
          if (doc.active.spec === s.id) doc.active.spec = doc.specs[0].id;
          app.snapshot(); app.syncTop(); setup();
        }, 'danger')
      ]));
      [['name', 'Name'], ['desc', 'Description'], ['mat', 'Pipe material'], ['fittingMat', 'Fitting material'],
       ['flangeMat', 'Flange material'], ['valveMat', 'Valve body'], ['boltMat', 'Bolting'], ['gasket', 'Gasket']].forEach(function (f) {
        box.appendChild(row(f[1], textIn(s[f[0]], function (v, done) {
          s[f[0]] = v; if (done) { app.snapshot(); app.refresh(); app.syncTop(); }
        })));
      });
      box.appendChild(row('Material type', sel(C.MAT_TYPES, C.matTypeOf(s), function (v) {
        s.matType = v; app.snapshot(); app.syncTop(); setup();
      })));
      box.appendChild(row('Default sch', sel((C.isHdpe(s.mat) || C.isFused(s.ends) ? C.SCHED_DR : C.isDuctile(s.mat) ? C.SCHED_DI : C.SCHEDULES).map(function (x) { return { v: x, t: C.schedOptLabel(x) }; }), s.sched, function (v) {
        s.sched = v; app.snapshot();
      })));
      box.appendChild(row('Rating', sel(C.RATINGS, s.rating, function (v) { s.rating = v; app.snapshot(); app.refresh(); })));
      box.appendChild(row('Default ends', sel(C.ENDS, s.ends || 'BW', function (v) {
        s.ends = v; app.snapshot();
      })));
      box.appendChild(row('Flange face', sel([{ v: 'RF', t: 'Raised face' }, { v: 'FF', t: 'Flat face' }, { v: 'RTJ', t: 'Ring joint' }], s.face || 'RF', function (v) {
        if (v === 'RF') delete s.face; else s.face = v; app.snapshot(); app.refresh();
      })));
      box.appendChild(wide(check('Insulating kit on every flanged joint (CP isolation, dissimilar metals)', s.insKit, function (v) {
        if (v) s.insKit = true; else delete s.insKit; app.snapshot(); app.refresh();
      })));
      if (C.isDuctile(s.mat) || s.ends === 'MJ' || s.ends === 'PO') box.appendChild(wide(check('Restrained joints (MJ retainer glands, restrained push-on gaskets)', s.restrained, function (v) {
        if (v) s.restrained = true; else delete s.restrained; app.snapshot(); app.refresh();
      })));
      [['designP', 'Design P (psig)', 'from line data'], ['allowS', 'Allowable S (psi)', '20000'], ['jointE', 'Joint factor E', '1.0'], ['corrAllow', 'Corrosion allow. (in)', '0.0625']].forEach(function (f) {
        box.appendChild(row(f[1], textIn(s[f[0]] == null ? '' : s[f[0]], function (v, done) {
          if (!done) return; if (String(v).trim() === '') delete s[f[0]]; else s[f[0]] = String(v).trim(); app.snapshot(); setup();
        }, { ph: f[2] })));
      });
      box.appendChild(row('WPS', textIn(s.wps || '', function (v, done) { if (v) s.wps = v; else delete s.wps; if (done) app.snapshot(); }, { ph: 'WPS for this line class' })));
      box.appendChild(row('NDE % required', textIn(s.ndePct == null ? '' : s.ndePct, function (v, done) {
        if (!done) return;
        if (String(v).trim() === '') delete s.ndePct; else s.ndePct = parseFloat(v) || 0;
        app.snapshot();
      }, { ph: (st.ndePct || 0) + ' (drawing default)' })));
      list.appendChild(box);
    });
    pane.appendChild(list);

    /* ---- wall thickness screening ---- */
    pane.appendChild(h('h4', { text: 'Wall thickness check (B31.3)' }));
    var wc = A.Pkg.wallCheck(doc);
    if (!wc.length) pane.appendChild(h('p', { class: 'note', text: 'Draw some pipe and every size and schedule on the drawing is checked here.' }));
    else {
      var wt = h('table', { class: 'wl' });
      wt.appendChild(h('thead', {}, [h('tr', {}, ['Spec', 'Size', 'Sch', 'P', 'Req t', 'Min t', ''].map(function (x) { return h('th', { text: x }); }))]));
      var wb = h('tbody');
      wc.forEach(function (r) {
        wb.appendChild(h('tr', { class: r.status === 'UNDER' ? 'bad' : '' }, [
          h('td', { text: r.spec }), h('td', { text: r.size + '"' }), h('td', { text: r.sched }),
          h('td', { text: isNaN(r.P) ? '-' : String(r.P) }), h('td', { text: r.treq ? r.treq.toFixed(3) : '-' }), h('td', { text: r.tmin.toFixed(3) }),
          h('td', { class: r.status === 'UNDER' ? 'bad' : r.status === 'OK' ? 'good' : 'muted', text: r.status })
        ]));
      });
      wt.appendChild(wb);
      pane.appendChild(h('div', { class: 'wlscroll' }, [wt]));
      pane.appendChild(h('p', { class: 'note', text: 'Required t = PD / 2(SEW + PY) + c (B31.3 304.1.2) against nominal wall less 12.5% mill tolerance. S, E and c from each spec above - check S against B31.3 Table A-1 at your design temperature. A screening check that the schedule is in range, not the design calculation.' }));
    }
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Add a spec', function () {
        var cs = C.CS_PARTS;
        doc.specs.push({
          id: M.uid('sp'), name: 'NEW-150', desc: '', mat: 'A106 GR B',
          fittingMat: 'A234 WPB', flangeMat: cs.flangeMat, valveMat: cs.valveMat,
          boltMat: cs.boltMat, gasket: cs.gasket, sched: '40', rating: '150#'
        });
        app.snapshot(); app.syncTop(); setup();
      })
    ]));

    pane.appendChild(h('h4', { text: 'Specs, item codes and line list from a spreadsheet' }));
    pane.appendChild(h('p', { class: 'note', html:
      'Import a <b>CSV</b> (in Excel: File &gt; Save As &gt; CSV). Iso Sketch works out what it is from the headings: a spec sheet ' +
      '(SPEC, RATING, SCHEDULE, PIPE, FITTINGS, FLANGES...), an item code list (SPEC, COMPONENT, SIZE, SIZE 2, CODE, DESCRIPTION) or a line list ' +
      '(LINE NO, SIZE, SPEC, SERVICE, DESIGN P, TEST P...). The easiest template is an export of what this drawing already has - fill it in and import it back.' }));
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Import a CSV\u2026', function () { app.importDataCsv(); }, 'primary'),
      btn('Export specs', function () { app.exportSpecsCsv(); }),
      btn('Export item codes (BOM)', function () { app.exportCodesCsv(); }),
      btn('Export line list', function () { app.exportLinesCsv(); })
    ]));
    var nCodes = (doc.codes || []).length;
    if (nCodes) pane.appendChild(h('div', { class: 'rowflex' }, [
      h('span', { class: 'muted', text: nCodes + ' item code' + (nCodes === 1 ? '' : 's') + ' on file.' }),
      btn('Clear the codes', function () { doc.codes = []; app.snapshot(); app.refresh(); setup(); }, 'danger')
    ]));
    var lines = doc.lines || [];
    if (lines.length) {
      var lsel = h('select', {});
      lines.forEach(function (ln) { lsel.appendChild(h('option', { value: ln.line, text: ln.line + (ln.service ? ' - ' + ln.service : ''), selected: ln.line === m.lineNo })); });
      pane.appendChild(row('Line on this drawing', lsel));
      pane.appendChild(h('div', { class: 'rowflex' }, [
        btn('Apply the line', function () {
          var ln = lines.filter(function (x) { return x.line === lsel.value; })[0];
          A.Data.applyLine(doc, ln); app.snapshot(); app.syncTop(); app.refresh(); setup();
          toast('Line ' + ln.line + ' applied: title block, spec and size, and the line data block.', 'ok');
        }, 'primary'),
        m.lineData ? btn('Take the line data block off', function () { delete m.lineData; app.snapshot(); app.refresh(); setup(); }) : null
      ]));
    }

    pane.appendChild(h('h4', { text: 'Drawing' }));
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Export sheet as SVG', function () { app.exportSvg(); }),
      btn('Export BOM CSV', function () { app.exportCsv(); }),
      btn('Load the sample spool', function () {
        if (!confirm('Replace the current drawing with the sample?')) return;
        app.loadSample();
      })
    ]));
  }

  /* ---- the new-drawing assistant ----

     One card, asked once, when a drawing is started: what it is, who it is
     for, what size pipe it mostly is, and whether it is a field sketch or an
     engineered iso with a datum. Everything on it is in Setup too; this
     exists because a drawing that starts with an empty title block gets
     issued with an empty title block. Skip is always there - somebody
     sketching a tie-in on a tailgate does not want a form first. */
  function wizard(opts) {
    opts = opts || {};
    var doc = app.doc, m = doc.meta, st = doc.settings;
    var old = $('isk-wizard');
    if (old) old.parentNode.removeChild(old);
    closeModal('isk-start');

    var fields = {};
    function fld(label, key, ph, type) {
      var i = h('input', { value: m[key] == null ? '' : m[key], placeholder: ph || '', type: type || 'text' });
      fields[key] = i;
      return row(label, i);
    }
    var sizeS = sel(sizeOpts(), doc.active.size, function (v) { doc.active.size = v; });
    var specS = sel(specOpts(), doc.active.spec, function (v) {
      if (app.setActiveSpec && app.doc === doc) { app.setActiveSpec(v); return; }
      doc.active.spec = v; var sp = M.specOf(doc, v);
      if (sp && sp.sched) doc.active.sched = sp.sched;
      if (sp && sp.ends) doc.active.ends = sp.ends;
    });
    var scaleS = sel(M.SCALES.map(function (s) { return { v: s.v, t: s.k }; }), app.page().scale, function (v) {
      app.page().scale = parseFloat(v);
    });
    var fieldC = h('input', { type: 'checkbox', checked: !!st.fieldIso });
    var logoBtn = btn(m.logo ? 'Change the logo\u2026' : 'Add a logo\u2026', function () { logoIn.click(); });
    var logoIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/svg+xml,image/gif,image/webp', hidden: true });
    var logoNote = h('span', { class: 'muted', text: m.logo ? 'logo set' : 'none' });
    logoIn.addEventListener('change', function () {
      var f = logoIn.files && logoIn.files[0];
      if (!f) return;
      if (f.size > 1.5 * 1024 * 1024) { logoNote.textContent = 'too big - keep it under 1.5 MB'; return; }
      var fr = new FileReader();
      fr.onload = function () { m.logo = String(fr.result); m.logoMode = 'custom'; logoNote.textContent = f.name; logoBtn.textContent = 'Change the logo\u2026'; };
      fr.readAsDataURL(f);
    });

    var card = h('div', { class: 'wizcard' }, [
      h('h3', { text: opts.title || 'New drawing' }),
      h('p', { class: 'note', text:
        'Fill in what goes in the title block. All of it can be changed later under Setup.' }),
      h('div', { class: 'wizgrid' }, [
        fld('Project', 'project', 'PUMP STATION 12'),
        fld('Client', 'client', ''),
        fld('Line number', 'lineNo', '6"-P-1201-CS150'),
        fld('Drawing no.', 'drawingNo', 'ISO-1201'),
        fld('Service / area', 'service', 'CRUDE / AREA 200'),
        fld('Drawn by', 'drawnBy', ''),
        fld('Date', 'date', '', 'date'),
        row('Pipe size', sizeS),
        row('Spec', specS),
        row('Scale', scaleS),
        row('Logo', h('div', { class: 'rowflex', style: 'margin:0;' }, [logoBtn, logoNote, logoIn]))
      ]),
      h('label', { class: 'check' }, [fieldC, h('span', { text:
        'Field isometric - no plant datum, elevations relative to where the drawing starts' })]),
      h('div', { class: 'rowflex wizbtns' }, [
        btn(opts.okLabel || 'Start drawing', function () { done(true); }, 'primary'),
        btn(opts.skipLabel || 'Skip', function () { done(false); })
      ])
    ]);
    var wrap = h('div', { id: 'isk-wizard', class: 'wizwrap' }, [card]);
    wrap.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); done(false); }
      if (e.key === 'Enter' && (e.target.tagName || '').toLowerCase() === 'input' && e.target.type !== 'file') { e.preventDefault(); done(true); }
    });
    (app.rootEl || document.body).appendChild(wrap);
    setTimeout(function () { fields.project.focus(); }, 0);

    function done(save) {
      if (save) {
        Object.keys(fields).forEach(function (k) { m[k] = fields[k].value; });
        st.fieldIso = fieldC.checked;
        if (st.fieldIso) st.datum = 0;
      }
      wrap.parentNode.removeChild(wrap);
      app.syncTop(); app.refresh(); app.snapshot();
      refreshPlacementPanes();
      var t = document.querySelector('#side .tab.active');
      if (t && t.getAttribute('data-pane') === 'paneSetup') setup();
      app.setStatus(save ? 'Title block filled in. Pick the Pipe tool and click to start the run.'
                         : 'Skipped - the title block is under Setup whenever you want it.');
      if (save) toast('Title block filled in.', 'ok');
      if (opts.then) opts.then(save);
      if (app.chrome && !opts.title) setTimeout(function () { tour(false); }, 350);
    }
  }

  function activePane() {
    var t = document.querySelector('#side .tab.active');
    return t ? t.getAttribute('data-pane') : 'paneProps';
  }

  function refreshActivePane() {
    var p = activePane();
    if (p === 'paneBom') bom();
    else if (p === 'paneSheets') sheets();
    else if (p === 'paneReg') register();
  }

  /* Properties and Components both mirror the topbar's spec, size, schedule and
     ends. Changing one and leaving the other showing the old value is two
     controls disagreeing on screen about the same setting. */
  function refreshPlacementPanes() {
    var p = activePane();
    if (p === 'paneProps') props();
    else if (p === 'paneParts') parts();
  }

  function init(a) {
    app = a;
    rail();
    document.querySelectorAll('#side .tab').forEach(function (t) {
      t.addEventListener('click', function () {
        document.querySelectorAll('#side .tab').forEach(function (x) { x.classList.remove('active'); });
        document.querySelectorAll('#side .pane').forEach(function (x) { x.classList.remove('active'); });
        t.classList.add('active');
        var pane = $(t.getAttribute('data-pane'));
        pane.classList.add('active');
        var id = t.getAttribute('data-pane');
        if (id === 'paneProps') props();
        else if (id === 'paneParts') parts();
        else if (id === 'paneBom') bom();
        else if (id === 'paneReg') register();
        else if (id === 'paneSheets') sheets();
        else if (id === 'paneSetup') setup();
      });
    });
    sideAuto();
  }

  /* ---- the side panel can auto-hide ----
     Pinned (the default) it is a column beside the drawing. Unpinned, the
     drawing gets the full width and the panel waits as a tab on the right
     edge: point at the tab (or tap it) and it slides out over the drawing,
     move off it and it slides away again. It stays out while you are typing
     in it, and it comes out by itself when something asks for Properties
     (a double-click). Remembered per computer. */
  var sideState = { auto: false, timer: null };
  function sideIsAuto() { return sideState.auto; }
  function sideShow(on) {
    var side = $('side');
    if (!side || !sideState.auto) return;
    clearTimeout(sideState.timer);
    side.classList.toggle('show', !!on);
    var hd = $('sideHandle'); if (hd) hd.classList.toggle('gone', !!on);
  }
  function sideHideSoon(ms) {
    clearTimeout(sideState.timer);
    sideState.timer = setTimeout(function () {
      var side = $('side'), ae = document.activeElement;
      /* Not while a field in it is being typed in, or a dropdown is open. */
      if (side && ae && side.contains(ae) && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) { sideHideSoon(900); return; }
      if (side && side.matches(':hover')) return;
      if ($('sideHandle') && $('sideHandle').matches(':hover')) return;
      sideShow(false);
    }, ms == null ? 450 : ms);
  }
  function setSideAuto(on, quiet) {
    sideState.auto = !!on;
    var root = app.rootEl || document.body, side = $('side');
    root.classList.toggle('side-auto', sideState.auto);
    if (side) side.classList.remove('show');
    var hd = $('sideHandle'); if (hd) hd.classList.remove('gone');
    var pb = $('sidePin');
    if (pb) {
      pb.innerHTML = ''; pb.appendChild(ico(sideState.auto ? 'unpin' : 'pin'));
      pb.title = sideState.auto ? 'Auto-hide is on - click to keep the panel open beside the drawing' : 'Auto-hide the panel - the drawing gets the full width';
    }
    try { localStorage.setItem('isk-side-auto', sideState.auto ? '1' : ''); } catch (e) { /* storage off */ }
    if (!quiet && app.fitView) app.fitView(); else if (app.applyView) app.applyView();
    if (!quiet) toast(sideState.auto ? 'Panel auto-hides. Point at the tab on the right edge to bring it out.' : 'Panel pinned beside the drawing.', 'ok');
  }
  function sideAuto() {
    var side = $('side'), main = $('main');
    if (!side || !main || $('sideHandle')) return;
    var tabs = side.querySelector('.tabs');
    if (tabs) {
      var pb = h('button', { id: 'sidePin', class: 'tab pin', onclick: function () { setSideAuto(!sideState.auto); } });
      tabs.appendChild(pb);
    }
    var hd = h('div', { id: 'sideHandle', title: 'Properties, components, BOM, register, sheets, setup' }, [ico('left'), h('span', { text: 'PANEL' })]);
    main.appendChild(hd);
    var openT = null;
    hd.addEventListener('mouseenter', function () { clearTimeout(openT); openT = setTimeout(function () { sideShow(true); }, 160); });
    hd.addEventListener('mouseleave', function () { clearTimeout(openT); if (side.classList.contains('show')) sideHideSoon(700); });
    hd.addEventListener('click', function () { sideShow(true); });
    side.addEventListener('mouseenter', function () { if (sideState.auto) clearTimeout(sideState.timer); });
    side.addEventListener('mouseleave', function () { if (sideState.auto) sideHideSoon(); });
    /* Back to the drawing: a press on the sheet puts it away. */
    var stage = $('stage');
    if (stage) stage.addEventListener('pointerdown', function () { if (sideState.auto && side.classList.contains('show')) sideShow(false); }, true);
    var on = false;
    try { on = localStorage.getItem('isk-side-auto') === '1'; } catch (e) { on = false; }
    setSideAuto(on, true);
    /* Anything that asks for Properties brings the panel out. */
    var fp = app.focusProperties;
    if (fp) app.focusProperties = function () { fp.apply(app, arguments); if (sideState.auto) { sideShow(true); sideHideSoon(4000); } };
  }

  /* =====================================================================
     THE CHROME. Everything below is the frame round the drawing: the tool
     rail, the sheet tabs, toasts, the start screen, the shortcut sheet, the
     command palette and the first-run tour. None of it touches the document
     except through app.*, so a host that embeds the editor can leave any of
     it out by not calling it.
     ===================================================================== */

  /* ---- icons ----
     24 x 24 stroke icons, drawn to read at 22 px on the rail and 15 px on a
     button. Each is the INNER markup of an svg; ico() wraps it. Kept as
     strings rather than a sprite so they travel with the one file that uses
     them. */
  var ICONS = {
    select: '<path d="M5 3l14 8-6 2-3 6z"/>',
    lasso: '<path d="M4 6h5M15 6h5M4 18h5M15 18h5M4 6v5M4 13v5M20 6v5M20 13v5" stroke-dasharray="0"/><path d="M8 9l4 7 2-3 3 1"/>',
    pipe: '<path d="M3 15l7-7h11"/><path d="M3 19l7-7h11" /><path d="M3 15v4M21 8v4"/>',
    fit: '<path d="M3 17h7a3 3 0 0 0 3-3V7"/><path d="M3 20h7a6 6 0 0 0 6-6V4"/><path d="M3 17v3M13 4h3"/>',
    olet: '<path d="M3 15h18"/><path d="M3 19h18"/><path d="M10 15V8h4v7"/><path d="M8 8h8"/>',
    weld: '<circle cx="12" cy="12" r="7"/><path d="M12 5v14M5 12h14" stroke-width="1.2"/>',
    mat: '<circle cx="12" cy="12" r="7"/><path d="M9 15V9l3 3 3-3v6" stroke-width="1.6"/>',
    flg: '<path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><path d="M8 12h8" stroke-width="1.6"/>',
    sup: '<path d="M3 9h18"/><path d="M8 9v9M16 9v9"/><path d="M5 18h6M13 18h6"/><path d="M8 13h8"/>',
    fw: '<circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
    note: '<path d="M5 5h14"/><path d="M12 5v14"/><path d="M9 19h6"/>',
    revtri: '<path d="M12 4l9 16H3z"/><path d="M12 10v5" stroke-width="1.6"/>',
    cloud: '<path d="M7 17a3 3 0 0 1-1-5.8A4 4 0 0 1 13 8a3.5 3.5 0 0 1 5 3.2A3 3 0 0 1 17 17z"/>',
    hl: '<path d="M4 20h16"/><path d="M8 16l-2-2L15 5l3 3-9 9z"/><path d="M6 14l4 4"/>',
    cont: '<path d="M4 12h12"/><path d="M12 7l5 5-5 5"/><path d="M20 5v14"/>',
    pan: '<path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11"/><path d="M11 10V5a1.5 1.5 0 0 1 3 0v6"/><path d="M14 11V6.5a1.5 1.5 0 0 1 3 0V12"/><path d="M17 11.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-2.5a6 6 0 0 1-4.9-2.5L4 14a1.6 1.6 0 0 1 2.6-1.8L8 14"/>',
    center: '<circle cx="12" cy="12" r="3"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4"/>',
    fitview: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
    zoom100: '<text x="12" y="16" font-size="11" font-weight="700" text-anchor="middle" fill="currentColor" stroke="none">1:1</text>',
    file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
    folder: '<path d="M3 6h6l2 2h10v11H3z"/>',
    pdf: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path d="M9 15v-4h1.5a1.5 1.5 0 0 1 0 3H9M13 11v4h1a2 2 0 0 0 0-4z" stroke-width="1.4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    sample: '<path d="M4 16l6-6 4 4 6-6"/><path d="M4 20h16"/>',
    check: '<path d="M5 12l5 5L20 7"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    warn: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    pencil: '<path d="M4 20l4-1L19 8l-3-3L5 16z"/><path d="M14 7l3 3"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5h10"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    left: '<path d="M14 6l-6 6 6 6"/>',
    right: '<path d="M10 6l6 6-6 6"/>',
    pin: '<path d="M9 3h6l-1 6 3 3H7l3-3z"/><path d="M12 15v6"/>',
    unpin: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/><path d="M9 10l-2 2 2 2"/>',
    sheet: '<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M14 14h5v3"/>',
    map: '<rect x="3" y="5" width="18" height="14" rx="1"/><circle cx="9" cy="11" r="2"/><circle cx="15" cy="14" r="2"/><path d="M11 11l2 3"/>',
    stamp: '<rect x="3" y="13" width="18" height="6" rx="1"/><path d="M9 13v-3a3 3 0 1 1 6 0v3"/><path d="M6 21h12"/>',
    meas: '<path d="M3 17L17 3l4 4L7 21z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/>',
    cal: '<path d="M4 16h16"/><path d="M4 12v8M20 12v8"/><path d="M8 16v-2M12 16v-3M16 16v-2"/><path d="M9 6l3-3 3 3M12 3v7"/>',
    flag: '<path d="M5 21V4"/><path d="M5 4h12l-3 4 3 4H5"/>',
    image: '<rect x="3" y="6" width="18" height="13" rx="2"/><circle cx="12" cy="12.5" r="3.2"/><path d="M8 6l1.5-2h5L16 6"/>',
    spool: '<path d="M3 17h6l5-6h7"/><circle cx="3" cy="17" r="1.6"/><circle cx="21" cy="11" r="1.6"/><path d="M6 20h4M14 8h4" stroke-width="1.4"/>',
    offset: '<path d="M3 18h6l6-8h6"/><path d="M9 18l6-8v8z" stroke-width="1.2"/>',
    log: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/>'
  };
  function ico(name, cls) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    if (cls) s.setAttribute('class', cls);
    s.innerHTML = ICONS[name] || ICONS.info;
    return s;
  }

  /* ---- the tool rail ----
     One table drives the rail, the shortcut sheet and the palette, so a tool
     added here is on all three. `act` buttons call app.* rather than picking
     a tool. */
  var RAIL = [
    { cap: 'Draw', tools: [
      { id: 'select', key: 'V', label: 'Select', title: 'Click to select, drag to move. Shift+drag boxes a selection.' },
      { id: 'lasso', key: 'A', label: 'Lasso', title: 'Drag a box round several things to select them all' },
      { id: 'pipe', key: 'P', label: 'Pipe', title: 'Click the start, then each corner. Type a length to be exact.' },
      { id: 'fit', key: 'C', label: 'Component', title: 'Elbows, tees, valves, flanges, reducers - pick one on the Components tab' },
      { id: 'olet', key: 'O', label: 'Olet', title: 'A branch connection on a run' },
      { id: 'sup', key: 'S', label: 'Support', title: 'A support, hanger or guide on a run' }
    ] },
    { cap: 'Callouts', tools: [
      { id: 'weld', key: 'W', label: 'Weld', cls: 'weld', title: 'Red weld bubble: weld number, stencil, date, NDE' },
      { id: 'mat', key: 'M', label: 'Material', cls: 'mat', title: 'Blue material bubble: heat number' },
      { id: 'flg', key: 'B', label: 'Flange', cls: 'flg', title: 'Green flange hexagon: bolts, torque, sign-off' },
      { id: 'fw', key: '', label: 'Field weld', title: 'Mark a joint as a field weld - it ends a spool' }
    ] },
    { cap: 'Mark-up', tools: [
      { id: 'note', key: 'T', label: 'Text', title: 'A line of text' },
      { id: 'revtri', key: 'D', label: 'Rev △', title: 'Revision triangle' },
      { id: 'cloud', key: 'L', label: 'Cloud', title: 'Revision cloud round a change' },
      { id: 'hl', key: 'Y', label: 'Highlight', title: 'Highlighter - draw over what was done or checked' },
      { id: 'stamp', key: 'K', label: 'Stamp', title: 'AS-BUILT, FIELD VERIFIED, APPROVED or VOID stamp with name and date' },
      { id: 'meas', key: 'U', label: 'Measure', title: 'Measure on the sheet - calibrate it on an imported print by measuring something you know' },
      { id: 'cal', key: 'I', label: 'Calibrate', title: 'Set an imported print\u2019s scale: click both ends of a leg you know the length of (or drag along it) and type that length. Redlines then draw at the print\u2019s scale.' },
      { id: 'cont', key: '', label: 'Continue', title: 'Run the spool off onto the next sheet' }
    ] },
    { cap: 'View', tools: [
      { id: 'pan', key: 'H', label: 'Pan', title: 'Drag to move the view. With any other tool: right-drag, middle-drag or Space+drag. Wheel zooms.' },
      { act: 'center', icon: 'center', label: 'Center', title: 'Put the drawing in the middle of the sheet and fit the sheet to the window' },
      { act: 'fit-view', icon: 'fitview', label: 'Fit', title: 'Fit the whole sheet in the window' },
      { act: 'zoom100', icon: 'zoom100', label: 'Actual', title: 'Actual size, 1:1' }
    ] }
  ];

  function rail() {
    var nav = $('toolrail');
    if (!nav) return;
    clear(nav);
    RAIL.forEach(function (grp, gi) {
      if (gi) nav.appendChild(h('div', { class: 'railsep' }));
      nav.appendChild(h('div', { class: 'railcap', text: grp.cap }));
      grp.tools.forEach(function (t) {
        var b = h('button', {
          class: 'tool' + (t.cls ? ' ' + t.cls : '') + (t.act ? ' ghost' : ''),
          'data-tool': t.id || null, 'data-act': t.act || null,
          title: t.title + (t.key ? '  (' + t.key + ')' : '')
        }, [ico(t.icon || t.id), h('span', { text: t.label })]);
        if (t.key) b.appendChild(h('kbd', { text: t.key }));
        nav.appendChild(b);
      });
    });
  }

  /* The colour swatches on the drawing-defaults strip. */
  function syncBar() {
    var host = $('barColors');
    if (!host) return;
    clear(host);
    host.style.display = 'inline-flex'; host.style.alignItems = 'center';
    var wrap = h('div', { class: 'dirs', style: 'display:flex;gap:3px;' });
    M.PIPE_COLORS.forEach(function (c) {
      var on = String(app.doc.active.color || '').toLowerCase() === c.v.toLowerCase();
      wrap.appendChild(h('button', {
        class: 'dirbtn' + (on ? ' active' : ''), title: c.t + (c.v ? '' : ' (black on paper)'),
        style: (c.v ? 'background:' + c.v + ';color:#fff;' : '') + 'width:26px;height:24px;padding:0;',
        text: c.v ? c.t.slice(0, 1) : 'I',
        onclick: function () { app.doc.active.color = c.v; syncBar(); refreshPlacementPanes(); }
      }));
    });
    host.appendChild(wrap);
    /* Fittings: "=" is the pipe's colour, then the same six. */
    var fc = app.doc.active.fitColor == null ? 'pipe' : app.doc.active.fitColor;
    var fw = h('div', { class: 'dirs', style: 'display:flex;gap:3px;margin-left:8px;align-items:center;' });
    fw.appendChild(h('span', { class: 'muted', style: 'font-size:11px;margin-right:2px', text: 'Fittings' }));
    [{ v: 'pipe', t: 'Same as the pipe' }].concat(M.PIPE_COLORS).forEach(function (c) {
      var on = String(fc || '').toLowerCase() === c.v.toLowerCase();
      fw.appendChild(h('button', {
        class: 'dirbtn' + (on ? ' active' : ''), title: 'Fittings: ' + c.t + (c.v === '' ? ' (black on paper)' : ''),
        style: (c.v && c.v !== 'pipe' ? 'background:' + c.v + ';color:#fff;' : '') + 'width:26px;height:24px;padding:0;',
        text: c.v === 'pipe' ? '=' : (c.v ? c.t.slice(0, 1) : 'I'),
        onclick: function () { app.doc.active.fitColor = c.v; syncBar(); refreshPlacementPanes(); }
      }));
    });
    host.appendChild(fw);
  }

  /* ---- toasts ----
     Confirmation of something that just happened, gone in a few seconds. The
     status bar still gets the same words, for anybody who looked away. */
  function toast(msg, kind, ms) {
    var host = $('toasts');
    if (!host) return;
    var t = h('div', { class: 'toast ' + (kind || '') }, [
      ico(kind === 'ok' ? 'check' : kind === 'err' ? 'x' : kind === 'warn' ? 'warn' : 'info'),
      h('span', { text: msg })
    ]);
    host.appendChild(t);
    while (host.children.length > 4) host.removeChild(host.firstChild);
    setTimeout(function () {
      t.classList.add('out');
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 240);
    }, ms || 3200);
  }

  /* ---- right-click menu ---- */
  function closeMenus() {
    document.querySelectorAll('.isk-root .ctxmenu').forEach(function (m) { if (m._isk_off) m._isk_off(); if (m.parentNode) m.parentNode.removeChild(m); });
  }
  /* A right-click menu. Items are { label, run, icon, cls, disabled, key,
     swatch } or { title } for a heading, '-' for a rule, and { label, sub }
     for a fly-out: hovering or clicking it opens the sub-list beside it,
     which is how a CAD menu behaves and how people will expect this one to. */
  function ctxmenu(x, y, items) {
    closeMenus();
    var root = app.rootEl || document.body;
    var rr = root.getBoundingClientRect();
    var subOpen = null;

    function build(list, isSub) {
      var m = h('div', { class: 'ctxmenu' + (isSub ? ' sub' : '') });
      list.forEach(function (it) {
        if (!it) return;
        if (it === '-') { m.appendChild(h('div', { class: 'hr' })); return; }
        if (it.title) { m.appendChild(h('div', { class: 'mtitle', text: it.title, title: it.title })); return; }
        var kids = [];
        if (it.swatch != null) kids.push(h('span', { class: 'sw', style: 'background:' + (it.swatch || 'currentColor') }));
        else kids.push(it.icon ? ico(it.icon, 'mi') : h('span', { class: 'mi-sp' }));
        kids.push(h('span', { class: 'ml', text: it.label }));
        if (it.key) kids.push(h('kbd', { class: 'mk', text: it.key }));
        if (it.sub) kids.push(h('span', { class: 'chev', text: '\u203a' }));
        var b = h('button', { class: (it.cls || '') + (it.sub ? ' has-sub' : '') + (it.on ? ' on' : ''), disabled: !!it.disabled }, kids);
        if (it.sub) {
          var openSub = function () {
            if (subOpen && subOpen.owner === b) return;
            if (subOpen) subOpen.el.parentNode.removeChild(subOpen.el);
            var sm = build(it.sub, true);
            root.appendChild(sm);
            var br = b.getBoundingClientRect();
            var left = br.right - rr.left + 2, top = br.top - rr.top - 4;
            if (left + sm.offsetWidth > rr.width - 6) left = br.left - rr.left - sm.offsetWidth - 2;
            top = Math.max(6, Math.min(top, rr.height - sm.offsetHeight - 6));
            sm.style.left = left + 'px'; sm.style.top = top + 'px';
            subOpen = { owner: b, el: sm };
          };
          b.addEventListener('mouseenter', openSub);
          b.addEventListener('click', openSub);
        } else {
          b.addEventListener('mouseenter', function () {
            if (!isSub && subOpen) { subOpen.el.parentNode.removeChild(subOpen.el); subOpen = null; }
          });
          b.addEventListener('click', function () { closeMenus(); if (it.run) it.run(); });
        }
        m.appendChild(b);
      });
      return m;
    }

    var m = build(items, false);
    root.appendChild(m);
    var w = m.offsetWidth, hh = m.offsetHeight;
    m.style.left = Math.max(6, Math.min(x - rr.left, rr.width - w - 6)) + 'px';
    m.style.top = Math.max(6, Math.min(y - rr.top, rr.height - hh - 6)) + 'px';
    setTimeout(function () {
      function off() { document.removeEventListener('mousedown', once); document.removeEventListener('keydown', key, true); window.removeEventListener('wheel', wheel); }
      function inside(t) { return !!(t && t.closest && t.closest('.isk-root .ctxmenu')); }
      function once(e) { if (!inside(e.target)) { closeMenus(); } }
      function key(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenus(); } }
      function wheel() { closeMenus(); }
      document.addEventListener('mousedown', once);
      document.addEventListener('keydown', key, true);
      window.addEventListener('wheel', wheel);
      m._isk_off = off;
    }, 0);
  }


  /* ---- sheet tabs along the bottom of the canvas ---- */
  function tabs() {
    var bar = clear($('sheetTabs'));
    var doc = app.doc;
    doc.pages.forEach(function (p, i) {
      var kids = [h('span', { class: 'no', text: String(i + 1) }), h('span', { text: p.name })];
      if (p.pkg) kids.push(h('span', { class: 'badge spool', style: 'background:#1163d6', text: 'T', title: 'Test package cover sheet' }));
      if (p.index) kids.push(h('span', { class: 'badge spool', style: 'background:#5b6670', text: 'i', title: 'Drawing index - it lists every sheet' }));
      if (p.spool) {
        kids.push(h('span', { class: 'badge spool', text: 'S', title: 'Spool sheet ' + p.spool.tag + ' of sheet ' + M.pageNumber(doc, p.spool.of) + ' - follows the drawing' }));
        kids.push(ico('lock', 'lock'));
      }
      if (p.map) {
        var kind = p.map.kind;
        kids.push(h('span', { class: 'badge ' + kind, text: kind === 'weld' ? 'W' : kind === 'heat' ? 'H' : 'F',
                              title: M.MAP_KINDS[kind].label + ' of sheet ' + M.pageNumber(doc, p.map.of) + (p.map.frozen ? ' - unlocked' : ' - follows the drawing') }));
        if (!p.map.frozen) kids.push(ico('lock', 'lock'));
      }
      var tab = h('button', {
        class: 'sheetTab' + (i === app.doc.current ? ' active' : ''),
        title: p.map ? 'A map sheet. It follows its drawing; right-click for more.' : p.spool ? 'A spool sheet. It follows its drawing; right-click for more.' : 'Right-click to rename, duplicate or delete',
        onclick: function () { app.goPage(i); },
        ondblclick: function () { renameSheet(i); }
      }, kids);
      tab.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        sheetMenu(e.clientX, e.clientY, i);
      });
      bar.appendChild(tab);
    });
    bar.appendChild(h('button', {
      class: 'sheetTab add', title: 'Add a sheet',
      onclick: function () {
        M.addPage(app.doc); app.doc.current = app.doc.pages.length - 1;
        app.snapshot(); app.rebuildSheets();
        toast('Sheet ' + app.doc.pages.length + ' added.', 'ok');
      }
    }, [ico('plus')]));
  }

  function renameSheet(i) {
    var p = app.doc.pages[i];
    ask('Rename the sheet', null, p.name, function (nm) {
      nm = nm.trim();
      if (!nm || nm === p.name) return;
      p.name = nm; app.snapshot(); app.rebuildSheets();
    }, { ok: 'Rename' });
  }

  function sheetMenu(x, y, i) {
    var doc = app.doc, p = doc.pages[i];
    ctxmenu(x, y, [
      { label: 'Rename…', icon: 'pencil', run: function () { renameSheet(i); } },
      { label: 'Duplicate', icon: 'copy', disabled: !!(p.map || p.spool || p.pkg || p.index), run: function () {
          var copy = JSON.parse(JSON.stringify(p));
          copy.id = M.uid('p'); copy.name = p.name + ' copy';
          copy.elements.forEach(function (e) { e.id = M.uid(e.k); });
          doc.pages.splice(i + 1, 0, copy);
          doc.current = i + 1; app.snapshot(); app.rebuildSheets();
        } },
      '-',
      { label: 'Move left', icon: 'left', disabled: i === 0, run: function () { M.movePage(doc, i, i - 1); app.snapshot(); app.rebuildSheets(); } },
      { label: 'Move right', icon: 'right', disabled: i === doc.pages.length - 1, run: function () { M.movePage(doc, i, i + 1); app.snapshot(); app.rebuildSheets(); } },
      '-',
      { label: 'Weld map of this sheet', icon: 'map', disabled: !!(p.map || p.spool || p.pkg || p.index), run: function () { doc.current = i; app.makeMap('weld'); } },
      { label: 'Heat map of this sheet', icon: 'map', disabled: !!(p.map || p.spool || p.pkg || p.index), run: function () { doc.current = i; app.makeMap('heat'); } },
      { label: 'Flange map of this sheet', icon: 'map', disabled: !!(p.map || p.spool || p.pkg || p.index), run: function () { doc.current = i; app.makeMap('flange'); } },
      p.map ? { label: p.map.frozen ? 'Lock - follow the drawing again' : 'Unlock this map', icon: 'lock', run: function () {
          if (p.map.frozen) delete p.map.frozen; else p.map.frozen = true;
          app.snapshot(); app.rebuildSheets();
          toast(p.map.frozen ? 'Map unlocked - it no longer follows the drawing.' : 'Map locked - it follows the drawing again.', 'ok');
        } } : null,
      { label: 'Spool sheets of this sheet', icon: 'spool', disabled: !!(p.map || p.spool || p.pkg || p.index), run: function () { doc.current = i; app.makeSpoolSheets(); } },
      { label: 'Export this sheet as PCF', icon: 'file', disabled: !!(p.map || p.spool || p.pkg || p.index), run: function () { doc.current = i; app.exportPcf(false); } },
      '-',
      { label: 'Delete sheet', icon: 'trash', cls: 'danger', disabled: doc.pages.length === 1, run: function () {
          if (!confirm('Delete "' + p.name + '" and everything on it?')) return;
          M.removePage(doc, i); app.snapshot(); app.rebuildSheets();
          toast('Sheet deleted.', 'warn');
        } }
    ]);
  }

  /* ---- what is on this sheet, for the Properties pane when nothing is picked ---- */
  function sheetSummary(pane) {
    var pg = app.page(), doc = app.doc;
    var n = { pipe: 0, fit: 0, weld: 0, material: 0, flange: 0, sup: 0 };
    pg.elements.forEach(function (e) {
      if (e.k === 'pipe') n.pipe++;
      else if (e.k === 'fit' || e.k === 'olet') n.fit++;
      else if (e.k === 'sup') n.sup++;
      else if (e.k === 'call' && n[e.kind] != null) n[e.kind]++;
    });
    var joints = 0;
    try { joints = pg.map ? 0 : (M.weldJoints(pg) || []).length; } catch (e) { joints = 0; }
    var len = 0;
    M.pipes(pg).forEach(function (p) { len += p.len || 0; });

    pane.appendChild(h('div', { class: 'card' }, [
      h('div', { class: 'ico' }, [ico(pg.map ? 'map' : 'sheet')]),
      h('div', { class: 't' }, [
        h('b', { text: 'Sheet ' + (doc.current + 1) + ' of ' + doc.pages.length + ' — ' + pg.name }),
        h('small', { text: pg.index ? 'Drawing index. It lists every sheet and keeps itself up to date.' : pg.pkg ? 'Test package cover sheet. It follows the package.' : pg.spool ? 'Spool sheet of sheet ' + M.pageNumber(doc, pg.spool.of) + '. It follows the drawing.' : pg.map
          ? M.MAP_KINDS[pg.map.kind].label + ' of sheet ' + M.pageNumber(doc, pg.map.of) + '. It follows the drawing.'
          : (doc.meta.drawingNo || 'No drawing number') + (doc.meta.lineNo ? ' · ' + doc.meta.lineNo : '') })
      ]),
      h('div', { class: 'acts' }, [
        h('button', { class: 'btn sm quiet', title: 'Keyboard shortcuts', onclick: function () { shortcuts(); } }, ['?'])
      ])
    ]));

    if (pg.index) {
      pane.appendChild(h('p', { class: 'note', text: 'The index lists every sheet in the drawing - number, name, what it is, line, rev, test package and open punch items. It updates itself; delete it from its tab menu if you do not want it.' }));
      pane.appendChild(h('div', { class: 'rowflex' }, [btn('Publish sheets\u2026', function () { publish(); })]));
    } else if (pg.pkg) {
      var tpk = (doc.packages || []).filter(function (p) { return p.id === pg.pkg.id; })[0];
      pane.appendChild(h('p', { class: 'note', text: tpk ? 'Cover sheet for ' + tpk.no + '. The test data, sheet list, open items and sign-off come from the package and update as the drawings change.' : 'The package for this sheet has been deleted.' }));
      pane.appendChild(h('div', { class: 'rowflex' }, [btn('Test packages\u2026', function () { packages(); })]));
    } else if (pg.spool) {
      var ssrc = A.Fab.spoolSource(doc, pg);
      pane.appendChild(h('p', { class: 'note', html:
        'Spool sheet <b>' + pg.spool.tag + '</b>, drawn from ' + (ssrc ? 'sheet <b>' + M.pageNumber(doc, ssrc.id) + ' - ' + ssrc.name + '</b>' : 'a sheet that has been deleted') +
        '. Every piece of pipe is marked and listed on the cut list with its take-outs and field-fit allowance. It follows the drawing - ' +
        'change the piping there. Notes, clouds, stamps and highlights can go on this sheet.' }));
      if (ssrc) pane.appendChild(h('div', { class: 'rowflex' }, [btn('Go to the drawing', function () { app.goPage(doc.pages.indexOf(ssrc)); }),
        btn('Export the cut list', function () { app.exportCutList(); })]));
    } else if (pg.map) {
      var src = M.mapSource(doc, pg);
      pane.appendChild(h('p', { class: 'note', html:
        'Every bubble here is made from sheet ' + M.pageNumber(doc, pg.map.of) + ' and renumbers itself as that drawing changes. ' +
        '<b>Double-click</b> a bubble to fill in its record (welder, date, X-ray, heat, torque). ' +
        '<b>Drag</b> one to slide it along its 90\u00b0 line - hold Shift to put it anywhere. ' +
        'Right-click the paper to square every leader again. ' +
        (src ? 'To change the piping, edit <b>' + src.name + '</b>.' : '') }));
      mapLockControls(pane, pg);
      mapTableControls(pane, pg);
    } else if (pg.elements.length) {
      pane.appendChild(h('div', { class: 'stats' }, [
        h('div', { class: 'stat' }, [h('b', { text: G.feetInches(len) }), h('span', { text: n.pipe + ' pipe' + (n.pipe === 1 ? '' : 's') })]),
        h('div', { class: 'stat' }, [h('b', { text: String(n.fit) }), h('span', { text: 'components' })]),
        h('div', { class: 'stat' }, [h('b', { text: String(joints) }), h('span', { text: 'weld joints' })]),
        h('div', { class: 'stat weld' }, [h('b', { text: String(n.weld) }), h('span', { text: 'weld calls' })]),
        h('div', { class: 'stat material' }, [h('b', { text: String(n.material) }), h('span', { text: 'heat nos.' })]),
        h('div', { class: 'stat flange' }, [h('b', { text: String(n.flange) }), h('span', { text: 'flange calls' })])
      ]));
    } else {
      pane.appendChild(h('p', { class: 'note', html:
        'An empty sheet. Press <kbd class="k">P</kbd> and click to start a run, or <b>Import PDF</b> to mark up a drawing somebody else issued.' }));
    }
  }

  /* The map's log table: where it sits, how big, whether it shows. */
  /* Following the drawing, or unlocked; and the bubbles taken off. */
  function mapLockControls(pane, pg) {
    var nSkip = Object.keys(pg.map.skip || {}).length;
    pane.appendChild(h('h4', { text: pg.map.frozen ? 'Unlocked' : 'Follows the drawing' }));
    pane.appendChild(h('p', { class: 'note', html: pg.map.frozen
      ? 'This map no longer follows its drawing: nothing is added or removed when the piping changes. Move, renumber or delete any bubble, and add more with the callout tools.'
      : 'Bubbles are added and removed as the drawing changes. To <b>remove a bubble where no weld is made</b>, select it and press <b>Delete</b> (or right-click it) - it stays off. ' +
        'To edit the map by hand without it following the drawing, unlock it.' }));
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn(pg.map.frozen ? 'Lock - follow the drawing again' : 'Unlock this map', function () {
        if (pg.map.frozen) delete pg.map.frozen; else pg.map.frozen = true;
        app.snapshot(); app.refresh(); tabs(); props();
        toast(pg.map.frozen ? 'Map unlocked - it no longer follows the drawing.' : 'Map locked - it follows the drawing again.', 'ok');
      }),
      nSkip ? btn('Bring back ' + nSkip + ' removed bubble' + (nSkip === 1 ? '' : 's'), function () {
        delete pg.map.skip; app.snapshot(); app.refresh(); props();
      }) : null
    ]));
  }

  function mapTableControls(pane, pg) {
    var tb = pg.map.tbl || {};
    function set(k, v) { pg.map.tbl = pg.map.tbl || {}; if (v == null) delete pg.map.tbl[k]; else pg.map.tbl[k] = v; app.snapshot(); app.refresh(); props(); }
    pane.appendChild(h('h4', { text: 'The table' }));
    pane.appendChild(h('p', { class: 'note', html:
      'Covering the piping? <b>Drag its header</b> to move it anywhere on the sheet, and <b>drag the orange corner</b> to make it narrower or shorter - ' +
      'rows that no longer fit wrap into another block beside it. Every row still prints.' }));
    pane.appendChild(row('Text size', sel([{ v: 0.75, t: 'Small' }, { v: 0.88, t: 'Compact' }, { v: 1, t: 'Normal' }, { v: 1.15, t: 'Large' }], tb.fs || 1, function (v) {
      set('fs', parseFloat(v) === 1 ? null : parseFloat(v));
    })));
    pane.appendChild(check('Show the table on this sheet', !tb.hidden, function (v) { set('hidden', v ? null : true); }));
    pane.appendChild(h('div', { class: 'rowflex' }, [
      btn('Put it back in the column', function () { delete pg.map.tbl; app.snapshot(); app.refresh(); props(); }),
      btn('Bottom left, compact', function () {
        var L = A.Render.LAYOUT;
        pg.map.tbl = { x: L.inner.x + 10, y: L.inner.b - 250, w: 560, h: 240, fs: 0.88 };
        app.snapshot(); app.refresh(); props();
      })
    ]));
  }

  /* The one-line header at the top of a selected item's properties: an icon,
     what it is, and the actions that are a key away. */
  function selectionCard(pane, pg, e) {
    var title = '', sub = '', icon = 'select', cls = '';
    if (e.k === 'pipe') { icon = 'pipe'; title = 'Pipe ' + e.size + '"'; sub = G.feetInches(e.len || 0) + ' ' + G.dirLabel(e.d) + ' · SCH ' + e.sched + (e.tag ? ' · ' + e.tag : ''); }
    else if (e.k === 'fit') { icon = 'fit'; title = C.label(e.kind); sub = e.size + '"' + (e.size2 && e.size2 !== e.size ? ' x ' + e.size2 + '"' : '') + ' · ' + (e.ends || 'BW'); }
    else if (e.k === 'olet') { icon = 'olet'; title = C.label(e.kind); sub = (e.size2 || '') + '" branch' + (e.tag ? ' · ' + e.tag : ''); }
    else if (e.k === 'sup') { icon = 'sup'; title = C.label(e.kind); sub = e.tag || 'Support'; }
    else if (e.k === 'call') { icon = e.kind === 'weld' ? 'weld' : e.kind === 'flange' ? 'flg' : 'mat'; cls = e.kind; title = CALL_LABEL[e.kind] || 'Callout'; sub = (e.text || '') + (e.text2 ? ' · ' + e.text2 : ''); }
    else if (e.k === 'note') { icon = 'note'; title = 'Text'; sub = e.text || ''; }
    else if (e.k === 'revtri') { icon = 'revtri'; title = 'Revision triangle'; sub = e.text || ''; }
    else if (e.k === 'cloud') { icon = 'cloud'; title = 'Revision cloud'; }
    else if (e.k === 'hl') { icon = 'hl'; title = 'Highlight'; }
    else if (e.k === 'cont') { icon = 'cont'; title = 'Continuation'; }
    else if (e.k === 'fw') { icon = 'fw'; title = 'Field weld'; sub = e.allow != null && e.allow !== '' ? 'Field-fit allowance ' + G.feetInches(parseFloat(e.allow) || 0) : ''; }
    else if (e.k === 'stamp') { icon = 'stamp'; title = M.stampKind(e.kind).t + ' stamp'; sub = [e.by, e.date].filter(Boolean).join(' · '); }
    else if (e.k === 'meas') { icon = 'meas'; title = 'Measurement'; sub = G.feetInches(M.measLen(pg, e)) + (pg.cal ? ' (calibrated)' : ' (drawing scale)'); }
    var acts = [];
    if (e.k === 'fit' || e.k === 'sup') acts.push(h('button', { class: 'btn sm quiet', title: 'Flip (F)', onclick: function () { A.Tools.flipSelected(); } }, ['Flip']));
    if (e.k === 'fit' || e.k === 'olet') acts.push(h('button', { class: 'btn sm quiet', title: 'Rotate the branch (R)', onclick: function () { A.Tools.rotateSelected(); } }, ['Rotate']));
    acts.push(h('button', { class: 'btn sm quiet danger', title: 'Delete (Del)', onclick: function () {
      M.remove(pg, e.id); app.clearSelection(); app.snapshot(); app.refresh();
    } }, [ico('trash')]));
    return h('div', { class: 'card ' + cls }, [
      h('div', { class: 'ico' }, [ico(icon)]),
      h('div', { class: 't' }, [h('b', { text: title }), h('small', { text: sub, title: sub })]),
      h('div', { class: 'acts' }, acts)
    ]);
  }

  /* ---- modal plumbing shared by the start screen, shortcuts and palette ---- */
  function modal(id, cls, body, opts) {
    opts = opts || {};
    closeModal(id);
    var card = h('div', { class: 'modal ' + (cls || '') }, body);
    var wrap = h('div', { id: id, class: 'modalwrap' + (opts.top ? ' top' : ''), tabindex: '-1' }, [card]);
    wrap.addEventListener('mousedown', function (e) { if (e.target === wrap && !opts.sticky) closeModal(id); });
    /* Escape closes it from anywhere - the canvas keeps focus underneath and
       would otherwise swallow the key as "clear the selection". */
    function onkey(e) {
      if (e.key === 'Escape' && !opts.sticky) { e.preventDefault(); e.stopPropagation(); closeModal(id); }
    }
    document.addEventListener('keydown', onkey, true);
    wrap._isk_unkey = function () { document.removeEventListener('keydown', onkey, true); };
    (app.rootEl || document.body).appendChild(wrap);
    setTimeout(function () { if (document.activeElement === document.body || document.activeElement === app.svg) wrap.focus(); }, 0);
    return wrap;
  }
  function closeModal(id) {
    var old = $(id);
    if (!old) return;
    if (old._isk_unkey) old._isk_unkey();
    if (old._isk_onclose) old._isk_onclose();
    old.parentNode.removeChild(old);
    if (app.svg) app.svg.focus();
  }

  /* ---- the start screen ----
     What a new user sees first, and what Home brings back. Recent files come
     from the host (the desktop shell keeps the list); in a browser there is
     only the autosaved drawing, which is what Continue reopens. */
  function start(opts) {
    opts = opts || {};
    var brandSvg = document.querySelector('.isk-root .brand .mark svg');
    var mark = h('div', { class: 'mark' });
    if (brandSvg) mark.appendChild(brandSvg.cloneNode(true));

    function act(icon, title, sub, run, cls, key) {
      return h('button', { class: 'action ' + (cls || ''), onclick: function () {
        closeModal('isk-start'); run();
        /* First time through, the tour - once the wizard, if any, is out of
           the way. It keeps its own "seen" flag, so this is free afterwards. */
        if (app.chrome && !$('isk-wizard')) setTimeout(function () { tour(false); }, 450);
      } }, [
        h('div', { class: 'ico' }, [ico(icon)]),
        h('div', {}, [h('b', { text: title }), h('small', { text: sub })]),
        key ? h('kbd', { text: key }) : null
      ]);
    }
    var hasWork = app.doc && app.doc.pages.some(function (p) { return p.elements.length; });
    var actions = [
      act('plus', 'New drawing', 'Title block, size and spec, then a blank sheet', function () { app.newDoc(); }, 'primary', 'Ctrl N'),
      act('folder', 'Open a drawing', 'A ' + ((A.HOST && A.HOST.ext) || '.isosketch') + ' file saved from Iso Sketch', function () {
        var b = document.querySelector('#topbar [data-act="open"]');
        if (b) b.click(); else $('fileInput').click();
      }, '', 'Ctrl O'),
      act('pdf', 'Import a PDF to redline', 'Put an issued isometric under a sheet and mark it up', function () { app.importPdf(); }),
      act('sample', 'Open the sample spool', 'A worked example - every symbol on it is editable', function () { app.loadSample(); toast('Sample spool loaded.', 'ok'); })
    ];
    if (hasWork) actions.unshift(act('right', 'Continue', 'Back to the drawing on screen', function () {}, '', 'Esc'));

    var recent = h('div', { class: 'recent' });
    var list = (app.recentFiles ? app.recentFiles() : null) || [];
    if (typeof list.then === 'function') {
      list.then(function (l) { fillRecent(l || []); });
    } else {
      fillRecent(list);
    }
    function fillRecent(l) {
      clear(recent);
      recent.appendChild(h('h4', { text: 'Recent' }));
      if (!l.length) {
        recent.appendChild(h('p', { class: 'note', style: 'margin:0', text: app.recentFiles
          ? 'Drawings you open or save show up here.'
          : 'In a browser, Iso Sketch keeps the drawing on screen between visits. Save a file to keep more than one.' }));
        return;
      }
      l.slice(0, 8).forEach(function (r) {
        var name = String(r.path || r.name || '').replace(/^.*[\\/]/, '');
        recent.appendChild(h('button', { class: 'rf', title: r.path || '', onclick: function () {
          closeModal('isk-start');
          if (app.openRecent) app.openRecent(r.path);
        } }, [ico('file'), h('div', { style: 'min-width:0' }, [h('b', { text: name }), h('small', { text: (r.path || '').replace(/[\\/][^\\/]*$/, '') || '' })])]));
      });
    }

    var wrap = modal('isk-start', 'start', [
      h('div', { class: 'hero' }, [mark, h('div', {}, [
        h('h3', { text: 'ISO SKETCH' }),
        h('p', { text: 'Isometric piping drawings, redlines and as-builts.' })
      ])]),
      h('div', { class: 'cols' }, [h('div', { class: 'actions' }, actions), recent]),
      h('div', { class: 'foot' }, [
        h('span', { html: '<kbd class="k">?</kbd> shortcuts &nbsp; <kbd class="k">Ctrl K</kbd> find a command' }),
        h('button', { class: 'btn sm quiet', onclick: function () { closeModal('isk-start'); tour(true); } }, ['Show me around'])
      ])
    ], { sticky: !!opts.sticky });
    setTimeout(function () { var f = wrap.querySelector('.action'); if (f) f.focus(); }, 0);
  }

  /* ---- shortcuts cheat sheet ---- */
  var KEYS = [
    ['Tools', [['V', 'Select'], ['A', 'Lasso (box select)'], ['P', 'Pipe'], ['C', 'Component'], ['O', 'Olet'], ['S', 'Support'],
               ['W', 'Weld callout'], ['M', 'Material callout'], ['B', 'Flange callout'], ['T', 'Text'], ['D', 'Rev triangle'],
               ['L', 'Rev cloud'], ['Y', 'Highlight'], ['K', 'Stamp'], ['U', 'Measure'], ['I', 'Calibrate an imported print'], ['H', 'Pan']]],
    ['Drawing', [['Enter / Esc', 'End the run'], ['Right-click', 'End the run / cancel a callout'], ['12-6 ↵', 'Type a leg length (bottom bar)'],
                 ['J', 'Rolling offset (E/N/U)'], ['F', 'Flip the selected component'], ['R', 'Rotate a branch'], ['[  ]', 'Step the working elevation'],
                 ['Shift+drag', 'Move something vertically'], ['Delete', 'Remove the selection']]],
    ['View', [['Wheel', 'Zoom'], ['Right-drag / Space+drag', 'Pan'], ['G', 'Toggle the grid'], ['X', 'Toggle the BOM block']]],
    ['File', [['Ctrl+S', 'Save'], ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'], ['Ctrl+K', 'Find a command'], ['?', 'This sheet']]]
  ];
  function shortcuts() {
    var grid = h('div', { class: 'keys' });
    KEYS.forEach(function (sec) {
      grid.appendChild(h('h4', { text: sec[0] }));
      sec[1].forEach(function (k) {
        grid.appendChild(h('div', { class: 'kr' }, [h('span', { text: k[1] }), h('kbd', { class: 'k', text: k[0] })]));
      });
    });
    modal('isk-keys', '', [
      h('div', { style: 'display:flex;justify-content:space-between;align-items:center' }, [
        h('h3', { text: 'Keyboard shortcuts' }),
        h('button', { class: 'btn sm quiet icon', onclick: function () { closeModal('isk-keys'); } }, [ico('x')])
      ]),
      h('p', { class: 'note', style: 'margin:0', text: 'Keys work whenever the drawing has focus - click the sheet first if one does nothing.' }),
      grid
    ]);
  }

  /* ---- command palette ---- */
  function commands() {
    var list = [];
    RAIL.forEach(function (grp) {
      grp.tools.forEach(function (t) {
        list.push({ grp: grp.cap, label: t.label + (t.id ? ' tool' : ''), key: t.key || '', run: function () {
          if (t.id) app.setTool(t.id);
          else if (t.act === 'center') app.recenter();
          else if (t.act === 'fit-view') app.fitView();
          else if (t.act === 'zoom100') app.zoom100();
        } });
      });
    });
    function topbtn(act) { var b = document.querySelector('#topbar [data-act="' + act + '"]'); return b && !b.hidden ? function () { b.click(); } : null; }
    [['new', 'New drawing', 'Ctrl N'], ['open', 'Open a drawing', 'Ctrl O'], ['save', 'Save', 'Ctrl S'], ['import', 'Import PDF to redline', ''], ['print', 'Print', 'Ctrl P'], ['home', 'Start screen', '']]
      .forEach(function (c) { var r = topbtn(c[0]); if (r) list.push({ grp: 'File', label: c[1], key: c[2], run: r }); });
    if (app.exportPdf) list.push({ grp: 'File', label: 'Export PDF', key: 'Ctrl E', run: function () { app.exportPdf(); } });
    list.push({ grp: 'File', label: 'Export BOM as CSV', key: '', run: function () { app.exportCsv(); } });
    list.push({ grp: 'File', label: 'Export callout register as CSV', key: '', run: function () { app.exportRegister(); } });
    list.push({ grp: 'Sheets', label: 'Weld map of this sheet', key: '', run: function () { app.makeMap('weld'); } });
    list.push({ grp: 'Sheets', label: 'Heat map of this sheet', key: '', run: function () { app.makeMap('heat'); } });
    list.push({ grp: 'Sheets', label: 'Flange map of this sheet', key: '', run: function () { app.makeMap('flange'); } });
    list.push({ grp: 'Sheets', label: 'Spool sheets for this sheet', key: '', run: function () { app.makeSpoolSheets(); } });
    list.push({ grp: 'Sheets', label: 'Split this sheet to fit', key: '', run: function () { app.splitToFit(); } });
    list.push({ grp: 'View', label: 'Dimensions: string (to every component)', key: '', run: function () { app.doc.settings.dimStyle = 'string'; app.refresh(); app.snapshot(); } });
    list.push({ grp: 'View', label: 'Dimensions: one per leg', key: '', run: function () { app.doc.settings.dimStyle = 'leg'; app.refresh(); app.snapshot(); } });
    list.push({ grp: 'View', label: 'Toggle overall dimensions', key: '', run: function () { app.doc.settings.dimOverall = !app.doc.settings.dimOverall; app.refresh(); app.snapshot(); } });
    list.push({ grp: 'View', label: 'Toggle coordinates', key: '', run: function () { var s0 = app.doc.settings; s0.showCoords = s0.showCoords === 'on' ? 'off' : 'on'; app.refresh(); app.snapshot(); } });
    list.push({ grp: 'File', label: 'Export the cut list as CSV', key: '', run: function () { app.exportCutList(); } });
    list.push({ grp: 'File', label: 'Export PCF - this sheet', key: '', run: function () { app.exportPcf(false); } });
    list.push({ grp: 'File', label: 'Export PCF - all sheets', key: '', run: function () { app.exportPcf(true); } });
    list.push({ grp: 'File', label: 'Import a PCF', key: '', run: function () { app.importPcf(); } });
    list.push({ grp: 'QC', label: 'Weld log', key: '', run: function () { app.openWeldLog('welds'); } });
    list.push({ grp: 'QC', label: 'Test packages (hydrotest)', key: '', run: function () { packages(); } });
    list.push({ grp: 'Mark-up', label: 'Mark-ups & punch list', key: '', run: function () { markups(); } });
    list.push({ grp: 'View', label: sideState.auto ? 'Keep the side panel open (pin it)' : 'Auto-hide the side panel', key: '\\', run: function () { setSideAuto(!sideState.auto); } });
    list.push({ grp: 'Output', label: 'Publish sheets (print / PDF a chosen set)', key: '', run: function () { publish(); } });
    list.push({ grp: 'File', label: 'Download or email (drawing file, PDF, email)', key: '', run: function () { share(); } });
    list.push({ grp: 'File', label: 'Email this drawing', key: '', run: function () { emailDialog(); } });
    list.push({ grp: 'File', label: 'Save the drawing file to my computer', key: '', run: function () { app.saveToComputer(); } });
    list.push({ grp: 'Output', label: 'Save a PDF of every sheet', key: '', run: function () { pdfOut(null); } });
    list.push({ grp: 'Output', label: 'Add a drawing index sheet', key: '', run: function () { app.makeIndexSheet(); } });
    list.push({ grp: 'Output', label: 'Export this sheet as DXF (CAD)', key: '', run: function () { app.exportDxf(); } });
    list.push({ grp: 'Output', label: 'Export every sheet as DXF (zip)', key: '', run: function () { app.exportDxfAll(); } });
    list.push({ grp: 'Output', label: 'Export Excel workbook (BOM, cut list, weld log, maps...)', key: '', run: function () { app.exportWorkbook(); } });
    list.push({ grp: 'Mark-up', label: 'Merge mark-ups from another copy of this drawing', key: '', run: function () { app.mergeMarkups(); } });
    list.push({ grp: 'Mark-up', label: 'Export the punch list (CSV)', key: '', run: function () { app.exportMarkups(); } });
    list.push({ grp: 'Data', label: 'Import specs / item codes / line list (CSV)', key: '', run: function () { app.importDataCsv(); } });
    list.push({ grp: 'QC', label: 'Welders and WPS', key: '', run: function () { app.openWeldLog('welders'); } });
    list.push({ grp: 'QC', label: 'NDE percentages', key: '', run: function () { app.openWeldLog('nde'); } });
    list.push({ grp: 'File', label: 'Export the weld log as CSV', key: '', run: function () { app.exportWeldLog(); } });
    list.push({ grp: 'Draw', label: 'Rolling offset (E/N/U)', key: 'J', run: function () { offsetDialog(); } });
    list.push({ grp: 'Revisions', label: 'Record this rev as issued', key: '', run: function () { app.recordIssued(); } });
    list.push({ grp: 'Revisions', label: 'Compare with the last issued rev', key: '', run: function () { app.compareWithIssued(); } });
    list.push({ grp: 'Revisions', label: 'Compare with a file', key: '', run: function () { app.compareWithFile(); } });
    if (app.compare) {
      list.push({ grp: 'Revisions', label: 'Cloud the changes', key: '', run: function () { app.cloudChanges(); } });
      list.push({ grp: 'Revisions', label: 'Stop comparing', key: '', run: function () { app.stopCompare(); } });
    }
    list.push({ grp: 'Sheets', label: 'Add a sheet', key: '', run: function () { M.addPage(app.doc); app.doc.current = app.doc.pages.length - 1; app.snapshot(); app.rebuildSheets(); } });
    list.push({ grp: 'Sheets', label: 'Drawing setup card (title block)', key: '', run: function () { wizard({ title: 'Drawing setup', okLabel: 'Save', skipLabel: 'Cancel' }); } });
    list.push({ grp: 'View', label: 'Toggle the grid', key: 'G', run: function () { app.doc.settings.showGrid = !app.doc.settings.showGrid; app.refresh(); app.syncSettings(); } });
    list.push({ grp: 'View', label: 'Toggle the BOM block', key: 'X', run: function () { app.doc.settings.showBom = !app.doc.settings.showBom; app.refresh(); app.syncSettings(); } });
    ['black', 'dark', 'slate', 'gray', 'light'].forEach(function (th) {
      list.push({ grp: 'View', label: 'Screen: ' + th.charAt(0).toUpperCase() + th.slice(1), key: '', run: function () {
        app.doc.settings.theme = th; app.rootEl.setAttribute('data-theme', th); var s = $('selTheme'); if (s) s.value = th; app.snapshot();
      } });
    });
    ['paneProps', 'paneParts', 'paneBom', 'paneReg', 'paneSheets', 'paneSetup'].forEach(function (id) {
      var t = document.querySelector('#side .tab[data-pane="' + id + '"]');
      if (t) list.push({ grp: 'Panel', label: 'Show ' + t.textContent, key: '', run: function () { t.click(); } });
    });
    list.push({ grp: 'Help', label: 'Keyboard shortcuts', key: '?', run: function () { shortcuts(); } });
    list.push({ grp: 'Help', label: 'Show me around (tour)', key: '', run: function () { tour(true); } });
    return list;
  }

  function palette() {
    var all = commands(), shown = [], sel = 0;
    var input = h('input', { placeholder: 'Type a command…  (flange map, export, grid, dark)', autocomplete: 'off', spellcheck: 'false' });
    var list = h('div', { class: 'list' });
    function render() {
      var q = input.value.trim().toLowerCase();
      shown = all.filter(function (c) { return !q || (c.grp + ' ' + c.label).toLowerCase().indexOf(q) >= 0; });
      if (q) shown.sort(function (a, b) {
        var ra = a.label.toLowerCase().indexOf(q), rb = b.label.toLowerCase().indexOf(q);
        return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb);
      });
      if (sel >= shown.length) sel = 0;
      clear(list);
      if (!shown.length) { list.appendChild(h('div', { class: 'none', text: 'Nothing matches. Try a shorter word.' })); return; }
      shown.slice(0, 40).forEach(function (c, i) {
        list.appendChild(h('button', { class: 'cmd' + (i === sel ? ' sel' : ''), onclick: function () { go(c); },
          onmousemove: function () { if (sel !== i) { sel = i; render(); } } },
          [h('span', { class: 'grp', text: c.grp }), h('span', { text: c.label }), c.key ? h('kbd', { class: 'k', text: c.key }) : null]));
      });
    }
    function go(c) { closeModal('isk-palette'); c.run(); app.svg.focus(); }
    input.addEventListener('input', render);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, shown.length - 1); render(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); render(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (shown[sel]) go(shown[sel]); }
    });
    modal('isk-palette', 'palette', [input, list], { top: true });
    render();
    setTimeout(function () { input.focus(); }, 0);
  }

  /* ---- first-run tour ----
     Five stops. A ring on the thing being talked about and a card beside it;
     Next moves on, Esc or Skip leaves. Remembered in localStorage so it runs
     once, and `force` brings it back from the start screen. */
  var TOUR = [
    { sel: '#toolrail', title: 'The tools', text: 'Everything you draw with is here, in the order you use it: draw the pipe, drop components on it, bubble the welds and flanges, then mark up. The letter on each button is its key.' },
    { sel: '#defaults', title: 'What the next pipe will be', text: 'Spec, size, schedule, end connection and branch size for everything drawn from now on. Change them any time - what is already drawn keeps its own.' },
    { sel: '#canvas', title: 'The sheet', text: 'Press P and click to start a run, click each corner, then Enter. Type a length like 12-6 in the bottom bar for an exact leg. Wheel zooms, right-drag pans.' },
    { sel: '#side', title: 'Properties and lists', text: 'Whatever is selected is edited here. The other tabs hold the component palette, the BOM, the weld and flange register, the sheets and the title block.' },
    { sel: '#sheetTabs', title: 'Sheets and maps', text: 'Right-click a sheet tab to rename, duplicate or make a weld, heat or flange map of it. A map follows its drawing as you keep working.' }
  ];
  function tour(force) {
    try { if (!force && localStorage.getItem('isosketch.tour.v1')) return; } catch (e) {}
    var i = 0, ring = null, card = null;
    function stop() {
      if (ring) ring.parentNode.removeChild(ring);
      if (card) card.parentNode.removeChild(card);
      ring = card = null;
      window.removeEventListener('resize', place);
      document.removeEventListener('keydown', onkey, true);
      try { localStorage.setItem('isosketch.tour.v1', '1'); } catch (e) {}
    }
    function onkey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stop(); }
      else if (e.key === 'Enter' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); next(); }
    }
    function place() {
      var step = TOUR[i];
      var el = document.querySelector(step.sel);
      if (!el) { next(); return; }
      var r = el.getBoundingClientRect();
      var pad = 6;
      ring.style.left = (r.left - pad) + 'px'; ring.style.top = (r.top - pad) + 'px';
      ring.style.width = (r.width + pad * 2) + 'px'; ring.style.height = (r.height + pad * 2) + 'px';
      var cw = 320, ch = card.offsetHeight || 170, vw = window.innerWidth, vh = window.innerHeight;
      var left = r.right + 16, top = r.top;
      if (left + cw > vw - 10) left = r.left - cw - 16;
      if (left < 10) { left = Math.max(10, Math.min(vw - cw - 10, r.left + r.width / 2 - cw / 2)); top = r.bottom + 14; }
      if (top + ch > vh - 10) top = Math.max(10, vh - ch - 10);
      if (top < 10) top = 10;
      card.style.left = left + 'px'; card.style.top = top + 'px';
    }
    function show() {
      var step = TOUR[i];
      clear(card);
      card.appendChild(h('div', { class: 'step', text: 'Step ' + (i + 1) + ' of ' + TOUR.length }));
      card.appendChild(h('h3', { text: step.title }));
      card.appendChild(h('p', { text: step.text }));
      card.appendChild(h('div', { class: 'rowflex' }, [
        h('button', { class: 'btn sm quiet', onclick: stop }, ['Skip']),
        h('button', { class: 'btn sm primary', onclick: next }, [i === TOUR.length - 1 ? 'Done' : 'Next'])
      ]));
      place();
    }
    function next() { i++; if (i >= TOUR.length) { stop(); return; } show(); }
    var root = app.rootEl || document.body;
    ring = h('div', { class: 'tourring' }); card = h('div', { class: 'tourcard' });
    root.appendChild(ring); root.appendChild(card);
    window.addEventListener('resize', place);
    document.addEventListener('keydown', onkey, true);
    show();
  }

  /* =====================================================================
     RIGHT-CLICK MENUS. One per kind of thing under the pointer, one for a
     multiple selection, one for empty paper. Every action ends in a single
     snapshot, so each is one Undo.
     ===================================================================== */
  function done(msg, kind) {
    app.snapshot(); app.refresh(); props();
    if (msg) toast(msg, kind || 'ok');
  }

  /* Where a run can be continued to: a new sheet, or any other drawing sheet
     already in the set. Either way the sheet opens waiting for the person to
     click where the run starts on it. */
  function contTargets(pg, e) {
    var doc = app.doc;
    function go(toPg) {
      var to = M.continueOnNewSheet(doc, M.pipeEnd(e), e.d, toPg || null, e);
      app.setTool('pipe');
      app.snapshot(); app.refresh(); app.rebuildSheets(); app.fitView(); props();
      toast('Sheet ' + M.pageNumber(doc, to.id) + ': click where the run starts. The CONTINUED FROM mark follows the first leg.', 'ok');
    }
    var list = [{ label: 'A new sheet', icon: 'plus', run: function () { go(null); } }];
    var others = doc.pages.filter(function (p) { return p !== pg && !p.map && !p.spool && !p.pkg && !p.index; });
    if (others.length) list.push('-');
    others.forEach(function (p) {
      list.push({ label: 'Sheet ' + M.pageNumber(doc, p.id) + (p.name ? ' - ' + p.name : ''), run: function () { go(p); } });
    });
    return list;
  }

  function colourSub(current, apply) {
    return M.PIPE_COLORS.map(function (c) {
      return { label: c.t, swatch: c.v || '', on: String(current || '') === c.v, run: function () { apply(c.v); } };
    });
  }

  function itemMenu(hit, sp, x, y) {
    var pg = app.page(), doc = app.doc, sc = pg.scale, or = pg.origin;
    var e = hit ? M.byId(pg, hit.id) : null;
    var ids = Object.keys(app.selection);

    /* Right-clicking something outside the selection selects it - the menu
       is about the thing under the pointer, the way every CAD program works. */
    if (e && !app.selection[e.id]) { app.selectOnly(e.id); app.refresh(); ids = [e.id]; }
    if (e && ids.length > 1) return ctxmenu(x, y, multiMenu(pg, ids));
    if (!e) return ctxmenu(x, y, paperMenu(pg, sp));

    var items;
    if (e.k === 'pipe') items = pipeMenu(pg, e, sp);
    else if (e.k === 'fit' || e.k === 'olet' || e.k === 'sup') items = compMenu(pg, e);
    else if (e.k === 'call' && hit.lbl === 'nde' && (e.ndeDone || []).length) {
      /* A right-click on the triangles: the report behind them. One method
         opens straight away; several ask which. */
      if (e.ndeDone.length === 1) { ndeReportDialog(e, e.ndeDone[0]); return; }
      items = [{ title: 'NDE reports \u00b7 weld ' + (e.text || '') }].concat(ndeReportMenu(e).sub);
    }
    else if (e.k === 'call') items = calloutMenu(pg, e);
    else items = markupMenu(pg, e);
    ctxmenu(x, y, items);
  }

  function pipeMenu(pg, e, sp) {
    var doc = app.doc, sc = pg.scale, or = pg.origin;
    var a = G.toSheet(M.pipeStart(e), sc, or), b = G.toSheet(M.pipeEnd(e), sc, or);
    var t = Math.max(0, Math.min(1, G.nearestOnSeg(a, b, sp).t));
    var here = Math.round(e.len * t);
    var freeEnd = M.pipeEndFree(pg, e, 'end'), freeStart = M.pipeEndFree(pg, e, 'start');
    var dEnd = G.dirLabel(e.d), dStart = G.dirLabel(G.mul(e.d, -1));

    function trim(which) {
      var r = M.trimPipe(pg, e, t, which);
      if (!r.cut) { app.setStatus('Nothing to trim there.'); return; }
      done('Trimmed ' + G.feetInches(r.cut) + ' off - leg is now ' + G.feetInches(r.len) +
           (r.removed ? ' (' + r.removed + ' item' + (r.removed === 1 ? '' : 's') + ' on the cut piece removed)' : '') + '.');
    }
    var trimItems = [];
    if (freeEnd) trimItems.push({ label: 'Trim off the ' + dEnd + ' end from here', icon: 'x', run: function () { trim('end'); } });
    if (freeStart) trimItems.push({ label: 'Trim off the ' + dStart + ' end from here', icon: 'x', run: function () { trim('start'); } });
    if (!trimItems.length) trimItems.push({ label: 'Trim - both ends are joined (use Split)', icon: 'x', disabled: true });

    var A_ = doc.active;
    return [
      { title: 'Pipe ' + e.size + '" · ' + G.feetInches(e.len) + ' ' + dEnd + '  ·  click at ' + G.feetInches(here) }
    ].concat(trimItems).concat([
      { label: 'Split here', icon: 'pipe', run: function () {
          var r = M.splitAt(pg, e, t);
          if (!r || !r[1]) { app.setStatus('Too close to the end to split.'); return; }
          app.selectOnly(r[1].id);
          done('Split into ' + G.feetInches(r[0].len) + ' and ' + G.feetInches(r[1].len) + '.');
        } },
      { label: 'Set length…', icon: 'pencil', run: function () { ask('Length of this leg', 'Feet-inches or inches: 12-6, 12\'-6", 150.', G.feetInches(e.len), function (v) {
          var L = A.Tools.parseLength(v);
          if (!L || L <= 0) { app.setStatus('Could not read "' + v + '" as a length.'); return; }
          var cap = M.captureBeyond(pg, e, 'end');
          if (cap.loop) { app.setStatus('This leg closes a loop, so its length cannot change on its own.'); return; }
          var hosted = pg.elements.filter(function (o) { return (o.k === 'fit' || o.k === 'olet' || o.k === 'sup') && o.host === e.id; })
                         .map(function (o) { return { id: o.id, t: o.t == null ? 0.5 : o.t }; });
          M.resizePipe(pg, e, JSON.parse(JSON.stringify(e)), 'end', L, cap, hosted);
          done('Leg set to ' + G.feetInches(e.len) + (cap.list.length ? ' - the run beyond moved with it.' : '.'));
        }, { ok: 'Set' }); } },
      '-',
      { label: 'Add here', icon: 'plus', sub: [
          { label: 'Component: ' + C.label(A_.kind || 'flangeWn'), icon: 'fit', run: function () { A.Tools.placeAt('fit', sp); } },
          { label: 'Olet: ' + C.label(A_.olet || 'weldolet'), icon: 'olet', run: function () { A.Tools.placeAt('olet', sp); } },
          { label: 'Support: ' + C.label(A_.support || 'supShoe'), icon: 'sup', run: function () { A.Tools.placeAt('sup', sp); } },
          { label: 'Pick a different component…', icon: 'fit', run: function () { showComponents(); } },
          '-',
          { label: 'Weld callout', icon: 'weld', run: function () { A.Tools.placeAt('weld', sp); } },
          { label: 'Material callout', icon: 'mat', run: function () { A.Tools.placeAt('mat', sp); } },
          { label: 'Flange callout', icon: 'flg', run: function () { A.Tools.placeAt('flg', sp); } },
          { label: 'Field weld', icon: 'fw', run: function () { A.Tools.placeAt('fw', sp); } }
        ] },
      { label: 'Colour', swatch: e.color || '', sub: colourSub(e.color, function (v) { if (v) e.color = v; else delete e.color; done(); }) },
      { label: 'Flow arrow', icon: 'right', sub: [
          { label: 'Not shown', on: !e.flow, run: function () { e.flow = 0; done(); } },
          { label: 'With the run (' + dEnd + ')', on: e.flow === 1, run: function () { e.flow = 1; done(); } },
          { label: 'Against the run (' + dStart + ')', on: e.flow === -1, run: function () { e.flow = -1; done(); } }
        ] },
      { label: 'Line number', icon: 'note', sub: [
          { label: 'From the title block' + (doc.meta.lineNo ? ' (' + doc.meta.lineNo + ')' : ''), disabled: !doc.meta.lineNo, run: function () { e.tag = doc.meta.lineNo; done(); } },
          { label: 'Clear it', disabled: !e.tag, run: function () { e.tag = ''; done(); } }
        ] },
      { label: e.noDim ? 'Show the dimension' : 'Hide the dimension', icon: 'pencil', run: function () { e.noDim = !e.noDim; done(); } },
      { label: e.noElev ? 'Show the elevation' : 'Hide the elevation', icon: 'pencil', run: function () { e.noElev = !e.noElev; done(); } },
      { label: 'Reverse direction', icon: 'left', run: function () {
          var L = e.len;
          e.p = M.pipeEnd(e); e.d = G.mul(e.d, -1);
          pg.elements.forEach(function (o) {
            if ((o.k === 'fit' || o.k === 'olet' || o.k === 'sup') && o.host === e.id) { o.t = 1 - (o.t == null ? 0.5 : o.t); o.rev = !o.rev; }
          });
          if (e.flow) e.flow = -e.flow;
          done('Run reversed - it now reads ' + G.dirLabel(e.d) + ', ' + G.feetInches(L) + '.');
        } },
      { label: 'Break onto a new sheet here', icon: 'cont', run: function () { app.breakHere(e, t); } },
      { label: 'Slope\u2026', icon: 'right', run: function () {
          ask('Slope of this leg', 'As a rate: 1/8"/FT, 1%, 1:100. Blank takes it off. It falls the way the run is drawn; change that in Properties.', e.slope || '1/8"/FT', function (v) {
            if (String(v).trim()) e.slope = String(v).trim().toUpperCase(); else delete e.slope; done();
          });
        } },
      { label: 'Grade', icon: 'pipe', sub: [
          { label: 'Above ground', on: !e.ug, run: function () { delete e.ug; delete e.cover; done(); } },
          { label: 'Below ground (buried)', on: !!e.ug, run: function () { e.ug = true; done(); } },
          { label: 'Whole run above ground', run: function () { M.runOf(pg, e).forEach(function (o) { if (o.k === 'pipe') { delete o.ug; delete o.cover; } }); done(); } },
          { label: 'Whole run below ground', run: function () { M.runOf(pg, e).forEach(function (o) { if (o.k === 'pipe') o.ug = true; }); done(); } }
        ] },
      { label: 'Insulation', icon: 'pipe', sub: [{ v: '', t: 'None' }, { v: 'H', t: 'Hot' }, { v: 'C', t: 'Cold' }, { v: 'P', t: 'Personnel protection' }, { v: 'A', t: 'Acoustic' }, { v: 'F', t: 'Fireproofing' }].map(function (o) {
          return { label: o.t, on: (e.ins || '') === o.v, run: function () { if (o.v) e.ins = o.v; else { delete e.ins; delete e.insThk; } done(); } };
        }) },
      { label: 'Heat tracing', icon: 'pipe', sub: [{ v: '', t: 'None' }, { v: 'ET', t: 'Electric (ET)' }, { v: 'ST', t: 'Steam (ST)' }, { v: 'GT', t: 'Glycol (GT)' }, { v: 'HW', t: 'Hot water (HW)' }].map(function (o) {
          return { label: o.t, on: (e.trace || '') === o.v, run: function () { if (o.v) e.trace = o.v; else delete e.trace; done(); } };
        }) },
      { label: 'Rolling offset from the free end\u2026', icon: 'offset', key: 'J', disabled: !(freeEnd || freeStart), run: function () { offsetDialog(); } },
      { label: 'Continue on another sheet', icon: 'cont', sub: contTargets(pg, e) },
      '-',
      { label: 'Copy', icon: 'copy', key: 'Ctrl+C', run: function () { app.copySel(); } },
      { label: 'Duplicate', icon: 'copy', key: 'Ctrl+D', run: function () { app.duplicateSel(); } },
      { label: 'Delete this leg', icon: 'trash', cls: 'danger', key: 'Del', run: function () {
          M.remove(pg, e.id); app.clearSelection(); done('Leg deleted.', 'warn');
        } },
      { label: 'Delete the whole run', icon: 'trash', cls: 'danger', run: function () {
          var n = M.runOf(pg, e).length;
          if (n > 3 && !confirm('Delete the whole run - ' + n + ' pipes and fittings, and everything on them?')) return;
          M.deleteRun(pg, e); app.clearSelection(); done('Run deleted (' + n + ' items).', 'warn');
        } },
      { label: 'Properties', icon: 'info', run: function () { app.focusProperties(); } }
    ]);
  }

  function compMenu(pg, e) {
    var c = C.comp(e.kind), sc = pg.scale, or = pg.origin;
    var at = G.toSheet(M.resolve(pg, e).p, sc, or);
    var swaps = M.swapsFor(e.kind).map(function (k) {
      return { label: C.label(k), run: function () {
        var was = C.label(e.kind); e.kind = k;
        if (e.k === 'olet') app.doc.active.olet = k; else if (e.k === 'sup') app.doc.active.support = k;
        done(was + ' changed to ' + C.label(k) + '.');
      } };
    });
    var canRotate = e.k === 'olet' || !!(c.turn || c.branch);
    return [
      { title: C.label(e.kind) + (e.size ? ' · ' + e.size + '"' + (e.size2 && e.size2 !== e.size ? ' x ' + e.size2 + '"' : '') : '') },
      { label: 'Flip', icon: 'left', key: 'F', disabled: e.k === 'olet', run: function () { A.Tools.flipSelected(); } },
      { label: 'Rotate the branch', icon: 'right', key: 'R', disabled: !canRotate, run: function () { A.Tools.rotateSelected(); } },
      { label: 'Change to', icon: 'fit', disabled: !swaps.length, sub: swaps.length ? swaps : null },
      { label: 'Colour', swatch: M.fitColor(pg, e) || '', sub: fitColourSub(e.color || '', function (v) { if (v) e.color = v; else delete e.color; done(); }) },
      '-',
      { label: 'Weld callout on this', icon: 'weld', run: function () { A.Tools.placeAt('weld', at); } },
      { label: 'Material callout on this', icon: 'mat', run: function () { A.Tools.placeAt('mat', at); } },
      c.group === 'Flange' ? { label: 'Flange callout on this', icon: 'flg', run: function () { A.Tools.placeAt('flg', at); } } : null,
      e.k === 'fit' ? { label: 'Mark as a field weld', icon: 'fw', run: function () { A.Tools.placeAt('fw', at); app.setTool('select'); } } : null,
      jointsAt(pg, e).length ? { label: 'Connection materials\u2026', icon: 'flg', run: function () { connDialog(pg, e); } } : null,
      (c.group === 'Flange' && !A.Bom.JOINT_GOODS[e.kind] && e.host && !pg.elements.some(function (o) { return o !== e && o.k === 'fit' && o.host === e.host && o.t === e.t && C.comp(o.kind).group === 'Flange' && !A.Bom.JOINT_GOODS[o.kind]; }))
        ? { label: 'Add the mating flange (flanged joint)', icon: 'flg', run: function () {
            var m = JSON.parse(JSON.stringify(e)); m.id = null; m.rev = !e.rev; delete m.mate; delete m.tag;
            M.add(pg, m);
            var g = M.makeFit(app.doc, 'gasket', M.resolve(pg, e).p, M.resolve(pg, e).d);
            g.host = e.host; g.t = e.t; g.size = e.size; g.spec = e.spec; g.sched = e.sched; M.add(pg, g);
            app.doc.settings.autoGaskets = true;
            done('Mating flange and gasket added.'); connDialog(pg, e);
          } } : null,
      C.isValve(e.kind) && !c.noStem ? { label: 'Turn the handwheel 90\u00b0', icon: 'right', key: 'R', run: function () {
          var k = M.turnStem(e, M.resolve(pg, e).d, 90); if (k) { e.stem = k; done('Handwheel turned to ' + M.stemLabel(k).toLowerCase() + '.'); }
        } } : null,
      C.isValve(e.kind) && !c.noStem ? { label: 'Turn the handwheel 180\u00b0 (other side)', icon: 'left', run: function () {
          var k = M.turnStem(e, M.resolve(pg, e).d, 180); if (k) { e.stem = k; done('Handwheel turned to ' + M.stemLabel(k).toLowerCase() + '.'); }
        } } : null,
      e.k === 'fit' && M.thrustOf(app.doc, pg, e) ? { label: e.tb ? 'Thrust block\u2026' : 'Add thrust block\u2026', icon: 'sup', run: function () { thrustDialog(pg, e); } } : null,
      C.isValveLike(e.kind) && e.host && !e.mated ? { label: 'Add mating flanges', icon: 'flg', run: function () {
          if (e.ends !== 'FLG') e.ends = 'FLG';
          var n = M.addMates(app.doc, pg, e).length; done(n + ' mating flange' + (n === 1 ? '' : 's') + ' added.');
        } } : null,
      C.isValveLike(e.kind) && e.mated ? { label: 'Remove mating flanges', icon: 'trash', run: function () {
          var n = M.removeMates(pg, e); done(n + ' mating flange' + (n === 1 ? '' : 's') + ' removed.', 'warn');
        } } : null,
      '-',
      { label: 'Copy', icon: 'copy', key: 'Ctrl+C', run: function () { app.copySel(); } },
      { label: 'Delete', icon: 'trash', cls: 'danger', key: 'Del', run: function () { M.remove(pg, e.id); app.clearSelection(); done('Deleted.', 'warn'); } },
      { label: 'Properties', icon: 'info', run: function () { app.focusProperties(); } }
    ];
  }

  /* ---- connection materials ----
     Right-click a flange or a flanged valve: the bolted joints it is part of,
     and what each one takes - studs counted, sized and cut to length from
     ASME B16.5 for the class, two heavy hex nuts each, the gasket (a ring on
     a ring joint), an insulating kit where the service needs one. What is
     set here is stored on the faces of the joint, so it follows the drawing;
     the BOM adds the materials for every joint whether or not anybody opens
     this, from the line spec. */
  var GASKETS = ['SPIRAL WOUND 304 SS/GRAPH, CS CENTERING RING', 'SPIRAL WOUND 304 SS/GRAPH, 304 SS INNER RING, CS CENTERING RING',
                 'SPIRAL WOUND 316 SS/GRAPH, 316 SS INNER RING', 'SPIRAL WOUND 316 SS/PTFE, 316 SS INNER RING',
                 'FLAT RING, 1/8" NON-ASBESTOS', 'FULL FACE, 1/8" NON-ASBESTOS', 'FLAT RING, 1/8" EPDM', 'KAMMPROFILE, 316 SS/GRAPH'];
  var BOLTING = ['A193-B7 / A194-2H', 'A193-B7M / A194-2HM', 'A193-B7 / A194-2H, PTFE COATED', 'A193-B7 / A194-2H, HOT DIP GALV',
                 'A193-B8 CL2 / A194-8', 'A193-B8M CL2 / A194-8M', 'A320-L7 / A194-7', 'A193-B16 / A194-4'];
  function jointsAt(pg, e) {
    if (!A.Bom || !A.Bom.jointPairs) return [];
    return A.Bom.jointPairs(pg).filter(function (j) { return j.els.indexOf(e) >= 0; });
  }
  function connDialog(pg, e) {
    var doc = app.doc, joints = jointsAt(pg, e);
    if (!joints.length) { app.setStatus('No bolted joint at this item.'); return; }
    var rep = joints[0].rep, sp = M.specOf(doc, rep.spec) || {};
    var specCls = C.flangeClass(sp.rating);
    var clsS = sel([{ v: '', t: 'From the spec' + (specCls ? ' (' + specCls + ')' : '') }].concat(C.FLANGE_CLASSES.map(function (c) { return { v: c, t: 'Class ' + c }; })),
                   rep.cls || '', upd);
    var faceS = sel([{ v: '', t: 'From the spec (' + (sp.face || 'RF') + ')' }, { v: 'RF', t: 'Raised face' }, { v: 'FF', t: 'Flat face' }, { v: 'RTJ', t: 'Ring joint' }],
                    rep.face || '', upd);
    function listIn(id, items, value, ph) {
      var i = h('input', { value: value || '', placeholder: ph, list: id, autocomplete: 'off', spellcheck: 'false', style: 'width:100%;box-sizing:border-box' });
      i.addEventListener('input', upd);
      return [i, h('datalist', { id: id }, items.map(function (v) { return h('option', { value: v }); }))];
    }
    var gIn = listIn('isk-cm-gskt', GASKETS, rep.gskt, 'From the spec: ' + (C.partMat(sp, 'gasket') || 'spiral wound'));
    var bIn = listIn('isk-cm-bolt', BOLTING, rep.boltMat, 'From the spec: ' + C.partMat(sp, 'boltSet'));
    var kitDef = rep.insKit != null ? !!rep.insKit : !!sp.insKit;
    var kitC = h('input', { type: 'checkbox', checked: kitDef }); kitC.addEventListener('change', upd);
    var symC = h('input', { type: 'checkbox', checked: true });
    var out = h('div', { class: 'cmOut', style: 'margin-top:8px;font-size:12.5px;line-height:1.5' });

    function draft() {
      var o = { cls: clsS.value ? parseInt(clsS.value, 10) : null, face: faceS.value || null,
                gskt: gIn[0].value.trim() || null, boltMat: bIn[0].value.trim() || null, insKit: kitC.checked };
      if (o.insKit === !!sp.insKit && rep.insKit == null) o.insKit = null;
      return o;
    }
    function apply(el, o) {
      ['cls', 'face', 'gskt', 'boltMat', 'insKit'].forEach(function (k) { if (o[k] == null) delete el[k]; else el[k] = o[k]; });
    }
    function upd() {
      var o = draft(), lines = [], studs = 0, nuts = 0;
      clear(out);
      joints.forEach(function (j, i) {
        var probe = Object.assign({}, j.rep); apply(probe, o);
        var goods = A.Bom.jointGoods(doc, probe, j.els);
        var stud = goods.filter(function (g) { return g.row.stud; })[0];
        var gs = goods[0].row;
        var gtxt = C.describe(gs.kind, { size: gs.size, rating: gs.rating, gasket: gs.gasket, ringMat: gs.mat, face: gs.face }) + (gs.extra ? ', ' + gs.extra : '');
        var other = j.els.filter(function (x) { return x !== e; })[0];
        var head = 'Joint ' + (i + 1) + ' — ' + j.rep.size + '" ' + (A.Bom.jointRating(doc, probe) || '') +
                   (other ? ', to the ' + C.label(other.kind).toLowerCase() : ', one face on this drawing');
        out.appendChild(h('div', { style: 'margin:0 0 6px' }, [
          h('b', { text: head }),
          h('div', { text: stud ? stud.qty + ' × ' + stud.row.descOverride + ' (' + (stud.qty * 2) + ' nuts)'
                                : 'Studs: not a B16.5 class and size - one set listed, size it from the flange maker.' }),
          h('div', { text: gtxt })
        ]));
        if (stud) { studs += stud.qty; nuts += stud.qty * 2; }
      });
      out.appendChild(h('p', { class: 'note', style: 'margin:4px 0 0', text: 'Total ' + studs + ' studs, ' + nuts + ' nuts, ' + joints.length +
        (kitC.checked ? ' insulating kit' : ' gasket') + (joints.length === 1 ? '' : 's') +
        '. Stud lengths are ASME B16.5 for the facing; check them against the job’s bolting spec.' }));
    }
    function save() {
      var o = draft(), placed = 0;
      joints.forEach(function (j) {
        j.els.forEach(function (x) { apply(x, o); });
        if (!symC.checked) return;
        /* The gasket symbol sits on the flange face of the joint. */
        var f = j.els.filter(function (x) { return C.comp(x.kind).group === 'Flange'; })[0] || j.els[0];
        var r = M.resolve(pg, f), gk = (o.insKit != null ? o.insKit : !!sp.insKit) ? 'insKit' : (o.face || sp.face) === 'RTJ' ? 'gasketRing' : 'gasket';
        var has = pg.elements.some(function (x) { return x.k === 'fit' && A.Bom.JOINT_GOODS[x.kind] && x.kind !== 'boltSet' && G.len(G.sub(M.resolve(pg, x).p, r.p)) < 0.05; });
        if (has) return;
        var g = M.makeFit(doc, gk, r.p, r.d);
        if (f.host) { g.host = f.host; g.t = f.t; g.rev = !!f.rev; }
        g.size = f.size; g.sched = f.sched; g.spec = f.spec;
        M.add(pg, g); placed++;
      });
      doc.settings.autoGaskets = true;
      closeModal('isk-cm');
      done('Connection materials set on ' + joints.length + ' joint' + (joints.length === 1 ? '' : 's') +
           (placed ? ', ' + placed + ' gasket symbol' + (placed === 1 ? '' : 's') + ' drawn' : '') + '. They are on the BOM.');
      refreshActivePane();
    }
    var grid = h('div', { class: 'wizgrid', style: 'grid-template-columns:1fr' }, [
      row('Class', clsS), row('Facing', faceS),
      row('Gasket', h('div', { style: 'flex:1;min-width:0' }, gIn)), row('Bolting', h('div', { style: 'flex:1;min-width:0' }, bIn))
    ]);
    modal('isk-cm', '', [
      h('h3', { text: 'Connection materials — ' + (e.size ? e.size + '" ' : '') + C.label(e.kind) }),
      h('p', { class: 'note', style: 'margin:0 0 6px', text: joints.length === 1 ? 'One bolted joint.' : joints.length + ' bolted joints - one each side.' }),
      grid,
      h('label', { class: 'check', style: 'margin-top:6px' }, [kitC, h('span', { text: 'Insulating kit (cathodic protection break, dissimilar metals, or as the service requires)' })]),
      h('label', { class: 'check' }, [symC, h('span', { text: 'Draw the gasket at the joint' })]),
      out,
      h('div', { class: 'rowflex wizbtns' }, [btn('Add to the joint', save, 'primary'), btn('Cancel', function () { closeModal('isk-cm'); })])
    ]);
    upd();
  }

  /* ---- thrust blocks ----
     Test pressure, soil and safety factor are the drawing's (Setup keeps
     them); the block is on the fitting, so it follows the drawing. */
  function thrustDialog(pg, e) {
    var doc = app.doc, st = doc.settings;
    var pIn = h('input', { value: st.tbTest || 200, style: 'width:100%' });
    var soilS = sel(M.SOILS.map(function (s) { return { v: s.v, t: s.t }; }), st.tbSoil == null ? 2000 : st.tbSoil, upd);
    var sfIn = h('input', { value: st.tbSF || 1.5, style: 'width:100%' });
    var out = h('div', { style: 'margin-top:8px;font-size:12.5px;line-height:1.5' });
    [pIn, sfIn].forEach(function (i) { i.addEventListener('input', upd); });
    function setVals() { st.tbTest = parseFloat(pIn.value) || 200; st.tbSoil = parseFloat(soilS.value); st.tbSF = parseFloat(sfIn.value) || 1.5; }
    function upd() {
      var keep = [st.tbTest, st.tbSoil, st.tbSF]; setVals();
      var th = M.thrustOf(doc, pg, e);
      st.tbTest = keep[0]; st.tbSoil = keep[1]; st.tbSF = keep[2];
      clear(out);
      if (!th) return;
      out.appendChild(h('div', { html: '<b>' + e.size + '" ' + th.why + '</b> \u2014 thrust ' + Math.round(th.T).toLocaleString('en-US') + ' lb at ' + th.P + ' psi' }));
      out.appendChild(h('div', { html: isFinite(th.area) ? 'Bearing area <b>' + th.area.toFixed(1) + ' sq ft</b> (' + (Math.sqrt(th.area)).toFixed(1) + ' ft square) against undisturbed soil, safety factor ' + th.SF
                                                         : '<b>Soil not suitable for blocking</b> - restrain the joints or get the engineer\u2019s detail.' }));
      out.appendChild(h('p', { class: 'note', style: 'margin:6px 0 0', text: 'T = 2PA sin(\u03b8/2) at bends, PA at tees and dead ends, P(A1-A2) at reducers; A on the pipe OD. ' +
        'NFPA 24 tests a fire main at 200 psi or 50 psi over working, whichever is more. Soil values: ODOT RD250 - a geotechnical report governs where there is one.' }));
    }
    function save(all) {
      setVals();
      var n = 0;
      if (all) pg.elements.forEach(function (o) { if (o.k === 'fit' && !o.tb && !A.Bom.JOINT_GOODS[o.kind] && C.comp(o.kind).group !== 'Flange' && M.thrustOf(doc, pg, o)) { o.tb = true; n++; } });
      else e.tb = true;
      closeModal('isk-tb');
      done(all ? 'Thrust blocks on ' + n + ' more fittings on this sheet.' : 'Thrust block TB-' + M.thrustNo(pg, e) + ' added.');
    }
    modal('isk-tb', '', [
      h('h3', { text: 'Thrust block \u2014 ' + e.size + '" ' + C.label(e.kind) }),
      h('div', { class: 'wizgrid', style: 'grid-template-columns:1fr' }, [row('Test pressure (psi)', pIn), row('Soil', soilS), row('Safety factor', sfIn)]),
      out,
      h('div', { class: 'rowflex wizbtns' }, [
        btn(e.tb ? 'Update' : 'Add thrust block', function () { save(false); }, 'primary'),
        btn('Add to every bend, tee and dead end on this sheet', function () { save(true); }),
        e.tb ? btn('Remove', function () { delete e.tb; closeModal('isk-tb'); done('Thrust block removed.', 'warn'); }, 'danger') : null,
        btn('Cancel', function () { closeModal('isk-tb'); })
      ])
    ]);
    upd();
  }

  var COUNTER_KEY = { weld: 'nextWeld', flange: 'nextFlange', material: 'nextMat' };
  function calloutMenu(pg, e) {
    var kind = e.kind || 'weld';
    return [
      { title: (CALL_LABEL[kind] || 'Callout') + (e.text ? ' · ' + e.text : '') },
      { label: kind === 'weld' ? 'Edit weld info (welder, date, X-ray)\u2026' : kind === 'flange' ? 'Edit bolt-up info\u2026' : 'Edit heat number\u2026',
        icon: 'pencil', run: function () { calloutDialog(e); } },
      kind === 'weld' ? { label: 'NDE complete', icon: 'weld', sub: M.ndeProcs(app.doc).map(function (p) {
          var code = String(p.code).toUpperCase();
          return { label: code + (p.name ? ' - ' + p.name : ''), swatch: p.color, on: (e.ndeDone || []).indexOf(code) >= 0,
                   run: function () { toggleNde(e, code); done((e.ndeDone || []).indexOf(code) >= 0 ? code + ' marked complete.' : code + ' cleared.'); } };
        }).concat(e.ndeDone && e.ndeDone.length ? ['-', { label: 'Clear all NDE triangles', run: function () { delete e.ndeDone; done('NDE triangles cleared.'); } }] : []) } : null,
      kind === 'weld' ? ndeReportMenu(e) : null,
      (function () {
        var P = app.project, x = kind !== 'flange' ? A.Project.heat(P, e.text2) : null;
        return x && P.open && x.file ? { label: 'Open the MTR for heat ' + x.heat, icon: 'pencil', run: function () { P.open('mtr', x); } } : null;
      })(),
      { label: 'Square the leader (90\u00b0)', icon: 'right', run: function () {
          M.squareLeads(app.doc, pg, [e.id]); done('Leader squared to the pipe.');
        } },
      { label: 'Flip to the other side', icon: 'left', disabled: !(e.t && e.t.length === 2 && e.c), run: function () {
          e.c = [2 * e.t[0] - e.c[0], 2 * e.t[1] - e.c[1]]; done();
        } },
      { label: 'Renumber from here…', icon: 'pencil', run: function () {
          var m = String(e.text || '').match(/^(.*?)(\d+)\s*$/);
          ask('Renumber from here', 'Every bubble of this kind from this number up is renumbered in order.', m ? m[2] : '1', function (start) {
          var n = parseInt(start, 10);
          if (!(n > 0)) { app.setStatus('Give a whole number to start from.'); return; }
          function num(c) { var q = String(c.text || '').match(/(\d+)\s*$/); return q ? parseInt(q[1], 10) : 0; }
          var mine = num(e);
          var list = pg.elements.filter(function (c) { return c.k === 'call' && (c.kind || 'weld') === kind && num(c) >= mine; })
                       .sort(function (p, q) { return num(p) - num(q); });
          list.forEach(function (c) {
            var pre = String(c.text || '').replace(/\d+\s*$/, '');
            c.text = pre + (n++);
          });
          var ck = COUNTER_KEY[kind];
          if (ck) app.doc.settings[ck] = Math.max(app.doc.settings[ck] || 1, n);
          done(list.length + ' bubble' + (list.length === 1 ? '' : 's') + ' renumbered.');
          }, { ok: 'Renumber' });
        } },
      '-',
      { label: 'Duplicate', icon: 'copy', key: 'Ctrl+D', run: function () { app.duplicateSel(); } },
      { label: e.key && pg.map ? 'Delete - no weld / item here' : 'Delete', icon: 'trash', cls: 'danger', key: 'Del', run: function () {
          M.remove(pg, e.id); app.clearSelection();
          done(e.key && pg.map ? 'Bubble removed. It stays off this map - "Bring back removed bubbles" is on the Properties tab.' : 'Callout deleted.', 'warn');
        } }
    ];
  }

  function markupMenu(pg, e) {
    var name = { note: 'Text', revtri: 'Revision triangle', cloud: 'Revision cloud', hl: 'Highlight', fw: 'Field weld', cont: 'Continuation', stamp: 'Stamp', meas: 'Measurement' }[e.k] || 'Item';
    var edit = e.k === 'note' ? function () { app.editNote(e); }
             : e.k === 'revtri' ? function () { app.editRevTri(e); }
             : e.k === 'stamp' ? function () { app.editStamp(e); } : null;
    return [
      { title: name + (e.text ? ' · ' + e.text : '') },
      edit ? { label: e.k === 'stamp' ? 'Fill in the stamp\u2026' : 'Edit the text', icon: 'pencil', run: edit } : null,
      e.k === 'stamp' ? { label: 'Stamp', icon: 'stamp', sub: M.STAMP_KINDS.map(function (k) {
          return { label: k.t, swatch: k.c, on: e.kind === k.v, run: function () { e.kind = k.v; done(); } };
        }) } : null,
      { label: 'Bring to front', icon: 'right', run: function () { M.reorder(pg, [e.id], true); done(); } },
      { label: 'Send to back', icon: 'left', run: function () { M.reorder(pg, [e.id], false); done(); } },
      e.k === 'hl' ? { label: 'Colour', swatch: e.color || '#f5e050', sub: M.HL_COLORS.map(function (c) {
          return { label: c.t, swatch: c.v, on: String(e.color || '').toLowerCase() === c.v.toLowerCase(), run: function () { e.color = c.v; done(); } };
        }) } : null,
      M.isMarkup(e) ? { label: 'Punch item', icon: 'flag', sub: [{ v: '', t: 'Not a punch item' }, { v: 'open', t: 'Open' }, { v: 'closed', t: 'Closed' }].map(function (o) {
          return { label: o.t, on: (e.status || '') === o.v, run: function () { app.setPunch(e, o.v); props(); } };
        }) } : null,
      M.isMarkup(e) ? { label: 'Attach photos\u2026', icon: 'image', run: function () { app.addPhotos(e, function () { props(); }); } } : null,
      '-',
      e.k !== 'fw' && e.k !== 'cont' ? { label: 'Duplicate', icon: 'copy', key: 'Ctrl+D', run: function () { app.duplicateSel(); } } : null,
      { label: 'Delete', icon: 'trash', cls: 'danger', key: 'Del', run: function () { M.remove(pg, e.id); app.clearSelection(); done('Deleted.', 'warn'); } },
      { label: 'Properties', icon: 'info', run: function () { app.focusProperties(); } }
    ];
  }

  function multiMenu(pg, ids) {
    var pipesSel = ids.map(function (id) { return M.byId(pg, id); }).filter(function (o) { return o && o.k === 'pipe'; });
    var fitsSel = ids.map(function (id) { return M.byId(pg, id); }).filter(function (o) { return o && (o.k === 'fit' || o.k === 'olet' || o.k === 'sup'); });
    return [
      { title: ids.length + ' items selected' },
      { label: 'Delete all', icon: 'trash', cls: 'danger', key: 'Del', run: function () {
          ids.forEach(function (id) { M.remove(pg, id); }); app.clearSelection(); done(ids.length + ' items deleted.', 'warn');
        } },
      pipesSel.length ? { label: 'Pipe colour', swatch: '', sub: colourSub('', function (v) {
          pipesSel.forEach(function (p) { if (v) p.color = v; else delete p.color; }); done();
        }) } : null,
      pipesSel.length ? { label: 'Grade', icon: 'pipe', sub: [
          { label: 'Above ground', run: function () { pipesSel.forEach(function (p) { delete p.ug; delete p.cover; }); done(); } },
          { label: 'Below ground (buried)', run: function () { pipesSel.forEach(function (p) { p.ug = true; }); done(); } }
        ] } : null,
      fitsSel.length ? { label: 'Fitting colour', swatch: '', sub: fitColourSub('', function (v) {
          fitsSel.forEach(function (f) { if (v) f.color = v; else delete f.color; }); done();
        }) } : null,
      { label: 'Set size', icon: 'pipe', sub: C.SIZES.map(function (z) { return { label: z.k + '"', run: function () {
          ids.forEach(function (id) { var o = M.byId(pg, id); if (o && o.size != null) o.size = z.k; }); done();
        } }; }) },
      { label: 'Set schedule', icon: 'pipe', sub: C.schedulesFor(app.doc.active.size, specMatOf(), app.doc.active.ends).map(function (z) { return { label: C.schedOptLabel(z), run: function () {
          ids.forEach(function (id) { var o = M.byId(pg, id); if (o && o.sched != null) o.sched = z; }); done();
        } }; }) },
      { label: 'Set spec', icon: 'pipe', sub: app.doc.specs.map(function (z) { return { label: z.name, run: function () {
          ids.forEach(function (id) { var o = M.byId(pg, id); if (o && o.spec != null) o.spec = z.id; }); done();
        } }; }) },
      '-',
      { label: 'Bring to front', icon: 'right', run: function () { M.reorder(pg, ids, true); done(); } },
      { label: 'Send to back', icon: 'left', run: function () { M.reorder(pg, ids, false); done(); } },
      { label: 'Copy', icon: 'copy', key: 'Ctrl+C', run: function () { app.copySel(); } },
      { label: 'Cut', icon: 'copy', key: 'Ctrl+X', run: function () { app.cutSel(); } },
      { label: 'Duplicate', icon: 'copy', key: 'Ctrl+D', run: function () { app.duplicateSel(); } }
    ];
  }

  function paperMenu(pg, sp) {
    var onMap = !!pg.map;
    return [
      { title: onMap ? 'Map sheet' : 'Sheet' },
      onMap ? null : { label: 'Start a pipe run here', icon: 'pipe', key: 'P', run: function () { A.Tools.startRunAt(sp); } },
      { label: 'Text here', icon: 'note', key: 'T', run: function () {
          var n = M.add(pg, { k: 'note', p: sp.slice(), text: 'NOTE', size: 14 });
          app.snapshot(); app.selectOnly(n.id); app.refresh(); app.editNote(n);
        } },
      { label: 'Stamp here', icon: 'stamp', key: 'K', run: function () {
          var stp = M.add(pg, M.makeStamp(app.doc, sp)); app.snapshot(); app.selectOnly(stp.id); app.refresh(); stampDialog(stp);
        } },
      { label: 'Paste here', icon: 'copy', key: 'Ctrl+V', disabled: !(app.clip && app.clip.length), run: function () { app.paste(sp); } },
      { label: 'Square up every leader (90\u00b0)', icon: 'right', disabled: !pg.elements.some(function (x) { return x.k === 'call'; }), run: function () {
          var n = M.squareLeads(app.doc, pg); done(n + ' bubble' + (n === 1 ? '' : 's') + ' squared to the pipe.');
        } },
      { label: 'Select all', icon: 'lasso', key: 'Ctrl+A', run: function () { app.selectAll(); } },
      onMap ? { label: 'Table', icon: 'sheet', sub: [
          { label: 'Put it back in the column', run: function () { delete pg.map.tbl; done(); } },
          { label: 'Move it here (top left corner at the pointer)', run: function () { pg.map.tbl = Object.assign({}, pg.map.tbl || {}, { x: sp[0], y: sp[1], w: (pg.map.tbl && pg.map.tbl.w) || 560 }); done(); } },
          { label: (pg.map.tbl && pg.map.tbl.hidden) ? 'Show it' : 'Hide it', run: function () { pg.map.tbl = Object.assign({}, pg.map.tbl || {}); if (pg.map.tbl.hidden) delete pg.map.tbl.hidden; else pg.map.tbl.hidden = true; done(); } },
          '-',
          { label: 'Small text', on: (pg.map.tbl || {}).fs === 0.75, run: function () { pg.map.tbl = Object.assign({}, pg.map.tbl || {}, { fs: 0.75 }); done(); } },
          { label: 'Compact text', on: (pg.map.tbl || {}).fs === 0.88, run: function () { pg.map.tbl = Object.assign({}, pg.map.tbl || {}, { fs: 0.88 }); done(); } },
          { label: 'Normal text', on: !(pg.map.tbl || {}).fs, run: function () { pg.map.tbl = Object.assign({}, pg.map.tbl || {}); delete pg.map.tbl.fs; done(); } }
        ] } : null,
      '-',
      { label: 'Center the drawing', icon: 'center', run: function () { app.recenter(); } },
      { label: 'Fit the sheet', icon: 'fitview', run: function () { app.fitView(); } },
      { label: app.doc.settings.showGrid ? 'Hide the grid' : 'Show the grid', icon: 'sheet', key: 'G', run: function () {
          app.doc.settings.showGrid = !app.doc.settings.showGrid; app.refresh(); app.syncSettings();
        } }
    ];
  }

  /* ---- the bubble's own form ----
     Everything a callout records, in one card: a double-click on any bubble
     opens it, on a drawing or on a weld, heat or flange map. Enter saves,
     Esc leaves it as it was. */
  var CALL_FORM = {
    weld: [['text', 'Weld no.'], ['stencil', 'Welder stencil', 'list'], ['wps', 'WPS', 'wps'], ['date', 'Date welded', 'date'],
           ['nde', 'X-ray / NDE no.'], ['result', 'Result', ['', 'ACC', 'REJ', 'REPAIRED', 'CUT OUT']],
           ['pwht', 'PWHT (chart no. / date)'], ['hb', 'Hardness (HB)'],
           ['text2', 'Heat no. (lower half)'], ['remark', 'Remark']],
    material: [['text', 'Mark'], ['text2', 'Heat no. (from the MTR)'], ['desc', 'Description'], ['remark', 'Remark']],
    flange: [['text', 'Flange no.'], ['bolts', 'Bolts'], ['torqueSpec', 'Torque required'], ['torque', 'Torque achieved'],
             ['wrench', 'Wrench no. / cal.'], ['by', 'Bolted up by'], ['date', 'Date', 'date'], ['note', 'Note'], ['remark', 'Remark']]
  };
  function calloutDialog(e, focusKey) {
    var kind = e.kind || 'weld';
    var fields = CALL_FORM[kind] || CALL_FORM.weld;
    var inputs = {};
    var grid = h('div', { class: 'wizgrid', style: 'grid-template-columns:1fr' });
    fields.forEach(function (f) {
      var key = f[0], type = f[2], ctrl;
      if (Array.isArray(type)) {
        ctrl = sel(type.map(function (v) { return { v: v, t: v || '-' }; }), e[key] || '', function () {});
      } else if (type === 'wps') {
        var cw = A.WeldLog.context(app.doc, app.page(), e), spw = cw.spec && cw.spec.wps;
        ctrl = sel([{ v: '', t: spw ? 'From the spec: ' + spw : '-' }].concat(A.WeldLog.qual(app.doc).wps.filter(function (w) { return w.no; })
                 .map(function (w) { return { v: w.no, t: w.no + (w.process ? ' (' + w.process + ')' : '') }; })), e[key] || '', function () {});
      } else {
        ctrl = h('input', { value: e[key] == null ? '' : e[key], type: type === 'date' ? 'date' : 'text',
                            list: type === 'list' ? 'isk-dlg-stencils' : null, autocomplete: 'off', spellcheck: 'false' });
      }
      inputs[key] = ctrl;
      grid.appendChild(row(f[1], ctrl));
    });
    var stl = (app.welders || []).slice();
    A.WeldLog.qual(app.doc).welders.forEach(function (w) { if (w.stencil && stl.indexOf(w.stencil) < 0) stl.push(w.stencil); });
    var stencils = h('datalist', { id: 'isk-dlg-stencils' }, stl.map(function (w) { return h('option', { value: w }); }));
    var fillC = h('input', { type: 'checkbox', checked: !!e.fill });
    var title = (CALL_LABEL[kind] || 'Callout') + (e.text ? ' ' + e.text : '');
    var pg = app.page();
    function save() {
      Object.keys(inputs).forEach(function (k) {
        var v = String(inputs[k].value || '').trim();
        if (v) e[k] = v; else if (k !== 'text') delete e[k];
      });
      e.fill = fillC.checked;
      closeModal('isk-call');
      app.snapshot(); app.refresh(); props(); refreshActivePane();
      toast(title + ' saved.', 'ok');
    }
    var wrap = modal('isk-call', '', [
      h('h3', { text: title }),
      h('p', { class: 'note', style: 'margin:0 0 6px', text: kind === 'weld'
        ? 'The stencil shows in a box beside the bubble, the X-ray number over it and the date along the leader.'
        : kind === 'material' ? 'The heat number goes in the lower half of the bubble.'
        : 'Bolt-up record for this joint.' }),
      grid, stencils,
      h('label', { class: 'check', style: 'margin-top:8px' }, [fillC, h('span', { text: kind === 'weld' ? 'Weld complete (fills the bubble)' : 'Verified (fills the bubble)' })]),
      h('div', { class: 'rowflex wizbtns' }, [
        btn('Save', save, 'primary'),
        btn('Cancel', function () { closeModal('isk-call'); })
      ])
    ]);
    wrap.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && (ev.target.tagName || '').toLowerCase() === 'input') { ev.preventDefault(); save(); }
    });
    setTimeout(function () {
      var f = inputs[focusKey || (kind === 'material' && pg.map ? 'text2' : 'text')];
      if (f) { f.focus(); if (f.select) f.select(); }
    }, 0);
  }

  /* The Components tab, with the part that is loaded showing. */
  function showComponents() {
    var t = document.querySelector('#side .tab[data-pane="paneParts"]');
    if (t) t.click();
    var on = document.querySelector('#paneParts .part.active');
    if (on && on.scrollIntoView) on.scrollIntoView({ block: 'center' });
  }

  /* ---- a question asked in the page ----
     prompt() does not exist in the desktop shell - it returns nothing and
     the action silently does nothing - so every typed answer is asked here.
     Resolves with the text, or null for Cancel / Esc. */
  function askP(title, text, value, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var inp = h('input', { value: value == null ? '' : String(value), autocomplete: 'off', spellcheck: 'false',
                             style: 'width:100%;font-size:14px;padding:8px 10px;min-height:36px' });
      var done = false;
      function finish(v) { if (done) return; done = true; closeModal('isk-ask'); resolve(v); }
      var wrap = modal('isk-ask', 'ask', [
        h('h3', { text: title }),
        text ? h('p', { class: 'note', style: 'margin:0 0 8px', text: text }) : null,
        inp,
        h('div', { class: 'rowflex wizbtns' }, [
          btn(opts.ok || 'OK', function () { finish(inp.value); }, 'primary'),
          btn('Cancel', function () { finish(null); })
        ])
      ], { top: true });
      wrap._isk_onclose = function () { if (!done) { done = true; resolve(null); } };
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); finish(inp.value); } });
      setTimeout(function () { inp.focus(); inp.select(); }, 0);
    });
  }
  function ask(title, text, value, cb, opts) { askP(title, text, value, opts).then(function (v) { if (v != null) cb(v); }); }

  /* ---- the stamp's own form ---- */
  function stampDialog(e) {
    var st = app.doc.settings;
    var kindS = sel(M.STAMP_KINDS.map(function (k) { return { v: k.v, t: k.t }; }), e.kind || 'asbuilt', function () {});
    var by = h('input', { value: e.by || '', autocomplete: 'off' });
    var date = h('input', { type: 'date', value: e.date || '' });
    var co = h('input', { value: e.company || '', autocomplete: 'off', placeholder: 'company' });
    var note = h('input', { value: e.note || '', autocomplete: 'off', placeholder: 'e.g. per field markup, job 4471' });
    var size = sel([{ v: 0.75, t: 'Small' }, { v: 1, t: 'Standard' }, { v: 1.3, t: 'Large' }], e.s || 1, function () {});
    function save() {
      e.kind = kindS.value; e.by = by.value.trim(); e.date = date.value; e.company = co.value.trim();
      e.note = note.value.trim(); e.s = parseFloat(size.value) || 1;
      /* Remembered for the next stamp: the person stamping is usually the
         same person all day. */
      st.stampKind = e.kind; st.stampBy = e.by; st.stampCompany = e.company;
      closeModal('isk-stamp');
      app.snapshot(); app.refresh(); props();
      toast(M.stampKind(e.kind).t + ' stamp saved.', 'ok');
    }
    var grid = h('div', { class: 'wizgrid' }, [
      row('Stamp', kindS), row('Size', size), row('By', by), row('Date', date), row('Company', co), row('Note', note)
    ]);
    var wrap = modal('isk-stamp', '', [
      h('h3', { text: 'Stamp' }),
      h('p', { class: 'note', style: 'margin:0', text: 'Drag it where it goes. It prints exactly as shown, on this sheet only.' }),
      grid,
      h('div', { class: 'rowflex wizbtns' }, [
        btn('Delete', function () { M.remove(app.page(), e.id); closeModal('isk-stamp'); app.clearSelection(); app.snapshot(); app.refresh(); }, 'danger'),
        h('span', { style: 'flex:1' }),
        btn('Save', save, 'primary'), btn('Cancel', function () { closeModal('isk-stamp'); })
      ])
    ]);
    wrap.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && (ev.target.tagName || '').toLowerCase() === 'input') { ev.preventDefault(); save(); }
    });
    setTimeout(function () { by.focus(); }, 0);
  }

  /* ---- rolling offset ---- */
  function offsetDialog() {
    var T = A.Tools.state, pg = app.page();
    if (pg.map || pg.spool) { toast('Draw offsets on the drawing sheet.', 'warn'); return; }
    var ids = Object.keys(app.selection), one = ids.length === 1 ? M.byId(pg, ids[0]) : null;
    var from = T.draft ? 'the end of the run being drawn' : (one && one.k === 'pipe' ? 'the free end of the selected ' + one.size + '" pipe' : null);
    var axes = [
      { lab: 'East / West', pos: 'East', neg: 'West', i: 0 },
      { lab: 'North / South', pos: 'North', neg: 'South', i: 1 },
      { lab: 'Up / Down', pos: 'Up', neg: 'Down', i: 2 }
    ];
    var ctrls = axes.map(function (a) {
      var dir = sel([{ v: 1, t: a.pos }, { v: -1, t: a.neg }], 1, function () { upd(); });
      var len = h('input', { placeholder: "0  (e.g. 2-6)", autocomplete: 'off', spellcheck: 'false', style: 'width:110px' });
      len.addEventListener('input', upd);
      return { a: a, dir: dir, len: len };
    });
    var out = h('div', { class: 'note', style: 'margin-top:8px;min-height:2.6em' });
    function vec() {
      var v = [0, 0, 0], bad = false;
      ctrls.forEach(function (c) {
        var s = c.len.value.trim();
        if (!s) return;
        var L = A.Tools.parseLength(s);
        if (!(L >= 0)) { bad = true; return; }
        v[c.a.i] = L * parseFloat(c.dir.value);
      });
      return bad ? null : v;
    }
    function upd() {
      var v = vec();
      if (!v) { out.textContent = 'One of those does not read as a length. Try 2-6, 30 or 2\'-6".'; return; }
      var L = G.len(v);
      if (!(L > 0)) { out.textContent = 'Give the offsets. Leave any that do not apply blank.'; return; }
      var hz = Math.hypot(v[0], v[1]), n = [0, 1, 2].filter(function (i) { return Math.abs(v[i]) > 0.01; }).length;
      var parts = ['Travel ' + G.feetInches(L)];
      if (n === 3) parts.push('rolling offset - plan offset ' + G.feetInches(hz) + ', rise ' + G.feetInches(Math.abs(v[2])));
      else if (n === 2) parts.push('offset at ' + (Math.atan2(v[2] ? Math.abs(v[2]) : Math.abs(v[1]), v[2] ? hz : Math.abs(v[0])) * 180 / Math.PI).toFixed(1) + '°');
      else parts.push('straight leg');
      out.textContent = parts.join(' · ') + '.';
    }
    function draw() {
      var v = vec();
      if (!v || !(G.len(v) > 0.25)) { upd(); return; }
      if (!A.Tools.offsetRun(v)) {
        out.textContent = 'Start a run with the Pipe tool, or select one pipe, and then give the offset.';
        return;
      }
      closeModal('isk-offset');
      app.svg.focus();
    }
    var grid = h('div', { style: 'display:grid;grid-template-columns:auto auto 1fr;gap:8px 10px;align-items:center;margin-top:10px' });
    ctrls.forEach(function (c) {
      grid.appendChild(h('span', { class: 'muted', text: c.a.lab }));
      grid.appendChild(c.dir);
      grid.appendChild(c.len);
    });
    var wrap = modal('isk-offset', 'offset', [
      h('h3', { text: 'Rolling offset' }),
      h('p', { class: 'note', style: 'margin:0', text: from
        ? 'From ' + from + '. Give how far it goes each way; the leg is drawn true length with its skew triangle, and the elbows are put in for the angle it turns.'
        : 'Start a run with the Pipe tool (or select one pipe) first - the offset is drawn from the end of it.' }),
      grid, out,
      h('div', { class: 'rowflex wizbtns' }, [btn('Draw it', draw, 'primary'), btn('Cancel', function () { closeModal('isk-offset'); })])
    ]);
    wrap.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); draw(); } });
    upd();
    setTimeout(function () { ctrls[0].len.focus(); }, 0);
  }

  /* ---- the weld log ----
     Every weld on every sheet in one window, checked against the welders
     and WPSs the job has, with the NDE percentages beside it. */
  var wlogTab = 'welds', wlogFilter = 'all';
  function weldLog(tab) {
    if (tab) wlogTab = tab;
    var doc = app.doc, W = A.WeldLog, Q = W.qual(doc);
    var body = h('div', { class: 'wlbody' });
    var tabsEl = h('div', { class: 'wltabs' });
    function cellIn(val, onSet, opts) {
      opts = opts || {};
      var i = h('input', { value: val == null ? '' : val, type: opts.type || 'text', placeholder: opts.ph || '',
                           list: opts.list || null, autocomplete: 'off', spellcheck: 'false', style: opts.w ? 'width:' + opts.w : null });
      i.addEventListener('change', function () { onSet(i.value.trim()); });
      return i;
    }
    function changed(rerender) { app.snapshot(); app.refresh(); if (rerender !== false) render(); }
    function stencilList() {
      var s = {};
      (app.welders || []).forEach(function (x) { s[x] = 1; });
      Q.welders.forEach(function (w) { if (w.stencil) s[w.stencil] = 1; });
      return h('datalist', { id: 'isk-wl-stencils' }, Object.keys(s).map(function (x) { return h('option', { value: x }); }));
    }
    function wpsOpts(extra) {
      return [{ v: '', t: extra || '-' }].concat(Q.wps.filter(function (w) { return w.no; }).map(function (w) { return { v: w.no, t: w.no + (w.process ? ' (' + w.process + ')' : '') }; }));
    }

    function weldsTab() {
      var rows = W.rows(doc), errs = 0, warns = 0, list = [];
      rows.forEach(function (r) {
        r.issues = W.check(doc, r);
        if (r.issues.some(function (x) { return x.level === 'err'; })) errs++;
        else if (r.issues.length) warns++;
        var keep = wlogFilter === 'all' || (wlogFilter === 'issues' && r.issues.length) ||
                   (wlogFilter === 'open' && !W.isWelded(r.el)) || (wlogFilter === 'nde' && W.isWelded(r.el) && !W.isExamined(r.el));
        if (keep) list.push(r);
      });
      body.appendChild(h('div', { class: 'wlsum' }, [
        h('span', { html: '<b>' + rows.length + '</b> welds' }),
        h('span', { class: errs ? 'bad' : 'good', html: '<b>' + errs + '</b> not covered' }),
        h('span', { class: warns ? 'warn' : '', html: '<b>' + warns + '</b> to look at' }),
        h('span', { style: 'flex:1' }),
        sel([{ v: 'all', t: 'Every weld' }, { v: 'issues', t: 'With a finding' }, { v: 'open', t: 'Not welded yet' }, { v: 'nde', t: 'Welded, not examined' }],
            wlogFilter, function (v) { wlogFilter = v; render(); })
      ]));
      if (!rows.length) {
        body.appendChild(h('p', { class: 'note', text: 'No weld bubbles yet. Make a weld map of a sheet (right-click its tab) or place weld callouts, and they are listed here.' }));
        return;
      }
      body.appendChild(stencilList());
      var t = h('table', { class: 'wl' });
      t.appendChild(h('thead', {}, [h('tr', {}, ['Sht', 'Weld', 'Size', 'Wall', 'Spec', 'WPS', 'Welder', 'Date', 'NDE no.', 'Result', 'PWHT', 'HB', 'Findings'].map(function (x) { return h('th', { text: x }); }))]));
      var tb = h('tbody');
      list.forEach(function (r) {
        var e = r.el, spWps = r.ctx.spec && r.ctx.spec.wps;
        var wpsSel = sel(wpsOpts(spWps ? 'spec: ' + spWps : '-'), e.wps || '', function (v) { if (v) e.wps = v; else delete e.wps; changed(); });
        var res = sel(['', 'ACC', 'REJ', 'REPAIRED', 'CUT OUT'].map(function (v) { return { v: v, t: v || '-' }; }), e.result || '', function (v) { if (v) e.result = v; else delete e.result; changed(); });
        var iss = h('td', { class: 'iss' });
        if (!r.issues.length) iss.appendChild(h('span', { class: 'ok', text: W.isWelded(e) ? '✓' : '' }));
        r.issues.forEach(function (x) { iss.appendChild(h('div', { class: x.level, text: x.text })); });
        tb.appendChild(h('tr', { class: r.issues.some(function (x) { return x.level === 'err'; }) ? 'rowerr' : '' }, [
          h('td', { class: 'num', text: String(r.sheet) }),
          h('td', { class: 'nw' }, [h('a', { href: '#', text: e.text || '-', onclick: function (ev) {
            ev.preventDefault(); closeModal('isk-weldlog');
            if (doc.current !== r.pageIndex) app.goPage(r.pageIndex);
            app.selectOnly(e.id); app.refresh(); app.focusProperties();
          } })]),
          h('td', { class: 'num', text: r.ctx.size + '"' }),
          h('td', { class: 'num', text: r.ctx.wall.toFixed(3) }),
          h('td', { class: 'nw', text: r.ctx.spec ? r.ctx.spec.name : '' }),
          h('td', {}, [wpsSel]),
          h('td', {}, [cellIn(e.stencil, function (v) { if (v) e.stencil = v; else delete e.stencil; changed(); }, { list: 'isk-wl-stencils', w: '74px' })]),
          h('td', {}, [cellIn(e.date, function (v) { if (v) e.date = v; else delete e.date; changed(); }, { type: 'date' })]),
          h('td', {}, [cellIn(e.nde, function (v) { if (v) e.nde = v; else delete e.nde; changed(); }, { w: '86px', ph: 'RT-' })]),
          h('td', {}, [res]),
          h('td', {}, [cellIn(e.pwht, function (v) { if (v) e.pwht = v; else delete e.pwht; changed(); }, { w: '80px', ph: r.ctx.spec && r.ctx.spec.pwht ? 'required' : '' })]),
          h('td', {}, [cellIn(e.hb, function (v) { if (v) e.hb = v; else delete e.hb; changed(); }, { w: '50px' })]),
          iss
        ]));
      });
      t.appendChild(tb);
      body.appendChild(h('div', { class: 'wlscroll' }, [t]));
    }

    function editTable(list, cols, onAdd, addLabel, empty) {
      if (!list.length) body.appendChild(h('p', { class: 'note', text: empty }));
      else {
        var t = h('table', { class: 'wl' });
        t.appendChild(h('thead', {}, [h('tr', {}, cols.map(function (c) { return h('th', { text: c[1] }); }).concat([h('th', { text: '' })]))]));
        var tb = h('tbody');
        list.forEach(function (it, i) {
          tb.appendChild(h('tr', {}, cols.map(function (c) {
            return h('td', {}, [cellIn(it[c[0]], function (v) { it[c[0]] = v; changed(); }, { type: c[2] || 'text', ph: c[3] || '', w: c[4] })]);
          }).concat([h('td', {}, [btn('✕', function () { list.splice(i, 1); changed(); }, 'danger')])])));
        });
        t.appendChild(tb);
        body.appendChild(h('div', { class: 'wlscroll' }, [t]));
      }
      body.appendChild(h('div', { class: 'rowflex' }, [btn(addLabel, function () { onAdd(); changed(); })]));
    }

    function weldersTab() {
      body.appendChild(h('p', { class: 'note', html:
        'The welders on this job and what each is qualified to. A weld is checked against its welder: on the list, ' +
        'qualified to the weld’s WPS, the diameter and wall inside their range, and continuity current on the day it was welded. ' +
        'Leave a column blank and it is not checked.' }));
      editTable(Q.welders, [['stencil', 'Stencil', 'text', 'JH-7', '80px'], ['name', 'Name', 'text', '', '140px'], ['process', 'Process', 'text', 'SMAW', '90px'],
                            ['wps', 'WPS qualified', 'text', 'WPS-1, WPS-2', '140px'], ['minOd', 'Min OD (in)', 'text', '2.875', '70px'],
                            ['maxThk', 'Max wall (in)', 'text', '', '70px'], ['expires', 'Continuity to', 'date']],
                function () { Q.welders.push({ stencil: '', name: '', process: '', wps: '', minOd: '', maxThk: '', expires: '' }); },
                'Add a welder', 'No welders yet. Add them here and every weld is checked against them.');
      var seen = {}, missing = [];
      Q.welders.forEach(function (w) { seen[String(w.stencil || '').trim().toUpperCase()] = 1; });
      W.rows(doc).forEach(function (r) { var s = String(r.el.stencil || '').trim(); if (s && !seen[s.toUpperCase()]) { seen[s.toUpperCase()] = 1; missing.push(s); } });
      if (missing.length) {
        body.appendChild(h('div', { class: 'rowflex' }, [btn('Add the ' + missing.length + ' stencil' + (missing.length === 1 ? '' : 's') + ' found on the welds (' + missing.slice(0, 4).join(', ') + (missing.length > 4 ? '…' : '') + ')', function () {
          missing.forEach(function (s) { Q.welders.push({ stencil: s, name: '', process: '', wps: '', minOd: '', maxThk: '', expires: '' }); });
          changed();
        })]));
      }
    }

    function wpsTab() {
      body.appendChild(h('p', { class: 'note', text:
        'Welding procedures for the job. Give each line spec its WPS below and every weld on that spec uses it; a weld can be set to a different one in the weld list.' }));
      editTable(Q.wps, [['no', 'WPS no.', 'text', 'WPS-1', '90px'], ['process', 'Process', 'text', 'GTAW/SMAW', '110px'], ['pNo', 'P-No.', 'text', 'P1', '60px'],
                        ['thkMin', 'Wall min (in)', 'text', '0.188', '70px'], ['thkMax', 'Wall max (in)', 'text', '0.750', '70px'], ['notes', 'Notes', 'text', '', '200px']],
                function () { Q.wps.push({ no: '', process: '', pNo: '', thkMin: '', thkMax: '', notes: '' }); },
                'Add a WPS', 'No WPSs yet.');
      body.appendChild(h('h4', { text: 'By line spec' }));
      var t = h('table', { class: 'wl' });
      t.appendChild(h('thead', {}, [h('tr', {}, ['Spec', 'Description', 'WPS', 'NDE % required', 'PWHT required', 'Max hardness HB'].map(function (x) { return h('th', { text: x }); }))]));
      var tb = h('tbody');
      doc.specs.forEach(function (sp) {
        tb.appendChild(h('tr', {}, [
          h('td', { text: sp.name }), h('td', { class: 'muted', text: sp.desc || '' }),
          h('td', {}, [sel(wpsOpts(), sp.wps || '', function (v) { if (v) sp.wps = v; else delete sp.wps; changed(); })]),
          h('td', {}, [cellIn(sp.ndePct == null ? '' : sp.ndePct, function (v) { if (v === '') delete sp.ndePct; else sp.ndePct = parseFloat(v) || 0; changed(); }, { ph: String(doc.settings.ndePct) + ' (default)', w: '110px' })]),
          h('td', {}, [(function () { var cb = h('input', { type: 'checkbox', checked: !!sp.pwht }); cb.addEventListener('change', function () { if (cb.checked) sp.pwht = true; else delete sp.pwht; changed(); }); return cb; })()]),
          h('td', {}, [cellIn(sp.hbMax == null ? '' : sp.hbMax, function (v) { if (v === '') delete sp.hbMax; else sp.hbMax = parseFloat(v) || 0; changed(); }, { ph: 'e.g. 200', w: '80px' })])
        ]));
      });
      t.appendChild(tb);
      body.appendChild(t);
    }

    function ndeTab() {
      var s = W.nde(doc);
      body.appendChild(h('div', { class: 'rowflex', style: 'align-items:center' }, [
        h('span', { class: 'muted', text: 'Required where a spec does not say' }),
        cellIn(doc.settings.ndePct, function (v) { doc.settings.ndePct = parseFloat(v) || 0; changed(); }, { w: '60px' }),
        h('span', { class: 'muted', text: '% of welds examined' })
      ]));
      function table(title, list, who) {
        body.appendChild(h('h4', { text: title }));
        if (!list.length) { body.appendChild(h('p', { class: 'note', text: who === 'welder' ? 'No welds carry a welder stencil yet.' : 'No welds yet.' })); return; }
        var t = h('table', { class: 'wl' });
        t.appendChild(h('thead', {}, [h('tr', {}, [who === 'welder' ? 'Welder' : 'Line spec', 'Welds', 'Welded', 'Examined', '% examined', '% required', 'Still to examine', 'Rejects', 'Repair rate'].map(function (x) { return h('th', { text: x }); }))]));
        var tb = h('tbody');
        list.forEach(function (r) {
          tb.appendChild(h('tr', { class: r.ok ? '' : 'rowerr' }, [
            h('td', { text: r.label }), h('td', { class: 'num', text: String(r.total) }), h('td', { class: 'num', text: String(r.welded) }),
            h('td', { class: 'num', text: String(r.examined) }), h('td', { class: 'num', text: r.pct.toFixed(1) + '%' }),
            h('td', { class: 'num', text: r.req + '%' }),
            h('td', { class: 'num ' + (r.need ? 'bad' : 'good'), text: r.need ? String(r.need) : '✓' }),
            h('td', { class: 'num', text: String(r.rejects) }), h('td', { class: 'num', text: r.repairRate.toFixed(1) + '%' })
          ]));
        });
        t.appendChild(tb);
        body.appendChild(t);
      }
      table('By line class', s.bySpec, 'spec');
      table('By welder', s.byWelder, 'welder');
      body.appendChild(h('p', { class: 'note', text:
        'A weld counts as welded once it has a welder, a date or is marked complete; as examined once it has an NDE number or a result. ' +
        '"Still to examine" is how many more of the welded joints need NDE to reach the percentage. Rejects count toward repair rate, ' +
        'and most codes then call for additional examination of that welder’s work - check the spec.' }));
    }

    function render() {
      clear(body); clear(tabsEl);
      [['welds', 'Welds'], ['welders', 'Welders'], ['wps', 'WPS & specs'], ['nde', 'NDE %']].forEach(function (t) {
        tabsEl.appendChild(h('button', { class: 'wltab' + (wlogTab === t[0] ? ' on' : ''), text: t[1], onclick: function () { wlogTab = t[0]; render(); } }));
      });
      if (wlogTab === 'welders') weldersTab();
      else if (wlogTab === 'wps') wpsTab();
      else if (wlogTab === 'nde') ndeTab();
      else weldsTab();
    }
    modal('isk-weldlog', 'wlog', [
      h('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:10px' }, [
        h('h3', { text: 'Weld log' }),
        h('div', { class: 'rowflex', style: 'margin:0' }, [
          btn('Export CSV', function () { app.exportWeldLog(); }),
          h('button', { class: 'btn sm quiet icon', onclick: function () { closeModal('isk-weldlog'); } }, [ico('x')])
        ])
      ]),
      tabsEl, body
    ]);
    render();
  }

  /* ---- hydrotest / test packages ---- */
  var pkgSel = null;
  function packages() {
    var doc = app.doc, list = doc.packages;
    if (!pkgSel || !list.some(function (p) { return p.id === pkgSel; })) pkgSel = list[0] ? list[0].id : null;
    var body = h('div', { class: 'wlbody' });
    function render() {
      clear(body);
      var head = h('div', { class: 'rowflex', style: 'align-items:center' }, [
        list.length ? sel(list.map(function (p) { return { v: p.id, t: p.no + (p.name ? ' - ' + p.name : '') }; }), pkgSel, function (v) { pkgSel = v; render(); }) : h('span', { class: 'muted', text: 'No packages yet.' }),
        btn('New package', function () { pkgSel = app.newPackage().id; render(); }, list.length ? '' : 'primary'),
        list.length ? btn('Export status (CSV)', function () { app.exportPackagesCsv(); }) : null
      ]);
      body.appendChild(head);
      var pk = list.filter(function (p) { return p.id === pkgSel; })[0];
      if (!pk) {
        body.appendChild(h('p', { class: 'note', text: 'A test package is a set of drawing sheets tested together. Its cover sheet carries the test data, the drawings, what is still open on them (welds, NDE, rejects, bolt-ups, open markups) and the sign-off block.' }));
        return;
      }
      var st = A.Pkg.status(doc, pk);
      body.appendChild(h('div', { class: 'wlsum' }, [
        h('span', { html: '<b>' + st.welded + '/' + st.welds + '</b> welded' }),
        h('span', { html: '<b>' + st.examined + '</b> examined' }),
        h('span', { class: st.rejects ? 'bad' : '', html: '<b>' + st.rejects + '</b> rejects open' }),
        h('span', { html: '<b>' + (st.flangeCalls ? st.torqued + '/' + st.flangeCalls : '-') + '</b> bolt-ups' }),
        h('span', { class: st.markupsOpen ? 'warn' : '', html: '<b>' + st.markupsOpen + '</b> open markups' }),
        h('span', { class: st.ready ? 'good' : 'bad', html: '<b>' + (st.ready ? 'READY TO TEST' : 'NOT READY') + '</b>' })
      ]));
      var grid = h('div', { class: 'wizgrid' });
      [['no', 'Package no.'], ['name', 'Name / system'], ['testP', 'Test pressure'], ['medium', 'Medium'], ['hold', 'Hold time'],
       ['limits', 'Test limits'], ['gauges', 'Gauges (no. / cal due)'], ['relief', 'Relief valve set at'], ['vents', 'Vents / drains'],
       ['testDate', 'Test date', 'date'], ['witness', 'Witnessed by'], ['result', 'Result', ['', 'ACCEPTED', 'FAILED - RETEST']]].forEach(function (f) {
        var c;
        if (Array.isArray(f[2])) c = sel(f[2].map(function (v) { return { v: v, t: v || '-' }; }), pk[f[0]] || '', function (v) { pk[f[0]] = v; app.snapshot(); app.refresh(); render(); });
        else { c = h('input', { value: pk[f[0]] || '', type: f[2] || 'text' }); c.addEventListener('change', function () { pk[f[0]] = c.value.trim(); app.snapshot(); app.refresh(); }); }
        grid.appendChild(row(f[1], c));
      });
      body.appendChild(grid);
      /* The code's minimum, from design pressure (or MAOP). */
      var cg = h('div', { class: 'wizgrid' });
      cg.appendChild(row('Test code', sel(A.Pkg.TEST_CODES.map(function (c) { return { v: c.v, t: c.t }; }), pk.code || 'B31.3', function (v) { pk.code = v; app.snapshot(); app.refresh(); render(); })));
      var dp = h('input', { value: pk.designP || '', placeholder: ((app.doc.meta.lineData || {}).designP || 'psig') + (app.doc.meta.lineData && app.doc.meta.lineData.designP ? ' (line list)' : '') });
      dp.addEventListener('change', function () { pk.designP = dp.value.trim(); app.snapshot(); app.refresh(); render(); });
      cg.appendChild(row('Design P / MAOP', dp));
      if ((pk.code || 'B31.3') === 'B31.3') {
        var sr = h('input', { value: pk.stRatio || '', placeholder: '1.0' });
        sr.addEventListener('change', function () { pk.stRatio = sr.value.trim(); app.snapshot(); app.refresh(); render(); });
        cg.appendChild(row('St / S ratio', sr));
      }
      body.appendChild(cg);
      body.appendChild(h('p', { class: st.testLow ? 'note bad' : 'note', html: st.testMin != null
        ? 'Code minimum test pressure <b>' + st.testMin + ' psig</b> (' + st.testBasis + ').' + (st.testLow ? ' <b>The test pressure entered is below it.</b>' : '') +
          ' A screening figure - the approved test procedure governs, and the maximum is set by the weakest component.'
        : 'Enter the design pressure (or MAOP), or apply a line from the line list, and the code minimum test pressure is worked out here.' }));
      body.appendChild(h('h4', { text: 'Sheets in this package' }));
      var sh = h('div', { class: 'speclist', style: 'grid-template-columns:repeat(auto-fill,minmax(220px,1fr))' });
      doc.pages.forEach(function (p, i) {
        if (p.map || p.spool || p.pkg || p.index) return;
        var other = A.Pkg.of(doc, p);
        sh.appendChild(check((i + 1) + '  ' + p.name + (other && other !== pk ? '  (in ' + other.no + ')' : ''), (pk.sheets || []).indexOf(p.id) >= 0, function (v) {
          pk.sheets = (pk.sheets || []).filter(function (id) { return id !== p.id; });
          if (v) {
            doc.packages.forEach(function (o) { if (o !== pk) o.sheets = (o.sheets || []).filter(function (id) { return id !== p.id; }); });
            pk.sheets.push(p.id);
          }
          app.snapshot(); app.refresh(); render();
        }));
      });
      body.appendChild(sh);
      var col = h('input', { type: 'color', value: pk.color || '#6cc4f0', style: 'width:44px;height:28px;padding:0' });
      col.addEventListener('change', function () { pk.color = col.value; app.snapshot(); app.refresh(); });
      body.appendChild(h('div', { class: 'rowflex', style: 'align-items:center' }, [
        check('Mark its lines in this colour on the drawings', !!pk.showColor, function (v) { pk.showColor = v; app.snapshot(); app.refresh(); }), col
      ]));
      body.appendChild(h('div', { class: 'rowflex wizbtns' }, [
        btn('Delete package', function () {
          doc.packages = list = doc.packages.filter(function (p) { return p !== pk; });
          doc.pages = doc.pages.filter(function (p) { return !(p.pkg && p.pkg.id === pk.id); });
          if (doc.current >= doc.pages.length) doc.current = doc.pages.length - 1;
          pkgSel = null; app.snapshot(); app.rebuildSheets(); render();
        }, 'danger'),
        h('span', { style: 'flex:1' }),
        btn('Make / show the cover sheet', function () { closeModal('isk-pkg'); app.packageSheet(pk); }, 'primary')
      ]));
    }
    modal('isk-pkg', 'wlog', [
      h('div', { style: 'display:flex;justify-content:space-between;align-items:center' }, [
        h('h3', { text: 'Test packages' }),
        h('button', { class: 'btn sm quiet icon', onclick: function () { closeModal('isk-pkg'); } }, [ico('x')])
      ]), body
    ]);
    render();
  }

  /* ---- the compare bar ---- */
  function compareBar() {
    var old = $('isk-cmpbar'), c = app.compare;
    if (!c) { if (old) old.parentNode.removeChild(old); return; }
    var stage = $('stage') || app.rootEl;
    var bar = old || h('div', { id: 'isk-cmpbar', class: 'cmpbar' });
    clear(bar);
    var pg = app.page(), d = c.diff, msg;
    if (pg.map || pg.spool) msg = 'Shown on the drawing sheets.';
    else if (c.missing) msg = 'This sheet was not in it - everything here is new.';
    else if (d) {
      var n = d.added.length + d.removed.length + d.changed.length;
      msg = n ? d.changed.length + ' changed, ' + d.added.length + ' added, ' + d.removed.length + ' removed on this sheet.' : 'No changes on this sheet.';
    } else msg = '';
    bar.appendChild(h('span', { class: 't' }, [h('b', { text: 'Comparing with ' + c.label + '. ' }), msg]));
    bar.appendChild(h('span', { class: 'lg' }, [h('i', { class: 'rm' }), 'removed', h('i', { class: 'ch' }), 'changed', h('i', { class: 'ad' }), 'new']));
    var canCloud = !pg.map && !pg.spool && d && (d.added.length + d.removed.length + d.changed.length) > 0;
    bar.appendChild(btn('Cloud the changes', function () { app.cloudChanges(); }, canCloud ? 'primary' : ''));
    bar.appendChild(btn('Stop', function () { app.stopCompare(); }));
    if (!old) stage.appendChild(bar);
  }

  function issuedList() { return app.doc.meta.issued || []; }

  A.UI = {
    init: init, props: props, parts: parts, bom: bom, register: register, sheets: sheets, setup: setup, wizard: wizard,
    tabs: tabs, refreshActivePane: refreshActivePane, refreshPlacementPanes: refreshPlacementPanes,
    h: h, clear: clear, $: $, sel: sel, row: row, btn: btn,
    rail: rail, syncBar: syncBar, calloutDialog: calloutDialog, toast: toast, start: start, shortcuts: shortcuts, palette: palette, tour: tour,
    ctxmenu: ctxmenu, closeModal: closeModal, ico: ico, itemMenu: itemMenu, showComponents: showComponents, connDialog: connDialog, thrustDialog: thrustDialog,
    sideAuto: function (on) { if (on == null) return sideIsAuto(); setSideAuto(on); }, sideShow: sideShow,
    ask: ask, askP: askP, packages: packages, markups: markups, publish: publish, share: share, emailDialog: emailDialog,
    markupsRefresh: function () { if (mkRender && $('isk-mk')) mkRender(); }, stampDialog: stampDialog, offsetDialog: offsetDialog, calDialog: calDialog, ndeReportDialog: ndeReportDialog, weldLog: weldLog, compareBar: compareBar
  };
})(window.IsoSketch);
