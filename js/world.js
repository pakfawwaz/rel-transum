// The city: real OSM roads (static graph), rail (mutable graph), buildings (demolishable), demand cells.
'use strict';
(function () {
  const W = (RT.W = {});

  // road classes: 0 arteri/trunk, 1 primer, 2 sekunder, 3 tersier, 4 lokal, 5 lingkungan
  W.ROAD_SPEED = [30, 24, 21, 18, 15, 12]; // km/h in city traffic (bus)
  W.ROAD_NAMES = ['Jalan arteri', 'Jalan primer', 'Jalan sekunder', 'Jalan tersier', 'Jalan lokal', 'Jalan lingkungan'];
  // building kinds: 0 rumah, 1 toko, 2 kantor/industri, 3 publik, 4 ibadah
  W.BLD_NAMES = ['rumah', 'toko', 'kantor', 'fasilitas publik', 'tempat ibadah'];
  W.CELL = 400;

  // format 1: one JSON with everything (city build); format 2: meta JSON + typed-array .bin (region build)
  W.load = async function (url, onProgress) {
    const d = await (await fetch(url)).json();
    W.data = d;
    W.id = d.id || 'yogyakarta';
    W.name = d.name; W.w = d.w; W.h = d.h; W.names = d.names;
    W.proj = { lonW: d.bbox[1], latN: d.bbox[2], kx: d.kx, ky: d.ky };
    if (d.format === 2) {
      if (onProgress) onProgress('Mengunduh jaringan jalan & bangunan…');
      const buf = await (await fetch(url.replace(/\.json$/, '.bin'))).arrayBuffer();
      const S = {};
      for (const s of d.sections) S[s.name] = new self[s.type](buf, s.offset, s.length);
      const nn = S.nodeX.length, Q = d.Q;
      W.nodeX = new Float64Array(nn); W.nodeY = new Float64Array(nn);
      for (let i = 0; i < nn; i++) { W.nodeX[i] = S.nodeX[i] * Q; W.nodeY[i] = S.nodeY[i] * Q; }
      // decode ways: meta = cls | (ow+1)<<3 | (name+1)<<5, refs = zigzag varint deltas
      const roads = new Array(S.wayMeta.length), R = S.wayRefs;
      let p = 0, prev = 0;
      for (let w = 0; w < roads.length; w++) {
        const m = S.wayMeta[w], cnt = S.wayCnt[w];
        const r = new Array(3 + cnt);
        r[0] = m & 7; r[1] = (m >>> 5) - 1; r[2] = ((m >>> 3) & 3) - 1;
        for (let k = 0; k < cnt; k++) {
          let z = 0, mul = 1, b;
          do { b = R[p++]; z += (b & 127) * mul; mul *= 128; } while (b & 128);
          prev += z % 2 ? -(z + 1) / 2 : z / 2;
          r[3 + k] = prev;
        }
        roads[w] = r;
      }
      d.roads = roads;
      d.bldArrays = { x: S.bldX, y: S.bldY, k: S.bldK, Q };
    } else {
      const nn = d.nodes.length / 2;
      W.nodeX = new Float64Array(nn); W.nodeY = new Float64Array(nn);
      for (let i = 0; i < nn; i++) { W.nodeX[i] = d.nodes[2 * i]; W.nodeY[i] = d.nodes[2 * i + 1]; }
    }
    if (onProgress) onProgress('Menyusun graf jalan…');
    await new Promise((r) => setTimeout(r, 0));
    buildRoads(d);
    buildBuildings(d);
    buildRail(d);
    buildCells(d);
    W.places = (d.places || []).map((p) => ({ x: p[0], y: p[1], rank: p[2], name: d.names[p[3]] }));
    W.placesByRank = W.places.slice().sort((a, b) => a.rank - b.rank);
    W.water = d.water.map((w) => {
      const pts = w.slice(2), box = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < pts.length; i += 2) {
        box[0] = Math.min(box[0], pts[i]); box[1] = Math.min(box[1], pts[i + 1]);
        box[2] = Math.max(box[2], pts[i]); box[3] = Math.max(box[3], pts[i + 1]);
      }
      return { kind: w[0], name: d.names[w[1]], pts, box };
    });
  };

  // ---------------- roads ----------------
  function buildRoads(d) {
    const nn = W.nodeX.length;
    const from = [], to = [], cls = [], name = [];
    W.nodeCls = new Uint8Array(nn).fill(9);
    for (const r of d.roads) {
      const c = r[0], nm = r[1], ow = r[2];
      for (let i = 4; i < r.length; i++) {
        const a = r[i - 1], b = r[i];
        if (ow >= 0) { from.push(a); to.push(b); cls.push(c); name.push(nm); }
        if (ow <= 0) { from.push(b); to.push(a); cls.push(c); name.push(nm); }
        if (c < W.nodeCls[a]) W.nodeCls[a] = c;
        if (c < W.nodeCls[b]) W.nodeCls[b] = c;
      }
    }
    const m = from.length;
    const start = new Int32Array(nn + 1);
    for (let i = 0; i < m; i++) start[from[i] + 1]++;
    for (let i = 0; i < nn; i++) start[i + 1] += start[i];
    const fill = start.slice(0, nn);
    const eTo = new Int32Array(m), eLen = new Float32Array(m), eCls = new Uint8Array(m), eName = new Int32Array(m);
    for (let i = 0; i < m; i++) {
      const k = fill[from[i]]++;
      eTo[k] = to[i]; eCls[k] = cls[i]; eName[k] = name[i];
      eLen[k] = Math.hypot(W.nodeX[to[i]] - W.nodeX[from[i]], W.nodeY[to[i]] - W.nodeY[from[i]]);
    }
    Object.assign(W, { rStart: start, rTo: eTo, rLen: eLen, rCls: eCls, rName: eName });
    let mx = 0;
    for (let i = 0; i < m; i++) if (eCls[i] <= 3 && eLen[i] > mx) mx = eLen[i];
    W.maxRoadEdge = Math.min(mx, 3000);

    // snap grid of road nodes (CSR: gridStart/gridItems)
    const G = 150;
    W.rgW = Math.ceil(W.w / G) + 1; W.rgH = Math.ceil(W.h / G) + 1; W.rgSize = G;
    const nc = W.rgW * W.rgH, cellOf = new Int32Array(nn).fill(-1), gs = new Int32Array(nc + 1);
    for (let i = 0; i < nn; i++) {
      if (W.nodeCls[i] === 9) continue;
      const gx = Math.floor(W.nodeX[i] / G), gy = Math.floor(W.nodeY[i] / G);
      if (gx >= 0 && gy >= 0 && gx < W.rgW && gy < W.rgH) { cellOf[i] = gy * W.rgW + gx; gs[cellOf[i] + 1]++; }
    }
    for (let c = 0; c < nc; c++) gs[c + 1] += gs[c];
    const gf = gs.slice(0, nc), gi = new Int32Array(gs[nc]);
    for (let i = 0; i < nn; i++) if (cellOf[i] >= 0) gi[gf[cellOf[i]]++] = i;
    W.rgStart = gs; W.rgItems = gi;
    W.roads = d.roads;
  }
  // visit road nodes in grid cells overlapping a box
  W.forRoadNodesInBox = function (x0, y0, x1, y1, fn) {
    const G = W.rgSize;
    const i0 = Math.max(0, Math.floor(x0 / G)), i1 = Math.min(W.rgW - 1, Math.floor(x1 / G));
    const j0 = Math.max(0, Math.floor(y0 / G)), j1 = Math.min(W.rgH - 1, Math.floor(y1 / G));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = j * W.rgW + i;
      for (let k = W.rgStart[c]; k < W.rgStart[c + 1]; k++) fn(W.rgItems[k]);
    }
  };

  W.snapRoad = function (x, y, maxD, maxCls) {
    const G = W.rgSize, r = Math.ceil(maxD / G);
    const gx = Math.floor(x / G), gy = Math.floor(y / G);
    let best = -1, bd = maxD;
    for (let j = gy - r; j <= gy + r; j++) for (let i = gx - r; i <= gx + r; i++) {
      if (i < 0 || j < 0 || i >= W.rgW || j >= W.rgH) continue;
      const c = j * W.rgW + i;
      for (let k = W.rgStart[c]; k < W.rgStart[c + 1]; k++) {
        const n = W.rgItems[k];
        if (W.nodeCls[n] > maxCls) continue;
        const dd = Math.hypot(W.nodeX[n] - x, W.nodeY[n] - y);
        if (dd < bd) { bd = dd; best = n; }
      }
    }
    return best;
  };
  W.roadNameAt = function (n) {
    for (let k = W.rStart[n]; k < W.rStart[n + 1]; k++) if (W.rName[k] >= 0) return W.names[W.rName[k]];
    return '';
  };

  // A* on the road graph. maxCls: widest class the vehicle may not exceed (bus besar can't use gang).
  const heap = new RT.Heap(4096);
  let gScore = null, prevE = null, prevN = null, seen = null, stamp = 0;
  W.routeRoad = function (a, b, maxCls) {
    const nn = W.nodeX.length;
    if (!gScore) { gScore = new Float64Array(nn); prevN = new Int32Array(nn); seen = new Int32Array(nn); }
    stamp++;
    heap.clear();
    const bx = W.nodeX[b], by = W.nodeY[b];
    const vmax = W.ROAD_SPEED[0] / 3.6 * 60; // m/min
    gScore[a] = 0; seen[a] = stamp; prevN[a] = -1;
    heap.push(Math.hypot(W.nodeX[a] - bx, W.nodeY[a] - by) / vmax, a);
    const closed = new Set();
    while (heap.n) {
      const u = heap.pop();
      if (u === b) break;
      if (closed.has(u)) continue;
      closed.add(u);
      for (let k = W.rStart[u]; k < W.rStart[u + 1]; k++) {
        const c = W.rCls[k];
        if (c > maxCls) continue;
        const v = W.rTo[k];
        const t = gScore[u] + W.rLen[k] / (W.ROAD_SPEED[c] / 3.6 * 60);
        if (seen[v] !== stamp || t < gScore[v]) {
          seen[v] = stamp; gScore[v] = t; prevN[v] = u;
          heap.push(t + Math.hypot(W.nodeX[v] - bx, W.nodeY[v] - by) / vmax, v);
        }
      }
    }
    if (seen[b] !== stamp) return null;
    const nodes = [];
    for (let n = b; n !== -1; n = prevN[n]) nodes.push(n);
    nodes.reverse();
    let len = 0;
    for (let i = 1; i < nodes.length; i++) len += Math.hypot(W.nodeX[nodes[i]] - W.nodeX[nodes[i - 1]], W.nodeY[nodes[i]] - W.nodeY[nodes[i - 1]]);
    return { nodes, len, time: gScore[b], pts: nodes.map((n) => [W.nodeX[n], W.nodeY[n]]) };
  };

  // ---------------- buildings ----------------
  function buildBuildings(d) {
    const A = d.bldArrays;
    const n = A ? A.x.length : d.bld.length / 3;
    W.bN = n;
    W.bx = new Float32Array(n); W.by = new Float32Array(n);
    W.bk = new Uint8Array(n); W.bl = new Uint8Array(n); W.alive = new Uint8Array(n).fill(1);
    for (let i = 0; i < n; i++) {
      const kl = A ? A.k[i] : d.bld[3 * i + 2];
      W.bx[i] = A ? A.x[i] * A.Q : d.bld[3 * i]; W.by[i] = A ? A.y[i] * A.Q : d.bld[3 * i + 1];
      W.bk[i] = Math.floor(kl / 10); W.bl[i] = Math.max(1, kl % 10);
    }
    const G = 100;
    W.bgSize = G; W.bgW = Math.ceil(W.w / G) + 1; W.bgH = Math.ceil(W.h / G) + 1;
    const cells = W.bgW * W.bgH;
    const start = new Int32Array(cells + 1);
    const cellOf = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const gx = Math.min(W.bgW - 1, Math.max(0, Math.floor(W.bx[i] / G)));
      const gy = Math.min(W.bgH - 1, Math.max(0, Math.floor(W.by[i] / G)));
      cellOf[i] = gy * W.bgW + gx; start[cellOf[i] + 1]++;
    }
    for (let i = 0; i < cells; i++) start[i + 1] += start[i];
    const fill = start.slice(0, cells), items = new Int32Array(n);
    for (let i = 0; i < n; i++) items[fill[cellOf[i]]++] = i;
    W.bgStart = start; W.bgItems = items;
  }
  W.bldSize = (i) => (W.bk[i] === 0 ? 9 : 15) * (W.bl[i] > 1 ? 1.25 : 1);

  W.forBuildingsInBox = function (x0, y0, x1, y1, fn) {
    const G = W.bgSize;
    const i0 = Math.max(0, Math.floor(x0 / G)), i1 = Math.min(W.bgW - 1, Math.floor(x1 / G));
    const j0 = Math.max(0, Math.floor(y0 / G)), j1 = Math.min(W.bgH - 1, Math.floor(y1 / G));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = j * W.bgW + i;
      for (let k = W.bgStart[c]; k < W.bgStart[c + 1]; k++) {
        const b = W.bgItems[k];
        if (W.alive[b]) fn(b);
      }
    }
  };
  // buildings whose footprint touches a corridor of half-width r around a polyline [[x,y],...]
  W.buildingsAlong = function (pts, r) {
    const out = new Set();
    if (r <= 0) return [];
    for (let s = 1; s < pts.length; s++) {
      const [ax, ay] = pts[s - 1], [bx, by] = pts[s];
      const pad = r + 12;
      W.forBuildingsInBox(Math.min(ax, bx) - pad, Math.min(ay, by) - pad, Math.max(ax, bx) + pad, Math.max(ay, by) + pad, (b) => {
        if (out.has(b)) return;
        if (RT.segDist(W.bx[b], W.by[b], ax, ay, bx, by).d <= r + W.bldSize(b) / 2) out.add(b);
      });
    }
    return [...out];
  };
  // buildings inside an oriented rectangle centred at (cx,cy), direction (ux,uy), half length hl, half width hw
  W.buildingsInRect = function (cx, cy, ux, uy, hl, hw) {
    const out = [], R = hl + hw + 12;
    W.forBuildingsInBox(cx - R, cy - R, cx + R, cy + R, (b) => {
      const dx = W.bx[b] - cx, dy = W.by[b] - cy, h = W.bldSize(b) / 2;
      if (Math.abs(dx * ux + dy * uy) <= hl + h && Math.abs(-dx * uy + dy * ux) <= hw + h) out.push(b);
    });
    return out;
  };

  // compensation per building (Rp)
  W.GUSUR_COST = [450e6, 900e6, 2.2e9, 6e9, 4e9];
  W.GUSUR_ANGER = [0.07, 0.12, 0.25, 2.0, 3.0]; // kepuasan warga lost per building
  W.gusurSummary = function (list) {
    const cnt = [0, 0, 0, 0, 0];
    let cost = 0, anger = 0, people = 0;
    for (const b of list) {
      const k = W.bk[b];
      cnt[k]++;
      cost += W.GUSUR_COST[k] * (1 + 0.35 * (W.bl[b] - 1));
      anger += W.GUSUR_ANGER[k];
      if (k === 0) people += 4.2 * W.bl[b];
    }
    return { cnt, cost, anger, people, n: list.length };
  };
  W.cellsVersion = 0;
  W.demolish = function (list) {
    if (list.length) W.cellsVersion++;
    for (const b of list) {
      if (!W.alive[b]) continue;
      W.alive[b] = 0;
      addToCell(b, -1);
    }
  };

  // ---------------- demand cells ----------------
  const POP = [4.2, 1.2, 0, 0, 0]; // residents per building level
  const JOBS = [0.25, 5, 18, 22, 2];
  const POI_JOBS = [45, 350, 260, 220, 450, 35, 40, 5, 4];
  function addToCell(b, sign) {
    const c = W.cellIndex(W.bx[b], W.by[b]);
    if (c < 0) return;
    const lv = W.bl[b], k = W.bk[b];
    W.cellPop[c] += sign * POP[k] * lv * W.popScale;
    W.cellJobs[c] += sign * JOBS[k] * lv * W.jobScale;
  }
  W.cellIndex = function (x, y) {
    const i = Math.floor(x / W.CELL), j = Math.floor(y / W.CELL);
    if (i < 0 || j < 0 || i >= W.cW || j >= W.cH) return -1;
    return j * W.cW + i;
  };
  function buildCells(d) {
    W.cW = Math.ceil(W.w / W.CELL); W.cH = Math.ceil(W.h / W.CELL);
    const n = W.cW * W.cH;
    W.cellPop = new Float32Array(n); W.cellJobs = new Float32Array(n);
    W.cellX = new Float32Array(n); W.cellY = new Float32Array(n);
    for (let j = 0; j < W.cH; j++) for (let i = 0; i < W.cW; i++) {
      W.cellX[j * W.cW + i] = (i + 0.5) * W.CELL; W.cellY[j * W.cW + i] = (j + 0.5) * W.CELL;
    }
    W.jobScale = 1; W.popScale = 1;
    for (let b = 0; b < W.bN; b++) addToCell(b, 1);
    for (const p of d.pois) {
      const c = W.cellIndex(p[0], p[1]);
      if (c >= 0) W.cellJobs[c] += POI_JOBS[p[2]];
    }
    let P = 0, J = 0;
    for (let c = 0; c < n; c++) P += W.cellPop[c];
    // many rural OSM "buildings" are sheds/kandang: scale to the region's real population
    if (d.popTarget && P > 0) {
      W.popScale = d.popTarget / P;
      for (let c = 0; c < n; c++) W.cellPop[c] *= W.popScale;
      P = d.popTarget;
    }
    // normalise: jobs + activities ~ 55% of residents
    for (let c = 0; c < n; c++) J += W.cellJobs[c];
    const s = (0.55 * P) / Math.max(1, J);
    for (let c = 0; c < n; c++) W.cellJobs[c] *= s;
    W.jobScale = s;
    W.totalPop = P;
  }

  // ---------------- rail (mutable graph) ----------------
  // edge: {a, b, len, st, mode, built, name}
  //  st: 0 aktif, 1 dalam konstruksi, 2 jalur mati, 3 emplasemen (aktif)
  //  mode: 'grade' | 'elev' | 'tunnel'
  function buildRail(d) {
    W.rn = []; W.re = [];
    const map = new Map();
    const node = (p) => {
      if (map.has(p)) return map.get(p);
      const i = W.addRailNode(W.nodeX[p], W.nodeY[p]);
      map.set(p, i);
      return i;
    };
    for (const r of d.rail) {
      const st = r[0] & 15, sys = W.SYS_CODE[r[0] >> 4] || 'heavy', nm = r[1];
      for (let i = 3; i < r.length; i++) {
        const a = node(r[i - 1]), b = node(r[i]);
        if (a !== b) W.re[W.addRailEdge(a, b, st, 'grade', false, nm)].sys = sys;
      }
    }
    W.osmStations = d.stations.map((s) => ({ x: s[0], y: s[1], name: d.names[s[2]], halt: s[3] === 1 }));
  }
  // rail systems; the code order matches the data build (tools/build.html SYS_OF)
  W.SYS_CODE = ['heavy', 'hsr', 'metro', 'lrt', 'tram', 'monorail', 'maglev', 'apm', 'funicular', 'cog', 'narrow', 'gondola'];
  W.sysOf = (e) => e.sys || 'heavy';
  W.addRailNode = function (x, y) { W.rn.push({ x, y, e: [] }); return W.rn.length - 1; };
  W.addRailEdge = function (a, b, st, mode, built, name = -1) {
    const A = W.rn[a], B = W.rn[b];
    const e = { a, b, len: Math.hypot(B.x - A.x, B.y - A.y), st, mode, built, name, dead: false, sys: 'heavy' };
    W.re.push(e);
    const id = W.re.length - 1;
    A.e.push(id); B.e.push(id);
    return id;
  };
  W.railUsable = (e) => !e.dead && (e.st === 0 || e.st === 3);

  W.snapRail = function (x, y, maxD, filter) {
    let best = null;
    for (let i = 0; i < W.re.length; i++) {
      const e = W.re[i];
      if (e.dead || (filter && !filter(e, i))) continue;
      const A = W.rn[e.a], B = W.rn[e.b];
      if (Math.min(A.x, B.x) - maxD > x || Math.max(A.x, B.x) + maxD < x || Math.min(A.y, B.y) - maxD > y || Math.max(A.y, B.y) + maxD < y) continue;
      const s = RT.segDist(x, y, A.x, A.y, B.x, B.y);
      if (s.d <= maxD && (!best || s.d < best.d)) best = { edge: i, t: s.t, x: s.x, y: s.y, d: s.d };
    }
    return best;
  };
  // returns a rail node at the snapped position, splitting the edge when needed
  W.railNodeAt = function (snap) {
    const e = W.re[snap.edge];
    const A = W.rn[e.a], B = W.rn[e.b];
    if (snap.t * e.len < 6) return e.a;
    if ((1 - snap.t) * e.len < 6) return e.b;
    const m = W.addRailNode(snap.x, snap.y);
    e.dead = true;
    A.e.splice(A.e.indexOf(snap.edge), 1); B.e.splice(B.e.indexOf(snap.edge), 1);
    for (const [p, q] of [[e.a, m], [m, e.b]]) {
      const ne = W.re[W.addRailEdge(p, q, e.st, e.mode, e.built, e.name)];
      ne.tracks = e.tracks; ne.sys = e.sys;
    }
    return m;
  };
  W.otherEnd = (e, n) => (e.a === n ? e.b : e.a);

  // Dijkstra on usable rail edges; returns node path + edge list
  // Trains can't take a hairpin: search over directed edges and refuse turns sharper than MAX_TURN
  // between consecutive edges (they may still reverse at the stops at either end of a leg).
  W.MAX_TURN = 80;
  W.STATION_YARD = 350; // inside a station's throat trains may switch tracks / reverse freely
  let yardKey = '', yard = null;
  function inYard(v) {
    const stops = RT.G ? RT.G.stops : [];
    const key = W.rn.length + '|' + stops.length;
    if (key !== yardKey) {
      yardKey = key;
      yard = new Uint8Array(W.rn.length);
      const rs = stops.filter((s) => s.type === 'rail');
      for (let i = 0; i < W.rn.length; i++) {
        const n = W.rn[i];
        for (const s of rs) if (Math.abs(s.x - n.x) < W.STATION_YARD && Math.hypot(s.x - n.x, s.y - n.y) < W.STATION_YARD) { yard[i] = 1; break; }
      }
    }
    return yard[v] === 1;
  }
  // a, b: a node or an array of nodes (a station's tracks); the route may leave from / arrive at any of them
  // systems: rail systems the train can run on (undefined = any)
  W.routeRail = function (a, b, systems) {
    const As = Array.isArray(a) ? a : [a], Bs = new Set(Array.isArray(b) ? b : [b]);
    const sysSet = systems ? new Set(systems) : null;
    const usable = (e) => W.railUsable(e) && (!sysSet || sysSet.has(e.sys || 'heavy'));
    const cosTram = Math.cos((110 * Math.PI) / 180); // trams take street corners
    const common = As.find((n) => Bs.has(n));
    if (common !== undefined) return { nodes: [common], edges: [], len: 0, pts: [[W.rn[common].x, W.rn[common].y]] };
    const m = W.re.length * 2; // state s = edge*2 + dir; dir 0 = travelling a->b
    const dist = new Float64Array(m).fill(Infinity), prev = new Int32Array(m).fill(-1);
    const h = new RT.Heap(512);
    const cosMax = Math.cos((W.MAX_TURN * Math.PI) / 180);
    const head = (s) => { const e = W.re[s >> 1]; return (s & 1) ? e.a : e.b; };
    const tail = (s) => { const e = W.re[s >> 1]; return (s & 1) ? e.b : e.a; };
    for (const a0 of As) for (const id of W.rn[a0].e) {
      const e = W.re[id];
      if (!usable(e)) continue;
      const s = id * 2 + (e.a === a0 ? 0 : 1);
      if (e.len < dist[s]) { dist[s] = e.len; h.push(e.len, s); }
    }
    let goal = -1;
    while (h.n) {
      const s = h.pop();
      if (h.lastKey > dist[s]) continue;
      const v = head(s);
      if (Bs.has(v)) { goal = s; break; }
      const U = W.rn[tail(s)], V = W.rn[v];
      const free = inYard(v);
      const ix = V.x - U.x, iy = V.y - U.y, il = Math.hypot(ix, iy) || 1;
      for (const id of V.e) {
        if (id === s >> 1) continue;
        const e = W.re[id];
        if (!usable(e)) continue;
        const dir = e.a === v ? 0 : 1, w = W.rn[dir ? e.a : e.b];
        const ox = w.x - V.x, oy = w.y - V.y, ol = Math.hypot(ox, oy) || 1;
        const sharp = il > 0.5 && ol > 0.5 && (ix * ox + iy * oy) / (il * ol) < (e.sys === 'tram' ? cosTram : cosMax);
        if (sharp && !free) continue; // too sharp for open line
        const t = id * 2 + dir, nd = dist[s] + e.len + (sharp ? 400 : 0); // yard shunt: allowed but avoided
        if (nd < dist[t]) { dist[t] = nd; prev[t] = s; h.push(nd, t); }
      }
    }
    if (goal < 0) return null;
    const edges = [], nodes = [head(goal)];
    for (let s = goal; s >= 0; s = prev[s]) { edges.push(s >> 1); nodes.push(tail(s)); }
    nodes.reverse(); edges.reverse();
    const len = edges.reduce((acc, id) => acc + W.re[id].len, 0); // real length, without shunt penalties
    return { nodes, edges, len, pts: nodes.map((i) => [W.rn[i].x, W.rn[i].y]) };
  };

  // All tracks running through a station footprint centred at (x,y) along (ux,uy): one snap per
  // parallel track (clustered by lateral offset), nearest first. Crossovers/branches at an angle are skipped.
  W.tracksAt = function (x, y, ux, uy, hw) {
    const found = [];
    for (let i = 0; i < W.re.length; i++) {
      const e = W.re[i];
      if (e.dead) continue;
      const A = W.rn[e.a], B = W.rn[e.b];
      if (Math.min(A.x, B.x) - hw > x || Math.max(A.x, B.x) + hw < x || Math.min(A.y, B.y) - hw > y || Math.max(A.y, B.y) + hw < y) continue;
      const q = RT.segDist(x, y, A.x, A.y, B.x, B.y);
      if (q.d > hw) continue;
      if (Math.abs(((B.x - A.x) * ux + (B.y - A.y) * uy) / (e.len || 1)) < 0.87) continue; // not parallel (>30°)
      const off = (q.x - x) * -uy + (q.y - y) * ux; // signed sideways offset
      found.push({ edge: i, t: q.t, x: q.x, y: q.y, d: q.d, off });
    }
    found.sort((p, q) => p.d - q.d);
    const out = [];
    for (const f of found) if (!out.some((o) => Math.abs(o.off - f.off) < 2.5)) out.push(f);
    return out;
  };

  // contiguous chain of edges with the same status as `id`, stopping at junctions
  // grows outward from `id` over edges of the same status (nearest first) up to maxLen metres
  W.railChain = function (id, maxLen = 6000) {
    const st = W.re[id].st;
    const out = new Set([id]);
    let total = W.re[id].len;
    const h = new RT.Heap(64);
    const dist = new Map();
    for (const n of [W.re[id].a, W.re[id].b]) { dist.set(n, 0); h.push(0, n); }
    while (h.n && total < maxLen) {
      const n = h.pop();
      const d0 = h.lastKey;
      if (d0 > dist.get(n)) continue;
      for (const k of W.rn[n].e) {
        const e = W.re[k];
        if (e.dead || e.st !== st || out.has(k)) continue;
        out.add(k); total += e.len;
        const m = W.otherEnd(e, n), nd = d0 + e.len;
        if (!dist.has(m) || nd < dist.get(m)) { dist.set(m, nd); h.push(nd, m); }
        if (total >= maxLen) break;
      }
    }
    return [...out];
  };

  // Wesel otomatis: for each dangling end among `nodes`, find where to join usable track ahead of it.
  // Looks a little ahead along the end's own direction so the join is a gentle merge, not a right angle.
  // Returns [{n, x, y, snap, len}] without changing the graph.
  // `chain`: edge ids that count as live even if still marked dead/mati (the part being reactivated)
  W.findLinks = function (nodes, chain, maxD = 70) {
    const out = [];
    const ch = new Set(chain || []);
    const isLive = (k) => !W.re[k].dead && (W.re[k].st !== 2 || ch.has(k));
    for (const n of new Set(nodes)) {
      const live = W.rn[n].e.filter(isLive);
      if (live.length !== 1) continue; // not a dangling end
      const e0 = W.re[live[0]], o = W.rn[W.otherEnd(e0, n)], N = W.rn[n];
      const sys = e0.sys || 'heavy'; // only join track of the same rail system
      const best = W.linkFrom(N.x, N.y, N.x - o.x, N.y - o.y, (e, i) => W.railUsable(e) && (e.sys || 'heavy') === sys && e.a !== n && e.b !== n && !ch.has(i), maxD);
      if (best) out.push(Object.assign(best, { n }));
    }
    return out;
  };
  // nearest usable track in front of an end at (x,y) heading (dx,dy)
  W.linkFrom = function (x, y, dx, dy, ok, maxD = 70) {
    const L = Math.hypot(dx, dy) || 1;
    dx /= L; dy /= L;
    // try join points progressively further ahead; prefer the shortest one that is a gentle merge
    const cands = [];
    for (const ahead of [60, 45, 32, 20, 10, 0]) {
      const s = W.snapRail(x + dx * ahead, y + dy * ahead, maxD, ok);
      if (!s) continue;
      const len = Math.hypot(s.x - x, s.y - y);
      if (len > maxD + 10) continue;
      const dot = len > 2 ? ((s.x - x) * dx + (s.y - y) * dy) / len : 1;
      if (dot < 0.2) continue; // would double back
      cands.push({ x: s.x, y: s.y, fx: x, fy: y, len, dot });
    }
    if (!cands.length) return null;
    const gentle = cands.filter((c) => c.dot >= 0.85).sort((a, b) => a.len - b.len);
    return gentle[0] || cands.sort((a, b) => b.dot - a.dot)[0];
  };
  // Smooth automatic join. `back` = points of the joining line starting at its loose end and going
  // inward ([[x,y], ...]). Finds working track ahead of the end and returns a curve that leaves the
  // line at back[k] and merges into that track tangentially, heading toward `towards` (or, for a
  // head-on approach, toward the nearest station). k > 0 means the last k segments of the line are
  // dropped so the curve has room for a gentle radius.
  //   → { k, pts: [[x,y], ...] (curve after back[k], last point lies on the track), straight }
  // From a point on a track edge, travel `dist` metres along the track in direction (dx,dy),
  // taking the straightest continuation at each node. Returns {x, y} or null if the track ends.
  W.walkTrack = function (snap, dx, dy, dist, ok) {
    let id = snap.edge, e = W.re[id];
    let A = W.rn[e.a], B = W.rn[e.b];
    let fwd = (B.x - A.x) * dx + (B.y - A.y) * dy >= 0; // heading toward e.b?
    let x = snap.x, y = snap.y, left = dist;
    for (let guard = 0; guard < 500; guard++) {
      const N = fwd ? B : A, n = fwd ? e.b : e.a;
      const seg = Math.hypot(N.x - x, N.y - y);
      if (seg >= left) { const f = left / (seg || 1); return { x: x + (N.x - x) * f, y: y + (N.y - y) * f }; }
      left -= seg; x = N.x; y = N.y;
      const hx = (N.x - (fwd ? A : B).x) / (e.len || 1), hy = (N.y - (fwd ? A : B).y) / (e.len || 1);
      let best = -1, bd = 0.9;
      for (const k of W.rn[n].e) {
        if (k === id || W.re[k].dead || (ok && !ok(W.re[k], k))) continue;
        const o = W.rn[W.otherEnd(W.re[k], n)];
        const d = ((o.x - N.x) * hx + (o.y - N.y) * hy) / (W.re[k].len || 1);
        if (d > bd) { bd = d; best = k; }
      }
      if (best < 0) return null;
      id = best; e = W.re[id]; A = W.rn[e.a]; B = W.rn[e.b];
      fwd = e.a === n;
    }
    return null;
  };
  W.JOIN_R = 160; // target leg length; gives curve radii well above the 120 m minimum
  W.planJoin = function (back, ok) {
    if (back.length < 2) return null;
    const E = back[0];
    let j = 1;
    while (j < back.length - 1 && Math.hypot(back[j][0] - E[0], back[j][1] - E[1]) < 3) j++;
    const hl = Math.hypot(E[0] - back[j][0], E[1] - back[j][1]) || 1;
    const hx = (E[0] - back[j][0]) / hl, hy = (E[1] - back[j][1]) / hl;
    const near = W.linkFrom(E[0], E[1], hx, hy, ok);
    if (!near) return null;
    const on = W.snapRail(near.x, near.y, 1, ok);
    if (!on) return null;
    const T = W.re[on.edge], TA = W.rn[T.a], TB = W.rn[T.b];
    let ux = (TB.x - TA.x) / (T.len || 1), uy = (TB.y - TA.y) / (T.len || 1);
    const cos = hx * ux + hy * uy;
    const theta = Math.acos(Math.min(1, Math.abs(cos))) * 180 / Math.PI;
    if (theta < 20) return { k: 0, pts: [[near.x, near.y]], straight: true }; // already nearly parallel
    // corner C: where the end's heading meets the track line
    const den = hx * uy - hy * ux;
    const t0 = ((TA.x - E[0]) * uy - (TA.y - E[1]) * ux) / den;
    let Cx = E[0] + hx * t0, Cy = E[1] + hy * t0;
    // which way to merge: the way the line already leans; head-on → toward the nearest station
    let m = cos >= 0 ? 1 : -1;
    if (theta > 75 && RT.G) {
      let best = Infinity;
      for (const s of RT.G.stops) {
        if (s.type !== 'rail') continue;
        const d = Math.hypot(s.x - Cx, s.y - Cy);
        if (d < best && d < 4000) { best = d; m = (s.x - Cx) * ux + (s.y - Cy) * uy >= 0 ? 1 : -1; }
      }
    }
    ux *= m; uy *= m;
    // Walk back along the line until, from back[k] along the line's own direction THERE, the corner
    // with the track is far enough away for a gentle turn. Using the local direction keeps the curve
    // tangent to the line where it leaves it, even when the line itself was drawn curving.
    const ix = ux / m, iy = uy / m; // track axis (unsigned) for the corner intersection
    const Cx0 = Cx, Cy0 = Cy;
    // Try progressively longer approach legs until the resulting curve is gentle enough (the radius
    // is measured on the actual geometry, including where it leaves the existing line).
    let bestTry = null;
    for (const f of [1, 1.4, 1.9, 2.6, 3.4]) {
      const r = attempt((50 + W.JOIN_R * (theta / 90)) * f);
      if (!r) break;
      if (!bestTry || r.minR > bestTry.minR) bestTry = r;
      if (r.minR >= W.JOIN_MIN_R) break;
    }
    return bestTry || { k: 0, pts: [[near.x, near.y]], straight: true };

    function attempt(need) {
    Cx = Cx0; Cy = Cy0;
    let k = 0, cum = 0, t = t0;
    for (;;) {
      if (k > 0) {
        let q = k + 1;
        while (q < back.length - 1 && Math.hypot(back[q][0] - back[k][0], back[q][1] - back[k][1]) < 3) q++;
        if (q >= back.length) break;
        const L0 = Math.hypot(back[k][0] - back[q][0], back[k][1] - back[q][1]) || 1;
        const kx = (back[k][0] - back[q][0]) / L0, ky = (back[k][1] - back[q][1]) / L0;
        const dk = kx * iy - ky * ix;
        if (Math.abs(dk) > 1e-6) {
          const tk = ((TA.x - back[k][0]) * iy - (TA.y - back[k][1]) * ix) / dk;
          if (tk > 0) { t = tk; Cx = back[k][0] + kx * tk; Cy = back[k][1] + ky * tk; }
        }
      }
      if (t >= need || k >= back.length - 1 || cum >= 500) break;
      cum += Math.hypot(back[k + 1][0] - back[k][0], back[k + 1][1] - back[k][1]);
      k++;
    }
    const leg = Math.max(need * 0.8, t);
    const P0 = back[k];
    // merge point: follow this very track (not a parallel one) from the corner for `leg` metres
    const along = (Cx - on.x) * ux + (Cy - on.y) * uy; // corner's position along the track from `on`
    const w = W.walkTrack(on, ux, uy, Math.max(20, along + leg), ok);
    if (!w) return null;
    const P1x = w.x, P1y = w.y;
    const approx = Math.hypot(Cx - P0[0], Cy - P0[1]) + Math.hypot(P1x - Cx, P1y - Cy);
    const n = Math.max(3, Math.ceil(approx / 18));
    const pts = [];
    for (let i = 1; i <= n; i++) {
      const tt = i / n, uu = 1 - tt;
      pts.push([uu * uu * P0[0] + 2 * uu * tt * Cx + tt * tt * P1x, uu * uu * P0[1] + 2 * uu * tt * Cy + tt * tt * P1y]);
    }
    const geo = k + 1 < back.length ? [back[k + 1], P0, ...pts] : [P0, ...pts];
    return { k, pts, straight: false, minR: W.minRadius(geo) };
    }
  };
  W.JOIN_MIN_R = 130;
  W.minRadius = function (p) {
    let r = Infinity;
    for (let i = 1; i < p.length - 1; i++) {
      const l1 = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]), l2 = Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
      if (l1 < 0.5 || l2 < 0.5) continue;
      const a1 = Math.atan2(p[i][1] - p[i - 1][1], p[i][0] - p[i - 1][0]), a2 = Math.atan2(p[i + 1][1] - p[i][1], p[i + 1][0] - p[i][0]);
      let d = Math.abs(a2 - a1);
      if (d > Math.PI) d = 2 * Math.PI - d;
      if (d > 0.01) r = Math.min(r, Math.min(l1, l2) / (2 * Math.sin(d / 2)));
    }
    return r;
  };

  // returns the junctions made: [{n: node on the existing track, dx, dy: direction the new line leaves it}]
  W.applyLinks = function (links, mode, tracks) {
    const made = [];
    for (const l of links) {
      const s = W.snapRail(l.x, l.y, 2, (e) => W.railUsable(e) && e.a !== l.n && e.b !== l.n);
      if (!s) continue;
      const m = W.railNodeAt(s);
      if (m !== l.n) {
        W.re[W.addRailEdge(l.n, m, 0, mode || 'grade', true)].tracks = tracks;
        made.push({ n: m, dx: W.rn[l.n].x - W.rn[m].x, dy: W.rn[l.n].y - W.rn[m].y });
      }
    }
    return made;
  };

  // Joining a double track that OSM draws as two parallel ways: the new line meets one of them at
  // (x,y). Each neighbouring parallel track gets a crossover that merges into the junction from
  // behind (opposite the direction the new line leaves in, (dx,dy)), like a real double junction.
  // Returns [{fx,fy, x,y}] — crossover from the partner-track point (x,y) to the junction (fx,fy).
  W.CROSS_BACK = 45;
  W.crossoverTargets = function (x, y, dx, dy, sys) {
    const on = W.snapRail(x, y, 3, (e) => W.railUsable(e) && (!sys || (e.sys || 'heavy') === sys));
    if (on) sys = W.re[on.edge].sys || 'heavy';
    if (!on) return [];
    const E = W.re[on.edge], A = W.rn[E.a], B = W.rn[E.b];
    const ux = (B.x - A.x) / (E.len || 1), uy = (B.y - A.y) / (E.len || 1);
    const sign = dx * ux + dy * uy >= 0 ? 1 : -1;
    const out = [];
    for (const t of W.tracksAt(on.x, on.y, ux, uy, 12)) {
      if (Math.abs(t.off) < 2 || t.edge === on.edge || !W.railUsable(W.re[t.edge]) || (W.re[t.edge].sys || 'heavy') !== sys) continue;
      // partner point a little behind the junction, on that partner track
      const tx = on.x - ux * sign * W.CROSS_BACK - uy * t.off, ty = on.y - uy * sign * W.CROSS_BACK + ux * t.off;
      const s = W.snapRail(tx, ty, 4, (e) => W.railUsable(e) && (e.sys || 'heavy') === sys && Math.abs(((W.rn[e.b].x - W.rn[e.a].x) * ux + (W.rn[e.b].y - W.rn[e.a].y) * uy) / (e.len || 1)) > 0.9
        && Math.abs((W.rn[e.a].x - on.x) * -uy + (W.rn[e.a].y - on.y) * ux - t.off) < 3);
      if (s) out.push({ fx: on.x, fy: on.y, x: s.x, y: s.y });
    }
    return out;
  };
  // Lay crossovers computed by crossoverTargets (do that BEFORE adding the new line's edges, so the
  // junction snap can't land on the new line itself). The junction end must already be a node.
  W.buildCrossovers = function (targets, mode, tracks) {
    let made = 0;
    for (const t of targets) {
      const sj = W.snapRail(t.fx, t.fy, 2, (e) => W.railUsable(e));
      const sp = W.snapRail(t.x, t.y, 2, (e) => W.railUsable(e));
      if (!sj || !sp) continue;
      const n = W.railNodeAt(sj);
      const s2 = W.snapRail(t.x, t.y, 2, (e) => W.railUsable(e) && e.a !== n && e.b !== n);
      if (!s2) continue;
      const m = W.railNodeAt(s2);
      if (m === n || W.rn[m].e.some((k) => !W.re[k].dead && W.otherEnd(W.re[k], m) === n)) continue;
      W.re[W.addRailEdge(m, n, 0, mode || 'grade', true)].tracks = tracks;
      made++;
    }
    return made;
  };

  W.waterCrossings = function (pts) {
    let n = 0;
    const names = new Set();
    let X0 = Infinity, Y0 = Infinity, X1 = -Infinity, Y1 = -Infinity;
    for (const [x, y] of pts) { X0 = Math.min(X0, x); Y0 = Math.min(Y0, y); X1 = Math.max(X1, x); Y1 = Math.max(Y1, y); }
    for (const w of W.water) {
      const p = w.pts;
      if (w.box[2] < X0 || w.box[0] > X1 || w.box[3] < Y0 || w.box[1] > Y1) continue;
      for (let s = 1; s < pts.length; s++) {
        const [ax, ay] = pts[s - 1], [bx, by] = pts[s];
        for (let i = 2; i < p.length; i += 2) {
          if (Math.max(p[i - 2], p[i]) < Math.min(ax, bx) || Math.min(p[i - 2], p[i]) > Math.max(ax, bx)) continue;
          if (RT.segCross(ax, ay, bx, by, p[i - 2], p[i - 1], p[i], p[i + 1])) { n++; if (w.name) names.add(w.name); }
        }
      }
    }
    return { n, names: [...names] };
  };
  W.roadCrossings = function (pts) {
    // count crossings of class <= 3 roads (needs level crossing / flyover); searches road nodes near
    // each rail segment, padded by the longest road edge so long straight edges aren't missed
    const hit = new Set();
    const pad = W.maxRoadEdge;
    for (let s = 1; s < pts.length; s++) {
      const [ax, ay] = pts[s - 1], [bx, by] = pts[s];
      W.forRoadNodesInBox(Math.min(ax, bx) - pad, Math.min(ay, by) - pad, Math.max(ax, bx) + pad, Math.max(ay, by) + pad, (u) => {
        if (W.nodeCls[u] > 3) return;
        for (let k = W.rStart[u]; k < W.rStart[u + 1]; k++) {
          if (W.rCls[k] > 3) continue;
          const v = W.rTo[k], key = u < v ? u * 4e6 + v : v * 4e6 + u;
          if (hit.has(key)) continue;
          if (RT.segCross(ax, ay, bx, by, W.nodeX[u], W.nodeY[u], W.nodeX[v], W.nodeY[v])) hit.add(key);
        }
      });
    }
    return hit.size;
  };
  W.nearestName = function (x, y) {
    const n = W.snapRoad(x, y, 400, 4);
    let nm = n >= 0 ? W.roadNameAt(n) : '';
    let best = null, bd = 900;
    for (const p of W.places || []) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bd) { bd = d; best = p; }
    }
    if (best && (!nm || bd < 350)) return best.name;
    return nm.replace(/^(Jalan|Jl\.?)\s+/i, '') || 'Baru';
  };
})();
