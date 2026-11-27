// Boot, game loop, save/load.
'use strict';
(function () {
  const W = RT.W, S = RT.S, B = RT.B, R = RT.R, T = RT.T, UI = RT.UI;
  RT.SAVE_KEY = 'reltransum-yogyakarta-v1';
  RT.speed = 1;
  const DAY_MS = 2500;

  RT.save = function () {
    const G = RT.G;
    const data = {
      version: 1, money: G.money, day: G.day, approval: G.approval, loan: G.loan, nextLine: G.nextLine,
      month: G.month, history: G.history, actions: G.actions,
      stops: G.stops.map((s) => ({ type: s.type, x: s.x, y: s.y, node: s.type === 'bus' ? s.node : undefined, name: s.name, osm: s.osm, mode: s.mode, ux: s.ux, uy: s.uy })),
      lines: G.lines.map((L) => ({ id: L.id, name: L.name, veh: L.veh, count: L.count, fare: L.fare, color: L.color, stops: L.stops, loop: L.loop })),
      cam: R.cam,
    };
    try { localStorage.setItem(RT.SAVE_KEY, JSON.stringify(data)); } catch (e) { /* storage unavailable */ }
  };
  function load() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(RT.SAVE_KEY) || 'null'); } catch (e) { d = null; }
    if (!d || d.version !== 1) return false;
    const G = S.newGame();
    B.replay(d.actions);
    Object.assign(G, { money: d.money, day: d.day, approval: d.approval, loan: d.loan || 0, nextLine: d.nextLine, month: d.month, history: d.history || [], actions: d.actions });
    G.stops = d.stops.map((s, i) => {
      const o = Object.assign({}, s, { id: i });
      if (s.type === 'rail') {
        const snap = W.snapRail(s.x, s.y, 3);
        o.node = snap ? W.railNodeAt(snap) : W.addRailNode(s.x, s.y);
      }
      return o;
    });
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
    const want = ['Yogyakarta', 'Lempuyangan', 'Maguwo'];
    const ids = want.map((n) => rail.find((s) => s.name.toLowerCase().startsWith(n.toLowerCase()))).filter(Boolean).map((s) => s.id);
    if (ids.length >= 2) {
      // extend west to the farthest connected station if any
      const west = rail.filter((s) => s.x < G.stops[ids[0]].x - 1500 && W.routeRail(s.node, G.stops[ids[0]].node)).sort((a, b) => a.x - b.x)[0];
      if (west) ids.unshift(west.id);
      const L = S.createLine({ name: 'KRL Commuter Jogja', veh: 'krl', count: 2, color: '#d7263d', stops: ids });
      if (L.broken) G.lines.pop();
    }
  }

  async function boot() {
    const status = document.querySelector('#loading p');
    try {
      status.textContent = 'Memuat peta Yogyakarta (OpenStreetMap)…';
      await W.load('data/yogyakarta.json');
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

  let last = performance.now(), dayAcc = 0, anim = 0, panelT = 0, dirtySince = 0;
  function frame(now) {
    const dt = Math.min(250, now - last);
    last = now;
    const G = RT.G;
    // network changes: rebuild geometry for rail lines (new track can open shorter paths) and reassign
    if (G.netDirty) {
      if (!dirtySince) dirtySince = now;
      if (now - dirtySince > 250 && !RT.dragging) {
        for (const L of G.lines) S.lineGeometry(L);
        S.buildNet(); S.assign();
        // second pass lets crowding feed back into choices
        S.buildNet(); S.assign();
        dirtySince = 0;
        UI.refresh();
      }
    }
    if (RT.speed > 0) {
      anim += (dt / 1000) * 3 * RT.speed;
      dayAcc += dt * RT.speed;
      while (dayAcc >= DAY_MS) {
        dayAcc -= DAY_MS;
        const ev = S.dayTick();
        if (G.day - G.lastAssignDay >= 7) { S.buildNet(); S.assign(); }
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
