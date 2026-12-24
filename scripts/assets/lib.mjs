import { NodeIO, Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { quantize, reorder } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { Matrix4, Vector3, Matrix3 } from 'three';

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
export const SRC = process.env.POCKET_RUSH_SRC ?? '/Users/qing/Documents/Pocket-Rush';
export const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

/** Bake a glTF material into per-vertex colour and (rough, metal, clearcoat, emissive). */
export function bakedMaterial(m) {
  const c = m.getBaseColorFactor();
  const cc = m.getExtension('KHR_materials_clearcoat');
  const e = m.getEmissiveFactor();
  const str = m.getExtension('KHR_materials_emissive_strength')?.getEmissiveStrength() ?? 1;
  const glow = Math.max(...e) * str;
  const rgb = glow > 0.05 && Math.max(c[0], c[1], c[2]) < 0.02 ? e : c.slice(0, 3);
  return {
    color: rgb,
    rm: [m.getRoughnessFactor(), m.getMetallicFactor(), cc?.getClearcoatFactor() ?? 0, Math.min(1, glow / 4)]
  };
}

/** Collects primitives, transformed by a matrix, into one vertex-coloured triangle soup. */
export class Soup {
  pos = []; nor = []; col = []; rm = []; uv = []; idx = [];
  add(prim, matrix, { uv = false } = {}) {
    const P = prim.getAttribute('POSITION'), N = prim.getAttribute('NORMAL'), I = prim.getIndices();
    const T = uv ? prim.getAttribute('TEXCOORD_0') : null;
    const b = bakedMaterial(prim.getMaterial());
    const nm = new Matrix3().getNormalMatrix(matrix), v = new Vector3(), e = [], base = this.pos.length / 3;
    for (let i = 0; i < P.getCount(); i++) {
      v.fromArray(P.getElement(i, e)).applyMatrix4(matrix); this.pos.push(v.x, v.y, v.z);
      v.fromArray(N.getElement(i, e)).applyMatrix3(nm).normalize(); this.nor.push(v.x, v.y, v.z);
      this.col.push(...b.color); this.rm.push(...b.rm);
      if (T) { T.getElement(i, e); this.uv.push(e[0], e[1]); }
    }
    const flip = matrix.determinant() < 0, n = I ? I.getCount() : P.getCount();
    for (let i = 0; i < n; i += 3) {
      const [a, c, d] = [0, 1, 2].map((k) => base + (I ? I.getScalar(i + k) : i + k));
      flip ? this.idx.push(a, d, c) : this.idx.push(a, c, d);
    }
    return this;
  }
  get tris() { return this.idx.length / 3; }
  weld() {
    const map = new Map(), out = new Soup(), remap = new Uint32Array(this.pos.length / 3);
    const q = (x, s) => Math.round(x * s);
    for (let i = 0; i < remap.length; i++) {
      const k = [0, 1, 2].map((a) => q(this.pos[i * 3 + a], 5e3)).join() + '|' + [0, 1, 2].map((a) => q(this.nor[i * 3 + a], 60)).join() + '|' +
        [0, 1, 2].map((a) => q(this.col[i * 3 + a], 255)).join() + '|' + q(this.rm[i * 4], 99) + (this.uv.length ? '|' + q(this.uv[i * 2], 4e3) + ',' + q(this.uv[i * 2 + 1], 4e3) : '');
      let j = map.get(k);
      if (j === undefined) {
        j = out.pos.length / 3; map.set(k, j);
        out.pos.push(...this.pos.slice(i * 3, i * 3 + 3)); out.nor.push(...this.nor.slice(i * 3, i * 3 + 3));
        out.col.push(...this.col.slice(i * 3, i * 3 + 3)); out.rm.push(...this.rm.slice(i * 4, i * 4 + 4));
        if (this.uv.length) out.uv.push(this.uv[i * 2], this.uv[i * 2 + 1]);
      }
      remap[i] = j;
    }
    for (let i = 0; i < this.idx.length; i += 3) {
      const a = remap[this.idx[i]], b = remap[this.idx[i + 1]], c = remap[this.idx[i + 2]];
      if (a !== b && b !== c && a !== c) out.idx.push(a, b, c);
    }
    return out;
  }
  /** Simplify to at most `ratio` of the triangles without exceeding `error` scene units. */
  simplify(ratio, error, flags = ['Prune']) {
    const s = this.weld();
    const n = s.pos.length / 3, attr = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { attr[i * 6 + k] = s.nor[i * 3 + k]; attr[i * 6 + 3 + k] = s.col[i * 3 + k]; }
    const pos = new Float32Array(s.pos), scale = MeshoptSimplifier.getScale(pos, 3);
    const [idx] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(s.idx), pos, 3, attr, 6, [0.35, 0.35, 0.35, 1, 1, 1], null,
      Math.floor((s.idx.length * ratio) / 3) * 3, error / scale, flags);
    s.idx = Array.from(idx);
    return s.compact();
  }
  compact() {
    const out = new Soup(), map = new Map();
    for (const i of this.idx) {
      let j = map.get(i);
      if (j === undefined) {
        j = out.pos.length / 3; map.set(i, j);
        for (let k = 0; k < 3; k++) { out.pos.push(this.pos[i * 3 + k]); out.nor.push(this.nor[i * 3 + k]); out.col.push(this.col[i * 3 + k]); }
        for (let k = 0; k < 4; k++) out.rm.push(this.rm[i * 4 + k]);
        if (this.uv.length) out.uv.push(this.uv[i * 2], this.uv[i * 2 + 1]);
        if (this.ao) (out.ao ??= []).push(this.ao[i]);
      }
      out.idx.push(j);
    }
    return out;
  }
  /** Split by XZ grid cell so frustum culling has something to work with. */
  split(cell) {
    const bins = new Map();
    for (let i = 0; i < this.idx.length; i += 3) {
      let x = 0, z = 0;
      for (let k = 0; k < 3; k++) { x += this.pos[this.idx[i + k] * 3] / 3; z += this.pos[this.idx[i + k] * 3 + 2] / 3; }
      const key = Math.floor(x / cell) + '_' + Math.floor(z / cell);
      if (!bins.has(key)) bins.set(key, []);
      bins.get(key).push(this.idx[i], this.idx[i + 1], this.idx[i + 2]);
    }
    return [...bins].map(([key, idx]) => { const s = Object.assign(new Soup(), this); s.idx = idx; return [key, s.compact()]; });
  }
}

export class Out {
  doc = new Document();
  constructor() { this.buf = this.doc.createBuffer(); this.scene = this.doc.createScene(); this.mats = new Map(); }
  material(name, tex) {
    if (!this.mats.has(name)) {
      const m = this.doc.createMaterial(name);
      if (tex) m.setBaseColorTexture(this.doc.createTexture(name).setImage(tex.getImage()).setMimeType(tex.getMimeType()));
      this.mats.set(name, m);
    }
    return this.mats.get(name);
  }
  add(name, s, { material = 'baked', tex, position = [0, 0, 0] } = {}) {
    const acc = (type, arr, norm = false) => this.doc.createAccessor().setType(type).setArray(arr).setNormalized(norm).setBuffer(this.buf);
    const n = s.pos.length / 3, u8 = (a) => new Uint8Array(a.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255)));
    const p = this.doc.createPrimitive().setMaterial(this.material(material, tex))
      .setAttribute('POSITION', acc('VEC3', new Float32Array(s.pos))).setAttribute('NORMAL', acc('VEC3', new Float32Array(s.nor)))
      .setIndices(acc('SCALAR', n > 65535 ? new Uint32Array(s.idx) : new Uint16Array(s.idx)));
    const col = new Uint16Array(n * 4);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) col[i * 4 + k] = Math.round(Math.min(1, s.col[i * 3 + k]) * 65535);
      col[i * 4 + 3] = Math.round((s.ao?.[i] ?? 1) * 65535);
    }
    p.setAttribute('_PAINT', acc('VEC4', col, true));
    p.setAttribute('_RM', acc('VEC4', u8(s.rm), true));
    if (s.uv.length) p.setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(s.uv)));
    // Quantisation rewrites the mesh node's transform, so the pivot lives on a parent.
    this.scene.addChild(this.doc.createNode(name).setTranslation(position).addChild(this.doc.createNode(name + '_mesh').setMesh(this.doc.createMesh(name).addPrimitive(p))));
  }
  async write(path) {
    await this.doc.transform(reorder({ encoder: MeshoptEncoder }), quantize({ pattern: /^(POSITION|NORMAL|TEXCOORD_0)$/, quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 14 }));
    this.doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
    await io.write(path, this.doc);
  }
}
export const world = (node) => new Matrix4().fromArray(node.getWorldMatrix());
