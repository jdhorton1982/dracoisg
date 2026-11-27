/* ===========================================================================
    The IsoSketch drawing program inside Draco (Piping Drawings module).

    A host, like the web app's web-bridge.js and the desktop's bridge: the
    engine is copied byte for byte by scripts/sync-isosketch.mjs and this file
    is loaded ahead of it. It holds no storage and no sign-in of its own.

    The page runs in a frame on Draco's own site. Draco's Piping Drawings
    screen (app/src/pages/PipingDrawings.tsx) owns opening, saving and
    issuing; it reaches the engine through window.DracoIso once the engine is
    ready, and this file tells it when the drawing changes or the person
    presses Ctrl+S.
   =========================================================================== */
(function () {
  'use strict';
  /* Wear the Draco theme the person picked (lib/theme.ts keeps it in
     localStorage under draco-theme; same site, so it is readable here). */
  function theme() {
    var t = 'glass';
    try { var v = localStorage.getItem('draco-theme'); if (v === 'frost' || v === 'light') t = v; } catch (e) {}
    var c = document.documentElement.classList;
    ['glass', 'frost', 'light'].forEach(function (x) { c.toggle('draco-' + x, x === t); });
    /* The company's colour scheme (lib/brand.ts keeps it under draco-brand). */
    var st = document.documentElement.style, b = null;
    try { b = JSON.parse(localStorage.getItem('draco-brand') || 'null'); } catch (e) {}
    var map = { '--b-header': 'header', '--b-header-2': 'header2', '--b-accent': 'accent', '--b-accent-dark': 'accentDark', '--b-accent-light': 'accentLight' };
    Object.keys(map).forEach(function (v) {
      var val = b && /^#[0-9a-f]{6}$/i.test(b[map[v]] || '') ? b[map[v]] : null;
      if (val) st.setProperty(v, val); else st.removeProperty(v);
    });
  }
  theme();
  window.addEventListener('storage', function (e) { if (e.key === 'draco-theme' || e.key === 'draco-brand') theme(); });

  var parentApi = function () { try { return window.parent && window.parent !== window ? window.parent.dracoIso : null; } catch (e) { return null; } };

  window.DracoIso = { host: null, app: null, theme: theme,
    /* Welds, materials (heat numbers) and flanges on every sheet, from the engine's own register. */
    register: function (doc) { var B = window.IsoSketch && window.IsoSketch.Bom; return B && B.callouts ? B.callouts(doc || window.DracoIso.host.getDoc()) : null; } };
  window.IsoSketchEmbed = {
    container: document.body,
    standalone: false,      // Draco supplies New / Open / Save around the program
    noWizard: false,
    onReady: function (host) {
      window.DracoIso.host = host;
      window.DracoIso.app = window.IsoSketchApp || host.app;
      var app = window.DracoIso.app;
      host.onChange(function () { var p = parentApi(); if (p && p.changed) p.changed(); });
      if (app) app.saveFile = function () { var p = parentApi(); if (p && p.save) p.save(false); };
      document.addEventListener('keydown', function (e) {
        if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
          e.preventDefault(); e.stopPropagation();
          var p = parentApi(); if (p && p.save) p.save(e.shiftKey);
        }
      }, true);
      var p = parentApi(); if (p && p.ready) p.ready(window.DracoIso);
    }
  };
})();
