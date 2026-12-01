// Construction: new rail (at-grade / elevated / tunnel), stations, reactivating dead lines, with gusur.
'use strict';
(function () {
  const W = RT.W, S = RT.S;
  const B = (RT.B = {});

  B.MODES = {
    grade: { name: 'Di atas tanah', perKm: 95e9, gusurR: 9, bridge: 20e9, crossing: 2.5e9, color: '#4a4a4a' },
    elev: { name: 'Layang', perKm: 420e9, gusurR: 1.2, bridge: 0, crossing: 0, color: '#6b5bd6' },
    tunnel: { name: 'Bawah tanah', perKm: 1.35e12, gusurR: 0, bridge: 0, crossing: 0, color: '#1f8a70' },
  };
  B.STATION = {
    grade: { cost: 40e9, hl: 95, hw: 18 },
    elev: { cost: 160e9, hl: 80, hw: 12 },
    tunnel: { cost: 520e9, hl: 22, hw: 9 }, // only entrances touch the surface
  };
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
  B.planRail = function (pts, mode, tracks = 2) {
    const M = B.MODES[mode], TT = B.TRACKS[tracks];
    const line = pts.map((p) => [p[0], p[1]]);
    const len = RT.polyLen(line);
    const { turn, minR } = curveStats(pts);
    const gusur = W.buildingsAlong(line, M.gusurR + (M.gusurR > 0 ? TT.gusurAdd[mode] : 0));
    const g = W.gusurSummary(gusur);
    const water = W.waterCrossings(line);
    const roads = mode === 'grade' ? W.roadCrossings(line) : 0;
    // free ends that will merge into nearby track automatically
    const links = [];
    if (pts.length >= 2) for (const [i, j] of [[0, 1], [pts.length - 1, pts.length - 2]]) {
      if (pts[i][2]) continue;
      const l = W.linkFrom(pts[i][0], pts[i][1], pts[i][0] - pts[j][0], pts[i][1] - pts[j][1], (e) => W.railUsable(e));
      if (l) links.push(l);
    }
    // where the line joins a double track (two parallel OSM ways), the other track(s) get crossovers too
    const cross = [];
    if (pts.length >= 2) for (const [i, j] of [[0, 1], [pts.length - 1, pts.length - 2]]) {
      if (pts[i][2]) cross.push(...W.crossoverTargets(pts[i][0], pts[i][1], pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]));
    }
    for (const l of links) cross.push(...W.crossoverTargets(l.x, l.y, l.fx - l.x, l.fy - l.y));
    const cost = {
      track: (len / 1000) * M.perKm * TT.costF,
      bridge: water.n * M.bridge * (tracks === 2 ? 1.5 : 1),
      crossing: roads * M.crossing,
      gusur: g.cost * gusurMult(),
      links: links.length * B.WESEL * tracks + cross.length * B.WESEL,
    };
    cost.total = cost.track + cost.bridge + cost.crossing + cost.gusur + cost.links;
    const errors = [];
    if (len < 50) errors.push('Rel terlalu pendek');
    if (turn > 70) errors.push(`Tikungan terlalu tajam (${Math.round(turn)}°) — pakai mode Lengkung/Bebas`);
    else if (minR < B.MIN_RADIUS) errors.push(`Radius tikungan ${Math.round(minR)} m — minimal ${B.MIN_RADIUS} m`);
    return { kind: 'rail', mode, tracks, pts, line, len, gusur, g, water, roads, turn, minR, cost, errors, links, cross };
  };

  B.commitRail = function (plan, free) {
    const G = RT.G;
    if (!free && plan.cost.total > G.money) return 'Dana tidak cukup';
    if (plan.errors.length) return plan.errors[0];
    const nodes = plan.pts.map((p) => {
      if (p[2]) {
        const s = W.snapRail(p[0], p[1], 3);
        if (s) return W.railNodeAt(s);
      }
      return W.addRailNode(p[0], p[1]);
    });
    for (let i = 1; i < nodes.length; i++) if (nodes[i] !== nodes[i - 1]) W.re[W.addRailEdge(nodes[i - 1], nodes[i], 0, plan.mode, true)].tracks = plan.tracks;
    plan.made = W.applyLinks(W.findLinks([nodes[0], nodes[nodes.length - 1]]), plan.mode, plan.tracks).length;
    plan.crossMade = W.buildCrossovers(plan.cross || [], plan.mode, plan.tracks);
    W.demolish(plan.gusur);
    if (!free) {
      S.spend(plan.cost.track + plan.cost.bridge + plan.cost.crossing + plan.cost.links, 'build');
      S.spend(plan.cost.gusur, 'gusur');
      G.approval = Math.max(0, G.approval - plan.g.anger);
      G.actions.push({ t: 'rail', pts: plan.pts, mode: plan.mode, tracks: plan.tracks });
    }
    G.netDirty = true;
    return null;
  };

  B.planStation = function (snap, name) {
    const e = W.re[snap.edge];
    const A = W.rn[e.a], Bn = W.rn[e.b];
    const ux = (Bn.x - A.x) / e.len, uy = (Bn.y - A.y) / e.len;
    const mode = e.mode;
    const P = B.STATION[mode];
    const gusur = W.buildingsInRect(snap.x, snap.y, ux, uy, P.hl, P.hw);
    const g = W.gusurSummary(gusur);
    const errors = [];
    const near = RT.G.stops.find((s) => s.type === 'rail' && Math.hypot(s.x - snap.x, s.y - snap.y) < 500);
    if (near) errors.push(`Terlalu dekat dengan Stasiun ${near.name} (min. 500 m)`);
    if (e.st === 2) errors.push('Rel ini jalur mati — reaktivasi dulu');
    // every parallel track under the platform gets served (double track / passing loops)
    const tracks = W.tracksAt(snap.x, snap.y, ux, uy, S.STATION_HW[mode] || P.hw);
    const cost = { station: P.cost * (1 + 0.25 * Math.max(0, tracks.length - 1)), gusur: g.cost * gusurMult() };
    cost.total = cost.station + cost.gusur;
    return { kind: 'station', snap, x: snap.x, y: snap.y, ux, uy, mode, P, gusur, g, cost, errors, tracks, name: name || W.nearestName(snap.x, snap.y) };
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

  B.planReactivate = function (edgeId, tracks = 1) {
    const chain = W.railChain(edgeId);
    const st = W.re[edgeId].st;
    let len = 0;
    const segs = [];
    for (const id of chain) {
      const e = W.re[id];
      len += e.len;
      segs.push([[W.rn[e.a].x, W.rn[e.a].y], [W.rn[e.b].x, W.rn[e.b].y]]);
    }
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
    const links = W.findLinks(nodes, chain);
    const cross = links.flatMap((l) => W.crossoverTargets(l.x, l.y, l.fx - l.x, l.fy - l.y));
    const cost = { track: (len / 1000) * perKm, bridge: bridges * 9e9 * (tracks === 2 ? 2 : 1), gusur: g.cost * gusurMult(), links: links.length * B.WESEL * tracks + cross.length * B.WESEL };
    cost.total = cost.track + cost.bridge + cost.gusur + cost.links;
    const named = chain.find((id) => W.re[id].name >= 0);
    const name = named !== undefined ? W.names[W.re[named].name] : '';
    // does it reach working track at all (directly or through a new wesel)?
    const connected = links.length > 0 || nodes.some((n) => W.rn[n].e.some((k) => W.railUsable(W.re[k])));
    return { kind: 'react', edgeId, chain, segs, len, gusur, g, bridges, cost, errors: [], st, name, links, cross, connected, tracks };
  };
  function plan_nodes(chain) {
    const s = new Set();
    for (const id of chain) { s.add(W.re[id].a); s.add(W.re[id].b); }
    return [...s];
  }
  B.commitReactivate = function (plan, free) {
    const G = RT.G;
    if (!free && plan.cost.total > G.money) return 'Dana tidak cukup';
    // work out joins while the chain is still dead, so no crossover can land on the chain itself
    const links = W.findLinks(plan_nodes(plan.chain), plan.chain);
    const cross = links.flatMap((l) => W.crossoverTargets(l.x, l.y, l.fx - l.x, l.fy - l.y));
    for (const id of plan.chain) { W.re[id].st = 0; W.re[id].built = true; W.re[id].tracks = plan.tracks; }
    plan.made = W.applyLinks(links, 'grade', plan.tracks).length;
    plan.crossMade = W.buildCrossovers(cross, 'grade', plan.tracks);
    W.demolish(plan.gusur);
    if (!free) {
      S.spend(plan.cost.track + plan.cost.bridge + plan.cost.links, 'build');
      S.spend(plan.cost.gusur, 'gusur');
      G.approval = Math.max(0, G.approval - plan.g.anger);
      const e = W.re[plan.edgeId];
      G.actions.push({ t: 'react', x: (W.rn[e.a].x + W.rn[e.b].x) / 2, y: (W.rn[e.a].y + W.rn[e.b].y) / 2, tracks: plan.tracks });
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
      if (a.t === 'rail') B.commitRail(legacy(B.planRail(a.pts, a.mode, a.tracks || 1)), true);
      else if (a.t === 'station') {
        const s = W.snapRail(a.x, a.y, 3);
        if (s) B.commitStation(B.planStation(s, a.name), true);
      } else if (a.t === 'react') {
        const s = W.snapRail(a.x, a.y, 3, (e) => e.st === 1 || e.st === 2);
        if (s) B.commitReactivate(legacy(B.planReactivate(s.edge, a.tracks || 1)), true);
      }
    }
  };
})();
