// raw/ -> public/data: routing network (map.json), terrain heights (height.bin) and ground texture (ground.jpg)
import fs from 'node:fs';
import sharp from 'sharp';
import { EXT, PROJ, toXY, toPixel } from './area.mjs';
const read = n => JSON.parse(fs.readFileSync(`raw/${n}.json`));
const W = EXT.x1 - EXT.x0, H = EXT.y1 - EXT.y0;
const inside = (x, y, m = 0) => x > EXT.x0 + m && x < EXT.x1 - m && y > EXT.y0 + m && y < EXT.y1 - m;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// ---------- elevation ----------
const tiles = new Map();
for (const f of fs.readdirSync('raw/dem')) {
  const { data } = await sharp('raw/dem/' + f).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const e = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) e[i] = data[i * 3] * 256 + data[i * 3 + 1] + data[i * 3 + 2] / 256 - 32768;
  tiles.set(f.slice(0, -4), e);
}
const px = (X, Y) => tiles.get(`${X >> 8}_${Y >> 8}`)[(Y & 255) * 256 + (X & 255)];
function elev(x, y) {
  x = Math.min(EXT.x1, Math.max(EXT.x0, x)); y = Math.min(EXT.y1, Math.max(EXT.y0, y));
  let [u, v] = toPixel(x, y, 13); u -= .5; v -= .5;
  const X = Math.floor(u), Y = Math.floor(v), a = u - X, b = v - Y;
  return (px(X, Y) * (1 - a) + px(X + 1, Y) * a) * (1 - b) + (px(X, Y + 1) * (1 - a) + px(X + 1, Y + 1) * a) * b;
}
const CH = 12, Q = 64, GX = CH * Q + 1, GY = CH * Q + 1;            // 12x12 chunks of 64 quads
const hb = new Uint16Array(GX * GY);
for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++)
  hb[j * GX + i] = Math.round(elev(EXT.x0 + W * i / (GX - 1), EXT.y1 - H * j / (GY - 1)) * 10);
fs.writeFileSync('public/data/height.bin', Buffer.from(hb.buffer));

// ---------- network ----------
const ski = read('ski'), roads = read('roads'), places = read('places'), buildings = read('buildings'), land = read('land');
const nodes = [], nodeId = new Map(), ways = [], areas = [];
const addNode = (x, y) => { nodes.push([x, y, elev(x, y)]); return nodes.length - 1; };
const osmNode = p => {
  const k = p.lat.toFixed(7) + ',' + p.lon.toFixed(7);
  if (!nodeId.has(k)) nodeId.set(k, addNode(...toXY(p.lon, p.lat)));
  return nodeId.get(k);
};
// node list with no gap longer than 25 m, so snapping to the nearest vertex is accurate
const densify = geom => {
  const out = [osmNode(geom[0])];
  for (let i = 1; i < geom.length; i++) {
    const a = out.at(-1), b = osmNode(geom[i]); if (a === b) continue;
    const n = Math.ceil(dist(nodes[a], nodes[b]) / 25);
    for (let k = 1; k < n; k++) out.push(addNode(nodes[a][0] + (nodes[b][0] - nodes[a][0]) * k / n, nodes[a][1] + (nodes[b][1] - nodes[a][1]) * k / n));
    out.push(b);
  }
  return out;
};
const len = g => { let s = 0; for (let i = 1; i < g.length; i++) s += dist(nodes[g[i - 1]], nodes[g[i]]); return s; };
const same = (p, q) => p.lat === q.lat && p.lon === q.lon;
const geomIn = g => g.every(p => inside(...toXY(p.lon, p.lat), 60));
function rings(members) {
  const segs = members.map(m => m.geometry.slice()), out = [];
  while (segs.length) {
    const r = segs.pop(); let grew = true;
    while (grew && !same(r[0], r.at(-1))) {
      grew = false;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i], e = r.at(-1);
        if (same(s[0], e)) r.push(...s.slice(1)); else if (same(s.at(-1), e)) r.push(...s.reverse().slice(1)); else continue;
        segs.splice(i, 1); grew = true; break;
      }
    }
    if (r.length > 3) out.push(r);
  }
  return out;
}
const DIFF = { novice: 1, easy: 1, intermediate: 2, advanced: 3, expert: 3, freeride: 4, extreme: 4 };
const runTags = t => {
  const name = t['piste:name'] || t.name || '', ref = t['piste:ref'] || t.ref || '';
  const route = /freeride|extreme/.test(t['piste:difficulty']) || t['piste:grooming'] === 'backcountry' || /ski ?route/i.test(name);
  return { n: name, r: ref, d: route ? (ref ? 4 : 5) : DIFF[t['piste:difficulty']] || 2 };
};

// runs: route relations pass name and number on to their member ways
const inherit = new Map(), extra = [];
const skiWays = new Map(ski.filter(e => e.type === 'way').map(e => [e.id, e]));
const isRun = t => /^(downhill|connection)/.test(t['piste:type'] || '');
for (const r of ski) if (r.type === 'relation' && isRun(r.tags)) {
  const m = r.members.filter(m => m.type === 'way' && m.geometry);
  if (r.tags.type === 'route') for (const w of m) {
    inherit.set(w.ref, r.tags);
    if (!skiWays.has(w.ref)) extra.push({ type: 'way', id: w.ref, geometry: w.geometry, tags: { ...r.tags } });
  } else areas.push({ ...runTags(r.tags), outer: rings(m.filter(x => x.role !== 'inner')), inner: rings(m.filter(x => x.role === 'inner')) });
}
for (const e of [...ski, ...extra]) {
  if (e.type !== 'way' || !isRun(e.tags) || !geomIn(e.geometry)) continue;
  const inh = inherit.get(e.id) || {}, t = { ...e.tags };
  if (!t['piste:name'] && !t.name && inh.name) t.name = inh.name;
  if (!t['piste:ref'] && !t.ref && (inh.ref || inh['piste:ref'])) t.ref = inh.ref || inh['piste:ref'];
  if (t.area === 'yes' || (same(e.geometry[0], e.geometry.at(-1)) && e.geometry.length > 3)) { areas.push({ ...runTags(t), outer: [e.geometry], inner: [] }); continue; }
  const g = densify(e.geometry); if (g.length < 2) continue;
  const drop = nodes[g[0]][2] - nodes[g.at(-1)][2], oneway = (t['piste:oneway'] || t.oneway) === 'yes';
  if (drop < (oneway ? -15 : 0)) g.reverse();
  const flat = !oneway && Math.abs(drop) < 12;
  ways.push({ k: 'p', ...runTags(t), ...(t['piste:type'] === 'connection' && { d: 1, c: 1 }), g, b: flat ? 1 : 0 });
}

// lifts
const LIFT = { cable_car: 8, gondola: 5, chair_lift: 4, mixed_lift: 4, 't-bar': 2.5, platter: 2.2, drag_lift: 2.2, rope_tow: 1.2, magic_carpet: .7 };
const WAIT = { cable_car: 420, gondola: 150, chair_lift: 150, mixed_lift: 150 };
const stations = new Set(ski.filter(e => e.type === 'node' && e.tags.aerialway === 'station').map(e => e.lat.toFixed(7) + ',' + e.lon.toFixed(7)));
const liftEnds = []; let liftCount = 0;
for (const e of ski) {
  const t = e.tags, type = t.aerialway;
  if (e.type !== 'way' || !LIFT[type] || /^(no|private)$/.test(t.access || '') || !geomIn(e.geometry)) continue;
  let g = e.geometry.slice();
  const z = p => elev(...toXY(p.lon, p.lat));
  if (t.oneway === '-1' || (t.oneway !== 'yes' && z(g[0]) > z(g.at(-1)) + 5)) g.reverse();
  const id = liftCount++, full = len(g.map(osmNode)), m = /^(\d+)(?:[:.](\d+))?$/.exec(t['aerialway:duration'] || '');
  const dur = m ? +m[1] * 60 + +(m[2] || 0) : full / LIFT[type] + 20;
  let part = [g[0]];
  for (let i = 1; i < g.length; i++) {
    part.push(g[i]);
    if (i < g.length - 1 && !stations.has(g[i].lat.toFixed(7) + ',' + g[i].lon.toFixed(7))) continue;
    const n = part.map(osmNode), l = len(n);
    ways.push({ k: 'l', n: t.name || '', r: t.ref || '', t: type, id, g: n, s: Math.round(dur * l / full), w: WAIT[type] || 60, b: /gondola|cable_car/.test(type) && t.oneway !== 'yes' ? 1 : 0 });
    liftEnds.push(n[0], n.at(-1)); part = [g[i]];
  }
}

// streets and footpaths in the villages
const grid = (pts, c) => { const m = new Map(); for (const p of pts) { const k = Math.floor(p[0] / c) + ',' + Math.floor(p[1] / c); (m.get(k) || m.set(k, []).get(k)).push(p); } return { m, c }; };
const nearIn = (g, x, y, r) => { const a = Math.floor(x / g.c), b = Math.floor(y / g.c), n = Math.ceil(r / g.c); for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (const p of g.m.get((a + i) + ',' + (b + j)) || []) if (Math.hypot(p[0] - x, p[1] - y) < r) return true; return false; };
const bld = grid(buildings.map(b => toXY(b.geometry[0].lon, b.geometry[0].lat)), 100), le = grid(liftEnds.map(i => nodes[i]), 400);
const MAIN = /^(primary|secondary|tertiary|unclassified|residential|living_street|pedestrian)/, MINOR = /^(service|footway|path|steps|track|cycleway)$/;
for (const e of roads) {
  const t = e.tags, h = t.highway;
  if (t.foot === 'no' || t.area === 'yes' || !(MAIN.test(h) || MINOR.test(h)) || /demanding|alpine/.test(t.sac_scale || '') || !geomIn(e.geometry)) continue;
  let part = [];
  const flush = () => { if (part.length > 1) ways.push({ k: 'w', n: t.name || '', g: densify(part), b: 1 }); part = []; };
  for (const p of e.geometry) {
    const [x, y] = toXY(p.lon, p.lat);
    if (nearIn(bld, x, y, MAIN.test(h) ? 250 : 110) && nearIn(le, x, y, 1600)) part.push(p); else flush();
  }
  flush();
}

// ---------- joins between features that meet on the ground but not in the data ----------
const C = 60, cells = new Map(), owner = [];
ways.forEach((w, wi) => { if (w.k === 'l') return; for (const n of w.g) { (owner[n] ||= new Set()).add(wi); const k = Math.floor(nodes[n][0] / C) + ',' + Math.floor(nodes[n][1] / C); (cells.get(k) || cells.set(k, []).get(k)).push(n); } });
const links = [], linkKeys = new Set();
const link = (a, b) => { const k = a < b ? a + '_' + b : b + '_' + a; if (a === b || linkKeys.has(k)) return; linkKeys.add(k); links.push([a, b]); };
function around(n, r) {
  const [x, y] = nodes[n], a = Math.floor(x / C), b = Math.floor(y / C), m = Math.ceil(r / C), best = new Map();
  for (let i = -m; i <= m; i++) for (let j = -m; j <= m; j++) for (const q of cells.get((a + i) + ',' + (b + j)) || []) {
    const d = dist(nodes[n], nodes[q]); if (d > r || Math.abs(nodes[n][2] - nodes[q][2]) > 25) continue;
    for (const w of owner[q]) if (!best.has(w) || best.get(w)[1] > d) best.set(w, [q, d]);
  }
  return [...best].map(([w, [q, d]]) => ({ w, q, d })).sort((p, q) => p.d - q.d);
}
ways.slice().forEach((w, wi) => {
  if (w.k !== 'p') return;
  for (const end of [w.g[0], w.g.at(-1)]) {
    const c = around(end, 70).filter(o => o.w !== wi && !owner[end].has(o.w));
    for (const o of c.filter(o => ways[o.w].k === 'p' && o.d < 45).slice(0, 3)) link(end, o.q);
    for (const o of c.filter(o => ways[o.w].k === 'w').slice(0, 1)) link(end, o.q);
  }
});
for (const n of new Set(liftEnds)) {
  for (const k of ['p', 'w']) {
    const all = around(n, 170).filter(o => ways[o.w].k === k), near = all.filter(o => o.d < 80);
    for (const o of (near.length ? near : all.slice(0, 1)).slice(0, k === 'p' ? 6 : 2)) link(n, o.q);
  }
  for (const m of new Set(liftEnds)) if (m !== n && dist(nodes[m], nodes[n]) < 130 && Math.abs(nodes[m][2] - nodes[n][2]) < 15) link(n, m);
}
// runs that cross without a shared point
const segCells = new Map();
ways.forEach((w, wi) => { if (w.k === 'p') for (let i = 1; i < w.g.length; i++) { const a = nodes[w.g[i - 1]], b = nodes[w.g[i]], k = Math.floor((a[0] + b[0]) / 2 / 30) + ',' + Math.floor((a[1] + b[1]) / 2 / 30); (segCells.get(k) || segCells.set(k, []).get(k)).push([wi, w.g[i - 1], w.g[i]]); } });
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
for (const [k, list] of segCells) { const [a, b] = k.split(',').map(Number);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const s of segCells.get((a + i) + ',' + (b + j)) || []) for (const t of list) {
    if (s[0] >= t[0] || s[1] === t[1] || s[1] === t[2] || s[2] === t[1] || s[2] === t[2]) continue;
    const [p, q, r, u] = [s[1], s[2], t[1], t[2]].map(n => nodes[n]);
    if (cross(p, q, r) * cross(p, q, u) < 0 && cross(r, u, p) * cross(r, u, q) < 0) { link(s[1], t[2]); link(t[1], s[2]); }
  } }
// open slopes mapped as areas: ski from any entry to any lower exit inside the area
const ringXY = r => r.map(p => toXY(p.lon, p.lat));
const inRing = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
const ends = new Set(liftEnds); ways.forEach(w => { if (w.k === 'p') { ends.add(w.g[0]); ends.add(w.g.at(-1)); } });
let areaLinks = 0;
for (const a of areas) {
  const out = a.outer.map(ringXY), inn = a.inner.map(ringXY);
  const has = (x, y) => out.some(r => inRing(r, x, y)) && !inn.some(r => inRing(r, x, y));
  const nearA = (x, y) => [[0, 0], [35, 0], [-35, 0], [0, 35], [0, -35]].some(([i, j]) => has(x + i, y + j));
  const pts = [...ends].filter(n => nearA(nodes[n][0], nodes[n][1]));
  for (const p of pts) for (const q of pts) {
    const A = nodes[p], B = nodes[q], d = dist(A, B), dz = A[2] - B[2]; if (p === q || dz < 2 || d < 10 || d > 1200 || dz / d > .6) continue;
    let ok = true; const m = Math.ceil(d / 20); for (let i = 0; i <= m && ok; i++) ok = nearA(A[0] + (B[0] - A[0]) * i / m, A[1] + (B[1] - A[1]) * i / m);
    if (ok) { const g = [p]; const s = Math.ceil(d / 25); for (let i = 1; i < s; i++) g.push(addNode(A[0] + (B[0] - A[0]) * i / s, A[1] + (B[1] - A[1]) * i / s)); g.push(q); ways.push({ k: 'p', n: a.n, r: a.r, d: a.d, g, b: 0, h: 1 }); areaLinks++; }
  }
}

// ---------- run identity: same number/name and close together = one run ----------
const runs = ways.filter(w => w.k === 'p' && !w.h), box = w => { let b = [1e9, 1e9, -1e9, -1e9]; for (const n of w.g) { const [x, y] = nodes[n]; b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)]; } return b; };
const bx = new Map(runs.map(w => [w, box(w)])), par = new Map(runs.map(w => [w, w])), find = w => par.get(w) === w ? w : find(par.get(w));
const gap = (a, b) => Math.hypot(Math.max(0, a[0] - b[2], b[0] - a[2]), Math.max(0, a[1] - b[3], b[1] - a[3]));
for (const a of runs) for (const b of runs) if (a !== b && (a.r ? a.r === b.r : a.n && !b.r && a.n === b.n) && gap(bx.get(a), bx.get(b)) < 700) par.set(find(a), find(b));
const groups = new Map(); for (const w of runs) if (w.r || w.n) { const f = find(w); (groups.get(f) || groups.set(f, []).get(f)).push(w); }
let uid = 0; for (const g of groups.values()) { const c = {}; for (const w of g) if (w.n) c[w.n] = (c[w.n] || 0) + len(w.g); const best = Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || ''; for (const w of g) { w.u = uid; if (!w.n) w.n = best; } uid++; }

// ---------- places ----------
const kind = t => t.place ? 'village' : t.natural ? (t.natural === 'peak' ? 'peak' : 'pass') : t.railway ? 'station' : t.tourism === 'alpine_hut' ? 'hut' : t.tourism && t.tourism !== 'information' ? 'stay' : /pharmacy|doctors|hospital|clinic/.test(t.amenity) ? 'medical' : t.amenity ? 'food' : t.shop ? 'shop' : null;
const seen = new Set(), pl = [];
for (const e of places) { const t = e.tags, k = kind(t), p = e.center || e; if (!k || !t.name || p.lat == null) continue;
  const [x, y] = toXY(p.lon, p.lat), key = t.name + k + Math.round(x / 60) + Math.round(y / 60); if (!inside(x, y, 60) || seen.has(key)) continue; seen.add(key);
  pl.push({ k, n: t.name, a: [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' '), x: Math.round(x), y: Math.round(y), z: Math.round(+t.ele || elev(x, y)), ...(t.place && { p: t.place }) }); }

// drop nodes nobody uses, then write
const used = new Map(), outN = []; const use = n => { if (!used.has(n)) { used.set(n, used.size); outN.push(...nodes[n].map(v => Math.round(v * 10))); } return used.get(n); };
for (const w of ways) w.g = w.g.map(use);
const L = links.filter(([a, b]) => used.has(a) && used.has(b)).map(l => l.map(use)).flat();
fs.writeFileSync('public/data/map.json', JSON.stringify({ proj: PROJ, ext: EXT, grid: GX, chunks: CH, nodes: outN, ways, links: L, places: pl }));
console.log({ nodes: used.size, runs: runs.length, namedRuns: uid, lifts: liftCount, streets: ways.filter(w => w.k === 'w').length, links: L.length / 2, areas: areas.length, areaLinks, places: pl.length, km: Math.round(runs.filter(w => w.d < 4).reduce((s, w) => s + dist2(w), 0) / 1000) });
function dist2(w) { let s = 0; for (let i = 1; i < w.g.length; i++) s += Math.hypot(outN[w.g[i] * 3] - outN[w.g[i - 1] * 3], outN[w.g[i] * 3 + 1] - outN[w.g[i - 1] * 3 + 1]) / 10; return s; }

// ---------- ground texture ----------
const T = 4096, sx = x => ((x - EXT.x0) / W * T).toFixed(1), sy = y => ((EXT.y1 - y) / H * T).toFixed(1), mpp = W / T;
const path = (g, close) => 'M' + g.map(p => { const [x, y] = toXY(p.lon, p.lat); return sx(x) + ' ' + sy(y); }).join('L') + (close ? 'Z' : '');
const poly = f => { let d = ''; for (const e of land) if (f(e.tags)) { if (e.type === 'way') { if (same(e.geometry[0], e.geometry.at(-1))) d += path(e.geometry, 1); } else if (e.members) d += rings(e.members.filter(m => m.type === 'way' && m.geometry)).map(r => path(r, 1)).join(''); } return d; };
const render = async body => (await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${T}" height="${T}"><rect width="100%" height="100%" fill="#000"/>${body}</svg>`), { unlimited: true }).removeAlpha().raw().toBuffer());
const line = (d, m, c) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${(m / mpp).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"/>`;
const fill = (d, c) => `<path d="${d}" fill="${c}" fill-rule="evenodd"/>`;
const rw = ways.filter(w => w.k === 'p' && w.d < 4).map(w => 'M' + w.g.map(n => sx(outN[n * 3] / 10) + ' ' + sy(outN[n * 3 + 1] / 10)).join('L')).join('');
const aw = areas.map(a => [...a.outer, ...a.inner].map(r => path(r, 1)).join('')).join('');
const lines = f => land.filter(e => e.type === 'way' && f(e.tags)).map(e => path(e.geometry)).join('');
// red = forest, green = groomed snow
const m1 = await render(fill(poly(t => t.natural === 'wood' || t.landuse === 'forest'), '#f00') + line(rw, 26, '#0f0') + fill(aw, '#0f0'));
// red = water, green = roads, blue = buildings
const m2 = await render(line(lines(t => t.waterway === 'river'), 12, '#f00') + fill(poly(t => t.natural === 'water'), '#f00')
  + line(roads.filter(e => MAIN.test(e.tags.highway) || /trunk/.test(e.tags.highway)).filter(e => !e.tags.tunnel).map(e => path(e.geometry)).join(''), 9, '#0f0') + line(roads.filter(e => e.tags.highway === 'service').map(e => path(e.geometry)).join(''), 5, '#0a0')
  + fill(buildings.map(b => path(b.geometry, 1)).join(''), '#00f'));
const buf = Buffer.alloc(T * T * 3), mix = (a, b, t) => a + (b - a) * t;
const E1 = new Float32Array(T * T); for (let j = 0; j < T; j++) for (let i = 0; i < T; i++) E1[j * T + i] = elev(EXT.x0 + (i + .5) * mpp, EXT.y1 - (j + .5) * H / T);
for (let j = 0; j < T; j++) for (let i = 0; i < T; i++) {
  const o = j * T + i, e = (a, b) => E1[Math.min(T - 1, Math.max(0, j + b)) * T + Math.min(T - 1, Math.max(0, i + a))];
  const gx = (e(2, 0) - e(-2, 0)) / (4 * mpp), gy = (e(0, 2) - e(0, -2)) / (4 * mpp), n = Math.hypot(gx, gy, 1);
  const sun = Math.max(0, (gx * .62 - gy * .3 + .72) / n), slope = Math.hypot(gx, gy);
  const s = Math.min(1, sun * 1.15);
  let c = [mix(118, 252, s), mix(146, 253, s), mix(188, 255, s)];
  const rock = Math.min(.75, Math.max(0, (slope - .85) * 1.6)); c = c.map((v, k) => mix(v, [104, 108, 120][k] * (.45 + .75 * s), rock));
  const f = m1[o * 3] / 255 * .86, tex = .9 + .2 * Math.random();
  c = c.map((v, k) => mix(v, [78, 108, 98][k] * (.5 + .75 * s) * tex, f));
  const g = m1[o * 3 + 1] / 255; c = c.map((v, k) => mix(v, [mix(150, 255, s), mix(180, 255, s), mix(215, 255, s)][k], g * .9));
  const wa = m2[o * 3] / 255, ro = m2[o * 3 + 1] / 255, bu = m2[o * 3 + 2] / 255;
  c = c.map((v, k) => mix(mix(mix(v, [120, 172, 208][k], wa), [176, 178, 186][k], ro), [134, 92, 76][k], bu));
  for (let k = 0; k < 3; k++) buf[o * 3 + k] = c[k];
}
await sharp(buf, { raw: { width: T, height: T, channels: 3 } }).jpeg({ quality: 80, mozjpeg: true }).toFile('public/data/ground.jpg');
for (const f of fs.readdirSync('public/data')) console.log(f, (fs.statSync('public/data/' + f).size / 1e6).toFixed(2) + ' MB');
