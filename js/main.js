// Boot, game loop, save/load.
'use strict';
(function () {
  const W = RT.W, S = RT.S, B = RT.B, R = RT.R, T = RT.T, UI = RT.UI;
  RT.SAVE_KEY = 'reltransum-yogyakarta-v1';
  RT.speed = 1;
  const mapParam = new URLSearchParams(location.search).get('map');
  if (mapParam && /^[a-z0-9_-]+$/.test(mapParam)) RT.MAP_URL = `data/${mapParam}.json`;
  const DAY_MS = 2500;

  RT.save = function () {
    const G = RT.G;
    const data = {
      version: 1, map: W.id, proj: W.proj, dataBuilt: W.data.built || 'city-v1', money: G.money, day: G.day, approval: G.approval, loan: G.loan, nextLine: G.nextLine,
      month: G.month, history: G.history, actions: G.actions,
      stops: G.stops.map((s) => ({ type: s.type, x: s.x, y: s.y, node: s.type === 'bus' ? s.node : undefined, name: s.name, osm: s.osm, mode: s.mode, ux: s.ux, uy: s.uy })),
      lines: G.lines.map((L) => ({ id: L.id, name: L.name, veh: L.veh, count: L.count, fare: L.fare, color: L.color, stops: L.stops, loop: L.loop })),
      cam: R.cam,
    };
    try { localStorage.setItem(RT.SAVE_KEY, JSON.stringify(data)); } catch (e) { /* storage unavailable */ }
  };
  // saves made on another map extent (e.g. the old city-only map) are shifted into this map's metres
  const CITY_PROJ = { lonW: 110.31, latN: -7.72, kx: 111320 * Math.cos((-7.79 * Math.PI) / 180), ky: 110574 };
  function migrate(d) {
    const from = d.proj || CITY_PROJ, to = W.proj;
    const same = Math.abs(from.lonW - to.lonW) < 1e-9 && Math.abs(from.latN - to.latN) < 1e-9 && Math.abs(from.kx - to.kx) < 1e-6;
    if (same) return false;
    const fx = (x) => ((x / from.kx + from.lonW) - to.lonW) * to.kx;
    const fy = (y) => (to.latN - (from.latN - y / from.ky)) * to.ky;
    for (const a of d.actions) {
      if (a.pts) a.pts = a.pts.map((p) => [fx(p[0]), fy(p[1]), ...p.slice(2)]);
      if (a.x !== undefined) { a.x = fx(a.x); a.y = fy(a.y); }
    }
    for (const s of d.stops) { s.x = fx(s.x); s.y = fy(s.y); s.node = undefined; }
    if (d.cam) { d.cam.x = fx(d.cam.x); d.cam.y = fy(d.cam.y); }
    return true;
  }
  function load() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(RT.SAVE_KEY) || 'null'); } catch (e) { d = null; }
    if (!d || d.version !== 1) return false;
    const moved = migrate(d);
    // road node numbering changes whenever the map data is rebuilt: re-attach haltes by position
    if ((d.dataBuilt || 'city-v1') !== (W.data.built || 'city-v1')) for (const s of d.stops) if (s.type === 'bus') s.node = undefined;
    const G = S.newGame();
    const fresh = G.stops.slice(); // stations this map knows about
    B.replay(d.actions);
    Object.assign(G, { money: d.money, day: d.day, approval: d.approval, loan: d.loan || 0, nextLine: d.nextLine, month: d.month, history: d.history || [], actions: d.actions });
    G.stops = d.stops.map((s, i) => {
      const o = Object.assign({}, s, { id: i });
      if (s.type === 'rail') {
        const snap = W.snapRail(s.x, s.y, moved ? 12 : 3);
        o.node = snap ? W.railNodeAt(snap) : W.addRailNode(s.x, s.y);
        o.x = W.rn[o.node].x; o.y = W.rn[o.node].y;
      } else if (o.node === undefined || o.node >= W.nodeX.length) {
        // road graph was rebuilt: re-attach the halte to the nearest road node
        o.node = W.snapRoad(s.x, s.y, 60, 5);
        if (o.node >= 0) { o.x = W.nodeX[o.node]; o.y = W.nodeY[o.node]; }
      }
      return o;
    });
    for (const s of G.stops) if (s.type === 'rail') S.attachTracks(s);
    // stations that exist on this (bigger) map but weren't in the save
    for (const f of fresh) {
      if (G.stops.some((s) => s.type === 'rail' && Math.hypot(s.x - f.x, s.y - f.y) < 60)) continue;
      G.stops.push(Object.assign({}, f, { id: G.stops.length }));
    }
    for (const l of d.lines) {
      const L = Object.assign({ kind: S.VEH[l.veh].kind, stats: null }, l);
      S.lineGeometry(L);
      G.lines.push(L);
    }
    if (d.cam) Object.assign(R.cam, d.cam);
    G.netDirty = true;
    return true;
  }
  function starter() {
    // the real commuter service already runs: give the player a first KRL on it
    const G = RT.G;
    const rail = G.stops.filter((s) => s.type === 'rail' && S.stationActive(s));
    const find = (n) => rail.find((s) => s.name.toLowerCase() === n.toLowerCase()) || rail.find((s) => s.name.toLowerCase().startsWith(n.toLowerCase()));
    // KRL Yogyakarta–Solo Balapan, calling at every station along the real track
    const a = find('Yogyakarta'), b = find('Solo Balapan') || find('Brambanan');
    let ids = [];
    const path = a && b && W.routeRail(S.trackNodes(a), S.trackNodes(b));
    if (path) {
      // stations within 80 m of the path (double track: a station may sit on the other line), in path order
      const at = (s) => {
        let best = Infinity, pos = -1;
        for (let i = 1; i < path.pts.length; i++) {
          const q = RT.segDist(s.x, s.y, path.pts[i - 1][0], path.pts[i - 1][1], path.pts[i][0], path.pts[i][1]);
          if (q.d < best) { best = q.d; pos = i - 1 + q.t; }
        }
        return best < 80 ? pos : -1;
      };
      ids = rail.map((s) => [s, at(s)]).filter((p) => p[1] >= 0 && W.routeRail(S.trackNodes(p[0]), S.trackNodes(a))).sort((p, q) => p[1] - q[1]).map((p) => p[0].id);
    }
    if (ids.length < 2) ids = ['Yogyakarta', 'Lempuyangan', 'Maguwo', 'Brambanan'].map(find).filter(Boolean).map((s) => s.id);
    if (ids.length >= 2) {
      const L = S.createLine({ name: 'KRL Commuter Jogja–Solo', veh: 'krl', count: 4, color: '#d7263d', stops: ids });
      if (L.broken) G.lines.pop();
    }
  }

  async function boot() {
    const status = document.querySelector('#loading p');
    try {
      status.textContent = 'Memuat peta DI Yogyakarta (OpenStreetMap)…';
      await W.load(RT.MAP_URL || 'data/diy.json', (t) => { status.textContent = t; });
      status.textContent = 'Menyusun jaringan jalan & rel…';
      await new Promise((r) => setTimeout(r, 30));
      const cv = document.getElementById('map');
      R.init(cv);
      if (!load()) { S.newGame(); starter(); }
      T.bind(cv);
      UI.init();
      window.addEventListener('resize', () => R.resize());
      document.getElementById('loading').remove();
      if (!RT.G.history.length && RT.G.day === 0) { UI.open('help'); }
      requestAnimationFrame(frame);
    } catch (e) {
      console.error(e);
      status.textContent = 'Gagal memuat: ' + e.message;
    }
  }

  let last = performance.now(), dayAcc = 0, anim = 0, panelT = 0, dirtySince = 0, passesLeft = 0;
  function frame(now) {
    const dt = Math.min(250, now - last);
    last = now;
    const G = RT.G;
    // network changes: rebuild geometry for rail lines (new track can open shorter paths) and reassign
    if (G.netDirty) {
      if (!dirtySince) dirtySince = now;
      if (now - dirtySince > 250 && !RT.dragging) {
        for (const L of G.lines) S.lineGeometry(L);
        S.cancelAssign(); S.startAssign();
        passesLeft = 1; // a second pass lets crowding feed back into choices
        dirtySince = 0;
        UI.refresh();
      }
    }
    // ridership is recomputed a few ms per frame so the map never freezes
    if (S.assignBusy() && S.assignStep(7)) {
      if (passesLeft > 0) { passesLeft--; S.buildNet(); S.startAssign(); }
      else UI.refresh();
    }
    if (RT.speed > 0) {
      anim += (dt / 1000) * 3 * RT.speed;
      dayAcc += dt * RT.speed;
      while (dayAcc >= DAY_MS) {
        dayAcc -= DAY_MS;
        const ev = S.dayTick();
        if (G.day - G.lastAssignDay >= 7 && !S.assignBusy()) { S.buildNet(); S.startAssign(); }
        if (ev === 'month') {
          const m = G.history[G.history.length - 1];
          const net = m.rev + m.pso - m.op - m.maint - m.interest;
          UI.toast(`Laporan ${m.label}: operasional ${RT.fmtRp(net)}, ${RT.fmtNum(m.riders / Math.max(1, m.days))} pnp/hari`, net >= 0 ? 'good' : 'bad');
          RT.save();
        }
        if (G.money < -1e12 && !G.warnedBankrupt) { G.warnedBankrupt = true; UI.toast('Kas minus besar! Ambil pinjaman atau kurangi armada.', 'bad'); }
        UI.refreshTop();
      }
    }
    if (now - panelT > 1000) { panelT = now; if (T.mode === 'select') UI.refreshPanel(); }
    requestAnimationFrame(frame); // schedule first so one bad frame can't stop the game
    R.draw(anim);
  }
  window.addEventListener('beforeunload', () => { if (RT.G && !RT.resetting) RT.save(); });
  boot();
})();
