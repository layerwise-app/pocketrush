import * as THREE from 'three/webgpu';
import type { KartName } from './assets';
import { inRoom, t } from './light';
import { time } from './materials';

/** Coat of each driver: hair length in model units, how flat it lies (0 upright, 1 flat) and how much it gathers into tufts. */
const COATS: Partial<Record<KartName, { length: number; lie: number; tuft: number }>> = {
  Nori: { length: 0.17, lie: 0.72, tuft: 0.5 }, Mochi: { length: 0.21, lie: 0.55, tuft: 0.6 }, Poko: { length: 0.2, lie: 0.68, tuft: 0.6 }, Tora: { length: 0.17, lie: 0.72, tuft: 0.45 },
  Bobo: { length: 0.085, lie: 0.7, tuft: 0.2 }, Choco: { length: 0.11, lie: 0.75, tuft: 0.35 }, Kuma: { length: 0.2, lie: 0.62, tuft: 0.7 }
};
const MOST = 52000, SEGMENTS = 4, NOSE = new THREE.Vector3(0, 1.5, 0.75);
/** Size of one screen pixel at a distance of 1. The stage keeps it current. */
export const pixel = t.uniform(0.0015);
type Coat = { root: THREE.InstancedBufferAttribute; normal: THREE.InstancedBufferAttribute; rise: THREE.InstancedBufferAttribute; bend: THREE.InstancedBufferAttribute; tint: THREE.InstancedBufferAttribute };
const coats = new Map<KartName, Coat | null>();
/** Flat strip that the shader bends into one tapered strand: x is the side, y the way from root to tip. */
const strip = (() => { const pos: number[] = [], idx: number[] = []; for (let i = 0; i < SEGMENTS; i++) pos.push(-1, i / SEGMENTS, 0, 1, i / SEGMENTS, 0); pos.push(0, 1, 0); for (let i = 0; i < SEGMENTS - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } const a = (SEGMENTS - 1) * 2; idx.push(a, a + 1, a + 2); return { pos: new THREE.Float32BufferAttribute(pos, 3), idx: new THREE.Uint16BufferAttribute(idx, 1) }; })();

/** Which colours are fur: large matte areas, not mouths, blushes, eyes or clothes. */
function furryTriangles(g: THREE.BufferGeometry, name: KartName) {
  const I = g.index!, P = g.getAttribute('position'), c = g.getAttribute('_paint'), r = g.getAttribute('_rm'), a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), area = new Float32Array(I.count / 3), sum = new Map<string, number>(), keys: string[] = []; let total = 0;
  for (let i = 0; i < area.length; i++) {
    const q = I.getX(i * 3); a.fromBufferAttribute(P, q); b.fromBufferAttribute(P, I.getX(i * 3 + 1)).sub(a); d.fromBufferAttribute(P, I.getX(i * 3 + 2)).sub(a); area[i] = b.cross(d).length() / 2; total += area[i]!;
    const rough = r.getX(q), k = [c.getX(q), c.getY(q), c.getZ(q)].map((x) => x.toFixed(2)).join(), soft = Math.abs(rough - 0.6) < 0.02 && !k.startsWith('0.09,0.00') && !k.startsWith('0.96,0.11'), paws = name === 'Tora' && k === '1.00,0.72,0.00';
    const fang = name === 'Tora' && k.startsWith('1.00,0.89') && Math.abs(a.x) < 0.45 && a.y > 1.2 && a.y < 1.68 && a.z > 0.45; keys.push((soft && !fang) || paws ? k : ''); sum.set(keys[i]!, (sum.get(keys[i]!) ?? 0) + area[i]!);
  }
  return { area, furry: keys.map((k) => k !== '' && sum.get(k)! > total * 0.03) };
}
/** Scatters hair roots over the skin and combs them: back from the nose, down with gravity, tips drawn together into tufts. */
function grow(skin: THREE.Mesh, name: KartName): Coat | null {
  const style = COATS[name]; if (!style) return null; const g = skin.geometry, I = g.index!, P = g.getAttribute('position'), N = g.getAttribute('normal'), C = g.getAttribute('_paint'), { area, furry } = furryTriangles(g, name);
  let seed = 7; const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  // Distance from every furry vertex to the nearest bare one: hair must stay shorter than that, so it never covers an eye.
  const reach = 0.26, cells = new Map<string, number[][]>(), at = (v: number) => Math.floor(v / reach), hairy = new Set<number>(), space = new Float32Array(P.count); furry.forEach((f, i) => { if (f) for (let k = 0; k < 3; k++) hairy.add(I.getX(i * 3 + k)); });
  const mark = (q: number[]) => { const key = q.map(at).join(); (cells.get(key) ?? cells.set(key, []).get(key)!).push(q); };
  furry.forEach((f, i) => { if (f) return; const [a, b, c] = [0, 1, 2].map((k) => { const v = I.getX(i * 3 + k); return [P.getX(v), P.getY(v), P.getZ(v)]; }) as [number[], number[], number[]], mid = (...q: number[][]) => [0, 1, 2].map((j) => q.reduce((x, y) => x + y[j]!, 0) / q.length); [a, b, c, mid(a, b), mid(b, c), mid(c, a), mid(a, b, c)].forEach(mark); });
  for (const i of hairy) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i); let d = reach; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let e = -1; e < 2; e++) for (const j of cells.get(`${at(x) + a},${at(y) + b},${at(z) + e}`) ?? []) d = Math.min(d, Math.hypot(j[0]! - x, j[1]! - y, j[2]! - z)); space[i] = d; }
  // The skin below is shaded by the hair above it.
  for (const i of hairy) C.setW(i, C.getW(i) * (1 - 0.24 * Math.min(1, space[i]! / 0.12))); C.needsUpdate = true;
  const cdf = new Float32Array(area.length); let sum = 0; area.forEach((a, i) => { sum += furry[i] ? a : 0; cdf[i] = sum; }); if (!sum) return null;
  const root = new Float32Array(MOST * 4), normal = new Float32Array(MOST * 3), rise = new Float32Array(MOST * 3), bend = new Float32Array(MOST * 3), tint = new Float32Array(MOST * 4), p = new THREE.Vector3(), n = new THREE.Vector3(), comb = new THREE.Vector3(), v = new THREE.Vector3(), guide = new THREE.Vector3(), tufts = new Map<string, THREE.Vector3>(), S = 0.1;
  for (let k = 0; k < MOST; k++) {
    let lo = 0, hi = cdf.length - 1; const want = rnd() * sum; while (lo < hi) { const m = (lo + hi) >> 1; if (cdf[m]! < want) lo = m + 1; else hi = m; }
    let u = rnd(), w = rnd(); if (u + w > 1) { u = 1 - u; w = 1 - w; } const ids = [I.getX(lo * 3), I.getX(lo * 3 + 1), I.getX(lo * 3 + 2)], ws = [1 - u - w, u, w]; let room = 0, ao = 0; p.set(0, 0, 0); n.set(0, 0, 0); ids.forEach((id, j) => { const f = ws[j]!; p.addScaledVector(v.fromBufferAttribute(P, id), f); n.addScaledVector(v.fromBufferAttribute(N, id), f); room += space[id]! * f; ao += C.getW(id) * f; }); n.normalize();
    const face = p.distanceTo(NOSE), len = Math.min(style.length * (0.4 + 0.6 * THREE.MathUtils.smoothstep(face, 0.25, 1.1)) * (0.62 + rnd() * 0.5) * (rnd() < 0.05 ? 1.3 : 1), room * 0.8);
    comb.copy(p).sub(NOSE).normalize().add(v.set(0, -0.5, -0.3)); comb.x += Math.sin(p.y * 5 + p.z * 3) * 0.22; comb.y += Math.sin(p.x * 6 + p.z * 4) * 0.18; comb.addScaledVector(n, -comb.dot(n)); if (comb.lengthSq() < 1e-4) comb.set(0, -1, 0); comb.normalize().add(v.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(0.42)).normalize();
    // Every strand leans towards the middle of its tuft; middles are jittered so no grid shows.
    const cx = Math.floor(p.x / S), cy = Math.floor(p.y / S), cz = Math.floor(p.z / S); let best = 9; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let e = -1; e < 2; e++) { const key = `${cx + a},${cy + b},${cz + e}`; let q = tufts.get(key); if (!q) { q = new THREE.Vector3((cx + a + rnd()) * S, (cy + b + rnd()) * S, (cz + e + rnd()) * S); tufts.set(key, q); } const d = q.distanceToSquared(p); if (d < best) { best = d; guide.copy(q); } } guide.sub(p); guide.addScaledVector(n, -guide.dot(n));
    const lie = style.lie * (0.85 + rnd() * 0.3), up = Math.sqrt(Math.max(0.05, 1 - lie * lie)); v.copy(n).multiplyScalar(len * (up + 0.25)).addScaledVector(comb, len * lie * 0.55).toArray(rise, k * 3);
    v.copy(comb).multiplyScalar(len * lie * 0.5).addScaledVector(n, -len * 0.3).addScaledVector(guide, style.tuft * Math.min(1, len / 0.1)).toArray(bend, k * 3); n.toArray(normal, k * 3);
    root.set([p.x - n.x * 0.004, p.y - n.y * 0.004, p.z - n.z * 0.004, len < 0.012 ? 0 : rnd() * 0.98 + 0.02], k * 4); const id = ids[0]!; const green = name === 'Tora' && C.getX(id) > 0.9 && C.getZ(id) < 0.01 && C.getY(id) > 0.6 ? 0.78 : 1; /* his paws: plain yellow hair looks like grass */ tint.set([C.getX(id), C.getY(id) * green, C.getZ(id) + (1 - green) * 0.25, Math.min(1, ao * 1.7)], k * 4);
  }
  const A = (a: Float32Array, s: number) => new THREE.InstancedBufferAttribute(a, s); return { root: A(root, 4), normal: A(normal, 3), rise: A(rise, 3), bend: A(bend, 3), tint: A(tint, 4) };
}
let paint: THREE.Material | undefined;
function hairSurface() {
  const m = inRoom(new THREE.MeshPhysicalNodeMaterial()); m.side = THREE.DoubleSide; const side = t.positionGeometry.x, u = t.positionGeometry.y, root = t.attribute('hRoot', 'vec4'), rise = t.attribute('hRise', 'vec3'), bend = t.attribute('hBend', 'vec3'), tint = t.attribute('hTint', 'vec4'), chance = root.w;
  const wind = t.uniform(new THREE.Vector3()).onObjectUpdate(({ object }: { object: THREE.Object3D }, self: { value: THREE.Vector3 }) => self.value.copy(object.userData.wind)), flutter = t.sin(time.mul(23).add(chance.mul(5)).add(root.x.mul(6)).add(root.y.mul(9))).mul(0.35).add(1), blown = bend.add(wind.mul(flutter).mul(rise.length()));
  const middle = root.xyz.add(rise.mul(u)).add(blown.mul(u.mul(u))), along = rise.add(blown.mul(u.mul(2))).normalize(), eye = t.modelWorldMatrixInverse.mul(t.vec4(t.cameraPosition, 1)).xyz.sub(middle), across = along.cross(eye).normalize();
  // Real hairs are thinner than a pixel, so strands are kept about one pixel wide and there are fewer of them far away.
  const taper = u.mul(u).mul(0.8).oneMinus(), half = t.max(t.float(0.0021), eye.length().mul(pixel).mul(0.62)).mul(taper).mul(t.step(0.01, chance)); m.positionNode = middle.add(across.mul(side).mul(half));
  const T = t.varying(t.transformNormalToView(along)).normalize(), S = t.varying(t.transformNormalToView(t.normalGeometry)).normalize(), V = t.positionViewDirection, round = V.sub(T.mul(V.dot(T))).normalize(), uv = t.varying(u), dice = t.varying(chance), c = t.varying(tint);
  // A thin cylinder catches light around its whole length, which gives the soft band of shine across a coat.
  m.normalNode = t.mix(S, round, 0.42).normalize(); const grey = t.dot(c.rgb, t.vec3(0.2126, 0.7152, 0.0722)), pale = t.smoothstep(0.03, 0.5, grey), base = t.mix(t.vec3(grey), c.rgb, 0.88).mul(0.8).add(t.vec3(0.012, 0.0105, 0.0095));
  m.colorNode = base.mul(dice.mul(7).fract().sub(0.5).mul(t.mix(t.float(0.5), t.float(0.28), pale)).add(1)).mul(t.mix(t.float(0.5), t.float(0.68), pale).add(uv.mul(t.mix(t.float(0.65), t.float(0.38), pale)))); m.roughnessNode = t.mix(t.float(0.46), t.float(0.66), pale); m.specularIntensity = 0.5; m.aoNode = uv.mul(0.45).add(0.55).mul(c.w); return m;
}
/** Hair for a driver, or null for the smooth ones. Roots are worked out once per driver and shared. */
export function hair(skin: THREE.Mesh, name: KartName) {
  let c = coats.get(name); if (c === undefined) { c = grow(skin, name); coats.set(name, c); } if (!c) return null;
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', strip.pos); g.setIndex(strip.idx); g.setAttribute('normal', c.normal); g.setAttribute('hRoot', c.root); g.setAttribute('hRise', c.rise); g.setAttribute('hBend', c.bend); g.setAttribute('hTint', c.tint); g.instanceCount = 1000;
  const m = new THREE.Mesh(g, (paint ??= hairSurface())); m.frustumCulled = false; m.receiveShadow = true; m.name = 'fur'; m.layers.set(2); m.userData.wind = new THREE.Vector3(); return m;
}
/** Strands needed to cover the coat at this distance: they are a pixel wide, so fewer are needed as the driver shrinks. */
export const strands = (distance: number) => Math.round(Math.max(1500, Math.min(MOST, 360 / (Math.max(1, distance) * pixel.value))));
