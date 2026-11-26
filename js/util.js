// Shared helpers: number formatting, a binary heap, small geometry.
'use strict';
const RT = (window.RT = {});

RT.fmtRp = function (n) {
  const s = n < 0 ? '-' : '';
  const a = Math.abs(n);
  const f = (v, d) => v.toLocaleString('id-ID', { maximumFractionDigits: d, minimumFractionDigits: 0 });
  if (a >= 1e12) return `${s}Rp ${f(a / 1e12, 2)} T`;
  if (a >= 1e9) return `${s}Rp ${f(a / 1e9, a >= 1e11 ? 0 : 1)} M`;
  if (a >= 1e6) return `${s}Rp ${f(a / 1e6, a >= 1e8 ? 0 : 1)} jt`;
  if (a >= 1e3) return `${s}Rp ${f(a / 1e3, 0)} rb`;
  return `${s}Rp ${f(a, 0)}`;
};
RT.fmtNum = (n) => Math.round(n).toLocaleString('id-ID');
RT.fmtKm = (m) => (m >= 1000 ? `${(m / 1000).toLocaleString('id-ID', { maximumFractionDigits: 1 })} km` : `${Math.round(m)} m`);
RT.fmtMin = (m) => (m >= 60 ? `${Math.floor(m / 60)} j ${Math.round(m % 60)} mnt` : `${Math.round(m)} mnt`);
RT.esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Min-heap keyed by float, values are ints. Lazy deletion: callers skip stale pops.
RT.Heap = class {
  constructor(cap = 1024) { this.k = new Float64Array(cap); this.v = new Int32Array(cap); this.n = 0; }
  clear() { this.n = 0; }
  push(key, val) {
    if (this.n === this.k.length) {
      const k = new Float64Array(this.n * 2); k.set(this.k); this.k = k;
      const v = new Int32Array(this.n * 2); v.set(this.v); this.v = v;
    }
    let i = this.n++;
    const K = this.k, V = this.v;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (K[p] <= key) break;
      K[i] = K[p]; V[i] = V[p]; i = p;
    }
    K[i] = key; V[i] = val;
  }
  pop() { // returns value; key in this.lastKey
    const K = this.k, V = this.v;
    const top = V[0]; this.lastKey = K[0];
    const n = --this.n;
    if (n > 0) {
      const key = K[n], val = V[n];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && K[c + 1] < K[c]) c++;
        if (K[c] >= key) break;
        K[i] = K[c]; V[i] = V[c]; i = c;
      }
      K[i] = key; V[i] = val;
    }
    return top;
  }
};

RT.dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
// distance from point to segment, plus t in [0,1]
RT.segDist = function (px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const L2 = dx * dx + dy * dy;
  let t = L2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const x = ax + t * dx, y = ay + t * dy;
  return { d: Math.hypot(px - x, py - y), t, x, y };
};
RT.segCross = function (ax, ay, bx, by, cx, cy, dx, dy) {
  const d1x = bx - ax, d1y = by - ay, d2x = dx - cx, d2y = dy - cy;
  const den = d1x * d2y - d1y * d2x;
  if (Math.abs(den) < 1e-9) return false;
  const t = ((cx - ax) * d2y - (cy - ay) * d2x) / den;
  const u = ((cx - ax) * d1y - (cy - ay) * d1x) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
};
RT.polyLen = function (pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return L;
};

RT.LINE_COLORS = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#42d4f4', '#f032e6', '#9a6324', '#469990', '#800000', '#000075', '#bfef45', '#ffd8b1', '#808000', '#dcbeff'];
