// Mouse/keyboard tools: select, trayek bus, layanan KA, bangun rel, stasiun, reaktivasi.
'use strict';
(function () {
  const W = RT.W, S = RT.S, B = RT.B, R = RT.R;
  const T = (RT.T = { mode: 'select', draft: null, hover: null, plan: null, locked: false, mouse: null, reactTracks: 1 });

  T.setMode = function (m, opts = {}) {
    T.mode = m; T.plan = null; T.locked = false; T.hover = null;
    const G = RT.G;
    if (m === 'bus') T.draft = { veh: opts.veh || 'bus', pts: [], legs: [], error: null, color: nextColor(), count: 4 };
    else if (m === 'railline') T.draft = { veh: opts.veh || 'krl', pts: [], legs: [], error: null, color: nextColor(), count: 2 };
    else if (m === 'track') {
      const prev = T.draft || {};
      T.draft = { mode: opts.trackMode || prev.mode || 'grade', draw: prev.draw || 'free', tracks: prev.tracks || 2, sys: prev.sys || 'heavy', pts: [], marks: [], ctrl: null, dir: null };
    }
    else T.draft = null;
    void G;
    RT.UI.refresh();
  };
  function nextColor() {
    const used = new Set(RT.G.lines.map((l) => l.color));
    return RT.LINE_COLORS.find((c) => !used.has(c)) || RT.LINE_COLORS[RT.G.lines.length % RT.LINE_COLORS.length];
  }

  // ---------- pointer handling ----------
  T.bind = function (cv) {
    let down = null, dragging = false, pinch = null;
    const pointers = new Map();
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) };
        down = null; return;
      }
      down = { x: e.offsetX, y: e.offsetY, cx: R.cam.x, cy: R.cam.y, button: e.button };
      dragging = false;
    });
    cv.addEventListener('pointermove', (e) => {
      T.mouse = [e.offsetX, e.offsetY];
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        R.zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d / pinch.d);
        pinch.d = d; return;
      }
      if (down && down.button === 0) {
        const dx = e.offsetX - down.x, dy = e.offsetY - down.y;
        if (!dragging && Math.hypot(dx, dy) > 5) dragging = true;
        if (dragging) {
          R.cam.x = down.cx - dx / R.cam.z; R.cam.y = down.cy - dy / R.cam.z;
          R.clampCam();
          RT.dragging = true;
        }
      }
      if (!dragging) onHover(e.offsetX, e.offsetY);
    });
    const up = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (down && !dragging) {
        if (down.button === 0) onClick(e.offsetX, e.offsetY);
        else if (down.button === 2) onRight();
      }
      down = null; dragging = false; RT.dragging = false;
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('dblclick', () => { if (T.mode === 'track') T.finishTrack(); });
    cv.addEventListener('wheel', (e) => { e.preventDefault(); R.zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
    window.addEventListener('keydown', (e) => {
      if (e.target.matches('input, select, textarea')) return;
      if (e.key === 'Escape') T.setMode('select');
      else if (e.key === 'Backspace') { e.preventDefault(); onRight(); }
      else if (e.key === 'Enter') { if (T.mode === 'track') T.finishTrack(); else if (T.mode === 'bus' || T.mode === 'railline') RT.UI.act('draft-create'); }
      else if (e.key === ' ') { e.preventDefault(); RT.UI.act('pause'); }
      else if (e.key >= '1' && e.key <= '6') RT.UI.act('tool', ['select', 'bus', 'railline', 'track', 'station', 'react'][+e.key - 1]);
    });
  };

  function stopNear(sx, sy, type, maxPx = 14) {
    let best = null, bd = maxPx;
    for (const s of RT.G.stops) {
      if (type && s.type !== type) continue;
      const [x, y] = R.toScreen(s.x, s.y);
      const d = Math.hypot(x - sx, y - sy);
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }
  function lineNear(wx, wy, maxM) {
    let best = null, bd = maxM;
    for (const L of RT.G.lines) {
      if (!L.path) continue;
      for (let i = 1; i < L.path.length; i++) {
        const a = L.path[i - 1], b = L.path[i];
        if (Math.min(a[0], b[0]) - bd > wx || Math.max(a[0], b[0]) + bd < wx) continue;
        const d = RT.segDist(wx, wy, a[0], a[1], b[0], b[1]).d;
        if (d < bd) { bd = d; best = L; }
      }
    }
    return best;
  }

  function onHover(sx, sy) {
    const [wx, wy] = R.toWorld(sx, sy);
    const px = 1 / R.cam.z;
    T.hover = { wx, wy };
    if (T.mode === 'bus') {
      const v = S.VEH[T.draft.veh];
      const n = W.snapRoad(wx, wy, Math.max(30, 22 * px), v.maxCls);
      T.hover.node = n;
    } else if (T.mode === 'railline') {
      T.hover.stop = stopNear(sx, sy, 'rail', 16);
    } else if (T.mode === 'track') {
      const sys = T.draft.sys;
      const snap = W.snapRail(wx, wy, Math.max(B.SNAP_M, 14 * px), (e) => e.st !== 2 && e.st !== 1 && (e.sys || 'heavy') === sys);
      T.hover.snap = snap;
      T.hover.pt = snap ? [snap.x, snap.y, 1] : [wx, wy, 0];
      if (!snap && T.draft.mode === 'street') { // street track: clicks land on the road
        const n = W.snapRoad(wx, wy, Math.max(40, 20 * px), 4);
        if (n >= 0) T.hover.pt = [W.nodeX[n], W.nodeY[n], 0];
      }
    } else if (T.mode === 'station' && !T.locked) {
      const snap = W.snapRail(wx, wy, Math.max(25, 16 * px));
      T.plan = snap ? B.planStation(snap) : null;
      RT.UI.refreshPanel();
    } else if (T.mode === 'react' && !T.locked) {
      const snap = W.snapRail(wx, wy, Math.max(25, 14 * px), (e) => e.st === 1 || e.st === 2);
      const id = snap ? snap.edge : -1;
      if (!T.plan || T.plan.edgeId !== id) { T.plan = snap ? B.planReactivate(id, T.reactTracks) : null; RT.UI.refreshPanel(); }
    }
    RT.UI.hoverInfo(wx, wy);
  }

  function onClick(sx, sy) {
    const [wx, wy] = R.toWorld(sx, sy);
    if (T.mode === 'select') {
      const s = stopNear(sx, sy, null, 12);
      if (s) return RT.UI.open('stop', s.id);
      const L = lineNear(wx, wy, 10 / R.cam.z);
      if (L) return RT.UI.open('line', L.id);
      RT.UI.open('network');
    } else if (T.mode === 'bus') addBusPoint(wx, wy);
    else if (T.mode === 'railline') {
      const s = stopNear(sx, sy, 'rail', 16);
      if (!s) return RT.UI.toast('Klik pada stasiun');
      addRailStop(s);
    } else if (T.mode === 'track') {
      if (T.locked) return;
      onHover(sx, sy);
      const p = T.hover.pt;
      const d = T.draft;
      if (!d.pts.length) {
        d.pts.push(p);
        d.marks = [1];
        // starting on existing rail: carry its direction so a branch leaves tangentially
        d.dir = null; d.startAxis = null;
        if (p[2] && T.hover.snap) {
          const e = W.re[T.hover.snap.edge], A = W.rn[e.a], Bn = W.rn[e.b];
          d.startAxis = [(Bn.x - A.x) / e.len, (Bn.y - A.y) / e.len];
        }
        RT.UI.refreshPanel();
        return;
      }
      const q = d.pts[d.pts.length - 1];
      if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 10) return T.finishTrack();
      if (d.draw === 'curve' && !d.ctrl) { d.ctrl = [T.hover.wx, T.hover.wy]; RT.UI.refreshPanel(); return; }
      const add = T.segmentTo(p);
      // street track: if the previous click sat on a dead-end stub, the new segment starts by coming
      // straight back out of it — drop that spike instead of making the tram reverse
      if (d.mode === 'street') {
        while (d.pts.length >= 2 && add.length && Math.hypot(add[0][0] - d.pts[d.pts.length - 2][0], add[0][1] - d.pts[d.pts.length - 2][1]) < 1.5) {
          d.pts.pop(); add.shift();
          d.marks[d.marks.length - 1] = Math.min(d.marks[d.marks.length - 1], d.pts.length);
        }
      }
      // 4th field 1 = sample inside a curve (radius-checked); clicked points are corners (angle-checked)
      add.forEach((a, i) => d.pts.push(i === add.length - 1 ? [a[0], a[1], p[2]] : [a[0], a[1], 0, 1]));
      d.ctrl = null;
      d.marks.push(d.pts.length);
      setDirFromEnd(d);
      T.plan = B.planRail(d.pts, d.mode, d.tracks, true, d.sys);
      if (p[2]) T.finishTrack(); // landed on existing rail: done
      RT.UI.refreshPanel();
    } else if (T.mode === 'station' || T.mode === 'react') {
      if (T.plan) { T.locked = true; RT.UI.refreshPanel(); }
    }
  }
  function onRight() {
    if (T.mode === 'bus' || T.mode === 'railline') {
      T.draft.pts.pop(); T.draft.legs.pop(); T.draft.error = null; RT.UI.refreshPanel();
    } else if (T.mode === 'track') {
      const d = T.draft;
      T.locked = false;
      if (d.ctrl) d.ctrl = null; // first undo the pending control point
      else {
        d.marks.pop();
        d.pts.length = d.marks.length ? d.marks[d.marks.length - 1] : 0;
        if (!d.pts.length) d.marks = [];
        setDirFromEnd(d);
      }
      T.plan = d.pts.length >= 2 ? B.planRail(d.pts, d.mode, d.tracks, true, d.sys) : null;
      RT.UI.refreshPanel();
    } else if (T.locked) { T.locked = false; T.plan = null; RT.UI.refreshPanel(); }
    else T.setMode('select');
  }

  function addBusPoint(wx, wy) {
    const d = T.draft, v = S.VEH[d.veh];
    const px = 1 / R.cam.z;
    let node, x, y, stopId = null, name;
    const ex = RT.G.stops.find((s) => s.type === 'bus' && Math.hypot(s.x - wx, s.y - wy) < Math.max(35, 10 * px) && W.nodeCls[s.node] <= v.maxCls);
    if (ex) { node = ex.node; x = ex.x; y = ex.y; stopId = ex.id; name = ex.name; }
    else {
      node = W.snapRoad(wx, wy, Math.max(30, 22 * px), v.maxCls);
      if (node < 0) return RT.UI.toast(`Klik dekat jalan yang bisa dilalui ${v.name}`);
      x = W.nodeX[node]; y = W.nodeY[node];
      name = W.nearestName(x, y);
    }
    if (d.pts.length && d.pts[0].node === node && d.pts.length >= 3) { d.loop = true; RT.UI.act('draft-create'); return; }
    if (d.pts.some((p) => p.node === node)) return RT.UI.toast('Halte sudah ada di trayek ini');
    if (d.pts.length) {
      const r = W.routeRoad(d.pts[d.pts.length - 1].node, node, v.maxCls);
      if (!r) return RT.UI.toast('Tidak ada rute jalan ke sana (cek jalan satu arah)');
      d.legs.push(r);
    }
    d.pts.push({ node, x, y, stopId, name });
    d.error = null;
    RT.UI.refreshPanel();
  }
  T.rerouteBusDraft = function () {
    const d = T.draft, v = S.VEH[d.veh];
    d.legs = []; d.error = null;
    d.pts = d.pts.filter((p) => W.nodeCls[p.node] <= v.maxCls);
    for (let i = 1; i < d.pts.length; i++) {
      const r = W.routeRoad(d.pts[i - 1].node, d.pts[i].node, v.maxCls);
      if (!r) { d.pts.length = i; break; }
      d.legs.push(r);
    }
  };
  function addRailStop(s) {
    const d = T.draft;
    if (!S.stationActive(s)) return RT.UI.toast(`Stasiun ${s.name} belum tersambung rel aktif`);
    if (d.pts.length && d.pts[0].id === s.id && d.pts.length >= 3) { d.loop = true; RT.UI.act('draft-create'); return; }
    if (d.pts.some((p) => p.id === s.id)) return RT.UI.toast('Stasiun sudah ada di layanan ini');
    if (d.pts.length) {
      const v = S.VEH[d.veh];
      const r = W.routeRail(S.trackNodes(d.pts[d.pts.length - 1]), S.trackNodes(s), v.systems);
      if (!r) return RT.UI.toast(`Tidak ada rel ${v.systems.map((k) => B.sys(k).name.toLowerCase()).join('/')} ke ${s.name}`);
      d.legs.push(r);
    }
    d.pts.push(s);
    RT.UI.refreshPanel();
  }
  // ---------- track geometry: lurus / lengkung / bebas ----------
  function setDirFromEnd(d) {
    const n = d.pts.length;
    if (n >= 2) {
      const a = d.pts[n - 2], b = d.pts[n - 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      d.dir = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    } else d.dir = null;
  }
  function bezier(p0, c, p1) {
    const approx = Math.hypot(c[0] - p0[0], c[1] - p0[1]) + Math.hypot(p1[0] - c[0], p1[1] - c[1]);
    const n = Math.max(2, Math.ceil(approx / 18));
    const out = [];
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t;
      out.push([u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1]]);
    }
    return out;
  }
  // Street-running (trams): the track follows real roads between clicks. Rails are two-way, so the
  // road graph's one-way rules don't apply: take whichever direction gives the shorter route.
  const streetCache = new Map();
  function streetPath(from, to) {
    const a = W.snapRoad(from[0], from[1], 60, 4), b = W.snapRoad(to[0], to[1], 60, 4);
    if (a < 0 || b < 0 || a === b) return [[to[0], to[1]]];
    const key = a + ':' + b;
    if (!streetCache.has(key)) {
      if (streetCache.size > 200) streetCache.clear();
      const f = W.routeRoad(a, b, 4), r = W.routeRoad(b, a, 4);
      let pts = null;
      if (f && (!r || f.len <= r.len)) pts = f.pts;
      else if (r) pts = r.pts.slice().reverse();
      streetCache.set(key, pts);
    }
    const pts = streetCache.get(key);
    if (!pts) return [[to[0], to[1]]];
    // run node to node: start at the road node (unless we're already on it), end on the road node;
    // only a click that sits on rail (joining existing track) is kept as the exact end
    const out = (Math.hypot(from[0] - pts[0][0], from[1] - pts[0][1]) < 1 ? pts.slice(1) : pts).map((q) => [q[0], q[1]]);
    if (to[2]) out.push([to[0], to[1]]);
    return out;
  }
  // points to append when the next segment ends at `p` (start point excluded)
  T.segmentTo = function (p) {
    const d = T.draft, last = d.pts[d.pts.length - 1];
    if (d.mode === 'street') return streetPath(last, p);
    if (d.draw === 'curve' && d.ctrl) return bezier(last, d.ctrl, p);
    if (d.draw === 'free') {
      let dir = d.dir;
      if (!dir && d.startAxis) { // align with the track we branch off, facing the target
        const s = d.startAxis, f = (p[0] - last[0]) * s[0] + (p[1] - last[1]) * s[1] >= 0 ? 1 : -1;
        dir = [s[0] * f, s[1] * f];
      }
      if (dir) {
        const dx = p[0] - last[0], dy = p[1] - last[1], D = Math.hypot(dx, dy);
        const along = dx * dir[0] + dy * dir[1];
        // tangent-continuous arc: control point on the incoming tangent
        const k = along > 0 ? Math.min(D * 0.6, (D * D) / (2 * along)) : D * 0.35;
        return bezier(last, [last[0] + dir[0] * k, last[1] + dir[1] * k], p);
      }
    }
    return [[p[0], p[1]]];
  };
  T.setDraw = function (mode) {
    const d = T.draft;
    d.draw = mode; d.ctrl = null;
    RT.UI.refreshPanel();
  };

  // rail service draft: re-route between the picked stations for the chosen train's systems
  T.rerouteRailDraft = function () {
    const d = T.draft, v = S.VEH[d.veh];
    d.legs = [];
    for (let i = 1; i < d.pts.length; i++) {
      const r = W.routeRail(S.trackNodes(d.pts[i - 1]), S.trackNodes(d.pts[i]), v.systems);
      if (!r) { d.pts.length = i; RT.UI.toast(`${v.name} tidak bisa lewat rel ke ${d.pts[i] ? d.pts[i].name : 'stasiun berikutnya'}`, 'bad'); break; }
      d.legs.push(r);
    }
  };
  T.finishTrack = function () {
    const d = T.draft;
    if (!d || d.pts.length < 2) return;
    T.plan = B.planRail(d.pts, d.mode, d.tracks, true, d.sys);
    T.locked = true;
    RT.UI.refreshPanel();
  };

  // ---------- drawing previews (world transform active) ----------
  T.draw = function (c, px) {
    const G = RT.G;
    c.lineCap = 'round'; c.lineJoin = 'round';
    const h = T.hover;
    const drawLinks = (links) => {
      for (const l of links || []) {
        c.strokeStyle = '#f2b134'; c.lineWidth = Math.max(px(4), 6);
        RT.R.strokePts(c, [[l.fx, l.fy], [l.x, l.y]]);
        c.beginPath(); c.arc(l.x, l.y, px(6), 0, 7); c.fillStyle = '#f2b134'; c.fill(); c.strokeStyle = '#222'; c.lineWidth = px(1.5); c.stroke();
      }
    };
    const drawJoins = (lines) => {
      for (const ln of lines || []) {
        if (ln.length < 2) continue;
        c.strokeStyle = '#f2b134'; c.lineWidth = Math.max(px(4), 6);
        RT.R.strokePts(c, ln.map((p) => [p[0], p[1]]));
        const e = ln[ln.length - 1];
        c.beginPath(); c.arc(e[0], e[1], px(6), 0, 7); c.fillStyle = '#f2b134'; c.fill(); c.strokeStyle = '#222'; c.lineWidth = px(1.5); c.stroke();
      }
    };
    const gusurMarks = (list) => {
      if (!list || !list.length) return;
      c.fillStyle = 'rgba(220,30,30,.85)';
      for (const b of list) { const s = Math.max(W.bldSize(b), px(3)); c.fillRect(W.bx[b] - s / 2, W.by[b] - s / 2, s, s); }
    };
    if (T.mode === 'bus' || T.mode === 'railline') {
      const d = T.draft;
      c.strokeStyle = d.color; c.lineWidth = px(T.mode === 'bus' ? 4 : 6); c.globalAlpha = 0.85;
      for (const l of d.legs) RT.R.strokePts(c, l.pts);
      c.globalAlpha = 1;
      for (const p of d.pts) { c.beginPath(); c.arc(p.x, p.y, px(6), 0, 7); c.fillStyle = '#fff'; c.fill(); c.lineWidth = px(2.5); c.strokeStyle = d.color; c.stroke(); }
      if (T.mode === 'bus' && h && h.node >= 0 && h.node !== undefined) {
        c.beginPath(); c.arc(W.nodeX[h.node], W.nodeY[h.node], px(7), 0, 7); c.strokeStyle = d.color; c.lineWidth = px(2); c.setLineDash([px(3), px(3)]); c.stroke(); c.setLineDash([]);
      }
      if (T.mode === 'railline' && h && h.stop) { c.beginPath(); c.arc(h.stop.x, h.stop.y, px(12), 0, 7); c.strokeStyle = d.color; c.lineWidth = px(3); c.stroke(); }
    } else if (T.mode === 'track') {
      const d = T.draft, M = B.MODES[d.mode];
      const pts = d.pts.map((p) => [p[0], p[1]]);
      const hovering = !T.locked && h && h.pt && pts.length;
      const waitingCtrl = d.draw === 'curve' && !d.ctrl;
      if (hovering && !waitingCtrl) for (const q of T.segmentTo(h.pt)) pts.push(q);
      if (T.plan) { gusurMarks(T.plan.gusur); drawJoins(T.plan.joins); drawLinks(T.plan.cross); }
      if (pts.length >= 2) {
        if (M.gusurR > 0) { c.strokeStyle = 'rgba(220,40,40,.15)'; c.lineWidth = M.gusurR * 2; RT.R.strokePts(c, pts); }
        c.strokeStyle = M.color; c.lineWidth = Math.max(px(4), 6);
        if (d.mode === 'tunnel') c.setLineDash([px(5), px(4)]);
        RT.R.strokePts(c, pts); c.setLineDash([]);
      }
      // curve guides: last point -> control -> cursor
      if (hovering && d.draw === 'curve') {
        const last = d.pts[d.pts.length - 1];
        const guide = d.ctrl ? [last, d.ctrl, h.pt] : [last, h.pt];
        c.strokeStyle = 'rgba(40,40,40,.55)'; c.lineWidth = px(1.5); c.setLineDash([px(4), px(4)]);
        RT.R.strokePts(c, guide); c.setLineDash([]);
        if (d.ctrl) { c.fillStyle = '#f2b134'; c.fillRect(d.ctrl[0] - px(5), d.ctrl[1] - px(5), px(10), px(10)); }
      }
      // only the clicked points get handles, not every curve sample
      const handles = d.marks.map((m) => d.pts[m - 1]).filter(Boolean);
      for (const p of handles) { c.beginPath(); c.arc(p[0], p[1], px(p[2] ? 6 : 4), 0, 7); c.fillStyle = p[2] ? '#2a9d8f' : '#fff'; c.fill(); c.strokeStyle = '#222'; c.lineWidth = px(1.5); c.stroke(); }
      if (!T.locked && h && h.pt) { c.beginPath(); c.arc(h.pt[0], h.pt[1], px(h.pt[2] ? 8 : 4), 0, 7); c.strokeStyle = h.pt[2] ? '#2a9d8f' : '#555'; c.lineWidth = px(2); c.stroke(); }
    } else if ((T.mode === 'station' || T.mode === 'react') && T.plan) {
      const p = T.plan;
      gusurMarks(p.gusur);
      if (p.kind === 'station') {
        const { ux, uy } = p, { hl, hw } = p.P;
        c.save(); c.translate(p.x, p.y); c.rotate(Math.atan2(uy, ux));
        c.fillStyle = p.errors.length ? 'rgba(200,50,50,.35)' : 'rgba(28,63,148,.35)';
        c.fillRect(-hl, -hw, 2 * hl, 2 * hw);
        c.strokeStyle = p.errors.length ? '#c0392b' : '#1c3f94'; c.lineWidth = px(2); c.strokeRect(-hl, -hw, 2 * hl, 2 * hw);
        c.restore();
        // the tracks that will get a platform
        for (const t of p.tracks || []) { c.beginPath(); c.arc(t.x, t.y, px(5), 0, 7); c.fillStyle = '#2a9d8f'; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = px(1.5); c.stroke(); }
      } else {
        c.strokeStyle = 'rgba(42,157,143,.9)'; c.lineWidth = Math.max(px(5), 8);
        for (const s of p.segs) RT.R.strokePts(c, s);
        // old bed given up to make room for the curve
        c.strokeStyle = 'rgba(120,120,120,.6)'; c.lineWidth = Math.max(px(3), 4); c.setLineDash([px(3), px(3)]);
        for (const id of p.trimmed || []) { const e = W.re[id]; RT.R.strokePts(c, [[W.rn[e.a].x, W.rn[e.a].y], [W.rn[e.b].x, W.rn[e.b].y]]); }
        c.setLineDash([]);
        drawLinks(p.links); drawJoins((p.joins || []).map((j) => j.line)); drawLinks(p.cross);
      }
    }
    void G;
  };
})();
