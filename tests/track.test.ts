import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { Matrix4, Vector3 } from 'three';
import { beforeAll, expect, test } from 'vitest';
import * as T from '../src/game/sim/track';
import { log } from './helpers';
let nodes: { name: string; pts: Vector3[] }[] = [];
beforeAll(async () => { await MeshoptDecoder.ready; const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }).read('public/models/kitchen.glb'); nodes = doc.getRoot().listNodes().filter((n) => n.getMesh() && /^(02\|Maple|12\|)/.test(n.getName())).map((n) => { const m = new Matrix4().fromArray(n.getWorldMatrix()), pts: Vector3[] = []; for (const p of n.getMesh()!.listPrimitives()) { const a = p.getAttribute('POSITION')!; for (let i = 0; i < a.getCount(); i += 3) pts.push(new Vector3().fromArray(a.getElement(i, [])).applyMatrix4(m)); } return { name: n.getName(), pts }; }); });
const at = (p: Vector3) => { const o = { s: 0, lat: 0, y: 0 }; T.projectGlobal(p.x, p.y, p.z, o); return o; };
test('collision deck matches the visible boards in orientation, bank and height', () => {
  let n = 0, worst = 0; for (const { pts } of nodes.filter((q) => q.name.startsWith('02'))) for (const p of pts) { const o = at(p), d = p.y - o.y; if (d < -0.2) continue; n++; worst = Math.max(worst, Math.abs(d)); expect(Math.abs(o.lat)).toBeLessThan(13.05); } log('deck vertices', n, 'worst offset', worst.toFixed(3)); expect(n).toBeGreaterThan(2000); expect(worst).toBeLessThan(0.08);
});
test('every guard sits on its declared side and span', () => { let n = 0, off = 0; for (const { pts } of nodes.filter((q) => q.name.startsWith('12'))) for (const p of pts) { const o = at(p); n++; if (Math.abs(Math.abs(o.lat) - 12.7) > 0.6 || !T.railAt(o.s, Math.sign(o.lat), 3)) off++; } log('guard vertices', n, 'misplaced', off); expect(n).toBeGreaterThan(2000); expect(off / n).toBeLessThan(0.002); });
test('route facts', () => { expect(T.N).toBe(1440); expect(T.BUILT_RAILS.length).toBe(9); expect(T.LENGTH).toBeCloseTo(718, 0); let l = 0; for (let i = 0; i < T.N; i++) { const j = T.wrap(i + 1); l += Math.hypot(T.px[j]! - T.px[i]!, T.py[j]! - T.py[i]!, T.pz[j]! - T.pz[i]!); } expect(l).toBeCloseTo(T.LENGTH, 0); });
test('every pickup stands on the deck it was placed on', () => { for (const b of [...T.BOXES, ...T.STARS]) { const o = at(new Vector3(b.p[0], b.p[1]! - 1.8, b.p[2])); expect(Math.abs(b.p[1]! - o.y - 1.9)).toBeLessThan(0.6); expect(Math.abs(o.lat)).toBeLessThan(8); } });
