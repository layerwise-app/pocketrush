import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { classify, kartSurface, kitchenSurface, roadSurface, tableSurface, tagRoad } from './surface';
import { inRoom, t } from './light';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
/** Streams a file with byte progress. The browser's HTTP cache keeps it locally and revalidates by ETag, so updated art is never stale. */
export async function fetchAsset(url: string, onBytes?: (n: number) => void): Promise<ArrayBuffer> {
  const res = await fetch(url); if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  if (!res.body || !onBytes) { const b = await res.arrayBuffer(); onBytes?.(b.byteLength); return b; }
  const reader = res.body.getReader(), parts: Uint8Array[] = []; let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); n += value.length; onBytes(value.length); }
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out.buffer;
}
export type KartName = 'Nori' | 'Mochi' | 'Poko' | 'Tora' | 'Mint' | 'Bobo' | 'Choco' | 'Kuma';
export const CAST: { name: KartName; animal: string; tint: string; color: number }[] = [
  { name: 'Nori', animal: 'Cat', tint: '#40dcc8', color: 0x40dcc8 }, { name: 'Mochi', animal: 'Rabbit', tint: '#ff8a9c', color: 0xff8a9c }, { name: 'Poko', animal: 'Fox', tint: '#4b6bff', color: 0x4b6bff }, { name: 'Tora', animal: 'Tiger', tint: '#ff5a4d', color: 0xff5a4d },
  { name: 'Mint', animal: 'Frog', tint: '#6fd63a', color: 0x6fd63a }, { name: 'Bobo', animal: 'Pig', tint: '#a86bff', color: 0xa86bff }, { name: 'Choco', animal: 'Cow', tint: '#f4e6cf', color: 0xf4e6cf }, { name: 'Kuma', animal: 'Bear', tint: '#ff9d3c', color: 0xff9d3c }
];
/** Exhaust sockets in model space (before the 0.76 scale), authored from each kart's real outlets. dir: 0 = straight back, 1 = up. */
export const SOCKETS: Record<KartName, { p: [number, number, number]; up: number; r: number }[]> = {
  Nori: [{ p: [-0.42, 0.42, -1.7], up: 0.1, r: 0.15 }, { p: [0.42, 0.42, -1.7], up: 0.1, r: 0.15 }],
  Mochi: [{ p: [-0.56, 0.56, -1.68], up: 0.05, r: 0.12 }, { p: [0.56, 0.56, -1.68], up: 0.05, r: 0.12 }],
  Poko: [{ p: [-0.5, 0.36, -1.7], up: 0.08, r: 0.14 }, { p: [0.5, 0.36, -1.7], up: 0.08, r: 0.14 }],
  Tora: [{ p: [-0.27, 0.52, -1.91], up: 0.05, r: 0.17 }, { p: [0.27, 0.52, -1.91], up: 0.05, r: 0.17 }],
  Mint: [{ p: [0, 1.19, -1.7], up: 0.05, r: 0.27 }],
  Bobo: [{ p: [-0.32, 0.72, -1.93], up: 0.05, r: 0.17 }, { p: [0.32, 0.72, -1.93], up: 0.05, r: 0.17 }],
  Choco: [{ p: [0, 1.96, -1.84], up: 0.12, r: 0.13 }],
  Kuma: [{ p: [-0.8, 2.06, -1.27], up: 0.8, r: 0.13 }, { p: [0.8, 2.06, -1.27], up: 0.8, r: 0.13 }]
};
const parse = async (b: ArrayBuffer) => (await loader.parseAsync(b, '')).scene;
let kartPaint: THREE.Material | undefined;
/** Undoes the file's quantisation, so patterns and fur have the same scale on every part. */
function unpack(o: THREE.Mesh) {
  const g = o.geometry, v = new THREE.Vector3(); o.updateMatrix(); const nm = new THREE.Matrix3().getNormalMatrix(o.matrix);
  for (const [k, move] of [['position', () => v.applyMatrix4(o.matrix)], ['normal', () => v.applyMatrix3(nm).normalize()]] as const) { const a = g.getAttribute(k), f = new Float32Array(a.count * 3); for (let i = 0; i < a.count; i++) { v.fromBufferAttribute(a, i); move(); v.toArray(f, i * 3); } g.setAttribute(k, new THREE.BufferAttribute(f, 3)); }
  g.computeBoundingSphere(); g.computeBoundingBox(); o.position.set(0, 0, 0); o.quaternion.identity(); o.scale.setScalar(1); o.updateMatrix();
}
const kartCache = new Map<string, Promise<THREE.Group>>();
export function loadKart(name: KartName, rich: boolean, onBytes?: (n: number) => void) {
  let p = kartCache.get(name);
  if (!p) {
    p = fetchAsset(`/models/${name}.glb`, onBytes).then(parse).then((g) => { kartPaint ??= kartSurface(); void rich; g.traverse((o) => { if (o instanceof THREE.Mesh) { unpack(o); o.material = kartPaint!; o.castShadow = o.name.includes('lod1'); o.receiveShadow = !o.name.includes('lod1'); } }); return g; });
    kartCache.set(name, p);
  }
  return p;
}
export async function loadKitchen(low: boolean, onBytes?: (n: number) => void) {
  const [root, ao] = await Promise.all([fetchAsset(low ? '/models/kitchen-low.glb' : '/models/kitchen.glb', onBytes).then(parse), new THREE.TextureLoader().loadAsync('/models/table-ao.png')]);
  ao.colorSpace = THREE.NoColorSpace;
  const props = kitchenSurface(false), room = kitchenSurface(true), cloth = kitchenSurface(false, true), road = roadSurface(), table = tableSurface(ao), pickups: Record<string, THREE.Mesh> = {};
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const [id, kind] = o.name.replace(/_mesh$/, '').split('|') as [string, string];
    if (id === 'Frost' || id === 'Star') { pickups[id] = o; return; }
    const isRoom = /^(1[3-7]|21)/.test(id), map = (o.material as THREE.MeshStandardMaterial).map;
    if (map && id === '02') { tagRoad(o); o.material = road; } else if (map && id === '01') o.material = table;
    else if (map) { const m = inRoom(new THREE.MeshStandardNodeMaterial()); map.wrapS = map.wrapT = THREE.RepeatWrapping; const c = t.texture(map).rgb, l = t.dot(c, t.vec3(0.2126, 0.7152, 0.0722)); m.colorNode = t.vec3(0.84, 0.83, 0.81).mul(t.smoothstep(0, 0.5, l).mul(0.12).add(0.88)); m.roughness = 0.94; o.material = m; }
    else { classify(o.geometry, isRoom); o.material = isRoom ? room : id === '08c' ? cloth : props; }
    o.receiveShadow = true; o.castShadow = !isRoom && id !== '01'; o.matrixAutoUpdate = false;
  });
  for (const m of Object.values(pickups)) m.removeFromParent();
  return { root, pickups };
}
