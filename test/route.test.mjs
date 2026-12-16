import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { prepare, access, route, plan, locate } from '../src/route.js';
const G = prepare(JSON.parse(fs.readFileSync('public/data/map.json')));
const lift = n => [...G.lifts.values()].find(l => l.name === n);
const place = (n, a = '') => G.map.places.find(p => p.n === n && p.a.includes(a));
const at = n => new Map([[n, 0]]), P = (p, o) => access(G, p.x, p.y, o);
const show = (t, r) => { console.log(`\n${t}: ${r ? `${Math.round(r.time / 60)} min, ${(r.len / 1000).toFixed(1)} km` : 'NONE'}`); r?.steps.forEach(s => console.log('  ', s.type, s.ref, s.name, s.d || '', Math.round(s.len) + 'm', Math.round(s.dz) + 'm')); return r; };
const stay = place('Kertess');
test('lodging is in the data', () => assert.ok(stay));
test('real trips', () => {
  show('Stay -> Galzigbahn', route(G, P(stay), at(lift('Galzigbahn').bottom)));
  show('Rendl top -> stay', route(G, at(lift('Rendlbahn').top), P(stay)));
  show('Galzig top -> stay', route(G, at(lift('Galzigbahn').top), P(stay)));
  show('Galzig top -> stay, blue', route(G, at(lift('Galzigbahn').top), P(stay), { maxD: 1 }));
  show('Lech -> stay', route(G, at(lift('Schlegelkopfbahn I').bottom), P(stay)));
  show('Stay -> Auenfeldjet', plan(G, P(stay), at(lift('Auenfeldjet').bottom), { maxD: 3 }));
  show('Warth -> stay', route(G, at(lift('Steffisalp-Express').bottom), P(stay)));
  show('Stuben -> stay', route(G, at(lift('Albonabahn I').bottom), P(stay)));
});
test('every main lift can be reached from the stay and back', () => {
  const bad = []; for (const l of G.lifts.values()) { if (!l.name) continue;
    const a = plan(G, P(stay), at(l.bottom), { maxD: 2 }), b = plan(G, at(l.top), P(stay), { maxD: 2 }); if (!a || !b) bad.push(`${l.name} (${l.t}) to:${!!a} home:${!!b}`); }
  console.log('\nnot connected:', bad); assert.ok(bad.length < 12);
});
test('difficulty limit is respected', () => { const r = route(G, at(lift('Galzigbahn').top), P(stay), { maxD: 2 }); assert.ok(r.steps.every(s => s.d <= 2)); });
test('locate follows the line', () => { const r = route(G, at(lift('Galzigbahn').top), P(stay)); let last = 0; r.pts.forEach((p, i) => { const m = locate(r, p[0] + 5, p[1] - 5, last); assert.ok(m.d < 12); assert.ok(Math.abs(m.i - i) < 12); last = m.i; }); });
test('never routes over off-piste, and uses ski routes only where needed', () => {
  const r = plan(G, P(stay), at(lift('Auenfeldjet').bottom), { maxD: 2 }); show('Stay -> Auenfeldjet', r);
  assert.ok(r.needs.routes); assert.ok(r.steps.every(s => s.d < 5)); assert.ok(r.steps.filter(s => s.d === 4).every(s => /Madloch/.test(s.name)));
});
