// Downloads OpenStreetMap data and elevation tiles into raw/. Finished files are kept, so it can be re-run.
import fs from 'node:fs';
import { BBOX, EXT, toPixel } from './area.mjs';
const bb = `(${BBOX.s},${BBOX.w},${BBOX.n},${BBOX.e})`;
const Q = {
  ski: `(way["piste:type"]${bb};relation["piste:type"]${bb};way["aerialway"]${bb};node["aerialway"]${bb};);out body geom;`,
  roads: `way["highway"]["highway"!~"^(proposed|construction|motorway|motorway_link|raceway|via_ferrata)$"]${bb};out tags geom;`,
  land: `(way["natural"~"^(wood|water|glacier)$"]${bb};way["landuse"="forest"]${bb};relation["natural"~"^(wood|water|glacier)$"]${bb};relation["landuse"="forest"]${bb};way["waterway"~"^(river|stream)$"]${bb};way["railway"="rail"]${bb};);out body geom;`,
  buildings: `way["building"]${bb};out geom;`,
  places: `(nwr["tourism"~"^(hotel|guest_house|apartment|chalet|hostel|alpine_hut|information)$"]["name"]${bb};nwr["amenity"~"^(restaurant|cafe|bar|fast_food|pub|pharmacy|doctors|hospital|clinic)$"]["name"]${bb};nwr["shop"~"^(supermarket|convenience|sports|ski|rental)$"]["name"]${bb};node["place"~"^(town|village|hamlet)$"]${bb};node["natural"~"^(peak|saddle)$"]["name"]${bb};nwr["railway"="station"]["name"]${bb};);out tags center;`,
};
const HOSTS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync('raw/dem', { recursive: true });
for (const [name, q] of Object.entries(Q)) {
  const f = `raw/${name}.json`;
  if (fs.existsSync(f)) { console.log(name, 'kept'); continue; }
  for (let i = 0; ; i++) {
    if (i > 14) throw new Error('could not download ' + name);
    try {
      const r = await fetch(HOSTS[i % HOSTS.length], { method: 'POST', signal: AbortSignal.timeout(170000), headers: { 'User-Agent': 'arlberg-offline-build/0.1', 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent('[out:json][timeout:150];' + q) });
      const j = JSON.parse(await r.text());
      if (j.remark || !j.elements.length) throw new Error(j.remark || 'empty');
      fs.writeFileSync(f, JSON.stringify(j.elements)); console.log(name, j.elements.length); break;
    } catch (e) { console.log(name, 'retry', i, String(e.message).slice(0, 80)); await sleep(Math.min(60000, 8000 * (i + 1))); }
  }
}
const z = 13, [ax, ay] = toPixel(EXT.x0 - 100, EXT.y1 + 100, z), [bx, by] = toPixel(EXT.x1 + 100, EXT.y0 - 100, z);
for (let X = ax >> 8; X <= bx >> 8; X++) for (let Y = ay >> 8; Y <= by >> 8; Y++) {
  const f = `raw/dem/${X}_${Y}.png`; if (fs.existsSync(f)) continue;
  const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${X}/${Y}.png`);
  if (!r.ok) throw new Error('tile ' + r.status); fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
}
console.log('terrain tiles', fs.readdirSync('raw/dem').length);
