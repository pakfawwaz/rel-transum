// Construction: new rail (at-grade / elevated / tunnel), stations, reactivating dead lines, with gusur.
'use strict';
(function () {
  const W = RT.W, S = RT.S;
  const B = (RT.B = {});

  B.MODES = {
    grade: { name: 'Di atas tanah', perKm: 95e9, gusurR: 9, bridge: 20e9, crossing: 2.5e9, color: '#4a4a4a' },
    elev: { name: 'Layang', perKm: 420e9, gusurR: 1.2, bridge: 0, crossing: 0, color: '#6b5bd6' },
    tunnel: { name: 'Bawah tanah', perKm: 1.35e12, gusurR: 0, bridge: 0, crossing: 0, color: '#1f8a70' },
    street: { name: 'Di jalan raya', perKm: 55e9, gusurR: 0, bridge: 0, crossing: 0, color: '#8d6e63' }, // trams: rails in the road
    aerial: { name: 'Kabel udara', perKm: 60e9, gusurR: 0.6, bridge: 0, crossing: 0, color: '#37474f' }, // gondola: only towers
  };
  B.STATION = {
    grade: { cost: 40e9, hl: 95, hw: 18 },
    elev: { cost: 160e9, hl: 80, hw: 12 },
    tunnel: { cost: 520e9, hl: 22, hw: 9 }, // only entrances touch the surface
    street: { cost: 4e9, hl: 25, hw: 3 },  // tram stop: a platform island in the road
    aerial: { cost: 30e9, hl: 18, hw: 9 },
  };
  // Rail systems ("jenis rel"). Each is its own network: a train runs only on the systems it lists
  // (S.VEH[*].systems). minR: tightest curve; spacing: minimum distance between its stations.
  B.SYSTEMS = {
    heavy: { name: 'Kereta konvensional', icon: '🚆', modes: ['grade', 'elev', 'tunnel'], costF: 1, minR: 120, spacing: 500, color: '#3d3d3d', desc: 'Rel 1067 mm seperti jaringan KAI: KRL, KRD, kereta jarak jauh.' },
    hsr: { name: 'Kereta cepat', icon: '🚄', modes: ['elev', 'grade', 'tunnel'], costF: 2.3, minR: 2500, spacing: 8000, color: '#1d3557', desc: '250–350 km/jam, rel 1435 mm. Tikungan harus sangat landai (R ≥ 2,5 km).' },
    metro: { name: 'MRT / metro', icon: '🚇', modes: ['tunnel', 'elev', 'grade'], costF: 1.15, minR: 200, spacing: 700, color: '#6a1b9a', desc: 'Kereta kapasitas besar di bawah tanah/layang, headway rapat.' },
    lrt: { name: 'LRT', icon: '🚈', modes: ['elev', 'grade', 'tunnel'], costF: 0.8, minR: 80, spacing: 500, color: '#00897b', desc: 'Kereta ringan, tikungan lebih tajam, lebih murah dari MRT.' },
    tram: { name: 'Trem', icon: '🚋', modes: ['street', 'grade'], costF: 1, minR: 20, spacing: 250, color: '#8d6e63', desc: 'Rel di jalan raya: digambar mengikuti jalan asli, tanpa gusur. Lambat karena berbagi jalan.' },
    monorail: { name: 'Monorel', icon: '🚝', modes: ['elev'], costF: 0.75, minR: 70, spacing: 500, color: '#78909c', desc: 'Satu balok beton layang — gusur hanya untuk tiang.' },
    maglev: { name: 'Maglev', icon: '🧲', modes: ['elev', 'tunnel'], costF: 3.2, minR: 3000, spacing: 10000, color: '#7b1fa2', desc: 'Melayang magnetis, 400+ km/jam. Sangat mahal, tikungan sangat landai.' },
    apm: { name: 'People mover', icon: '🚐', modes: ['elev', 'grade', 'tunnel'], costF: 0.6, minR: 40, spacing: 300, color: '#0288d1', desc: 'Kereta otomatis tanpa masinis untuk jarak pendek (bandara, kampus).' },
    funicular: { name: 'Funikular', icon: '⛰', modes: ['grade', 'tunnel'], costF: 0.9, minR: 150, spacing: 200, maxLen: 3000, color: '#bc6c25', desc: 'Kereta kabel di lereng curam, dua kabin bergantian. Maks 3 km.' },
    cog: { name: 'Kereta bergigi', icon: '⚙', modes: ['grade', 'tunnel'], costF: 1.1, minR: 80, spacing: 500, color: '#6d4c41', desc: 'Rel bergigi untuk tanjakan, seperti Ambarawa–Bedono.' },
    narrow: { name: 'Lori / rel sempit', icon: '🚂', modes: ['grade', 'street'], costF: 0.4, minR: 40, spacing: 300, color: '#a1887f', desc: 'Rel 600–762 mm ala lori tebu: murah, lambat, cocok wisata.' },
    gondola: { name: 'Kereta gantung', icon: '🚡', modes: ['aerial'], costF: 1, minR: 0, maxTurn: 15, spacing: 300, maxLen: 8000, color: '#37474f', desc: 'Kabin di kabel udara, lurus antar tiang — gusur hanya untuk tiang.' },
  };
  B.sys = (k) => B.SYSTEMS[k] || B.SYSTEMS.heavy;
  // Jenis rel: drawn as one line either way. Double track costs more and needs a slightly wider
  // corridor; single track forces trains to take turns, which caps a line's frequency (see S.lineGeometry).
  B.TRACKS = {
    1: { name: 'Jalur tunggal', short: 'Tunggal', costF: 1, gusurAdd: { grade: 0, elev: 0, tunnel: 0 } },
    2: { name: 'Jalur ganda', short: 'Ganda', costF: 1.6, gusurAdd: { grade: 2.5, elev: 1, tunnel: 0 } },
  };
  B.REACT_PER_KM = 38e9;
  B.WESEL = 3e9; // automatic switch joining a new/reactivated line to existing track
  B.SNAP_M = 30;

  function gusurMult() { return RT.G.approval < 25 ? 1.6 : RT.G.approval < 40 ? 1.25 : 1; }
  B.gusurMult = gusurMult;

  B.MIN_RADIUS = 120; // metres; tighter than this and trains can't take the curve
  // sharpest single bend (degrees) and the tightest radius implied by consecutive segments
  function curveStats(pts) {
    let worst = 0, minR = Infinity;
    for (let i = 1; i < pts.length - 1; i++) {
      const l1 = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      const l2 = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      if (l1 < 0.5 || l2 < 0.5) continue;
      const a1 = Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]);
      const a2 = Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]);
      let d = Math.abs(a2 - a1);
      if (d > Math.PI) d = 2 * Math.PI - d;
      worst = Math.max(worst, (d * 180) / Math.PI);
      if (d > 0.01 && pts[i][3]) minR = Math.min(minR, Math.min(l1, l2) / (2 * Math.sin(d / 2)));
    }
    return { turn: worst, minR };
  }

  // pts: [[x,y,snapped], ...] in metres; snapped=1 means the point sits on existing rail
  // autoJoin: loose ends near working track get a curved, tangential join (W.planJoin) baked into
  // the line itself. Replays pass false: saved lines already contain their joins.
  B.planRail = function (pts0, mode, tracks = 2, autoJoin = true, sys = 'heavy') {
    const M = B.MODES[mode], TT = B.TRACKS[tracks], SY = B.sys(sys);
    let pts = pts0;
    const joins = [];
    if (autoJoin && pts.length >= 2 && mode !== 'aerial') {
      const usable = (e) => W.railUsable(e) && (e.sys || 'heavy') === sys; // joins stay within the system
      const tail = pts[pts.length - 1][2] ? null : W.planJoin(pts.slice().reverse(), usable);
      if (tail) {
        pts = pts.slice(0, pts.length - tail.k).concat(tail.pts.map((p, i) => (i === tail.pts.length - 1 ? [p[0], p[1], 1] : [p[0], p[1], 0, 1])));
        joins.push([pts[pts.length - 1 - tail.pts.length], ...tail.pts]);
      }
      const head = pts[0][2] ? null : W.planJoin(pts, usable);
      if (head) {
        const curve = head.pts.slice().reverse(); // merge point first
        pts = curve.map((p, i) => (i === 0 ? [p[0], p[1], 1] : [p[0], p[1], 0, 1])).concat(pts.slice(head.k));
        joins.push([...curve, pts[curve.length]]);
      }
    }
    const line = pts.map((p) => [p[0], p[1]]);
    const len = RT.polyLen(line);
    const { turn, minR } = curveStats(pts);
    const gusur = W.buildingsAlong(line, M.gusurR + (M.gusurR > 0 ? TT.gusurAdd[mode] : 0));
    const g = W.gusurSummary(gusur);
    const water = W.waterCrossings(line);
    const roads = mode === 'grade' ? W.roadCrossings(line) : 0;
    const links = []; // straight wesel are only used for old saves (see commitRail); joins replace them
    // where the line joins a double track (two parallel OSM ways), the other track(s) get crossovers too
    const cross = [];
    if (pts.length >= 2) for (const [i, j] of [[0, 1], [pts.length - 1, pts.length - 2]]) {
      if (pts[i][2]) cross.push(...W.crossoverTargets(pts[i][0], pts[i][1], pts[j][0] - pts[i][0], pts[j][1] - pts[i][1], sys));
    }
    const cost = {
      track: (len / 1000) * M.perKm * TT.costF * SY.costF,
      bridge: water.n * M.bridge * (tracks === 2 ? 1.5 : 1),
      crossing: roads * M.crossing,
      gusur: g.cost * gusurMult(),
      links: joins.length * B.WESEL * tracks + cross.length * B.WESEL,
    };
    cost.total = cost.track + cost.bridge + cost.crossing + cost.gusur + cost.links;
    const errors = [];
    if (!SY.modes.includes(mode)) errors.push(`${SY.name} tidak bisa dibangun ${M.name.toLowerCase()}`);
    if (len < 50) errors.push('Rel terlalu pendek');
    if (SY.maxLen && len > SY.maxLen) errors.push(`${SY.name} maksimal ${RT.fmtKm(SY.maxLen)}`);
    const maxTurn = SY.maxTurn || (mode === 'street' ? 110 : 70); // trams turn at street corners
    if (turn > maxTurn) errors.push(`Tikungan terlalu tajam (${Math.round(turn)}°)${mode === 'street' ? '' : ' — pakai mode Lengkung/Bebas'}`);
    else if (mode !== 'street' && SY.minR && minR < SY.minR) errors.push(`Radius tikungan ${Math.round(minR)} m — ${SY.name} minimal ${RT.fmtKm(SY.minR)}`);
    return { kind: 'rail', mode, tracks, sys, pts, line, len, gusur, g, water, roads, turn, minR, cost, errors, links, cross, joins };
  };

  B.commitRail = function (plan, free) {
    const G = RT.G;
    if (!free && plan.cost.total > G.money) return 'Dana tidak cukup';
    if (!free && plan.errors.length) return plan.errors[0]; // replays always rebuild what was built
    const sys = plan.sys || 'heavy';
    const nodes = plan.pts.map((p) => {
      if (p[2]) {
        const s = W.snapRail(p[0], p[1], 3, (e) => (e.sys || 'heavy') === sys) || W.snapRail(p[0], p[1], 3);
        if (s) return W.railNodeAt(s);
      }
      return W.addRailNode(p[0], p[1]);
    });
    for (let i = 1; i < nodes.length; i++) if (nodes[i] !== nodes[i - 1]) {
      const e = W.re[W.addRailEdge(nodes[i - 1], nodes[i], 0, plan.mode, true)];
      e.tracks = plan.tracks; e.sys = sys;
    }
    plan.made = W.applyLinks(W.findLinks([nodes[0], nodes[nodes.length - 1]]), plan.mode, plan.tracks).length;
    plan.crossMade = W.buildCrossovers(plan.cross || [], plan.mode, plan.tracks);
    W.demolish(plan.gusur);
    if (!free) {
      S.spend(plan.cost.track + plan.cost.bridge + plan.cost.crossing + plan.cost.links, 'build');
      S.spend(plan.cost.gusur, 'gusur');
      G.approval = Math.max(0, G.approval - plan.g.anger);
      G.actions.push({ t: 'rail', pts: plan.pts, mode: plan.mode, tracks: plan.tracks, sys });
    }
    G.netDirty = true;
    return null;
  };

  B.planStation = function (snap, name) {
    const e = W.re[snap.edge];
    const A = W.rn[e.a], Bn = W.rn[e.b];
    const ux = (Bn.x - A.x) / e.len, uy = (Bn.y - A.y) / e.len;
    const mode = e.mode, sys = e.sys || 'heavy', SY = B.sys(sys);
    const P = B.STATION[mode];
    // a tram stop sits in the road; other stations clear their footprint
    const gusur = mode === 'street' ? [] : W.buildingsInRect(snap.x, snap.y, ux, uy, P.hl, P.hw);
    const g = W.gusurSummary(gusur);
    const errors = [];
    const near = RT.G.stops.find((s) => s.type === 'rail' && Math.hypot(s.x - snap.x, s.y - snap.y) < SY.spacing && S.stationSystems(s).has(sys));
    if (near) errors.push(`Terlalu dekat dengan ${near.name} (${SY.name} min. ${RT.fmtKm(SY.spacing)})`);
    if (e.st === 2) errors.push('Rel ini jalur mati — reaktivasi dulu');
    // every parallel track under the platform gets served (double track / passing loops)
    const tracks = W.tracksAt(snap.x, snap.y, ux, uy, S.STATION_HW[mode] || P.hw);
    const cost = { station: P.cost * Math.sqrt(SY.costF) * (1 + 0.25 * Math.max(0, tracks.length - 1)), gusur: g.cost * gusurMult() };
    cost.total = cost.station + cost.gusur;
    return { kind: 'station', snap, x: snap.x, y: snap.y, ux, uy, mode, sys, P, gusur, g, cost, errors, tracks, name: name || W.nearestName(snap.x, snap.y) };
  };
  B.commitStation = function (plan, free) {
    const G = RT.G;
    if (!free && plan.cost.total > G.money) return 'Dana tidak cukup';
    if (!free && plan.errors.length) return plan.errors[0];
    const s = W.snapRail(plan.x, plan.y, 3);
    if (!s) return 'Rel tidak ditemukan';
    const n = W.railNodeAt(s);
    const st = S.addStop({ type: 'rail', x: W.rn[n].x, y: W.rn[n].y, node: n, name: plan.name, osm: false, mode: plan.mode, ux: plan.ux, uy: plan.uy });
    S.attachTracks(st);
    W.demolish(plan.gusur);
    if (!free) {
      S.spend(plan.cost.station, 'build');
      S.spend(plan.cost.gusur, 'gusur');
      G.approval = Math.max(0, G.approval - plan.g.anger);
      G.actions.push({ t: 'station', x: plan.x, y: plan.y, name: plan.name });
    }
    return null;
  };

  // smooth: loose ends get a curved join (W.planJoin), trimming a little of the old bed if needed.
  // Old saves replay with smooth=false (straight wesel, as they were built).
  B.planReactivate = function (edgeId, tracks = 1, smooth = true) {
    const all = W.railChain(edgeId);
    const st = W.re[edgeId].st, sys = W.re[edgeId].sys || 'heavy';
    const inChain = new Set(all);
    const usable = (e) => W.railUsable(e) && (e.sys || 'heavy') === sys;
    const joins = [], trimmed = new Set();
    let links = [];
    if (smooth) {
      const live = (k) => !W.re[k].dead && (W.re[k].st !== 2 || inChain.has(k));
      for (const n of plan_nodes(all)) {
        if (W.rn[n].e.filter(live).length !== 1) continue; // only loose ends
        // walk back along the chain from this end
        const nodes = [n], edges = [];
        let cur = n, prev = -1, dist = 0;
        while (dist < 700) {
          const nx = W.rn[cur].e.filter((k) => inChain.has(k) && k !== prev && !W.re[k].dead);
          if (nx.length !== 1) break;
          const k = nx[0], o = W.otherEnd(W.re[k], cur);
          edges.push(k); nodes.push(o); dist += W.re[k].len;
          prev = k; cur = o;
          if (W.rn[cur].e.filter((q) => inChain.has(q)).length !== 2) break;
        }
        const j = W.planJoin(nodes.map((q) => [W.rn[q].x, W.rn[q].y]), usable);
        if (!j) continue;
        for (let i = 0; i < j.k; i++) trimmed.add(edges[i]);
        joins.push({ from: nodes[j.k], pts: j.pts, line: [[W.rn[nodes[j.k]].x, W.rn[nodes[j.k]].y], ...j.pts] });
      }
    } else links = W.findLinks(plan_nodes(all), all);
    const chain = all.filter((id) => !trimmed.has(id));
    let len = 0, joinLen = 0;
    const segs = [];
    for (const id of chain) {
      const e = W.re[id];
      len += e.len;
      segs.push([[W.rn[e.a].x, W.rn[e.a].y], [W.rn[e.b].x, W.rn[e.b].y]]);
    }
    for (const j of joins) { joinLen += RT.polyLen(j.line); segs.push(j.line); }
    const set = new Set();
    const r = (st === 1 ? 2 : 7) + B.TRACKS[tracks].gusurAdd.grade; // old single-track bed; a 2nd track needs more land
    for (const s of segs) for (const b of W.buildingsAlong(s, r)) set.add(b);
    const gusur = [...set];
    const g = W.gusurSummary(gusur);
    let bridges = 0;
    for (const s of segs) bridges += W.waterCrossings(s).n;
    // reactivating as double track means laying a whole new second track next to the old bed
    const perKm = (st === 1 ? B.REACT_PER_KM * 0.4 : B.REACT_PER_KM) + (tracks === 2 ? B.MODES.grade.perKm * 0.6 : 0);
    const nodes = plan_nodes(chain);
    const cross = [
      ...links.flatMap((l) => W.crossoverTargets(l.x, l.y, l.fx - l.x, l.fy - l.y, sys)),
      ...joins.flatMap((j) => { const a = j.line[j.line.length - 1], b = j.line[j.line.length - 2]; return W.crossoverTargets(a[0], a[1], b[0] - a[0], b[1] - a[1], sys); }),
    ];
    const cost = {
      track: (len / 1000) * perKm + (joinLen / 1000) * B.MODES.grade.perKm * B.TRACKS[tracks].costF, // joins are new track
      bridge: bridges * 9e9 * (tracks === 2 ? 2 : 1), gusur: g.cost * gusurMult(),
      links: (links.length + joins.length) * B.WESEL * tracks + cross.length * B.WESEL,
    };
    cost.total = cost.track + cost.bridge + cost.gusur + cost.links;
    const named = chain.find((id) => W.re[id].name >= 0);
    const name = named !== undefined ? W.names[W.re[named].name] : '';
    // does it reach working track at all (directly or through a new wesel)?
    const connected = links.length > 0 || joins.length > 0 || nodes.some((n) => W.rn[n].e.some((k) => W.railUsable(W.re[k])));
    return { kind: 'react', edgeId, chain, segs, len: len + joinLen, gusur, g, bridges, cost, errors: [], st, name, links, joins, trimmed: [...trimmed], cross, connected, tracks, smooth, sys };
  };
  function plan_nodes(chain) {
    const s = new Set();
    for (const id of chain) { s.add(W.re[id].a); s.add(W.re[id].b); }
    return [...s];
  }
  B.commitReactivate = function (plan, free) {
    const G = RT.G;
    if (!free && plan.cost.total > G.money) return 'Dana tidak cukup';
    // joins and crossovers were worked out while the chain was still dead (plan time), so nothing
    // can land on the chain itself
    for (const id of plan.chain) { W.re[id].st = 0; W.re[id].built = true; W.re[id].tracks = plan.tracks; }
    let made = W.applyLinks(plan.links || [], 'grade', plan.tracks).length;
    const chainSet = new Set(plan.chain);
    for (const j of plan.joins || []) {
      let prev = j.from;
      j.pts.forEach((p, i) => {
        let n;
        if (i === j.pts.length - 1) {
          const s = W.snapRail(p[0], p[1], 3, (e, k) => W.railUsable(e) && !chainSet.has(k));
          n = s ? W.railNodeAt(s) : W.addRailNode(p[0], p[1]);
        } else n = W.addRailNode(p[0], p[1]);
        const ne = W.re[W.addRailEdge(prev, n, 0, 'grade', true)];
        ne.tracks = plan.tracks; ne.sys = plan.sys || 'heavy';
        prev = n;
      });
      made++;
    }
    plan.made = made;
    plan.crossMade = W.buildCrossovers(plan.cross || [], 'grade', plan.tracks);
    W.demolish(plan.gusur);
    if (!free) {
      S.spend(plan.cost.track + plan.cost.bridge + plan.cost.links, 'build');
      S.spend(plan.cost.gusur, 'gusur');
      G.approval = Math.max(0, G.approval - plan.g.anger);
      const e = W.re[plan.edgeId];
      G.actions.push({ t: 'react', x: (W.rn[e.a].x + W.rn[e.b].x) / 2, y: (W.rn[e.a].y + W.rn[e.b].y) / 2, tracks: plan.tracks, smooth: plan.smooth ? 1 : 0 });
    }
    G.netDirty = true;
    return null;
  };

  // replay saved construction on a freshly loaded map
  B.replay = function (actions) {
    for (const a of actions) {
      // Saves from before track types: plan with the old (single) corridor so exactly the same buildings
      // go, but run the result as double track so nothing gets slower after loading.
      const legacy = (p) => { if (!a.tracks) p.tracks = 2; return p; };
      // autoJoin stays on: new saves already hold their joins (snapped ends, so nothing changes);
      // lines built before smooth joins get their loose ends curved in now instead of a straight wesel
      if (a.t === 'rail') {
        let p = B.planRail(a.pts, a.mode, a.tracks || 1, true, a.sys || 'heavy');
        if (p.errors.length) p = B.planRail(a.pts, a.mode, a.tracks || 1, false, a.sys || 'heavy'); // a curve that doesn't fit: keep it as built
        B.commitRail(legacy(p), true);
      }
      else if (a.t === 'station') {
        const s = W.snapRail(a.x, a.y, 3);
        if (s) B.commitStation(B.planStation(s, a.name), true);
      } else if (a.t === 'react') {
        const s = W.snapRail(a.x, a.y, 3, (e) => e.st === 1 || e.st === 2);
        // older reactivations get the smooth join too (only smooth:0 keeps the straight wesel)
        if (s) B.commitReactivate(legacy(B.planReactivate(s.edge, a.tracks || 1, a.smooth !== 0)), true);
      }
    }
  };
})();
