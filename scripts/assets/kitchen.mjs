// Kitchen.glb -> public/models/kitchen.glb + src/game/track/spawns.json.
// Rebuild both parts in parallel: node scripts/assets/kitchen.mjs mesh & node scripts/assets/kitchen.mjs low & node scripts/assets/kitchen.mjs table
import { writeFileSync, statSync } from 'node:fs';
import * as T from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { io, SRC, Soup, Out, world } from './lib.mjs';
const doc = await io.read(`${SRC}/Wide/Kitchen.glb`), out = new Out();
const spawns = { boxes: [], stars: [] }, all = [];
const solid = new Soup();
let before = 0;
for (const n of doc.getRoot().listScenes()[0].listChildren()) {
  const name = n.getName(), m = world(n);
  const pickup = /^(Frost|Star)(\.\d+)?$/.exec(name);
  if (pickup) {
    const list = pickup[1] === 'Frost' ? spawns.boxes : spawns.stars;
    const q = n.getRotation();
    list.push({ p: n.getTranslation().map((v) => +v.toFixed(4)), q: q.map((v) => +v.toFixed(5)) });
    if (list.length === 1) { const s = new Soup(); for (const p of n.getMesh().listPrimitives()) s.add(p, new T.Matrix4()); out.add(pickup[1], s.simplify(pickup[1] === 'Frost' ? 0.3 : 1, 0.008)); }
    continue;
  }
  const id = name.split(' ')[0], room = /^(1[3-7]|21)$/.test(id), plain = new Soup(), textured = new Map();
  for (const p of n.getMesh().listPrimitives()) {
    const tex = p.getMaterial().getBaseColorTexture();
    if (tex) { const k = p.getMaterial().getName(); if (!textured.has(k)) textured.set(k, [tex, new Soup()]); textured.get(k)[1].add(p, m, { uv: true }); }
    else plain.add(p, m);
    if (!room) solid.add(p, m);
  }
  before += plain.tris;
  all.push({ id, name, room, plain, textured });
}
if (spawns.boxes.length !== 27 || spawns.stars.length !== 35) throw Error('Unexpected pickup counts');
writeFileSync('src/game/track/spawns.json', JSON.stringify(spawns));

// Ambient occlusion for everything standing on the table, against the full-resolution source.
const g = new T.BufferGeometry();
g.setAttribute('position', new T.BufferAttribute(new Float32Array(solid.pos), 3)); g.setIndex(solid.idx);
const bvh = new MeshBVH(g, { maxLeafSize: 8 }), ray = new T.Ray(), up = new T.Vector3(), t1 = new T.Vector3(), t2 = new T.Vector3();
const dirs = Array.from({ length: 28 }, (_, i) => { const u = (i + 0.5) / 28, a = i * 2.399963; const r = Math.sqrt(u); return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - u)]; });
function ao(p, n, far = 18) {
  up.set(...n); t1.set(Math.abs(up.y) < 0.9 ? 0 : 1, Math.abs(up.y) < 0.9 ? 1 : 0, 0).cross(up).normalize(); t2.crossVectors(up, t1);
  let open = 0;
  for (const [a, b, c] of dirs) {
    ray.direction.set(0, 0, 0).addScaledVector(t1, a).addScaledVector(t2, b).addScaledVector(up, c);
    ray.origin.set(...p).addScaledVector(up, 0.06);
    const h = bvh.raycastFirst(ray, T.DoubleSide, 0, far);
    open += h ? Math.min(1, (h.distance / far) ** 0.7) : 1;
  }
  return open / dirs.length;
}
let after = 0, draws = 0;
if (process.argv[2] !== 'table') {
  const low = process.argv[2] === 'low', loose = low ? 3.2 : 1;
for (const { id, name, room, plain, textured } of all) {
  if (plain.idx.length) {
    const s = plain.simplify((id === '02' ? 0.3 : id === '12' ? 0.45 : 0.3) / (low ? 4 : 1), id === '02' ? 0.0025 : (room ? 0.12 : id === '12' ? 0.012 : 0.05) * loose, ['Prune', 'Permissive']);
    if (!room) { s.ao = []; for (let i = 0; i < s.pos.length; i += 3) s.ao.push(ao(s.pos.slice(i, i + 3), s.nor.slice(i, i + 3))); }
    after += s.tris;
    for (const [k, c] of room ? [['all', s]] : s.split(74)) { out.add(`${id}|${name.split('• ')[1]}|${k}`, c); draws++; }
  }
  for (const [k, [tex, s]] of textured) {
    const w = s.weld(); after += w.tris;
    if (id === '02') { w.ao = []; for (let i = 0; i < w.pos.length; i += 3) w.ao.push(ao(w.pos.slice(i, i + 3), w.nor.slice(i, i + 3))); }
    for (const [c, q] of id === '02' ? w.split(74) : [['all', w]]) { out.add(`${id}|${k}|${c}`, q, { material: k, tex }); draws++; }
  }
  console.log(id, plain.tris, 'total after', after);
}
const file = `public/models/kitchen${low ? '-low' : ''}.glb`; await out.write(file);
console.log(file, { before, after, draws }, (statSync(file).size / 1e6).toFixed(2) + 'MB');
} else {
// Table occlusion map: soft grounding under the elevated track and every prop.
const W = 584, H = 420, map = Buffer.alloc(W * H);
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) map[j * W + i] = Math.round(255 * ao([-249 + (292 * (i + 0.5)) / W, -13.99, -105 + (210 * (j + 0.5)) / H], [0, 1, 0], 26));
writeFileSync(`${process.env.TMPDIR}/table.gray`, map);
}
