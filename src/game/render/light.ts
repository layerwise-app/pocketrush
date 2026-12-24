import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';
import room from './room-light.json';

// biome-ignore lint: TSL's published types lag behind its runtime for composed nodes.
export const t = TSL as any;
export const ROOM = room;
export const SUN = new THREE.Vector3(...(room.sun.dir as [number, number, number])).normalize();
/** Where the room's reflection is captured: above the crossing, clear of the bridge. */
export const EYE = new THREE.Vector3(-105, 24, 10);
const N = room.res[0]! * room.res[1]! * room.res[2]!;
const volume = () => { const x = new THREE.Data3DTexture(new Uint16Array([14336, 0, 0, 0]), 1, 1, 1); x.type = THREE.HalfFloatType; x.format = THREE.RGBAFormat; x.minFilter = x.magFilter = THREE.LinearFilter; x.wrapS = x.wrapT = x.wrapR = THREE.ClampToEdgeWrapping; x.needsUpdate = true; return x; };
const nodes = [volume(), volume(), volume()].map((v) => t.texture3D(v));
const min = t.vec3(...room.min), size = t.vec3(...room.max.map((v, i) => v - room.min[i]!));
/** Loads the path-traced probe grid (scripts/assets/light.mjs). */
export async function loadRoomLight() {
  const r = await fetch('/light/room.bin'); if (!r.ok) throw new Error(`Could not load the room light (${r.status})`); const all = new Uint16Array(await r.arrayBuffer());
  nodes.forEach((n, i) => { const v = volume(); v.image = { data: all.subarray(i * N * 4, (i + 1) * N * 4), width: room.res[0]!, height: room.res[1]!, depth: room.res[2]! }; v.needsUpdate = true; n.value = v; });
  // Brightness where the room was captured, looked up once here instead of for every pixel.
  const c = room.res.map((r, i) => Math.round(((EYE.getComponent(i) - room.min[i]!) / (room.max[i]! - room.min[i]!)) * r - 0.5)), k = (c[2]! * room.res[1]! + c[1]!) * room.res[0]! + c[0]!, at = (i: number) => THREE.DataUtils.fromHalfFloat(all[(i * N + k) * 4]!);
  eyeLum.value = Math.max(0.05, at(0) * 0.2126 + at(1) * 0.7152 + at(2) * 0.0722);
}
const probe = (p: any) => { const q = p.sub(min).div(size); return nodes.map((n) => n.sample(q)); };
/** Diffuse irradiance of everything except direct sun, for a surface at p facing n. */
export const irradiance = (p: any, n: any) => { const c = probe(p.add(n.mul(3.2))); return t.vec3(...c.map((s: any) => t.max(s.x.mul(0.12), s.x.add(t.dot(s.yzw, n).mul(2))))).mul(Math.PI); };
const mean = (p: any) => { const c = probe(p); return t.vec3(c[0].x, c[1].x, c[2].x); };
const lum = (c: any) => t.dot(c, t.vec3(0.2126, 0.7152, 0.0722));

/** The captured room, prefiltered. Starts as a neutral studio until the capture is taken. */
export const roomEnv = { node: null as any, set(tex: THREE.Texture) { if (this.node) this.node.value = tex; else this.node = t.pmremTexture(tex); } };
const eye = t.vec3(EYE.x, EYE.y, EYE.z), eyeLum = t.uniform(1);
/** Reflections of the real room, corrected for where the surface stands in it and dimmed where the baked light is dim. */
class RoomReflection extends THREE.LightingNode {
  override setup(builder: any): any {
    const seen = (normal: any, rough: any) => {
      const view = t.positionViewDirection.negate().reflect(normal).toVar(), r = view.mix ? t.mix(view, normal, rough.mul(rough)).normalize().transformDirection(t.cameraWorldMatrix).toVar() : view;
      // Box projection: aim at the wall the ray really reaches.
      const p = t.positionWorld, a = min.sub(p).div(r), b = min.add(size).sub(p).div(r), far = t.max(a, b), d = t.min(t.min(far.x, far.y), far.z), dir = p.add(r.mul(d)).sub(eye);
      return roomEnv.node.context({ getUV: () => dir, getTextureLevel: () => rough });
    };
    const local = t.clamp(lum(mean(t.positionWorld.add(t.normalWorldGeometry.mul(3)))).div(eyeLum), 0.06, 1.5);
    builder.context.radiance.addAssign(t.isolate(seen(t.normalView, t.roughness)).mul(local));
    const coat = builder.context.lightingModel.clearcoatRadiance; if (coat) coat.addAssign(t.isolate(seen(t.clearcoatNormalView, t.clearcoatRoughness)).mul(local));
  }
}
/** Gives any standard or physical material the room's bounced light and reflections instead of flat ambient. */
export function inRoom<M extends THREE.MeshStandardNodeMaterial>(m: M): M {
  m.lightMapNode = irradiance(t.positionWorld, t.normalWorld); (m as any).setupEnvironment = () => new (RoomReflection as any)(); return m;
}
