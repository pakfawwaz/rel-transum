// Game state, lines, the transit assignment model and the daily economy.
'use strict';
(function () {
  const W = RT.W;
  const S = (RT.S = {});

  S.VEH = {
    angkot: { name: 'Angkot', kind: 'bus', cap: 12, price: 280e6, opDay: 420e3, maxCls: 5, speedF: 1.0, fare: 4000, icon: '🚐' },
    bus: { name: 'Bus Sedang', kind: 'bus', cap: 40, price: 1.4e9, opDay: 1.5e6, maxCls: 4, speedF: 0.95, fare: 4000, icon: '🚌' },
    brt: { name: 'Bus Besar', kind: 'bus', cap: 85, price: 3.0e9, opDay: 2.6e6, maxCls: 3, speedF: 0.92, fare: 4000, icon: '🚍' },
    // rail vehicles: `systems` = rail systems (B.SYSTEMS) they can run on; speed = average km/h incl. stops
    krd: { name: 'KRD (4 kereta)', kind: 'rail', systems: ['heavy'], cap: 650, price: 48e9, opDay: 8e6, speed: 55, fare: 8000, icon: '🚆' },
    krl: { name: 'KRL (8 kereta)', kind: 'rail', systems: ['heavy'], cap: 1700, price: 135e9, opDay: 15e6, speed: 60, fare: 8000, icon: '🚈' },
    kajj: { name: 'KA Jarak Jauh', kind: 'rail', systems: ['heavy'], cap: 640, price: 95e9, opDay: 16e6, speed: 75, fare: 30000, icon: '🚂' },
    hsr: { name: 'Kereta Cepat (8 kereta)', kind: 'rail', systems: ['hsr'], cap: 600, price: 420e9, opDay: 55e6, speed: 220, fare: 60000, icon: '🚄' },
    mrt: { name: 'MRT (6 kereta)', kind: 'rail', systems: ['metro'], cap: 1900, price: 190e9, opDay: 22e6, speed: 45, fare: 10000, icon: '🚇' },
    lrt: { name: 'LRT (3 kereta)', kind: 'rail', systems: ['lrt'], cap: 480, price: 60e9, opDay: 6e6, speed: 45, fare: 7000, icon: '🚈' },
    tram: { name: 'Trem (3 seksi)', kind: 'rail', systems: ['tram', 'lrt'], cap: 230, price: 28e9, opDay: 3e6, speed: 18, fare: 5000, icon: '🚋' },
    mono: { name: 'Monorel (4 kereta)', kind: 'rail', systems: ['monorail'], cap: 520, price: 70e9, opDay: 8e6, speed: 40, fare: 8000, icon: '🚝' },
    maglev: { name: 'Maglev', kind: 'rail', systems: ['maglev'], cap: 800, price: 650e9, opDay: 85e6, speed: 300, fare: 90000, icon: '🧲' },
    apm: { name: 'People Mover', kind: 'rail', systems: ['apm'], cap: 160, price: 16e9, opDay: 1.8e6, speed: 30, fare: 3000, icon: '🚐' },
    funi: { name: 'Funikular (2 kabin)', kind: 'rail', systems: ['funicular'], cap: 120, price: 22e9, opDay: 2e6, speed: 14, fare: 15000, icon: '⛰' },
    cog: { name: 'Kereta Bergigi', kind: 'rail', systems: ['cog'], cap: 200, price: 38e9, opDay: 4e6, speed: 20, fare: 20000, icon: '⚙' },
    lori: { name: 'Lori Wisata', kind: 'rail', systems: ['narrow'], cap: 120, price: 9e9, opDay: 1.2e6, speed: 18, fare: 10000, icon: '🚂' },
    gondola: { name: 'Kereta Gantung (40 kabin)', kind: 'rail', systems: ['gondola'], cap: 320, price: 45e9, opDay: 3e6, speed: 18, fare: 20000, icon: '🚡' },
  };
  S.HALTE_COST = 60e6;
  S.LINE_PERMIT = 150e6;
  S.OP_MIN = 17 * 60; // operating minutes per day
  const VOT = 400;    // Rp per minute of travel time (perceived)
  const PEAK = 1.8;

  S.newGame = function () {
    const G = (RT.G = {
      version: 1, money: 2.5e12, day: 0, approval: 62, stops: [], lines: [], actions: [],
      nextLine: 1, month: blankMonth(), history: [], loan: 0, netDirty: true, lastAssignDay: -99,
    });
    initStations();
    return G;
  };
  function blankMonth() { return { rev: 0, pso: 0, op: 0, maint: 0, build: 0, gusur: 0, veh: 0, riders: 0, days: 0, interest: 0 }; }
  S.blankMonth = blankMonth;

  function initStations() {
    for (const s of W.osmStations) {
      const snap = W.snapRail(s.x, s.y, 160);
      if (!snap) continue;
      const n = W.railNodeAt(snap);
      if (RT.G.stops.some((t) => t.type === 'rail' && S.trackNodes(t).includes(n))) continue;
      const st = S.addStop({ type: 'rail', x: W.rn[n].x, y: W.rn[n].y, node: n, name: s.name.replace(/^Stasiun\s+/i, ''), osm: true, mode: 'grade' });
      S.attachTracks(st);
    }
  }
  // A station sits on every parallel track under its platform footprint (double track, station loops),
  // so trains on any of them can call there. s.node stays the main track; s.nodes lists all of them.
  S.STATION_HW = { osm: 30, grade: 18, elev: 12, tunnel: 9, street: 4, aerial: 8 };
  S.trackNodes = (s) => s.nodes || [s.node];
  // rail systems whose track passes through a station
  S.stationSystems = function (s) {
    const out = new Set();
    for (const n of S.trackNodes(s)) for (const k of W.rn[n].e) if (!W.re[k].dead) out.add(W.re[k].sys || 'heavy');
    return out;
  };
  S.attachTracks = function (s) {
    const N = W.rn[s.node];
    let ux = s.ux, uy = s.uy;
    if (ux === undefined) {
      const id = N.e.find((k) => !W.re[k].dead);
      if (id === undefined) { s.nodes = [s.node]; return s.nodes; }
      const e = W.re[id], A = W.rn[e.a], B = W.rn[e.b];
      ux = (B.x - A.x) / (e.len || 1); uy = (B.y - A.y) / (e.len || 1);
    }
    const hw = s.osm ? S.STATION_HW.osm : S.STATION_HW[s.mode] || 18;
    const nodes = [s.node];
    for (const t of W.tracksAt(N.x, N.y, ux, uy, hw)) {
      const snap = W.snapRail(t.x, t.y, 1); // re-snap: an earlier split may have replaced the edge
      if (!snap) continue;
      const n = W.railNodeAt(snap);
      if (!nodes.includes(n) && Math.abs((W.rn[n].x - N.x) * ux + (W.rn[n].y - N.y) * uy) < hw + 10) nodes.push(n);
    }
    s.nodes = nodes;
    return nodes;
  };
  S.addStop = function (s) {
    s.id = RT.G.stops.length;
    RT.G.stops.push(s);
    RT.G.netDirty = true;
    return s;
  };
  S.stationActive = function (st) { return S.trackNodes(st).some((n) => W.rn[n].e.some((id) => W.railUsable(W.re[id]))); };
  S.busStopAt = function (node) { return RT.G.stops.find((s) => s.type === 'bus' && s.node === node); };

  // ---------------- lines ----------------
  // line: {id, name, kind, veh, count, fare, color, stops:[ids], loop}
  // legs computed: [{from, to, pts, len, time}]
  S.computeLegs = function (kind, vehKey, stopIds, loop) {
    const v = S.VEH[vehKey];
    const seq = stopIds.slice();
    const visits = loop ? [...seq, seq[0]] : [...seq, ...seq.slice(0, -1).reverse()];
    const legs = [];
    for (let i = 1; i < visits.length; i++) {
      const a = RT.G.stops[visits[i - 1]], b = RT.G.stops[visits[i]];
      let r;
      if (kind === 'bus') {
        r = W.routeRoad(a.node, b.node, v.maxCls);
        if (!r) return { error: `Tidak ada jalan yang bisa dilalui ${v.name} dari ${a.name} ke ${b.name}` };
        r.time = r.time / v.speedF + 0.6;
      } else {
        // keep running on the track the train arrived on when that track continues; else any track
        const arrived = legs.length ? legs[legs.length - 1].endNode : undefined;
        const any = W.routeRail(S.trackNodes(a), S.trackNodes(b), v.systems);
        const same = arrived !== undefined ? W.routeRail(arrived, S.trackNodes(b), v.systems) : null;
        r = same && any && same.len <= any.len * 1.1 + 200 ? same : any;
        if (r) r.endNode = r.nodes[r.nodes.length - 1];
        if (!r) return { error: `${a.name} – ${b.name} tidak tersambung lewat rel ${v.systems.map((k) => RT.B.sys(k).name).join('/')}` };
        r.time = r.len / (v.speed / 3.6 * 60) + 1.8;
      }
      legs.push({ from: visits[i - 1], to: visits[i], pts: r.pts, len: r.len, time: r.time, endNode: r.endNode, edges: r.edges });
    }
    return { legs, visits };
  };
  S.lineGeometry = function (L) {
    const c = S.computeLegs(L.kind, L.veh, L.stops, L.loop);
    if (c.error) { L.broken = c.error; L.legs = []; L.visits = []; L.cycle = 1; return; }
    L.broken = null;
    L.legs = c.legs; L.visits = c.visits;
    L.len = c.legs.reduce((a, l) => a + l.len, 0);
    L.cycle = c.legs.reduce((a, l) => a + l.time, 0) + (L.kind === 'bus' ? 6 : 12);
    // flattened path for drawing and animation
    const pts = [], cum = [0];
    for (const l of c.legs) for (const p of l.pts) {
      if (pts.length) {
        const q = pts[pts.length - 1];
        const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
        if (d < 0.5) continue;
        cum.push(cum[cum.length - 1] + d);
      }
      pts.push(p);
    }
    L.path = pts; L.cum = cum;
    // Single track: trains can only pass each other at stations (or where the line is double), so the
    // longest single-track run sets a minimum headway: one train must clear it before the next enters.
    L.singleRun = 0; L.minHw = 0;
    if (L.kind === 'rail') {
      for (const l of c.legs) {
        let run = 0;
        for (const id of l.edges || []) {
          const e = W.re[id];
          if (e.tracks === 1) { run += e.len; L.singleRun = Math.max(L.singleRun, run); } else run = 0;
        }
      }
      if (L.singleRun > 0) L.minHw = 2 * (L.singleRun / (S.VEH[L.veh].speed / 3.6 * 60)) + 3;
    }
  };
  S.headway = (L) => Math.max(L.cycle / Math.max(1, L.count), L.minHw || 0);
  // trains beyond this add nothing on single track: they would just queue at the passing points
  S.usefulCount = (L) => (L.minHw ? Math.max(1, Math.floor(L.cycle / L.minHw)) : Infinity);
  S.capDay = (L) => (S.OP_MIN / S.headway(L)) * S.VEH[L.veh].cap;

  S.createLine = function (o) {
    const G = RT.G;
    const L = { id: G.nextLine++, name: o.name, kind: S.VEH[o.veh].kind, veh: o.veh, count: o.count, fare: o.fare ?? S.VEH[o.veh].fare, color: o.color, stops: o.stops, loop: !!o.loop, stats: null };
    S.lineGeometry(L);
    G.lines.push(L);
    G.netDirty = true;
    return L;
  };
  S.lineCostToCreate = function (vehKey, count, newHalte) {
    return S.VEH[vehKey].price * count + newHalte * S.HALTE_COST + S.LINE_PERMIT;
  };
  S.removeLine = function (L) {
    const G = RT.G;
    G.lines.splice(G.lines.indexOf(L), 1);
    const refund = S.VEH[L.veh].price * L.count * 0.45;
    S.earn(refund, 'veh');
    G.netDirty = true;
    return refund;
  };
  S.spend = function (amt, cat) { RT.G.money -= amt; RT.G.month[cat] = (RT.G.month[cat] || 0) + amt; };
  S.earn = function (amt, cat) { RT.G.money += amt; RT.G.month[cat] = (RT.G.month[cat] || 0) - amt; };

  // ---------------- transit network + assignment ----------------
  // nodes: 0..S-1 stops, then one platform node per (line, visit)
  let NET = null;
  S.buildNet = function () {
    const G = RT.G;
    const nS = G.stops.length;
    const adj = []; // per node: list of [to, cost, type, line, seg]
    for (let i = 0; i < nS; i++) adj.push([]);
    const lineInfo = [];
    for (const L of G.lines) {
      if (L.broken || !L.legs.length) continue;
      const v = S.VEH[L.veh];
      const hw = S.headway(L);
      const crowd = L.stats ? L.stats.crowdPen : 0;
      const railBonus = L.kind === 'rail' ? -4 : 0;
      const board = Math.min(hw / 2, 35) + 2 + L.fare / VOT + crowd + railBonus;
      const base = adj.length;
      const info = { L, base, n: L.visits.length, board: new Float64Array(L.visits.length), seg: new Float64Array(L.legs.length) };
      for (let i = 0; i < L.visits.length; i++) adj.push([]);
      for (let i = 0; i < L.visits.length; i++) {
        const s = L.visits[i], p = base + i;
        const last = i === L.visits.length - 1;
        if (!last) adj[s].push([p, Math.max(0.5, board), 1, lineInfo.length, i]);
        adj[p].push([s, 0, 3, lineInfo.length, i]);
        if (!last) adj[p].push([p + 1, L.legs[i].time, 2, lineInfo.length, i]);
      }
      lineInfo.push(info);
      void v;
    }
    // walking transfers between stops
    for (let i = 0; i < nS; i++) for (let j = i + 1; j < nS; j++) {
      const a = G.stops[i], b = G.stops[j];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d < 380) {
        const t = (d * 1.3) / 75 + 1;
        adj[i].push([j, t, 0, -1, 0]); adj[j].push([i, t, 0, -1, 0]);
      }
    }
    // cell access lists
    const nC = W.cW * W.cH;
    const access = new Array(nC);
    const served = G.stops.filter((s) => G.lines.some((L) => !L.broken && L.stops.includes(s.id)));
    // stop-centric: each stop visits only the cells within its reach
    const C = W.CELL;
    for (const s of served) {
      const R = s.type === 'bus' ? 550 : 3200;
      const i0 = Math.max(0, Math.floor((s.x - R) / C)), i1 = Math.min(W.cW - 1, Math.floor((s.x + R) / C));
      const j0 = Math.max(0, Math.floor((s.y - R) / C)), j1 = Math.min(W.cH - 1, Math.floor((s.y + R) / C));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const c = j * W.cW + i;
        const d = Math.hypot(s.x - W.cellX[c], s.y - W.cellY[c]);
        let w = -1;
        if (s.type === 'bus') { if (d < 550) w = (d * 1.3) / 75 + 0.5; }
        else if (d < 1100) w = (d * 1.3) / 75 + 2;
        else if (d < 3200) w = 6 + (d * 1.3) / 330 + 6000 / VOT; // ojol / feeder from the station
        if (w >= 0) (access[c] || (access[c] = [])).push([s.id, w, d < 1100 ? 1 : 0]);
      }
    }
    NET = { adj, lineInfo, access, nNodes: adj.length };
    G.netDirty = false;
  };

  S.coverage = () => (NET ? NET.access : null);

  // Gravity model: destination weight jobs * exp(-d^2 / 2σ^2). Its per-origin normaliser
  // D[o] = Σ_d jobs_d w(d) is a Gaussian blur of the jobs grid, done as two 1-D passes.
  const SIGMA = 5000;
  // long tail: a wide Gaussian (σ 25 km) for commuting between towns (Jogja–Solo, Wates, Wonosari);
  // LONG_W is set so these make up roughly a tenth of trips
  const SIGMA_L = 25000, LONG_W = 0.0045, COARSE = 2000;
  S.gravityWeight = (d2) => Math.exp(-d2 / (2 * SIGMA * SIGMA)) + LONG_W * Math.exp(-d2 / (2 * SIGMA_L * SIGMA_L));
  function longNorm() {
    // jobs summed into 2 km blocks, blurred with the wide kernel, read back per cell
    const f = COARSE / W.CELL, cw = Math.ceil(W.cW / f), ch = Math.ceil(W.cH / f);
    const J = new Float64Array(cw * ch);
    for (let y = 0; y < W.cH; y++) for (let x = 0; x < W.cW; x++) J[Math.floor(y / f) * cw + Math.floor(x / f)] += W.cellJobs[y * W.cW + x];
    const r = Math.ceil((3 * SIGMA_L) / COARSE), k = new Float64Array(2 * r + 1);
    for (let i = -r; i <= r; i++) k[i + r] = Math.exp(-((i * COARSE) ** 2) / (2 * SIGMA_L * SIGMA_L));
    const tmp = new Float64Array(cw * ch), out = new Float64Array(cw * ch);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      let s = 0;
      for (let i = Math.max(-r, -x); i <= Math.min(r, cw - 1 - x); i++) s += J[y * cw + x + i] * k[i + r];
      tmp[y * cw + x] = s;
    }
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      let s = 0;
      for (let i = Math.max(-r, -y); i <= Math.min(r, ch - 1 - y); i++) s += tmp[(y + i) * cw + x] * k[i + r];
      out[y * cw + x] = s;
    }
    return (c) => out[Math.floor(Math.floor(c / W.cW) / f) * cw + Math.floor((c % W.cW) / f)];
  }
  function* gravityNorm() { // generator: yields every few rows so it can be time-sliced
    const cw = W.cW, ch = W.cH, C = W.CELL, J = W.cellJobs;
    const r = Math.ceil((3 * SIGMA) / C);
    const k = new Float64Array(2 * r + 1);
    for (let i = -r; i <= r; i++) k[i + r] = Math.exp(-((i * C) ** 2) / (2 * SIGMA * SIGMA));
    const tmp = new Float64Array(cw * ch), out = new Float64Array(cw * ch);
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        let s = 0;
        for (let i = Math.max(-r, -x); i <= Math.min(r, cw - 1 - x); i++) s += J[y * cw + x + i] * k[i + r];
        tmp[y * cw + x] = s;
      }
      if (y % 24 === 23) yield;
    }
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        let s = 0;
        for (let i = Math.max(-r, -y); i <= Math.min(r, ch - 1 - y); i++) s += tmp[(y + i) * cw + x] * k[i + r];
        out[y * cw + x] = s;
      }
      if (y % 24 === 23) yield;
    }
    const long = longNorm();
    for (let c = 0; c < out.length; c++) out[c] += LONG_W * long(c);
    return out;
  }

  // commuters from beyond the map edge (one-way trips/day that would come in by rail)
  // commuters from outside DIY enter by rail at border gateways; the served station nearest
  // a gateway (within 8 km) picks them up
  S.REGIONS = [
    // the map box already holds Klaten and Solo, so the east gateway sits beyond Solo
    { name: 'Sragen – Madiun', lon: 110.87, lat: -7.56, trips: 3500, km: 25 },
    { name: 'Purworejo – Kutoarjo', lon: 109.99, lat: -7.85, trips: 4500, km: 20 },
    { name: 'Magelang', lon: 110.25, lat: -7.52, trips: 7000, km: 12 },
  ];
  S.regionalZones = function () {
    const G = RT.G, out = [], P = W.proj;
    const served = G.stops.filter((s) => s.type === 'rail' && G.lines.some((L) => !L.broken && L.stops.includes(s.id)));
    for (const r of S.REGIONS) {
      const gx = (r.lon - P.lonW) * P.kx, gy = (P.latN - r.lat) * P.ky;
      let best = null, bd = 8000;
      for (const s of served) {
        const d = Math.hypot(s.x - gx, s.y - gy);
        if (d < bd) { bd = d; best = s; }
      }
      if (best) out.push({ ...r, stop: best, km: r.km + bd / 1000 });
    }
    return out;
  };

  // The assignment is a generator so the game loop can run it a few ms per frame (S.assignStep);
  // S.assign runs it to completion. Results are written only at the end, so a half-done pass is invisible.
  S.assign = function () { const g = S.assignGen(); while (!g.next().done); };
  let job = null, gravCache = null;
  S.startAssign = function () { if (!NET || RT.G.netDirty) S.buildNet(); job = S.assignGen(); };
  S.assignStep = function (budgetMs) {
    if (!job) return false;
    const t0 = performance.now();
    while (performance.now() - t0 < budgetMs) if (job.next().done) { job = null; return true; }
    return false;
  };
  S.assignBusy = () => !!job;
  S.cancelAssign = () => { job = null; };
  S.assignGen = function* () {
    const G = RT.G;
    if (!NET) S.buildNet();
    const { adj, lineInfo, access, nNodes } = NET;
    const nC = W.cW * W.cH;
    const pop = W.cellPop, jobs = W.cellJobs, cx = W.cellX, cy = W.cellY;
    const dist = new Float64Array(nNodes), predE = new Int32Array(nNodes * 0 + nNodes), predN = new Int32Array(nNodes);
    const sink = new Float64Array(nNodes), flow = new Float64Array(nNodes);
    const order = new Int32Array(nNodes), rode = new Uint8Array(nNodes);
    const heap = new RT.Heap(512);
    const edgeFlowBoard = lineInfo.map((li) => new Float64Array(li.n));
    const edgeFlowSeg = lineInfo.map((li) => new Float64Array(li.n));
    const stopUse = new Float64Array(G.stops.length);
    let totalTrips = 0, transitTrips = 0, coveredPop = 0;
    // only destinations reachable by the network matter for transit trips
    const destCells = [];
    for (let c = 0; c < nC; c++) if (jobs[c] > 1 && access[c]) destCells.push(c);
    const predEdge = new Array(nNodes);
    // the normaliser only changes when buildings are demolished
    if (!gravCache || gravCache.v !== W.cellsVersion) { const v = W.cellsVersion; gravCache = { v, D: yield* gravityNorm() }; }
    const Dg = gravCache.D;

    // one origin: P trips/day from (ox,oy) entering the network via `acc`.
    // extraM: metres travelled before reaching the map (regional zones); mult scales trips (return legs)
    function runOrigin(oCell, ox, oy, P, acc, extraM, mult) {
      const D = Dg[oCell >= 0 ? oCell : W.cellIndex(ox, oy)];
      if (!(D > 0)) return;
      dist.fill(Infinity); sink.fill(0); rode.fill(0);
      heap.clear();
      for (const [s, w] of acc) if (w < dist[s]) { dist[s] = w; predN[s] = -1; predEdge[s] = null; heap.push(w, s); }
      let nOrd = 0;
      while (heap.n) {
        const u = heap.pop();
        if (heap.lastKey > dist[u]) continue;
        order[nOrd++] = u;
        for (const e of adj[u]) {
          const nd = dist[u] + e[1];
          if (nd < dist[e[0]]) { dist[e[0]] = nd; predN[e[0]] = u; predEdge[e[0]] = e; rode[e[0]] = rode[u] | (e[2] === 2 ? 1 : 0); heap.push(nd, e[0]); }
        }
      }
      for (const d of destCells) {
        if (d === oCell) continue;
        const acd = access[d];
        if (!acd) continue;
        const dd = Math.hypot(cx[d] - ox, cy[d] - oy);
        if (dd < 900 && !extraM) continue;
        let best = Infinity, bs = -1;
        for (const [s, w] of acd) { if (!rode[s]) continue; const t = dist[s] + w; if (t < best) { best = t; bs = s; } }
        if (bs < 0) continue;
        // alternative: own motorcycle / ojol through city traffic
        const dm = dd + extraM;
        const Cm = (dm * 1.35) / 330 + 8 + (dm / 1000 * 350 + 3000) / VOT;
        const share = 0.55 / (1 + Math.exp(0.085 * (best + (extraM ? extraM / 900 : 0) - Cm)));
        if (share < 0.004) continue;
        const trips = (P * jobs[d] * S.gravityWeight(dd * dd)) / D * share * mult;
        sink[bs] += trips;
        transitTrips += trips;
      }
      // push flows back through the shortest-path tree
      for (let k = 0; k < nNodes; k++) flow[k] = sink[k];
      for (let k = nOrd - 1; k >= 0; k--) {
        const u = order[k];
        const f = flow[u];
        if (f <= 0) continue;
        const e = predEdge[u];
        if (u < G.stops.length) stopUse[u] += f;
        if (!e) continue;
        if (e[2] === 1) edgeFlowBoard[e[3]][e[4]] += f;
        else if (e[2] === 2) edgeFlowSeg[e[3]][e[4]] += f;
        flow[predN[u]] += f;
      }
    }

    let work = 0;
    for (let o = 0; o < nC; o++) {
      if (pop[o] < 1) continue;
      const P = pop[o] * 1.7;
      totalTrips += P;
      const acc = access[o];
      if (!acc) continue;
      if (acc.some((a) => a[2])) coveredPop += pop[o];
      runOrigin(o, cx[o], cy[o], P, acc, 0, 1);
      if (++work % 12 === 0) yield;
    }
    // regional commuters from outside the map board at the served station nearest each edge
    for (const z of S.regionalZones()) {
      totalTrips += z.trips * 2;
      runOrigin(-1, z.stop.x, z.stop.y, z.trips, [[z.stop.id, 6]], z.km * 1000, 2);
    }

    // line stats + capacity
    for (const L of G.lines) L.stats = null;
    lineInfo.forEach((li, k) => {
      const L = li.L;
      let board = 0, maxLoad = 0, paxKm = 0;
      for (let i = 0; i < li.n; i++) {
        board += edgeFlowBoard[k][i];
        if (i < L.legs.length) { maxLoad = Math.max(maxLoad, edgeFlowSeg[k][i]); paxKm += edgeFlowSeg[k][i] * L.legs[i].len / 1000; }
      }
      const cap = S.capDay(L);
      const ratio = maxLoad > 0 ? (PEAK * maxLoad) / cap : 0;
      const served = Math.min(1, 1 / Math.max(ratio, 1e-9));
      const prev = L.stats;
      L.stats = {
        demand: board, riders: board * served, load: ratio, served, paxKm: paxKm * served,
        segLoad: Array.from(edgeFlowSeg[k]).slice(0, L.legs.length),
        crowdPen: Math.min(25, Math.max(0, (ratio - 0.85) * 10)),
      };
      void prev;
    });
    G.stopUse = stopUse;
    G.summary = {
      totalTrips, transitTrips, coveredPop, totalPop: W.totalPop,
      riders: G.lines.reduce((a, L) => a + (L.stats ? L.stats.riders : 0), 0),
    };
    G.lastAssignDay = G.day;
  };

  // ---------------- daily economy ----------------
  S.lineDaily = function (L) {
    const v = S.VEH[L.veh];
    const st = L.stats || { riders: 0 };
    const rev = st.riders * L.fare;
    const psoRate = RT.G.approval >= 25 ? (L.kind === 'rail' ? 3500 : 1500) : 0;
    const pso = st.riders * psoRate;
    const op = L.broken ? v.opDay * L.count * 0.3 : v.opDay * L.count;
    return { rev, pso, op, profit: rev + pso - op };
  };
  S.maintDaily = function () {
    let km = 0;
    for (const e of W.re) if (!e.dead && e.built) km += e.len / 1000 * (e.mode === 'tunnel' ? 3 : e.mode === 'elev' ? 1.8 : 1) * (e.tracks === 2 ? 1.5 : 1);
    let st = 0, halte = 0;
    for (const s of RT.G.stops) {
      if (s.type === 'rail' && !s.osm) st += s.mode === 'tunnel' ? 3 : s.mode === 'elev' ? 2 : 1;
      if (s.type === 'bus') halte++;
    }
    return km * 3.5e6 + st * 4e6 + halte * 60e3;
  };

  S.dayTick = function () {
    const G = RT.G;
    let rev = 0, pso = 0, op = 0, riders = 0;
    for (const L of G.lines) {
      const d = S.lineDaily(L);
      rev += d.rev; pso += d.pso; op += d.op;
      riders += L.stats ? L.stats.riders : 0;
    }
    const maint = S.maintDaily();
    const interest = G.loan * 0.075 / 365;
    G.money += rev + pso - op - maint - interest;
    const m = G.month;
    m.rev += rev; m.pso += pso; m.op += op; m.maint += maint; m.interest += interest; m.riders += riders; m.days++;
    // public approval drifts to a level set by how much of the city the network carries
    const share = G.summary ? G.summary.riders / Math.max(1, G.summary.totalTrips) : 0;
    const target = Math.min(92, 38 + share * 420 + Math.min(12, riders / 6000));
    G.approval += (target - G.approval) * 0.02;
    G.day++;
    const d0 = S.date(G.day - 1), d1 = S.date(G.day);
    if (d0.getMonth() !== d1.getMonth()) {
      G.history.push(Object.assign({ label: d0.toLocaleDateString('id-ID', { month: 'short', year: 'numeric' }) }, m));
      if (G.history.length > 36) G.history.shift();
      G.month = blankMonth();
      return 'month';
    }
    return null;
  };
  S.START = new Date(2027, 0, 1);
  S.date = (day) => new Date(S.START.getTime() + day * 86400000);
})();
