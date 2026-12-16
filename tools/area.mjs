// Map area and the local metric grid (Web Mercator scaled to true metres at the centre).
export const BBOX = { s: 47.08, w: 10.04, n: 47.28, e: 10.34 };
const R = 6378137, lat0 = (BBOX.s + BBOX.n) / 2, lon0 = (BBOX.w + BBOX.e) / 2;
const K = Math.cos(lat0 * Math.PI / 180);
const my = lat => R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
export const PROJ = { lon0, my0: my(lat0), k: K };
export const toXY = (lon, lat) => [(lon - lon0) * Math.PI / 180 * R * K, (my(lat) - my(lat0)) * K];
const a = toXY(BBOX.w, BBOX.s), b = toXY(BBOX.e, BBOX.n);
export const EXT = { x0: a[0], y0: a[1], x1: b[0], y1: b[1] };
// local metres -> fractional tile pixel at zoom z
export const toPixel = (x, y, z) => {
  const world = 2 * Math.PI * R, n = 256 * 2 ** z;
  const mx = x / K + lon0 * Math.PI / 180 * R, m = y / K + my(lat0);
  return [(mx / world + .5) * n, (.5 - m / world) * n];
};
