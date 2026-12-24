// Path-traces the kitchen's bounced light into a 3D grid of L1 probes: node scripts/assets/light.mjs
// Output: public/light/room.bin (half floats: red, green and blue volumes of [mean, x, y, z]) and src/game/render/room-light.json.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { writeFileSync } from 'node:fs';
import * as T from 'three';
import { MeshBVH } from 'three-mesh-bvh';
const MIN = [-366, -58, -193], MAX = [157, 90, 193], RES = [66, 20, 50], RAYS = +(process.env.RAYS ?? 64), BOUNCES = 4, LANES = 7, N = RES[0] * RES[1] * RES[2];
/** Shared with the game: see src/game/render/light.ts. */
const SUN = { dir: [0.52, 0.56, -0.64], color: [4.6, 4.0, 3.25] };
const LAMPS = [-231, -105, 21].map((x) => [x, 46, 0]), LAMP = [1150, 860, 600];
const pos = (i) => { const x = i % RES[0], y = Math.floor(i / RES[0]) % RES[1], z = Math.floor(i / (RES[0] * RES[1])); return [x, y, z].map((v, k) => MIN[k] + ((v + 0.5) / RES[k]) * (MAX[k] - MIN[k])); };
if (isMainThread) {
  const { io, world } = await import('./lib.mjs'); const doc = await io.read('public/models/kitchen-low.glb');
  const P = [], C = [], E = [], S = [], v = new T.Vector3();
  for (const n of doc.getRoot().listNodes()) {
    if (!n.getMesh() || /^(Frost|Star)/.test(n.getName())) continue; const name = n.getName(), m = world(n), shell = /^(1[3-7]|21)/.test(name);
    for (const p of n.getMesh().listPrimitives()) {
      const a = p.getAttribute('POSITION'), c = p.getAttribute('_PAINT'), r = p.getAttribute('_RM'), I = p.getIndices(), wood = /^(01|02\|Maple)/.test(name), plaster = /Lime/.test(name);
      for (let i = 0; i < I.getCount(); i++) { const j = I.getScalar(i); v.fromArray(a.getElement(j, [])).applyMatrix4(m); P.push(v.x, v.y, v.z);
        if (i % 3 === 0) { const q = c.getElement(j, []), e = r.getElement(j, [])[3]; let k = wood ? (name.startsWith('01') ? [0.16, 0.075, 0.04] : [0.42, 0.27, 0.15]) : plaster ? [0.78, 0.74, 0.68] : (() => { const l = 0.2126 * q[0] + 0.7152 * q[1] + 0.0722 * q[2]; return q.slice(0, 3).map((x) => 0.03 + 0.68 * (l + (x - l) * 0.6)); })(); C.push(...k);
          // Window panes are the big light; bulbs are sampled as lamps instead, strips glow softly.
          const pane = shell && e > 0.05 && q[2] > 0.9 && q[0] < 0.4, strip = shell && e > 0.1 && !name.startsWith('21'); E.push(...(pane ? [5.2, 6.1, 7.2] : strip ? [3.2, 2.4, 1.5] : [0, 0, 0])); S.push(shell ? 1 : 0); } }
    }
  }
  const shared = (A, a) => { const b = new A(new SharedArrayBuffer(a.length * A.BYTES_PER_ELEMENT)); b.set(a); return b; };
  const data = { P: shared(Float32Array, P), C: shared(Float32Array, C), E: shared(Float32Array, E), S: shared(Uint8Array, S), grid: shared(Float32Array, new Float32Array(N * 12)), next: shared(Float32Array, new Float32Array(N * 12)), bad: shared(Uint8Array, new Uint8Array(N)) };
  const t0 = Date.now(), workers = Array.from({ length: LANES }, (_, lane) => new Worker(new URL(import.meta.url), { workerData: { ...data, lane } }));
  await Promise.all(workers.map((w) => new Promise((r) => w.once('message', r)))); console.log('triangles', P.length / 9, 'probes', N, 'bvh', Date.now() - t0, 'ms');
  for (let b = 0; b < BOUNCES; b++) {
    await Promise.all(workers.map((w) => new Promise((r) => { w.once('message', r); w.postMessage(b); })));
    // Probes buried in furniture take their neighbours' light, so nothing leaks dark.
    const g = data.next, bad = Uint8Array.from(data.bad); let left = 1; for (let it = 0; it < 12 && left; it++) { left = 0; const was = Uint8Array.from(bad); for (let i = 0; i < N; i++) if (was[i]) { const x = i % RES[0], y = Math.floor(i / RES[0]) % RES[1], z = Math.floor(i / (RES[0] * RES[1])); let n = 0; const s = new Float32Array(12); for (const [a, c, e] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) { const X = x + a, Y = y + c, Z = z + e; if (X < 0 || Y < 0 || Z < 0 || X >= RES[0] || Y >= RES[1] || Z >= RES[2]) continue; const j = X + RES[0] * (Y + RES[1] * Z); if (was[j]) continue; n++; for (let k = 0; k < 12; k++) s[k] += g[j * 12 + k]; } if (n) { for (let k = 0; k < 12; k++) g[i * 12 + k] = s[k] / n; bad[i] = 0; } else left++; } }
    data.grid.set(g); console.log('bounce', b + 1, Date.now() - t0, 'ms', 'buried', data.bad.reduce((a, c) => a + c, 0));
  }
  await Promise.all(workers.map((w) => w.terminate()));
  // A light 1-2-1 blur along each axis takes out the last sampling noise.
  for (const step of [1, RES[0], RES[0] * RES[1]]) { const g = Float32Array.from(data.grid); for (let i = 0; i < N; i++) { const a = Math.floor(i / step) % RES[step === 1 ? 0 : step === RES[0] ? 1 : 2], last = RES[step === 1 ? 0 : step === RES[0] ? 1 : 2] - 1; for (let k = 0; k < 12; k++) data.grid[i * 12 + k] = g[i * 12 + k] * 0.5 + g[(a ? i - step : i) * 12 + k] * 0.25 + g[(a < last ? i + step : i) * 12 + k] * 0.25; } }
  const out = new Uint16Array(N * 12); for (let c = 0; c < 3; c++) for (let i = 0; i < N; i++) for (let k = 0; k < 4; k++) out[(c * N + i) * 4 + k] = T.DataUtils.toHalfFloat(data.grid[i * 12 + c * 4 + k]);
  writeFileSync('public/light/room.bin', out); const at = (x, y, z) => { const i = [x, y, z].map((v, k) => Math.max(0, Math.min(RES[k] - 1, Math.floor(((v - MIN[k]) / (MAX[k] - MIN[k])) * RES[k])))); const j = i[0] + RES[0] * (i[1] + RES[1] * i[2]); return [0, 4, 8].map((k) => +data.grid[j * 12 + k].toFixed(3)); };
  writeFileSync('src/game/render/room-light.json', JSON.stringify({ min: MIN, max: MAX, res: RES, sun: SUN, lamps: LAMPS, lamp: LAMP })); console.log('mean light: over track', at(0, 4, 0), 'by window', at(50, 10, -140), 'far corner', at(-330, 20, 150), 'under track', at(-60, -10, 0));
} else {
  const { P, C, E, S, grid, next, bad, lane } = workerData, geo = (keep) => { let p = P; if (keep) { const a = []; for (let i = 0; i < S.length; i++) if (keep(i)) for (let k = 0; k < 9; k++) a.push(P[i * 9 + k]); p = new Float32Array(a); } const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array(p), 3)); g.setIndex(new T.BufferAttribute(new Uint32Array(p.length / 3).map((_, i) => i), 1)); return g; };
  const whole = geo(), all = new MeshBVH(whole, { maxLeafSize: 4 }), props = new MeshBVH(geo((i) => !S[i]), { maxLeafSize: 4 }), ray = new T.Ray(), sun = new T.Vector3(...SUN.dir).normalize(), h = new T.Vector3(), l = new T.Vector3(), n = new T.Vector3();
  const size = MAX.map((v, k) => v - MIN[k]);
  const sample = (x, y, z, nx, ny, nz, out) => { // trilinear probe lookup, last bounce
    const f = [x, y, z].map((v, k) => Math.max(0, Math.min(RES[k] - 1.001, ((v - MIN[k]) / size[k]) * RES[k] - 0.5))), b = f.map(Math.floor), w = f.map((v, k) => v - b[k]); out[0] = out[1] = out[2] = 0;
    for (let a = 0; a < 8; a++) { const i = [a & 1, (a >> 1) & 1, a >> 2], q = i.reduce((s, v, k) => s * (v ? w[k] : 1 - w[k]), 1), j = (b[0] + i[0] + RES[0] * (b[1] + i[1] + RES[1] * (b[2] + i[2]))) * 12; for (let c = 0; c < 3; c++) out[c] += q * Math.max(grid[j + c * 4] * 0.1, grid[j + c * 4] + 2 * (grid[j + c * 4 + 1] * nx + grid[j + c * 4 + 2] * ny + grid[j + c * 4 + 3] * nz)); } };
  const free = (bvh, dir, far) => { ray.origin.copy(h); ray.direction.copy(dir); return !bvh.raycastFirst(ray, T.DoubleSide, 0, far); }, ind = [0, 0, 0], golden = Math.PI * (3 - Math.sqrt(5));
  parentPort.postMessage('ready');
  // Everything a ray finds is kept (point, normal, albedo, light leaving without bounces), so further bounces only re-read the grid.
  const mine = Math.ceil((N - lane) / LANES), hits = new Float32Array(mine * RAYS * 12); let first = true;
  parentPort.on('message', (bounce) => {
    for (let m = 0, i = lane; i < N; i += LANES, m++) {
      const [px, py, pz] = pos(i), acc = new Float64Array(12), spin = ((i * 0.754877) % 1) * 6.283; let back = 0;
      for (let r = 0; r < RAYS; r++) {
        const y = 1 - (2 * (r + 0.5)) / RAYS, q = Math.sqrt(1 - y * y), a = r * golden + spin, dx = Math.cos(a) * q, dz = Math.sin(a) * q, o = (m * RAYS + r) * 12;
        if (first) {
          ray.origin.set(px, py, pz); ray.direction.set(dx, y, dz); const hit = all.raycastFirst(ray, T.DoubleSide);
          if (!hit) { hits[o + 9] = 0.55; hits[o + 10] = 0.6; hits[o + 11] = 0.7; }
          else {
            const t = Math.floor(whole.index.getX(hit.faceIndex * 3) / 3); n.copy(hit.face.normal); if (n.dot(ray.direction) > 0) { n.negate(); if (!S[t]) back++; }
            h.copy(hit.point).addScaledVector(n, 0.12); const D = [0, 0, 0], ns = n.dot(sun);
            if (ns > 0 && free(props, sun, 600)) for (let c = 0; c < 3; c++) D[c] += SUN.color[c] * ns;
            for (const p of LAMPS) { l.set(p[0] - h.x, p[1] - h.y, p[2] - h.z); const d = l.length(); l.divideScalar(d); const nl = n.dot(l); if (nl > 0 && l.y > 0.12 && free(props, l, d - 1)) for (let c = 0; c < 3; c++) D[c] += (LAMP[c] * nl) / (d * d); }
            hits.set([h.x + n.x * 4, h.y + n.y * 4, h.z + n.z * 4, n.x, n.y, n.z, C[t * 3], C[t * 3 + 1], C[t * 3 + 2], E[t * 3] + (C[t * 3] * D[0]) / Math.PI, E[t * 3 + 1] + (C[t * 3 + 1] * D[1]) / Math.PI, E[t * 3 + 2] + (C[t * 3 + 2] * D[2]) / Math.PI], o);
          }
        }
        if (bounce && hits[o + 6]) sample(hits[o], hits[o + 1], hits[o + 2], hits[o + 3], hits[o + 4], hits[o + 5], ind); else ind[0] = ind[1] = ind[2] = 0;
        for (let c = 0; c < 3; c++) { const L = hits[o + 9 + c] + hits[o + 6 + c] * ind[c]; acc[c * 4] += L; acc[c * 4 + 1] += L * dx; acc[c * 4 + 2] += L * y; acc[c * 4 + 3] += L * dz; }
      }
      for (let k = 0; k < 12; k++) acc[k] /= RAYS;
      // Lamps go straight into the probe: irradiance E of a point light is radiance E / 4 pi spread over the sphere.
      h.set(px, py, pz); for (const p of LAMPS) { l.set(p[0] - px, p[1] - py, p[2] - pz); const d = Math.max(14, l.length()); l.normalize(); if (l.y < 0.12 || !free(props, l, d - 1)) continue; for (let c = 0; c < 3; c++) { const e = LAMP[c] / (d * d) / (4 * Math.PI); acc[c * 4] += e; acc[c * 4 + 1] += e * l.x; acc[c * 4 + 2] += e * l.y; acc[c * 4 + 3] += e * l.z; } }
      if (first) bad[i] = back > RAYS * 0.22 ? 1 : 0; next.set(acc, i * 12);
    } first = false; parentPort.postMessage(bounce);
  });
}
