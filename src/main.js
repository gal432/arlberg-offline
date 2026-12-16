import { prepare, access, plan, locate, withEnds, LEVEL } from './route.js';
import { createView, COLOR } from './view.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('arl.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('arl.' + k, JSON.stringify(v)); } catch {} } };
const I = {
  lift: '<svg viewBox="0 0 24 24"><path d="M3 7 21 3M12 5v5M6 10h12v9H6zM12 10v9"/></svg>', walk: '<svg viewBox="0 0 24 24"><circle cx="13" cy="4" r="1.6"/><path d="m8 21 3-6-1-6 4 1 2 4M13 14l2 7M10 9l-3 4"/></svg>',
  home: '<svg viewBox="0 0 24 24"><path d="m3 11 9-8 9 8M6 9.5V20h12V9.5"/></svg>', pin: '<svg viewBox="0 0 24 24"><path d="M12 21s7-6.5 7-12a7 7 0 0 0-14 0c0 5.500 7 12 7 12z"/><circle cx="12" cy="9" r="2"/></svg>', go: '<svg viewBox="0 0 24 24"><path d="M6 20V10a4 4 0 0 1 4-4h9M15 2l4 4-4 4"/></svg>', flag: '<svg viewBox="0 0 24 24"><path d="M5 21V4h13l-3 4 3 4H5"/></svg>',
};
const LIFT = { cable_car: 'Cable car', gondola: 'Gondola', chair_lift: 'Chairlift', mixed_lift: 'Chair and gondola', 't-bar': 'T-bar', platter: 'Button lift', rope_tow: 'Rope tow', magic_carpet: 'Magic carpet' };
const KIND = { village: 'Village', peak: 'Peak', pass: 'Pass', station: 'Train station', hut: 'Mountain hut', stay: 'Place to stay', medical: 'Medical', food: 'Food and drink', shop: 'Shop' };
const dist = m => m < 950 ? Math.max(10, Math.round(m / 10) * 10) + ' m' : (m / 1000).toFixed(1) + ' km', mins = s => s < 3570 ? Math.max(1, Math.round(s / 60)) + ' min' : `${Math.floor((s + 30) / 3600)} h ${Math.round(s / 60) % 60} min`;
const norm = s => s.toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[̀-ͯ]/g, '');

let G, view, heights, home = store.get('home', null), prefs = store.get('prefs', { maxD: 2, routes: false });
let fix = null, watch = null, follow = false, heading = null, nav = null, trip = null, sim = null, wake = null, offline = false, toastT;
function toast(t, ms = 3500) { $('toast').textContent = t; $('toast').hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { $('toast').hidden = true; }, ms); }

async function load() {
  const part = [0, 0, 0], prog = () => { $('prog').style.width = part.reduce((a, b) => a + b) / 3 * 100 + '%'; };
  const get = async (u, i, how) => { const r = await fetch(u); if (!r.ok) throw new Error(u); const v = await how(r); part[i] = 1; prog(); return v; };
  const [map, h, img] = await Promise.all([get('data/map.json', 0, r => r.json()), get('data/height.bin', 1, r => r.arrayBuffer()),
    get('data/ground.jpg', 2, async r => { const im = new Image(); const b = await r.blob(); await new Promise((ok, no) => { im.onload = ok; im.onerror = no; im.src = URL.createObjectURL(b); }); return im; })]);
  heights = new Uint16Array(h); G = prepare(map); view = createView(G, heights, img, select);
  const near = (x, y) => { let b = null, d = 9000; for (const p of map.places) if (p.k === 'village' && p.p !== 'hamlet') { const e = Math.hypot(p.x - x, p.y - y); if (e < d) { d = e; b = p.n; } } return b ? b.replace(' am Arlberg', '') : ''; };
  items = [
    ...[...G.lifts.values()].filter(l => l.name).map(v => ({ type: 'lift', v, t: v.name, s: `${LIFT[v.t]} · ${near(G.X[v.bottom], G.Y[v.bottom])}`, w: G.practice.has(v.id) ? 2 : 0 })),
    ...[...G.runs.values()].map(v => ({ type: 'run', v, t: runName(v), s: `${LEVEL[v.d]} · ${dist(v.len)} · ${near(G.X[v.top], G.Y[v.top])}`, w: 1 })),
    ...map.places.map(v => ({ type: 'place', v, t: v.n, s: [KIND[v.k], v.a, v.k === 'peak' || v.k === 'hut' ? v.z + ' m' : ''].filter(Boolean).join(' · '), w: v.k === 'village' ? 0 : 3 })),
  ]; for (const i of items) i.key = norm(`${i.v.ref || ''} ${i.t} ${i.s}`);
  items.sort((a, b) => a.t.localeCompare(b.t, 'de', { numeric: true }));
  const st = G.lifts.size && [...G.lifts.values()].find(l => l.name === 'Galzigbahn');
  view.flyTo({ x: G.X[st.top] + 700, y: G.Y[st.top] + 500, dist: 8500, az: 0, tilt: .95 }, 0); view.onUserMove(() => { follow = false; $('loc').classList.remove('on'); });
  pins(); idle(); performance.mark('ready'); $('load').style.opacity = 0; setTimeout(() => $('load').remove(), 400);
  const last = store.get('nav', null); if (last && Date.now() - last.at < 4 * 3600e3) { toast('Continuing your navigation'); startGps(); trip = { to: last.to, from: null }; waitThen(() => { compute(); if (trip?.r) begin(); }); }
}
const runName = r => r.name || 'Run ' + r.ref;
const tag = s => s.type === 'lift' ? `<span class="tag tl">${I.lift}</span>` : s.type === 'run' ? `<span class="tag d${s.d}">${esc(s.ref || '•')}</span>` : `<span class="tag">${s.k === 'home' ? I.home : s.type === 'walk' ? I.walk : I.pin}</span>`;
function pins(extra = []) { view.setFixed([...extra, ...(home ? [{ x: home.x, y: home.y, text: 'Home', far: 1e9, s: 'home', ref: { type: 'place', v: { ...home, k: 'stay', home: 1 } } }] : [])]); }

// ---------- sheets ----------
let acts = {};
function sheet(html, a = {}) { $('sheet').innerHTML = html; acts = a; view.setPad($('sheet').offsetHeight); }
$('sheet').addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b) acts[b.dataset.a]?.(b.dataset.v); });
function idle() {
  trip = null; view.showRoute(null); pins();
  sheet(`<div class="row">${home ? `<button class="b go" data-a="home">${I.home}Take me home</button>` : `<button class="b go" data-a="set">${I.home}Set my stay</button>`}<button class="b" data-a="nav">${I.go}Navigate</button></div>`,
    { home: () => goTo(homeTarget()), set: () => openSearch('home'), nav: () => openSearch('to') });
}
const homeTarget = () => ({ type: 'place', n: home.n, x: home.x, y: home.y, home: 1 });
const target = o => o.type === 'lift' ? { type: 'lift', id: o.v.id, n: o.v.name, x: G.X[o.v.bottom], y: G.Y[o.v.bottom] } : o.type === 'run' ? { type: 'run', id: o.v.id, n: (o.v.ref ? o.v.ref + ' · ' : '') + runName(o.v), x: G.X[o.v.top], y: G.Y[o.v.top] } : { type: 'place', n: o.v.n || 'Point on the map', x: o.v.x, y: o.v.y };
function select(o) {
  if (nav) return; if (picking) { const p = picking; picking = null; return p(target(o)); }
  const v = o.v, tg = target(o); let h, p;
  if (o.type === 'lift') { h = v.name || LIFT[v.t]; const dz = G.Z[v.top] - G.Z[v.bottom], s = v.parts.reduce((a, q) => a + q.s, 0); p = `${LIFT[v.t]} · ${mins(s)} ride · ${Math.round(dz)} m up, to ${Math.round(G.Z[v.top])} m`; }
  else if (o.type === 'run') { h = runName(v); p = `${LEVEL[v.d]}${v.d < 4 ? ' run' : ''} · ${dist(v.len)} · ${Math.round(G.Z[v.top] - G.Z[v.bottom])} m down`; }
  else { h = v.n || 'Point on the map'; p = v.home ? 'Your stay' : o.type === 'place' ? [KIND[v.k], v.a, v.z ? Math.round(v.z) + ' m' : ''].filter(Boolean).join(' · ') : Math.round(v.z) + ' m above sea level'; }
  const canHome = o.type !== 'lift' && o.type !== 'run' && !v.home;
  pins([{ x: tg.x, y: tg.y, text: '', far: 1e9, s: 'end' }]);
  sheet(`<div class="row">${o.type === 'point' ? '' : tag({ type: o.type, d: v.d, ref: v.ref, k: v.home ? 'home' : '' })}<div class="grow"><h2>${esc(h)}</h2><p>${esc(p)}</p></div><button class="x" data-a="x" aria-label="Close">✕</button></div>
    ${o.type === 'run' && v.d > 3 ? `<div class="warn">${v.d === 5 ? 'Off-piste. Not secured or patrolled, and never used for navigation.' : 'Marked ski route. Not groomed or patrolled.'}</div>` : ''}
    <div class="row"><button class="b go" data-a="go">${I.go}${o.type === 'lift' ? 'Go to this lift' : 'Go here'}</button><button class="b" data-a="from">Start from here</button>${canHome ? `<button class="b" data-a="home">Set as home</button>` : ''}</div>`,
    { x: idle, go: () => goTo(tg), from: () => { trip = { from: tg, to: null }; openSearch('to'); }, home: () => { home = { n: v.n || 'My stay', x: v.x, y: v.y }; store.set('home', home); toast('Saved as home on this phone'); idle(); } });
}

// ---------- search ----------
let items = [], mode = 'show', filter = '', picking = null;
const FILTERS = [['', 'All'], ['lift', 'Lifts'], ['run', 'Runs'], ['hut', 'Huts and food'], ['stay', 'Stays'], ['village', 'Villages'], ['medical', 'Medical']];
function openSearch(m) { mode = m; filter = m === 'home' ? 'stay' : m === 'show' ? '' : 'lift'; $('q').value = ''; $('q').placeholder = { home: 'Where are you staying?', to: 'Where to?', from: 'Starting from?', show: 'Search lifts, runs, places' }[m]; $('search').hidden = false; results(); if (m !== 'to') $('q').focus(); }
function closeSearch() { $('search').hidden = true; $('q').blur(); }
function results() {
  $('filters').innerHTML = FILTERS.map(([k, n]) => `<button type="button" data-f="${k}" class="${k === filter ? 'on' : ''}">${n}</button>`).join('');
  $('filters').querySelector('.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  const q = norm($('q').value.trim()).split(/\s+/).filter(Boolean), nav = mode === 'to' || mode === 'from';
  let l = items.filter(i => (!filter || (filter === 'lift' || filter === 'run' ? i.type === filter : i.type === 'place' && (filter === 'hut' ? /hut|food/.test(i.v.k) : i.v.k === filter))) && q.every(w => i.key.includes(w)));
  if (q.length) { const s = i => { const t = norm(i.t); return (i.v.ref && norm(i.v.ref) === q[0] ? -5 : t.startsWith(q[0]) ? 0 : t.includes(q[0]) ? 4 : 8) + i.w; }; l = l.map(i => [s(i), i]).sort((a, b) => a[0] - b[0]).map(x => x[1]); } else l = l.slice().sort((a, b) => (a.w === 2) - (b.w === 2));
  shown = l.slice(0, 120);
  const top = nav ? `${mode === 'from' ? `<button type="button" data-s="me">${tag({ type: 'x' })}<span><b>My position</b></span></button>` : ''}${home ? `<button type="button" data-s="home">${tag({ k: 'home' })}<span><b>Home</b><small>${esc(home.n)}</small></span></button>` : ''}<button type="button" data-s="map">${tag({ type: 'x' })}<span><b>Choose on the map</b></span></button>` : '';
  $('results').innerHTML = (q.length ? '' : top) + shown.map((i, n) => `<button type="button" data-i="${n}">${tag({ type: i.type, d: i.v.d, ref: i.v.ref })}<span><b>${esc(i.t)}</b><small>${esc(i.s)}</small></span></button>`).join('') + (l.length ? '' : '<p>Nothing found. Try a shorter word.</p>');
  $('results').scrollTop = 0;
}
let shown = [];
$('searchBtn').onclick = () => openSearch('show'); $('closeSearch').onclick = () => { closeSearch(); if (trip && !trip.to) idle(); }; $('q').oninput = results;
$('filters').onclick = e => { const b = e.target.closest('button'); if (b) { filter = b.dataset.f; results(); } };
$('results').onclick = e => {
  const b = e.target.closest('button'); if (!b) return; closeSearch(); const m = mode;
  const done = t => { if (m === 'from') { trip.from = t; trip.to ? showPlan() : openSearch('to'); } else if (trip) { trip.to = t; showPlan(); } else goTo(t); };
  if (b.dataset.s === 'me') return done(null); if (b.dataset.s === 'home') return done(homeTarget());
  if (b.dataset.s === 'map') { picking = done; sheet(`<div class="row"><div class="grow"><h2>Tap a spot on the map</h2></div><button class="x" data-a="x" aria-label="Cancel">✕</button></div>`, { x: () => { picking = null; idle(); } }); return; }
  const o = shown[+b.dataset.i];
  if (m === 'home') { home = { n: o.v.n || o.t, x: target(o).x, y: target(o).y }; store.set('home', home); toast(`${home.n} saved as home on this phone`); idle(); view.flyTo({ x: home.x, y: home.y, dist: 1500 }); return; }
  if (m !== 'show') return done(target(o));
  select(o); if (o.type === 'run') view.fit(o.v.parts.flatMap(p => p.g.map(n => [G.X[n], G.Y[n]]))); else if (o.type === 'lift') view.fit([o.v.bottom, o.v.top].map(n => [G.X[n], G.Y[n]])); else view.flyTo({ x: o.v.x, y: o.v.y, dist: o.v.k === 'village' ? 3500 : 1300 });
};

// ---------- planning ----------
const inMap = f => f && f.x > G.map.ext.x0 && f.x < G.map.ext.x1 && f.y > G.map.ext.y0 && f.y < G.map.ext.y1;
function goTo(t) { trip = { from: trip?.from || null, to: t }; showPlan(); }
let waiting = null; function waitThen(f) { if (fix) f(); else waiting = f; }
function seeds(t) {
  if (t.type === 'lift') return new Map([[G.lifts.get(t.id).bottom, 0]]); if (t.type === 'run') return new Map([[G.runs.get(t.id).top, 0]]);
  return access(G, t.x, t.y);
}
function compute() {
  const f = trip.from || fix; trip.r = null; if (!f) return;
  const s = trip.from && trip.from.type !== 'place' ? seeds(trip.from) : access(G, f.x, f.y, { start: !trip.from });
  const r = plan(G, s, seeds(trip.to), prefs); if (r) trip.r = withEnds(r, [f.x, f.y], [trip.to.x, trip.to.y], view.heightAt);
}
const stepText = s => s.type === 'lift' ? `${s.name || 'Lift'}${s.down ? ' down' : ''}` : s.type === 'walk' ? 'Walk' : `${s.name || (s.ref ? 'Run ' + s.ref : `Unnamed ${LEVEL[s.d].toLowerCase()} run`)}`;
const stepSub = s => s.type === 'lift' ? `${LIFT[s.t]} · ${mins(s.time)} with queue · ${Math.abs(Math.round(s.dz))} m ${s.dz < 0 ? 'down' : 'up'}` : `${s.type === 'run' ? LEVEL[s.d] + ' · ' : ''}${dist(s.len)}`;
function showPlan() {
  const usingGps = !trip.from; if (usingGps && !fix) startGps();
  if (usingGps && fix && !inMap(fix)) { toast('You are outside the map. Choose a starting point.'); trip.away = 1; }
  if (!usingGps || inMap(fix)) compute(); else { trip.r = null; if (!fix) waitThen(() => { if (trip && !trip.from && !nav) showPlan(); }); }
  const r = trip.r, t = trip.to, ready = !usingGps || inMap(fix); view.showRoute(r);
  pins([{ x: t.x, y: t.y, text: '', far: 1e9, s: 'end' }, ...(trip.from ? [{ x: trip.from.x, y: trip.from.y, text: '', far: 1e9, s: 'start' }] : [])]);
  const n = r?.needs, warn = n && (n.routes || n.maxD) ? `<div class="warn">${n.routes ? 'The only connection uses a <b>ski route</b>: marked, but not groomed or patrolled. The ski bus is the easier option.' : `There is no way within your limit. This route includes <b>${LEVEL[n.maxD].toLowerCase()}</b> runs.`}</div>` : '';
  sheet(`<div class="row"><div class="grow ft"><button data-a="from"><span>From</span><b>${esc(trip.from ? trip.from.n : fix ? 'My position' : trip.gpsFail ? 'Choose a starting point' : 'Finding your position…')}</b></button><button data-a="to"><span>To</span><b>${esc(t.n)}</b></button></div><button class="x" data-a="x" aria-label="Close">✕</button></div>
    <div class="row"><div class="seg" role="group" aria-label="Hardest run allowed">${[1, 2, 3].map(d => `<button data-a="max" data-v="${d}" class="${prefs.maxD === d ? 'on d' + d : ''}" aria-pressed="${prefs.maxD === d}">${d === 1 ? 'Blue only' : 'Up to ' + LEVEL[d].toLowerCase()}</button>`).join('')}</div></div>
    ${r ? `${warn}<div class="row"><div class="grow"><span class="big">${mins(r.time)}</span> <span>· ${dist(r.len)}</span></div><button class="b" style="flex:none" data-a="prev">Preview</button>${usingGps ? '<button class="b go" style="flex:none" data-a="go">Start</button>' : ''}</div>
      <div class="scroll"><ol class="steps">${r.steps.map(s => `<li>${tag(s)}<div><b>${esc(stepText(s))}</b><small>${esc(stepSub(s))}</small></div></li>`).join('')}</ol><p>Times are estimates. Check on the day that lifts and runs are open.</p></div>`
    : ready ? `<div class="warn">No connection by lifts and runs. ${t.type === 'lift' || trip.from?.type === 'lift' ? 'Sonnenkopf is a separate area, for example, and needs the ski bus.' : 'Pick a point closer to a run, lift or village.'}</div>` : ''}`,
    { x: () => { stopSim(); idle(); }, from: () => openSearch('from'), to: () => openSearch('to'), max: v => { prefs = { ...prefs, maxD: +v }; store.set('prefs', prefs); showPlan(); }, go: begin, prev: () => { begin(true); } });
  if (r) view.fit(r.pts);
}

// ---------- guidance ----------
function begin(preview) {
  preview = preview === true; nav = { r: trip.r, i: 0, off: 0, step: -1, preview }; document.body.classList.add('nav'); $('banner').hidden = false; $('toast').hidden = true;
  if (preview) startSim(); else { store.set('nav', { to: trip.to, at: Date.now() }); compass(); follow = true; $('loc').classList.add('on'); keepAwake(); guide(fix); }
}
function end() { stopSim(); nav = null; store.set('nav', null); document.body.classList.remove('nav'); $('banner').hidden = true; wake?.release?.().catch(() => {}); wake = null; view.setMe(fix && meOf()); if (trip) showPlan(); else idle(); }
function guide(f) {
  if (!nav || !f) return; const r = nav.r, last = r.pts.at(-1), m = locate(r, f.x, f.y, nav.i), limit = Math.max(50, Math.min(120, (f.acc || 10) * 1.5));
  if (m.d > limit) { if (++nav.off >= 3 && !nav.preview) { nav.off = 0; const old = trip.r; trip.from = null; compute(); if (trip.r) { nav.r = trip.r; nav.i = 0; nav.step = -1; view.showRoute(trip.r); toast('New route from here'); return guide(f); } trip.r = old; toast('You are off the route'); } }
  else { nav.off = 0; nav.i = m.i; }
  let left = 0; const at = nav.i, si = Math.max(0, r.steps.findIndex(s => s.i1 >= at)), s = r.steps[si], nx = r.steps[si + 1];
  if (s) for (let i = Math.max(at, 1); i <= s.i1; i++) left += Math.hypot(r.pts[i][0] - (i === at ? f.x : r.pts[i - 1][0]), r.pts[i][1] - (i === at ? f.y : r.pts[i - 1][1]));
  const time = s ? s.time * Math.min(1, left / (s.len || 1)) + r.steps.slice(si + 1).reduce((a, q) => a + q.time, 0) : 0, arrived = Math.hypot(f.x - last[0], f.y - last[1]) < 35 && si >= r.steps.length - 1;
  if (si !== nav.step) { nav.step = si; if (!nav.preview) navigator.vibrate?.(200); }
  $('banner').innerHTML = arrived || !s ? `<div class="now">${`<span class="tag">${I.flag}</span>`}<div>You have arrived<small>${esc(trip.to.n)}</small></div></div>`
    : `<div class="now">${tag(s)}<div>${esc(s.type === 'lift' ? 'Take ' + stepText(s) : stepText(s))}<small>${s.type === 'run' ? LEVEL[s.d] + ' · ' : ''}${s.type === 'lift' ? 'Get off in ' : ''}${dist(left)}${s.type === 'lift' ? '' : ' left'}</small></div></div>${nx ? `<div class="next">Then ${esc(nx.type === 'walk' ? 'walk ' + dist(nx.len) : nx.type === 'lift' ? 'take ' + stepText(nx) : (nx.ref ? 'run ' + nx.ref + ', ' : '') + stepText(nx))}</div>` : `<div class="next">Then you arrive at ${esc(trip.to.n)}</div>`}`;
  sheet(`<div class="row"><div class="grow"><span class="big">${arrived ? 'Arrived' : mins(time)}</span><p>${nav.preview ? 'Preview, not your position' : `${esc(trip.to.n)} · ${new Date(Date.now() + time * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}</p></div><button class="b end" data-a="end">End</button></div>`, { end });
}
function startSim() {
  const r = nav.r; let i = 0, prev = 0, along = 0; const total = r.len, speed = Math.max(60, total / 60); follow = true; const seg = r.pts.slice(1).map((p, k) => Math.hypot(p[0] - r.pts[k][0], p[1] - r.pts[k][1]));
  sim = { last: 0 }; let shownAt = 0;
  const tick = now => {
    if (!sim) return; along += speed * Math.min(.1, (now - (prev || now)) / 1000); prev = now; while (i < seg.length && along > seg[i]) { along -= seg[i]; i++; }
    const done = i >= seg.length, a = r.pts[Math.min(i, seg.length)], b = r.pts[Math.min(i + 1, seg.length)], t = done ? 0 : along / (seg[i] || 1), f = { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, acc: 5 };
    view.setMe({ x: f.x, y: f.y, h: done ? null : Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI });
    if (now - shownAt > 250 || done) { shownAt = now; guide(f); if (follow) view.flyTo({ x: f.x, y: f.y, dist: 1500 }, 500); }
    if (!done) requestAnimationFrame(tick); else sim = null;
  }; requestAnimationFrame(tick);
}
function stopSim() { sim = null; }
async function keepAwake() { try { wake = await navigator.wakeLock?.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => { if (!document.hidden && nav && !nav.preview) keepAwake(); });

// ---------- position ----------
function toLocal(lon, lat) { const p = G.map.proj, R = 6378137; return [(lon - p.lon0) * Math.PI / 180 * R * p.k, (R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) - p.my0) * p.k]; }
const meOf = () => inMap(fix) ? { x: fix.x, y: fix.y, h: heading ?? fix.course } : null;
function onFix(p) {
  const [x, y] = toLocal(p.coords.longitude, p.coords.latitude); fix = { x, y, acc: p.coords.accuracy, course: p.coords.speed > 1 ? p.coords.heading : null, at: Date.now() };
  $('me').classList.remove('old'); if (sim) return; view.setMe(meOf());
  if (waiting) { const f = waiting; waiting = null; f(); }
  if (nav && !nav.preview) guide(fix);
  if (follow && inMap(fix)) view.flyTo({ x, y, dist: nav ? 1100 : undefined, az: nav && fix.course != null ? fix.course * Math.PI / 180 : undefined }, 700);
}
function startGps() {
  if (watch != null) return; if (!navigator.geolocation) return toast('This device has no location service');
  watch = navigator.geolocation.watchPosition(onFix, e => {
    if (e.code === 1) { navigator.geolocation.clearWatch(watch); watch = null; follow = false; $('loc').classList.remove('on'); toast('Location is off. Allow it for this app in your phone settings.', 6000); } else if (!fix) toast('Still looking for GPS. Step outside for a clear view of the sky.');
    $('me').classList.add('old'); if (trip && !trip.from && !fix && !nav) { trip.gpsFail = 1; showPlanNoGps(); }
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
}
function showPlanNoGps() { const b = $('sheet').querySelector('[data-a=from] b'); if (b) b.textContent = 'Choose a starting point'; }
let compassOn = false;
async function compass() {
  if (compassOn) return; const D = window.DeviceOrientationEvent; if (!D) return;
  try { if (D.requestPermission && await D.requestPermission() !== 'granted') return; } catch { return; }
  compassOn = true; let t = 0; const on = e => { const h = e.webkitCompassHeading ?? (e.absolute && e.alpha != null ? 360 - e.alpha : null); if (h == null || Date.now() - t < 120) return; t = Date.now(); heading = h + (screen.orientation?.angle || 0); if (fix && !sim) view.setMe(meOf()); };
  addEventListener('deviceorientationabsolute', on); addEventListener('deviceorientation', on);
}
$('loc').onclick = () => { compass(); startGps(); follow = true; $('loc').classList.add('on'); if (fix) { if (inMap(fix)) view.flyTo({ x: fix.x, y: fix.y, dist: 1400 }); else toast('You are outside the map area'); } else { toast('Finding your position…'); waitThen(() => { if (inMap(fix)) view.flyTo({ x: fix.x, y: fix.y, dist: 1400 }); else toast('You are outside the map area'); }); } };
$('north').onclick = () => view.flyTo({ az: 0 });
$('tilt').onclick = () => { view.setFlat(!view.isFlat()); $('tilt').textContent = view.isFlat() ? '3D' : '2D'; };
$('info').onclick = () => {
  if (nav) return; const inst = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  sheet(`<div class="row"><div class="grow"><h2>${offline ? 'Ready to use offline' : saveFailed ? 'Not saved for offline use' : 'Saving for offline use…'}</h2><p>${offline ? 'The whole map is stored on this device.' : 'Keep the app open on Wi-Fi for a moment.'}</p></div>${saveFailed && !offline ? '<button class="b go" style="flex:none" data-a="retry">Try again</button>' : ''}<button class="x" data-a="x" aria-label="Close">✕</button></div>
  <div class="scroll" style="display:grid;gap:10px">${inst ? '' : '<p><b>Install:</b> on iPhone, open this page in Safari, tap Share, then Add to Home Screen. On Android, open the browser menu and tap Install.</p>'}
  <div class="row" style="flex-wrap:wrap">${[1, 2, 3, 4, 5].map(d => `<span class="row" style="gap:6px"><i style="width:22px;height:5px;border-radius:3px;background:${COLOR[d]}"></i>${LEVEL[d]}</span>`).join('')}<span class="row" style="gap:6px"><i style="width:22px;height:3px;background:#3a4252"></i>Lift</span></div>
  <p>This is an unofficial map and does not know which lifts or runs are open, or the avalanche risk. Follow the signs on the mountain. Emergency: 140 (mountain rescue) or 112.</p>
  ${home ? `<div class="row"><p class="grow">Home: ${esc(home.n)}</p><button class="b" style="flex:none" data-a="home">Change</button></div>` : ''}
  <p>Map data © OpenStreetMap contributors, ODbL. Terrain: Terrain Tiles on AWS, including data from Austria's open government data (data.gv.at).</p></div>`, { x: idle, home: () => openSearch('home'), retry: () => { saveOffline(); idle(); toast('Saving for offline use…'); } });
};

// ---------- offline ----------
let saveFailed = false;
function saveOffline() {
  saveFailed = false; const fail = () => { if (!offline) { saveFailed = true; toast('Not saved for offline use yet. Tap the info button to try again.', 6000); } };
  if (!('serviceWorker' in navigator)) return fail();
  navigator.serviceWorker.register('sw.js').then(reg => {
    const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'redundant' && !reg.active) fail(); });
    return navigator.serviceWorker.ready;
  }).then(() => { offline = true; navigator.storage?.persist?.().catch(() => {}); if (!store.get('told', 0)) { store.set('told', 1); toast('Saved. The map now works offline.'); } }).catch(fail);
}
saveOffline();
load().catch(e => { console.error(e); $('load').innerHTML = '<b>The map did not load</b><span>Connect to Wi-Fi and open the app again.</span>'; });
if (location.hostname === 'localhost') window.__app = { fix: (lon, lat, acc = 8) => onFix({ coords: { longitude: lon, latitude: lat, accuracy: acc, speed: 5, heading: null } }), get G() { return G; }, get view() { return view; }, get nav() { return nav; }, get trip() { return trip; } };
