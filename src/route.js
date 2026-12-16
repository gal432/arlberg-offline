// Routing over runs, lifts and village streets. No browser APIs, so it is tested in Node.
const SPEED = { 1: 4.5, 2: 5, 3: 4, 4: 3, 5: 2 };
export const LEVEL = { 1: 'Blue', 2: 'Red', 3: 'Black', 4: 'Ski route', 5: 'Off-piste' };

export function prepare(map) {
  const N = map.nodes.length / 3, X = new Float32Array(N), Y = new Float32Array(N), Z = new Float32Array(N);
  for (let i = 0; i < N; i++) { X[i] = map.nodes[i * 3] / 10; Y[i] = map.nodes[i * 3 + 1] / 10; Z[i] = map.nodes[i * 3 + 2] / 10; }
  const adj = Array.from({ length: N }, () => []), onSnow = new Uint8Array(N), onFoot = new Uint8Array(N);
  const D = (a, b) => Math.hypot(X[a] - X[b], Y[a] - Y[b]);
  const lifts = new Map(), runs = new Map();
  map.ways.forEach((w, wi) => {
    if (w.k === 'l') { (lifts.get(w.id) || lifts.set(w.id, { id: w.id, name: w.n, ref: w.r, t: w.t, parts: [] }).get(w.id)).parts.push(w); return; }
    if (w.u != null) (runs.get(w.u) || runs.set(w.u, { id: w.u, name: w.n, ref: w.r, parts: [] }).get(w.u)).parts.push(w);
    for (let i = 1; i < w.g.length; i++) {
      const a = w.g[i - 1], b = w.g[i], l = D(a, b), dz = Z[b] - Z[a];
      if (w.k === 'p') {
        onSnow[a] = onSnow[b] = 1;
        const s = -dz / (l || 1) < .04 ? 2.5 : SPEED[w.d];
        adj[a].push({ to: b, k: 'p', w: wi, l, t: l / s + Math.max(0, dz) * 8, d: w.d });
        if (w.b) adj[b].push({ to: a, k: 'p', w: wi, l, t: l / 1.5 + Math.max(0, -dz) * 10, d: w.d });
      } else {
        onFoot[a] = onFoot[b] = 1;
        adj[a].push({ to: b, k: 'w', w: wi, l, t: l / 1.1 + Math.max(0, dz) * 5 });
        adj[b].push({ to: a, k: 'w', w: wi, l, t: l / 1.1 + Math.max(0, -dz) * 5 });
      }
    }
  });
  for (let i = 0; i < map.links.length; i += 2) {
    const a = map.links[i], b = map.links[i + 1], l = D(a, b), dz = Z[b] - Z[a];
    adj[a].push({ to: b, k: 'c', l, t: 8 + l / 1.1 + Math.max(0, dz) * 8 });
    adj[b].push({ to: a, k: 'c', l, t: 8 + l / 1.1 + Math.max(0, -dz) * 8 });
  }
  for (const L of lifts.values()) { // any station to any later one without queueing again
    const st = [L.parts[0].g[0], ...L.parts.map(p => p.g.at(-1))]; L.stations = st; L.bottom = st[0]; L.top = st.at(-1);
    for (let i = 0; i < L.parts.length; i++) {
      let g = [st[i]], s = 0, l = 0;
      for (let j = i; j < L.parts.length; j++) {
        const p = L.parts[j]; g = g.concat(p.g.slice(1)); s += p.s; l = 0; for (let q = 1; q < g.length; q++) l += D(g[q - 1], g[q]);
        adj[st[i]].push({ to: st[j + 1], k: 'l', id: L.id, l, t: p.w + s, g });
        if (L.parts.every(p => p.b)) adj[st[j + 1]].push({ to: st[i], k: 'l', id: L.id, l, t: p.w + s, g: g.slice().reverse(), down: 1 });
      }
    }
  }
  for (const r of runs.values()) {
    r.d = Math.max(...r.parts.map(p => p.d)); r.len = 0; let hi = -1, lo = -1;
    for (const p of r.parts) { for (const n of p.g) { if (hi < 0 || Z[n] > Z[hi]) hi = n; if (lo < 0 || Z[n] < Z[lo]) lo = n; } for (let i = 1; i < p.g.length; i++) r.len += D(p.g[i - 1], p.g[i]); }
    r.top = hi; r.bottom = lo;
  }
  const practice = new Set([...lifts.values()].filter(L => /platter|rope_tow|magic_carpet/.test(L.t)).map(L => L.id));
  const cells = new Map();
  for (let i = 0; i < N; i++) if (onSnow[i] || onFoot[i]) { const k = Math.floor(X[i] / 200) * 1e4 + Math.floor(Y[i] / 200); (cells.get(k) || cells.set(k, []).get(k)).push(i); }
  return { map, N, X, Y, Z, adj, onSnow, onFoot, lifts, runs, cells, practice };
}

function segDist(x, y, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
  return [Math.hypot(x - ax - t * dx, y - ay - t * dy), t];
}

// Places where a person at x,y can join the network (Map node -> access seconds)
export function access(G, x, y, { start = false } = {}) {
  const near = []; let r = 1;
  const a = Math.floor(x / 200), b = Math.floor(y / 200);
  for (; r <= 8 && near.length < 6; r++) { near.length = 0; for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) for (const n of G.cells.get((a + i) * 1e4 + b + j) || []) near.push([n, Math.hypot(G.X[n] - x, G.Y[n] - y)]); }
  const out = new Map(); if (!near.length) return out;
  for (const set of [G.onSnow, G.onFoot]) {
    const c = near.filter(p => set[p[0]]); if (!c.length) continue;
    const m = Math.min(...c.map(p => p[1])); if (m > 1200) continue;
    for (const [n, d] of c) if (d <= Math.max(45, m + 25)) out.set(n, Math.min(out.get(n) ?? 1e9, d * 1.5));
  }
  if (start) { // riding a lift: continue from its next station
    const snow = Math.min(...near.filter(p => G.onSnow[p[0]]).map(p => p[1]), 1e9);
    if (snow > 35) for (const L of G.lifts.values()) for (const p of L.parts) for (let i = 1; i < p.g.length; i++) {
      const [d] = segDist(x, y, G.X[p.g[i - 1]], G.Y[p.g[i - 1]], G.X[p.g[i]], G.Y[p.g[i]]);
      if (d < 20) out.set(p.g.at(-1), 60);
    }
  }
  return out;
}

// maxD: hardest run allowed (1-3). routes: also allow unpatrolled ski routes.
export function route(G, from, to, { maxD = 3, routes = false } = {}) {
  const cost = new Float64Array(G.N).fill(Infinity), prev = new Array(G.N), heap = [];
  const push = (n, c) => { let i = heap.length; heap.push([n, c]); while (i) { const p = (i - 1) >> 1; if (heap[p][1] <= c) break; heap[i] = heap[p]; i = p; } heap[i] = [n, c]; };
  const pop = () => { const top = heap[0], x = heap.pop(); if (heap.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][1] < heap[c][1]) c++; if (heap[c][1] >= x[1]) break; heap[i] = heap[c]; i = c; } heap[i] = x; } return top; };
  for (const [n, c] of from) { cost[n] = c; push(n, c); }
  let best = -1, bestC = Infinity;
  while (heap.length) {
    const [u, c] = pop(); if (c > cost[u]) continue; if (c >= bestC) break;
    if (to.has(u) && c + to.get(u) < bestC) { bestC = c + to.get(u); best = u; }
    for (const e of G.adj[u]) {
      if (e.k === 'p' && (e.d > 3 ? e.d > 4 || !routes : e.d > maxD)) continue;
      // reluctance, not time: prefer skiing to walking, and avoid riding lifts down
      const w = e.k === 'w' || e.k === 'c' ? e.t * 1.6 : e.k === 'l' ? e.t + (e.down ? 420 : 0) + (e.l < 450 && G.practice.has(e.id) ? 400 : 0) : e.d === 4 ? e.t * 4 : e.t;
      if (c + w < cost[e.to]) { cost[e.to] = c + w; prev[e.to] = [u, e]; push(e.to, c + w); }
    }
  }
  if (best < 0) return null;
  const edges = []; for (let n = best; prev[n] && !(from.has(n) && cost[n] === from.get(n)); n = prev[n][0]) edges.unshift([prev[n][0], prev[n][1]]);
  return describe(G, edges, best);
}

// Try the chosen limits first, then relax them one at a time and say so.
export function plan(G, from, to, opt) {
  const tries = [opt]; for (let d = opt.maxD + 1; d <= 3; d++) tries.push({ ...opt, maxD: d });
  if (!opt.routes) for (let d = opt.maxD; d <= 3; d++) tries.push({ maxD: d, routes: true });
  for (const o of tries) { const r = route(G, from, to, o); if (r) return { ...r, needs: { maxD: o.maxD > opt.maxD ? o.maxD : 0, routes: o.routes && !opt.routes } }; }
  return null;
}

function describe(G, edges, end) {
  const first = edges.length ? edges[0][0] : end, pts = [[G.X[first], G.Y[first], G.Z[first], 0]]; let raw = [];
  for (const [a, e] of edges) {
    const w = e.w != null ? G.map.ways[e.w] : null, i0 = pts.length - 1;
    for (const n of e.g ? e.g.slice(1) : [e.to]) pts.push([G.X[n], G.Y[n], G.Z[n], e.k === 'l' ? 1 : 0]);
    const type = e.k === 'l' ? 'lift' : e.k === 'p' ? 'run' : 'walk';
    const key = type === 'lift' ? 'l' + e.id : type === 'run' ? 'r' + (w.n || w.r || '?') : 'w';
    const p = raw.at(-1);
    if (p && p.key === key && type !== 'lift') { p.len += e.l; p.time += e.t; p.i1 = pts.length - 1; if (w?.d > p.d) p.d = w.d; }
    else raw.push({ type, key, id: e.id, name: type === 'lift' ? G.lifts.get(e.id).name : type === 'run' ? w.n : '', ref: type === 'lift' ? '' : w?.r || '', t: type === 'lift' ? G.lifts.get(e.id).t : '', down: !!e.down, d: type === 'run' ? w.d : 0, len: e.l, time: e.t, i0, i1: pts.length - 1 });
  }
  // fold tiny fragments (joins, unnamed stubs) into a neighbouring step
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < raw.length && raw.length > 1; i++) {
      const s = raw[i], A = raw[i - 1], B = raw[i + 1];
      if (s.key === 'r?' && A && B && A.key === B.key && A.type === 'run') { A.len += s.len + B.len; A.time += s.time + B.time; A.d = Math.max(A.d, s.d, B.d); A.i1 = B.i1; raw.splice(i, 2); changed = true; break; }
      const tiny = s.type === 'walk' ? s.len < 90 : s.type === 'run' && s.len < (s.key === 'r?' ? 250 : 60);
      const pick = [raw[i - 1], raw[i + 1]].filter(n => n && n.type !== 'lift').sort((a, b) => (a.type === 'walk') - (b.type === 'walk') || b.len - a.len)[0];
      if (tiny && pick) { pick.len += s.len; pick.time += s.time; pick.d = pick.type === 'run' ? Math.max(pick.d, s.d) : 0; pick.i0 = Math.min(pick.i0, s.i0); pick.i1 = Math.max(pick.i1, s.i1); }
      else if (tiny && s.len < 40) { const n = raw[i + 1] || raw[i - 1]; n.time += s.time; if (raw[i + 1]) n.i0 = s.i0; else n.i1 = s.i1; }
      else if (i && s.key === raw[i - 1].key && s.type !== 'lift') { const p = raw[i - 1]; p.len += s.len; p.time += s.time; p.i1 = s.i1; p.d = Math.max(p.d, s.d); }
      else continue;
      raw.splice(i, 1); changed = true; break;
    }
  }
  for (const s of raw) s.dz = pts[s.i1][2] - pts[s.i0][2];
  return { pts, steps: raw, time: raw.reduce((t, s) => t + s.time, 0), len: raw.reduce((t, s) => t + s.len, 0) };
}

// Where along the route is x,y? Looks near the last known segment first so crossings do not confuse it.
export function locate(r, x, y, last = 0) {
  let best = null;
  for (let i = 1; i < r.pts.length; i++) {
    const a = r.pts[i - 1], b = r.pts[i], [d, t] = segDist(x, y, a[0], a[1], b[0], b[1]);
    const jump = i < last ? (last - i) * 3 : Math.max(0, i - last - 12) * .6, score = d + Math.min(60, jump);
    if (!best || score < best.score) best = { score, d, i, t };
  }
  return best || { d: r.pts.length ? Math.hypot(x - r.pts[0][0], y - r.pts[0][1]) : 1e9, i: 0, t: 0 };
}

// Adds the stretch from the person to the network and from the network to the door.
export function withEnds(r, from, to, z) {
  const add = (p, q, front) => {
    const l = Math.hypot(p[0] - q[0], p[1] - q[1]); if (l < 5) return;
    const pt = front ? p : q; if (front) { r.pts.unshift([pt[0], pt[1], z(pt[0], pt[1]), 0]); for (const s of r.steps) { s.i0++; s.i1++; } } else r.pts.push([pt[0], pt[1], z(pt[0], pt[1]), 0]);
    const n = r.pts.length - 1, t = l / 1.1, near = front ? r.steps[0] : r.steps.at(-1);
    if (near && (l < 60 || near.type === 'walk')) { near.len += l; near.time += t; if (front) near.i0 = 0; else near.i1 = n; }
    else { const s = { type: 'walk', key: 'w', name: '', ref: '', d: 0, len: l, time: t, i0: front ? 0 : n - 1, i1: front ? 1 : n, dz: 0 }; front ? r.steps.unshift(s) : r.steps.push(s); }
    r.time += t; r.len += l;
  };
  if (from) add(from, r.pts[0], true);
  if (to) add(r.pts.at(-1), to, false);
  return r;
}
