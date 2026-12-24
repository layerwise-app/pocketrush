import * as THREE from 'three/webgpu';
import { attribute, cameraProjectionMatrix, cameraViewMatrix, float, fract, fwidth, uniform, instanceIndex, mix, mx_noise_float, positionGeometry, positionLocal, sin, smoothstep, uv, vec2, vec3, vec4, screenUV, viewportSharedTexture, positionView, normalView, abs, pow } from 'three/tsl';
import { time } from './materials';
import { inRoom } from './light';
import { solidSurface } from './surface';
import * as T from '../sim/track';

const inst = (g: THREE.InstancedBufferGeometry, name: string, n: number, size: number) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; };

/** Pooled billboard particles; stretched along velocity for sparks. */
export class Particles {
  mesh: THREE.Mesh; private pos; private col; private vel; private g: THREE.InstancedBufferGeometry; private head = 0; private n: number;
  private p: Float32Array; private live = 0;
  constructor(max: number, additive: boolean) {
    this.n = max; this.p = new Float32Array(max * 12); // xyz vxyz life ttl size gravity drag grow
    const g = (this.g = new THREE.InstancedBufferGeometry()), q = new THREE.PlaneGeometry(1, 1); g.index = q.index; g.setAttribute('position', q.attributes.position!); g.setAttribute('uv', q.attributes.uv!); g.setAttribute('normal', q.attributes.normal!);
    this.pos = inst(g, 'aPos', max, 4); this.col = inst(g, 'aCol', max, 4); this.vel = inst(g, 'aVel', max, 4);
    const m = new THREE.MeshBasicNodeMaterial(); m.transparent = true; m.depthWrite = false; m.fog = false; if (additive) m.blending = THREE.AdditiveBlending;
    const a = attribute<'vec4'>('aPos', 'vec4'), v = attribute<'vec4'>('aVel', 'vec4'), c = attribute<'vec4'>('aCol', 'vec4');
    const view = cameraViewMatrix.mul(vec4(a.xyz, 1)), vv = cameraViewMatrix.mul(vec4(v.xyz, 0)).xy, len = vv.length().max(0.0001), dir = mix(vec2(0, 1), vv.div(len), smoothstep(0.02, 0.2, len));
    const corner = positionLocal.xy, side = vec2(dir.y, dir.x.negate());
    const off = side.mul(corner.x).mul(a.w).add(dir.mul(corner.y).mul(a.w.add(len.mul(v.w))));
    m.vertexNode = cameraProjectionMatrix.mul(vec4(view.xy.add(off), view.z, 1));
    const d = uv().sub(0.5).length().mul(2), soft = additive ? float(1).sub(d).max(0).pow(1.5) : smoothstep(1, 0.35, d);
    // Hot centre, coloured edge: reads as a spark rather than a grain.
    m.colorNode = additive ? mix(c.rgb, c.rgb.add(0.9), float(1).sub(d.mul(2)).max(0)).mul(1.6) : c.rgb; m.opacityNode = c.a.mul(soft);
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = additive ? 6 : 5; g.instanceCount = 0;
  }
  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, ttl: number, size: number, color: readonly [number, number, number], alpha = 1, o: { gravity?: number; drag?: number; grow?: number; stretch?: number } = {}) {
    const i = this.head; this.head = (i + 1) % this.n; const k = i * 12, p = this.p;
    p[k] = x; p[k + 1] = y; p[k + 2] = z; p[k + 3] = vx; p[k + 4] = vy; p[k + 5] = vz; p[k + 6] = ttl; p[k + 7] = ttl; p[k + 8] = size; p[k + 9] = o.gravity ?? 0; p[k + 10] = o.drag ?? 0; p[k + 11] = o.grow ?? 0;
    this.col.setXYZW(i, color[0], color[1], color[2], alpha); this.vel.setW(i, o.stretch ?? 0); this.alpha[i] = alpha; this.live = Math.max(this.live, i + 1);
  }
  private alpha: Record<number, number> = {};
  update(dt: number) {
    const p = this.p; let any = false;
    for (let i = 0; i < this.live; i++) {
      const k = i * 12; if (p[k + 6]! <= 0) { this.pos.setW(i, 0); continue; }
      any = true; p[k + 6]! -= dt; const f = Math.max(0, p[k + 6]! / p[k + 7]!), d = Math.exp(-p[k + 10]! * dt);
      p[k + 4]! -= p[k + 9]! * dt; p[k + 3]! *= d; p[k + 4]! *= d; p[k + 5]! *= d; p[k]! += p[k + 3]! * dt; p[k + 1]! += p[k + 4]! * dt; p[k + 2]! += p[k + 5]! * dt;
      this.pos.setXYZW(i, p[k]!, p[k + 1]!, p[k + 2]!, f > 0 ? p[k + 8]! * (1 + p[k + 11]! * (1 - f)) : 0); this.vel.setXYZ(i, p[k + 3]!, p[k + 4]!, p[k + 5]!); this.col.setW(i, this.alpha[i]! * Math.min(1, f * 1.7));
    }
    this.g.instanceCount = any ? this.live : 0; this.mesh.visible = any; if (any) { this.pos.needsUpdate = this.col.needsUpdate = this.vel.needsUpdate = true; }
  }
}

/** Layered exhaust plumes: a bright core inside a translucent, flickering outer flame. One draw per layer for every kart. */
export class Flames {
  group = new THREE.Group(); private a; private b; private c; private geos: THREE.InstancedBufferGeometry[] = []; private n = 0;
  constructor(readonly max: number, heat: boolean) {
    const cone = new THREE.CylinderGeometry(0.02, 1, 1, 14, 10, true); cone.translate(0, 0.5, 0);
    const make = (layer: 0 | 1 | 2) => {
      const g = new THREE.InstancedBufferGeometry(); g.index = cone.index; for (const n of ['position', 'normal', 'uv']) g.setAttribute(n, cone.attributes[n]!); if (this.geos[0]) for (const n of ['fA', 'fB', 'fC']) g.setAttribute(n, this.geos[0].getAttribute(n)); this.geos.push(g); return g;
    };
    const g0 = make(0); this.a = inst(g0, 'fA', max, 4); this.b = inst(g0, 'fB', max, 4); this.c = inst(g0, 'fC', max, 4);
    const layer = (g: THREE.InstancedBufferGeometry, core: boolean, haze = false) => {
      const m = new THREE.MeshBasicNodeMaterial(); m.transparent = true; m.depthWrite = false; m.fog = false; m.side = THREE.DoubleSide; if (core) m.blending = THREE.AdditiveBlending;
      const A = attribute<'vec4'>('fA', 'vec4'), B = attribute<'vec4'>('fB', 'vec4'), C = attribute<'vec4'>('fC', 'vec4'); // pos+radius, dir+length, power boost hue phase
      const h = positionGeometry.y, dir = B.xyz, up = vec3(0, 1, 0), s = dir.cross(up).normalize(), t = s.cross(dir);
      const wob = mx_noise_float(vec3(h.mul(2.6).sub(time.mul(11)), C.w.mul(7), time.mul(3))).mul(h).mul(core ? 0.22 : 0.5);
      const belly = haze ? float(1.9).add(h.mul(1.4)) : (core ? float(0.78) : float(1.55).add(sin(h.mul(3.1)).mul(0.5)));
      const r = A.w.mul(belly).mul(positionGeometry.xz.length().mul(haze ? 0.6 : 1).add(haze ? 0.4 : 0)), n = positionGeometry.xz.normalize();
      const len = B.w.mul(core ? 0.55 : haze ? 1.5 : 1).mul(float(1).add(sin(time.mul(47).add(C.w.mul(9))).mul(0.09)));
      m.positionNode = A.xyz.add(dir.mul(h).mul(len)).add(s.mul(n.x.mul(r).add(wob.mul(A.w)))).add(t.mul(n.y.mul(r).add(wob.mul(A.w))));
      const nz = mx_noise_float(vec3(uv().x.mul(6), h.mul(4).sub(time.mul(9)), C.w.add(time))).mul(0.5).add(0.5);
      if (haze) {
        const o = vec2(mx_noise_float(vec3(positionView.xy.mul(5), time.mul(5))), mx_noise_float(vec3(positionView.yx.mul(5), time.mul(6)))).mul(0.0045).mul(C.y);
        m.colorNode = viewportSharedTexture(screenUV.add(o)).rgb; m.opacityNode = smoothstep(1, 0.4, h).mul(C.y).mul(0.85);
      } else {
        const hot = mix(vec3(1, 0.3, 0.03), vec3(0.06, 0.42, 1), smoothstep(0.5, 1.5, C.z)), hue = mix(hot, vec3(1, 0.25, 0.72), smoothstep(2.2, 3, C.z));
        m.colorNode = core ? mix(vec3(1, 0.93, 0.78), hue, h.mul(0.8)).mul(C.y.mul(1.4).add(1.2)) : hue.mul(C.y.mul(0.7).add(0.95)).mul(nz.mul(0.7).add(0.65));
        const face = core ? float(1) : pow(abs(normalView.z), 0.6).mul(0.6).add(0.4);
        m.opacityNode = smoothstep(1, core ? 0.2 : 0.05, h).mul(C.x).mul(core ? 0.9 : 0.82).mul(face).mul(core ? 1 : smoothstep(0.12, 0.6, nz.add(float(1).sub(h).mul(0.5))));
      }
      const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = haze ? 3 : core ? 8 : 7; this.group.add(mesh);
    };
    layer(g0, false); layer(make(1), true); if (heat) layer(make(2), false, true);
  }
  begin() { this.n = 0; }
  add(p: THREE.Vector3, d: THREE.Vector3, radius: number, length: number, power: number, boost: number, hue: number, phase: number) {
    if (this.n >= this.max || power < 0.02) return; const i = this.n++; this.a.setXYZW(i, p.x, p.y, p.z, radius); this.b.setXYZW(i, d.x, d.y, d.z, length); this.c.setXYZW(i, power, boost, hue, phase);
  }
  end() { for (const g of this.geos) g.instanceCount = this.n; this.group.visible = this.n > 0; this.a.needsUpdate = this.b.needsUpdate = this.c.needsUpdate = true; }
}

/** Ring buffer of skid quads shared by every kart. */
export class Skids {
  mesh: THREE.Mesh; private pos; private age; private head = 0; private last = new Map<number, Float32Array>();
  constructor(readonly max = 1400) {
    const g = new THREE.BufferGeometry(); this.pos = new THREE.BufferAttribute(new Float32Array(max * 12), 3).setUsage(THREE.DynamicDrawUsage); this.age = new THREE.BufferAttribute(new Float32Array(max * 8), 2).setUsage(THREE.DynamicDrawUsage);
    const idx = new Uint32Array(max * 6); for (let i = 0; i < max; i++) idx.set([0, 1, 2, 1, 3, 2].map((k) => k + i * 4), i * 6); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.setAttribute('position', this.pos); g.setAttribute('skid', this.age);
    const m = new THREE.MeshBasicNodeMaterial(); m.transparent = true; m.depthWrite = false; m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2; m.side = THREE.DoubleSide;
    const a = attribute<'vec2'>('skid', 'vec2'); m.colorNode = vec3(0.09, 0.045, 0.03); m.opacityNode = a.y.mul(smoothstep(9, 4, time.sub(a.x))); this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 1;
  }
  lift(key: number) { this.last.delete(key); }
  add(key: number, x: number, y: number, z: number, sx: number, sz: number, strength: number, now: number) {
    const w = 0.15, c = new Float32Array([x - sx * w, y + 0.022, z - sz * w, x + sx * w, y + 0.022, z + sz * w]), l = this.last.get(key);
    if (l && Math.hypot(l[0]! - c[0]!, l[2]! - c[2]!) < 0.28) return; this.last.set(key, c); if (!l || Math.hypot(l[0]! - c[0]!, l[2]! - c[2]!) > 3) return;
    const i = this.head; this.head = (i + 1) % this.max; (this.pos.array as Float32Array).set(l, i * 12); (this.pos.array as Float32Array).set(c, i * 12 + 6); for (let k = 0; k < 4; k++) this.age.setXY(i * 4 + k, now, strength);
    this.pos.addUpdateRange(i * 12, 12); this.age.addUpdateRange(i * 8, 8); this.pos.needsUpdate = this.age.needsUpdate = true;
  }
}
/** Soft contact patches under each kart, projected onto the deck. */
export class Blobs {
  mesh: THREE.InstancedMesh; private m = new THREE.Matrix4(); private q = new THREE.Quaternion();
  constructor(n: number) {
    const m = new THREE.MeshBasicNodeMaterial(); m.transparent = true; m.depthWrite = false; m.polygonOffset = true; m.polygonOffsetFactor = -3; m.polygonOffsetUnits = -3;
    m.colorNode = vec3(0.07, 0.025, 0.02); const d = uv().sub(0.5).mul(2); m.opacityNode = smoothstep(1, 0.1, d.length()).mul(0.62).mul(attribute<'float'>('fade', 'float'));
    const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2); g.setAttribute('fade', new THREE.InstancedBufferAttribute(new Float32Array(n), 1)); this.mesh = new THREE.InstancedMesh(g, m, n); this.mesh.frustumCulled = false; this.mesh.renderOrder = 2; this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }
  set(i: number, pos: THREE.Vector3, q: THREE.Quaternion, h: number, on: boolean) {
    const s = on ? 1 + h * 0.25 : 0; this.m.compose(pos, this.q.copy(q), new THREE.Vector3(3 * s, 1, 3.6 * s)); this.mesh.setMatrixAt(i, this.m); this.mesh.instanceMatrix.needsUpdate = true; const f = this.mesh.geometry.getAttribute('fade') as THREE.InstancedBufferAttribute; f.setX(i, Math.max(0, 1 - h / 3.5)); f.needsUpdate = true;
  }
}
/** Strips laid on the deck from route samples, so they follow every bank and crest. */
function ribbon(parts: { s: number; len: number; lat: number; half: number; steps: number; lift: number | ((s: number) => number) }[]) {
  const pos: number[] = [], tex: number[] = [], idx: number[] = [], p = { x: 0, y: 0, z: 0 };
  for (const r of parts) for (let i = 0; i <= r.steps; i++) {
    const n = pos.length / 3; for (const k of [-1, 1]) { const s = r.s + (r.len * i) / r.steps; T.pointAt(s, r.lat + k * r.half, typeof r.lift === 'number' ? r.lift : r.lift(s), p); pos.push(p.x, p.y, p.z); tex.push((k + 1) / 2, i / r.steps); }
    if (i < r.steps) idx.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(tex, 2)); g.setIndex(idx); return g;
}
const decal = () => { const m = inRoom(new THREE.MeshStandardNodeMaterial()); m.roughness = 0.4; m.transparent = true; m.depthWrite = false; m.side = THREE.DoubleSide; m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2; return m; };
/** Lane dashes and board joints. The grain runs along the road, so without these nothing on it shows speed. */
export function roadMarks() {
  const g = new THREE.Group(), dash = [], joint = [], boards = 6, w = (T.HALF_WIDTH * 2 - 3) / boards;
  for (let s = 0; s < T.N; s += 15) for (const lat of [-4, 4]) dash.push({ s, len: 6, lat, half: 0.14, steps: 3, lift: 0.04 });
  for (let s = 0; s < T.N; s += 12) for (let b = 0; b < boards; b++) if ((s / 12 + b * 2) % 3 === 0) joint.push({ s: s + (b % 2) * 5, len: 0.26, lat: (b + 0.5) * w - (T.HALF_WIDTH - 1.5), half: w / 2, steps: 1, lift: 0.035 });
  const a = decal(), worn = mx_noise_float(positionLocal.mul(1.7)).mul(0.5).add(0.5); a.colorNode = vec3(0.78, 0.72, 0.6); a.opacityNode = smoothstep(0.2, 0.5, worn).mul(0.8); void joint;
  for (const [parts, m] of [[dash, a]] as const) { const mesh = new THREE.Mesh(ribbon(parts), m); mesh.renderOrder = 0; g.add(mesh); } return g;
}
/** Chevron panels that run in the driving direction. Far away the pattern settles to its average colour instead of shimmering. */
function chevrons(rows: number) {
  const m = decal(), x = abs(uv().x.sub(0.5)).mul(2), y = uv().y, phase = y.mul(rows).add(x.mul(1.1)), f = fract(phase.sub(time.mul(1.3))), far = smoothstep(0.12, 0.4, fwidth(phase));
  const chevron = mix(smoothstep(0.36, 0.44, f).mul(smoothstep(1, 0.93, f)), float(0.55), far).mul(smoothstep(0.86, 0.8, x)), edge = smoothstep(0.88, 0.92, x).add(smoothstep(0.035, 0.02, y)).add(smoothstep(0.965, 0.98, y)).min(1);
  const hot = mix(vec3(1, 0.13, 0), vec3(1.05, 0.62, 0), mix(smoothstep(0.35, 1, f), float(0.5), far)); // Rows of small lights under a dark glossy cover; from a distance they merge into solid strips.
  const lamps = vec2(uv().x.mul(46), y.mul(rows * 26)), dot = smoothstep(0.52, 0.2, fract(lamps).sub(0.5).length()).mul(1.5).add(0.12), lit = mix(dot, float(0.62), smoothstep(0.15, 0.5, fwidth(lamps.y).max(fwidth(lamps.x))));
  m.emissiveNode = hot.mul(chevron).mul(2.6).add(vec3(0.02, 0.5, 1).mul(edge).mul(1.8)).mul(lit); m.colorNode = vec3(0.014, 0.014, 0.018); m.roughness = 0.2; return m;
}
export function boostPads() {
  const mesh = new THREE.Mesh(ribbon(T.PADS.map((p) => ({ s: p.s, len: T.PAD_LENGTH, lat: p.lat, half: T.PAD_HALF, steps: 10, lift: 0.05 }))), chevrons(3)); mesh.renderOrder = 1; return mesh;
}
const solidMesh = (pos: number[], col: number[]) => {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, solidSurface({ vertex: true })); mesh.castShadow = mesh.receiveShadow = true; return mesh;
};
type P3 = [number, number, number];
const quad = (pos: number[], col: number[], c: THREE.Color, a: P3, b: P3, d: P3, e: P3) => { pos.push(...a, ...b, ...d, ...a, ...d, ...e); for (let i = 0; i < 6; i++) col.push(c.r, c.g, c.b); };
const onRoad = (s: number, lat: number, h: number): P3 => { const p = { x: 0, y: 0, z: 0 }; T.pointAt(s, lat, h, p); return [p.x, p.y, p.z]; };
/** Jump ramps: a boosting chevron face on a striped toy block. */
export function jumpRamps() {
  const g = new THREE.Group(), pos: number[] = [], col: number[] = [], red = new THREE.Color(0xf13949), cream = new THREE.Color(0xfff2d8), n = 10;
  for (const r of T.RAMPS) {
    const at = (i: number) => r.s + (r.len * i) / n, h = (i: number) => T.rampHeight(r, at(i)) + 0.03;
    for (let i = 0; i < n; i++) for (const k of [-1, 1]) quad(pos, col, i % 2 ? cream : red, onRoad(at(i), r.lat + k * r.half, 0), onRoad(at(i + 1), r.lat + k * r.half, 0), onRoad(at(i + 1), r.lat + k * r.half, h(i + 1)), onRoad(at(i), r.lat + k * r.half, h(i)));
    for (let i = 0; i < 6; i++) { const a = r.lat - r.half + (i * r.half) / 3, b = a + r.half / 3, e = r.s + r.len; quad(pos, col, i % 2 ? cream : red, onRoad(e, a, 0), onRoad(e, b, 0), onRoad(e, b, r.h + 0.03), onRoad(e, a, r.h + 0.03)); }
  }
  const face = chevrons(4); face.transparent = false; face.depthWrite = true; const top = new THREE.Mesh(ribbon(T.RAMPS.map((r) => ({ s: r.s, len: r.len, lat: r.lat, half: r.half, steps: 12, lift: (s: number) => T.rampHeight(r, s) + 0.05 }))), face);
  g.add(solidMesh(pos, col), top); return g;
}
/** Guards for the edges the original art leaves open, from the same cross-sections (Wide/breakfast.py). */
export function addedGuards() {
  const g = new THREE.Group(); let pos: number[] = [], col: number[] = []; const C = (h: number) => new THREE.Color(h);
  const beams: [THREE.Color, [number, number][]][] = [
    [C(0x127c82), [[0.06, 0.26], [0, 0.34], [0, 1.13], [0.07, 1.2], [0.42, 1.2], [0.42, 0.26]]], [C(0xfff2d8), [[0.035, 1.14], [0, 1.26], [0.07, 1.33], [0.4, 1.33], [0.47, 1.25], [0.42, 1.14]]], [C(0xffa91a), [[-0.022, 0.38], [-0.022, 0.51], [0.44, 0.51], [0.44, 0.38]]]
  ];
  const box = (s: number, side: number, x: number, y: number, w: number, len: number, h: number, c: THREE.Color) => {
    const a = s - len / 2 / T.STEP, b = s + len / 2 / T.STEP, l0 = side * (x - w / 2), l1 = side * (x + w / 2), y0 = y - h / 2, y1 = y + h / 2;
    quad(pos, col, c, onRoad(a, l0, y0), onRoad(b, l0, y0), onRoad(b, l0, y1), onRoad(a, l0, y1)); quad(pos, col, c, onRoad(a, l1, y0), onRoad(b, l1, y0), onRoad(b, l1, y1), onRoad(a, l1, y1)); quad(pos, col, c, onRoad(a, l0, y1), onRoad(b, l0, y1), onRoad(b, l1, y1), onRoad(a, l1, y1));
    for (const s1 of [a, b]) quad(pos, col, c, onRoad(s1, l0, y0), onRoad(s1, l1, y0), onRoad(s1, l1, y1), onRoad(s1, l0, y1));
  };
  for (const r of T.ADDED_RAILS) {
    for (let s = r.start; s < r.end; s += 4) { const e = Math.min(r.end, s + 4); if (pos.length > 60000) { g.add(solidMesh(pos, col)); pos = []; col = []; } for (const [c, ring] of beams) ring.forEach(([x, y], i) => { const [x2, y2] = ring[(i + 1) % ring.length]!, a = r.side * (T.RAIL_FACE + x), b = r.side * (T.RAIL_FACE + x2); quad(pos, col, c, onRoad(s, a, y), onRoad(s, b, y2), onRoad(e, b, y2), onRoad(e, a, y)); }); }
    for (let s = r.start + 4; s < r.end - 1; s += 8) { box(s, r.side, 12.81, 0.69, 0.4, 0.32, 1.44, C(0xfff2d8)); box(s, r.side, 12.46, 0.87, 0.065, 0.58, 0.21, C(0xffbe05)); }
  }
  g.add(solidMesh(pos, col)); return g; // in lengths, so the ones out of view are skipped
}
/** Air streaks around the lens. They live in camera space and converge on the horizon. */
export class SpeedLines {
  mesh: THREE.InstancedMesh; private z: Float32Array; private a: Float32Array; private r: Float32Array; private m = new THREE.Matrix4(); private fade = uniform(0);
  constructor(readonly n = 54) {
    const m = new THREE.MeshBasicNodeMaterial(); m.transparent = true; m.depthWrite = false; m.fog = false; m.blending = THREE.AdditiveBlending; m.colorNode = vec3(1, 0.97, 0.9); m.opacityNode = this.fade.mul(smoothstep(-0.5, 0.35, positionGeometry.z)).mul(0.5);
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.022, 0.022, 1), m, n); this.mesh.frustumCulled = false; this.mesh.renderOrder = 9; this.mesh.visible = false; this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.z = new Float32Array(n).map(() => Math.random() * 46); this.a = new Float32Array(n).map(() => Math.random() * Math.PI * 2); this.r = new Float32Array(n).map(() => 3 + Math.random() * 4.5);
  }
  update(cam: THREE.Camera, speed: number, amount: number, dt: number) {
    this.fade.value = amount; this.mesh.visible = amount > 0.02; if (!this.mesh.visible) return; this.mesh.position.copy(cam.position); this.mesh.quaternion.copy(cam.quaternion);
    for (let i = 0; i < this.n; i++) { this.z[i]! -= speed * 1.5 * dt; if (this.z[i]! < 1) { this.z[i]! += 45; this.a[i] = Math.random() * Math.PI * 2; this.r[i] = 3 + Math.random() * 4.5; } this.m.makeScale(1, 1, 2 + speed * 0.075); this.m.setPosition(Math.cos(this.a[i]!) * this.r[i]! * 1.5, Math.sin(this.a[i]!) * this.r[i]!, -this.z[i]!); this.mesh.setMatrixAt(i, this.m); } this.mesh.instanceMatrix.needsUpdate = true;
  }
}
void instanceIndex;
