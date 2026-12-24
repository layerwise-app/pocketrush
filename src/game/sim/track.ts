import route from '../track/route.json';
import spawns from '../track/spawns.json';

export const N = route.centerline.length;
export const HALF_WIDTH = route.halfWidth;
export const RAIL_FACE = route.railFace;
export const LENGTH = route.length;
export const STEP = LENGTH / N;
type Rail = { start: number; end: number; side: 1 | -1 };
/** Guards modelled into the kitchen. */
export const BUILT_RAILS = route.guardrails as Rail[];
/** Every edge the original art leaves open. The game adds matching guards here; `end` may run past N. */
export const ADDED_RAILS: Rail[] = ([1, -1] as const).flatMap((side) => {
  const own = BUILT_RAILS.filter((r) => r.side === side).sort((a, b) => a.start - b.start);
  return own.map((r, i) => ({ start: r.end, end: i + 1 < own.length ? own[i + 1]!.start : own[0]!.start + route.centerline.length, side })).filter((r) => r.end - r.start > 1);
});
export const RAILS: Rail[] = [...BUILT_RAILS, ...ADDED_RAILS];
export const BOXES = spawns.boxes as { p: number[]; q: number[] }[];
export const STARS = spawns.stars as { p: number[]; q: number[] }[];
/** The checkered line is the sample nearest z = 17 (Wide/breakfast.py). */
export const START = 3;
export const GATES = 16;
/** Boost pads: first sample and lateral centre. They sit on straights, climbs and bend exits, clear of the grid. */
export const PADS: readonly { s: number; lat: number }[] = [
  { s: 410, lat: -5 }, { s: 846, lat: -5 }, { s: 1012, lat: -6 }, { s: 1030, lat: 6 }, { s: 1140, lat: -4 }, { s: 1262, lat: 5 }, { s: 1366, lat: 0 }
];
/** Jump ramps, all optional: there is flat road either side. The big one leaps the bridge crest. `len` is in samples, `h` is lip height. */
export type Ramp = { s: number; len: number; lat: number; half: number; h: number };
export const RAMPS: readonly Ramp[] = [
  { s: 112, len: 16, lat: 3, half: 3.2, h: 0.85 }, { s: 266, len: 20, lat: 0, half: 4.2, h: 0.9 }, { s: 600, len: 16, lat: 4, half: 3.2, h: 0.8 }, { s: 938, len: 16, lat: 0, half: 3.6, h: 0.85 }
];
export const rampAt = (s: number, lat: number, pad = 0) => RAMPS.find((r) => s >= r.s && s <= r.s + r.len && Math.abs(lat - r.lat) <= r.half + pad);
/** The curve starts flat, so a kart is lifted smoothly instead of hitting an edge. */
export const rampHeight = (r: Ramp, s: number) => r.h * Math.max(0, Math.min(1, (s - r.s) / r.len)) ** 2;
export const rampSlope = (r: Ramp, s: number) => (2 * r.h * Math.max(0, Math.min(1, (s - r.s) / r.len))) / (r.len * STEP);
/** Off the lip and still over the landing side: the moment a trick can be performed. */
export const pastLip = (s: number, lat: number) => RAMPS.some((r) => s > r.s + r.len && s < r.s + r.len + 30 && Math.abs(lat - r.lat) < r.half + 4);
export const PAD_LENGTH = 15, PAD_HALF = 2.7;
export const onPad = (s: number, lat: number) => PADS.some((p) => s >= p.s - 1 && s <= p.s + PAD_LENGTH + 1 && Math.abs(lat - p.lat) < PAD_HALF + 0.6);
export const TABLE_Y = -14;

export const px = new Float64Array(N), py = new Float64Array(N), pz = new Float64Array(N);
/** Unit tangent; right-hand vector in the plan view; tan(bank) as rise per unit to the right. */
export const tx = new Float64Array(N), ty = new Float64Array(N), tz = new Float64Array(N);
export const rx = new Float64Array(N), ry = new Float64Array(N), rz = new Float64Array(N);
export const curvature = new Float64Array(N);
export const wrap = (i: number) => ((i % N) + N) % N;

route.centerline.forEach(([x, y, z], i) => { px[i] = x!; py[i] = y!; pz[i] = z!; });
for (let i = 0; i < N; i++) {
  const a = wrap(i - 1), b = wrap(i + 1);
  const dx = px[b]! - px[a]!, dy = py[b]! - py[a]!, dz = pz[b]! - pz[a]!;
  const l = Math.hypot(dx, dy, dz), h = Math.hypot(dx, dz);
  tx[i] = dx / l; ty[i] = dy / l; tz[i] = dz / l;
  rx[i] = -dz / h; rz[i] = dx / h; ry[i] = Math.tan(route.bank[i]!);
}
for (let i = 0; i < N; i++) {
  const a = wrap(i - 8), b = wrap(i + 8);
  // Positive = right-hand bend.
  curvature[i] = Math.atan2(tx[a]! * tz[b]! - tz[a]! * tx[b]!, tx[a]! * tx[b]! + tz[a]! * tz[b]!) / (16 * STEP);
}

export type Projection = { s: number; lat: number; y: number };
/** Closest route position near a hint. Never jumps between the two decks of the bridge. */
export function project(x: number, z: number, hint: number, out: Projection, window = 14): Projection {
  let best = Math.round(hint), bd = Infinity;
  for (let k = -window; k <= window; k++) {
    const i = wrap(Math.round(hint) + k), d = (x - px[i]!) ** 2 + (z - pz[i]!) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  best = wrap(best);
  const dx = x - px[best]!, dz = z - pz[best]!, h = Math.hypot(tx[best]!, tz[best]!) || 1;
  const along = (dx * tx[best]! + dz * tz[best]!) / h;
  const f = Math.max(-0.75, Math.min(0.75, along / (STEP * h)));
  out.s = wrap(best + f);
  const i = Math.floor(out.s), j = wrap(i + 1), u = out.s - i, w = 1 - u;
  const cx = px[i]! * w + px[j]! * u, cz = pz[i]! * w + pz[j]! * u;
  out.lat = (x - cx) * (rx[i]! * w + rx[j]! * u) + (z - cz) * (rz[i]! * w + rz[j]! * u);
  out.y = py[i]! * w + py[j]! * u + out.lat * (ry[i]! * w + ry[j]! * u);
  return out;
}
/** Search the whole route, using height to pick the right bridge deck. */
export function projectGlobal(x: number, y: number, z: number, out: Projection): Projection {
  let best = 0, bd = Infinity;
  for (let i = 0; i < N; i += 4) { const d = (x - px[i]!) ** 2 + 4 * (y - py[i]!) ** 2 + (z - pz[i]!) ** 2; if (d < bd) { bd = d; best = i; } }
  return project(x, z, best, out);
}
export type Vec = { x: number; y: number; z: number };
export function pointAt(s: number, lat: number, h: number, out: Vec): Vec {
  s = wrap(s); const i = Math.floor(s), j = wrap(i + 1), u = s - i, w = 1 - u;
  out.x = px[i]! * w + px[j]! * u + lat * (rx[i]! * w + rx[j]! * u);
  out.y = py[i]! * w + py[j]! * u + lat * (ry[i]! * w + ry[j]! * u) + h;
  out.z = pz[i]! * w + pz[j]! * u + lat * (rz[i]! * w + rz[j]! * u);
  return out;
}
/** Smooth surface normal (interpolated, so mesh facets never reach the handling). */
export function normalAt(s: number, out: Vec): Vec {
  s = wrap(s); const i = Math.floor(s), j = wrap(i + 1), u = s - i, w = 1 - u;
  const ax = tx[i]! * w + tx[j]! * u, ay = ty[i]! * w + ty[j]! * u, az = tz[i]! * w + tz[j]! * u;
  const bx = rx[i]! * w + rx[j]! * u, by = ry[i]! * w + ry[j]! * u, bz = rz[i]! * w + rz[j]! * u;
  const x = by * az - bz * ay, y = bz * ax - bx * az, z = bx * ay - by * ax, l = Math.hypot(x, y, z);
  out.x = x / l; out.y = y / l; out.z = z / l; return out;
}
export function tangentAt(s: number, out: Vec): Vec {
  s = wrap(s); const i = Math.floor(s), j = wrap(i + 1), u = s - i;
  out.x = tx[i]! * (1 - u) + tx[j]! * u; out.y = ty[i]! * (1 - u) + ty[j]! * u; out.z = tz[i]! * (1 - u) + tz[j]! * u; return out;
}
export const railAt = (s: number, side: number, pad = 0) => RAILS.some((g) => g.side === side && ((s >= g.start - pad && s <= g.end + pad) || s + N <= g.end + pad));
/** Signed shortest difference b - a around the loop, in samples. */
export const delta = (a: number, b: number) => { const d = wrap(b - a); return d > N / 2 ? d - N : d; };

/** Drivable ribbon taken directly from the route samples. */
export function deckMesh() {
  const v = new Float32Array(N * 6), idx = new Uint32Array(N * 6), p = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < N; i++) {
    for (const [k, l] of [[0, -HALF_WIDTH], [1, HALF_WIDTH]] as const) { pointAt(i, l, 0, p); v.set([p.x, p.y, p.z], (i * 2 + k) * 3); }
    const a = i * 2, b = wrap(i + 1) * 2;
    idx.set([a, a + 1, b, a + 1, b + 1, b], i * 6);
  }
  return { v, idx };
}

/** Racing line as a lateral offset per sample, relaxed towards minimum curvature. */
export const racingLine = (() => {
  const M = 240, k = N / M, o = new Float64Array(M), lim = 8;
  for (let it = 0; it < 900; it++) for (let a = 0; a < M; a++) {
    const i = Math.round(a * k) % N, at = (b: number) => { const c = (b + M) % M, j = Math.round(c * k) % N; return [px[j]! + rx[j]! * o[c]!, pz[j]! + rz[j]! * o[c]!] as const; };
    const [x1, z1] = at(a - 1), [x2, z2] = at(a + 1);
    const want = ((x1 + x2) / 2 - px[i]!) * rx[i]! + ((z1 + z2) / 2 - pz[i]!) * rz[i]!;
    o[a] = Math.max(-lim, Math.min(lim, o[a]! + (want - o[a]!) * 0.6));
  }
  const full = new Float64Array(N);
  for (let i = 0; i < N; i++) { const f = i / k, a = Math.floor(f) % M, u = f - Math.floor(f); full[i] = o[a]! * (1 - u) + o[(a + 1) % M]! * u; }
  return full;
})();
