import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mapleMaterial, paintMaterial, plasterMaterial } from './materials';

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
const kartPaint = new Map<boolean, THREE.Material>();
const kartCache = new Map<string, Promise<THREE.Group>>();
export function loadKart(name: KartName, rich: boolean, onBytes?: (n: number) => void) {
  let p = kartCache.get(name);
  if (!p) {
    p = fetchAsset(`/models/${name}.glb`, onBytes).then(parse).then((g) => { if (!kartPaint.has(rich)) kartPaint.set(rich, paintMaterial({ clearcoat: rich, env: 1.15 })); g.traverse((o) => { if (o instanceof THREE.Mesh) { o.material = kartPaint.get(rich)!; o.castShadow = o.name.includes('lod1'); o.receiveShadow = !o.name.includes('lod1'); } }); return g; });
    kartCache.set(name, p);
  }
  return p;
}
export async function loadKitchen(low: boolean, onBytes?: (n: number) => void) {
  const [root, ao] = await Promise.all([fetchAsset(low ? '/models/kitchen-low.glb' : '/models/kitchen.glb', onBytes).then(parse), new THREE.TextureLoader().loadAsync('/models/table-ao.png')]);
  ao.colorSpace = THREE.NoColorSpace;
  const paint = paintMaterial({ calm: true }), room = paintMaterial({ env: 0.8, calm: true }); const pickups: Record<string, THREE.Mesh> = {}; let maple: THREE.Material | undefined, table: THREE.Material | undefined;
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const [id, kind] = o.name.replace(/_mesh$/, '').split('|') as [string, string];
    if (id === 'Frost' || id === 'Star') { pickups[id] = o; return; }
    const isRoom = /^(1[3-7]|21)/.test(id), map = (o.material as THREE.MeshStandardMaterial).map;
    if (map) o.material = kind.startsWith('Maple') ? (id === '02' ? (maple ??= mapleMaterial(map)) : (table ??= mapleMaterial(map, ao))) : plasterMaterial(map);
    else o.material = isRoom ? room : paint;
    o.receiveShadow = true; o.castShadow = !isRoom && id !== '01'; o.matrixAutoUpdate = false;
  });
  for (const m of Object.values(pickups)) m.removeFromParent();
  return { root, pickups };
}
