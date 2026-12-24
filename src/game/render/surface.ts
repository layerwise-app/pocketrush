import * as THREE from 'three/webgpu';
import * as T from '../sim/track';
import { inRoom, t } from './light';

const tex = (url: string, srgb: boolean) => { const x = new THREE.TextureLoader().load(url); x.wrapS = x.wrapT = THREE.RepeatWrapping; x.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; x.anisotropy = 8; return x; };
let maps: Record<'oak' | 'oakN' | 'walnut' | 'walnutN' | 'plasterN' | 'clothN', THREE.Texture> | null = null;
/** CC0 scans from Poly Haven. `-nr` files hold the normal's x and y in red and green, roughness in blue. */
export async function loadScans() {
  const names = { oak: 'oak.jpg', oakN: 'oak-nr.jpg', walnut: 'walnut.jpg', walnutN: 'walnut-nr.jpg', plasterN: 'plaster-nr.jpg', clothN: 'cloth-nr.jpg' } as const;
  const out = {} as NonNullable<typeof maps>; await Promise.all(Object.entries(names).map(async ([k, f]) => { const x = tex(`/textures/${f}`, !f.includes('-nr')); await new Promise<void>((ok, no) => { const i = new THREE.TextureLoader(); i.load(`/textures/${f}`, (l) => { x.image = l.image; x.needsUpdate = true; ok(); }, undefined, () => no(new Error(`Could not load ${f}`))); }); out[k as keyof typeof out] = x; })); maps = out;
}
/** What each painted colour in the original art stands for. */
const CLASS = { plain: 0, tile: 1, wall: 2, cabinet: 3, steel: 4, brass: 5, enamel: 6, wood: 7, bread: 8, leaf: 9, sky: 10, lampshade: 11 } as const;
type Class = keyof typeof CLASS;
const hexes: Partial<Record<Class, string>> = { tile: 'fbf2e2 fffafa', wall: 'ffe4bf fff7e9', cabinet: '85cec4 9ccdc2 488c94 517984', steel: 'eadace 8bafbf', brass: 'd79b4d', enamel: 'ed7766 296680 f13949 456399', wood: 'cb8b54 e39b60 d8bd9e ac6050', bread: 'bd571c ffc567 b8642e', leaf: '589331 8abd26 367434 acd633', sky: '8cd6ff b4df78 67c7ac fff8e9' };
const table = Object.entries(hexes).flatMap(([k, v]) => v!.split(' ').map((h) => [CLASS[k as Class], ...[0, 2, 4].map((i) => (Number.parseInt(h.slice(i, i + 2), 16) / 255) ** 2.2)] as const));
/** Tags every vertex with what it is made of, from its baked colour and where it is. */
export function classify(g: THREE.BufferGeometry, shell: boolean) {
  const c = g.getAttribute('_paint'), r = g.getAttribute('_rm'), n = c.count, out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = c.getX(i), y = c.getY(i), z = c.getZ(i); let best = 0, bd = 0.0016; for (const [k, a, b, d] of table) { const e = (x - a!) ** 2 + (y - b!) ** 2 + (z - d!) ** 2; if (e < bd) { bd = e; best = k!; } }
    const glow = r.getW(i) > 0.02; if (best === CLASS.sky && !glow) best = 0; if (!shell && (best === CLASS.wall || best === CLASS.cabinet || best === CLASS.wood || (best === CLASS.enamel && z > 0.02))) best = 0;
    if (shell && !best && x > 0.9 && y > 0.36 && y < 0.44 && z < 0.03) best = CLASS.brass; if (!best && r.getY(i) > 0.5) best = CLASS.steel; out[i] = best;
  }
  g.setAttribute('_cls', new THREE.BufferAttribute(out, 1));
}
/** Soft tiling noise from a small texture, 0 to 1: far cheaper per pixel than computing it. One cell per unit of p. */
const grain = (() => {
  const S = 256, C = 64, cells = Float32Array.from({ length: C * C }, (_, i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }), px = new Uint8Array(S * S), ease = (v: number) => v * v * (3 - 2 * v);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const u = (x * C) / S, v = (y * C) / S, i = Math.floor(u), j = Math.floor(v), a = ease(u - i), b = ease(v - j), at = (m: number, n: number) => cells[((n + C) % C) * C + ((m + C) % C)]!; px[y * S + x] = 255 * ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b); }
  const map = new THREE.DataTexture(px, S, S, THREE.RedFormat); map.wrapS = map.wrapT = THREE.RepeatWrapping; map.magFilter = THREE.LinearFilter; map.minFilter = THREE.LinearMipmapLinearFilter; map.generateMipmaps = true; map.needsUpdate = true; return map;
})();
const noise = (p: any) => t.texture(grain).sample(p.xz.add(t.vec2(p.y.mul(0.61), p.y.mul(0.37))).div(64)).r;
const lum = (c: any) => t.dot(c, t.vec3(0.2126, 0.7152, 0.0722));
/** Samples a packed normal/roughness scan from three sides. Returns a bumped normal in the same space, and roughness. */
function triplanar(map: THREE.Texture, p: any, n: any, scale: any, strength: any) {
  const w = n.abs().pow(4).toVar(), k = w.div(w.x.add(w.y).add(w.z)).toVar(), q = p.mul(scale), node = t.texture(map), a = node.sample(q.zy).toVar(), b = node.sample(q.xz).toVar(), c = node.sample(q.xy).toVar(), d = (s: any) => s.xy.mul(2).sub(1);
  const da = d(a), db = d(b), dc = d(c), bump = t.vec3(0, da.y, da.x).mul(k.x).add(t.vec3(db.x, 0, db.y).mul(k.y)).add(t.vec3(dc.x, dc.y, 0).mul(k.z));
  return { normal: n.add(bump.mul(strength)).normalize(), rough: a.z.mul(k.x).add(b.z.mul(k.y)).add(c.z.mul(k.z)) };
}
/** Bumps a normal along a texture's own axes, from screen derivatives, so no tangents are stored. */
function along(uv: any, nxy: any, strength: number) {
  const p = t.positionView, dx = p.dFdx(), dy = p.dFdy(), ux = uv.dFdx(), uy = uv.dFdy(), N = t.normalView, a = dy.cross(N), b = N.cross(dx), T1 = a.mul(ux.x).add(b.mul(uy.x)), B1 = a.mul(ux.y).add(b.mul(uy.y)), s = t.inverseSqrt(t.max(T1.dot(T1), B1.dot(B1)).max(1e-12)), m = nxy.mul(2).sub(1).mul(strength);
  return T1.mul(s).mul(m.x).add(B1.mul(s).mul(m.y)).add(N).normalize();
}
const pickBy = (cls: any, fallback: any, values: Partial<Record<Class, any>>) => Object.entries(values).reduce((acc, [k, v]) => cls.sub(CLASS[k as Class]).abs().lessThan(0.5).select(v, acc), fallback);
const f = (v: number) => t.float(v);

/** Painted, glazed, metal and baked things in the kitchen. */
export function kitchenSurface(shell: boolean, cloth = false) {
  const m = inRoom(new THREE.MeshStandardNodeMaterial()), paint = t.attribute('_paint', 'vec4'), rm = t.attribute('_rm', 'vec4'), cls = t.attribute('_cls', 'float'), p = t.positionWorld, n = t.normalWorldGeometry;
  const soft = noise(p.mul(0.11)), scale = pickBy(cls, f(0.2), { tile: f(0.02), wall: f(0.028), cabinet: f(0.22), bread: f(0.16), leaf: f(0.09), steel: f(0.5), wood: f(0.05), enamel: f(0.03) }), strength = pickBy(cls, f(0.07), { tile: f(0.09), wall: f(0.16), cabinet: f(0.06), bread: f(1.5), leaf: f(0.35), steel: f(0.05), brass: f(0.05), wood: f(0.2), enamel: f(0.03), sky: f(0) });
  const d = triplanar(cloth ? maps!.clothN : maps!.plasterN, p, n, cloth ? f(0.16) : scale, cloth ? f(1.1) : strength);
  // Toy-bright paint is pulled towards what pigments really reflect.
  const raw = paint.rgb, grey = lum(raw), real = t.mix(t.vec3(grey), raw, pickBy(cls, f(0.86), { wall: f(0.22), cabinet: f(0.62), tile: f(0.5), leaf: f(0.8), enamel: f(0.9) })).mul(pickBy(cls, f(0.8), { wall: f(0.74), tile: f(0.8), leaf: f(0.62), cabinet: f(0.72) }));
  let color = pickBy(cls, real, { steel: t.vec3(0.56, 0.55, 0.53), brass: t.vec3(0.72, 0.49, 0.2) });
  if (shell) { const w = n.abs(), v = t.texture(maps!.walnut).sample(w.y.greaterThan(0.6).select(p.xz, w.x.greaterThan(w.z).select(p.zy, p.xy)).mul(0.028)).rgb; color = pickBy(cls, color, { wood: v.mul(t.vec3(1.45, 1.3, 1.05)).mul(lum(real).mul(1.6).add(0.8)) }); }
  color = pickBy(cls, color, { bread: real.mul(d.rough.mul(1.1).add(0.35)) });
  m.colorNode = color.mul(t.mix(f(0.72), f(1), paint.a)).mul(soft.mul(pickBy(cls, f(0.1), { wall: f(0.02) })).add(0.94)); m.normalNode = d.normal.transformDirection(t.cameraViewMatrix);
  m.roughnessNode = pickBy(cls, rm.x.mul(0.8).add(0.12), { tile: f(0.13), wall: f(0.88), cabinet: f(0.36), steel: f(0.24), brass: f(0.27), enamel: f(0.14), wood: f(0.46), bread: f(0.82), leaf: f(0.46) }).add(cloth ? f(0.5) : d.rough.sub(0.55).mul(0.22)).add(soft.mul(0.1)).clamp(0.06, 1);
  m.metalnessNode = pickBy(cls, rm.y.mul(0.4), { steel: f(1), brass: f(1), sky: f(0) }); m.aoNode = paint.a.pow(0.8);
  // Windows are much brighter than the room, as in any photograph taken indoors; small lamps glow gently.
  m.emissiveNode = raw.mul(rm.w).mul(pickBy(cls, f(0.35), { sky: f(shell ? 7.5 : 0.5) })); return m;
}
/** The racing boards: oak planks laid along the road, lacquered, scuffed and darkened by tyres on the racing line. */
export function roadSurface() {
  const m = inRoom(new THREE.MeshPhysicalNodeMaterial()), uv = t.uv(), paint = t.attribute('_paint', 'vec4'), road = t.attribute('_road', 'vec2'), q = t.vec2(uv.y.mul(44.88 / 26), uv.x.mul(19.5 / 26));
  const nr = t.texture(maps!.oakN).sample(q), c = t.texture(maps!.oak).sample(q).rgb, blot = noise(t.positionWorld.mul(0.35)), streak = noise(t.vec3(uv.y.mul(9), 0, uv.x.mul(70)));
  const tyres = t.smoothstep(4.6, 0.6, road.x.abs()).mul(streak.mul(0.75).add(0.3)).clamp(), edge = t.smoothstep(8.5, 12, road.y.abs());
  const wood = c.pow(1.55).mul(t.vec3(1.02, 0.84, 0.68)); m.colorNode = t.mix(wood, wood.mul(0.42), tyres.mul(0.62)).mul(t.mix(f(1), f(0.8), edge.mul(blot))).mul(t.mix(f(0.6), f(1), paint.a));
  m.roughnessNode = nr.z.mul(0.42).add(0.15).add(blot.mul(0.13)).add(tyres.mul(0.14)).add(edge.mul(0.16)).clamp(0.12, 0.9); m.normalNode = along(q, nr.xy, 0.55); m.aoNode = paint.a; m.specularIntensity = 0.62; return m;
}
/** Stores how far each board vertex is from the racing line, and from the middle of the road. */
export function tagRoad(mesh: THREE.Mesh) {
  const a = mesh.geometry.getAttribute('position'), v = new THREE.Vector3(), out = new Float32Array(a.count * 2), o = { s: 0, lat: 0, y: 0 };
  for (let i = 0; i < a.count; i++) { v.fromBufferAttribute(a, i).applyMatrix4(mesh.matrixWorld); T.projectGlobal(v.x, v.y, v.z, o); out[i * 2] = o.lat - T.racingLine[Math.floor(o.s)]!; out[i * 2 + 1] = o.lat; } mesh.geometry.setAttribute('_road', new THREE.BufferAttribute(out, 2));
}
/** The big table: dark walnut under a worn varnish. */
export function tableSurface(ao: THREE.Texture) {
  const m = inRoom(new THREE.MeshStandardNodeMaterial()), p = t.positionWorld, q = t.vec2(p.z.div(64), p.x.div(64)), nr = t.texture(maps!.walnutN).sample(q), c = t.texture(maps!.walnut).sample(q).rgb, a = t.texture(ao, t.vec2(p.x.add(249).div(292), p.z.add(105).div(210).oneMinus())).r, smear = noise(p.mul(0.06));
  m.colorNode = c.mul(t.vec3(1.25, 1.2, 1.15)).mul(t.mix(f(0.5), f(1), a)); m.roughnessNode = nr.z.mul(0.5).add(0.08).add(smear.mul(0.14)); m.normalNode = along(q, nr.xy, 0.5); m.aoNode = a; return m;
}
/** Kart bodywork: moulded paint under clear lacquer, chrome, and dusty rubber, told apart by the original material values. */
export function kartSurface() {
  const m = inRoom(new THREE.MeshPhysicalNodeMaterial()), paint = t.attribute('_paint', 'vec4'), rm = t.attribute('_rm', 'vec4'), p = t.positionLocal, metal = t.step(0.5, rm.y), dark = t.step(paint.x.add(paint.y).add(paint.z), 0.09), coat = t.step(0.2, rm.z);
  const d = triplanar(maps!.plasterN, p, t.normalLocal, f(0.55), t.mix(f(0.05), f(0.5), dark).mul(metal.oneMinus())), dust = noise(p.mul(2.2)), grey = lum(paint.rgb);
  const base = t.mix(t.vec3(grey), paint.rgb, 0.92).mul(0.84); m.colorNode = t.mix(base, t.vec3(0.013, 0.0125, 0.0125).add(dust.mul(0.014)), dark).mul(t.mix(f(0.62), f(1), paint.a));
  m.roughnessNode = t.mix(t.mix(t.mix(f(0.42), f(0.34), coat), f(0.78), dark), f(0.2), metal).add(d.rough.sub(0.55).mul(0.25)).add(dust.mul(0.07)).clamp(0.08, 1); m.metalnessNode = metal; m.normalNode = t.transformNormalToView(d.normal);
  m.specularIntensityNode = t.mix(f(1), f(0.35), dark); m.clearcoatNode = coat.mul(t.float(1).sub(dark)); m.clearcoatRoughnessNode = dust.mul(0.09).add(0.05); m.aoNode = paint.a; m.emissiveNode = paint.rgb.mul(rm.w).mul(1.2); return m;
}
/** Plain coloured parts the game adds itself: guards, ramps, items. */
export function solidSurface(o: { color?: number; rough?: number; glow?: number; vertex?: boolean } = {}) {
  const m = inRoom(new THREE.MeshStandardNodeMaterial()), d = triplanar(maps!.plasterN, t.positionWorld, t.normalWorldGeometry.mul(t.faceDirection), f(0.2), f(0.06)); if (o.color !== undefined) m.color.set(o.color); const base = o.vertex ? t.vertexColor().rgb : t.materialColor; m.colorNode = t.mix(t.vec3(lum(base)), base, 0.86).mul(0.8);
  m.roughnessNode = f(o.rough ?? 0.38).add(d.rough.sub(0.55).mul(0.3)).clamp(0.08, 1); m.normalNode = d.normal.transformDirection(t.cameraViewMatrix); if (o.glow) m.emissiveNode = base.mul(o.glow); m.side = THREE.DoubleSide; return m;
}
