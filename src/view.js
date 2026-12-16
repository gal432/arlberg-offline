// 3D scene: terrain, run and lift lines, labels, camera.
import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

export const COLOR = { 1: '#0b63ce', 2: '#d81e3a', 3: '#111111', 4: '#d96a00', 5: '#8a7a66' };
const SKY = 0xd3e3f4;

export function createView(G, heights, image, onTap) {
  const { ext, grid: N, chunks: CH } = G.map, W = ext.x1 - ext.x0, H = ext.y1 - ext.y0, Q = (N - 1) / CH;
  const $ = id => document.getElementById(id), glc = $('gl'), lc = $('labels'), ctx = lc.getContext('2d');
  const renderer = new THREE.WebGLRenderer({ canvas: glc, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new THREE.Scene(); scene.background = new THREE.Color(SKY); scene.fog = new THREE.Fog(SKY, 16000, 46000);
  const camera = new THREE.PerspectiveCamera(45, 1, 10, 70000);

  function heightAt(x, y) {
    const u = Math.max(0, Math.min(N - 1.001, (x - ext.x0) / W * (N - 1))), v = Math.max(0, Math.min(N - 1.001, (ext.y1 - y) / H * (N - 1)));
    const i = u | 0, j = v | 0, a = u - i, b = v - j, o = j * N + i, h = heights;
    // same triangle split as the mesh
    return (a + b < 1 ? h[o] + (h[o + 1] - h[o]) * a + (h[o + N] - h[o]) * b : h[o + N + 1] + (h[o + N] - h[o + N + 1]) * (1 - a) + (h[o + 1] - h[o + N + 1]) * (1 - b)) / 10;
  }
  const tex = new THREE.Texture(image); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); tex.needsUpdate = true;
  const mat = new THREE.MeshBasicMaterial({ map: tex, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 8 });
  const index = []; for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) { const a = j * (Q + 1) + i, b = a + 1, c = a + Q + 1; index.push(a, c, b, b, c, c + 1); }
  const idx = new THREE.BufferAttribute(new Uint16Array(index), 1);
  for (let cj = 0; cj < CH; cj++) for (let ci = 0; ci < CH; ci++) {
    const pos = new Float32Array((Q + 1) ** 2 * 3), uv = new Float32Array((Q + 1) ** 2 * 2); let p = 0, t = 0;
    for (let j = 0; j <= Q; j++) for (let i = 0; i <= Q; i++) { const I = ci * Q + i, J = cj * Q + j;
      pos[p++] = ext.x0 + W * I / (N - 1); pos[p++] = heights[J * N + I] / 10; pos[p++] = -(ext.y1 - H * J / (N - 1)); uv[t++] = I / (N - 1); uv[t++] = 1 - J / (N - 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx); g.computeBoundingSphere();
    scene.add(new THREE.Mesh(g, mat));
  }

  // ---- lines ----
  function lines(segs, opt) {
    const g = new LineSegmentsGeometry(); g.setPositions(segs);
    const m = new LineMaterial({ fog: true, ...opt }), l = new LineSegments2(g, m); if (opt.dashed) l.computeLineDistances();
    l.frustumCulled = false; scene.add(l); return l;
  }
  const seg = { 1: [], 2: [], 3: [], 4: [], 5: [] }, lift = [];
  for (const w of G.map.ways) {
    if (w.k === 'w' || w.h) continue;
    const pt = w.k === 'l' ? (n, e) => [G.X[n], heightAt(G.X[n], G.Y[n]) + (e ? 5 : 13), -G.Y[n]] : n => [G.X[n], heightAt(G.X[n], G.Y[n]) + 5, -G.Y[n]];
    const out = w.k === 'l' ? lift : seg[w.d];
    for (let i = 1; i < w.g.length; i++) out.push(...pt(w.g[i - 1], i === 1), ...pt(w.g[i], i === w.g.length - 1));
  }
  for (const d of [5, 4, 1, 2, 3]) if (seg[d].length) lines(seg[d], { color: COLOR[d], linewidth: d === 5 ? 1.5 : d === 4 ? 2.5 : 3.6, dashed: d > 3, dashSize: 45, gapSize: 30 });
  lines(lift, { color: 0x3a4252, linewidth: 2 });
  let routeLines = [];
  function showRoute(r) {
    for (const l of routeLines) { scene.remove(l); l.geometry.dispose(); l.material.dispose(); } routeLines = [];
    if (r) {
      const s = [], P = p => [p[0], heightAt(p[0], p[1]) + (p[3] ? 15 : 8), -p[1]];
      for (let i = 1; i < r.pts.length; i++) s.push(...P(r.pts[i - 1]), ...P(r.pts[i]));
      const ghost = lines(s, { color: 0xe6007e, linewidth: 5, transparent: true, opacity: .28, depthTest: false, depthWrite: false }), halo = lines(s, { color: 0xffffff, linewidth: 10, depthWrite: false }), main = lines(s, { color: 0xe6007e, linewidth: 6.5, depthWrite: false });
      ghost.renderOrder = 1; halo.renderOrder = 2; main.renderOrder = 3; routeLines = [ghost, halo, main];
    }
    draw();
  }

  // ---- camera ----
  const ctl = new MapControls(camera, glc);
  Object.assign(ctl, { enableDamping: true, dampingFactor: .12, minDistance: 140, maxDistance: 32000, maxPolarAngle: 1.36, zoomToCursor: true, rotateSpeed: .7 });
  ctl.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
  let fly = null, flat = false, userMoved = () => {};
  ctl.addEventListener('start', () => { fly = null; userMoved(); });
  ctl.addEventListener('change', () => draw());
  const V = (x, y) => new THREE.Vector3(x, heightAt(x, y), -y);
  const pose = () => { const o = camera.position.clone().sub(ctl.target), s = new THREE.Spherical().setFromVector3(o); return { t: ctl.target.clone(), r: s.radius, phi: s.phi, th: s.theta }; };
  const apply = p => { ctl.target.copy(p.t); camera.position.setFromSpherical(new THREE.Spherical(p.r, p.phi, p.th)).add(p.t); };
  // az: compass bearing the camera looks along
  function flyTo({ x, y, dist, az, tilt }, ms = 900) {
    const a = pose(), b = { t: x == null ? a.t.clone() : V(x, y), r: dist || a.r, phi: flat ? .01 : tilt ?? Math.max(a.phi, .6), th: az == null ? a.th : -az };
    let d = (b.th - a.th) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; b.th = a.th + d;
    if (!ms || matchMedia('(prefers-reduced-motion:reduce)').matches) { apply(b); fly = null; } else fly = { a, b, t0: performance.now(), ms };
    draw();
  }
  function fit(pts) {
    let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const [x, y] of pts) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }
    const w = Math.max(c - a, 250), h = Math.max(d - b, 250), free = Math.max(.25, (vh - pad - 140) / vh), r = Math.max(w / camera.aspect * 1.5, h * 1.5 / free);
    flyTo({ x: (a + c) / 2, y: (b + d) / 2, dist: Math.max(700, Math.min(30000, r)), tilt: .75 });
  }
  const setFlat = f => { flat = f; ctl.maxPolarAngle = f ? .01 : 1.36; flyTo({ tilt: .9 }); };

  // ---- labels ----
  const pins = []; let fixed = [], boxes = [], vw = 1, vh = 1;
  for (const p of G.map.places) if (p.k !== 'station') {
    const far = { village: p.p === 'hamlet' ? 5000 : 40000, peak: 9000, pass: 5000, hut: 6000, stay: 900, food: 900, shop: 800, medical: 1500 }[p.k];
    pins.push({ x: p.x, y: p.y, text: p.n, far, pr: { village: p.p === 'hamlet' ? 5 : 0, hut: 4, peak: 6, pass: 7 }[p.k] ?? 8, s: p.k, ref: { type: 'place', v: p } });
  }
  for (const L of G.lifts.values()) if (L.name) { const n = L.bottom; pins.push({ x: G.X[n], y: G.Y[n], text: L.name, far: G.practice.has(L.id) ? 2500 : 13000, pr: G.practice.has(L.id) ? 7 : 2, s: 'lift', ref: { type: 'lift', v: L } }); }
  for (const R of G.runs.values()) if (R.ref) { let acc = 350; for (const w of R.parts) for (let i = 1; i < w.g.length; i++) { acc += Math.hypot(G.X[w.g[i]] - G.X[w.g[i - 1]], G.Y[w.g[i]] - G.Y[w.g[i - 1]]); if (acc > 700) { acc = 0; pins.push({ x: G.X[w.g[i]], y: G.Y[w.g[i]], text: R.ref, far: w.d > 3 ? 4000 : 7500, pr: 3, s: 'run', d: w.d, ref: { type: 'run', v: R } }); } } }
  pins.sort((a, b) => a.pr - b.pr);
  const v3 = new THREE.Vector3();
  function project(x, y, up = 10) { v3.set(x, heightAt(x, y) + up, -y).project(camera); return v3.z > 1 ? null : [(v3.x + 1) / 2 * vw, (1 - v3.y) / 2 * vh]; }
  function hidden(x, y) {
    const c = camera.position, hz = heightAt(x, y) + 25; for (let i = 1; i < 26; i++) { const t = i / 26; if (heightAt(c.x + (x - c.x) * t, -c.z + (y + c.z) * t) > c.y + (hz - c.y) * t + 8) return true; } return false;
  }
  function drawLabels() {
    const r = Math.min(devicePixelRatio, 2); ctx.setTransform(r, 0, 0, r, 0, 0); ctx.clearRect(0, 0, vw, vh); boxes = []; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const cp = camera.position, hit = b => boxes.some(o => b[0] < o.b[2] && b[2] > o.b[0] && b[1] < o.b[3] && b[3] > o.b[1]);
    for (const p of [...fixed, ...pins]) {
      const d = Math.hypot(p.x - cp.x, p.y + cp.z, heightAt(p.x, p.y) - cp.y); if (d > p.far) continue;
      const s = project(p.x, p.y, p.s === 'lift' ? 14 : 9); if (!s || s[0] < -60 || s[1] < -20 || s[0] > vw + 60 || s[1] > vh + 20) continue;
      const pin = p.s === 'home' || p.s === 'end' || p.s === 'start', run = p.s === 'run', vill = p.s === 'village';
      ctx.font = (run ? '700 12px' : vill ? '700 16px' : p.s === 'lift' ? '650 13px' : '500 13px') + ' -apple-system,system-ui,sans-serif';
      const w = ctx.measureText(p.text).width; let X = s[0], Y = s[1];
      const b = pin ? [X - 17, Y - 42, X + 17, Y] : run ? [X - Math.max(11, w / 2 + 5), Y - 11, X + Math.max(11, w / 2 + 5), Y + 11] : vill ? [X - w / 2, Y - 10, X + w / 2, Y + 10] : [X - 6, Y - 9, X + w + 14, Y + 9];
      if (!pin && (hit(b) || hidden(p.x, p.y))) continue;
      boxes.push({ b, ref: p.ref });
      if (pin) { ctx.fillStyle = p.s === 'home' ? '#10192b' : p.s === 'end' ? '#e6007e' : '#1673ff'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(X, Y - 25, 15, .7 * Math.PI, 2.3 * Math.PI); ctx.lineTo(X, Y); ctx.closePath(); ctx.stroke(); ctx.fill(); ctx.fillStyle = '#fff'; ctx.beginPath(); if (p.s === 'home') { ctx.moveTo(X, Y - 34); ctx.lineTo(X + 9, Y - 26); ctx.lineTo(X + 6, Y - 26); ctx.lineTo(X + 6, Y - 18); ctx.lineTo(X - 6, Y - 18); ctx.lineTo(X - 6, Y - 26); ctx.lineTo(X - 9, Y - 26); } else ctx.arc(X, Y - 25, 5, 0, 7); ctx.fill(); continue; }
      if (run) { ctx.fillStyle = COLOR[p.d]; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(b[0] + 1, b[1] + 1, b[2] - b[0] - 2, 20, 10) : ctx.rect(b[0] + 1, b[1] + 1, b[2] - b[0] - 2, 20); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.fillText(p.text, X, Y + .5); continue; }
      ctx.strokeStyle = '#ffffffe6'; ctx.lineWidth = 4; ctx.fillStyle = p.s === 'lift' ? '#1d2534' : vill ? '#10192b' : p.s === 'stay' ? '#5a3a86' : p.s === 'medical' ? '#b00020' : p.s === 'peak' || p.s === 'pass' ? '#4a5568' : '#7a4a10';
      if (vill) { ctx.textAlign = 'center'; ctx.strokeText(p.text, X, Y); ctx.fillText(p.text, X, Y); continue; }
      ctx.textAlign = 'left'; ctx.strokeText(p.text, X + 10, Y); ctx.fillText(p.text, X + 10, Y); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.beginPath();
      if (p.s === 'lift') ctx.rect(X - 5, Y - 5, 10, 10); else if (p.s === 'peak') { ctx.moveTo(X, Y - 5); ctx.lineTo(X + 5, Y + 4); ctx.lineTo(X - 5, Y + 4); ctx.closePath(); } else ctx.arc(X, Y, 4, 0, 7);
      ctx.stroke(); ctx.fill();
    }
  }

  // ---- frame ----
  let queued = false, me = null, pad = 0; const meEl = $('me'), northI = $('north').firstElementChild;
  function draw() { if (!queued) { queued = true; requestAnimationFrame(frame); } }
  function frame(now) {
    queued = false;
    if (fly) { const k = Math.min(1, (now - fly.t0) / fly.ms), e = k < .5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2, { a, b } = fly; apply({ t: a.t.clone().lerp(b.t, e), r: a.r * (b.r / a.r) ** e, phi: a.phi + (b.phi - a.phi) * e, th: a.th + (b.th - a.th) * e }); if (k === 1) fly = null; draw(); }
    else {
      if (ctl.update()) draw();
      const t = ctl.target; t.x = Math.max(ext.x0, Math.min(ext.x1, t.x)); t.z = Math.max(-ext.y1, Math.min(-ext.y0, t.z));
      const dy = heightAt(t.x, -t.z) - t.y; if (Math.abs(dy) > 1) { t.y += dy * .25; camera.position.y += dy * .25; draw(); }
    }
    const floor = heightAt(camera.position.x, -camera.position.z) + 35; if (camera.position.y < floor) camera.position.y = floor;
    camera.lookAt(ctl.target); const dist = camera.position.distanceTo(ctl.target); camera.near = Math.max(4, dist * .03); scene.fog.near = dist * 1.6 + 9000; scene.fog.far = scene.fog.near + 38000; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
    renderer.render(scene, camera); drawLabels();
    const az = -pose().th; northI.style.transform = `rotate(${-az}rad)`;
    if (me) { const s = project(me.x, me.y, 4); meEl.hidden = !s; if (s) meEl.style.transform = `translate(${s[0]}px,${s[1]}px)`; meEl.classList.toggle('dir', me.h != null); if (me.h != null) meEl.firstElementChild.style.transform = `rotate(${me.h - az * 180 / Math.PI}deg)`; } else meEl.hidden = true;
  }
  function resize() { vw = innerWidth; vh = innerHeight; const r = Math.min(devicePixelRatio, 2); lc.width = vw * r; lc.height = vh * r; renderer.setSize(vw, vh, false); camera.aspect = vw / vh; setPad(pad); }
  // keep the map centre in the part of the screen the bottom sheet leaves free
  function setPad(p) { pad = vw >= 800 ? 0 : p; camera.setViewOffset(vw, vh, 0, Math.max(0, pad - 60) / 2, vw, vh); draw(); }
  addEventListener('resize', resize); resize();

  // ---- tapping ----
  let down = null;
  glc.addEventListener('pointerdown', e => { down = down && e.pointerType === 'touch' && !e.isPrimary ? null : [e.clientX, e.clientY, performance.now()]; });
  glc.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 8 || performance.now() - down[2] > 500) { down = null; return; } down = null;
    const x = e.clientX, y = e.clientY, lab = boxes.find(o => o.ref && x > o.b[0] - 8 && x < o.b[2] + 8 && y > o.b[1] - 8 && y < o.b[3] + 8); if (lab) return onTap(lab.ref);
    const dir = new THREE.Vector3(x / vw * 2 - 1, 1 - y / vh * 2, .5).unproject(camera).sub(camera.position).normalize(), p = camera.position.clone();
    let step = 0, hit = false; for (let d = 0; d < 60000 && !hit; d += step) { const gap = p.y - heightAt(p.x, -p.z); if (gap < 1) hit = true; else { step = Math.max(2, Math.min(200, gap * .4)); p.addScaledVector(dir, step); } }
    if (!hit || p.x < ext.x0 || p.x > ext.x1 || -p.z < ext.y0 || -p.z > ext.y1) return;
    const X = p.x, Y = -p.z; let best = null, bd = 22;
    for (const w of G.map.ways) { if (w.k === 'w' || w.h || (w.k === 'p' && w.u == null)) continue; for (let i = 0; i < w.g.length; i++) { const n = w.g[i]; if (w.k === 'p' && Math.abs(G.X[n] - X) + Math.abs(G.Y[n] - Y) > 1500) continue; const s = project(G.X[n], G.Y[n], 5); if (!s) continue; let d = Math.hypot(s[0] - x, s[1] - y);
      if (i) { const q = project(G.X[w.g[i - 1]], G.Y[w.g[i - 1]], 5); if (q) { const dx = s[0] - q[0], dy = s[1] - q[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((x - q[0]) * dx + (y - q[1]) * dy) / l)) : 0; d = Math.min(d, Math.hypot(x - q[0] - t * dx, y - q[1] - t * dy)); } }
      if (d < bd) { bd = d; best = w; } } }
    onTap(best ? (best.k === 'l' ? { type: 'lift', v: G.lifts.get(best.id) } : { type: 'run', v: G.runs.get(best.u) }) : { type: 'point', v: { x: X, y: Y, z: heightAt(X, Y) } });
  });

  return { heightAt, setPad, showRoute, flyTo, fit, setFlat, draw, setMe: m => { me = m; draw(); }, setFixed: f => { fixed = f; draw(); }, onUserMove: f => { userMoved = f; }, isFlat: () => flat, stats: () => renderer.info.render };
}
