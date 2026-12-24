import * as THREE from 'three/webgpu';
import { attribute, color, mix, positionWorld, texture, uniform, vec2, float, normalWorld } from 'three/tsl';

/** Shared material for every asset whose original materials were baked into vertex attributes. */
export function paintMaterial(o: { clearcoat?: boolean; env?: number; /** Scenery: no mirror-sharp glints or tiny lamps, which flash on and off as the camera moves. */ calm?: boolean } = {}) {
  const m = o.clearcoat ? new THREE.MeshPhysicalNodeMaterial() : new THREE.MeshStandardNodeMaterial();
  const paint = attribute<'vec4'>('_paint', 'vec4'), rm = attribute<'vec4'>('_rm', 'vec4');
  // A little of the baked occlusion also reaches direct light, which grounds props outside the shadow box.
  m.colorNode = paint.rgb.mul(mix(float(0.62), float(1), paint.a));
  m.roughnessNode = rm.x.max(o.calm ? 0.62 : 0.3); m.metalnessNode = o.calm ? rm.y.mul(0.35) : rm.y; m.aoNode = paint.a;
  m.emissiveNode = paint.rgb.mul(rm.w).mul(o.calm ? 0.22 : 1.4);
  if (o.clearcoat) { (m as THREE.MeshPhysicalNodeMaterial).clearcoatNode = rm.z; (m as THREE.MeshPhysicalNodeMaterial).clearcoatRoughness = 0.26; }
  m.envMapIntensity = o.env ?? 1;
  m.side = THREE.FrontSide;
  return m;
}
/** Maple keeps its texture; the tint follows the reference viewer, which cools the red out of it. */
export function mapleMaterial(map: THREE.Texture, tableAo?: THREE.Texture) {
  const m = new THREE.MeshStandardNodeMaterial();
  map.anisotropy = 8; map.wrapS = map.wrapT = THREE.RepeatWrapping;
  const wood = texture(map).rgb.mul(color(new THREE.Color().setRGB(0.62, 0.74, 0.8)));
  m.roughness = 0.62; m.metalness = 0;
  if (tableAo) {
    const uv = vec2(positionWorld.x.add(249).div(292), positionWorld.z.add(105).div(210).oneMinus());
    const ao = texture(tableAo, uv).r; m.colorNode = wood.mul(mix(float(0.42), float(1), ao)); m.aoNode = ao;
  } else { const paint = attribute<'vec4'>('_paint', 'vec4'); m.colorNode = wood.mul(mix(float(0.62), float(1), paint.a)); m.aoNode = paint.a; }
  return m;
}
/** The ceiling faces away from every light, so it carries its own bounce instead of going black. */
export function plasterMaterial(map: THREE.Texture) {
  const m = new THREE.MeshStandardNodeMaterial(); map.wrapS = map.wrapT = THREE.RepeatWrapping;
  const t = texture(map).rgb; m.colorNode = t; m.roughness = 0.95; m.emissiveNode = t.mul(color(0xffe2bd)).mul(0.34); return m;
}
export const time = uniform(0);
export const upFacing = normalWorld.y;
