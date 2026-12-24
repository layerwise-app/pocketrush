// Usage: node scripts/assets/karts.mjs Nori [Mochi ...]
import { writeFileSync, statSync } from 'node:fs';
import { Matrix4 } from 'three';
import { io, SRC, Soup, Out, world } from './lib.mjs';
const SPIN = ['Windup', 'Fan'];
for (const name of process.argv.slice(2)) {
  const doc = await io.read(`${SRC}/Studio/${name}/${name}.glb`);
  const nodes = doc.getRoot().listNodes(), groups = {}, pivots = {};
  const pivotOf = (n) => {
    for (let p = n; p; p = p.getParentNode()) {
      const k = p.getName();
      if (/^Wheel_/.test(k) || k === 'Steering' || SPIN.includes(k)) return [k, p];
      if (k === name.toUpperCase()) return ['Driver', null];
    }
    return ['Chassis', null];
  };
  let source = 0;
  for (const n of nodes) {
    if (!n.getMesh()) continue;
    const [g, p] = pivotOf(n);
    pivots[g] ??= p ? p.getWorldTranslation() : [0, 0, 0];
    const [x, y, z] = pivots[g], m = new Matrix4().makeTranslation(-x, -y, -z).multiply(world(n));
    groups[g] ??= new Soup();
    for (const q of n.getMesh().listPrimitives()) groups[g].add(q, m);
  }
  // Mirror-identical wheels would be shared, but tread and hubs differ per side, so keep each one.
  const out = new Out(), info = { pivots, tris: {} };
  let l0 = 0, l1 = 0;
  for (const [g, s] of Object.entries(groups)) {
    source += s.tris;
    const a = s.simplify(0.36, 0.006), b = s.simplify(0.07, 0.05);
    out.add(g, a, { position: pivots[g] }); out.add(g + '_lod1', b, { position: pivots[g] });
    l0 += a.tris; l1 += b.tris;
  }
  let min = [9, 9, 9], max = [-9, -9, -9];
  for (const [g, s] of Object.entries(groups)) for (let i = 0; i < s.pos.length; i++) { const k = i % 3, v = s.pos[i] + pivots[g][k]; min[k] = Math.min(min[k], v); max[k] = Math.max(max[k], v); }
  await out.write(`public/models/${name}.glb`);
  writeFileSync(`${process.env.TMPDIR}/kart-${name}.json`, JSON.stringify({ pivots, min, max }));
  console.log(name, 'source', source, 'lod0', l0, 'lod1', l1, (statSync(`public/models/${name}.glb`).size / 1024 | 0) + 'KB', Object.keys(groups).join(), min.map((v) => v.toFixed(2)), max.map((v) => v.toFixed(2)));
}
