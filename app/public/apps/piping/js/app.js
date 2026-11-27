/* Iso Sketch - application shell: view transform, file handling, printing, glue. */
(function (A) {
  'use strict';

  var G = A.Geom, C = A.Catalog, M = A.Model, R = A.Render, UI = A.UI;
  var STORE = 'isosketch.doc.v1';
  var PX_PER_UNIT = 0.96;   /* one sheet unit is 1/100 in; 96 dpi screen */

  var app = {
    doc: null,
    view: { tx: 0, ty: 0, s: 0.5 },
    selection: {},
    history: new M.History(80),
    svg: null, viewport: null, sheetHost: null, overlay: null,
    editing: null,
    /* Standalone puts the chrome on <body>. Embedded, everything hangs off the
       container the host gave us, and nothing outside it is touched. */
    embed: false,
    /* True when this window IS the program - standalone in a browser, or the
       desktop shell, which embeds the engine but wants the full chrome (start
       screen, tour). False inside a host page, which has its own. */
    chrome: true,
    rootEl: null,
    onChangeFn: null
  };

  function $(id) { return document.getElementById(id); }

  /* ---- view ---- */
  app.applyView = function () {
    var v = app.view;
    app.viewport.setAttribute('transform', 'translate(' + v.tx + ',' + v.ty + ') scale(' + v.s + ')');
    $('zoomChip').textContent = Math.round(v.s / PX_PER_UNIT * 100) + '%';
    if (app.editing) positionEditor();
  };

  app.fitView = function () {
    var r = $('stage').getBoundingClientRect();
    /* A stage with no size is not a stage to fit to. Embedded, the editor can
       boot while its container is display:none - the data book does exactly
       that to render sheets into the package - and the arithmetic below then
       returns a NEGATIVE scale from the -48 and -64 margins, which is a
       mirrored view transform sitting in state until something re-fits.
       Nothing is on screen to show it, which is the problem with it. */
    if (r.width < 60 || r.height < 80) return;
    var s = Math.min((r.width - 48) / M.SHEET_W, (r.height - 64) / M.SHEET_H);
    app.view.s = s;
    app.view.tx = (r.width - M.SHEET_W * s) / 2;
    app.view.ty = (r.height - M.SHEET_H * s) / 2 - 8;
    app.applyView();
  };

  /* The one button for "where did my drawing go": the drawing back in the
     middle of the sheet, and the sheet back in the middle of the window. On an
     empty sheet it just fits the view, rather than reporting an empty sheet to
     somebody who only wanted the paper back on screen. */
  app.recenter = function () {
    var pg = app.page();
    if (pg.map) {
      /* A map sits exactly where its drawing sits; centring the drawing is
         done on the drawing's own sheet and the map follows. */
      app.fitView();
      app.setStatus('A map follows its drawing. To move the drawing, Center it on sheet ' +
                    M.pageNumber(app.doc, pg.map.of) + '.');
      return;
    }
    if (!M.extents(pg).empty) app.fitDrawingToSheet();
    app.fitView();
    app.setStatus('Centered. Right-drag or Space+drag to pan, wheel to zoom.');
  };

  app.zoom100 = function () {
    var r = $('stage').getBoundingClientRect();
    var cx = r.width / 2, cy = r.height / 2;
    var k = PX_PER_UNIT / app.view.s;
    app.view.tx = cx - (cx - app.view.tx) * k;
    app.view.ty = cy - (cy - app.view.ty) * k;
    app.view.s = PX_PER_UNIT;
    app.applyView();
  };

  /* ---- pages and selection ---- */
  app.page = function () { return app.doc.pages[app.doc.current]; };

  app.goPage = function (i) {
    if (i < 0 || i >= app.doc.pages.length) return;
    app.doc.current = i;
    app.clearSelection();
    app.rebuildSheets();
  };

  app.rebuildSheets = function () {
    UI.tabs();
    app.refresh();
    UI.refreshActivePane();
  };

  app.clearSelection = function () { app.selection = {}; UI.props(); };
  app.selectOnly = function (id) { app.selection = {}; app.selection[id] = true; UI.props(); };
  app.toggleSelect = function (id) {
    if (app.selection[id]) delete app.selection[id]; else app.selection[id] = true;
    UI.props();
  };

  /* ---- clipboard ----
     Kept in memory, per window: it holds drawing elements, not text, and
     the system clipboard would only flatten them. Pasted copies land offset
     from the originals (or at the right-clicked point) and stay selected so
     they can be dragged straight into place. */
  app.clip = null;
  function anchorOf(pg, e) {
    if (e.k === 'pipe') return G.toSheet(M.pipeStart(e), pg.scale, pg.origin);
    if ((e.k === 'fit' && !e.host) || e.k === 'fw' || e.k === 'cont') return G.toSheet(e.p, pg.scale, pg.origin);
    if (e.k === 'call' || e.k === 'item') return e.c;
    if (e.k === 'hl') return (e.pts || [])[0];
    return e.p || null;
  }
  app.copySel = function (quiet) {
    var ids = Object.keys(app.selection);
    if (!ids.length) { app.setStatus('Select something first, then Copy.'); return 0; }
    var pg = app.page();
    app.clip = M.copyEls(pg, ids);
    var first = app.clip.filter(function (e) { return anchorOf(pg, e); })[0];
    app.clipAnchor = first ? anchorOf(pg, first).slice() : [0, 0];
    if (!quiet) UI.toast(app.clip.length + ' item' + (app.clip.length === 1 ? '' : 's') + ' copied.', 'ok');
    return app.clip.length;
  };
  app.cutSel = function () {
    if (!app.copySel(true)) return;
    var pg = app.page();
    Object.keys(app.selection).forEach(function (id) { M.remove(pg, id); });
    app.clearSelection(); app.snapshot(); app.refresh();
    UI.toast(app.clip.length + ' item' + (app.clip.length === 1 ? '' : 's') + ' cut. Ctrl+V puts them back.', 'ok');
  };
  app.paste = function (atSp) {
    if (!app.clip || !app.clip.length) { app.setStatus('Nothing copied yet. Select something and press Ctrl+C.'); return; }
    var pg = app.page(), g = app.doc.settings.grid || 6;
    var d2 = atSp ? G.sub2(atSp, app.clipAnchor) : [40, 40];
    var m0 = G.unproj([0, 0], 0), m1 = G.unproj([d2[0] / pg.scale, d2[1] / pg.scale], 0);
    var d3 = G.sub(m1, m0);
    d3 = [Math.round(d3[0] / g) * g, Math.round(d3[1] / g) * g, 0];
    if (!atSp && !d3[0] && !d3[1]) d3 = [g * 2, 0, 0];
    var made = M.pasteEls(pg, app.clip, d2, d3);
    if (!atSp) app.clipAnchor = G.add2(app.clipAnchor, d2);   /* the next paste steps on */
    app.selection = {};
    made.forEach(function (e) { if (!e.host) app.selection[e.id] = true; });
    app.snapshot(); app.refresh(); UI.props();
    UI.toast(made.length + ' item' + (made.length === 1 ? '' : 's') + ' pasted - drag to place.', 'ok');
  };
  app.duplicateSel = function () {
    var keep = app.clip, keepA = app.clipAnchor;
    if (!app.copySel(true)) return;
    app.paste();
    app.clip = keep || app.clip; app.clipAnchor = keep ? keepA : app.clipAnchor;
  };
  app.selectAll = function () {
    app.selection = {};
    app.page().elements.forEach(function (e) {
      if ((e.k === 'fit' || e.k === 'olet' || e.k === 'sup') && e.host) return;
      app.selection[e.id] = true;
    });
    UI.props(); app.refresh();
    app.setStatus(Object.keys(app.selection).length + ' items selected.');
  };

  app.focusProperties = function () {
    var t = document.querySelector('#side .tab[data-pane="paneProps"]');
    if (t) t.click();
  };

  /* ---- render ---- */
  app.refresh = function () {
    var host = app.sheetHost;
    /* Maps follow their drawing. Brought up to date on every redraw rather
       than on a button, so a joint added on sheet 1 has its bubble on the
       weld map before anybody looks for it. */
    app.doc.pages.forEach(function (p) { if (p.map) M.syncMap(app.doc, p); });
    /* Item balloons follow the drawing the same way: one for every new
       fitting, gone with every deleted one. Only the sheet on screen - the
       others catch up when they are shown or printed. */
    if (app.doc.settings.itemTags) M.syncItems(app.doc, app.page());
    while (host.firstChild) host.removeChild(host.firstChild);
    var pgNow = app.page();
    var cmp = app.compare && !pgNow.map && !pgNow.spool ? app.compare : null;
    host.appendChild(R.page(app.doc, app.doc.current, { interactive: true, selection: app.selection, compare: cmp }));
    if (UI.compareBar) UI.compareBar();
    var p = document.querySelector('#side .tab.active');
    if (p && p.getAttribute('data-pane') === 'paneBom') UI.bom();
    saveLocal();
  };

  /* ---- history ---- */
  var saveTimer = null;
  function saveLocal() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      if (app.embed) { if (app.onChangeFn) app.onChangeFn(app.doc); return; }
      try { localStorage.setItem(STORE, JSON.stringify(app.doc)); } catch (e) { /* quota, ignore */ }
    }, 400);
  }

  app.snapshot = function () { M.tagAuthors(app.doc); app.history.push(app.doc); saveLocal(); };

  app.undo = function () {
    var d = app.history.undo();
    if (!d) { app.setStatus('Nothing left to undo.'); return; }
    app.doc = d; app.selection = {}; app.rebuildSheets(); UI.props();
    app.setStatus('Undone.');
  };
  app.redo = function () {
    var d = app.history.redo();
    if (!d) { app.setStatus('Nothing to redo.'); return; }
    app.doc = d; app.selection = {}; app.rebuildSheets(); UI.props();
    app.setStatus('Redone.');
  };

  /* ---- status bar ---- */
  app.setStatus = function (t) { $('statusText').textContent = t; };

  /* A toast is for something that just HAPPENED - saved, exported, map made -
     and it says so in the corner for a few seconds. The status bar gets the
     same words, so nothing is lost on anybody who looked away. */
  app.toast = function (msg, kind, ms) { UI.toast(msg, kind, ms); app.setStatus(msg); };

  app.setCoords = function (sp) {
    var pg = app.page();
    var p = G.sheetToModel3(sp, pg.scale, pg.origin, A.Tools.state.elev);
    $('coordChip').textContent = 'E ' + G.feetInches(p[0]) + '   N ' + G.feetInches(p[1]);
  };

  app.setLengthHint = function (len, dir) { $('dirChip').textContent = len + '  ' + dir; };

  /* The box is always on the bar now. It used to appear only once a run was
     already going, which meant the one way to type a length was invisible
     until you had guessed it existed - reported as "I cannot manually enter a
     length", and the code worked the whole time. */
  app.setLengthEntry = function (on) {
    $('lenLabel').textContent = on ? 'Length' : 'Set length';
    app.syncLengthFormat();
    if (on) { $('lenInput').value = ''; }
    else { $('dirChip').textContent = ''; }
    app.showLockedLength(A.Tools.state.lockedLen);
  };

  /* ft-in / m / cm / mm, as one choice. */
  app.lengthFormat = function () {
    var st = app.doc.settings;
    return st.units === 'metric' ? (st.metricUnit === 'cm' || st.metricUnit === 'm' ? st.metricUnit : 'mm') : 'ft-in';
  };
  app.setLengthFormat = function (f) {
    var st = app.doc.settings;
    if (f === 'ft-in') { st.units = 'imperial'; }
    else { st.units = 'metric'; st.metricUnit = f; }
    G.setUnits(st.units, st.metricUnit);
    app.snapshot(); app.refresh(); app.syncLengthFormat();
    if (A.UI && A.UI.props) A.UI.props();
    app.setStatus('Lengths in ' + (f === 'ft-in' ? 'feet and inches (12-6, 12\'-6", 12 ft 6 in; a plain number is inches)' : f + ' (a plain number is ' + f + ')') + '.');
  };
  app.syncLengthFormat = function () {
    var f = app.lengthFormat(), us = $('lenUnit'), li = $('lenInput');
    if (us && us.value !== f) us.value = f;
    if (li) li.placeholder = { 'ft-in': '12-6', m: '3.8', cm: '380', mm: '3800' }[f];
  };

  /* Locked length: type one with nothing being drawn and every leg after it
     comes out that long, so a run of equal legs is click, click, click. */
  app.showLockedLength = function (len) {
    var w = $('lenWrap');
    if (len) {
      w.classList.add('locked');
      if (!A.Tools.state.draft) { $('lenLabel').textContent = 'Length locked'; $('lenInput').value = G.feetInches(len); }
    } else {
      w.classList.remove('locked');
    }
  };

  app.stepElev = function (dir) {
    var st = A.Tools.state;
    st.elev += dir * (app.doc.settings.grid || 6);
    $('elevChip').textContent = 'EL ' + G.feetInches(M.elev(app.doc, st.elev));
  };

  /* ---- tools ---- */
  app.setTool = function (name) {
    A.Tools.setTool(name);
    document.querySelectorAll('#toolrail .tool').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-tool') === name);
    });
    app.rootEl.className = app.rootEl.className.replace(/\btool-\S+/g, '').trim() + ' tool-' + name;
    var hints = {
      select: 'Click to select. Drag to move. Shift+drag on empty paper boxes a selection. Delete removes. Right-drag pans, wheel zooms.',
      lasso: 'Drag a box round what you want. Delete removes the lot; Shift+click adds or drops one item.',
      pipe: 'Click the start, then each corner. Type a length at the bottom to be exact. Right-click, Enter, Esc or a double-click ends the run.',
      fit: 'Click a pipe end or anywhere on a run to attach the component you picked.',
      olet: 'Click anywhere along a pipe to set a branch connection. R swings the branch around.',
      sup: 'Click a pipe where the support goes. Hangers and U-bolts go above the line, everything else below.',
      fw: 'Click a joint to make it a field weld. Everything between field welds is one shop spool. Click it again to take it off.',
      weld: 'Click the weld, then click where the red circle goes.',
      mat: 'Click the item, then click where the blue circle goes.',
      flg: 'Click the flange, then click where the green hexagon goes.',
      note: 'Click to drop a line of text.',
      meas: 'Drag from one end to the other to measure. Shift holds it level, plumb or on 30\u00b0. On an imported print, measure something you know and type its real length in Properties to calibrate the sheet.',
      cal: 'Calibrate the print: click one end of a leg whose length is printed, then click the other end (pan and zoom in between if you need to) - or drag from end to end. The magnifier shows exactly where the click lands; Shift holds it on the iso axes. Then type the real length.',
      stamp: 'Click where the stamp goes - AS-BUILT, FIELD VERIFIED, APPROVED, VOID. Double-click it to fill in who and when.',
      cont: 'Click where the spool runs off the sheet. Iso Sketch opens the next sheet and marks both ends.',
      pan: 'Drag to move the view. With any other tool, drag with the right or middle mouse button, or hold Space and drag. The wheel zooms. Center puts the drawing back in the middle of the sheet.'
    };
    var ac = app.doc.active, loaded = name === 'fit' ? (ac.kind || 'flangeWn') : name === 'olet' ? (ac.olet || 'weldolet')
           : name === 'sup' ? (ac.support || 'supShoe') : null;
    if (loaded) hints[name] = 'Placing: ' + C.label(loaded) + ' - ' + hints[name] + ' Pick a different one on the Components tab.';
    app.setStatus(hints[name] || '');
    /* The rail button says what it will place. */
    document.querySelectorAll('#toolrail .tool[data-tool="fit"], #toolrail .tool[data-tool="olet"], #toolrail .tool[data-tool="sup"]').forEach(function (b) {
      var t = b.getAttribute('data-tool');
      var k = t === 'fit' ? (ac.kind || 'flangeWn') : t === 'olet' ? (ac.olet || 'weldolet') : (ac.support || 'supShoe');
      b.title = (t === 'fit' ? 'Component' : t === 'olet' ? 'Olet' : 'Support') + ' - places: ' + C.label(k) +
                '. Choose what it places on the Components tab.  (' + (t === 'fit' ? 'C' : t === 'olet' ? 'O' : 'S') + ')';
    });
    app.setLengthEntry(false);
  };

  /* ---- inline text editing ---- */
  function positionEditor() {
    var ed = $('inlineEdit'), e = app.editing;
    if (!e) return;
    var p = e.pos || (e.el.k === 'call' ? e.el.c : e.el.p);
    ed.style.left = (p[0] * app.view.s + app.view.tx + 14) + 'px';
    ed.style.top = (p[1] * app.view.s + app.view.ty - 14) + 'px';
  }

  function openEditor(el, field, label) {
    var ed = $('inlineEdit'), inp = $('inlineInput');
    app.editing = { el: el, field: field, at: Date.now() };
    inp.value = el[field] || '';
    ed.hidden = false;
    positionEditor();
    /* The canvas takes focus back as the default action of the same mousedown
       that got us here, so claim it on the next turn instead. */
    setTimeout(function () {
      if (!app.editing) return;
      inp.focus(); inp.select();
      app.editing.at = Date.now();
    }, 0);
    app.setStatus(label || 'Type, then press Enter.');
  }

  function closeEditor(save, advance) {
    var ed = $('inlineEdit'), inp = $('inlineInput');
    var was = app.editing;
    if (was && save) {
      var v = inp.value.trim();
      if (v || was.field === 'text') was.el[was.field] = v; else delete was.el[was.field];
      app.snapshot();
    }
    app.editing = null;
    ed.hidden = true;
    app.refresh(); UI.props(); UI.refreshActivePane();
    /* In a map table, Enter carries on down the column - typing a stack of
       heat numbers off the MTRs is one field after another. */
    if (was && save && advance && was.cell) app.editCell(was.cell.next, was.field);
  }

  /* Edit one cell of a weld, heat or flange map table, in place. */
  var CELL_LABEL = { text: 'Number', stencil: 'Welder stencil', date: 'Date (YYYY-MM-DD)', nde: 'X-ray / NDE no.',
                     result: 'Result (ACC / REJ / REPAIRED)', bolts: 'Bolts', torqueSpec: 'Torque required',
                     torque: 'Torque achieved', wrench: 'Wrench no. / cal.', by: 'Bolted up by', text2: 'Heat number' };
  app.editCell = function (id, field) {
    if (!id) { app.setStatus('End of the table.'); return; }
    var pg = app.page();
    var e = M.byId(pg, id);
    if (!e || !pg.map) return;
    var rows = A.Render.mapRows(app.doc, pg);
    var i = rows.indexOf(e);
    var rect = document.querySelector('#sheetHost .ax-cell[data-cell="' + id + '|' + field + '"]');
    var pos = null;
    if (rect) pos = [parseFloat(rect.getAttribute('x')) - 14, parseFloat(rect.getAttribute('y')) + 14];
    openEditor(e, field, (CELL_LABEL[field] || field) + ' for ' + (e.text || '') + ' - Enter saves and moves down, Esc cancels.');
    if (app.editing) {
      app.editing.pos = pos;
      app.editing.cell = { next: rows[i + 1] ? rows[i + 1].id : null };
      positionEditor();
    }
  };

  /* A bubble's whole record, in one card - number, welder, date, X-ray,
     heat, bolt-up. On a heat map it opens on the heat number. */
  app.editCallout = function (e, focusKey) { UI.calloutDialog(e, focusKey); };
  app.editNote = function (e) { openEditor(e, 'text', 'Note text, then Enter.'); };
  app.editRevTri = function (e) { openEditor(e, 'text', 'Which revision this marks, then Enter.'); };

  /* ---- sheet placement ---- */
  app.fitDrawingToSheet = function () {
    var pg = app.page();
    if (pg.map) { app.recenter(); return; }
    var ex = M.extents(pg);
    if (ex.empty) { app.setStatus('This sheet is empty.'); return; }
    var st = app.doc.settings;
    var L = R.LAYOUT, I = L.inner;
    var furniture = R.hasFurniture(pg);
    var right = furniture && (st.showBom || st.showTitleBlock) ? L.colX - 20 : I.r - 20;
    var area = { x: I.x + 22, y: I.y + 22, w: right - (I.x + 22), h: I.h - 44 };
    var cx = area.x + area.w / 2, cy = area.y + area.h / 2;
    var mx = (ex.min[0] + ex.max[0]) / 2, my = (ex.min[1] + ex.max[1]) / 2;
    var dx = cx - mx, dy = cy - my;
    pg.origin = [pg.origin[0] + dx, pg.origin[1] + dy];
    pg.elements.forEach(function (e) {
      if (e.k === 'call' || e.k === 'item') { e.c = G.add2(e.c, [dx, dy]); e.t = G.add2(e.t, [dx, dy]); }
      else if (e.k === 'note') e.p = G.add2(e.p, [dx, dy]);
    });
    app.snapshot(); app.refresh();
    app.setStatus('Centered on the sheet.');
  };

  /* ---- files ---- */
  function download(name, mime, data) {
    var blob = new Blob([data], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 250);
  }

  function baseName() {
    var m = app.doc.meta;
    return (m.drawingNo || m.lineNo || 'iso-sketch').replace(/[^\w.\-]+/g, '_');
  }

  /* The extension is a label on identical JSON - openFile parses whatever it is
     handed and never looks at the name. So a drawing written by any sibling
     still opens here, and this only stops somebody filing one host's drawing
     under another host's extension.

     THE VALUE COMES FROM THE HOST, not from this file. It is the one thing in
     the engine that legitimately differs per product, and it used to be edited
     in place - which is precisely how three copies of this program came to
     differ. See js/host.js, which each repository owns.

     The fallback names no product ON PURPOSE. Every host sets `ext`, so this
     only fires when js/host.js failed to load - and a save that quietly used
     another product's extension would hide that, where an unfamiliar one does
     not. check-iso-sketch-sync.js fails the build if a product name or a real
     extension appears anywhere in the shared engine, including here. */
  var EXT = (A.HOST && A.HOST.ext) || '.isosketch';

  app.saveFile = function () {
    download(baseName() + EXT, 'application/json', JSON.stringify(app.doc, null, 1));
    app.toast('Saved ' + baseName() + EXT + ' to your downloads.', 'ok');
  };

  app.exportCsv = function () {
    var scope = app.doc.settings.bomScope === 'sheet' ? app.doc.current : null;
    download(baseName() + '-BOM.csv', 'text/csv', A.Bom.toCsv(app.doc, scope));
    app.toast('BOM exported as CSV.', 'ok');
  };

  app.exportRegister = function () {
    download(baseName() + '-register.csv', 'text/csv', A.Bom.registerCsv(app.doc, null));
    app.toast('Callout register exported as CSV.', 'ok');
  };

  app.exportSvg = function () {
    var svg = R.sheetSvg(app.doc, app.doc.current);
    var s = new XMLSerializer().serializeToString(svg);
    download(baseName() + '-sht' + (app.doc.current + 1) + '.svg', 'image/svg+xml',
      '<?xml version="1.0" encoding="UTF-8"?>\n' + s);
    app.setStatus('Sheet exported as SVG.');
  };

  /* ---- text files out ----
     Every export that is not the drawing itself goes through here, so a host
     with its own file dialogs (the desktop shell) replaces ONE function and
     gets all of them - the PCF, the cut list, the weld log - rather than
     each needing its own override. */
  app.saveText = function (name, text, ext, label) {
    download(name, ext === 'csv' ? 'text/csv' : 'text/plain', text);
    app.toast((label || 'File') + ' exported: ' + name, 'ok');
  };

  /* ---- PCF ---- */
  app.exportPcf = function (allSheets) {
    var doc = app.doc, idxs;
    if (allSheets) idxs = null;
    else {
      var pg = app.page(), i = doc.current;
      if (pg.map) { var s = M.mapSource(doc, pg); i = s ? doc.pages.indexOf(s) : i; }
      if (pg.spool) { var s2 = A.Fab.spoolSource(doc, pg); i = s2 ? doc.pages.indexOf(s2) : i; }
      idxs = [i];
    }
    var out = A.Pcf.write(doc, idxs);
    if (!out.count) { app.toast('Nothing to export - draw some pipe first.', 'warn'); return; }
    app.saveText(baseName() + (allSheets ? '' : '-sht' + (idxs[0] + 1)) + '.pcf', out.text, 'pcf', 'PCF (' + out.count + ' components)');
  };

  function pcfInput() {
    var i = $('pcfInput');
    if (!i) {
      i = document.createElement('input');
      i.type = 'file'; i.id = 'pcfInput'; i.accept = '.pcf,.PCF,text/plain'; i.hidden = true;
      i.addEventListener('change', function (e) {
        var f = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!f) return;
        var fr = new FileReader();
        fr.onload = function () { app.importPcfText(String(fr.result || ''), f.name); };
        fr.readAsText(f);
      });
      (app.rootEl || document.body).appendChild(i);
    }
    return i;
  }
  app.importPcf = function () { pcfInput().click(); };

  app.importPcfText = function (text, fileName) {
    var doc = app.doc, r;
    try { r = A.Pcf.read(doc, text, (fileName || '').replace(/\.pcf$/i, '')); }
    catch (e) { app.toast('Could not read that PCF: ' + e.message, 'err', 6000); return null; }
    var cur = app.page();
    var reuse = !cur.elements.length && !cur.underlay && !cur.map && !cur.spool;
    var pg = r.page;
    if (reuse) { pg.id = cur.id; doc.pages[doc.current] = pg; }
    else { doc.pages.push(pg); doc.current = doc.pages.length - 1; }
    if (r.line && !doc.meta.lineNo) doc.meta.lineNo = r.line;
    fitPageToSheet(pg);
    if (pg.elements.some(function (e) { return e.k === 'fw'; })) M.numberSpools(doc);
    app.clearSelection(); app.snapshot(); app.rebuildSheets(); app.fitView();
    var m = r.made, skipped = Object.keys(r.skipped);
    app.toast('PCF imported: ' + m.pipe + ' pipes, ' + m.fit + ' fittings' + (m.olet ? ', ' + m.olet + ' olets' : '') +
              (m.sup ? ', ' + m.sup + ' supports' : '') + (m.fw ? ', ' + m.fw + ' field welds' : '') + '.', 'ok', 5000);
    if (skipped.length) app.setStatus('Not brought in: ' + skipped.map(function (k) { return r.skipped[k] + ' ' + k; }).join(', ') + '.');
    return r;
  };

  /* After a typed length: put the page on the largest standard scale that
     still fits everything on it, and centre it, so the run is drawn to a
     scale the title block can state. Not over an imported PDF (the drawing
     has to stay on the page it is marking up) and not when turned off in
     Settings. */
  app.autoScaleToFit = function () {
    var pg = app.page(), st = app.doc.settings;
    if (!pg || pg.underlay || st.autoScale === false) return false;
    var before = pg.scale, o = pg.origin ? pg.origin.slice() : null;
    fitPageToSheet(pg);
    var moved = before !== pg.scale || !o || Math.abs(o[0] - pg.origin[0]) > 0.5 || Math.abs(o[1] - pg.origin[1]) > 0.5;
    if (!moved) return false;
    app.refresh();
    if (before !== pg.scale) {
      var s = M.SCALES.filter(function (x) { return x.v === pg.scale; })[0];
      if (s) UI.toast('Sheet scale ' + s.k + ' so the run fits.', 'ok', 2500);
    }
    return true;
  };

  /* Pick a scale that fits and centre the drawing in the drawing area. */
  function fitPageToSheet(pg, keepScale) {
    var L = R.LAYOUT, I = L.inner, st = app.doc.settings;
    var right = (st.showBom || st.showTitleBlock) ? L.colX - 30 : I.r - 30;
    var area = { x0: I.x + 40, x1: right, y0: I.y + 40, y1: I.b - 40 };
    var min = [1e9, 1e9], max = [-1e9, -1e9], any = false;
    M.pipes(pg).forEach(function (p) {
      [M.pipeStart(p), M.pipeEnd(p)].forEach(function (q) {
        var s = G.proj(q); any = true;
        min[0] = Math.min(min[0], s[0]); min[1] = Math.min(min[1], s[1]);
        max[0] = Math.max(max[0], s[0]); max[1] = Math.max(max[1], s[1]);
      });
    });
    if (!any) return;
    /* A continuation mark's arrow and label reach well past the pipe end
       (80 and about 150 sheet units at any scale), so they count too or a
       split sheet centres its pipe and pushes the label off the paper. */
    var sc0 = keepScale ? pg.scale : null;
    pg.elements.forEach(function (e) {
      if (e.k !== 'cont' || !sc0) return;
      var s0 = G.proj(e.p), dv = G.norm2(G.proj(e.d));
      var tipX = s0[0] + dv[0] * 80 / sc0, tipY = s0[1] + dv[1] * 80 / sc0;
      var lx = tipX + (dv[0] < -0.3 ? -150 : dv[0] > 0.3 ? 150 : 0) / sc0;
      [[tipX, tipY], [lx, tipY]].forEach(function (q) {
        min[0] = Math.min(min[0], q[0]); min[1] = Math.min(min[1], q[1] - 10 / sc0);
        max[0] = Math.max(max[0], q[0]); max[1] = Math.max(max[1], q[1] + 10 / sc0);
      });
    });
    var w = Math.max(1, max[0] - min[0]), h = Math.max(1, max[1] - min[1]);
    var fit = Math.min((area.x1 - area.x0) / w, (area.y1 - area.y0) / h), sc = null;
    M.SCALES.forEach(function (s) { if (sc == null && s.v <= fit) sc = s.v; });
    if (!keepScale) pg.scale = sc || M.SCALES[M.SCALES.length - 1].v;
    var cx = (area.x0 + area.x1) / 2, cy = (area.y0 + area.y1) / 2;
    pg.origin = [cx - (min[0] + max[0]) / 2 * pg.scale, cy - (min[1] + max[1]) / 2 * pg.scale];
  }

  /* ---- splitting a long drawing across sheets ----
     Walk the run from a free end, taking legs while everything taken so far
     still fits the drawing area at the sheet's scale; the leg that would not
     fit is cut where it reaches the edge, and everything beyond goes on a new
     sheet with continuation marks both sides. Then the same again on the
     new sheet, until it all fits. */
  function drawArea() {
    var L = R.LAYOUT, I = L.inner, st = app.doc.settings;
    var right = (st.showBom || st.showTitleBlock) ? L.colX - 30 : I.r - 30;
    return { w: right - (I.x + 40), h: I.h - 90 };
  }
  function findBreak(pg) {
    /* Room left round the run for the continuation marks, the elevations
       and the dimensions that hang off it. */
    var area = drawArea(), W = (area.w - 220) / pg.scale, H = (area.h - 150) / pg.scale;
    var ps = M.pipes(pg);
    if (!ps.length) return null;
    function k3(p) { return p.map(function (x) { return Math.round(x * 8); }).join(','); }
    var at = {};
    ps.forEach(function (p) { [M.pipeStart(p), M.pipeEnd(p)].forEach(function (q) { (at[k3(q)] = at[k3(q)] || []).push(p); }); });
    var oletLinks = {};
    pg.elements.forEach(function (o) {
      if (o.k !== 'olet') return;
      var tip = G.add(M.resolve(pg, o).p, G.mul(o.d, o.stub || 8));
      (at[k3(tip)] || []).forEach(function (bp) {
        (oletLinks[o.host] = oletLinks[o.host] || []).push(bp);
        (oletLinks[bp.id] = oletLinks[bp.id] || []).push(M.byId(pg, o.host));
      });
    });
    var all = { min: [1e9, 1e9], max: [-1e9, -1e9] };
    ps.forEach(function (p) { [M.pipeStart(p), M.pipeEnd(p)].forEach(function (q) { var s = G.proj(q); all.min[0] = Math.min(all.min[0], s[0]); all.min[1] = Math.min(all.min[1], s[1]); all.max[0] = Math.max(all.max[0], s[0]); all.max[1] = Math.max(all.max[1], s[1]); }); });
    if (all.max[0] - all.min[0] <= W && all.max[1] - all.min[1] <= H) return null;
    var start = ps.filter(function (p) { return (at[k3(M.pipeStart(p))] || []).length === 1; })[0] || ps[0];
    var box = { min: [1e9, 1e9], max: [-1e9, -1e9] };
    function fitsWith(q3) {
      var s = G.proj(q3);
      return Math.max(box.max[0], s[0]) - Math.min(box.min[0], s[0]) <= W && Math.max(box.max[1], s[1]) - Math.min(box.min[1], s[1]) <= H;
    }
    function grow(q3) { var s = G.proj(q3); box.min[0] = Math.min(box.min[0], s[0]); box.min[1] = Math.min(box.min[1], s[1]); box.max[0] = Math.max(box.max[0], s[0]); box.max[1] = Math.max(box.max[1], s[1]); }
    var seen = {}, queue = [{ p: start, from: M.pipeStart(start) }];
    seen[start.id] = 1;
    grow(M.pipeStart(start));
    while (queue.length) {
      var it = queue.shift(), p = it.p;
      var fromStart = G.eq3(it.from, M.pipeStart(p), 0.1);
      var far = fromStart ? M.pipeEnd(p) : M.pipeStart(p);
      if (!fitsWith(it.from)) continue;
      if (!fitsWith(far)) {
        var lo = 0, hi = 1;
        for (var i = 0; i < 30; i++) {
          var mid = (lo + hi) / 2, q = M.pointOnPipe(p, fromStart ? mid : 1 - mid);
          if (fitsWith(q)) lo = mid; else hi = mid;
        }
        var f = Math.max(0.02, lo * 0.97);
        return { pipe: p, t: fromStart ? f : 1 - f, moveStart: !fromStart };
      }
      grow(it.from); grow(far);
      var next = (at[k3(far)] || []).concat(oletLinks[p.id] || []);
      next.forEach(function (n) {
        if (!n || seen[n.id]) return;
        seen[n.id] = 1;
        var nf = G.eq3(M.pipeStart(n), far, 0.1) ? M.pipeStart(n) : (G.eq3(M.pipeEnd(n), far, 0.1) ? M.pipeEnd(n) : M.pipeStart(n));
        queue.push({ p: n, from: nf });
      });
    }
    return null;
  }

  app.breakHere = function (pipe, t) {
    var doc = app.doc, pg = app.page();
    var to = M.breakOntoNewSheet(doc, pg, pipe, t);
    if (!to) { app.toast('Too close to the end of the leg to break there.', 'warn'); return; }
    fitPageToSheet(to); doc.current = doc.pages.indexOf(to);
    app.clearSelection(); app.snapshot(); app.rebuildSheets(); app.fitView();
    app.toast('Everything beyond the break is on sheet ' + (doc.current + 1) + ', with continuation marks on both sheets.', 'ok', 5000);
  };

  app.splitToFit = function () {
    var doc = app.doc, pg = app.page();
    if (pg.map || pg.spool) { app.toast('Split the drawing sheet, not a map or spool sheet.', 'warn'); return; }
    var made = 0, guard = 0, first = pg;
    while (guard++ < 30) {
      var r = findBreak(pg);
      if (!r) break;
      var to = M.breakOntoNewSheet(doc, pg, r.pipe, r.t, r.moveStart);
      if (!to) break;
      fitPageToSheet(pg, true);
      made++; pg = to;
    }
    fitPageToSheet(pg, true);
    doc.current = doc.pages.indexOf(first);
    app.clearSelection(); app.snapshot(); app.rebuildSheets(); app.fitView();
    app.toast(made ? 'Split onto ' + (made + 1) + ' sheets at ' + R.scaleLabel(first) + ', with continuation marks at every break.'
                   : 'It already fits on one sheet at this scale.', made ? 'ok' : 'info', 5000);
  };

  /* ---- hydrotest packages ---- */
  app.openPackages = function () { UI.packages(); };
  app.newPackage = function () {
    var doc = app.doc, n = (doc.packages || []).length + 1;
    var ld = doc.meta.lineData || {};
    var pk = { id: M.uid('tp'), no: 'TP-' + ('00' + n).slice(-3), name: doc.meta.lineNo || '', testP: ld.testP || '', medium: ld.testMedium || 'WATER',
               hold: '10 MIN', limits: '', gauges: '', relief: '', vents: '', testDate: '', witness: '', result: '',
               sheets: [], color: ['#6cc4f0', '#f7a95c', '#6fd88b', '#f58ac0', '#f5e050'][(n - 1) % 5], showColor: false };
    var pg = app.page();
    if (!pg.map && !pg.spool && !pg.pkg) pk.sheets.push(pg.id);
    doc.packages.push(pk);
    app.snapshot();
    return pk;
  };
  app.packageSheet = function (pk) {
    var doc = app.doc;
    var have = doc.pages.filter(function (p) { return p.pkg && p.pkg.id === pk.id; })[0];
    if (!have) { have = M.newPage(pk.no + ' cover', 100 / 48); have.pkg = { id: pk.id }; doc.pages.push(have); }
    doc.current = doc.pages.indexOf(have);
    app.clearSelection(); app.snapshot(); app.rebuildSheets(); app.fitView();
    return have;
  };
  app.exportPackagesCsv = function () { app.saveText(baseName() + '-test-packages.csv', A.Pkg.csv(app.doc), 'csv', 'Test packages'); };

  /* ---- specs, item codes and line lists from a spreadsheet ---- */
  function csvInput() {
    var i = $('dataCsvInput');
    if (!i) {
      i = document.createElement('input');
      i.type = 'file'; i.id = 'dataCsvInput'; i.accept = '.csv,text/csv,text/plain'; i.hidden = true;
      i.addEventListener('change', function (e) {
        var f = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!f) return;
        if (/\.xlsx?$/i.test(f.name)) { app.toast('Save it from Excel as CSV (File > Save As > CSV) and import that.', 'warn', 6000); return; }
        var fr = new FileReader();
        fr.onload = function () { app.importDataText(String(fr.result || ''), f.name); };
        fr.readAsText(f);
      });
      (app.rootEl || document.body).appendChild(i);
    }
    return i;
  }
  app.importDataCsv = function () { csvInput().click(); };
  app.importDataText = function (text, name) {
    var r = A.Data.importCsv(app.doc, text);
    if (!r) { app.toast('Could not tell what ' + (name || 'that file') + ' is. It needs a heading row - see the templates in Setup.', 'err', 7000); return null; }
    app.snapshot(); app.refresh(); app.syncTop(); UI.refreshActivePane();
    app.toast(r.kind === 'codes' ? r.count + ' item code' + (r.count === 1 ? '' : 's') + ' imported - they show on the BOM.'
            : r.kind === 'specs' ? 'Specs imported: ' + r.added + ' new, ' + r.updated + ' updated.'
            : r.count + ' line' + (r.count === 1 ? '' : 's') + ' imported from the line list.', 'ok', 5000);
    return r;
  };
  app.exportSpecsCsv = function () { app.saveText(baseName() + '-specs.csv', A.Data.specsCsv(app.doc), 'csv', 'Specs'); };
  app.exportCodesCsv = function () { app.saveText(baseName() + '-item-codes.csv', A.Data.codesCsv(app.doc), 'csv', 'Item codes'); };
  app.exportLinesCsv = function () { app.saveText(baseName() + '-line-list.csv', A.Data.linesCsv(app.doc), 'csv', 'Line list'); };

  /* ---- spool sheets ---- */
  app.makeSpoolSheets = function () {
    var doc = app.doc, src = app.page();
    if (src.map) src = M.mapSource(doc, src) || src;
    if (src.spool) src = A.Fab.spoolSource(doc, src) || src;
    if (src.map || src.spool) { app.setStatus('Make spool sheets from the drawing sheet.'); return; }
    if (!M.pipes(src).length) { app.toast('Draw some pipe first - there are no spools on an empty sheet.', 'warn'); return; }
    M.numberSpools(doc);
    var tags = A.Fab.spoolTags(src), made = 0, first = -1;
    tags.forEach(function (tag) {
      var have = doc.pages.filter(function (p) { return p.spool && p.spool.of === src.id && p.spool.tag === tag; })[0];
      if (have) { if (first < 0) first = doc.pages.indexOf(have); return; }
      var pg = M.newPage(tag, src.scale);
      pg.spool = { of: src.id, tag: tag };
      doc.pages.push(pg); made++;
      if (first < 0) first = doc.pages.length - 1;
    });
    if (first >= 0) doc.current = first;
    app.clearSelection(); app.snapshot(); app.rebuildSheets(); app.fitView();
    var fw = src.elements.filter(function (e) { return e.k === 'fw'; }).length;
    app.toast(made ? made + ' spool sheet' + (made === 1 ? '' : 's') + ' made' + (tags.length > made ? ' (' + (tags.length - made) + ' already there)' : '') + '.'
                   : 'Every spool already has its sheet.', 'ok');
    if (!fw) app.setStatus('One spool, because there are no field welds. Mark the field welds on the drawing and run this again to break it up.');
  };

  app.exportCutList = function () {
    app.saveText(baseName() + '-cut-list.csv', A.Fab.cutListCsv(app.doc), 'csv', 'Cut list');
  };
  app.exportWeldLog = function () {
    app.saveText(baseName() + '-weld-log.csv', A.WeldLog.csv(app.doc), 'csv', 'Weld log');
  };

  /* ---- stamps, offsets, weld log ---- */
  app.editStamp = function (e) { UI.stampDialog(e); };
  app.openOffset = function () { UI.offsetDialog(); };
  app.openWeldLog = function (tab) { UI.weldLog(tab); };

  /* ---- revision compare ---- */
  app.compare = null;

  /* Keep the piping as it stands now as the issued state of a rev. */
  app.recordIssued = function (rev, quiet) {
    var doc = app.doc, m = doc.meta;
    rev = String(rev == null ? M.currentRev(doc) : rev).trim() || '0';
    m.issued = (m.issued || []).filter(function (x) { return String(x.rev) !== rev; });
    m.issued.push({ rev: rev, date: new Date().toISOString().slice(0, 10), pages: A.Compare.snapshot(doc) });
    if (!quiet) { app.snapshot(); app.toast('Rev ' + rev + ' recorded as issued. Changes from here on can be compared with it.', 'ok'); }
  };

  app.startCompare = function (base, label) {
    app.compare = { base: base, label: label };
    var pg = app.page();
    if (pg.map || pg.spool) {
      var s = pg.map ? M.mapSource(app.doc, pg) : A.Fab.spoolSource(app.doc, pg);
      if (s) app.doc.current = app.doc.pages.indexOf(s);
      app.rebuildSheets();
    } else app.refresh();
  };
  app.compareWithIssued = function (rev) {
    var list = app.doc.meta.issued || [];
    var it = rev == null ? list[list.length - 1] : list.filter(function (x) { return String(x.rev) === String(rev); })[0];
    if (!it) { app.toast('No issued revision is recorded yet. Use "Record as issued" when a rev goes out.', 'warn', 5000); return; }
    app.startCompare(it, 'Rev ' + it.rev + (it.date ? ' (' + it.date + ')' : ''));
  };
  app.stopCompare = function () { app.compare = null; app.refresh(); };

  function cmpInput() {
    var i = $('cmpInput');
    if (!i) {
      i = document.createElement('input');
      i.type = 'file'; i.id = 'cmpInput'; i.accept = ($('fileInput') && $('fileInput').accept) || '.json'; i.hidden = true;
      i.addEventListener('change', function (e) {
        var f = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!f) return;
        var fr = new FileReader();
        fr.onload = function () {
          try {
            var d = M.migrate(JSON.parse(fr.result));
            app.startCompare({ rev: 'file', pages: A.Compare.snapshot(d) }, f.name);
          } catch (err) { app.toast('That file would not open for comparing: ' + err.message, 'err', 6000); }
        };
        fr.readAsText(f);
      });
      (app.rootEl || document.body).appendChild(i);
    }
    return i;
  }
  app.compareWithFile = function () { cmpInput().click(); };

  /* =====================================================================
     OUTPUT: DXF, Excel workbook, drawing index, publishing a set of sheets
     ===================================================================== */

  /* ---- DXF ----
     Made from the sheet exactly as it prints: every line, arc and word on the
     rendered sheet, in inches, on layers named after what drew them (PIPES,
     FITTINGS, CALLOUTS, FRAME...). R12, which every CAD program still reads.
     Curves are written as short polylines; circles as circles; text as text. */
  var ACI = [[0, 0, 0, 7], [255, 0, 0, 1], [255, 255, 0, 2], [0, 255, 0, 3], [0, 255, 255, 4], [0, 0, 255, 5], [255, 0, 255, 6],
             [128, 128, 128, 8], [192, 192, 192, 9], [255, 127, 0, 30], [0, 127, 0, 94], [0, 0, 160, 176], [160, 0, 0, 14], [0, 128, 128, 134]];
  function aciOf(c) {
    if (!c || c === 'none' || c === 'transparent') return null;
    var m = String(c).match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i), r, g, b;
    if (m) {
      var hx = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
      r = parseInt(hx.slice(0, 2), 16); g = parseInt(hx.slice(2, 4), 16); b = parseInt(hx.slice(4, 6), 16);
    } else if ((m = String(c).match(/rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/))) { r = +m[1]; g = +m[2]; b = +m[3]; }
    else if (/^(black|currentColor)$/i.test(c)) return 7;
    else if (/^white$/i.test(c)) return 7;
    else return 7;
    if (r > 235 && g > 235 && b > 235) return 7;
    if (Math.max(r, g, b) - Math.min(r, g, b) < 30) return Math.max(r, g, b) < 90 ? 7 : 8;
    var best = 7, bd = 1e9;
    ACI.forEach(function (a) { var d = (a[0] - r) * (a[0] - r) + (a[1] - g) * (a[1] - g) + (a[2] - b) * (a[2] - b); if (d < bd) { bd = d; best = a[3]; } });
    return best;
  }
  /* Path data to point lists (one per subpath), curves flattened. */
  function pathPolys(d) {
    var toks = String(d || '').match(/[MmLlHhVvCcSsQqTtAaZz]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) || [];
    var i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, cur = null, out = [], lc = null;
    function num() { return parseFloat(toks[i++]); }
    function start(px, py) { cur = { pts: [[px, py]], closed: false }; out.push(cur); }
    function to(px, py) { if (!cur) start(x, y); cur.pts.push([px, py]); }
    while (i < toks.length) {
      if (/[a-z]/i.test(toks[i])) cmd = toks[i++];
      var rel = cmd === cmd.toLowerCase(), C0 = cmd.toUpperCase();
      if (C0 === 'Z') { if (cur) { cur.closed = true; x = sx; y = sy; } cur = null; lc = null; continue; }
      if (i >= toks.length || /[a-z]/i.test(toks[i])) { i++; continue; }
      if (C0 === 'M') { x = num() + (rel ? x : 0); y = num() + (rel ? y : 0); start(x, y); sx = x; sy = y; cmd = rel ? 'l' : 'L'; lc = null; }
      else if (C0 === 'L') { x = num() + (rel ? x : 0); y = num() + (rel ? y : 0); to(x, y); lc = null; }
      else if (C0 === 'H') { x = num() + (rel ? x : 0); to(x, y); lc = null; }
      else if (C0 === 'V') { y = num() + (rel ? y : 0); to(x, y); lc = null; }
      else if (C0 === 'C' || C0 === 'S' || C0 === 'Q' || C0 === 'T') {
        var x1, y1, x2, y2, ex, ey, quad = C0 === 'Q' || C0 === 'T';
        if (C0 === 'C') { x1 = num() + (rel ? x : 0); y1 = num() + (rel ? y : 0); x2 = num() + (rel ? x : 0); y2 = num() + (rel ? y : 0); }
        else if (C0 === 'S') { x1 = lc ? 2 * x - lc[0] : x; y1 = lc ? 2 * y - lc[1] : y; x2 = num() + (rel ? x : 0); y2 = num() + (rel ? y : 0); }
        else if (C0 === 'Q') { x1 = num() + (rel ? x : 0); y1 = num() + (rel ? y : 0); x2 = x1; y2 = y1; }
        else { x1 = lc ? 2 * x - lc[0] : x; y1 = lc ? 2 * y - lc[1] : y; x2 = x1; y2 = y1; }
        ex = num() + (rel ? x : 0); ey = num() + (rel ? y : 0);
        for (var k = 1; k <= 10; k++) {
          var t = k / 10, u = 1 - t, px, py;
          if (quad) { px = u * u * x + 2 * u * t * x1 + t * t * ex; py = u * u * y + 2 * u * t * y1 + t * t * ey; }
          else { px = u * u * u * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * ex; py = u * u * u * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * ey; }
          to(px, py);
        }
        lc = [x2, y2]; x = ex; y = ey;
      } else if (C0 === 'A') {
        var rx = Math.abs(num()), ry = Math.abs(num()), rot = num() * Math.PI / 180, fa = num(), fs = num();
        var ax = num() + (rel ? x : 0), ay = num() + (rel ? y : 0);
        arcPts(x, y, rx, ry, rot, fa, fs, ax, ay).forEach(function (q) { to(q[0], q[1]); });
        x = ax; y = ay; lc = null;
      } else i++;
    }
    return out.filter(function (p) { return p.pts.length > 1; });
  }
  /* SVG endpoint arc to points (the standard conversion to centre form). */
  function arcPts(x1, y1, rx, ry, phi, fa, fs, x2, y2) {
    if (!rx || !ry) return [[x2, y2]];
    var c = Math.cos(phi), s = Math.sin(phi), dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
    var xp = c * dx + s * dy, yp = -s * dx + c * dy, L = xp * xp / (rx * rx) + yp * yp / (ry * ry);
    if (L > 1) { rx *= Math.sqrt(L); ry *= Math.sqrt(L); }
    var num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp, den = rx * rx * yp * yp + ry * ry * xp * xp;
    var co = (fa === fs ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
    var cxp = co * rx * yp / ry, cyp = -co * ry * xp / rx;
    var cx = c * cxp - s * cyp + (x1 + x2) / 2, cy = s * cxp + c * cyp + (y1 + y2) / 2;
    function ang(ux, uy, vx, vy) { var a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; }
    var t1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry), dt = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
    if (!fs && dt > 0) dt -= 2 * Math.PI; else if (fs && dt < 0) dt += 2 * Math.PI;
    var n = Math.max(4, Math.ceil(Math.abs(dt) / (Math.PI / 18))), out = [];
    for (var k = 1; k <= n; k++) {
      var t = t1 + dt * k / n;
      out.push([cx + rx * Math.cos(t) * c - ry * Math.sin(t) * s, cy + rx * Math.cos(t) * s + ry * Math.sin(t) * c]);
    }
    return out;
  }
  /* R12 text is single-byte: the degree sign is written the CAD way and the
     rest folded to plain ASCII. */
  function dxfText(s) {
    return String(s).replace(/[\r\n]/g, ' ').replace(/\u00b0/g, '%%d').replace(/\u00b1/g, '%%p').replace(/\u00f8|\u2300/g, '%%c')
      .replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d\u2033]/g, '"').replace(/[\u2013\u2014\u2212]/g, '-').replace(/\u00b7|\u2022/g, '.')
      .replace(/\u00d7/g, 'x').replace(/\u2026/g, '...').replace(/[^\x20-\x7e]/g, '?');
  }
  function sheetDxf(doc, idx) {
    var svg = R.sheetSvg(doc, idx);
    var host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-30000px;top:0;width:1700px;height:1100px;visibility:hidden';
    svg.setAttribute('width', M.SHEET_W); svg.setAttribute('height', M.SHEET_H);
    host.appendChild(svg); document.body.appendChild(host);
    var rootInv = svg.getScreenCTM().inverse(), H = M.SHEET_H, U = 0.01, ents = [], layers = {};
    function P(m, q) { return [(m.a * q[0] + m.c * q[1] + m.e) * U, (H - (m.b * q[0] + m.d * q[1] + m.f)) * U]; }
    function f(v) { return (Math.round(v * 10000) / 10000).toString(); }
    function layerOf(n) {
      var KL = { pipe: 'PIPE', fit: 'FITTINGS', olet: 'FITTINGS', sup: 'SUPPORTS', call: 'CALLOUTS', note: 'NOTES', cloud: 'REVISIONS', revtri: 'REVISIONS',
                 stamp: 'STAMPS', hl: 'HIGHLIGHT', meas: 'MEASURE', fw: 'FIELD_WELDS', cont: 'CONTINUATION' };
      for (var a = n; a && a !== svg; a = a.parentNode) {
        var dk = a.getAttribute && a.getAttribute('data-k');
        if (dk && KL[dk]) return KL[dk];
        var cl = a.getAttribute && a.getAttribute('class') || '';
        var ms = (cl.match(/\bax-[a-z0-9-]+/g) || []).map(function (c) { return c.slice(3); }).filter(function (c) { return c !== 'el' && c !== 'hit'; });
        if (ms.length) return ms[0].toUpperCase().replace(/-/g, '_');
      }
      return 'SHEET';
    }
    function skip(n) {
      for (var a = n; a && a !== svg; a = a.parentNode) {
        var cl = a.getAttribute && a.getAttribute('class') || '';
        if (/\bax-(hit|grip|grid|underlay|paper)\b/.test(cl)) return true;
        if (a.getAttribute && (a.getAttribute('display') === 'none' || a.getAttribute('visibility') === 'hidden')) return true;
      }
      return false;
    }
    function ent(type, layer, color, codes) {
      layers[layer] = 1;
      ents.push('0\n' + type + '\n8\n' + layer + '\n' + (color ? '62\n' + color + '\n' : '') + codes.join('\n'));
    }
    function poly(layer, color, pts, closed) {
      if (pts.length === 2) { ent('LINE', layer, color, ['10', f(pts[0][0]), '20', f(pts[0][1]), '30', '0', '11', f(pts[1][0]), '21', f(pts[1][1]), '31', '0']); return; }
      var head = ['66', '1', '10', '0', '20', '0', '30', '0', '70', closed ? '1' : '0'];
      var v = pts.map(function (q) { return '0\nVERTEX\n8\n' + layer + '\n10\n' + f(q[0]) + '\n20\n' + f(q[1]) + '\n30\n0'; });
      layers[layer] = 1;
      ents.push('0\nPOLYLINE\n8\n' + layer + '\n' + (color ? '62\n' + color + '\n' : '') + head.join('\n') + '\n' + v.join('\n') + '\n0\nSEQEND\n8\n' + layer);
    }
    function paint(n) {
      var cs = getComputedStyle(n);
      var st = cs.stroke, fl = cs.fill, op = parseFloat(cs.opacity || '1');
      var stroke = st && st !== 'none' && !/rgba\(.*,\s*0\)$/.test(st) ? st : null;
      var fill = fl && fl !== 'none' && !/rgba\(.*,\s*0\)$/.test(fl) ? fl : null;
      return { stroke: stroke, fill: fill, op: op };
    }
    var nodes = svg.querySelectorAll('path,line,polyline,polygon,rect,circle,ellipse,text');
    Array.prototype.forEach.call(nodes, function (n) {
      if (skip(n)) return;
      var tag = n.tagName.toLowerCase(), pt = paint(n), layer = layerOf(n);
      var m = rootInv.multiply(n.getScreenCTM());
      if (tag === 'text') {
        var s = (n.textContent || '').replace(/\s+/g, ' ').trim();
        if (!s) return;
        var fs = parseFloat(n.getAttribute('font-size') || getComputedStyle(n).fontSize) || 10;
        var tx = parseFloat(n.getAttribute('x') || 0), ty = parseFloat(n.getAttribute('y') || 0);
        var q = P(m, [tx, ty]), rot = -Math.atan2(m.b, m.a) * 180 / Math.PI, k = Math.hypot(m.a, m.b);
        var an = n.getAttribute('text-anchor') || getComputedStyle(n).textAnchor || 'start';
        var h72 = an === 'middle' ? 1 : an === 'end' ? 2 : 0;
        var codes = ['10', f(q[0]), '20', f(q[1]), '30', '0', '40', f(fs * k * U * 0.72), '1', dxfText(s)];
        if (rot) codes.push('50', f(rot));
        if (h72) codes.push('72', String(h72), '11', f(q[0]), '21', f(q[1]), '31', '0');
        ent('TEXT', layer, aciOf(pt.fill || pt.stroke) || 7, codes);
        return;
      }
      /* What would print: a stroke, or a solid fill (arrowheads, flags). A
         tinted or faded background fill is skipped - it is shading, not line work. */
      var col = pt.stroke || (pt.fill && pt.op > 0.6 && !/^(#fff|#ffffff|rgb\(255, 255, 255\))$/i.test(pt.fill) ? pt.fill : null);
      if (!col) return;
      if (!pt.stroke && /rgb\((2[0-9]{2}), (2[0-9]{2}), (2[0-9]{2})\)/.test(pt.fill)) return;
      var aci = aciOf(col);
      var polys = [];
      if (tag === 'path') polys = pathPolys(n.getAttribute('d'));
      else if (tag === 'line') polys = [{ pts: [[+n.getAttribute('x1') || 0, +n.getAttribute('y1') || 0], [+n.getAttribute('x2') || 0, +n.getAttribute('y2') || 0]] }];
      else if (tag === 'polyline' || tag === 'polygon') {
        var nums = (n.getAttribute('points') || '').trim().split(/[\s,]+/).map(parseFloat), q2 = [];
        for (var j = 0; j + 1 < nums.length; j += 2) q2.push([nums[j], nums[j + 1]]);
        polys = [{ pts: q2, closed: tag === 'polygon' }];
      } else if (tag === 'rect') {
        var x = +n.getAttribute('x') || 0, y = +n.getAttribute('y') || 0, w = +n.getAttribute('width') || 0, h = +n.getAttribute('height') || 0;
        if (!w || !h) return;
        polys = [{ pts: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], closed: true }];
      } else if (tag === 'circle' || tag === 'ellipse') {
        var cx = +n.getAttribute('cx') || 0, cy = +n.getAttribute('cy') || 0;
        var rx = +(n.getAttribute('r') || n.getAttribute('rx')) || 0, ry = +(n.getAttribute('r') || n.getAttribute('ry')) || 0;
        if (!rx) return;
        var sk = Math.hypot(m.a, m.b), sk2 = Math.hypot(m.c, m.d);
        if (tag === 'circle' && Math.abs(sk - sk2) < 1e-6 && Math.abs(m.a * m.c + m.b * m.d) < 1e-6) {
          var cc = P(m, [cx, cy]);
          ent('CIRCLE', layer, aci, ['10', f(cc[0]), '20', f(cc[1]), '30', '0', '40', f(rx * sk * U)]);
          return;
        }
        var pts = [];
        for (var a2 = 0; a2 < 36; a2++) pts.push([cx + rx * Math.cos(a2 * Math.PI / 18), cy + ry * Math.sin(a2 * Math.PI / 18)]);
        polys = [{ pts: pts, closed: true }];
      }
      polys.forEach(function (pl) { poly(layer, aci, pl.pts.map(function (q) { return P(m, q); }), pl.closed); });
    });
    host.remove();
    var tbl = Object.keys(layers).map(function (l) { return '0\nLAYER\n2\n' + l + '\n70\n0\n62\n7\n6\nCONTINUOUS'; });
    return ['0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n9\n$INSUNITS\n70\n1\n9\n$EXTMIN\n10\n0\n20\n0\n30\n0\n9\n$EXTMAX\n10\n' + f(M.SHEET_W * U) + '\n20\n' + f(H * U) + '\n30\n0\n0\nENDSEC',
            '0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n70\n' + tbl.length + '\n' + tbl.join('\n') + '\n0\nENDTAB\n0\nENDSEC',
            '0\nSECTION\n2\nENTITIES\n' + ents.join('\n') + '\n0\nENDSEC', '0\nEOF', ''].join('\n').replace(/\n/g, '\r\n');
  }
  app.sheetDxf = sheetDxf;
  app.exportDxf = function () {
    var i = app.doc.current, txt = sheetDxf(app.doc, i);
    app.saveText(baseName() + '-sht' + (i + 1) + '.dxf', txt, 'dxf', 'DXF (sheet ' + (i + 1) + ')');
  };

  /* ---- Excel workbook ----
     One .xlsx with a tab per list: BOM, cut list, weld log, welds / heat /
     flange registers, spools, supports, valves, test packages, punch list and
     line list. Written here - a zip of a few XML files - so it needs nothing
     installed and opens in Excel, Google Sheets and LibreOffice. */
  var CRC_T = null;
  function crc32(u8) {
    if (!CRC_T) { CRC_T = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC_T[n] = c >>> 0; } }
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) crc = CRC_T[(crc ^ u8[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  function zipStore(files) {
    var enc = new TextEncoder(), parts = [], central = [], off = 0;
    function u16(v) { return [v & 255, (v >>> 8) & 255]; }
    function u32(v) { return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]; }
    files.forEach(function (fl) {
      var name = enc.encode(fl.name), data = typeof fl.data === 'string' ? enc.encode(fl.data) : fl.data, crc = crc32(data);
      var head = [].concat([0x50, 0x4b, 3, 4], u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0));
      parts.push(new Uint8Array(head), name, data);
      central.push(new Uint8Array([].concat([0x50, 0x4b, 1, 2], u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(data.length), u32(data.length),
        u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(off))), name);
      off += head.length + name.length + data.length;
    });
    var csize = central.reduce(function (a, b) { return a + b.length; }, 0);
    var end = new Uint8Array([].concat([0x50, 0x4b, 5, 6], u16(0), u16(0), u16(files.length), u16(files.length), u32(csize), u32(off), u16(0)));
    var all = parts.concat(central, [end]), len = all.reduce(function (a, b) { return a + b.length; }, 0), out = new Uint8Array(len), p = 0;
    all.forEach(function (b) { out.set(b, p); p += b.length; });
    return out;
  }
  function xmlEsc(v) { return String(v).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''); }
  function colName(i) { var s = ''; i++; while (i) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function sheetXml(rows, headRows) {
    var widths = [];
    rows.forEach(function (r) { r.forEach(function (v, c) { widths[c] = Math.max(widths[c] || 6, Math.min(60, String(v == null ? '' : v).length + 2)); }); });
    var cols = widths.length ? '<cols>' + widths.map(function (w, c) { return '<col min="' + (c + 1) + '" max="' + (c + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('') + '</cols>' : '';
    var body = rows.map(function (r, ri) {
      var hd = headRows[ri];
      return '<row r="' + (ri + 1) + '">' + r.map(function (v, c) {
        if (v == null || v === '') return '';
        var ref = colName(c) + (ri + 1), sty = hd ? ' s="1"' : '';
        var str = String(v);
        if (!hd && /^-?\d+(\.\d+)?$/.test(str) && str.length < 15 && !/^0\d/.test(str)) return '<c r="' + ref + '"' + sty + '><v>' + str + '</v></c>';
        return '<c r="' + ref + '" t="inlineStr"' + sty + '><is><t xml:space="preserve">' + xmlEsc(str) + '</t></is></c>';
      }).join('') + '</row>';
    }).join('');
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
           '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
           cols + '<sheetData>' + body + '</sheetData></worksheet>';
  }
  function xlsx(sheets) {
    var files = [], ct = [], rels = [], wb = [];
    sheets.forEach(function (sh, i) {
      files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: sheetXml(sh.rows, sh.head || { 0: 1 }) });
      ct.push('<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>');
      rels.push('<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>');
      wb.push('<sheet name="' + xmlEsc(sh.name.slice(0, 31).replace(/[\\\/?*\[\]:]/g, ' ')) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>');
    });
    var n = sheets.length;
    rels.push('<Relationship Id="rId' + (n + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>');
    files.unshift(
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + ct.join('') + '</Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + wb.join('') + '</sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + rels.join('') + '</Relationships>' },
      { name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDDE4EC"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs></styleSheet>' }
    );
    return zipStore(files);
  }
  /* A CSV export split at its blank lines into its separate lists. */
  function csvBlocks(text) {
    var blocks = [], cur = [];
    String(text || '').split(/\r?\n/).forEach(function (ln) {
      if (!ln.trim()) { if (cur.length) blocks.push(cur); cur = []; } else cur.push(ln);
    });
    if (cur.length) blocks.push(cur);
    return blocks.map(function (b) { return A.Data.parseCsv(b.join('\n')); });
  }
  app.workbookSheets = function () {
    var doc = app.doc, out = [];
    function add(name, rows, head) { if (rows && rows.length > 1) out.push({ name: name, rows: rows, head: head || { 0: 1 } }); }
    var bom = csvBlocks(A.Bom.toCsv(doc, null));
    if (bom[0]) add('BOM', bom[0].concat([[]], bom[1] || []));
    bom.slice(2).forEach(function (b) {
      var h0 = (b[0] || []).join(',');
      if (/^SHEET,TYPE,CALLOUT/.test(h0)) return;   /* the register tabs have it in full */
      add(/SPOOL/.test(h0) ? 'Spools' : /SUPPORT/.test(h0) ? 'Supports' : /VALVE/.test(h0) ? 'Valves' : 'BOM ' + out.length, b);
    });
    try { add('Cut list', A.Data.parseCsv(A.Fab.cutListCsv(doc))); } catch (e) { /* no spools */ }
    try { add('Weld log', A.Data.parseCsv(A.WeldLog.csv(doc))); } catch (e) { /* none */ }
    csvBlocks(A.Bom.registerCsv(doc, null)).forEach(function (b) {
      var t = (b[0] || [])[0] || '';
      var name = /^WELD/.test(t) ? 'Weld register' : /^MATERIAL/.test(t) ? 'Heat map' : /^FLANGE/.test(t) ? 'Flange map' : t ? t.charAt(0) + t.slice(1).toLowerCase() : 'Register';
      add(name, b.slice(1));
    });
    if ((doc.packages || []).length) add('Test packages', A.Data.parseCsv(A.Pkg.csv(doc)));
    var mk = app.markupRows();
    if (mk.length) add('Punch list', A.Data.parseCsv(app.markupsCsv()));
    if ((doc.lines || []).length) add('Line list', A.Data.parseCsv(A.Data.linesCsv(doc)));
    add('Sheets', [['SHT', 'SHEET', 'TYPE']].concat(doc.pages.map(function (p, i) {
      return [i + 1, p.name, p.index ? 'INDEX' : p.pkg ? 'TEST PACKAGE' : p.spool ? 'SPOOL' : p.map ? 'MAP' : p.underlay ? 'MARKED-UP PRINT' : 'ISOMETRIC'];
    })));
    return out;
  };
  app.exportWorkbook = function () {
    var sheets = app.workbookSheets(), data = xlsx(sheets);
    download(baseName() + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data);
    app.toast('Workbook exported: ' + sheets.map(function (s) { return s.name; }).join(', ') + '.', 'ok', 6000);
  };
  app.xlsx = xlsx;

  /* Every sheet as its own DXF, in one zip. */
  app.exportDxfAll = function () {
    var files = app.doc.pages.map(function (p, i) {
      return { name: baseName() + '-sht' + (i + 1) + '-' + String(p.name || '').replace(/[^\w\-]+/g, '_').slice(0, 40) + '.dxf', data: sheetDxf(app.doc, i) };
    });
    download(baseName() + '-dxf.zip', 'application/zip', zipStore(files));
    app.toast(files.length + ' sheet' + (files.length === 1 ? '' : 's') + ' exported as DXF in one zip.', 'ok');
  };

  /* ---- the drawing index ---- */
  app.makeIndexSheet = function () {
    var doc = app.doc, have = doc.pages.filter(function (p) { return p.index; })[0];
    if (!have) { have = M.newPage('Drawing index', 100 / 48); have.index = true; doc.pages.unshift(have); }
    doc.current = doc.pages.indexOf(have);
    app.clearSelection(); app.snapshot(); app.rebuildSheets(); app.fitView();
    app.toast('Drawing index is sheet 1. It lists every sheet and keeps itself up to date.', 'ok');
  };

  /* ---- publishing a set ----
     Print and PDF normally take every sheet. Publishing picks which, in
     order, and the next print (or PDF) takes only those. */
  app.publish = function (idxs, how) {
    if (how === 'pdf' && !app.exportPdf) return app.savePdf(idxs);
    app.printOnly = idxs && idxs.length ? idxs.slice() : null;
    if (how === 'pdf' && app.exportPdf) app.exportPdf(); else app.print();
  };

  /* =====================================================================
     PDF, SAVE TO COMPUTER, EMAIL
     ===================================================================== */

  /* ---- a PDF made in the page ----
     The desktop shell prints a vector PDF through Chromium; a browser tab
     cannot, short of the print dialog. So here each sheet is drawn to a
     canvas at 200 dpi and written into a PDF by hand - no library. Line
     work goes in lossless (Flate, the same as PNG); a sheet carrying an
     imported print or photos goes in as JPEG, because a scanned iso
     deflates badly and nobody wants a 40 MB email. Bluebeam calibrates and
     measures off it the same as off a scan.

     Works on any drawing, not just the open one: the library emails
     drawings that are not loaded. */
  var PDF_PAPER = { tabloid: [1224, 792], letter: [792, 612] };

  function sheetCanvas(doc, idx, wPx, hPx) {
    return new Promise(function (resolve, reject) {
      var svg = R.sheetSvg(doc, idx);
      svg.setAttribute('width', wPx); svg.setAttribute('height', hPx);
      var hasImage = !!svg.querySelector('image');
      /* A data: URL rather than blob: - every host's content policy allows
         data: images (the desktop shell's does not allow blob:). */
      var url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
      var img = new Image();
      img.onload = function () {
        var c = document.createElement('canvas');
        c.width = wPx; c.height = hPx;
        var g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, wPx, hPx);
        try { g.drawImage(img, 0, 0, wPx, hPx); } catch (e) { return reject(e); }
        resolve({ canvas: c, photo: hasImage });
      };
      img.onerror = function () { reject(new Error('sheet ' + (idx + 1) + ' would not draw')); };
      img.src = url;
    });
  }
  function canvasJpeg(c, q) {
    return new Promise(function (resolve) {
      c.toBlob(function (b) { b.arrayBuffer().then(function (ab) { resolve(new Uint8Array(ab)); }); }, 'image/jpeg', q);
    });
  }
  function canvasFlate(c) {
    if (typeof CompressionStream === 'undefined') return Promise.resolve(null);
    var px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    var rgb = new Uint8Array(c.width * c.height * 3);
    for (var i = 0, j = 0; i < px.length; i += 4) { rgb[j++] = px[i]; rgb[j++] = px[i + 1]; rgb[j++] = px[i + 2]; }
    var s = new Blob([rgb]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Response(s).arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
  }
  function pdfAscii(s) { return String(s || '').replace(/[^\x20-\x7e]/g, '?').replace(/[\\()]/g, '\\$&'); }

  /* doc: any drawing (defaults to the open one); idxs: sheet indexes (all
     when empty). Resolves to a Blob. */
  app.pdfBlob = function (idxs, opts) {
    opts = opts || {};
    var doc = opts.doc || app.doc;
    var list = idxs && idxs.length ? idxs.slice() : doc.pages.map(function (p, i) { return i; });
    var paper = PDF_PAPER[(doc.settings && doc.settings.paper) || 'tabloid'] || PDF_PAPER.tabloid;
    var dpi = opts.dpi || (opts.quality === 'small' ? 150 : 200);
    var W = paper[0], H = paper[1];
    /* The sheet is drawn for 17 x 11; on letter it letterboxes, as in print. */
    var k = Math.min(W / 1224, H / 792), dw = 1224 * k, dh = 792 * k, dx = (W - dw) / 2, dy = (H - dh) / 2;
    var wPx = Math.round(17 * dpi * k), hPx = Math.round(11 * dpi * k);
    var pages = [];
    var chain = Promise.resolve();
    list.forEach(function (i, n) {
      chain = chain.then(function () {
        if (opts.progress) opts.progress(n + 1, list.length);
        return sheetCanvas(doc, i, wPx, hPx);
      }).then(function (r) {
        var lossless = !r.photo && opts.quality !== 'small';
        return (lossless ? canvasFlate(r.canvas) : Promise.resolve(null)).then(function (fl) {
          if (fl) return { data: fl, filter: 'FlateDecode', w: wPx, h: hPx };
          return canvasJpeg(r.canvas, opts.quality === 'small' ? 0.72 : r.photo ? 0.82 : 0.9).then(function (jp) { return { data: jp, filter: 'DCTDecode', w: wPx, h: hPx }; });
        });
      }).then(function (img) { pages.push(img); });
    });
    return chain.then(function () {
      var enc = new TextEncoder(), parts = [], offs = [], len = 0;
      function put(x) { var b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; }
      function obj(n, body, stream) {
        offs[n] = len;
        put(n + ' 0 obj\n' + body);
        if (stream) { put('\nstream\n'); put(stream); put('\nendstream'); }
        put('\nendobj\n');
      }
      put('%PDF-1.4\n%'); put(new Uint8Array([0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));
      var n = pages.length, kids = [];
      for (var p = 0; p < n; p++) kids.push((4 + p * 3) + ' 0 R');
      var m = doc.meta || {};
      obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
      obj(2, '<< /Type /Pages /Count ' + n + ' /Kids [' + kids.join(' ') + '] >>');
      obj(3, '<< /Title (' + pdfAscii(opts.title || m.drawingNo || m.lineNo || 'Isometric drawing') + ') /Producer (IsoSketch) /CreationDate (D:' +
             new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + ') >>');
      pages.forEach(function (img, p) {
        var po = 4 + p * 3, co = po + 1, io = po + 2;
        var content = 'q ' + dw.toFixed(2) + ' 0 0 ' + dh.toFixed(2) + ' ' + dx.toFixed(2) + ' ' + dy.toFixed(2) + ' cm /Im0 Do Q';
        obj(po, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Contents ' + co + ' 0 R /Resources << /XObject << /Im0 ' + io + ' 0 R >> >> >>');
        obj(co, '<< /Length ' + content.length + ' >>', enc.encode(content));
        obj(io, '<< /Type /XObject /Subtype /Image /Width ' + img.w + ' /Height ' + img.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /' +
                img.filter + ' /Length ' + img.data.length + ' >>', img.data);
      });
      var total = 4 + n * 3, xref = len;
      var x = 'xref\n0 ' + total + '\n0000000000 65535 f \n';
      for (var o = 1; o < total; o++) x += String(offs[o]).padStart(10, '0') + ' 00000 n \n';
      put(x + 'trailer\n<< /Size ' + total + ' /Root 1 0 R /Info 3 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
      return new Blob(parts, { type: 'application/pdf' });
    });
  };

  /* ---- save to the computer ----
     Chrome and Edge let the person pick the folder and the name (the File
     System Access API); everywhere else it is a plain download. A host with
     its own dialogs (the desktop shell) replaces this one function. Resolves
     true when saved, false when the person cancelled. */
  var MIME = { '.pdf': 'application/pdf', '.eml': 'message/rfc822', '.zip': 'application/zip', '.csv': 'text/csv', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  function plainDownload(blob, name) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }
  /* what: a Blob, or a function returning a Promise of one. The folder
     picker has to open while the click is still "fresh", so it opens FIRST
     and the PDF (which can take a few seconds) is made after. */
  app.saveBlob = function (what, name, desc) {
    var make = typeof what === 'function' ? what : function () { return Promise.resolve(what); };
    var ext = (name.match(/\.[^.]+$/) || [''])[0].toLowerCase();
    var inFrame = false; try { inFrame = window.self !== window.top; } catch (e) { inFrame = true; }
    if (window.showSaveFilePicker && !inFrame && ext) {
      var accept = {}; accept[MIME[ext] || 'application/octet-stream'] = [ext];
      var picked;
      try { picked = window.showSaveFilePicker({ suggestedName: name, types: [{ description: desc || ext.slice(1).toUpperCase() + ' file', accept: accept }] }); }
      catch (e) { picked = Promise.reject(e); }
      return picked.then(function (h) {
        return make().then(function (blob) {
          return h.createWritable().then(function (w) { return w.write(blob).then(function () { return w.close(); }); });
        });
      }).then(function () { return true; }, function (e) {
        if (e && e.name === 'AbortError') return false;
        if (e && e.name !== 'SecurityError' && e.name !== 'TypeError' && e.name !== 'NotAllowedError') throw e;
        return make().then(function (blob) { plainDownload(blob, name); return true; });
      });
    }
    return make().then(function (blob) { plainDownload(blob, name); return true; });
  };
  app.fileBase = function (doc, fallback) {
    var m = (doc || app.doc).meta || {};
    return String(fallback || m.drawingNo || m.lineNo || 'iso-sketch').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').trim().slice(0, 120) || 'iso-sketch';
  };
  app.drawingFileExt = function () { return EXT; };
  /* The drawing file itself, to a folder the person picks. */
  app.saveToComputer = function (doc, name) {
    var d = doc || app.doc, fn = app.fileBase(d, name) + EXT;
    return app.saveBlob(new Blob([JSON.stringify(d, null, 1)], { type: 'application/json' }), fn, 'Drawing file').then(function (ok) {
      if (ok) app.toast('Saved ' + fn + ' to your computer.', 'ok');
      return ok;
    });
  };
  app.savePdf = function (idxs, doc, name) {
    var d = doc || app.doc, fn = app.fileBase(d, name) + '.pdf', size = 0;
    return app.saveBlob(function () {
      app.setStatus('Making the PDF…');
      return app.pdfBlob(idxs, { doc: d, progress: function (i, n) { app.setStatus('Making the PDF… sheet ' + i + ' of ' + n); } })
        .then(function (b) { size = b.size; return b; });
    }, fn, 'PDF').then(function (ok) {
      app.setStatus(ok ? 'PDF saved: ' + fn + ' (' + Math.max(1, Math.round(size / 1024)) + ' KB).' : 'PDF not saved.');
      if (ok) app.toast('PDF saved: ' + fn, 'ok');
      return ok;
    }, function (e) { app.toast('Could not make the PDF: ' + (e.message || e), 'err', 6000); app.setStatus(''); return false; });
  };

  /* ---- an email draft any mail program opens ----
     A .eml marked X-Unsent opens in Outlook (and Windows Mail) as a NEW
     message, attachments in place, ready to press Send - the one way to hand
     a file to the person's own mail program from a web page, since mailto:
     cannot carry attachments. The desktop shell opens it for them. */
  function b64(u8) {
    var s = '', CH = 0x8000;
    for (var i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
    return btoa(s).replace(/.{76}/g, '$&\r\n');
  }
  function hdrWord(s) {
    s = String(s || '').replace(/[\r\n]+/g, ' ');
    return /^[\x20-\x7e]*$/.test(s) ? s : '=?UTF-8?B?' + btoa(unescape(encodeURIComponent(s))) + '?=';
  }
  app.emlBlob = function (m) {
    var bnd = '----=_IsoSketch_' + Math.random().toString(36).slice(2);
    var enc = new TextEncoder();
    var head = 'MIME-Version: 1.0\r\nX-Unsent: 1\r\n' +
      (m.to && m.to.length ? 'To: ' + m.to.join(', ') + '\r\n' : '') +
      (m.cc && m.cc.length ? 'Cc: ' + m.cc.join(', ') + '\r\n' : '') +
      'Subject: ' + hdrWord(m.subject) + '\r\n' +
      'Content-Type: multipart/mixed; boundary="' + bnd + '"\r\n\r\n' +
      'This is a multi-part message in MIME format.\r\n\r\n' +
      '--' + bnd + '\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' +
      b64(enc.encode(m.message || '')) + '\r\n';
    return Promise.all((m.attachments || []).map(function (a) {
      return a.blob.arrayBuffer().then(function (ab) {
        var nm = String(a.name).replace(/["\\\r\n]/g, '_');
        return '--' + bnd + '\r\nContent-Type: ' + (a.type || a.blob.type || 'application/octet-stream') + '; name="' + nm + '"\r\n' +
          'Content-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="' + nm + '"\r\n\r\n' + b64(new Uint8Array(ab)) + '\r\n';
      });
    })).then(function (atts) {
      return new Blob([head].concat(atts, ['--' + bnd + '--\r\n']), { type: 'message/rfc822' });
    });
  };
  /* Default "open in my mail program": a tablet or phone gets the share
     sheet (Mail, Outlook, Gmail...), everything else gets the draft file.
     The desktop shell replaces this to open the draft itself. */
  app.openEmailDraft = function (m) {
    var files = null;
    try { files = (m.attachments || []).map(function (a) { return new File([a.blob], a.name, { type: a.type || a.blob.type }); }); } catch (e) { files = null; }
    var touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (touch && files && navigator.canShare && navigator.canShare({ files: files })) {
      return navigator.share({ files: files, title: m.subject, text: m.message }).then(function () { return { ok: true, how: 'share' }; },
        function (e) { return { ok: false, how: 'share', cancelled: e && e.name === 'AbortError', message: e && e.message }; });
    }
    return app.saveBlob(function () { return app.emlBlob(m); }, app.fileBase(null, m.fileName || m.subject || 'drawing') + '.eml', 'Email draft')
      .then(function (ok) { return { ok: ok, how: 'eml' }; });
  };

  /* =====================================================================
     MARK-UPS AND PUNCH ITEMS
     ===================================================================== */
  app.markupRows = function () {
    var out = [];
    app.doc.pages.forEach(function (pg, i) {
      pg.elements.forEach(function (e) { if (M.isMarkup(e)) out.push({ sheet: i + 1, pageIndex: i, pg: pg, el: e }); });
    });
    return out;
  };
  app.markupText = function (e, pg) {
    if (e.k === 'note') return e.text || '';
    if (e.k === 'revtri' || e.k === 'cloud') return 'Rev ' + (e.text || '');
    if (e.k === 'stamp') return M.stampKind(e.kind).t + (e.by ? ' - ' + e.by : '');
    if (e.k === 'meas') return G.feetInches(M.measLen(pg, e));
    return '';
  };
  app.MARKUP_NAMES = { note: 'Text', revtri: 'Rev triangle', cloud: 'Cloud', stamp: 'Stamp', hl: 'Highlight', meas: 'Measurement' };
  /* Make (or stop) a mark-up being a punch item. Numbers run through the
     whole drawing and are never reused. */
  app.setPunch = function (e, status) {
    if (!status) { delete e.status; }
    else {
      if (!e.punch) { var m = app.doc.meta; m.punchSeq = (m.punchSeq || 0) + 1; e.punch = m.punchSeq; }
      e.status = status;
      if (status === 'closed') { e.closedAt = new Date().toISOString().slice(0, 10); if (app.doc.settings.userName) e.closedBy = app.doc.settings.userName; }
      else { delete e.closedAt; delete e.closedBy; }
    }
    app.snapshot(); app.refresh();
  };
  app.markupsCsv = function () {
    var esc = function (v) { v = v == null ? '' : String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var lines = [['PUNCH', 'SHEET', 'SHEET NAME', 'TYPE', 'TEXT', 'STATUS', 'RAISED BY', 'RAISED', 'COMMENT', 'CLOSED BY', 'CLOSED', 'PHOTOS', 'FROM'].join(',')];
    app.markupRows().forEach(function (r) {
      var e = r.el;
      lines.push([e.punch ? 'P' + e.punch : '', r.sheet, r.pg.name, app.MARKUP_NAMES[e.k], app.markupText(e, r.pg), (e.status || '').toUpperCase(),
                  e.author, e.at, e.comment, e.closedBy, e.closedAt, (e.photos || []).length || '', e.from].map(esc).join(','));
    });
    return lines.join('\r\n');
  };
  app.exportMarkups = function () {
    app.saveText(baseName() + '-markups.csv', app.markupsCsv(), 'csv', 'Mark-up / punch list');
  };

  /* Bring in the mark-ups somebody else put on their copy of this drawing:
     sheets matched by name, then by position. Nothing of theirs that is
     already here (same id) is added twice. */
  app.mergeMarkupsFrom = function (other, name) {
    var doc = app.doc, have = {}, n = 0, sheets = 0;
    doc.pages.forEach(function (pg) { pg.elements.forEach(function (e) { have[e.id] = 1; if (e.mergedId) have[e.mergedId] = 1; }); });
    (other.pages || []).forEach(function (op, i) {
      var pg = doc.pages.filter(function (p) { return p.name === op.name && !p.map === !op.map && !p.spool === !op.spool; })[0] || doc.pages[i];
      if (!pg) return;
      var got = 0;
      (op.elements || []).forEach(function (e) {
        if (!M.isMarkup(e) || have[e.id]) return;
        var c = JSON.parse(JSON.stringify(e));
        c.mergedId = e.id; c.id = M.uid(e.k); c.from = name || 'merged';
        if (c.punch) { doc.meta.punchSeq = (doc.meta.punchSeq || 0) + 1; c.punch = doc.meta.punchSeq; }
        pg.elements.push(c); have[e.id] = 1; n++; got++;
      });
      if (got) sheets++;
    });
    if (n) { app.snapshot(); app.refresh(); }
    return { count: n, sheets: sheets };
  };
  function mergeInput() {
    var i = $('mergeInput');
    if (!i) {
      i = document.createElement('input');
      i.type = 'file'; i.id = 'mergeInput'; i.accept = ($('fileInput') && $('fileInput').accept) || '.json'; i.hidden = true;
      i.addEventListener('change', function (e) {
        var f = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!f) return;
        var fr = new FileReader();
        fr.onload = function () {
          try {
            var r = app.mergeMarkupsFrom(M.migrate(JSON.parse(fr.result)), f.name);
            app.toast(r.count ? r.count + ' mark-up' + (r.count === 1 ? '' : 's') + ' merged from ' + f.name + ' onto ' + r.sheets + ' sheet' + (r.sheets === 1 ? '' : 's') + '.'
                              : 'Nothing new to merge - every mark-up in ' + f.name + ' is already here.', r.count ? 'ok' : 'warn', 6000);
            if (A.UI.markupsRefresh) A.UI.markupsRefresh();
          } catch (err) { app.toast('That file would not open for merging: ' + err.message, 'err', 6000); }
        };
        fr.readAsText(f);
      });
      (app.rootEl || document.body).appendChild(i);
    }
    return i;
  }
  app.mergeMarkups = function () { mergeInput().click(); };

  /* Photos on a mark-up: shrunk to 1600 px on the long side as JPEG, so a
     phone picture is a few hundred KB in the drawing file rather than 5 MB. */
  app.addPhotos = function (e, done) {
    var i = document.createElement('input');
    i.type = 'file'; i.accept = 'image/*'; i.multiple = true; i.hidden = true;
    i.addEventListener('change', function () {
      var files = Array.prototype.slice.call(i.files || []);
      i.remove();
      if (!files.length) return;
      var left = files.length;
      files.forEach(function (f) {
        app.shrinkImage(f, 1600, function (src) {
          if (src) { e.photos = e.photos || []; e.photos.push({ src: src, name: f.name, at: new Date().toISOString().slice(0, 10) }); }
          if (--left === 0) { app.snapshot(); app.refresh(); if (done) done(); }
        });
      });
    });
    (app.rootEl || document.body).appendChild(i);
    i.click();
  };
  app.shrinkImage = function (file, max, cb) {
    var fr = new FileReader();
    fr.onload = function () {
      var img = new Image();
      img.onload = function () {
        var k = Math.min(1, max / Math.max(img.width, img.height));
        var c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        try { cb(c.toDataURL('image/jpeg', 0.8)); } catch (err) { cb(null); }
      };
      img.onerror = function () { cb(null); };
      img.src = fr.result;
    };
    fr.onerror = function () { cb(null); };
    fr.readAsDataURL(file);
  };

  /* Cloud every change on this sheet with the current rev. */
  app.cloudChanges = function () {
    var cmp = app.compare, pg = app.page();
    if (!cmp) return 0;
    var oldPg = A.Compare.basePageFor(cmp.base, app.doc, pg);
    if (!oldPg) { app.toast('This sheet was not in ' + cmp.label + '.', 'warn'); return 0; }
    var diff = A.Compare.diff(oldPg, pg);
    var boxes = A.Compare.boxes(oldPg, pg, diff, pg.scale, pg.origin);
    boxes.forEach(function (b) { M.add(pg, M.makeCloud(app.doc, [b.x, b.y], b.w, b.h)); });
    app.snapshot(); app.refresh();
    var rev = M.currentRev(app.doc);
    app.toast(boxes.length ? boxes.length + ' cloud' + (boxes.length === 1 ? '' : 's') + ' added, rev ' + rev + '.' : 'Nothing has changed on this sheet.', boxes.length ? 'ok' : 'info');
    if (cmp.base && String(cmp.base.rev) === rev) app.setStatus('The clouds say rev ' + rev + ', the same rev being compared with. Add a revision in Setup first if this is a new issue.');
    return boxes.length;
  };

  /* Printing.

     The @page size and the print rules are injected onto document.body for the
     duration of the print and torn down after, rather than living in the
     stylesheet. The host declares `@page { margin: 14mm }` for the data book;
     a 17x11 rule sitting in a stylesheet loaded alongside it would silently
     re-paper every print in the host, and nobody would find that until a data
     book came off the printer wrong. On a certification package that is not a
     cosmetic problem - the pages are the deliverable. */
  /* The sheet is drawn for 11x17. Letter is the same sheet scaled down, which
     the SVG viewBox does on its own - the drawing stays in proportion and
     letterboxes rather than stretching. It is there because a lot of crews
     have no tabloid printer in the field, and a half-size iso they can carry
     beats a full-size one back at the office. */
  var PAPERS = {
    tabloid: { w: '17in', h: '11in', label: '11 x 17 landscape' },
    letter:  { w: '11in', h: '8.5in', label: 'letter landscape, drawing reduced to fit' }
  };

  function printCss(paper) {
    var p = PAPERS[paper] || PAPERS.tabloid;
    return '@page { size: ' + p.w + ' ' + p.h + '; margin: 0; }\n' +
      '@media print {\n' +
      '  html, body { height:auto !important; overflow:visible !important; background:#fff !important; }\n' +
      '  body > *:not(#isk-print-root) { display:none !important; }\n' +
      '  #isk-print-root { display:block !important; }\n' +
      '  #isk-print-root .printPage { page-break-after:always; break-after:page; width:' + p.w + '; height:' + p.h + '; }\n' +
      '  #isk-print-root .printPage:last-child { page-break-after:auto; break-after:auto; }\n' +
      '  #isk-print-root svg { display:block; width:' + p.w + '; height:' + p.h + '; }\n' +
      '}';
  }

  function teardownPrint() {
    var s = $('isk-print-style'), r = $('isk-print-root');
    if (s) s.parentNode.removeChild(s);
    if (r) r.parentNode.removeChild(r);
  }

  app.print = function () {
    teardownPrint();
    var paper = app.doc.settings.paper || 'tabloid';
    var style = document.createElement('style');
    style.id = 'isk-print-style';
    style.textContent = printCss(paper);
    document.head.appendChild(style);

    var root = document.createElement('div');
    root.id = 'isk-print-root';
    root.style.display = 'none';
    var only = app.printOnly; app.printOnly = null;
    for (var i = 0; i < app.doc.pages.length; i++) {
      if (only && only.indexOf(i) < 0) continue;
      var wrap = document.createElement('div');
      wrap.className = 'printPage';
      wrap.appendChild(R.sheetSvg(app.doc, i));
      root.appendChild(wrap);
    }
    document.body.appendChild(root);

    /* @page only preselects the paper, and only in some browsers. Chrome and
       Edge honour it; Firefox and Safari ignore the size and print whatever the
       dialog is set to. So say it out loud rather than assume the dialog is
       right - a silently letter-printed iso looks fine until someone scales a
       dimension off it. */
    app.setStatus('Printing. Check the dialog says ' + (PAPERS[paper] || PAPERS.tabloid).label +
                  ', margins none. Chrome and Edge preselect it; Firefox and Safari do not.');
    setTimeout(function () { window.print(); }, 60);
  };

  app.openFile = function (file) {
    var fr = new FileReader();
    fr.onload = function () {
      try {
        var d = M.migrate(JSON.parse(fr.result));
        app.doc = d;
        app.history = new M.History(80);
        app.snapshot();
        app.syncTop(); app.rebuildSheets(); app.fitView(); UI.props();
        app.setStatus('Opened ' + file.name);
      } catch (e) {
        app.setStatus('That file would not open: ' + e.message);
      }
    };
    fr.readAsText(file);
  };

  /* ---- importing a drawing to mark up ----

     A PDF page becomes a bitmap under a sheet. Rendered ONCE, here, and the
     picture kept in the drawing file: the alternative is keeping the PDF and
     re-rendering it on every open, which means every machine that opens the
     file needs pdf.js to agree with every other about where the pixels land,
     or the bubbles drift off the welds they point at. A picture is a picture.

     pdf.js is fetched when it is first needed - 320 kB plus a 1 MB worker,
     which nobody drawing a spool from scratch should pay for. It lives in the
     host's vendor folder, found relative to wherever these scripts were loaded
     from, so the same line works at the public URL, embedded in a host page
     and in the desktop shell. */
  var pdfjsReady = null;

  function scriptBase() {
    var s = document.querySelector('script[src*="js/catalog.js"]');
    var src = s ? s.getAttribute('src') : '';
    return src.replace(/js\/catalog\.js.*$/, '');
  }

  function loadPdfJs() {
    if (pdfjsReady) return pdfjsReady;
    var base = (A.HOST && A.HOST.pdfjs) || (scriptBase() + '../vendor/');
    pdfjsReady = new Promise(function (resolve, reject) {
      if (window.pdfjsLib) { resolve(window.pdfjsLib); return; }
      var el = document.createElement('script');
      el.src = base + 'pdf.min.js';
      el.onload = function () {
        if (!window.pdfjsLib) { reject(new Error('pdf.min.js loaded but defined nothing')); return; }
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.js';
        resolve(window.pdfjsLib);
      };
      el.onerror = function () { reject(new Error('could not load ' + el.src)); };
      document.head.appendChild(el);
    }).catch(function (e) { pdfjsReady = null; throw e; });
    return pdfjsReady;
  }

  /* The longest side of the page, in pixels, and how it is kept. 2200 across
     17" is about 130 dpi, which keeps line work crisp on an 11x17 print.

     WEBP, NOT PNG. A page of line work with an isometric grid behind it came
     to 4.4 MB as PNG - every anti-aliased edge is a run of greys PNG cannot
     pack - and under a megabyte as WebP at this quality, with no visible
     difference at print size. Every host is Chromium or a current browser,
     and all of them read and write it. The size matters twice: the drawing
     file carries it, and so does every undo step. */
  var IMPORT_PX = 2200, IMPORT_TYPE = 'image/webp', IMPORT_Q = 0.85;

  function renderPdfPage(pdf, n) {
    return pdf.getPage(n).then(function (page) {
      var v1 = page.getViewport({ scale: 1 });
      var scale = IMPORT_PX / Math.max(v1.width, v1.height);
      var vp = page.getViewport({ scale: scale });
      var cv = document.createElement('canvas');
      cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
      var ctx = cv.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
      return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () {
        var src = cv.toDataURL(IMPORT_TYPE, IMPORT_Q);
        /* A browser that cannot write WebP answers with a PNG instead. */
        if (src.indexOf('data:' + IMPORT_TYPE) !== 0) src = cv.toDataURL('image/png');
        return { src: src, w: cv.width, h: cv.height };
      });
    });
  }

  /* The <input> is in index.html, but a host whose markup predates it gets
     one made here rather than a button that does nothing. */
  function pdfInput() {
    var i = $('pdfInput');
    if (!i) {
      i = document.createElement('input');
      i.type = 'file'; i.id = 'pdfInput'; i.accept = '.pdf,application/pdf'; i.hidden = true;
      i.addEventListener('change', onPdfPicked);
      (app.rootEl || document.body).appendChild(i);
    }
    return i;
  }

  function onPdfPicked(e) {
    if (e.target.files && e.target.files[0]) app.importPdfFile(e.target.files[0]);
    e.target.value = '';
  }

  app.importPdf = function () { pdfInput().click(); };

  function renderPages(pdf, pages, n) {
    var seq = Promise.resolve([]);
    pages.forEach(function (p) {
      seq = seq.then(function (acc) {
        app.setStatus('Rendering page ' + p + ' of ' + n + '\u2026');
        return renderPdfPage(pdf, p).then(function (img) {
          img.page = p; img.of = n; acc.push(img); return acc;
        });
      });
    });
    return seq;
  }

  app.importPdfFile = function (file) {
    app.setStatus('Reading ' + file.name + '…');
    var bytes;
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(new Uint8Array(fr.result)); };
      fr.onerror = function () { reject(new Error('could not read the file')); };
      fr.readAsArrayBuffer(file);
    }).then(function (b) {
      bytes = b;
      return loadPdfJs();
    }).then(function (lib) {
      /* isEvalSupported false: the hosts run without unsafe-eval, and saying
         so up front stops pdf.js trying and logging a violation first. */
      return lib.getDocument({ data: bytes, isEvalSupported: false }).promise;
    }).then(function (pdf) {
      var n = pdf.numPages, pages = [];
      if (n === 1) pages = [1];
      else {
        /* Asked in the page, not with prompt(): the desktop shell has no
           prompt() at all, and a blank answer there imported nothing. */
        return UI.askP(file.name + ' has ' + n + ' pages', 'Which pages? "all", one page, or a range like 2-4.', 'all').then(function (ans) {
          if (ans == null) { app.setStatus('Import cancelled.'); return null; }
          var a = String(ans).trim().toLowerCase(), list = [];
          if (!a || a === 'all') { for (var i = 1; i <= n; i++) list.push(i); }
          else a.split(/[,\s]+/).forEach(function (part) {
            var mm = part.match(/^(\d+)(?:-(\d+))?$/);
            if (!mm) return;
            var lo = parseInt(mm[1], 10), hi = mm[2] ? parseInt(mm[2], 10) : lo;
            for (var k = Math.max(1, lo); k <= Math.min(n, hi); k++) if (list.indexOf(k) < 0) list.push(k);
          });
          if (!list.length) { app.setStatus('No pages in that answer - import cancelled.'); return null; }
          return renderPages(pdf, list, n);
        });
      }
      return renderPages(pdf, pages, n);
    }).then(function (imgs) {

      if (!imgs) return;
      var doc = app.doc;
      var name = file.name.replace(/\.pdf$/i, '');
      var cur = app.page();
      /* The sheet on screen takes the first page if there is nothing on it
         yet; otherwise the pages go on the END of the set. Slotting them in
         after the current sheet would renumber every sheet behind it, and a
         "CONTINUED ON SHT 2" that now has to say 4 is a change nobody asked
         for. */
      var reuse = !cur.elements.length && !cur.underlay;
      var first = reuse ? doc.current : doc.pages.length;
      imgs.forEach(function (img, i) {
        var pg;
        /* A new print has a scale of its own: no calibration carried over,
           and not the print's scale of the sheet it was imported from. */
        var sc0 = cur.calDraw ? (cur.calPrevScale || 100 / 48) : cur.scale;
        if (i === 0 && reuse) { pg = cur; M.clearCal(pg); }
        else { pg = M.newPage(name, sc0); doc.pages.push(pg); }
        pg.name = imgs.length > 1 ? name + ' p' + img.page : name;
        pg.underlay = { src: img.src, w: img.w, h: img.h, name: file.name, page: img.page, of: img.of,
                        furniture: false, north: false, opacity: 1,
                        /* A portrait page on a landscape sheet is almost always a
                           landscape drawing saved on its side. Turn it; the Sheets
                           pane turns it back if that was wrong. */
                        rot: img.h > img.w ? 90 : 0 };
      });
      doc.current = first;
      app.clearSelection();
      app.snapshot(); app.rebuildSheets(); app.fitView();
      UI.toast(imgs.length + ' page' + (imgs.length === 1 ? '' : 's') + ' of ' + file.name + ' imported.', 'ok');
      app.setStatus(imgs.length + ' page' + (imgs.length === 1 ? '' : 's') + ' of ' + file.name +
                    ' imported. Mark it up with the callout, cloud and highlight tools, or draw over it. To redline new pipe at the print\u2019s scale, calibrate it first (I).');
    }).catch(function (e) {
      app.toast('Could not import that PDF: ' + (e && e.message ? e.message : e), 'err', 6000);
    });
  };

  /* ---- weld map / heat map ---- */
  app.makeMap = function (kind) {
    var doc = app.doc, src = app.page();
    if (src.map) src = M.mapSource(doc, src) || src;
    if (src.map) { app.setStatus('Make the map from the drawing sheet, not from another map.'); return; }
    var print = !!src.underlay;
    if (M.extents(src).empty && !print) { app.setStatus('Draw something first - a map of an empty sheet is an empty sheet.'); return; }
    var pg = M.newMapPage(doc, src, kind);
    doc.pages.push(pg);
    var r = M.syncMap(doc, pg);
    doc.current = doc.pages.length - 1;
    app.clearSelection();
    app.snapshot(); app.rebuildSheets(); app.fitView();
    /* A map of an imported PDF has no piping of ours to bubble: it is the
       print, with the map's heading and table, and the bubbles go on by
       hand. Hand the person the right tool rather than a sheet that looks
       finished and empty. */
    if (print && !r.added) {
      var tool = { weld: 'weld', heat: 'mat', flange: 'flg' }[kind];
      if (app.setTool) app.setTool(tool);
      UI.toast(M.MAP_KINDS[kind].label + ' made over ' + (src.name || 'the print') + '. Click a joint, then where its bubble goes.', 'ok');
      app.setStatus(M.MAP_KINDS[kind].label + ' of the imported print. Click what the bubble points at, then where the bubble sits ' +
                    '(Shift puts it anywhere). Numbers carry on across the set; fill in the rest on the Register tab or in each bubble.');
      return;
    }
    var what = { weld: ['welds', 'welder, date and NDE'], heat: ['items', 'heat numbers'], flange: ['bolted joints', 'torque, wrench and sign-off'] }[kind];
    UI.toast(M.MAP_KINDS[kind].label + ' made: ' + r.added + ' ' + what[0] + ' bubbled.', 'ok');
    app.setStatus(M.MAP_KINDS[kind].label + ' made: ' + r.added + ' ' + what[0] +
                  ' bubbled. Drag any bubble clear; fill in the ' + what[1] +
                  ' on the Register tab or in each bubble\u2019s properties. The map follows the drawing as it changes.');
  };

  app.hasWork = function () {
    return !!app.doc && app.doc.pages.some(function (p) { return p.elements.length > 0; });
  };

  app.newDoc = function () {
    if (app.hasWork() && !confirm('Start a new drawing? Anything unsaved is lost.')) return;
    app.doc = M.newDoc();
    app.history = new M.History(80);
    app.snapshot();
    app.syncTop(); app.rebuildSheets(); app.fitView(); UI.props();
    app.setStatus('New drawing.');
    app.openWizard();
  };

  /* The assistant card for a fresh drawing. A host that starts a new drawing
     its own way (the desktop shell's File > New) calls this too. */
  app.openWizard = function (opts) { UI.wizard(opts); };

  /* The start screen. Standalone shows it on a first visit; the desktop
     shell shows it when it comes up with nothing to open. */
  app.openStart = function () { UI.closeModal('isk-wizard'); UI.start(); };
  app.closeStart = function () { UI.closeModal('isk-start'); };

  /* ---- topbar sync ---- */
  /* ---- spec, material type and ends for the next placement ----
     One place that keeps them agreeing, called by the topbar, the
     Properties defaults, the Components pane and the new-drawing card. */
  function specsOfType(d, t) { return d.specs.filter(function (s) { return C.matTypeOf(s) === t; }); }
  app.setActiveSpec = function (id) {
    var d = app.doc, sp = M.specOf(d, id);
    d.active.spec = id;
    if (!sp) return;
    d.active.matType = C.matTypeOf(sp);
    /* Picking a socket-weld spec should mean socket-weld fittings without a
       second decision - that is what the spec is for. */
    if (sp.ends) d.active.ends = sp.ends;
    var ok = C.schedulesFor(d.active.size, sp.mat, d.active.ends);
    if (sp.sched && ok.indexOf(sp.sched) >= 0) d.active.sched = sp.sched;
    else if (ok.indexOf(d.active.sched) < 0 && ok.length) d.active.sched = ok[0];
  };
  app.setActiveMatType = function (t) {
    var d = app.doc, list = specsOfType(d, t);
    d.active.matType = t;
    if (list.length && !list.some(function (s) { return s.id === d.active.spec; })) app.setActiveSpec(list[0].id);
  };
  /* Butt fusion and electrofusion are HDPE joints. Picked on a steel spec,
     the line goes to an HDPE spec (and a DR), or the BOM would list SCH 40
     A106 with fused ends. Returns the spec it moved to, if it moved. */
  app.setActiveEnds = function (v) {
    var d = app.doc, sp = M.specOf(d, d.active.spec) || {};
    d.active.ends = v;
    var moved = null;
    if (C.isFused(v) && !C.isHdpe(sp.mat)) {
      var hd = specsOfType(d, 'HDPE').filter(function (s) { return C.isHdpe(s.mat); })[0];
      if (hd) {
        d.active.spec = hd.id; d.active.matType = 'HDPE'; moved = hd;
        if (hd.sched) d.active.sched = hd.sched;
      }
    }
    var ok = C.schedulesFor(d.active.size, (M.specOf(d, d.active.spec) || {}).mat, v);
    if (ok.length && ok.indexOf(d.active.sched) < 0) d.active.sched = ok[0];
    if (moved) app.setStatus((v === 'EF' ? 'Electrofusion' : 'Butt fusion') + ' is an HDPE joint - spec set to ' + moved.name + ', ' + d.active.sched + '.');
    return moved;
  };

  app.syncTop = function () {
    var d = app.doc;
    var asp = M.specOf(d, d.active.spec);
    var mt = d.active.matType;
    if (!mt || (asp && C.matTypeOf(asp) !== mt)) mt = d.active.matType = asp ? C.matTypeOf(asp) : 'CS';
    var types = C.MAT_TYPES.filter(function (t) { return specsOfType(d, t.v).length || t.v === mt; });
    if ($('selMat')) fill($('selMat'), types.map(function (t) { return { v: t.v, t: t.t }; }), mt);
    var shown = specsOfType(d, mt);
    if (!$('selMat') || !shown.length) shown = d.specs;
    fill($('selSpec'), shown.map(function (s) { return { v: s.id, t: s.name }; }), d.active.spec);
    fill($('selSize'), C.SIZES.map(function (s) { return { v: s.k, t: s.k + '"' }; }), d.active.size);
    var amat = (asp || {}).mat;
    fill($('selSched'), C.schedulesFor(d.active.size, amat, d.active.ends).map(function (s) { return { v: s, t: C.schedOptLabel(s) }; }), d.active.sched);
    fill($('selSize2'), C.SIZES.map(function (s) { return { v: s.k, t: s.k + '"' }; }), d.active.size2);
    fill($('selEnds'), C.ENDS.map(function (e) { return { v: e.v, t: e.t }; }), d.active.ends || 'BW');
    if ($('selGrade')) $('selGrade').value = d.active.ug ? 'ug' : '';
    $('selTheme').value = d.settings.theme;
    $('selSheetInk').value = d.settings.sheetInk;
    $('selPaper').value = d.settings.paper || 'tabloid';
    app.rootEl.setAttribute('data-theme', d.settings.theme);
    UI.syncBar();
  };

  app.syncSettings = function () { UI.refreshActivePane(); };

  function fill(node, opts, value) {
    var cur = value;
    while (node.firstChild) node.removeChild(node.firstChild);
    opts.forEach(function (o) {
      var op = document.createElement('option');
      op.value = o.v; op.textContent = o.t;
      if (String(o.v) === String(cur)) op.selected = true;
      node.appendChild(op);
    });
  }

  /* ---- sample drawing ---- */
  app.loadSample = function () {
    var doc = M.newDoc();
    doc.meta = {
      project: 'PUMP STATION 12 - SUCTION HEADER', client: 'DEMO',
      lineNo: '6"-P-1201-CS150', service: 'CRUDE', drawingNo: 'ISO-1201',
      rev: 'A', date: new Date().toISOString().slice(0, 10),
      drawnBy: 'ISO SKETCH', checkedBy: '', area: 'AREA 200',
      sheetNote: 'Sample spool - every symbol on this sheet is editable.'
    };
    doc.active = { spec: 'CS1', size: '6', sched: '40', size2: '2', kind: 'flangeWn', olet: 'weldolet' };
    var pg = doc.pages[0];
    pg.scale = 100 / 48;

    var at = [0, 0, 0];
    var legs = [['E', 144], ['U', 96], ['N', 120], ['E', 72]];
    var made = [], prevDir = null;
    legs.forEach(function (leg) {
      var d = G.dirByKey(leg[0]).v;
      var pipe = M.makePipe(doc, at, d, leg[1]);
      M.add(pg, pipe); made.push(pipe);
      if (prevDir) {
        var f = M.makeFit(doc, 'elbow90', at, G.mul(prevDir, -1), d);
        M.add(pg, f);
      }
      at = M.pipeEnd(pipe);
      prevDir = d;
    });

    function attach(kind, pipe, t, opts) {
      var e = M.makeFit(doc, kind, M.pointOnPipe(pipe, t), pipe.d);
      e.host = pipe.id; e.t = t; e.size = pipe.size; e.sched = pipe.sched; e.spec = pipe.spec;
      e.rev = (t === 0);
      Object.assign(e, opts || {});
      M.add(pg, e);
      return e;
    }

    attach('flangeWn', made[0], 0);
    attach('gasket', made[0], 0);
    /* A flanged gate valve and its two mating flanges - tied to it, the way
       placing a flanged valve makes them, so they move and go with it. */
    var gv = attach('valveGate', made[2], 0.5, { ends: 'FLG', mated: true });
    attach('flangeWn', made[2], 0.34, { rev: true, mate: gv.id });
    attach('flangeWn', made[2], 0.66, { mate: gv.id });
    attach('redCon', made[3], 0.45, { size2: '4' });
    attach('flangeWn', made[3], 1);

    var olet = M.makeOlet(doc, 'weldolet', made[0].id, 0.62, G.dirByKey('U').v);
    olet.size2 = '2'; olet.sched = '80'; olet.stub = 14; olet.tag = 'BLOWDOWN';
    M.add(pg, olet);

    var olet2 = M.makeOlet(doc, 'threadolet', made[2].id, 0.82, G.dirByKey('E').v);
    olet2.size2 = '3/4'; olet2.sched = '80'; olet2.stub = 10; olet2.tag = 'PI-1201';
    M.add(pg, olet2);

    app.doc = doc;
    app.history = new M.History(80);
    app.selection = {};
    app.syncTop();
    app.fitDrawingToSheet();

    /* callouts, placed after the drawing is centered so they land on the metal */
    var sc = pg.scale, or = pg.origin;
    var w1 = G.toSheet(M.pipeEnd(made[0]), sc, or);
    var c1 = M.makeCallout(doc, 'weld', [w1[0] + 120, w1[1] - 90], w1);
    M.add(pg, c1);
    var m1 = G.toSheet(M.pointOnPipe(made[0], 0.3), sc, or);
    var c2 = M.makeCallout(doc, 'material', [m1[0] - 40, m1[1] + 130], m1);
    c2.text2 = 'A106-B';
    M.add(pg, c2);

    app.snapshot();
    app.rebuildSheets();
    app.fitView();
    UI.props();
    app.setStatus('Sample spool loaded.');
  };

  /* ---- wiring ---- */
  function wire() {
    document.querySelectorAll('#topbar [data-act], #toolrail [data-act]').forEach(function (b) {
      b.addEventListener('click', function () {
        var a = b.getAttribute('data-act');
        if (a === 'new') app.newDoc();
        else if (a === 'open') $('fileInput').click();
        else if (a === 'save') app.saveFile();
        else if (a === 'import') app.importPdf();
        else if (a === 'print') app.print();
        else if (a === 'undo') app.undo();
        else if (a === 'redo') app.redo();
        else if (a === 'fit-view') app.fitView();
        else if (a === 'center') app.recenter();
        else if (a === 'zoom100') app.zoom100();
        else if (a === 'home') UI.start();
        else if (a === 'help') UI.shortcuts();
        else if (a === 'palette') UI.palette();
      });
    });

    document.querySelectorAll('#toolrail .tool[data-tool]').forEach(function (b) {
      b.addEventListener('click', function () {
        var t = b.getAttribute('data-tool');
        app.setTool(t);
        /* The rail button picks the TOOL; what it places is chosen on the
           Components tab. Open it, with the loaded part showing, so the two
           are never out of sight of each other. */
        if (t === 'fit' || t === 'olet' || t === 'sup') UI.showComponents();
      });
    });

    $('fileInput').addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) app.openFile(e.target.files[0]);
      e.target.value = '';
    });
    pdfInput().addEventListener('change', onPdfPicked);

    if ($('selMat')) $('selMat').addEventListener('change', function () {
      app.setActiveMatType(this.value);
      app.syncTop(); UI.refreshPlacementPanes();
    });
    $('selSpec').addEventListener('change', function () {
      app.setActiveSpec(this.value);
      app.syncTop(); UI.refreshPlacementPanes();
    });
    $('selSize').addEventListener('change', function () {
      app.doc.active.size = this.value;
      var smat = (M.specOf(app.doc, app.doc.active.spec) || {}).mat;
      var ok = C.schedulesFor(this.value, smat, app.doc.active.ends);
      if (!ok.some(function (s) { return s === app.doc.active.sched; })) app.doc.active.sched = ok[0];
      app.syncTop(); UI.refreshPlacementPanes();
    });
    $('selSched').addEventListener('change', function () {
      app.doc.active.sched = this.value; UI.refreshPlacementPanes();
    });
    $('selSize2').addEventListener('change', function () {
      app.doc.active.size2 = this.value; UI.refreshPlacementPanes();
    });
    $('selEnds').addEventListener('change', function () {
      app.setActiveEnds(this.value);
      app.syncTop(); UI.refreshPlacementPanes();
    });
    if ($('selGrade')) $('selGrade').addEventListener('change', function () {
      if (this.value === 'ug') app.doc.active.ug = true; else delete app.doc.active.ug;
      app.setStatus(this.value === 'ug' ? 'New pipe is drawn below ground (buried) - dashed, with a grade mark where it meets above-ground pipe.' : 'New pipe is drawn above ground.');
      UI.refreshPlacementPanes();
    });
    $('selTheme').addEventListener('change', function () {
      app.doc.settings.theme = this.value;
      app.rootEl.setAttribute('data-theme', this.value);
      app.snapshot();
    });
    $('selSheetInk').addEventListener('change', function () {
      app.doc.settings.sheetInk = this.value;
      app.refresh(); app.snapshot();
    });
    $('selPaper').addEventListener('change', function () {
      app.doc.settings.paper = this.value;
      app.snapshot();
    });

    /* Offset, beside the length box: a leg given as so far east, north and up.
       Made here rather than in index.html so every host's page gets it. */
    var lw = $('lenWrap');
    if (lw && !$('offsetBtn')) {
      var ob = document.createElement('button');
      ob.id = 'offsetBtn'; ob.className = 'btn sm'; ob.type = 'button'; ob.textContent = 'Offset\u2026';
      ob.title = 'Rolling offset: give the east/west, north/south and up/down offsets and the leg is drawn with its skew triangle  (J)';
      ob.addEventListener('click', function () { app.openOffset(); });
      lw.parentNode.insertBefore(ob, lw.nextSibling);
    }

    /* Units for typed lengths, beside the box: ft-in, m, cm or mm. The same
       setting as Settings > Units - it changes how lengths show on the sheet
       as well as how a bare number in the box is read. */
    if (lw && !$('lenUnit')) {
      var us = document.createElement('select');
      us.id = 'lenUnit'; us.className = 'sm'; us.title = 'Units for lengths: how a plain number is read and how lengths show';
      [['ft-in', 'ft-in'], ['m', 'm'], ['cm', 'cm'], ['mm', 'mm']].forEach(function (o) {
        var op = document.createElement('option'); op.value = o[0]; op.textContent = o[1]; us.appendChild(op);
      });
      us.addEventListener('change', function () { app.setLengthFormat(this.value); this.blur(); app.svg.focus(); });
      lw.appendChild(us);
    }
    app.syncLengthFormat();

    $('lenInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        var r = A.Tools.commitTypedLength(this.value);
        // Only clear it when a leg was drawn. A locked length has to stay on
        // screen, because it is still in force.
        if (r === 'drawn') this.value = '';
      } else if (e.key === 'Escape') {
        A.Tools.finishRun();
        app.svg.focus();
      }
    });

    $('inlineInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || (e.key === 'Tab' && app.editing && app.editing.cell)) { e.preventDefault(); closeEditor(true, true); }
      else if (e.key === 'Escape') { e.preventDefault(); closeEditor(false); }
    });
    $('inlineInput').addEventListener('blur', function () {
      if (app.editing && Date.now() - app.editing.at > 250) closeEditor(true);
    });

    window.addEventListener('resize', function () { app.applyView(); });
    window.addEventListener('afterprint', teardownPrint);
  }

  /* ---- the host API ----
     The host sets window.IsoSketchEmbed before loading these scripts:
       { container, onReady }
     and gets back this object. The host owns loading and saving; Iso Sketch
     touches no storage of its own once embedded. That is what lets the drawing
     inherit whatever lock the host record carries: there is no second copy in
     localStorage for an editor to keep writing to after the record is closed. */
  function buildHostApi() {
    return {
      app: app,

      /* Put a saved document on screen. Null or unreadable starts a blank one. */
      loadDoc: function (json) {
        var d = null;
        if (json) {
          try { d = M.migrate(typeof json === 'string' ? JSON.parse(json) : JSON.parse(JSON.stringify(json))); }
          catch (e) { d = null; }
        }
        app.doc = d || M.newDoc();
        if (app.doc.settings.bomScope == null) app.doc.settings.bomScope = 'doc';
        app.history = new M.History(80);
        app.selection = {};
        app.history.push(app.doc);
        app.syncTop(); app.rebuildSheets(); UI.props(); app.fitView();
        app.closeStart();
        /* A new drawing, as opposed to one opened from a file, gets the
           assistant. Hosts that do not want it pass `noWizard` in the embed
           config. */
        if (!json && !(window.IsoSketchEmbed && window.IsoSketchEmbed.noWizard)) app.openWizard();
        return app.doc;
      },

      /* A plain snapshot, safe for the host to serialise. */
      getDoc: function () { return JSON.parse(JSON.stringify(app.doc)); },

      /* Called, debounced, whenever the drawing changes. */
      onChange: function (fn) { app.onChangeFn = fn; },

      /* Fill in the title block from the record the drawing belongs to. */
      setMeta: function (meta) {
        Object.keys(meta || {}).forEach(function (k) {
          if (meta[k] != null && meta[k] !== '') app.doc.meta[k] = meta[k];
        });
        app.refresh();
        var t = document.querySelector('#side .tab.active');
        if (t && t.getAttribute('data-pane') === 'paneSetup') UI.setup();
      },

      /* An imported print with nothing on it yet is not empty: it is a PDF
         somebody brought in to mark up, and a host that skips saving "empty"
         drawings would throw it away on close. */
      isEmpty: function () {
        return app.doc.pages.every(function (p) { return !p.elements.length && !p.underlay; });
      },

      /* Put a PDF the host already holds under a sheet - the same as Import
         PDF, for a file the host has rather than one the user picks. Takes a
         File, a Blob, or a data:/blob:/http URL. */
      importPdf: function (src, name) {
        function go(blob) {
          var f = blob;
          try { if (!(blob instanceof File)) f = new File([blob], name || 'drawing.pdf', { type: 'application/pdf' }); }
          catch (e) { f = blob; f.name = name || 'drawing.pdf'; }
          return app.importPdfFile(f);
        }
        if (typeof src === 'string') return fetch(src).then(function (r) {
          if (!r.ok) throw new Error('the PDF returned ' + r.status); return r.blob();
        }).then(go);
        return go(src);
      },

      /* The shop's welder stencils, for the weld callout's stencil box.

         SUGGESTIONS AND A CHECK, never a constraint. The properties pane offers
         them and says so when a typed stencil matches none of them, but it
         records whatever was typed: a shop stamps what is on the steel, and if
         that matches nothing on file THAT IS THE FINDING. Refusing the entry
         would lose it, which is worse than recording it and flagging it - the
         same rule the host applies to heat numbers.

         Not persisted with the drawing. The register belongs to the host and it
         changes; a list frozen into a saved drawing would go stale the first
         time somebody qualified. */
      setWelders: function (list) {
        app.welders = (list || []).map(String).filter(Boolean);
      },

      /* The project the drawing belongs to - crew, procedures, heats and
         MTRs, NDE reports, the weld log. See A.Project in bom.js for the
         shape. Offered, checked against and shown; never saved with the
         drawing (it belongs to the host and changes daily).

         Call it AFTER loadDoc. What the log knows about each weld - NDE
         results, accept / reject, report numbers - is copied onto the
         matching bubbles here, the log being the record. If that changes the
         drawing, it is snapshotted and the host's change hook fires, so the
         drawing on file catches up with the log. Returns { welds } moved. */
      setProject: function (p) {
        app.project = A.Project.norm(p);
        var P = app.project;
        if (P) {
          var st = (app.welders || []).slice();
          P.welders.forEach(function (w) { if (st.indexOf(w.stencil) < 0) st.push(w.stencil); });
          app.welders = st;
        }
        var r = P ? A.Project.applyLog(app.doc, P) : { welds: 0 };
        if (r.welds) {
          app.snapshot();
          app.setStatus('Picked up NDE results / status for ' + r.welds + ' weld' + (r.welds === 1 ? '' : 's') + ' from the weld log.');
        }
        app.refresh(); UI.props();
        return r;
      },

      /* The drawing's welds and bolted joints as plain rows, for a host that
         keeps its own weld log and flange log. See A.WeldLog.hostRows. The
         host decides what to create; nothing here writes anywhere. */
      logRows: function () { return A.WeldLog.hostRows(app.doc); },

      /* Number the bolted joints: a flange map for every drawn sheet that has
         flanges and no flange map yet. Returns how many maps were made. The
         sheet on screen stays on screen. */
      makeFlangeMaps: function () {
        var doc = app.doc, made = 0, keep = doc.current;
        doc.pages.slice().forEach(function (src) {
          if (src.map || src.spool || src.pkg || src.index || src.underlay) return;
          if (doc.pages.some(function (p) { return p.map && p.map.of === src.id && p.map.kind === 'flange'; })) return;
          if (!A.Bom.boltedJoints(src).length) return;
          var pg = M.newMapPage(doc, src, 'flange');
          doc.pages.push(pg);
          if (M.syncMap(doc, pg).added) made++; else doc.pages.pop();
        });
        doc.current = keep;
        if (made) { app.snapshot(); app.rebuildSheets(); app.refresh(); }
        return made;
      },

      resize: function () { app.fitView(); },
      print: function () { app.print(); },
      exportCsv: function () { app.exportCsv(); },
      exportSvg: function () { app.exportSvg(); }
    };
  }

  function boot() {
    var cfg = window.IsoSketchEmbed || null;
    app.embed = !!cfg;
    app.chrome = !cfg || !!cfg.standalone;
    app.rootEl = (cfg && cfg.container) || document.body;

    app.svg = $('canvas');
    app.viewport = $('viewport');
    app.sheetHost = $('sheetHost');
    app.overlay = $('overlay');

    var fresh = false;
    if (app.embed) {
      /* The host decides what to open. No localStorage, no sample. */
      app.doc = M.newDoc();
      app.rootEl.querySelectorAll('.only-standalone').forEach(function (n) { n.hidden = true; });
    } else {
      var saved = null;
      /* 'axial.doc.v1' is the pre-rename key. Read it once so a drawing left
         open across the rename is not thrown away. */
      try { saved = localStorage.getItem(STORE) || localStorage.getItem('axial.doc.v1'); }
      catch (e) { /* private mode */ }
      if (saved) {
        try { app.doc = M.migrate(JSON.parse(saved)); } catch (e) { app.doc = null; }
      }
      fresh = !app.doc;
      if (!app.doc) app.doc = M.newDoc();
    }
    if (app.doc.settings.bomScope == null) app.doc.settings.bomScope = 'doc';

    A.UI.init(app);
    A.Tools.init(app);
    wire();

    app.syncTop();
    app.history.push(app.doc);
    UI.tabs();
    app.refresh();
    UI.props();
    app.setTool('select');
    app.fitView();
    app.stepElev(0);

    if (fresh) {
      /* First visit: the start screen, not the sample. The sample is one of
         its choices; a drawing nobody asked for is not a blank sheet. */
      app.setStatus('Pick New drawing to start, or open the sample spool to see one worked up.');
      setTimeout(function () { UI.start(); }, 0);
    }

    window.IsoSketchApp = app;
    A.App = app;
    A.Host = buildHostApi();
    if (cfg && typeof cfg.onReady === 'function') cfg.onReady(A.Host);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window.IsoSketch);
