// DOM UI: top bar, toolbar, contextual side panel, toasts, hover info.
'use strict';
(function () {
  const W = RT.W, S = RT.S, B = RT.B, T = RT.T;
  const UI = (RT.UI = { view: { type: 'network' } });
  const $ = (s) => document.querySelector(s);
  const rp = RT.fmtRp, num = RT.fmtNum, esc = RT.esc;

  UI.init = function () {
    const sub = document.querySelector('.brand small');
    if (sub) sub.textContent = W.name;
    document.body.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (!el) return;
      UI.act(el.dataset.act, el.dataset.v, el);
    });
    document.body.addEventListener('change', (e) => {
      const el = e.target.closest('[data-change]');
      if (el) UI.act(el.dataset.change, el.value, el);
    });
    UI.refresh();
  };

  UI.act = function (a, v, el) {
    const G = RT.G;
    const L = UI.view.type === 'line' ? G.lines.find((l) => l.id === UI.view.id) : null;
    switch (a) {
      case 'tool': T.setMode(v); if (v === 'select') UI.open('network'); break;
      case 'speed': RT.speed = +v; UI.refreshTop(); break;
      case 'pause': RT.speed = RT.speed ? 0 : 1; UI.refreshTop(); break;
      case 'overlay': RT.R.overlay = v; RT.R.baseDirty = true; break;
      case 'open': UI.open(v.split(':')[0], +v.split(':')[1]); break;
      case 'finance': UI.open('finance'); break;
      // drafts
      case 'draft-veh':
        T.draft.veh = v; T.draft.fare = undefined;
        if (T.mode === 'bus') T.rerouteBusDraft();
        else T.rerouteRailDraft();
        UI.refreshPanel(); break;
      case 'draft-count': T.draft.count = Math.max(1, T.draft.count + +v); UI.refreshPanel(); break;
      case 'draft-fare': T.draft.fare = Math.max(0, draftFare() + +v); UI.refreshPanel(); break;
      case 'draft-undo': T.draft.pts.pop(); T.draft.legs.pop(); UI.refreshPanel(); break;
      case 'draft-create': createFromDraft(); break;
      case 'track-mode':
        T.draft.mode = v;
        if (T.draft.pts.length >= 2) T.plan = B.planRail(T.draft.pts, v, T.draft.tracks, true, T.draft.sys);
        UI.refreshPanel(); break;
      case 'track-sys': {
        // switching system starts a fresh drawing (tracks of different systems don't join)
        const SY = B.sys(v);
        T.setMode('track');
        T.draft.sys = v;
        T.draft.mode = SY.modes[0]; // each system starts in its typical construction (trem: di jalan)
        if (v === 'gondola' || v === 'funicular') T.draft.tracks = 1;
        if (v === 'gondola') T.draft.draw = 'straight';
        UI.refreshPanel(); break;
      }
      case 'track-draw': T.setDraw(v); break;
      case 'track-tracks':
        T.draft.tracks = +v;
        if (T.draft.pts.length >= 2) T.plan = B.planRail(T.draft.pts, T.draft.mode, T.draft.tracks, true, T.draft.sys);
        UI.refreshPanel(); break;
      case 'react-tracks':
        T.reactTracks = +v;
        if (T.plan) T.plan = B.planReactivate(T.plan.edgeId, T.reactTracks);
        UI.refreshPanel(); break;
      case 'track-continue': T.locked = false; UI.refreshPanel(); break;
      case 'track-build': {
        const err = B.commitRail(T.plan);
        if (err) return UI.toast(err, 'bad');
        UI.toast(`Rel ${RT.fmtKm(T.plan.len)} dibangun${T.plan.made + T.plan.crossMade ? `, ${T.plan.made + T.plan.crossMade} wesel tersambung` : ''}${T.plan.g.n ? ` — ${num(T.plan.g.n)} bangunan digusur` : ''}`, 'good');
        RT.R.baseDirty = true; RT.save();
        T.setMode('track');
        break;
      }
      case 'plan-cancel': T.locked = false; T.plan = null; UI.refreshPanel(); break;
      case 'station-build': {
        const nm = $('#st-name') ? $('#st-name').value.trim() : '';
        if (nm) T.plan.name = nm;
        const err = B.commitStation(T.plan);
        if (err) return UI.toast(err, 'bad');
        UI.toast(`Stasiun ${T.plan.name} dibangun`, 'good');
        RT.R.baseDirty = true; RT.save();
        T.setMode('station');
        break;
      }
      case 'react-build': {
        const err = B.commitReactivate(T.plan);
        if (err) return UI.toast(err, 'bad');
        UI.toast(`Jalur ${RT.fmtKm(T.plan.len)} direaktivasi${T.plan.made + T.plan.crossMade ? `, ${T.plan.made + T.plan.crossMade} wesel tersambung ke rel aktif` : ''}`, 'good');
        RT.R.baseDirty = true; RT.save();
        T.setMode('react');
        break;
      }
      // line controls
      case 'line-count': {
        if (!L) break;
        const d = +v, price = S.VEH[L.veh].price;
        if (d > 0) {
          if (G.money < price) return UI.toast('Dana tidak cukup', 'bad');
          S.spend(price, 'veh'); L.count++;
        } else if (L.count > 1) { L.count--; S.earn(price * 0.45, 'veh'); }
        G.netDirty = true; UI.refreshPanel(); break;
      }
      case 'line-fare': if (L) { L.fare = Math.max(0, L.fare + +v); G.netDirty = true; UI.refreshPanel(); } break;
      case 'line-name': if (L) { L.name = v.trim() || L.name; UI.refreshPanel(); } break;
      case 'line-color': if (L) { L.color = v; } break;
      case 'line-delete':
        if (L) UI.ask(`Hapus <b>${esc(L.name)}</b>? Armada dijual 45% harga (${rp(S.VEH[L.veh].price * L.count * 0.45)}).`, 'Hapus trayek', () => {
          const r = S.removeLine(L);
          UI.toast(`${L.name} dihapus, armada terjual ${rp(r)}`);
          UI.open('network'); RT.save();
        }, () => UI.open('line', L.id));
        break;
      case 'ask-yes': { const a = UI.pending; UI.pending = null; if (a) a.yes(); break; }
      case 'ask-no': { const a = UI.pending; UI.pending = null; if (a) a.no(); break; }
      case 'stop-name': {
        const s = G.stops[UI.view.id];
        if (s && v.trim()) s.name = v.trim();
        break;
      }
      case 'loan': {
        const amt = +v;
        if (amt > 0) { if (G.loan + amt > 5e12) return UI.toast('Batas pinjaman Rp 5 T', 'bad'); G.loan += amt; G.money += amt; }
        else { const pay = Math.min(G.loan, -amt); if (G.money < pay) return UI.toast('Dana tidak cukup', 'bad'); G.loan -= pay; G.money -= pay; }
        UI.refreshPanel(); break;
      }
      case 'new-game':
        UI.ask('Mulai permainan baru? Semua trayek, rel yang dibangun, dan simpanan sekarang akan <b>dihapus</b>.', 'Mulai baru', () => {
          RT.resetting = true; // keep the unload autosave from writing the old game back
          try { localStorage.removeItem(RT.SAVE_KEY); } catch (e) { /* storage unavailable */ }
          location.reload();
        }, () => UI.open('network'));
        break;
      case 'help': UI.open('help'); break;
    }
    UI.refreshTop();
  };

  function draftFare() { return T.draft.fare ?? S.VEH[T.draft.veh].fare; }
  function createFromDraft() {
    const d = T.draft, G = RT.G;
    if (!d || d.pts.length < 2) return UI.toast('Minimal 2 halte/stasiun', 'bad');
    const v = S.VEH[d.veh];
    const newHalte = T.mode === 'bus' ? d.pts.filter((p) => p.stopId == null).length : 0;
    const cost = S.lineCostToCreate(d.veh, d.count, newHalte);
    if (cost > G.money) return UI.toast(`Dana tidak cukup (${rp(cost)})`, 'bad');
    let ids;
    if (T.mode === 'bus') {
      ids = d.pts.map((p) => p.stopId ?? (S.busStopAt(p.node) || S.addStop({ type: 'bus', x: p.x, y: p.y, node: p.node, name: p.name })).id);
    } else ids = d.pts.map((p) => p.id);
    const first = G.stops[ids[0]].name, last = G.stops[ids[ids.length - 1]].name;
    const RAIL_PREFIX = { krl: 'KRL', krd: 'KA Lokal', kajj: 'KA', hsr: 'Kereta Cepat', mrt: 'MRT', lrt: 'LRT', tram: 'Trem', mono: 'Monorel', maglev: 'Maglev', apm: 'People Mover', funi: 'Funikular', cog: 'KA Bergigi', lori: 'Lori', gondola: 'Kereta Gantung' };
    const prefix = T.mode === 'bus' ? (d.veh === 'angkot' ? 'Angkot' : d.veh === 'brt' ? 'Trans' : 'Bus') : (RAIL_PREFIX[d.veh] || 'KA');
    const nm = `${prefix} ${first} – ${d.loop ? 'Melingkar' : last}`;
    const check = S.computeLegs(v.kind, d.veh, ids, d.loop);
    if (check.error) { d.loop = false; return UI.toast(check.error, 'bad'); }
    const L = S.createLine({ name: nm, veh: d.veh, count: d.count, fare: draftFare(), color: d.color, stops: ids, loop: d.loop });
    G.money -= cost; G.month.veh += v.price * d.count; G.month.build += cost - v.price * d.count;
    UI.toast(`${L.name} dibuka!`, 'good');
    T.setMode('select');
    UI.open('line', L.id);
    RT.save();
  }

  // in-panel confirmation (browser confirm() can be blocked inside embedded views)
  UI.ask = function (html, yesLabel, yes, no) {
    UI.pending = { html, yesLabel, yes, no: no || (() => UI.open('network')) };
    UI.view = { type: 'ask' };
    UI.refreshPanel();
  };
  UI.open = function (type, id) { UI.view = { type, id }; if (type === 'line') RT.R.selected = id; else RT.R.selected = null; UI.refreshPanel(); };
  UI.refresh = function () { UI.refreshTop(); UI.refreshPanel(); };

  UI.refreshTop = function () {
    const G = RT.G;
    if (!G) return;
    const d = S.date(G.day);
    const sum = G.summary || { riders: 0 };
    let daily = 0;
    for (const L of G.lines) daily += S.lineDaily(L).profit;
    daily -= S.maintDaily() + G.loan * 0.075 / 365;
    $('#t-money').textContent = rp(G.money);
    $('#t-money').className = G.money < 0 ? 'bad' : '';
    $('#t-date').textContent = d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
    $('#t-riders').textContent = num(sum.riders);
    $('#t-profit').textContent = (daily >= 0 ? '+' : '') + rp(daily) + '/hari';
    $('#t-profit').className = daily >= 0 ? 'good' : 'bad';
    const ap = Math.round(G.approval);
    $('#t-appr').textContent = ap + '%';
    $('#t-appr').className = ap < 25 ? 'bad' : ap < 45 ? 'warn' : 'good';
    document.querySelectorAll('[data-act=speed]').forEach((b) => b.classList.toggle('on', +b.dataset.v === RT.speed));
    document.querySelectorAll('#tools [data-act=tool]').forEach((b) => b.classList.toggle('on', b.dataset.v === T.mode));
  };

  // ---------- panel ----------
  UI.refreshPanel = function () {
    const G = RT.G;
    if (!G) return;
    let h = '';
    if (T.mode === 'bus') h = panelBusDraft();
    else if (T.mode === 'railline') h = panelRailDraft();
    else if (T.mode === 'track') h = panelTrack();
    else if (T.mode === 'station') h = panelStation();
    else if (T.mode === 'react') h = panelReact();
    else if (UI.view.type === 'line') h = panelLine(G.lines.find((l) => l.id === UI.view.id));
    else if (UI.view.type === 'stop') h = panelStop(G.stops[UI.view.id]);
    else if (UI.view.type === 'finance') h = panelFinance();
    else if (UI.view.type === 'help') h = panelHelp();
    else if (UI.view.type === 'ask' && UI.pending) h = `<h2>Yakin?</h2><p>${UI.pending.html}</p><div class="btns"><button class="danger" data-act="ask-yes">${esc(UI.pending.yesLabel)}</button><button data-act="ask-no">Batal</button></div>`;
    else h = panelNetwork();
    const p = $('#panel');
    const ae = document.activeElement;
    if (ae && p.contains(ae) && ae.matches('input:not([type=color])')) return; // don't clobber a field being typed in
    p.innerHTML = h;
  };

  const row = (k, v, cls = '') => `<div class="row"><span>${k}</span><b class="${cls}">${v}</b></div>`;
  const pm = (act, step, label) => `<div class="pm"><button data-act="${act}" data-v="${-step}">−</button><span>${label}</span><button data-act="${act}" data-v="${step}">+</button></div>`;
  const gusurHtml = (g) => {
    if (!g || !g.n) return row('Penggusuran', 'tidak ada', 'good');
    const parts = g.cnt.map((c, k) => (c ? `${num(c)} ${W.BLD_NAMES[k]}` : '')).filter(Boolean).join(', ');
    return `<div class="gusur"><b>⚠ Gusur ${num(g.n)} bangunan</b><div>${parts}</div><div>±${num(g.people)} warga pindah · kepuasan −${g.anger.toFixed(1)}</div></div>`;
  };

  function panelNetwork() {
    const G = RT.G, sum = G.summary;
    const lines = G.lines.slice().sort((a, b) => (b.stats?.riders || 0) - (a.stats?.riders || 0));
    let h = `<h2>Jaringan Transum ${esc(W.name)}</h2>`;
    if (sum) {
      h += row('Penduduk (data OSM)', num(sum.totalPop));
      h += row('Penduduk terlayani', `${num(sum.coveredPop)} (${Math.round(sum.coveredPop / Math.max(1, sum.totalPop) * 100)}%)`);
      h += row('Penumpang/hari', num(sum.riders));
      h += row('Pangsa perjalanan', `${(sum.riders / Math.max(1, sum.totalTrips) * 100).toFixed(1)}%`);
    }
    h += `<h3>Trayek & layanan (${G.lines.length})</h3>`;
    if (!lines.length) h += `<p class="hint">Belum ada trayek. Mulai dengan <b>🚆 Layanan KA</b> di rel eksisting, atau <b>🚌 Trayek Bus</b> di jalan.</p>`;
    h += '<div class="list">';
    for (const L of lines) {
      const d = S.lineDaily(L);
      h += `<div class="item" data-act="open" data-v="line:${L.id}"><i style="background:${L.color}"></i><div><b>${S.VEH[L.veh].icon} ${esc(L.name)}</b><small>${L.broken ? '<span class="bad">terputus</span>' : `${num(L.stats?.riders || 0)} pnp/hari · ${L.count} armada`}</small></div><em class="${d.profit >= 0 ? 'good' : 'bad'}">${rp(d.profit)}</em></div>`;
    }
    h += '</div>';
    h += `<div class="btns"><button data-act="finance">📊 Keuangan</button><button data-act="help">❓ Cara main</button><button data-act="new-game" class="ghost">Game baru</button></div>`;
    return h;
  }

  function panelLine(L) {
    if (!L) return panelNetwork();
    const v = S.VEH[L.veh], st = L.stats || { riders: 0, demand: 0, load: 0, served: 1 };
    const d = S.lineDaily(L);
    let h = `<div class="head"><input type="color" value="${L.color}" data-change="line-color"><input class="title" value="${esc(L.name)}" data-change="line-name"></div>`;
    h += `<p class="sub">${v.icon} ${v.name} · ${L.loop ? 'melingkar' : 'pergi-pulang'} · ${L.stops.length} ${L.kind === 'rail' ? 'stasiun' : 'halte'}</p>`;
    if (L.broken) h += `<p class="bad">⚠ ${esc(L.broken)}</p>`;
    h += row('Panjang rute (pp)', RT.fmtKm(L.len || 0));
    h += row('Waktu satu putaran', RT.fmtMin(L.cycle));
    h += row('Headway', RT.fmtMin(S.headway(L)), L.minHw && S.headway(L) <= L.minHw + 0.01 ? 'warn' : '');
    if (L.minHw) {
      h += row('Ruas jalur tunggal terpanjang', `${RT.fmtKm(L.singleRun)} → headway min ${RT.fmtMin(L.minHw)}`, 'warn');
      if (L.count > S.usefulCount(L)) h += `<p class="hint warn">Jalur tunggal membatasi frekuensi: lebih dari ${S.usefulCount(L)} rangkaian tidak menambah perjalanan. Bangun jalur ganda atau tambah stasiun untuk tempat berpapasan.</p>`;
    }
    h += pm('line-count', 1, `${L.count} armada <small>(${rp(v.price)}/unit)</small>`);
    h += pm('line-fare', 500, `Tarif ${rp(L.fare)}`);
    h += `<h3>Kinerja harian</h3>`;
    h += row('Permintaan', num(st.demand));
    h += row('Terangkut', num(st.riders), st.served < 0.95 ? 'warn' : '');
    h += row('Kepadatan jam sibuk', `${Math.round(st.load * 100)}%`, st.load > 1 ? 'bad' : st.load > 0.85 ? 'warn' : 'good');
    if (st.load > 1) h += `<p class="hint warn">Penuh sesak — tambah armada supaya penumpang tidak beralih ke motor.</p>`;
    h += row('Pendapatan tiket', rp(d.rev));
    h += row('Subsidi PSO', rp(d.pso));
    h += row('Biaya operasi', rp(-d.op), 'bad');
    h += row('Laba/hari', rp(d.profit), d.profit >= 0 ? 'good' : 'bad');
    h += `<h3>${L.kind === 'rail' ? 'Stasiun' : 'Halte'}</h3><ol class="stops">`;
    for (const id of L.stops) h += `<li data-act="open" data-v="stop:${id}">${esc(RT.G.stops[id].name)}</li>`;
    h += '</ol>';
    h += `<div class="btns"><button data-act="open" data-v="network:0">← Jaringan</button><button class="danger" data-act="line-delete">Hapus</button></div>`;
    return h;
  }

  function panelStop(s) {
    if (!s) return panelNetwork();
    const G = RT.G;
    const lines = G.lines.filter((L) => L.stops.includes(s.id));
    let h = `<div class="head"><input class="title" value="${esc(s.name)}" data-change="stop-name"></div>`;
    h += `<p class="sub">${s.type === 'rail' ? `Stasiun ${s.osm ? '(eksisting)' : '(baru, ' + B.MODES[s.mode].name.toLowerCase() + ')'}` : 'Halte bus'}${s.type === 'bus' ? ' · ' + esc(W.roadNameAt(s.node) || W.ROAD_NAMES[W.nodeCls[s.node]]) : ''}</p>`;
    if (s.type === 'rail' && !S.stationActive(s)) h += `<p class="warn">Belum tersambung rel aktif — reaktivasi jalur atau bangun rel.</p>`;
    if (s.type === 'rail') {
      h += row('Jalur di stasiun', S.trackNodes(s).length);
      h += row('Jenis rel', [...S.stationSystems(s)].map((k) => `${B.sys(k).icon} ${B.sys(k).name}`).join(', ') || '—');
    }
    h += row('Pengguna/hari', num(G.stopUse ? G.stopUse[s.id] || 0 : 0));
    h += `<h3>Dilayani</h3><div class="list">`;
    for (const L of lines) h += `<div class="item" data-act="open" data-v="line:${L.id}"><i style="background:${L.color}"></i><div><b>${esc(L.name)}</b></div></div>`;
    if (!lines.length) h += '<p class="hint">Belum ada trayek.</p>';
    h += `</div><div class="btns"><button data-act="open" data-v="network:0">← Jaringan</button></div>`;
    return h;
  }

  function vehButtons(kind) {
    return `<div class="seg">${Object.entries(S.VEH).filter(([, v]) => v.kind === kind).map(([k, v]) =>
      `<button data-act="draft-veh" data-v="${k}" class="${T.draft.veh === k ? 'on' : ''}">${v.icon} ${v.name}<small>${v.systems ? `rel ${v.systems.map((s) => B.sys(s).name.toLowerCase()).join('/')} · ` : ''}${v.cap} pnp · ${rp(v.price)}</small></button>`).join('')}</div>`;
  }
  function draftSummary(newHalte) {
    const d = T.draft, v = S.VEH[d.veh];
    const len = d.legs.reduce((a, l) => a + l.len, 0);
    let h = `<ol class="stops">${d.pts.map((p) => `<li>${esc(p.name)}${p.stopId == null && T.mode === 'bus' ? ' <small>(baru)</small>' : ''}</li>`).join('')}</ol>`;
    if (d.pts.length >= 2) h += row('Panjang satu arah', RT.fmtKm(len));
    h += pm('draft-count', 1, `${d.count} armada`);
    h += pm('draft-fare', 500, `Tarif ${rp(draftFare())}`);
    const cost = S.lineCostToCreate(d.veh, d.count, newHalte);
    h += row('Biaya awal', rp(cost), cost > RT.G.money ? 'bad' : '');
    h += row('Biaya operasi', rp(v.opDay * d.count) + '/hari');
    h += `<div class="btns"><button class="primary" data-act="draft-create" ${d.pts.length < 2 ? 'disabled' : ''}>Buka trayek</button><button data-act="draft-undo">↶ Hapus terakhir</button><button class="ghost" data-act="tool" data-v="select">Batal</button></div>`;
    return h;
  }
  function panelBusDraft() {
    const d = T.draft;
    let h = `<h2>🚌 Trayek baru</h2>${vehButtons('bus')}`;
    h += `<p class="hint">Klik di jalan untuk menaruh halte. Rute mengikuti jalan riil & arah satu-arah. ${S.VEH[d.veh].maxCls <= 3 ? '<b>Bus besar hanya lewat jalan tersier ke atas.</b>' : d.veh === 'angkot' ? 'Angkot bisa masuk jalan kampung.' : 'Bus sedang tidak masuk jalan lingkungan.'} Klik halte pertama lagi untuk rute melingkar.</p>`;
    return h + draftSummary(d.pts.filter((p) => p.stopId == null).length);
  }
  function panelRailDraft() {
    let h = `<h2>🚆 Layanan kereta baru</h2>${vehButtons('rail')}`;
    h += `<p class="hint">Klik stasiun berurutan. Kereta hanya bisa lewat jenis rel yang cocok (KRL di rel konvensional, trem di rel trem, dst). Perlu rel baru? pakai <b>🛤 Bangun Rel</b>.</p>`;
    return h + draftSummary(0);
  }
  function costRows(c) {
    let h = '';
    if (c.track) h += row('Konstruksi', rp(c.track));
    if (c.station) h += row('Bangunan stasiun', rp(c.station));
    if (c.bridge) h += row('Jembatan sungai', rp(c.bridge));
    if (c.crossing) h += row('Perlintasan/flyover', rp(c.crossing));
    if (c.links) h += row('Wesel sambungan', rp(c.links));
    if (c.gusur) h += row('Ganti rugi gusur' + (B.gusurMult() > 1 ? ` (×${B.gusurMult()})` : ''), rp(c.gusur), 'warn');
    h += row('Total', rp(c.total), c.total > RT.G.money ? 'bad' : '');
    return h;
  }
  // Jalur tunggal / ganda: one drawn line either way, the type decides cost and capacity
  function tracksButtons(act, cur, sub) {
    return `<div class="seg two">${[1, 2].map((t) => `<button data-act="${act}" data-v="${t}" class="${cur === t ? 'on' : ''}">${t === 1 ? '━ ' : '☰ '}${B.TRACKS[t].name}<small>${sub(t)}</small></button>`).join('')}</div>`
      + `<p class="hint">${cur === 1 ? 'Jalur tunggal: kereta berpapasan hanya di stasiun, jadi frekuensi terbatas oleh ruas tunggal terpanjang.' : 'Jalur ganda: dua arah jalan bersamaan, frekuensi bebas. Koridor gusur sedikit lebih lebar.'}</p>`;
  }
  function panelTrack() {
    const d = T.draft, p = T.plan, SY = B.sys(d.sys);
    // 1. which rail system
    let h = `<h2>🛤 Bangun rel</h2><label>Jenis rel</label><div class="seg sys">${Object.entries(B.SYSTEMS).map(([k, s]) =>
      `<button data-act="track-sys" data-v="${k}" class="${d.sys === k ? 'on' : ''}" title="${esc(s.desc)}">${s.icon}<span>${s.name}</span></button>`).join('')}</div>`;
    h += `<p class="hint"><b>${SY.icon} ${SY.name}</b> — ${esc(SY.desc)}${SY.minR ? ` Tikungan min. R ${RT.fmtKm(SY.minR)}.` : ''}</p>`;
    // 2. how it is built (only the ways this system allows)
    h += `<div class="seg">${SY.modes.map((k) => { const m = B.MODES[k]; return `<button data-act="track-mode" data-v="${k}" class="${d.mode === k ? 'on' : ''}">${m.name}<small>${rp(m.perKm * SY.costF)}/km</small></button>`; }).join('')}</div>`;
    if (d.sys !== 'gondola') h += tracksButtons('track-tracks', d.tracks, (t) => `${rp(B.MODES[d.mode].perKm * B.TRACKS[t].costF * SY.costF)}/km`);
    const DRAW = { straight: ['📏 Lurus', 'Klik titik demi titik, garis lurus.'], curve: ['⌒ Lengkung', 'Klik titik kontrol (kotak kuning), lalu titik ujung.'], free: ['〰 Bebas', 'Tiap ruas melengkung mengikuti arah ruas sebelumnya. Mulai dari rel yang ada = cabang menyatu halus.'] };
    if (d.mode === 'street') h += `<p class="hint">🛣 Rel di jalan: klik titik-titik di jalan, rel otomatis mengikuti jalan asli. Tidak ada gusur.</p>`;
    else {
      h += `<div class="seg">${Object.entries(DRAW).map(([k, v]) => `<button data-act="track-draw" data-v="${k}" class="${d.draw === k ? 'on' : ''}">${v[0]}</button>`).join('')}</div>`;
      h += `<p class="hint">${DRAW[d.draw][1]}${d.draw === 'curve' && d.ctrl ? ' <b>Sekarang klik titik ujung.</b>' : ''} Mulai/akhiri di rel ${SY.name.toLowerCase()} yang ada (titik hijau = nyambung). Klik dua kali / Enter untuk selesai, klik kanan untuk mundur. ${d.mode === 'grade' ? 'Di atas tanah: gusur koridor ±9 m.' : d.mode === 'elev' ? 'Layang: gusur hanya bangunan yang kena tiang.' : d.mode === 'aerial' ? 'Kabel udara: lurus antar tiang, gusur hanya tiang.' : 'Bawah tanah: tanpa gusur, tapi mahal.'}</p>`;
    }
    if (p && d.pts.length >= 2) {
      h += row('Panjang', RT.fmtKm(p.len));
      if (isFinite(p.minR) && d.mode !== 'street') h += row('Radius tikungan terkecil', `${Math.round(p.minR)} m`, p.minR < SY.minR ? 'bad' : p.minR < SY.minR * 2 ? 'warn' : 'good');
      if (p.water.n) h += row('Melintasi sungai', `${p.water.n}× ${esc(p.water.names.join(', '))}`);
      if (p.roads) h += row('Memotong jalan besar', `${p.roads}×`);
      h += gusurHtml(p.g) + costRows(p.cost);
      for (const e of p.errors) h += `<p class="bad">${esc(e)}</p>`;
      const ends = d.pts[0][2] || d.pts[d.pts.length - 1][2];
      if (p.cross.length) h += `<p class="good">🔀 Sambung ke jalur ganda: ${p.cross.length} wesel silang ke rel sebelahnya</p>`;
      if (p.joins.length) h += `<p class="good">🔀 ${p.joins.length} sambungan lengkung otomatis ke rel terdekat</p>`;
      else if (!ends) h += `<p class="warn">Rel ini belum tersambung ke jaringan — akhiri dekat rel aktif supaya otomatis disambung.</p>`;
      h += `<div class="btns">${T.locked ? `<button class="primary" data-act="track-build" ${p.errors.length ? 'disabled' : ''}>Bangun ${rp(p.cost.total)}</button><button data-act="track-continue">Lanjut gambar</button>` : `<button class="primary" onclick="RT.T.finishTrack()">Selesai gambar</button>`}<button class="ghost" data-act="tool" data-v="track">Ulang</button></div>`;
    }
    return h;
  }
  function panelStation() {
    const p = T.plan;
    let h = `<h2>🏢 Stasiun baru</h2><p class="hint">Arahkan ke rel (eksisting atau baru), lalu klik. Tapak stasiun ikut tipe rel: di atas tanah butuh lahan paling luas.</p>`;
    if (!p) return h;
    h += T.locked ? `<label>Nama <input id="st-name" value="${esc(p.name)}"></label>` : row('Nama', esc(p.name));
    h += row('Tipe', B.MODES[p.mode].name);
    h += row('Jalur dilayani', p.tracks.length > 1 ? `${p.tracks.length} jalur (peron di semua sisi)` : 'jalur tunggal', p.tracks.length > 1 ? 'good' : '');
    h += gusurHtml(p.g) + costRows(p.cost);
    for (const e of p.errors) h += `<p class="bad">${esc(e)}</p>`;
    if (T.locked) h += `<div class="btns"><button class="primary" data-act="station-build" ${p.errors.length ? 'disabled' : ''}>Bangun ${rp(p.cost.total)}</button><button class="ghost" data-act="plan-cancel">Batal</button></div>`;
    return h;
  }
  function panelReact() {
    const p = T.plan;
    let h = `<h2>♻ Reaktivasi jalur</h2><p class="hint">Arahkan ke rel mati (garis coklat putus-putus). Banyak bekas jalur trem/KA di Jogja sudah jadi permukiman — siap-siap gusur.</p>`;
    if (!p) return h;
    h += row('Jalur', esc(p.name || 'Jalur tanpa nama'));
    h += row('Status', p.st === 1 ? 'Dalam konstruksi' : 'Jalur mati');
    h += row('Panjang', RT.fmtKm(p.len));
    h += tracksButtons('react-tracks', p.tracks, (t) => (t === 1 ? 'pakai rel lama' : '+ rel kedua baru'));
    if (p.bridges) h += row('Jembatan diperbaiki', p.bridges);
    if (p.cross.length) h += `<p class="good">🔀 ${p.cross.length} wesel silang ke rel sebelah (jalur ganda)</p>`;
    if (p.trimmed && p.trimmed.length) h += `<p class="hint">Ujung rel lama dipotong ${RT.fmtKm(p.trimmed.reduce((a, id) => a + W.re[id].len, 0))} supaya lengkungannya muat.</p>`;
    const nJoin = (p.links || []).length + (p.joins || []).length;
    h += nJoin ? `<p class="good">🔀 ${nJoin} sambungan lengkung otomatis ke rel aktif</p>`
      : p.connected ? row('Sambungan', 'sudah menyambung', 'good')
      : `<p class="warn">Bagian ini belum menyambung ke rel aktif. Reaktivasi lanjutannya, atau bangun rel penghubung.</p>`;
    h += gusurHtml(p.g) + costRows(p.cost);
    if (T.locked) h += `<div class="btns"><button class="primary" data-act="react-build">Reaktivasi ${rp(p.cost.total)}</button><button class="ghost" data-act="plan-cancel">Batal</button></div>`;
    else h += `<p class="hint">Klik untuk memilih jalur ini.</p>`;
    return h;
  }
  function panelFinance() {
    const G = RT.G;
    const cols = [{ label: 'Bulan ini', ...G.month }, ...G.history.slice(-3).reverse()];
    const lines = [['Tiket', 'rev', 1], ['Subsidi PSO', 'pso', 1], ['Operasi armada', 'op', -1], ['Perawatan', 'maint', -1], ['Bunga', 'interest', -1], ['Konstruksi', 'build', -1], ['Ganti rugi', 'gusur', -1], ['Armada', 'veh', -1]];
    let h = `<h2>📊 Keuangan</h2><table class="fin"><tr><th></th>${cols.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr>`;
    for (const [n, k, s] of lines) h += `<tr><td>${n}</td>${cols.map((c) => `<td class="${s < 0 ? 'bad' : 'good'}">${rp(s * (c[k] || 0))}</td>`).join('')}</tr>`;
    h += `<tr class="tot"><td>Saldo</td>${cols.map((c) => { const t = c.rev + c.pso - c.op - c.maint - c.interest - c.build - c.gusur - c.veh; return `<td class="${t >= 0 ? 'good' : 'bad'}">${rp(t)}</td>`; }).join('')}</tr></table>`;
    h += `<h3>Pinjaman bank (7,5%/thn)</h3>` + row('Utang', rp(G.loan));
    h += `<div class="btns"><button data-act="loan" data-v="500000000000">Pinjam Rp 500 M</button><button data-act="loan" data-v="-500000000000">Bayar Rp 500 M</button></div>`;
    h += `<div class="btns"><button data-act="open" data-v="network:0">← Jaringan</button></div>`;
    return h;
  }
  function panelHelp() {
    return `<h2>❓ Cara main</h2><ul class="help">
      <li>Peta = jalan, rel, sungai & 1,8 juta bangunan asli seluruh DI Yogyakarta (plus Klaten–Solo) dari OpenStreetMap. Zoom out untuk melihat semuanya.</li>
      <li><b>🚆 Layanan KA</b>: klik stasiun berurutan di rel eksisting (Yogyakarta, Wates, Bandara YIA, Klaten, Solo Balapan…).</li>
      <li><b>🚌 Trayek Bus</b>: klik jalan untuk naruh halte. Rute ikut jalan riil & satu arah.</li>
      <li><b>🛤 Bangun Rel</b>: pilih <b>jenis rel</b> (kereta konvensional, kereta cepat, MRT, LRT, trem, monorel, maglev, people mover, funikular, kereta bergigi, lori, kereta gantung), lalu gambar jalurnya. Tiap jenis punya kereta, cara bangun, dan batas tikungan sendiri — trem bisa dibangun di jalan raya tanpa gusur.</li>
      <li><b>🏢 Stasiun</b>: taruh di rel. <b>♻ Reaktivasi</b>: hidupkan jalur mati (mis. eks jalur Magelang & Bantul).</li>
      <li>Penumpang dihitung dari kepadatan rumah & lokasi kerja, waktu tempuh, headway, tarif — dibanding naik motor.</li>
      <li>Gusur menurunkan kepuasan warga. Di bawah 40% ganti rugi naik, di bawah 25% subsidi PSO dihentikan.</li>
      <li>Geser peta: drag · Zoom: scroll · Esc batal · Backspace hapus titik · Spasi jeda · 1–6 pilih alat.</li></ul>
      <div class="btns"><button data-act="open" data-v="network:0">← Jaringan</button></div>`;
  }

  // ---------- hover + toasts ----------
  let hoverT = 0;
  UI.hoverInfo = function (wx, wy) {
    const now = performance.now();
    if (now - hoverT < 60) return;
    hoverT = now;
    const n = W.snapRoad(wx, wy, 40, 5);
    const c = W.cellIndex(wx, wy);
    let t = '';
    if (n >= 0) t += `${esc(W.roadNameAt(n) || W.ROAD_NAMES[W.nodeCls[n]])} <small>${W.ROAD_NAMES[W.nodeCls[n]]}</small>`;
    if (c >= 0) t += ` · 👥 ${num(W.cellPop[c])} · 💼 ${num(W.cellJobs[c])} <small>per 16 ha</small>`;
    $('#hover').innerHTML = t;
  };
  UI.toast = function (msg, kind = '') {
    const el = document.createElement('div');
    el.className = 'toast ' + kind;
    el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => el.classList.add('out'), 3800);
    setTimeout(() => el.remove(), 4400);
  };
})();
