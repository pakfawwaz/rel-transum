// Canvas rendering: cached base map (roads, water, buildings, rail) + live layer (lines, vehicles, tools).
'use strict';
(function () {
  const W = RT.W, S = RT.S;
  const R = (RT.R = {});
  const ROAD_FILL = ['#f4a95f', '#ffd36e', '#fff0a6', '#ffffff', '#ffffff', '#ffffff'];
  const ROAD_W = [17, 14, 11, 9, 7, 5];
  const ROAD_MINPX = [2.6, 2.1, 1.6, 1.2, 0.9, 0.7];
  const ROAD_MINZ = [0, 0, 0.012, 0.03, 0.07, 0.14];
  const BLD_FILL = ['#d9cfc1', '#e6c7a1', '#cbc3dc', '#e8b7b0', '#b5d7bd'];

  R.cam = { x: 0, y: 0, z: 0.08 };
  R.overlay = 'none';
  let cv, ctx, base, bctx, dpr = 1, vw = 0, vh = 0;
  let roadPaths, waterPath, baseKey = '', tW = 0, tH = 0;
  const TILE = 2000;
  function strokeRoads(c, k) {
    const [x0, y0] = R.toWorld(0, 0), [x1, y1] = R.toWorld(vw, vh);
    const pad = 2; // segments are filed under their first point; long ones can reach 2 tiles over
    const i0 = Math.max(0, Math.floor(x0 / TILE) - pad), i1 = Math.min(tW - 1, Math.floor(x1 / TILE) + pad);
    const j0 = Math.max(0, Math.floor(y0 / TILE) - pad), j1 = Math.min(tH - 1, Math.floor(y1 / TILE) + pad);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const p = roadPaths[(j * tW + i) * 6 + k];
      if (p) c.stroke(p);
    }
  }
  R.baseDirty = true;

  R.init = function (canvas) {
    cv = canvas; ctx = cv.getContext('2d');
    base = document.createElement('canvas'); bctx = base.getContext('2d');
    // roads in TILE-sized chunks, one Path2D per class per tile, so only visible tiles get stroked
    tW = Math.ceil(W.w / TILE) + 1; tH = Math.ceil(W.h / TILE) + 1;
    roadPaths = new Array(tW * tH * 6).fill(null);
    for (const r of W.roads) {
      const c = r[0];
      let cur = -1, p = null;
      for (let i = 4; i < r.length; i++) {
        const a = r[i - 1], b = r[i];
        const tx = Math.min(tW - 1, Math.max(0, Math.floor(W.nodeX[a] / TILE))), ty = Math.min(tH - 1, Math.max(0, Math.floor(W.nodeY[a] / TILE)));
        const t = (ty * tW + tx) * 6 + c;
        if (t !== cur) {
          p = roadPaths[t] || (roadPaths[t] = new Path2D());
          p.moveTo(W.nodeX[a], W.nodeY[a]);
          cur = t;
        }
        p.lineTo(W.nodeX[b], W.nodeY[b]);
      }
    }
    waterPath = new Path2D();
    for (const w of W.water) {
      waterPath.moveTo(w.pts[0], w.pts[1]);
      for (let i = 2; i < w.pts.length; i += 2) waterPath.lineTo(w.pts[i], w.pts[i + 1]);
    }
    R.resize();
    // start over Kota Yogyakarta (~16 km across) rather than the whole region
    const P = W.proj;
    R.cam.x = Math.max(0, Math.min(W.w, (110.37 - P.lonW) * P.kx));
    R.cam.y = Math.max(0, Math.min(W.h, (P.latN + 7.795) * P.ky));
    R.cam.z = Math.min(vw, vh) / 16000;
  };
  R.resize = function () {
    dpr = window.devicePixelRatio || 1;
    vw = cv.clientWidth; vh = cv.clientHeight;
    cv.width = base.width = Math.round(vw * dpr);
    cv.height = base.height = Math.round(vh * dpr);
    R.baseDirty = true;
  };
  R.size = () => ({ w: vw, h: vh });
  R.toWorld = (sx, sy) => [(sx - vw / 2) / R.cam.z + R.cam.x, (sy - vh / 2) / R.cam.z + R.cam.y];
  R.toScreen = (x, y) => [(x - R.cam.x) * R.cam.z + vw / 2, (y - R.cam.y) * R.cam.z + vh / 2];
  R.zoomAt = function (sx, sy, f) {
    const [wx, wy] = R.toWorld(sx, sy);
    R.cam.z = Math.max(Math.min(0.02, 0.8 * Math.min(vw / W.w, vh / W.h)), Math.min(6, R.cam.z * f));
    R.cam.x = wx - (sx - vw / 2) / R.cam.z;
    R.cam.y = wy - (sy - vh / 2) / R.cam.z;
    R.clampCam();
  };
  R.clampCam = function () {
    R.cam.x = Math.max(-500, Math.min(W.w + 500, R.cam.x));
    R.cam.y = Math.max(-500, Math.min(W.h + 500, R.cam.y));
    R.baseDirty = true;
  };
  function worldTf(c) {
    const z = R.cam.z * dpr;
    c.setTransform(z, 0, 0, z, (vw / 2 - R.cam.x * R.cam.z) * dpr, (vh / 2 - R.cam.y * R.cam.z) * dpr);
  }
  const px = (p) => p / R.cam.z; // screen pixels -> world metres

  // ---------- base layer ----------
  function drawBase() {
    const c = bctx, z = R.cam.z;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#ece6da';
    c.fillRect(0, 0, base.width, base.height);
    worldTf(c);
    // map boundary
    c.fillStyle = '#f3efe7';
    c.fillRect(0, 0, W.w, W.h);
    c.lineCap = 'round'; c.lineJoin = 'round';
    // water
    c.strokeStyle = '#93c4e6';
    c.lineWidth = Math.max(px(1.4), 16);
    c.stroke(waterPath);
    // overlay cells under roads
    drawCellsOverlay(c);
    // buildings
    if (z > 0.25) {
      const [x0, y0] = R.toWorld(0, 0), [x1, y1] = R.toWorld(vw, vh);
      const paths = BLD_FILL.map(() => new Path2D());
      W.forBuildingsInBox(x0 - 20, y0 - 20, x1 + 20, y1 + 20, (b) => {
        const s = W.bldSize(b);
        paths[W.bk[b]].rect(W.bx[b] - s / 2, W.by[b] - s / 2, s, s);
      });
      c.globalAlpha = Math.min(1, (z - 0.25) * 4);
      paths.forEach((p, k) => { c.fillStyle = BLD_FILL[k]; c.fill(p); });
      c.globalAlpha = 1;
    }
    // roads: casing then fill, widest last
    for (let k = 5; k >= 0; k--) {
      if (z < ROAD_MINZ[k]) continue;
      c.strokeStyle = z > 0.2 ? '#c8bca9' : '#d6ccbb';
      c.lineWidth = Math.max(px(ROAD_MINPX[k] + 1.2), ROAD_W[k] + px(1.2));
      strokeRoads(c, k);
    }
    for (let k = 5; k >= 0; k--) {
      if (z < ROAD_MINZ[k]) continue;
      c.strokeStyle = ROAD_FILL[k];
      c.lineWidth = Math.max(px(ROAD_MINPX[k]), ROAD_W[k]);
      strokeRoads(c, k);
    }
    drawRail(c);
    // place labels
    if (z < 1.2) {
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.textAlign = 'center'; c.textBaseline = 'middle';
      const taken = []; // simple label collision: skip a label overlapping one already drawn
      const maxRank = z < 0.06 ? 1 : z < 0.15 ? 2 : 3;
      for (const p of W.placesByRank) {
        if (p.rank > maxRank) break;
        const [sx, sy] = R.toScreen(p.x, p.y);
        if (sx < -50 || sy < -20 || sx > vw + 50 || sy > vh + 20) continue;
        const hw = p.name.length * 3.4 + 6;
        if (taken.some((t) => Math.abs(t[0] - sx) < t[2] + hw && Math.abs(t[1] - sy) < 14)) continue;
        taken.push([sx, sy, hw]);
        if (taken.length > 220) break;
        c.font = `${p.rank <= 1 ? '600 13px' : 'italic 11px'} system-ui, sans-serif`;
        c.lineWidth = 3; c.strokeStyle = 'rgba(243,239,231,.85)'; c.strokeText(p.name, sx, sy);
        c.fillStyle = p.rank <= 1 ? '#6b5f4f' : '#8a7d6b'; c.fillText(p.name, sx, sy);
      }
    }
  }

  function drawRail(c) {
    const groups = { dead: new Path2D(), cons: new Path2D(), grade: new Path2D(), elev: new Path2D(), tunnel: new Path2D(), yard: new Path2D(), double: new Path2D() };
    const other = {}; // non-conventional systems: one path per system (+ ':t' for tunnels)
    const shadow = new Path2D();
    for (const e of W.re) {
      if (e.dead) continue;
      const A = W.rn[e.a], B = W.rn[e.b];
      const sys = e.sys || 'heavy';
      if (sys !== 'heavy' && e.st !== 2 && e.st !== 1) {
        const key = sys + (e.mode === 'tunnel' ? ':t' : '');
        (other[key] || (other[key] = new Path2D())).moveTo(A.x, A.y);
        other[key].lineTo(B.x, B.y);
        if (e.mode === 'elev' || e.mode === 'aerial') { shadow.moveTo(A.x, A.y); shadow.lineTo(B.x, B.y); }
        if (e.tracks === 2 && e.mode !== 'tunnel' && e.mode !== 'aerial' && e.len > 0) {
          const o = Math.max(px(3), 4), nx = (-(B.y - A.y) / e.len) * o, ny = ((B.x - A.x) / e.len) * o;
          other[key].moveTo(A.x + nx, A.y + ny); other[key].lineTo(B.x + nx, B.y + ny);
        }
        continue;
      }
      const g = e.st === 2 ? groups.dead : e.st === 1 ? groups.cons : e.st === 3 ? groups.yard : groups[e.mode] || groups.grade;
      g.moveTo(A.x, A.y); g.lineTo(B.x, B.y);
      // player-built double track gets a second rail drawn alongside (a parallel offset line)
      if (e.tracks === 2 && e.st === 0 && e.mode !== 'tunnel' && e.len > 0) {
        const o = Math.max(px(3.5), 5), nx = (-(B.y - A.y) / e.len) * o, ny = ((B.x - A.x) / e.len) * o;
        groups.double.moveTo(A.x + nx, A.y + ny); groups.double.lineTo(B.x + nx, B.y + ny);
      }
    }
    c.lineCap = 'butt';
    c.setLineDash([px(5), px(4)]);
    c.strokeStyle = '#b08968'; c.lineWidth = Math.max(px(1.6), 3); c.stroke(groups.dead);
    c.strokeStyle = '#9c8f5a'; c.stroke(groups.cons);
    c.setLineDash([]);
    c.strokeStyle = '#777'; c.lineWidth = Math.max(px(1.4), 3); c.stroke(groups.yard);
    // elevated: wide shadow
    c.strokeStyle = 'rgba(80,60,160,.25)'; c.lineWidth = Math.max(px(6), 14); c.stroke(groups.elev);
    for (const [g, col] of [[groups.double, '#3d3d3d'], [groups.grade, '#3d3d3d'], [groups.elev, '#4b3db0']]) {
      c.strokeStyle = col; c.lineWidth = Math.max(px(3.2), 6); c.stroke(g);
      c.strokeStyle = '#f5f2ea'; c.lineWidth = Math.max(px(1.2), 2.2);
      c.setLineDash([px(6), px(6)]); c.stroke(g); c.setLineDash([]);
    }
    c.strokeStyle = 'rgba(31,138,112,.8)'; c.lineWidth = Math.max(px(2.4), 5);
    c.setLineDash([px(3), px(3)]); c.stroke(groups.tunnel); c.setLineDash([]);
    // other rail systems
    c.strokeStyle = 'rgba(60,60,90,.18)'; c.lineWidth = Math.max(px(7), 12); c.stroke(shadow);
    for (const key in other) {
      const [sys, t] = key.split(':'), st = SYS_STYLE[sys] || SYS_STYLE.lrt;
      const w = Math.max(px(st.px), st.m);
      c.globalAlpha = t ? 0.55 : 1;
      if (t) c.setLineDash([px(5), px(4)]);
      c.strokeStyle = st.c; c.lineWidth = w; c.stroke(other[key]);
      if (!t && st.inner) { c.strokeStyle = st.inner; c.lineWidth = w * 0.35; c.setLineDash(st.dash ? [px(st.dash), px(st.dash)] : []); c.stroke(other[key]); }
      c.setLineDash([]); c.globalAlpha = 1;
    }
    c.lineCap = 'round';
  }
  // per-system track look: c colour, px min screen width, m width in metres, inner stripe
  const SYS_STYLE = {
    hsr: { c: '#1d3557', px: 3.6, m: 8, inner: '#a8dadc' },
    metro: { c: '#6a1b9a', px: 3.4, m: 7, inner: '#e1bee7', dash: 6 },
    lrt: { c: '#00897b', px: 3, m: 6, inner: '#e0f2f1', dash: 5 },
    tram: { c: '#6d4c41', px: 2.2, m: 4, inner: '#d7ccc8' },
    monorail: { c: '#90a4ae', px: 3.8, m: 6, inner: '#eceff1' },
    maglev: { c: '#7b1fa2', px: 4, m: 8, inner: '#f3e5f5' },
    apm: { c: '#0288d1', px: 2.6, m: 5, inner: '#e1f5fe' },
    funicular: { c: '#bc6c25', px: 2.6, m: 4, inner: '#fefae0', dash: 3 },
    cog: { c: '#5d4037', px: 3, m: 5, inner: '#efebe9', dash: 2 },
    narrow: { c: '#8d6e63', px: 1.8, m: 3, inner: '#efebe9', dash: 4 },
    gondola: { c: '#263238', px: 1.4, m: 1.5, inner: '#ffca28', dash: 1.5 },
  };

  function drawCellsOverlay(c) {
    if (R.overlay === 'none') return;
    const G = RT.G;
    const n = W.cW * W.cH;
    let max = 1;
    const val = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      val[i] = R.overlay === 'pop' ? W.cellPop[i] : R.overlay === 'jobs' ? W.cellJobs[i] : 0;
      if (val[i] > max) max = val[i];
    }
    if (R.overlay === 'cover') {
      const acc = RT.S.coverage ? RT.S.coverage() : null;
      for (let i = 0; i < n; i++) if (W.cellPop[i] > 5) {
        const walk = acc && acc[i] && acc[i].some((a) => a[2]);
        c.fillStyle = walk ? 'rgba(46,160,90,.34)' : acc && acc[i] ? 'rgba(230,170,40,.28)' : 'rgba(220,60,50,.2)';
        c.fillRect(W.cellX[i] - W.CELL / 2, W.cellY[i] - W.CELL / 2, W.CELL, W.CELL);
      }
      return;
    }
    const col = R.overlay === 'pop' ? [214, 72, 42] : [52, 102, 214];
    max = Math.sqrt(max);
    for (let i = 0; i < n; i++) {
      if (val[i] < 1) continue;
      const a = Math.min(0.7, (Math.sqrt(val[i]) / max) * 0.75);
      c.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${a.toFixed(3)})`;
      c.fillRect(W.cellX[i] - W.CELL / 2, W.cellY[i] - W.CELL / 2, W.CELL, W.CELL);
    }
    void G;
  }

  // ---------- live layer ----------
  R.selected = null; // line id highlighted
  R.draw = function (animMin) {
    // follow layout changes that don't fire window.resize; skip frames while the canvas has no size
    if (cv.clientWidth !== vw || cv.clientHeight !== vh) R.resize();
    if (!vw || !vh || !base.width || !base.height) return;
    const key = `${R.cam.x}|${R.cam.y}|${R.cam.z}|${vw}|${vh}|${R.overlay}`;
    if (R.baseDirty || key !== baseKey) { drawBase(); baseKey = key; R.baseDirty = false; }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(base, 0, 0);
    worldTf(ctx);
    const G = RT.G, z = R.cam.z;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    // lines
    const sel = R.selected;
    for (const L of G.lines) {
      if (!L.path || L.path.length < 2) continue;
      const isRail = L.kind === 'rail';
      const dim = sel && sel !== L.id;
      ctx.globalAlpha = dim ? 0.25 : 0.9;
      let w = isRail ? 5 : 3.2;
      if (R.overlay === 'load' && L.stats) w = 2 + Math.min(10, Math.sqrt(L.stats.riders) / 12);
      if (sel === L.id) w += 2;
      ctx.strokeStyle = '#fff'; ctx.lineWidth = px(w + 2);
      strokePath(L.path);
      ctx.strokeStyle = L.broken ? '#999' : L.color; ctx.lineWidth = px(w);
      if (L.broken) ctx.setLineDash([px(6), px(4)]);
      strokePath(L.path);
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = 1;
    // vehicles
    if (z > 0.05) for (const L of G.lines) {
      if (!L.path || L.broken || L.path.length < 2) continue;
      const total = L.cum[L.cum.length - 1];
      const isRail = L.kind === 'rail';
      const len = isRail ? Math.max(px(12), 110) : Math.max(px(6), 12);
      const wid = isRail ? Math.max(px(4.5), 5) : Math.max(px(3.5), 4);
      for (let k = 0; k < L.count; k++) {
        const f = ((animMin / L.cycle) + k / L.count) % 1;
        const p = pointAt(L, f * total);
        ctx.save();
        ctx.translate(p[0], p[1]); ctx.rotate(p[2]);
        ctx.fillStyle = '#1b1b1b'; ctx.fillRect(-len / 2 - px(1), -wid / 2 - px(1), len + px(2), wid + px(2));
        ctx.fillStyle = L.color; ctx.fillRect(-len / 2, -wid / 2, len, wid);
        ctx.restore();
      }
    }
    // stops
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const used = new Set();
    for (const L of G.lines) for (const s of L.stops) used.add(s);
    for (const s of G.stops) {
      const [sx, sy] = R.toScreen(s.x, s.y);
      if (sx < -40 || sy < -40 || sx > vw + 40 || sy > vh + 40) continue;
      if (s.type === 'bus') {
        if (z < 0.09 && !used.has(s.id)) continue;
        const r = z > 0.4 ? 4.5 : 3;
        ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 1.6; ctx.strokeStyle = '#333'; ctx.stroke();
        if (z > 0.55) label(s.name, sx, sy - 10, 10, '#333');
      } else {
        const active = S.stationActive(s);
        const r = z > 0.3 ? 7 : 5;
        ctx.beginPath(); roundRect(ctx, sx - r, sy - r, 2 * r, 2 * r, 3);
        ctx.fillStyle = active ? '#fff' : '#e8e0d6'; ctx.fill();
        ctx.lineWidth = 2.2; ctx.strokeStyle = active ? (s.osm ? '#1c3f94' : '#c0392b') : '#a08a72'; ctx.stroke();
        if (z > 0.045) label((s.mode === 'elev' ? '⬆ ' : s.mode === 'tunnel' ? '⬇ ' : '') + s.name, sx, sy - r - 8, 11.5, active ? '#1c2b4a' : '#8a7560', true);
      }
    }
    if (RT.T && RT.T.draw) { worldTf(ctx); RT.T.draw(ctx, px); }
  };
  function label(t, x, y, size, col, bold) {
    ctx.font = `${bold ? '600 ' : ''}${size}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.strokeText(t, x, y);
    ctx.fillStyle = col; ctx.fillText(t, x, y);
  }
  R.label = label;
  function roundRect(c, x, y, w, h, r) {
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  function strokePath(pts) {
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
  }
  R.strokePts = function (c, pts) {
    c.beginPath(); c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
    c.stroke();
  };
  function pointAt(L, d) {
    const cum = L.cum;
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
    const a = L.path[lo], b = L.path[hi];
    const seg = cum[hi] - cum[lo] || 1;
    const t = (d - cum[lo]) / seg;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, Math.atan2(b[1] - a[1], b[0] - a[0])];
  }
})();
