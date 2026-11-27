/* Iso Sketch - isometric symbol library.

   Every symbol is built in sheet space (hundredths of a paper inch) from the
   projected 3D axes, so a flange face on an east run leans the way it should
   and the same flange on a vertical run leans the other way.

   A symbol returns an array of primitives:
     { p: <svg path data>, f: false|'ink'|'bg', w: 'hair'|'thin'|'med'|'thick' }
     { txt: <string>, at: [x,y], size: n, anchor: 'middle' }
*/
window.IsoSketch = window.IsoSketch || {};
(function (A) {
  'use strict';

  var G = A.Geom, C = A.Catalog;

  /* Symbol half-width on paper, grown gently with nominal size. */
  function symR(sizeKey) {
    var n = C.nps(sizeKey || '2');
    return Math.max(7, Math.min(24, 6 + 2.2 * Math.pow(n, 0.6)));
  }

  /* Screen-space frame for a run direction: along, and the two perpendiculars. */
  function frame(d) {
    var pa = G.perpAxes(d);
    return {
      s: G.norm2(G.proj(d)),          /* unit along the run, on paper */
      u: G.proj(pa[0]),               /* first perpendicular, foreshortened */
      v: G.proj(pa[1]),               /* second perpendicular */
      u3: pa[0], v3: pa[1]
    };
  }

  /* The perpendicular that reads as "vertical" for eccentric reducers and stems. */
  function upPerp(fr) {
    if (Math.abs(fr.u3[2]) > 0.5) return { s: fr.u, i: 0 };
    if (Math.abs(fr.v3[2]) > 0.5) return { s: fr.v, i: 1 };
    return { s: fr.u, i: 0 };
  }

  function L(a, b) { return G.polyPath([a, b]); }
  function P(pts, close) { return G.polyPath(pts, close); }
  function at(c, along, s, perp, u) { return [c[0] + along[0] * s + perp[0] * u, c[1] + along[1] * s + perp[1] * u]; }

  function line(a, b, w) { return { p: L(a, b), f: false, w: w || 'thin' }; }
  function poly(pts, f, w) { return { p: P(pts, true), f: f || false, w: w || 'thin' }; }

  /* Quadratic arc from a to b bulging toward control k. */
  function arc(a, b, k, w) {
    return {
      p: 'M ' + a[0].toFixed(2) + ' ' + a[1].toFixed(2) +
         ' Q ' + k[0].toFixed(2) + ' ' + k[1].toFixed(2) +
         ' ' + b[0].toFixed(2) + ' ' + b[1].toFixed(2),
      f: false, w: w || 'thin'
    };
  }

  function circle(c, r, f, w) {
    return {
      p: 'M ' + (c[0] - r).toFixed(2) + ' ' + c[1].toFixed(2) +
         ' a ' + r + ' ' + r + ' 0 1 0 ' + (2 * r) + ' 0' +
         ' a ' + r + ' ' + r + ' 0 1 0 ' + (-2 * r) + ' 0 Z',
      f: f || false, w: w || 'thin'
    };
  }

  /* The mark at a joint says how it is made, which is the thing a fitter needs
     off the sheet: one tick is a butt weld, a doubled tick is threaded, a tick
     with a shoulder is a socket. Drawn small enough not to crowd a corner. */
  function jointMark(c, d3, r, ends) {
    var fr = frame(d3);
    function across(off, k) {
      return line([c[0] + fr.s[0] * off - fr.u[0] * r * k, c[1] + fr.s[1] * off - fr.u[1] * r * k],
                  [c[0] + fr.s[0] * off + fr.u[0] * r * k, c[1] + fr.s[1] * off + fr.u[1] * r * k], 'med');
    }
    if (ends === 'THD') return [across(-r * 0.28, 0.85), across(r * 0.28, 0.85)];
    if (ends === 'SW')  return [across(0, 0.85), across(r * 0.4, 0.5)];
    /* Two faces, and wider than the pipe - a flange stands proud of it, which is
       what stops this reading as a threaded joint at a glance. */
    if (ends === 'FLG') return [across(-r * 0.22, 1.25), across(r * 0.22, 1.25)];
    /* A grooved coupling: the housing, a short box clamped round the joint. */
    if (ends === 'GRV') return grvHousing(c, fr, r, 0.3, 1.15);
    /* Butt fusion: the bead, a heavy mark proud of the pipe. */
    if (ends === 'BF') return [across(0, 1.05)].map(function (x) { x.w = 'thick'; return x; });
    /* Electrofusion: the coupling sleeve, with its two terminal pins. */
    if (ends === 'EF') {
      var ef = grvHousing(c, fr, r, 0.5, 1.1);
      [-0.28, 0.28].forEach(function (k) { ef.push(line(at(c, fr.s, r * k, fr.u, r * 1.1), at(c, fr.s, r * k, fr.u, r * 1.45), 'med')); });
      return ef;
    }
    /* Push-on: the bell, a U the spigot sits in. */
    if (ends === 'PO') {
      var b = r * 1.05, k2 = r * 0.4;
      return [{ p: P([at(c, fr.s, k2, fr.u, -b), at(c, fr.s, 0, fr.u, -b), at(c, fr.s, 0, fr.u, b), at(c, fr.s, k2, fr.u, b)], false), f: false, w: 'med' }];
    }
    /* Mechanical joint: the bell and the gland bolted to it. */
    if (ends === 'MJ') return [across(0, 1.2), across(-r * 0.32, 0.95), line(at(c, fr.s, 0, fr.u, r * 1.2), at(c, fr.s, -r * 0.32, fr.u, r * 0.95), 'hair'),
                               line(at(c, fr.s, 0, fr.u, -r * 1.2), at(c, fr.s, -r * 0.32, fr.u, -r * 0.95), 'hair')];
    return [across(0, 0.85)];
  }
  /* Box across the pipe: half-length `hl` along the run, half-height `hh`
     across it, both as a fraction of r. */
  function grvHousing(c, fr, r, hl, hh, fill) {
    var a = r * hl, b = r * hh;
    return [{ p: P([at(c, fr.s, -a, fr.u, -b), at(c, fr.s, a, fr.u, -b), at(c, fr.s, a, fr.u, b), at(c, fr.s, -a, fr.u, b)], true),
              f: fill || 'bg', w: 'med' }];
  }

  /* A weld tick: a short mark across the pipe at a leg end. */
  function tick(c, fr, r) {
    return line(at(c, fr.s, 0, fr.u, -r * 0.85), at(c, fr.s, 0, fr.u, r * 0.85), 'med');
  }

  /* ---- flanges ---- */
  function flangeFaces(c, fr, r, gap, both) {
    var out = [];
    var a1 = at(c, fr.s, gap, fr.u, -r), a2 = at(c, fr.s, gap, fr.u, r);
    out.push(line(a1, a2, 'med'));
    if (both) {
      var b1 = at(c, fr.s, -gap, fr.u, -r), b2 = at(c, fr.s, -gap, fr.u, r);
      out.push(line(b1, b2, 'med'));
    }
    return out;
  }

  var SYM = {};

  SYM.flangeWn = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, g = r * 0.34;
    var out = flangeFaces(c, fr, r, g, true);
    /* hub taper from the back face out to the pipe */
    var h = r * 0.45, back = -g - r * 0.55;
    out.push(line(at(c, fr.s, -g, fr.u, r), at(c, fr.s, back, fr.u, h), 'thin'));
    out.push(line(at(c, fr.s, -g, fr.u, -r), at(c, fr.s, back, fr.u, -h), 'thin'));
    return out;
  };

  SYM.flangeSo = function (ctx) {
    return flangeFaces(ctx.c, ctx.fr, ctx.r, ctx.r * 0.3, true);
  };

  SYM.flangeThd = function (ctx) {
    var out = flangeFaces(ctx.c, ctx.fr, ctx.r, ctx.r * 0.3, true);
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    out.push(line(at(c, fr.s, -r * 0.55, fr.u, r * 0.5), at(c, fr.s, -r * 0.55, fr.u, -r * 0.5), 'hair'));
    return out;
  };

  SYM.flangeBl = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, g = r * 0.3;
    var out = flangeFaces(c, fr, r, g, true);
    out.push(poly([
      at(c, fr.s, g, fr.u, -r * 0.9), at(c, fr.s, g + r * 0.5, fr.u, -r * 0.9),
      at(c, fr.s, g + r * 0.5, fr.u, r * 0.9), at(c, fr.s, g, fr.u, r * 0.9)
    ], 'ink', 'thin'));
    return out;
  };

  SYM.orificeFl = function (ctx) {
    var out = SYM.flangeSo(ctx);
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    out.push(line(at(c, fr.s, 0, fr.u, -r * 1.35), at(c, fr.s, 0, fr.u, r * 1.35), 'thick'));
    return out;
  };

  SYM.gasket = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    return [line(at(c, fr.s, 0, fr.u, -r), at(c, fr.s, 0, fr.u, r), 'thick')];
  };
  /* A ring joint: the gasket line with the ring's section, a small diamond,
     at each side where the ring sits in its groove. */
  SYM.gasketRing = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, k = r * 0.16, out = SYM.gasket(ctx);
    [-0.7, 0.7].forEach(function (m) {
      out.push(poly([at(c, fr.s, -k, fr.u, r * m), at(c, fr.s, 0, fr.u, r * m - k), at(c, fr.s, k, fr.u, r * m), at(c, fr.s, 0, fr.u, r * m + k)], 'ink', 'thin'));
    });
    return out;
  };
  /* An insulating kit: the gasket line with a bar across it either side -
     the sleeves and washers that break the joint electrically. */
  SYM.insKit = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, out = SYM.gasket(ctx);
    out.push(line(at(c, fr.s, -r * 0.18, fr.u, r * 1.25), at(c, fr.s, r * 0.18, fr.u, r * 1.25), 'med'));
    out.push(line(at(c, fr.s, -r * 0.18, fr.u, -r * 1.25), at(c, fr.s, r * 0.18, fr.u, -r * 1.25), 'med'));
    return out;
  };

  SYM.specBlind = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    var a = at(c, fr.s, 0, fr.u, r * 1.5), b = at(c, fr.s, 0, fr.u, -r * 1.5);
    return [
      line(at(c, fr.s, 0, fr.u, -r), at(c, fr.s, 0, fr.u, r), 'med'),
      line(a, b, 'hair'),
      circle(a, r * 0.45, 'ink', 'thin'),
      circle(b, r * 0.45, false, 'thin')
    ];
  };

  SYM.boltSet = function () { return []; };

  /* ---- inline fittings ---- */
  SYM.coupling = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, g = r * 0.32;
    return [
      line(at(c, fr.s, g, fr.u, -r * 0.8), at(c, fr.s, g, fr.u, r * 0.8), 'med'),
      line(at(c, fr.s, -g, fr.u, -r * 0.8), at(c, fr.s, -g, fr.u, r * 0.8), 'med')
    ];
  };

  SYM.nipple = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, g = r * 0.8;
    return [
      line(at(c, fr.s, g, fr.u, -r * 0.7), at(c, fr.s, g, fr.u, r * 0.7), 'med'),
      line(at(c, fr.s, -g, fr.u, -r * 0.7), at(c, fr.s, -g, fr.u, r * 0.7), 'med')
    ];
  };

  SYM.union = function (ctx) {
    var out = SYM.coupling(ctx);
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    out.push(line(at(c, fr.s, 0, fr.u, -r), at(c, fr.s, 0, fr.u, r), 'thick'));
    return out;
  };

  SYM.capBw = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    var a = at(c, fr.s, 0, fr.u, -r), b = at(c, fr.s, 0, fr.u, r);
    return [
      line(a, b, 'med'),
      arc(a, b, at(c, fr.s, r * 2.2, fr.u, 0), 'med')
    ];
  };

  function reducer(ctx, ecc) {
    var fr = ctx.fr, c = ctx.c;
    /* Symbol radii are deliberately compressed so a 24" line does not swamp the
       sheet, but a reducer has to *read* as a reducer. Take the step from the
       real outside diameters instead. */
    var r1 = ctx.r, ratio = ctx.odRatio || (ctx.r2 / ctx.r) || 0.6;
    if (ratio > 1) { r1 = ctx.r2; ratio = 1 / ratio; }
    var r2 = r1 * Math.max(0.32, Math.min(0.88, ratio));
    var half = Math.max(r1 * 1.5, 12);
    var off = [0, 0];
    if (ecc) {
      var up = upPerp(fr);
      off = [up.s[0] * -(r1 - r2), up.s[1] * -(r1 - r2)];
    }
    var A1 = at(c, fr.s, -half, fr.u, -r1), A2 = at(c, fr.s, -half, fr.u, r1);
    var B1 = at(c, fr.s, half, fr.u, -r2), B2 = at(c, fr.s, half, fr.u, r2);
    B1 = [B1[0] + off[0], B1[1] + off[1]];
    B2 = [B2[0] + off[0], B2[1] + off[1]];
    return [
      line(A1, A2, 'med'), line(B1, B2, 'med'),
      line(A1, B1, 'thin'), line(A2, B2, 'thin')
    ];
  }

  SYM.redCon = function (ctx) { return reducer(ctx, false); };
  SYM.redEcc = function (ctx) { return reducer(ctx, true); };
  SYM.swage = function (ctx) { return reducer(ctx, false); };

  SYM.halfCoup = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    return [
      line(at(c, fr.s, -r * 0.3, fr.u, -r * 0.8), at(c, fr.s, -r * 0.3, fr.u, r * 0.8), 'med'),
      line(at(c, fr.s, r * 0.5, fr.u, -r * 0.8), at(c, fr.s, r * 0.5, fr.u, r * 0.8), 'med'),
      line(at(c, fr.s, -r * 0.3, fr.u, r * 0.8), at(c, fr.s, r * 0.5, fr.u, r * 0.8), 'thin'),
      line(at(c, fr.s, -r * 0.3, fr.u, -r * 0.8), at(c, fr.s, r * 0.5, fr.u, -r * 0.8), 'thin')
    ];
  };

  /* A bushing is a reducer that lives inside the fitting it screws into, so it
     is drawn short and stepped rather than as a long cone. */
  SYM.bushing = function (ctx) {
    var fr = ctx.fr, c = ctx.c;
    var r1 = ctx.r, ratio = ctx.odRatio || 0.6;
    if (ratio > 1) { r1 = ctx.r2; ratio = 1 / ratio; }
    var r2 = r1 * Math.max(0.35, Math.min(0.85, ratio));
    var half = r1 * 0.85;
    return [
      line(at(c, fr.s, -half, fr.u, -r1), at(c, fr.s, -half, fr.u, r1), 'med'),
      line(at(c, fr.s, half, fr.u, -r2), at(c, fr.s, half, fr.u, r2), 'med'),
      line(at(c, fr.s, -half, fr.u, r1), at(c, fr.s, half, fr.u, r2), 'thin'),
      line(at(c, fr.s, -half, fr.u, -r1), at(c, fr.s, half, fr.u, -r2), 'thin')
    ];
  };

  SYM.plug = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    return [
      line(at(c, fr.s, 0, fr.u, -r), at(c, fr.s, 0, fr.u, r), 'med'),
      poly([at(c, fr.s, 0, fr.u, -r * 0.7), at(c, fr.s, r * 0.9, fr.u, -r * 0.45),
            at(c, fr.s, r * 0.9, fr.u, r * 0.45), at(c, fr.s, 0, fr.u, r * 0.7)], 'ink', 'thin')
    ];
  };

  /* A reducing insert lives inside the socket it reduces, so it is drawn as a
     face with a step in it rather than as a cone standing proud of the pipe. */
  SYM.redInsert = function (ctx) {
    var fr = ctx.fr, c = ctx.c;
    var r1 = ctx.r, ratio = ctx.odRatio || 0.6;
    if (ratio > 1) { r1 = ctx.r2; ratio = 1 / ratio; }
    var r2 = r1 * Math.max(0.35, Math.min(0.85, ratio));
    var g = r1 * 0.42;
    return [
      line(at(c, fr.s, -g, fr.u, -r1), at(c, fr.s, -g, fr.u, r1), 'med'),
      line(at(c, fr.s, g, fr.u, -r2), at(c, fr.s, g, fr.u, r2), 'med'),
      line(at(c, fr.s, -g, fr.u, r1), at(c, fr.s, g, fr.u, r2), 'thin'),
      line(at(c, fr.s, -g, fr.u, -r1), at(c, fr.s, g, fr.u, -r2), 'thin'),
      line(at(c, fr.s, g, fr.u, r2), at(c, fr.s, g + r1 * 0.5, fr.u, r2), 'hair'),
      line(at(c, fr.s, g, fr.u, -r2), at(c, fr.s, g + r1 * 0.5, fr.u, -r2), 'hair')
    ];
  };

  /* Male one end, female the other - the whole point of a street elbow - so the
     two legs deliberately do not carry the same mark. */
  SYM.streetElbow = function (ctx) {
    var c = ctx.c, r = ctx.r, ld = legDirs(ctx);
    if (!ld[1]) return [tick(c, ctx.fr, r)];
    var e = r * 1.5;
    var a = [c[0] + ld[0][0] * e, c[1] + ld[0][1] * e];
    var b = [c[0] + ld[1][0] * e, c[1] + ld[1][1] * e];
    var out = [arc(a, b, c, 'thin')];
    out.push(tickAt(a, ctx.d, r, ctx.ends));            /* female */
    var fr2 = frame(ctx.d2);                            /* male: tick plus a spigot */
    out.push(line([b[0] - fr2.u[0] * r * 0.85, b[1] - fr2.u[1] * r * 0.85],
                  [b[0] + fr2.u[0] * r * 0.85, b[1] + fr2.u[1] * r * 0.85], 'med'));
    out.push(line(b, [b[0] + ld[1][0] * r * 0.7, b[1] + ld[1][1] * r * 0.7], 'thin'));
    return out;
  };

  SYM.hexNipple = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, g = r * 0.62;
    var out = [
      poly([at(c, fr.s, -g, fr.u, -r * 0.5), at(c, fr.s, -g * 0.4, fr.u, -r * 0.85),
            at(c, fr.s, g * 0.4, fr.u, -r * 0.85), at(c, fr.s, g, fr.u, -r * 0.5),
            at(c, fr.s, g, fr.u, r * 0.5), at(c, fr.s, g * 0.4, fr.u, r * 0.85),
            at(c, fr.s, -g * 0.4, fr.u, r * 0.85), at(c, fr.s, -g, fr.u, r * 0.5)], false, 'med')
    ];
    [-1, 1].forEach(function (sgn) {
      var q = at(c, fr.s, sgn * (g + r * 0.45), fr.u, 0);
      out.push(line([q[0] - fr.u[0] * r * 0.7, q[1] - fr.u[1] * r * 0.7],
                    [q[0] + fr.u[0] * r * 0.7, q[1] + fr.u[1] * r * 0.7], 'hair'));
    });
    return out;
  };

  /* ---- grooved ----
     Rigid: the housing. Flexible: the housing split down the middle, which
     is the gap the joint flexes on. Reducing: a stepped housing. Flange
     adapter: the housing against a flange face. */
  SYM.grvCoupRigid = function (ctx) { return grvHousing(ctx.c, ctx.fr, ctx.r, 0.32, 1.15); };
  SYM.grvCoupFlex = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    return grvHousing(c, fr, r, 0.32, 1.15).concat([line(at(c, fr.s, 0, fr.u, -r * 1.15), at(c, fr.s, 0, fr.u, r * 1.15), 'thin'),
      line(at(c, fr.s, -r * 0.55, fr.u, -r * 0.5), at(c, fr.s, -r * 0.55, fr.u, r * 0.5), 'hair'),
      line(at(c, fr.s, r * 0.55, fr.u, -r * 0.5), at(c, fr.s, r * 0.55, fr.u, r * 0.5), 'hair')]);
  };
  SYM.grvRedCoup = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, r2 = r * Math.max(0.45, Math.min(1, ctx.odRatio || 0.7));
    return [poly([at(c, fr.s, -r * 0.32, fr.u, -r * 1.15), at(c, fr.s, 0, fr.u, -r * 1.15), at(c, fr.s, 0, fr.u, -r2 * 1.15),
                  at(c, fr.s, r * 0.32, fr.u, -r2 * 1.15), at(c, fr.s, r * 0.32, fr.u, r2 * 1.15), at(c, fr.s, 0, fr.u, r2 * 1.15),
                  at(c, fr.s, 0, fr.u, r * 1.15), at(c, fr.s, -r * 0.32, fr.u, r * 1.15)], 'bg', 'med')];
  };
  SYM.grvFlgAdapter = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    return grvHousing(at(c, fr.s, -r * 0.2, fr.u, 0), fr, r, 0.3, 1.15)
      .concat([line(at(c, fr.s, r * 0.25, fr.u, -r * 1.3), at(c, fr.s, r * 0.25, fr.u, r * 1.3), 'med')]);
  };
  /* A mechanical tee clamps round the run: a strap across it and the outlet. */
  function mechTee(ctx, thd) {
    var b = oletBase(ctx), s = oletStub(ctx, b), c = ctx.c, w = b.rBr * 1.3;
    var out = [poly([[c[0] - b.side[0] * w - b.bv[0] * ctx.r * 0.9, c[1] - b.side[1] * w - b.bv[1] * ctx.r * 0.9],
                     [c[0] + b.side[0] * w - b.bv[0] * ctx.r * 0.9, c[1] + b.side[1] * w - b.bv[1] * ctx.r * 0.9],
                     [c[0] + b.side[0] * w + b.bv[0] * b.padH, c[1] + b.side[1] * w + b.bv[1] * b.padH],
                     [c[0] - b.side[0] * w + b.bv[0] * b.padH, c[1] - b.side[1] * w + b.bv[1] * b.padH]], 'bg', 'med')];
    out.push(line([c[0] + b.bv[0] * b.padH, c[1] + b.bv[1] * b.padH], s.tip, 'pipe'));
    out = out.concat(jointMark(s.tip, ctx.d, b.rBr, thd ? 'THD' : 'GRV'));
    return out;
  }
  SYM.grvMechTee = function (ctx) { return mechTee(ctx, false); };
  SYM.grvMechTeeThd = function (ctx) { return mechTee(ctx, true); };

  /* ---- expansion joints ----
     Bellows: convolutions either side of the run, between two end rings.
     Tied: tie rods outside them. Universal: two bellows on a centre spool,
     tied. Hinged and gimbal: hinge plates. Rubber: the sphere. Slip: one pipe
     sliding in a body. Grooved: couplings on a short spool. */
  function bellows(c, fr, r, half, n) {
    var out = [], hi = r * 1.15, lo = r * 0.8;
    [-1, 1].forEach(function (side) {
      var pts = [];
      for (var i = 0; i <= n * 2; i++) {
        var s0 = -half + (2 * half) * i / (n * 2);
        pts.push(at(c, fr.s, s0, fr.u, side * (i % 2 ? hi : lo)));
      }
      out.push({ p: P(pts, false), f: false, w: 'thin' });
    });
    out.push(line(at(c, fr.s, -half, fr.u, -r * 1.1), at(c, fr.s, -half, fr.u, r * 1.1), 'med'));
    out.push(line(at(c, fr.s, half, fr.u, -r * 1.1), at(c, fr.s, half, fr.u, r * 1.1), 'med'));
    return out;
  }
  function tieRods(c, fr, r, half) {
    var out = [];
    [-1, 1].forEach(function (side) {
      var y = side * r * 1.55;
      out.push(line(at(c, fr.s, -half - r * 0.35, fr.u, y), at(c, fr.s, half + r * 0.35, fr.u, y), 'thin'));
      [-1, 1].forEach(function (e) {
        out.push(line(at(c, fr.s, e * half, fr.u, side * r * 1.1), at(c, fr.s, e * half, fr.u, y), 'thin'));
        out.push(circle(at(c, fr.s, e * (half + r * 0.2), fr.u, y), r * 0.12, 'ink', 'hair'));
      });
    });
    return out;
  }
  function ejHalf(ctx) { return ctx.r * 1.2; }
  SYM.expBellows = function (ctx) { return bellows(ctx.c, ctx.fr, ctx.r, ejHalf(ctx), 4); };
  SYM.expTied = function (ctx) {
    var h = ejHalf(ctx);
    return bellows(ctx.c, ctx.fr, ctx.r, h, 4).concat(tieRods(ctx.c, ctx.fr, ctx.r, h));
  };
  SYM.expUniversal = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, h = r * 0.7, off = r * 1.25;
    var out = bellows(at(c, fr.s, -off, fr.u, 0), fr, r, h, 3).concat(bellows(at(c, fr.s, off, fr.u, 0), fr, r, h, 3));
    out.push(line(at(c, fr.s, -off + h, fr.u, -r * 0.8), at(c, fr.s, off - h, fr.u, -r * 0.8), 'thin'));
    out.push(line(at(c, fr.s, -off + h, fr.u, r * 0.8), at(c, fr.s, off - h, fr.u, r * 0.8), 'thin'));
    return out.concat(tieRods(c, fr, r, off + h));
  };
  function hingePlates(c, fr, r, half, both) {
    var out = [];
    (both ? [-1, 1] : [1]).forEach(function (side) {
      var y0 = side * r * 1.1, y1 = side * r * 1.75;
      out.push(poly([at(c, fr.s, -half - r * 0.3, fr.u, y0), at(c, fr.s, 0, fr.u, y1), at(c, fr.s, half + r * 0.3, fr.u, y0)], false, 'thin'));
      out.push(circle(at(c, fr.s, 0, fr.u, y1), r * 0.16, 'bg', 'thin'));
    });
    return out;
  }
  SYM.expHinged = function (ctx) { var h = ejHalf(ctx); return bellows(ctx.c, ctx.fr, ctx.r, h, 4).concat(hingePlates(ctx.c, ctx.fr, ctx.r, h, true)); };
  SYM.expGimbal = function (ctx) {
    var h = ejHalf(ctx), out = bellows(ctx.c, ctx.fr, ctx.r, h, 4).concat(hingePlates(ctx.c, ctx.fr, ctx.r, h, true));
    out.push(circle(ctx.c, ctx.r * 1.9, false, 'hair'));
    return out;
  };
  SYM.expRubber = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, h = r * 0.9;
    var a1 = at(c, fr.s, -h, fr.u, -r * 0.9), b1 = at(c, fr.s, h, fr.u, -r * 0.9);
    var a2 = at(c, fr.s, -h, fr.u, r * 0.9), b2 = at(c, fr.s, h, fr.u, r * 0.9);
    return [arc(a1, b1, at(c, fr.s, 0, fr.u, -r * 2.0), 'med'), arc(a2, b2, at(c, fr.s, 0, fr.u, r * 2.0), 'med'),
            line(at(c, fr.s, -h, fr.u, -r * 1.25), at(c, fr.s, -h, fr.u, r * 1.25), 'med'),
            line(at(c, fr.s, h, fr.u, -r * 1.25), at(c, fr.s, h, fr.u, r * 1.25), 'med')];
  };
  SYM.expSlip = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, h = r * 1.4;
    return [poly([at(c, fr.s, -h, fr.u, -r * 1.2), at(c, fr.s, r * 0.3, fr.u, -r * 1.2), at(c, fr.s, r * 0.3, fr.u, r * 1.2), at(c, fr.s, -h, fr.u, r * 1.2)], 'bg', 'med'),
            line(at(c, fr.s, -r * 0.2, fr.u, -r * 0.75), at(c, fr.s, h, fr.u, -r * 0.75), 'thin'),
            line(at(c, fr.s, -r * 0.2, fr.u, r * 0.75), at(c, fr.s, h, fr.u, r * 0.75), 'thin'),
            line(at(c, fr.s, -r * 0.2, fr.u, -r * 0.75), at(c, fr.s, -r * 0.2, fr.u, r * 0.75), 'hair'),
            line(at(c, fr.s, h, fr.u, -r * 0.75), at(c, fr.s, h, fr.u, r * 0.75), 'thin')];
  };
  SYM.expGrooved = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, h = r * 1.4, out = [];
    out.push(line(at(c, fr.s, -h, fr.u, -r * 0.75), at(c, fr.s, h, fr.u, -r * 0.75), 'thin'));
    out.push(line(at(c, fr.s, -h, fr.u, r * 0.75), at(c, fr.s, h, fr.u, r * 0.75), 'thin'));
    [-h, -h / 3, h / 3, h].forEach(function (s0) { out = out.concat(grvHousing(at(c, fr.s, s0, fr.u, 0), fr, r, 0.22, 1.1)); });
    return out;
  };

  /* ---- lap joint, stub end ---- */
  SYM.flangeLj = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, out = flangeFaces(c, fr, r, r * 0.3, true);
    out.push(line(at(c, fr.s, r * 0.42, fr.u, -r * 0.7), at(c, fr.s, r * 0.42, fr.u, r * 0.7), 'thin'));   /* the stub's lap */
    return out;
  };
  SYM.stubEnd = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    return [line(at(c, fr.s, r * 0.3, fr.u, -r * 0.8), at(c, fr.s, r * 0.3, fr.u, r * 0.8), 'med'),
            line(at(c, fr.s, -r * 0.6, fr.u, -r * 0.6), at(c, fr.s, -r * 0.6, fr.u, r * 0.6), 'med')];
  };

  /* ---- specialty ---- */
  SYM.strainerY = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, up = upPerp(fr).s;
    var tip = [c[0] + fr.s[0] * r * 0.9 - up[0] * r * 1.7, c[1] + fr.s[1] * r * 0.9 - up[1] * r * 1.7];
    var side = [-up[0] * 0 + fr.s[0], fr.s[1]];
    return [line(at(c, fr.s, -r * 1.0, fr.u, -r * 0.9), at(c, fr.s, -r * 1.0, fr.u, r * 0.9), 'med'),
            line(at(c, fr.s, r * 1.0, fr.u, -r * 0.9), at(c, fr.s, r * 1.0, fr.u, r * 0.9), 'med'),
            line(c, tip, 'thick'),
            line([tip[0] - side[0] * r * 0.45, tip[1] - side[1] * r * 0.45], [tip[0] + side[0] * r * 0.45, tip[1] + side[1] * r * 0.45], 'med')];
  };
  SYM.strainerBasket = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, up = upPerp(fr).s, w = r * 0.8, d = r * 2.2;
    function q(a, b) { return [c[0] + fr.s[0] * a - up[0] * b, c[1] + fr.s[1] * a - up[1] * b]; }
    return [poly([q(-w, -r * 0.4), q(w, -r * 0.4), q(w, d), q(-w, d)], 'bg', 'med'),
            line(q(-w * 1.25, -r * 0.4), q(w * 1.25, -r * 0.4), 'thick'),
            line(q(-w * 0.6, d * 0.45), q(w * 0.6, d * 0.45), 'hair')];
  };
  SYM.strainerTemp = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    return [poly([at(c, fr.s, -r * 0.15, fr.u, -r * 0.9), at(c, fr.s, r * 1.3, fr.u, 0), at(c, fr.s, -r * 0.15, fr.u, r * 0.9)], false, 'thin'),
            line(at(c, fr.s, -r * 0.15, fr.u, -r * 1.2), at(c, fr.s, -r * 0.15, fr.u, r * 1.2), 'thick')];
  };
  SYM.trapSteam = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    return [circle(c, r * 0.95, 'bg', 'med'),
            line(at(c, fr.s, -r * 0.6, fr.u, -r * 0.6), at(c, fr.s, r * 0.6, fr.u, r * 0.6), 'thin'),
            line(at(c, fr.s, -r * 0.6, fr.u, r * 0.6), at(c, fr.s, r * 0.6, fr.u, -r * 0.6), 'thin')];
  };
  SYM.insJoint = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, h = r * 1.3;
    return [poly([at(c, fr.s, -h, fr.u, -r * 1.0), at(c, fr.s, h, fr.u, -r * 1.0), at(c, fr.s, h, fr.u, r * 1.0), at(c, fr.s, -h, fr.u, r * 1.0)], 'bg', 'med'),
            poly([at(c, fr.s, -r * 0.18, fr.u, -r * 1.25), at(c, fr.s, r * 0.18, fr.u, -r * 1.25), at(c, fr.s, r * 0.18, fr.u, r * 1.25), at(c, fr.s, -r * 0.18, fr.u, r * 1.25)], 'ink', 'thin')];
  };
  SYM.valveDbb = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, h = r * 0.8;
    var out = bowtie({ fr: fr, c: at(c, fr.s, -h, fr.u, 0), r: r * 0.8 }, h * 0.9).concat(bowtie({ fr: fr, c: at(c, fr.s, h, fr.u, 0), r: r * 0.8 }, h * 0.9));
    var up = upPerp(fr).s, t = [c[0] + up[0] * r * 1.8, c[1] + up[1] * r * 1.8];
    out.push(line(c, t, 'thin'));
    out.push(line([t[0] - fr.s[0] * r * 0.4, t[1] - fr.s[1] * r * 0.4], [t[0] + fr.s[0] * r * 0.4, t[1] + fr.s[1] * r * 0.4], 'med'));
    return out;
  };
  SYM.hotTap = function (ctx) {
    var b = oletBase(ctx), s = oletStub(ctx, b), c = ctx.c, w = Math.max(b.rBr * 2.4, ctx.r * 1.4), rr = ctx.r * 1.0;
    var out = [poly([[c[0] - b.side[0] * w - b.bv[0] * rr, c[1] - b.side[1] * w - b.bv[1] * rr], [c[0] + b.side[0] * w - b.bv[0] * rr, c[1] + b.side[1] * w - b.bv[1] * rr],
                     [c[0] + b.side[0] * w + b.bv[0] * rr, c[1] + b.side[1] * w + b.bv[1] * rr], [c[0] - b.side[0] * w + b.bv[0] * rr, c[1] - b.side[1] * w + b.bv[1] * rr]], 'bg', 'med')];
    out.push(line([c[0] + b.bv[0] * rr, c[1] + b.bv[1] * rr], s.tip, 'pipe'));
    return out.concat(jointMark(s.tip, ctx.d, b.rBr, 'FLG'));
  };

  /* ---- pigging ----
     A closure is drawn at the end of the barrel: the weld end, the body, the
     door face, and what opens it. */
  function closureBody(ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, L = r * 1.1;
    return { L: L, parts: [
      poly([at(c, fr.s, 0, fr.u, -r * 1.05), at(c, fr.s, L, fr.u, -r * 1.05), at(c, fr.s, L, fr.u, r * 1.05), at(c, fr.s, 0, fr.u, r * 1.05)], 'bg', 'med'),
      line(at(c, fr.s, L + r * 0.18, fr.u, -r * 1.35), at(c, fr.s, L + r * 0.18, fr.u, r * 1.35), 'thick')
    ] };
  }
  SYM.closureHinged = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, b = closureBody(ctx);
    var hp = at(c, fr.s, b.L + r * 0.18, fr.u, r * 1.6);
    return b.parts.concat([circle(hp, r * 0.2, 'bg', 'thin'), line(hp, at(c, fr.s, b.L + r * 0.9, fr.u, r * 1.6), 'med')]);
  };
  SYM.closureThreaded = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, b = closureBody(ctx), out = b.parts;
    for (var i = 1; i <= 4; i++) out.push(line(at(c, fr.s, b.L * i / 5 - r * 0.12, fr.u, -r * 1.05), at(c, fr.s, b.L * i / 5 + r * 0.12, fr.u, r * 1.05), 'hair'));
    return out;
  };
  SYM.closureYoke = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, b = closureBody(ctx), x = b.L + r * 0.18;
    return b.parts.concat([
      line(at(c, fr.s, x, fr.u, -r * 1.35), at(c, fr.s, x + r * 0.7, fr.u, -r * 1.35), 'med'),
      line(at(c, fr.s, x, fr.u, r * 1.35), at(c, fr.s, x + r * 0.7, fr.u, r * 1.35), 'med'),
      line(at(c, fr.s, x + r * 0.7, fr.u, -r * 1.35), at(c, fr.s, x + r * 0.7, fr.u, r * 1.35), 'thick'),
      line(at(c, fr.s, x, fr.u, 0), at(c, fr.s, x + r * 1.1, fr.u, 0), 'thin')]);
  };
  SYM.closureClamp = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, b = closureBody(ctx), x = b.L + r * 0.18;
    return b.parts.concat([poly([at(c, fr.s, x - r * 0.35, fr.u, -r * 1.5), at(c, fr.s, x + r * 0.35, fr.u, -r * 1.5),
                                 at(c, fr.s, x + r * 0.35, fr.u, r * 1.5), at(c, fr.s, x - r * 0.35, fr.u, r * 1.5)], false, 'med'),
                            line(at(c, fr.s, x, fr.u, -r * 1.5), at(c, fr.s, x, fr.u, -r * 1.9), 'thin')]);
  };
  /* A barred tee: the tee, with bars across the mouth of the branch. */
  SYM.barredTee = function (ctx) {
    var out = SYM.tee(ctx);
    if (ctx.d2) {
      var c = ctx.c, r = ctx.r, bv = G.norm2(G.proj(ctx.d2)), sv = G.norm2(G.proj(ctx.d));
      [0.35, 0.65].forEach(function (k) {
        var q = [c[0] + bv[0] * r * k, c[1] + bv[1] * r * k];
        out.push(line([q[0] - sv[0] * r * 0.7, q[1] - sv[1] * r * 0.7], [q[0] + sv[0] * r * 0.7, q[1] + sv[1] * r * 0.7], 'med'));
      });
    }
    return out;
  };
  SYM.pigSignal = function (ctx) {
    var out = instStub(ctx), bv = G.norm2(G.proj(ctx.d)), side = frame(ctx.runDir || [1, 0, 0]).s, c = ctx.c, r = ctx.r;
    /* the flag that trips as the pig goes by */
    var t = [c[0] + bv[0] * r * 0.9, c[1] + bv[1] * r * 0.9];
    out.push(poly([t, [t[0] + side[0] * r * 0.9 + bv[0] * r * 0.4, t[1] + side[1] * r * 0.9 + bv[1] * r * 0.4],
                   [t[0] + bv[0] * r * 0.8, t[1] + bv[1] * r * 0.8]], 'ink', 'thin'));
    return out;
  };

  /* ---- valves ---- */
  function bowtie(ctx, halfIn) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    var half = halfIn || r * 1.15;
    return [
      poly([at(c, fr.s, -half, fr.u, -r), at(c, fr.s, -half, fr.u, r), c], false, 'med'),
      poly([at(c, fr.s, half, fr.u, -r), at(c, fr.s, half, fr.u, r), c], false, 'med')
    ];
  }

  function stem(ctx, wheel) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    /* Stated wins. Without one the drawing still has to point the handwheel
       somewhere, so it falls back to the old guess - up, or east on a riser -
       which is a default rather than a claim. */
    var s3 = ctx.stem || (Math.abs(ctx.d[2]) > 0.5 ? [1, 0, 0] : [0, 0, 1]);
    var sv = G.proj(s3);
    var tip = [c[0] + sv[0] * r * 2.1, c[1] + sv[1] * r * 2.1];
    var out = [line(c, tip, 'thin')];
    if (wheel) {
      var w3 = G.cross(s3, ctx.d);
      var wv = G.norm2(G.proj(w3));
      out.push(line([tip[0] - wv[0] * r * 0.95, tip[1] - wv[1] * r * 0.95],
                    [tip[0] + wv[0] * r * 0.95, tip[1] + wv[1] * r * 0.95], 'med'));
    }
    return out;
  }

  SYM.valveGate = function (ctx) { return bowtie(ctx).concat(stem(ctx, true)); };

  SYM.valveGlobe = function (ctx) {
    return bowtie(ctx).concat([circle(ctx.c, ctx.r * 0.5, false, 'med')]).concat(stem(ctx, true));
  };

  SYM.valveBall = function (ctx) {
    return bowtie(ctx).concat([circle(ctx.c, ctx.r * 0.55, false, 'med')]).concat(stem(ctx, false))
      .concat(lever(ctx));
  };

  SYM.valvePlug = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    return bowtie(ctx).concat([
      poly([at(c, fr.s, -r * 0.35, fr.u, -r * 0.5), at(c, fr.s, r * 0.35, fr.u, -r * 0.5),
            at(c, fr.s, r * 0.35, fr.u, r * 0.5), at(c, fr.s, -r * 0.35, fr.u, r * 0.5)], 'ink', 'thin')
    ]).concat(stem(ctx, false)).concat(lever(ctx));
  };

  function lever(ctx) {
    var c = ctx.c, r = ctx.r;
    /* The lever sits on the stem, wherever the stem was turned to. */
    var s3 = ctx.stem || (Math.abs(ctx.d[2]) > 0.5 ? [1, 0, 0] : [0, 0, 1]);
    var sv = G.proj(s3);
    var tip = [c[0] + sv[0] * r * 2.1, c[1] + sv[1] * r * 2.1];
    var av = G.norm2(G.proj(ctx.d));
    return [line([tip[0] - av[0] * r * 1.2, tip[1] - av[1] * r * 1.2],
                 [tip[0] + av[0] * r * 1.2, tip[1] + av[1] * r * 1.2], 'med')];
  }

  SYM.valveCheck = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    var out = bowtie(ctx);
    out.push(line(at(c, fr.s, r * 0.55, fr.u, -r * 0.75), at(c, fr.s, -r * 0.15, fr.u, r * 0.75), 'med'));
    return out;
  };

  SYM.valveBfly = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    return bowtie(ctx).concat([
      line(at(c, fr.s, -r * 0.35, fr.u, -r * 0.8), at(c, fr.s, r * 0.35, fr.u, r * 0.8), 'med')
    ]).concat(stem(ctx, false)).concat(lever(ctx));
  };

  SYM.valveNeedle = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    return bowtie(ctx, r * 0.95).concat([
      poly([at(c, fr.s, -r * 0.9, fr.u, 0), at(c, fr.s, r * 0.2, fr.u, -r * 0.35),
            at(c, fr.s, r * 0.2, fr.u, r * 0.35)], 'ink', 'hair')
    ]).concat(stem(ctx, true));
  };

  SYM.valveRelief = function (ctx) {
    var c = ctx.c, r = ctx.r;
    var out = bowtie(ctx);
    var s3 = ctx.stem || (Math.abs(ctx.d[2]) > 0.5 ? [1, 0, 0] : [0, 0, 1]);
    var sv = G.proj(s3);
    var pts = [], n = 6;
    for (var i = 0; i <= n; i++) {
      var f = i / n, side = (i % 2 ? 1 : -1) * (i === 0 || i === n ? 0 : r * 0.45);
      var av = G.norm2(G.proj(ctx.d));
      pts.push([c[0] + sv[0] * r * 2.2 * f + av[0] * side, c[1] + sv[1] * r * 2.2 * f + av[1] * side]);
    }
    out.push({ p: P(pts, false), f: false, w: 'thin' });
    return out;
  };

  /* A control valve: a globe body with a diaphragm actuator on the stem. */
  SYM.valveControl = function (ctx) {
    var c = ctx.c, r = ctx.r;
    var s3 = ctx.stem || (Math.abs(ctx.d[2]) > 0.5 ? [1, 0, 0] : [0, 0, 1]);
    var sv = G.norm2(G.proj(s3));
    var tip = [c[0] + sv[0] * r * 2.1, c[1] + sv[1] * r * 2.1];
    var wv = G.norm2(G.proj(G.cross(s3, ctx.d)));
    var R = r * 0.95, pts = [];
    for (var i = 0; i <= 12; i++) {
      var th = Math.PI * i / 12;
      pts.push([tip[0] + wv[0] * R * Math.cos(th) + sv[0] * R * Math.sin(th), tip[1] + wv[1] * R * Math.cos(th) + sv[1] * R * Math.sin(th)]);
    }
    return bowtie(ctx).concat([circle(c, r * 0.5, false, 'med'), line(c, tip, 'thin'), poly(pts, false, 'med')]);
  };

  /* Instruments: the connection off the run. The ISA balloon on the end of
     it carries text, so the renderer draws that. */
  function instStub(ctx) {
    var bv = G.norm2(G.proj(ctx.d)), c = ctx.c;
    var len = Math.max(ctx.stubPx || 0, 22);
    var tip = [c[0] + bv[0] * len, c[1] + bv[1] * len];
    var side = frame(ctx.runDir || [1, 0, 0]).s, w = (ctx.r2 || 4) * 0.9;
    return [line(c, tip, 'thin'),
            line([c[0] - side[0] * w, c[1] - side[1] * w], [c[0] + side[0] * w, c[1] + side[1] * w], 'med')];
  }
  ['instPI', 'instPT', 'instTI', 'instTT', 'instSP', 'instVD', 'flowSwitch', 'pressSwitch', 'cpTestStation', 'cpAnode'].forEach(function (k) { SYM[k] = instStub; });

  /* ---- fire protection ----
     Built from the same pieces as the process valves so they read as valves:
     the bowtie, the stem (turned wherever the valve's stem is set), and what
     makes each one what it is. */
  function stemTip(ctx, len) {
    var s3 = ctx.stem || (Math.abs(ctx.d[2]) > 0.5 ? [1, 0, 0] : [0, 0, 1]);
    var sv = G.norm2(G.proj(s3)), wv = G.norm2(G.proj(G.cross(s3, ctx.d)));
    return { tip: [ctx.c[0] + sv[0] * ctx.r * len, ctx.c[1] + sv[1] * ctx.r * len], sv: sv, wv: wv };
  }
  function checkSlash(ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    return line(at(c, fr.s, r * 0.55, fr.u, -r * 0.75), at(c, fr.s, -r * 0.15, fr.u, r * 0.75), 'med');
  }
  function boxAt(q, a, b, k1, k2, f) {
    return poly([[q[0] - a[0] * k1 - b[0] * k2, q[1] - a[1] * k1 - b[1] * k2], [q[0] + a[0] * k1 - b[0] * k2, q[1] + a[1] * k1 - b[1] * k2],
                 [q[0] + a[0] * k1 + b[0] * k2, q[1] + a[1] * k1 + b[1] * k2], [q[0] - a[0] * k1 + b[0] * k2, q[1] - a[1] * k1 + b[1] * k2]], f || false, 'thin');
  }
  /* PIV: a gate valve with the indicator post standing on it. */
  SYM.valvePiv = function (ctx) {
    var t = stemTip(ctx, 3.4), r = ctx.r;
    return bowtie(ctx).concat([line(ctx.c, t.tip, 'med'), boxAt(t.tip, t.wv, t.sv, r * 0.45, r * 0.6, 'bg'),
      line([t.tip[0] - t.wv[0] * r * 0.9, t.tip[1] - t.wv[1] * r * 0.9 - 0], [t.tip[0] + t.wv[0] * r * 0.9, t.tip[1] + t.wv[1] * r * 0.9], 'med')]);
  };
  /* OS&Y: the rising stem through a yoke to the handwheel. */
  SYM.valveOsy = function (ctx) {
    var t = stemTip(ctx, 2.1), r = ctx.r, m = [ctx.c[0] + t.sv[0] * r * 1.0, ctx.c[1] + t.sv[1] * r * 1.0];
    return bowtie(ctx).concat(stem(ctx, true)).concat([
      line([m[0] - t.wv[0] * r * 0.5, m[1] - t.wv[1] * r * 0.5], [t.tip[0] - t.wv[0] * r * 0.25, t.tip[1] - t.wv[1] * r * 0.25], 'hair'),
      line([m[0] + t.wv[0] * r * 0.5, m[1] + t.wv[1] * r * 0.5], [t.tip[0] + t.wv[0] * r * 0.25, t.tip[1] + t.wv[1] * r * 0.25], 'hair'),
      line([t.tip[0] + t.sv[0] * r * 0.5, t.tip[1] + t.sv[1] * r * 0.5], t.tip, 'thin')]);
  };
  SYM.valveFireBfly = function (ctx) {
    var t = stemTip(ctx, 2.1), r = ctx.r;
    return SYM.valveBfly(ctx).slice(0, 3).concat([line(ctx.c, t.tip, 'thin'), boxAt(t.tip, t.wv, t.sv, r * 0.4, r * 0.4, 'bg'),
      line([t.tip[0] + t.sv[0] * r * 0.4 - t.wv[0] * r * 0.9, t.tip[1] + t.sv[1] * r * 0.4 - t.wv[1] * r * 0.9],
           [t.tip[0] + t.sv[0] * r * 0.4 + t.wv[0] * r * 0.9, t.tip[1] + t.sv[1] * r * 0.4 + t.wv[1] * r * 0.9], 'med')]);
  };
  SYM.valveFireCheck = function (ctx) { return SYM.valveCheck(ctx); };
  /* Backflow assemblies: two checks in series and the detector bypass over them. */
  function twoChecks(ctx, rp) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, out = [];
    [-1, 1].forEach(function (k) {
      var q = at(c, fr.s, k * r * 1.05, fr.u, 0), h = r * 0.95;
      out.push(poly([at(q, fr.s, -h, fr.u, -r * 0.8), at(q, fr.s, -h, fr.u, r * 0.8), q], false, 'med'));
      out.push(poly([at(q, fr.s, h, fr.u, -r * 0.8), at(q, fr.s, h, fr.u, r * 0.8), q], false, 'med'));
      out.push(line(at(q, fr.s, r * 0.45, fr.u, -r * 0.6), at(q, fr.s, -r * 0.1, fr.u, r * 0.6), 'thin'));
    });
    var up = upPerp(fr).s;
    out.push({ p: P([at(c, fr.s, -r * 2, up, 0), at(c, fr.s, -r * 2, up, r * 1.7), at(c, fr.s, r * 2, up, r * 1.7), at(c, fr.s, r * 2, up, 0)], false), f: false, w: 'thin' });
    out.push(circle(at(c, fr.s, 0, up, r * 1.7), r * 0.35, 'bg', 'thin'));      /* the bypass meter */
    if (rp) out.push(line(at(c, up, 0, fr.s, 0), at(c, up, -r * 1.6, fr.s, 0), 'thin'), line(at(c, up, -r * 1.6, fr.s, -r * 0.4), at(c, up, -r * 1.6, fr.s, r * 0.4), 'med'));
    return out;
  }
  SYM.valveDcda = function (ctx) { return twoChecks(ctx, false); };
  SYM.valveRpda = function (ctx) { return twoChecks(ctx, true); };
  SYM.valveAlarmCheck = function (ctx) {
    var t = stemTip(ctx, 2.0);
    return bowtie(ctx).concat([checkSlash(ctx), line(ctx.c, t.tip, 'thin'), circle(t.tip, ctx.r * 0.4, 'bg', 'med')]);
  };
  SYM.valveDryPipe = function (ctx) {
    var t = stemTip(ctx, 2.0);
    return bowtie(ctx).concat([checkSlash(ctx), line(ctx.c, t.tip, 'thin'), boxAt(t.tip, t.wv, t.sv, ctx.r * 0.4, ctx.r * 0.4, 'bg')]);
  };
  SYM.valveDeluge = function (ctx) {
    var t = stemTip(ctx, 2.0), r = ctx.r, q = t.tip, a = t.wv, b = t.sv;
    return bowtie(ctx).concat([line(ctx.c, q, 'thin'),
      poly([[q[0] - a[0] * r * 0.5, q[1] - a[1] * r * 0.5], [q[0] + b[0] * r * 0.5, q[1] + b[1] * r * 0.5], [q[0] + a[0] * r * 0.5, q[1] + a[1] * r * 0.5], [q[0] - b[0] * r * 0.5, q[1] - b[1] * r * 0.5]], 'bg', 'med')]);
  };
  SYM.valvePreaction = function (ctx) { return SYM.valveDeluge(ctx).concat([circle(ctx.c, ctx.r * 0.45, false, 'thin')]); };
  SYM.valvePrvFire = function (ctx) { return SYM.valveRelief(ctx).concat([circle(ctx.c, ctx.r * 0.45, false, 'thin')]); };
  SYM.valveHose = function (ctx) { return SYM.valveGlobe(ctx); };
  SYM.valveInspTest = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    return SYM.valveBall(ctx).concat([circle(at(c, fr.s, r * 2.2, fr.u, 0), r * 0.5, false, 'med')]);
  };
  SYM.foamProp = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    return [boxAt(c, fr.s, fr.u, r * 1.4, r * 0.9, 'bg'), line(at(c, fr.s, -r * 0.9, fr.u, r * 0.4), at(c, fr.s, r * 0.9, fr.u, -r * 0.4), 'med'),
            line(at(c, fr.s, 0, upPerp(fr).s, r * 0.9), at(c, fr.s, 0, upPerp(fr).s, r * 2.0), 'thin')];
  };
  /* A pump: the casing circle with the flow triangle in it. */
  function pump(ctx, k) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r * k;
    return [circle(c, r, 'bg', 'med'), poly([at(c, fr.s, -r * 0.55, fr.u, -r * 0.55), at(c, fr.s, -r * 0.55, fr.u, r * 0.55), at(c, fr.s, r * 0.7, fr.u, 0)], false, 'thin')];
  }
  SYM.firePump = function (ctx) { return pump(ctx, 1.6); };
  SYM.jockeyPump = function (ctx) { return pump(ctx, 1.0); };
  /* Test header: the header bar with its hose outlets, on the end of the line. */
  SYM.testHeader = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, up = upPerp(fr).s, out = [line(at(c, up, -r * 1.6, fr.s, 0), at(c, up, r * 1.6, fr.s, 0), 'thick')];
    [-1.1, 0, 1.1].forEach(function (k) {
      var q = at(c, up, r * k, fr.s, 0);
      out.push(line(q, at(q, fr.s, r * 0.9, up, 0), 'med'), circle(at(q, fr.s, r * 1.15, up, 0), r * 0.25, false, 'thin'));
    });
    return out;
  };
  /* FDC: the Siamese, two inlets splayed off the end of the line. */
  SYM.fdc = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, out = [];
    [-1, 1].forEach(function (k) {
      var q = at(c, fr.s, r * 1.4, fr.u, k * r * 1.1);
      out.push(line(c, q, 'med'), circle(q, r * 0.35, 'bg', 'med'));
    });
    return out;
  };
  /* Hydrant: barrel standing on the shoe, bonnet, two hose nozzles and the pumper. */
  SYM.hydrant = function (ctx) {
    var c = ctx.c, r = ctx.r, up = G.norm2(G.proj([0, 0, 1])), sd = G.norm2(G.proj([1, 0, 0]));
    var top = [c[0] + up[0] * r * 3.2, c[1] + up[1] * r * 3.2];
    return [line(c, top, 'thick'), boxAt([c[0] + up[0] * r * 2.0, c[1] + up[1] * r * 2.0], sd, up, r * 0.55, r * 1.3, 'bg'),
            poly([[top[0] - sd[0] * r * 0.6, top[1] - sd[1] * r * 0.6], [top[0] + up[0] * r * 0.6, top[1] + up[1] * r * 0.6], [top[0] + sd[0] * r * 0.6, top[1] + sd[1] * r * 0.6]], 'ink', 'thin'),
            line([c[0] + up[0] * r * 2.2 - sd[0] * r * 0.55, c[1] + up[1] * r * 2.2 - sd[1] * r * 0.55], [c[0] + up[0] * r * 2.2 - sd[0] * r * 1.1, c[1] + up[1] * r * 2.2 - sd[1] * r * 1.1], 'med'),
            line([c[0] + up[0] * r * 2.2 + sd[0] * r * 0.55, c[1] + up[1] * r * 2.2 + sd[1] * r * 0.55], [c[0] + up[0] * r * 2.2 + sd[0] * r * 1.1, c[1] + up[1] * r * 2.2 + sd[1] * r * 1.1], 'med')];
  };
  /* Sprinklers: off the branch line on a short drop or sprig, the head on the end. */
  function sprinkler(ctx, kind) {
    var bv = G.norm2(G.proj(ctx.d)), c = ctx.c, len = Math.max(ctx.stubPx || 0, 14), r = Math.max(4, (ctx.r2 || 5) * 0.9);
    var tip = [c[0] + bv[0] * len, c[1] + bv[1] * len], sd = G.perp2(bv);
    var out = [line(c, tip, 'med')];
    var hc = [tip[0] + bv[0] * r, tip[1] + bv[1] * r];
    out.push(circle(hc, r, kind === 'pend' ? 'ink' : 'bg', 'med'));
    if (kind === 'up') out.push(line([hc[0] - sd[0] * r * 0.7 - bv[0] * r * 0.7, hc[1] - sd[1] * r * 0.7 - bv[1] * r * 0.7], [hc[0] + sd[0] * r * 0.7 + bv[0] * r * 0.7, hc[1] + sd[1] * r * 0.7 + bv[1] * r * 0.7], 'thin'),
                                line([hc[0] + sd[0] * r * 0.7 - bv[0] * r * 0.7, hc[1] + sd[1] * r * 0.7 - bv[1] * r * 0.7], [hc[0] - sd[0] * r * 0.7 + bv[0] * r * 0.7, hc[1] - sd[1] * r * 0.7 + bv[1] * r * 0.7], 'thin'));
    if (kind === 'side') out.push(line([hc[0] + bv[0] * r * 1.4 - sd[0] * r, hc[1] + bv[1] * r * 1.4 - sd[1] * r], [hc[0] + bv[0] * r * 1.4 + sd[0] * r, hc[1] + bv[1] * r * 1.4 + sd[1] * r], 'med'));
    return out;
  }
  SYM.sprUpright = function (ctx) { return sprinkler(ctx, 'up'); };
  SYM.sprPendent = function (ctx) { return sprinkler(ctx, 'pend'); };
  SYM.sprSidewall = function (ctx) { return sprinkler(ctx, 'side'); };

  /* ---- HDPE ---- */
  /* Flange adapter: the stub's face, the backup ring behind it, the fused end. */
  SYM.hdpeFlgAdapter = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r, out = flangeFaces(c, fr, r, r * 0.3, true);
    out.push(poly([at(c, fr.s, -r * 0.3, fr.u, -r * 0.62), at(c, fr.s, -r * 0.85, fr.u, -r * 0.62),
                   at(c, fr.s, -r * 0.85, fr.u, r * 0.62), at(c, fr.s, -r * 0.3, fr.u, r * 0.62)], false, 'thin'));
    return out;
  };
  /* MJ adapter: the fused HDPE end going into a DI mechanical-joint bell. */
  SYM.hdpeMjAdapter = function (ctx) {
    var fr = ctx.fr, c = ctx.c, r = ctx.r;
    return jointMark(at(c, fr.s, r * 0.4, fr.u, 0), ctx.d, r, 'MJ').concat([
      poly([at(c, fr.s, -r * 0.7, fr.u, -r * 0.62), at(c, fr.s, r * 0.1, fr.u, -r * 0.62),
            at(c, fr.s, r * 0.1, fr.u, r * 0.62), at(c, fr.s, -r * 0.7, fr.u, r * 0.62)], false, 'thin')]);
  };
  SYM.efCoupling = function (ctx) { return jointMark(ctx.c, ctx.d, ctx.r, 'EF'); };
  SYM.hdpeSaddle = function (ctx) {
    var b = oletBase(ctx), s = oletStub(ctx, b);
    return [line(b.a1, b.a2, 'thick'), line(b.a1, b.t1, 'med'), line(b.a2, b.t2, 'med')].concat(s.parts);
  };

  /* ---- cathodic protection ---- */
  /* An exothermic weld: the lead off the pipe and the weld nugget on it. */
  SYM.cpCadweld = function (ctx) {
    var bv = G.norm2(G.proj(ctx.d)), c = ctx.c, len = Math.max(ctx.stubPx || 0, 16);
    var tip = [c[0] + bv[0] * len, c[1] + bv[1] * len], sd = G.perp2(bv);
    var zz = [c], n = 5;
    for (var i = 1; i <= n; i++) { var f = len * i / n, o = (i % 2 ? 1 : -1) * 2.5 * (i < n ? 1 : 0); zz.push([c[0] + bv[0] * f + sd[0] * o, c[1] + bv[1] * f + sd[1] * o]); }
    return [circle(c, 3.2, 'ink', 'thin'), { p: P(zz, false), f: false, w: 'thin' }, line([tip[0] - sd[0] * 3, tip[1] - sd[1] * 3], [tip[0] + sd[0] * 3, tip[1] + sd[1] * 3], 'med')];
  };

  /* ---- thrust block ----
     Concrete poured against undisturbed soil on the side the thrust pushes:
     a hatched block off the fitting in direction dir3. */
  function thrustBlock(c, dir3, r) {
    var v = G.norm2(G.proj(dir3));
    if (!(Math.abs(v[0]) + Math.abs(v[1]) > 0.01)) v = [0, 1];
    var sd = G.perp2(v), k0 = r * 1.15, k1 = r * 2.6, w = r * 1.6;
    var p1 = [c[0] + v[0] * k0 - sd[0] * w, c[1] + v[1] * k0 - sd[1] * w], p2 = [c[0] + v[0] * k0 + sd[0] * w, c[1] + v[1] * k0 + sd[1] * w];
    var p3 = [c[0] + v[0] * k1 + sd[0] * w * 1.25, c[1] + v[1] * k1 + sd[1] * w * 1.25], p4 = [c[0] + v[0] * k1 - sd[0] * w * 1.25, c[1] + v[1] * k1 - sd[1] * w * 1.25];
    var out = [poly([p1, p2, p3, p4], false, 'med')];
    for (var i = 1; i <= 4; i++) {
      var f = i / 5, a = [p1[0] + (p2[0] - p1[0]) * f, p1[1] + (p2[1] - p1[1]) * f], b = [p4[0] + (p3[0] - p4[0]) * (f - 0.18), p4[1] + (p3[1] - p4[1]) * (f - 0.18)];
      out.push(line(a, b, 'hair'));
    }
    return { parts: out, label: [c[0] + v[0] * (k1 + r * 1.1), c[1] + v[1] * (k1 + r * 1.1)], v: v };
  }

  /* An equipment nozzle: the flange face, and the vessel wall it stands off. */
  SYM.nozzle = function (ctx) {
    var c = ctx.c, r = ctx.r, fr = ctx.fr;
    var out = flangeFaces(c, fr, r * 1.3, 0, false);
    var wc = at(c, fr.s, r * 1.1, fr.u, 0);
    out.push(line(at(wc, fr.s, 0, fr.u, -r * 2.6), at(wc, fr.s, 0, fr.u, r * 2.6), 'thick'));
    for (var i = -2; i <= 2; i++) {
      var q = at(wc, fr.s, 0, fr.u, r * i * 1.1);
      out.push(line(q, at(q, fr.s, r * 0.7, fr.u, r * 0.45), 'hair'));
    }
    out.push(line(c, wc, 'pipe'));
    return out;
  };

  /* ---- turns and branches ---- */
  function legDirs(ctx) {
    var a = G.norm2(G.proj(ctx.d));
    var b = ctx.d2 ? G.norm2(G.proj(ctx.d2)) : null;
    return [a, b];
  }

  SYM.elbow90 = function (ctx) {
    var c = ctx.c, r = ctx.r, ld = legDirs(ctx);
    if (!ld[1]) return [tick(c, ctx.fr, r)];
    var e = r * 1.5;
    var a = [c[0] + ld[0][0] * e, c[1] + ld[0][1] * e];
    var b = [c[0] + ld[1][0] * e, c[1] + ld[1][1] * e];
    var out = [arc(a, b, c, 'thin')];
    out.push(tickAt(a, ctx.d, r, ctx.ends));
    out.push(tickAt(b, ctx.d2, r, ctx.ends));
    return out;
  };
  SYM.elbow90sr = SYM.elbow90;
  SYM.elbow45 = SYM.elbow90;

  SYM.bend = function (ctx) {
    var c = ctx.c, r = ctx.r, ld = legDirs(ctx);
    if (!ld[1]) return [];
    var e = r * 3.2;
    var a = [c[0] + ld[0][0] * e, c[1] + ld[0][1] * e];
    var b = [c[0] + ld[1][0] * e, c[1] + ld[1][1] * e];
    return [arc(a, b, c, 'med')];
  };

  function tickAt(c, d3, r, ends) {
    var marks = jointMark(c, d3, r, ends);
    return marks.length === 1 ? marks[0] : { group: marks };
  }

  SYM.tee = function (ctx) {
    var c = ctx.c, r = ctx.r, e = r * 1.5;
    var av = G.norm2(G.proj(ctx.d));
    var out = [
      tickAt([c[0] + av[0] * e, c[1] + av[1] * e], ctx.d, r, ctx.ends),
      tickAt([c[0] - av[0] * e, c[1] - av[1] * e], ctx.d, r, ctx.ends)
    ];
    if (ctx.d2) {
      var bv = G.norm2(G.proj(ctx.d2));
      var rb = ctx.r2 || r;
      var e2 = rb * 1.5;
      out.push(tickAt([c[0] + bv[0] * e2, c[1] + bv[1] * e2], ctx.d2, rb, ctx.ends));
      out.push(line(c, [c[0] + bv[0] * e2, c[1] + bv[1] * e2], 'thin'));
    }
    return out;
  };
  SYM.teeRed = SYM.tee;
  SYM.lateral = function (ctx) { return SYM.tee(ctx); };

  SYM.cross = function (ctx) {
    var out = SYM.tee(ctx);
    if (ctx.d2) {
      var c = ctx.c, rb = ctx.r2 || ctx.r, e2 = rb * 1.5;
      var bv = G.norm2(G.proj(ctx.d2));
      out.push(tickAt([c[0] - bv[0] * e2, c[1] - bv[1] * e2], ctx.d2, rb, ctx.ends));
      out.push(line(c, [c[0] - bv[0] * e2, c[1] - bv[1] * e2], 'thin'));
    }
    return out;
  };

  /* ---- olets ----
     The pad sits on the run, the stub goes out along the branch direction. */
  function oletBase(ctx) {
    var c = ctx.c, rRun = ctx.r, rBr = ctx.r2 || ctx.r * 0.6;
    var bv = G.norm2(G.proj(ctx.d));         /* branch direction on paper */
    var runFr = frame(ctx.runDir || [1, 0, 0]);
    var side = runFr.s;                       /* along the run, for the pad width */
    var padH = rBr * 1.1;
    var w0 = Math.max(rBr * 1.5, rRun * 0.75);
    var a1 = [c[0] - side[0] * w0, c[1] - side[1] * w0];
    var a2 = [c[0] + side[0] * w0, c[1] + side[1] * w0];
    var t1 = [c[0] + bv[0] * padH - side[0] * rBr, c[1] + bv[1] * padH - side[1] * rBr];
    var t2 = [c[0] + bv[0] * padH + side[0] * rBr, c[1] + bv[1] * padH + side[1] * rBr];
    return { c: c, bv: bv, side: side, rBr: rBr, padH: padH, a1: a1, a2: a2, t1: t1, t2: t2 };
  }

  function oletStub(ctx, b) {
    var len = Math.max(ctx.stubPx || 0, b.padH * 1.6);
    var tip = [b.c[0] + b.bv[0] * len, b.c[1] + b.bv[1] * len];
    return {
      tip: tip,
      parts: [
        line([b.c[0] + b.bv[0] * b.padH, b.c[1] + b.bv[1] * b.padH], tip, 'pipe'),
        tickAt(tip, ctx.d, b.rBr)
      ]
    };
  }

  SYM.weldolet = function (ctx) {
    var b = oletBase(ctx), s = oletStub(ctx, b);
    return [line(b.a1, b.t1, 'med'), line(b.a2, b.t2, 'med'),
            line(b.t1, b.t2, 'med')].concat(s.parts);
  };

  SYM.threadolet = function (ctx) {
    var b = oletBase(ctx), s = oletStub(ctx, b);
    var out = [line(b.a1, b.t1, 'med'), line(b.a2, b.t2, 'med'), line(b.t1, b.t2, 'med')];
    /* thread marks on the stub */
    for (var i = 1; i <= 3; i++) {
      var f = b.padH + i * b.rBr * 0.55;
      var q = [b.c[0] + b.bv[0] * f, b.c[1] + b.bv[1] * f];
      out.push(line([q[0] - b.side[0] * b.rBr * 0.7, q[1] - b.side[1] * b.rBr * 0.7],
                    [q[0] + b.side[0] * b.rBr * 0.7, q[1] + b.side[1] * b.rBr * 0.7], 'hair'));
    }
    return out.concat(s.parts);
  };

  SYM.sockolet = function (ctx) {
    var b = oletBase(ctx), s = oletStub(ctx, b);
    return [
      line(b.a1, b.t1, 'med'), line(b.a2, b.t2, 'med'),
      poly([b.t1, b.t2,
            [b.t2[0] + b.bv[0] * b.rBr * 0.9, b.t2[1] + b.bv[1] * b.rBr * 0.9],
            [b.t1[0] + b.bv[0] * b.rBr * 0.9, b.t1[1] + b.bv[1] * b.rBr * 0.9]], false, 'med')
    ].concat(s.parts);
  };

  SYM.nipolet = function (ctx) { return SYM.threadolet(ctx); };
  SYM.elbolet = function (ctx) { return SYM.weldolet(ctx); };
  SYM.sweepolet = function (ctx) { return SYM.weldolet(ctx); };
  SYM.latrolet = function (ctx) { return SYM.weldolet(ctx); };

  SYM.saddle = function (ctx) {
    var b = oletBase(ctx), s = oletStub(ctx, b);
    var w = Math.max(b.rBr * 2.1, ctx.r * 1.1);
    var a1 = [b.c[0] - b.side[0] * w, b.c[1] - b.side[1] * w];
    var a2 = [b.c[0] + b.side[0] * w, b.c[1] + b.side[1] * w];
    var k = [b.c[0] + b.bv[0] * b.padH * 1.5, b.c[1] + b.bv[1] * b.padH * 1.5];
    return [arc(a1, a2, k, 'med'), line(a1, a2, 'hair')].concat(s.parts);
  };

  SYM.stubIn = function (ctx) {
    var b = oletBase(ctx), s = oletStub(ctx, b);
    return [circle(b.c, b.rBr * 0.45, 'ink', 'hair')].concat(s.parts);
  };

  /* ---- supports ----
     ctx.d is the way the support goes off the pipe - down for everything that
     stands on steel, up for what hangs from it. ctx.runDir is the pipe. */
  function supFrame(ctx) {
    var bv = G.norm2(G.proj(ctx.d));
    var runFr = frame(ctx.runDir || [1, 0, 0]);
    return { c: ctx.c, bv: bv, side: runFr.s, r: ctx.r, w: Math.max(ctx.r * 1.15, 11) };
  }
  function bar(b, dist, halfW, weight) {
    var q = [b.c[0] + b.bv[0] * dist, b.c[1] + b.bv[1] * dist];
    return line([q[0] - b.side[0] * halfW, q[1] - b.side[1] * halfW],
                [q[0] + b.side[0] * halfW, q[1] + b.side[1] * halfW], weight || 'med');
  }
  function leg(b, from, to, off) {
    return line([b.c[0] + b.bv[0] * from + b.side[0] * off, b.c[1] + b.bv[1] * from + b.side[1] * off],
                [b.c[0] + b.bv[0] * to + b.side[0] * off, b.c[1] + b.bv[1] * to + b.side[1] * off], 'thin');
  }

  SYM.supRest = function (ctx) {
    var b = supFrame(ctx);
    return [bar(b, b.r * 1.5, b.w, 'thick')];
  };

  SYM.supShoe = function (ctx) {
    var b = supFrame(ctx), g = b.r * 0.55, h = b.r * 1.5;
    return [bar(b, g, b.w * 0.8, 'med'), bar(b, h, b.w * 0.8, 'med'),
            leg(b, g, h, -b.w * 0.8), leg(b, g, h, b.w * 0.8), bar(b, h + b.r * 0.35, b.w * 1.25, 'thick')];
  };

  SYM.supGuide = function (ctx) {
    var b = supFrame(ctx);
    return SYM.supShoe(ctx).concat([
      leg(b, -b.r * 0.9, b.r * 1.5, -b.w * 1.05),
      leg(b, -b.r * 0.9, b.r * 1.5, b.w * 1.05)
    ]);
  };

  /* Solid, because an anchor is the one support that takes everything and a
     drawing should not make you look twice to see which it is. */
  SYM.supAnchor = function (ctx) {
    var b = supFrame(ctx), g = b.r * 0.5, h = b.r * 1.45;
    function pt(d, o) { return [b.c[0] + b.bv[0] * d + b.side[0] * o, b.c[1] + b.bv[1] * d + b.side[1] * o]; }
    return [
      poly([pt(g, -b.w * 0.75), pt(h, -b.w * 0.75), pt(h, b.w * 0.75), pt(g, b.w * 0.75)], 'ink', 'thin'),
      bar(b, h + b.r * 0.35, b.w * 1.3, 'thick'),
      leg(b, -b.r * 0.9, g, -b.w * 0.95), leg(b, -b.r * 0.9, g, b.w * 0.95)
    ];
  };

  SYM.supTrunnion = function (ctx) {
    var b = supFrame(ctx), h = b.r * 2.4;
    return [leg(b, 0, h, -b.r * 0.42), leg(b, 0, h, b.r * 0.42), bar(b, h, b.w, 'thick')];
  };

  SYM.supDummy = function (ctx) {
    var b = supFrame(ctx), h = b.r * 2.4;
    var tip = [b.c[0] + b.bv[0] * h, b.c[1] + b.bv[1] * h];
    return [leg(b, 0, h, -b.r * 0.42), leg(b, 0, h, b.r * 0.42),
            arc([tip[0] - b.side[0] * b.r * 0.42, tip[1] - b.side[1] * b.r * 0.42],
                [tip[0] + b.side[0] * b.r * 0.42, tip[1] + b.side[1] * b.r * 0.42],
                [b.c[0] + b.bv[0] * (h + b.r * 0.8), b.c[1] + b.bv[1] * (h + b.r * 0.8)], 'med')];
  };

  /* The loop goes AWAY from the steel - over the pipe when the steel is
     below, under it when the U-bolt hangs from steel above - and the plate
     sits on the steel side. bv points toward the steel. */
  SYM.supUbolt = function (ctx) {
    var b = supFrame(ctx), h = b.r * 1.3;
    return [
      arc([b.c[0] - b.side[0] * b.r * 0.8, b.c[1] - b.side[1] * b.r * 0.8],
          [b.c[0] + b.side[0] * b.r * 0.8, b.c[1] + b.side[1] * b.r * 0.8],
          [b.c[0] - b.bv[0] * h * 1.5, b.c[1] - b.bv[1] * h * 1.5], 'med'),
      bar(b, b.r * 0.6, b.w, 'thick')
    ];
  };

  SYM.supHanger = function (ctx) {
    var b = supFrame(ctx), h = b.r * 2.6;
    return [leg(b, b.r * 0.3, h, 0), bar(b, h, b.w * 1.2, 'thick'),
            circle([b.c[0] + b.bv[0] * b.r * 0.55, b.c[1] + b.bv[1] * b.r * 0.55], b.r * 0.3, false, 'thin')];
  };

  SYM.supSpring = function (ctx) {
    var b = supFrame(ctx), h = b.r * 2.9;
    var pts = [], n = 7;
    for (var i = 0; i <= n; i++) {
      var f = b.r * 0.8 + (h - b.r * 1.3) * (i / n);
      var o = (i === 0 || i === n) ? 0 : ((i % 2) ? -b.r * 0.5 : b.r * 0.5);
      pts.push([b.c[0] + b.bv[0] * f + b.side[0] * o, b.c[1] + b.bv[1] * f + b.side[1] * o]);
    }
    return [leg(b, b.r * 0.3, b.r * 0.8, 0), { p: P(pts, false), f: false, w: 'med' },
            leg(b, h - b.r * 0.5, h, 0), bar(b, h, b.w * 1.2, 'thick')];
  };

  /* ---- entry point ---- */
  /* ctx: { c: sheet point, d: 3D dir, d2: 3D dir or null, r, r2, scale, stubPx, runDir } */
  function build(kind, ctx) {
    var fn = SYM[kind];
    if (!fn) return [];
    ctx.fr = frame(ctx.d);
    var parts = fn(ctx) || [];
    /* jointMark can return two or three strokes where callers expect one. */
    var flat = [];
    parts.forEach(function (p) {
      if (p && p.group) flat.push.apply(flat, p.group); else if (p) flat.push(p);
    });
    return flat;
  }

  /* North arrow, drawn along the projected +Y axis. */
  function northArrow(at, size) {
    var v = G.norm2(G.proj([0, 1, 0]));
    var p = G.perp2(v);
    var tip = [at[0] + v[0] * size, at[1] + v[1] * size];
    var tail = [at[0] - v[0] * size * 0.35, at[1] - v[1] * size * 0.35];
    var b1 = [tip[0] - v[0] * size * 0.42 + p[0] * size * 0.2, tip[1] - v[1] * size * 0.42 + p[1] * size * 0.2];
    var b2 = [tip[0] - v[0] * size * 0.42 - p[0] * size * 0.2, tip[1] - v[1] * size * 0.42 - p[1] * size * 0.2];
    return {
      parts: [line(tail, tip, 'med'), poly([tip, b1, b2], 'ink', 'thin')],
      label: [tip[0] + v[0] * 20, tip[1] + v[1] * 20]
    };
  }

  A.Symbols = { build: build, symR: symR, frame: frame, northArrow: northArrow, tickAt: tickAt, jointMark: jointMark, thrustBlock: thrustBlock, SYM: SYM };
})(window.IsoSketch);
