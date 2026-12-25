import * as THREE from 'three/webgpu';
import { pass, mix, vec3, float, attribute, uv, uniform, vec2, positionLocal, normalView, positionViewDirection, smoothstep, abs, fract, atan, color, screenUV, vec4 } from 'three/tsl';
import { bloom } from 'three/examples/jsm/tsl/display/BloomNode.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import * as T from '../sim/track';
import { RULES } from '../sim/items';
import { KART_SCALE, tuning } from '../sim/tuning';
import type { Session, Pose } from '../session/base';
import type { SimEvent } from '../sim/types';
import { CAST, loadKitchen, type KartName } from './assets';
import { ChaseCamera } from './camera';
import { addedGuards, Blobs, boostPads, Flames, jumpRamps, Particles, roadMarks, Skids, SpeedLines } from './effects';
import { KartModel } from './kart';
import { time } from './materials';
import { EYE, inRoom, loadRoomLight, ROOM, roomEnv, SUN } from './light';
import { pixel } from './hair';
import { develop, look, photoPipeline } from './post';
import { loadScans, solidSurface } from './surface';

export type Tier = 'high' | 'medium' | 'low';
export const TIERS: Record<Tier, { pixel: number; shadow: number; box: number; bloom: boolean; rich: boolean; heat: boolean; /** The full WebGPU frame: occlusion, reflections, temporal antialiasing, light shafts, motion blur. */ photo: boolean; msaa: boolean; particles: number; detail: number }> = {
  high: { pixel: 1.25, shadow: 2048, box: 58, bloom: true, rich: true, heat: true, photo: true, msaa: false, particles: 1, detail: 34 },
  medium: { pixel: 1.25, shadow: 1536, box: 46, bloom: true, rich: true, heat: false, photo: false, msaa: true, particles: 0.7, detail: 24 },
  low: { pixel: 1, shadow: 1024, box: 34, bloom: false, rich: false, heat: false, photo: false, msaa: false, particles: 0.4, detail: 9 }
};
const TIER_COLORS = [[1, 0.8, 0.5], [0.3, 0.75, 1], [1, 0.55, 0.12], [1, 0.3, 0.85]] as const;
const v = new THREE.Vector3(), d = new THREE.Vector3(), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), m4 = new THREE.Matrix4(), s3 = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
const rnd = (a = 1) => (Math.random() - 0.5) * 2 * a;

export class Stage {
  renderer!: THREE.WebGPURenderer; scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(72, 1, 0.25, 760); chase = new ChaseCamera();
  tier: Tier; backend = ''; adapter = ''; karts: KartModel[] = []; session: Session | null = null; poses: Pose[] = [];
  private pipeline: THREE.RenderPipeline | null = null; private sun = new THREE.DirectionalLight(); private flames!: Flames; private glow!: Particles; private dust!: Particles; private skids = new Skids(); private blobs = new Blobs(8); private lines = new SpeedLines(); private rush = uniform(0); look = look(); private photo: ReturnType<typeof photoPipeline> | null = null; private rushNow = 0;
  private boxes!: THREE.InstancedMesh; private stars!: THREE.InstancedMesh; private boxBase = new THREE.Matrix4(); private starBase = new THREE.Matrix4(); private butter!: THREE.InstancedMesh; private berry!: THREE.InstancedMesh;
  private shields: THREE.Mesh[] = []; private magnets: THREE.Group[] = []; private rings: { mesh: THREE.Mesh; t: number }[] = []; private boxScale = new Float32Array(T.BOXES.length).fill(1); private starScale = new Float32Array(T.STARS.length).fill(1);
  private now = 0; private emitAcc = 0; private ro: ResizeObserver | null = null; scale = 1; frame = { ms: new Float32Array(600), n: 0 }; info = { calls: 0, tris: 0 }; private slow = 0; private fast = 0; adaptive = true; debug: THREE.LineSegments | null = null; orbit: { yaw: number; focus: number } | null = null; onLost: ((why: string) => void) | null = null;

  constructor(readonly canvas: HTMLCanvasElement, tier: Tier) { this.tier = tier; }
  get opt() { return TIERS[this.tier]; }
  async init(forceWebGL: boolean) {
    const o = this.opt; const r = (this.renderer = new THREE.WebGPURenderer({ canvas: this.canvas, antialias: o.msaa, forceWebGL, powerPreference: 'high-performance' }));
    await r.init();
    const b = r.backend as unknown as { isWebGPUBackend?: boolean; device?: { adapterInfo?: { vendor: string; architecture: string; description: string }; lost?: Promise<{ message: string }> }; gl?: WebGL2RenderingContext };
    this.backend = b.isWebGPUBackend ? 'WebGPU' : 'WebGL2';
    if (b.isWebGPUBackend) { const a = b.device?.adapterInfo; this.adapter = [a?.vendor, a?.architecture, a?.description].filter(Boolean).join(' '); void b.device?.lost?.then((e) => this.onLost?.(e.message)); }
    else { const gl = b.gl, x = gl?.getExtension('WEBGL_debug_renderer_info'); this.adapter = String(gl?.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? ''); }
    if (this.backend === 'WebGL2' && this.tier === 'high') this.tier = 'medium';
    r.toneMapping = THREE.AgXToneMapping; r.toneMappingExposure = 1.7; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap;
    const env = new RoomEnvironment(), pm = new THREE.PMREMGenerator(r); roomEnv.set(pm.fromScene(env, 0.04).texture); env.dispose();
    this.scene.background = new THREE.Color(0xd9cbb4); await Promise.all([loadScans(), loadRoomLight()]);
    const sun = this.sun, k = this.opt; sun.color.setRGB(...(ROOM.sun.color.map((v) => v / 3.9) as [number, number, number])); sun.intensity = 3.3; sun.castShadow = true; sun.shadow.mapSize.set(k.shadow, k.shadow); Object.assign(sun.shadow.camera, { left: -k.box, right: k.box, top: k.box, bottom: -k.box, near: 10, far: 330 }); sun.shadow.camera.layers.enable(0); sun.shadow.camera.layers.enable(1); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.05; sun.shadow.radius = 4.5; this.scene.add(sun, sun.target);
    this.buildItems(); this.resize(); this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(this.canvas.parentElement ?? this.canvas); this.buildPipeline();
  }
  private buildPipeline() {
    this.photo?.dispose(); this.photo = null; if (!this.opt.bloom) { this.pipeline = new THREE.RenderPipeline(this.renderer); this.pipeline.outputColorTransform = false; this.pipeline.outputNode = develop(pass(this.scene, this.camera).getTextureNode('output'), this.look.exposure); return; }
    if (this.opt.photo && this.backend === 'WebGPU') { this.photo = photoPipeline(this.renderer, this.scene, this.camera, this.sun, this.look); this.pipeline = this.photo.pipeline; return; }
    const p = pass(this.scene, this.camera), c = p.getTextureNode('output'), glow = bloom(vec4(c.rgb.clamp(0, 6), 1), 0.14, 0.5, 1.1); // capped: one stray hot pixel must not bloom into a flash
    // Radial blur towards the horizon, only at the edges, so the kart and the road ahead stay sharp.
    const out = screenUV.sub(vec2(0.5, 0.46)), amount = smoothstep(0.2, 0.75, out.length()).mul(this.rush), taps = 7; let sum = vec4(0); for (let i = 0; i < taps; i++) sum = sum.add(c.sample(screenUV.sub(out.mul(amount).mul(i / taps)))) as typeof sum;
    this.pipeline = new THREE.RenderPipeline(this.renderer); this.pipeline.outputColorTransform = false; this.pipeline.outputNode = develop(sum.div(taps).add(glow), this.look.exposure);
  }
  /** Photographs the finished room from the middle of the track, so every glossy surface reflects the real kitchen. */
  private captureRoom() { const pm = new THREE.PMREMGenerator(this.renderer), bg = this.scene.background, hide = [this.flames.group, this.glow.mesh, this.dust.mesh, this.skids.mesh, this.blobs.mesh, this.lines.mesh]; for (const m of hide) m.visible = false; roomEnv.set(pm.fromScene(this.scene, 0, 0.5, 700, { size: 256, position: EYE } as never).texture); this.scene.background = bg; for (const m of hide) m.visible = true; }
  async loadWorld(onBytes?: (n: number) => void) {
    const { root, pickups } = await loadKitchen(this.tier === 'low', onBytes); this.scene.add(root); root.matrixAutoUpdate = false; this.scene.add(roadMarks(), boostPads(), jumpRamps(), addedGuards());
    const make = (m: THREE.Mesh, n: number, base: THREE.Matrix4) => { m.updateMatrix(); base.copy(m.matrix); const i = new THREE.InstancedMesh(m.geometry, m.material, n); i.castShadow = true; i.instanceMatrix.setUsage(THREE.DynamicDrawUsage); i.frustumCulled = false; this.scene.add(i); return i; };
    const ice = inRoom(new THREE.MeshPhysicalNodeMaterial()), gold = inRoom(new THREE.MeshStandardNodeMaterial()), P = attribute<'vec4'>('_paint', 'vec4'); ice.colorNode = P.rgb.mul(0.7); ice.roughness = 0.16; ice.clearcoat = 1; ice.clearcoatRoughness = 0.05; ice.emissiveNode = P.rgb.mul(0.3); gold.color.setRGB(1, 0.62, 0.16); gold.metalness = 1; gold.roughness = 0.22; gold.emissive.setRGB(0.16, 0.08, 0.01);
    pickups.Frost!.material = ice; pickups.Star!.material = gold; this.captureRoom(); this.boxes = make(pickups.Frost!, T.BOXES.length, this.boxBase); this.stars = make(pickups.Star!, T.STARS.length, this.starBase); this.placePickups(0);
  }
  private buildItems() {
    const o = this.opt; this.flames = new Flames(16, o.heat && this.backend === 'WebGPU'); this.glow = new Particles(Math.round(700 * o.particles), true); this.dust = new Particles(Math.round(420 * o.particles), false);
    const std = (c: number, rough = 0.35, em = 0) => solidSurface({ color: c, rough, glow: em * 0.5 });
    // Butter: a square pat on a melted puddle.
    const pat = new THREE.BoxGeometry(1.5, 0.55, 1.5, 1, 1, 1).translate(0, 0.38, 0), pool = new THREE.CylinderGeometry(2.1, 2.2, 0.1, 28).translate(0, 0.06, 0);
    const merged = new THREE.BufferGeometry(); const parts = [pat.toNonIndexed(), pool.toNonIndexed()]; for (const n of ['position', 'normal', 'uv'] as const) { const size = n === 'uv' ? 2 : 3; const a = new Float32Array(parts.reduce((x, g) => x + g.attributes[n]!.array.length, 0)); let i = 0; for (const g of parts) { a.set(g.attributes[n]!.array, i); i += g.attributes[n]!.array.length; } merged.setAttribute(n, new THREE.BufferAttribute(a, size)); }
    this.butter = new THREE.InstancedMesh(merged, std(0xffd23c, 0.18, 0.22), RULES.maxButter); const berryGeo = new THREE.SphereGeometry(0.72, 20, 14); const bm = std(0x4a5fe0, 0.25, 0.3); const n = positionLocal.normalize(); bm.colorNode = mix(color(0x3a4fc4), color(0xc3ccff), smoothstep(0.86, 0.9, n.y)); this.berry = new THREE.InstancedMesh(berryGeo, bm, RULES.maxBerries);
    for (const m of [this.butter, this.berry]) { m.count = 0; m.castShadow = true; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.scene.add(m); }
    this.scene.add(this.flames.group, this.glow.mesh, this.dust.mesh, this.skids.mesh, this.blobs.mesh, this.lines.mesh);
    // Citrus shield: a translucent orange globe with visible segments.
    const sm = new THREE.MeshBasicNodeMaterial(); sm.transparent = true; sm.depthWrite = false; sm.side = THREE.DoubleSide; const rim = float(1).sub(abs(normalView.dot(positionViewDirection))).pow(2.2), seg = smoothstep(0.06, 0.02, abs(fract(atan(positionLocal.z, positionLocal.x).div(Math.PI * 2).mul(9).add(time.mul(0.12))).sub(0.5)));
    sm.colorNode = mix(vec3(1, 0.55, 0.08), vec3(1, 0.86, 0.45), seg).mul(1.25); sm.opacityNode = rim.mul(0.62).add(seg.mul(0.3)).add(0.07);
    for (let i = 0; i < 8; i++) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(1.95, 28, 18), sm); s.visible = false; s.renderOrder = 4; this.shields.push(s); this.scene.add(s);
      const g = new THREE.Group(), arc = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.13, 10, 20, Math.PI), std(0xff4f6d, 0.3, 0.4)); g.add(arc); for (const x of [-0.42, 0.42]) { const t = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.3, 12), std(0xffffff, 0.4, 0.4)); t.position.set(x, -0.15, 0); g.add(t); } g.visible = false; this.magnets.push(g); this.scene.add(g);
    }
    for (let i = 0; i < 4; i++) { const u = uniform(0), m = new THREE.MeshBasicNodeMaterial(); m.transparent = true; m.depthWrite = false; m.side = THREE.DoubleSide; const r = uv().sub(0.5).length().mul(2); m.colorNode = vec3(1, 0.96, 0.82).mul(1.4); m.opacityNode = smoothstep(0.62, 0.95, r).mul(smoothstep(1, 0.96, r)).mul(u); const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), m); mesh.userData.u = u; mesh.visible = false; mesh.renderOrder = 4; this.rings.push({ mesh, t: 9 }); this.scene.add(mesh); }
  }
  async setSession(s: Session | null) {
    for (const k of this.karts) k.root.removeFromParent(); this.karts = []; this.poses = []; this.session = s; this.chase.reset(); for (const m of [...this.shields, ...this.magnets]) m.visible = false; for (let i = 0; i < 8; i++) this.blobs.set(i, v, q, 9, false);
    if (!s) return; this.karts = s.racers.map((r) => new KartModel(r.kart, this.opt.rich)); this.poses = s.racers.map(() => ({ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 }));
    await Promise.all(this.karts.map((k) => k.ready)); for (const k of this.karts) this.scene.add(k.root);
  }
  /** Compile every pipeline before the countdown so the first boost or drift never hitches. */
  async prewarm() {
    this.flames.begin(); this.flames.add(v.set(0, 2, 10), d.set(0, 0, 1), 0.1, 0.1, 1, 1, 1, 0); this.flames.end(); this.glow.spawn(0, 2, 10, 0, 1, 0, 0.2, 0.1, [1, 1, 1]); this.dust.spawn(0, 2, 10, 0, 1, 0, 0.2, 0.1, [1, 1, 1]); this.glow.update(0.001); this.dust.update(0.001);
    const show: THREE.Object3D[] = [this.lines.mesh, ...this.shields.slice(0, 1), ...this.magnets.slice(0, 1), ...this.rings.map((r) => r.mesh)]; for (const m of show) m.visible = true; for (const k of this.karts) k.showAll(true); this.butter.count = this.berry.count = 1;
    if (this.photo) await this.photo.compile(); else await this.renderer.compileAsync(this.scene, this.camera);
    // The passes only run inside the renderer's own loop, so draw a few real frames behind the loading screen and wait for the graphics card.
    await new Promise<void>((done) => { let n = 0; void this.renderer.setAnimationLoop(() => { this.aimSun(); this.render(); if (++n === 4) { void this.renderer.setAnimationLoop(null); done(); } }); }); await (this.renderer.backend as unknown as { device?: GPUDevice }).device?.queue.onSubmittedWorkDone(); for (const k of this.karts) k.showAll(false); for (const m of show) m.visible = false; this.butter.count = this.berry.count = 0;
  }
  resize() {
    const p = this.canvas.parentElement, w = Math.max(1, p?.clientWidth ?? innerWidth), h = Math.max(1, p?.clientHeight ?? innerHeight);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.opt.pixel) * this.scale); this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }
  private placePickups(dt: number) {
    const s = this.session?.sim, t = this.now;
    T.BOXES.forEach((b, i) => { const up = !s || (s.boxT[i] === 0 && s.mode !== 'trial'); this.boxScale[i] = Math.max(0, Math.min(1, this.boxScale[i]! + (up ? dt * 4 : -dt * 14))); m4.compose(v.set(b.p[0]!, b.p[1]! - 0.5 + Math.sin(t * 2 + i) * 0.1, b.p[2]!), q.setFromAxisAngle(UP, Math.sin(t * 0.9 + i) * 0.35).multiply(q2.fromArray(b.q)), s3.setScalar(Math.max(1e-4, this.boxScale[i]! * RULES.boxScale))).multiply(this.boxBase); this.boxes.setMatrixAt(i, m4); });
    T.STARS.forEach((b, i) => { const up = !s || s.starT[i] === 0; this.starScale[i] = Math.max(0, Math.min(1, this.starScale[i]! + (up ? dt * 4 : -dt * 12))); m4.compose(v.set(b.p[0]!, b.p[1]! + Math.sin(t * 2.4 + i) * 0.1, b.p[2]!), q.setFromAxisAngle(UP, t * 1.8 + i).multiply(q2.fromArray(b.q)), s3.setScalar(Math.max(1e-4, this.starScale[i]!))).multiply(this.starBase); this.stars.setMatrixAt(i, m4); });
    this.boxes.instanceMatrix.needsUpdate = this.stars.instanceMatrix.needsUpdate = true;
  }
  event(e: SimEvent) {
    const g = this.glow, n = this.opt.particles, me = e.kart === this.session?.me, burst = (c: readonly [number, number, number], count: number, sp: number, size = 0.16) => { for (let i = 0; i < count * n; i++) g.spawn(e.x, e.y + 0.4, e.z, rnd(sp), Math.random() * sp, rnd(sp), 0.3 + Math.random() * 0.4, size, c, 1, { gravity: 14, stretch: 0.03 }); };
    const crumbs = (count: number, sp: number, c: readonly [number, number, number] = [0.5, 0.26, 0.12]) => { for (let i = 0; i < count * n; i++) this.dust.spawn(e.x + rnd(0.6), e.y + 0.2, e.z + rnd(0.6), rnd(sp), 2 + Math.random() * sp, rnd(sp), 0.45 + Math.random() * 0.3, 0.12 + Math.random() * 0.12, c, 1, { gravity: 26 }); };
    if (e.type === 'rail') { burst([1.6, 1, 0.4], Math.min(16, 4 + e.value), 5 + e.value * 0.3, 0.09); if (me) this.chase.hit(Math.min(0.2, e.value * 0.012)); this.karts[e.kart]?.kick(e.value * 0.06); }
    else if (e.type === 'bump') { burst([1.5, 1.2, 0.8], Math.min(12, 3 + e.value), 5, 0.1); if (me || e.other === this.session?.me) this.chase.hit(Math.min(0.25, e.value * 0.02)); this.karts[e.kart]?.kick(1); this.karts[e.other]?.kick(1); }
    else if (e.type === 'land') { crumbs(Math.min(10, e.value), 3); this.karts[e.kart]?.kick(e.value * 0.35); if (me && e.value > 7) this.chase.hit(0.06); }
    else if (e.type === 'hop') this.karts[e.kart]?.kick(-0.8);
    else if (e.type === 'tier') burst(TIER_COLORS[e.value as 1 | 2 | 3], 12, 5, 0.13);
    else if (e.type === 'boost') burst(TIER_COLORS[Math.max(1, Math.min(3, e.value)) as 1 | 2 | 3], 18, 7, 0.15);
    else if (e.type === 'trick') { burst([1.6, 1.3, 0.4], 22, 7, 0.15); if (me) burst([0.5, 1.2, 1.8], 14, 8, 0.13); }
    else if (e.type === 'pad') { burst([2, 0.9, 0.2], 26, 9, 0.16); this.karts[e.kart]?.kick(-1.1); if (me) this.chase.hit(0.09); }
    else if (e.type === 'star') burst([1.6, 1.2, 0.3], 9, 4, 0.13); else if (e.type === 'box') burst([0.3, 1.3, 1.6], 16, 6, 0.16);
    else if (e.type === 'hit' || e.type === 'pop') { burst([0.6, 0.7, 2], 18, 7, 0.2); crumbs(8, 5, [0.25, 0.3, 0.85]); if (me && e.type === 'hit') this.chase.hit(0.3); }
    else if (e.type === 'slip') crumbs(14, 4, [1, 0.8, 0.2]); else if (e.type === 'block') burst([1.8, 0.9, 0.2], 26, 8, 0.18); else if (e.type === 'bounce') burst([0.6, 0.7, 1.8], 5, 3, 0.12);
    else if (e.type === 'whisk') { const r = this.rings.reduce((a, b) => (a.t > b.t ? a : b)); r.t = 0; r.mesh.position.set(e.x, e.y + 0.5, e.z); T.normalAt(this.session!.sim.states[e.kart]!.s, d as never); r.mesh.quaternion.setFromUnitVectors(UP, d); }
  }
  update(dt: number, events: SimEvent[]) {
    this.now += dt; time.value = this.now; pixel.value = (2 * Math.tan((this.camera.fov * Math.PI) / 360)) / Math.max(1, this.canvas.height); const s = this.session;
    if (s) {
      for (const e of events) this.event(e);
      const sim = s.sim, n = this.opt.particles; this.emitAcc += dt * 60; const emit = this.emitAcc >= 1; if (emit) this.emitAcc %= 1; this.flames.begin();
      this.karts.forEach((k, i) => {
        const st = sim.states[i]!, vw = sim.views[i]!, p = s.pose(i, this.poses[i]!); k.root.position.set(p.x, p.y, p.z); k.root.quaternion.set(p.qx, p.qy, p.qz, p.qw); const dist = this.camera.position.distanceTo(k.root.position); k.update(st, vw, dt, i === s.me || this.orbit ? 0 : dist, this.opt.detail); k.coat(dist, vw, dt); if (i !== s.me && !this.orbit && !this.chase.back && dist < 11) { const f = this.camera.getWorldDirection(d), me = this.poses[s.me]!, ax = k.root.position, c = this.camera.position, near = (ax.x - c.x) * f.x + (ax.y - c.y) * f.y + (ax.z - c.z) * f.z, mine = (me.x - c.x) * f.x + (me.y - c.y) * f.y + (me.z - c.z) * f.z; if (near < mine * 0.68) k.root.visible = false; } // a rival between lens and player would hide the road
        if (!sim.active[i]) { k.root.visible = false; this.blobs.set(i, v, q, 9, false); return; }
        const deck = { s: 0, lat: 0, y: 0 }; T.project(p.x, p.z, st.s, deck); const rp = T.rampAt(deck.s, deck.lat); if (rp) deck.y += T.rampHeight(rp, deck.s) + 0.05; const over = Math.abs(deck.lat) < T.HALF_WIDTH && p.y > deck.y - 0.5; T.normalAt(deck.s, d as never); q2.setFromUnitVectors(UP, d).multiply(q.setFromAxisAngle(UP, Math.atan2(2 * (p.qx * p.qz + p.qw * p.qy), 1 - 2 * (p.qx ** 2 + p.qy ** 2)))); this.blobs.set(i, v.set(p.x, deck.y + 0.03, p.z), q2, Math.max(0, p.y - deck.y), over && k.root.visible);
        const boosting = st.boostT > 0 || st.jetT > 0, base = Math.max(0.12, vw.throttle * 0.55 + Math.min(0.2, vw.speed * 0.006)), power = st.fallT > 0 || st.hitT > 0 ? 0 : boosting ? 1 : base;
        if (dist < 90 && k.root.visible) k.sockets.forEach((c, j) => {
          v.set(...c.p); k.flip.localToWorld(v); d.set(0, c.up, -1).normalize().applyQuaternion(k.root.quaternion);
          this.flames.add(v, d, c.r * KART_SCALE * (boosting ? 1.35 : 0.8), boosting ? (st.jetT > 0 ? 2.5 : 1.9) : 0.25 + base * 0.6, power, boosting ? 1 : 0, st.jetT > 0 ? 0 : boosting ? 1 : 0, i * 3 + j);
          if (emit && boosting && dist < 45) this.glow.spawn(v.x, v.y, v.z, d.x * 7 + rnd(1.5) + st.vx * 0.5, d.y * 7 + rnd(1.5) + 1, d.z * 7 + rnd(1.5) + st.vz * 0.5, 0.25 + Math.random() * 0.2, 0.09, st.jetT > 0 ? [2, 0.9, 0.3] : [0.5, 1.1, 2], 1, { stretch: 0.035, gravity: 5 });
        });
        // Rear tyres: skids, dust and drift-tier sparks.
        const sliding = vw.grounded && (st.drift !== 0 || Math.abs(vw.slip) > 0.16 || (vw.brake > 0.5 && vw.speed > 8) || st.slickT > 0);
        for (const [j, x] of [[0, 1], [1, -1]] as const) {
          v.set(x * 1.34, 0.02, -1.05); k.root.localToWorld(v);
          if (sliding && dist < 70) { const h = Math.hypot(st.vx, st.vz) || 1; this.skids.add(i * 2 + j, v.x, v.y, v.z, -st.vz / h, st.vx / h, Math.min(0.62, 0.3 + Math.abs(vw.slip) * 0.6), this.now); } else this.skids.lift(i * 2 + j);
          if (emit && sliding && dist < 50 && Math.random() < 0.5 * n) this.dust.spawn(v.x, v.y + 0.1, v.z, rnd(1.2) + st.vx * 0.2, 1 + Math.random(), rnd(1.2) + st.vz * 0.2, 0.45, 0.5, [0.86, 0.72, 0.56], 0.2, { grow: 1.8, drag: 2 });
          if (emit && st.drift && vw.grounded && dist < 50) { const c = TIER_COLORS[st.tier as 0 | 1 | 2 | 3]; for (let a = 0; a < (st.tier ? 2 : 1); a++) if (Math.random() < 0.8) this.glow.spawn(v.x, v.y + 0.12, v.z, st.vx * 0.35 + rnd(2.4), 2 + Math.random() * 3.2, st.vz * 0.35 + rnd(2.4), 0.2 + Math.random() * 0.22, st.tier ? 0.12 : 0.07, [c[0] * 1.7, c[1] * 1.7, c[2] * 1.7], 1, { gravity: 18, stretch: 0.03 }); }
        }
        const sh = this.shields[i]!, mg = this.magnets[i]!; sh.visible = st.shieldT > 0 && (st.shieldT > 1.5 || Math.floor(st.shieldT * 8) % 2 === 0); if (sh.visible) sh.position.set(p.x, p.y + 1, p.z); mg.visible = st.magnetT > 0; if (mg.visible) { mg.position.set(p.x, p.y + 3 + Math.sin(this.now * 5) * 0.1, p.z); mg.rotation.y = this.now * 3; }
      });
      this.flames.end(); sim.butters.forEach((b, i) => { T.normalAt(b.s, d as never); m4.compose(v.set(b.x, b.y, b.z), q.setFromUnitVectors(UP, d), s3.setScalar(Math.min(1, (RULES.butterLife - b.life) * 5 + 0.1, b.life * 2))); this.butter.setMatrixAt(i, m4); }); this.butter.count = Math.min(RULES.maxButter, sim.butters.length); this.butter.instanceMatrix.needsUpdate = true;
      sim.berries.slice(0, RULES.maxBerries).forEach((b, i) => { m4.compose(v.set(b.x, b.y, b.z), q.setFromAxisAngle(d.set(b.vz, 0, -b.vx).normalize(), this.now * 16), s3.setScalar(1)); this.berry.setMatrixAt(i, m4); if (emit) this.glow.spawn(b.x, b.y, b.z, 0, 0.5, 0, 0.3, 0.34, [0.35, 0.45, 1.4], 0.5, { grow: -0.6 }); }); this.berry.count = Math.min(RULES.maxBerries, sim.berries.length); this.berry.instanceMatrix.needsUpdate = true;
      if (this.orbit) { const p = this.poses[this.orbit.focus]!, tall = this.camera.aspect < 0.95, r = tall ? 8.4 : 7.2, a = Math.atan2(2 * (p.qx * p.qz + p.qw * p.qy), 1 - 2 * (p.qx ** 2 + p.qy ** 2)) + this.orbit.yaw + Math.sin(this.now * 0.35) * 0.12;
        // Three-quarter front view, framed clear of the menu column (or above it on phones).
        this.camera.position.set(p.x + Math.sin(a) * r, p.y + 2.3, p.z + Math.cos(a) * r); this.camera.up.copy(UP); const shift = tall ? 0 : -1.5; this.camera.lookAt(p.x + Math.cos(a) * shift, p.y + (tall ? -1.3 : 0.75), p.z - Math.sin(a) * shift); if (this.camera.fov !== 46) { this.camera.fov = 46; this.camera.updateProjectionMatrix(); } }
      else if (this.poses[s.me]) this.chase.update(this.camera, this.poses[s.me]!, sim.states[s.me]!, sim.views[s.me]!, dt);
    } else { const a = this.now * 0.035; this.camera.position.set(-100 + Math.sin(a) * 88, 21, 6 + Math.cos(a) * 78); this.camera.lookAt(-100, 4, 4); }
    for (const r of this.rings) { r.t += dt; r.mesh.visible = r.t < 0.45; if (r.mesh.visible) { const f = r.t / 0.45; r.mesh.scale.setScalar(1 + RULES.whiskRadius * (1 - (1 - f) ** 2)); (r.mesh.userData.u as { value: number }).value = 1 - f; } }
    const mine = s && !this.orbit ? s.sim.views[s.me]!.speed : 0, want = this.chase.reduced || this.chase.back || !mine ? 0 : Math.max(0, Math.min(1, (mine - tuning.topSpeed * 0.67) / (tuning.topSpeed * 0.39))) * 0.3 + this.chase.boost * 0.7;
    this.rushNow += (want - this.rushNow) * (1 - Math.exp(-(want > this.rushNow ? 12 : 4) * dt)); this.rush.value = this.rushNow * 0.17; this.look.shutter.value = this.chase.reduced ? 0 : 0.55 + this.rushNow * 0.5; this.lines.update(this.camera, mine, this.rushNow, dt);
    if (this.boxes) this.placePickups(dt); this.glow.update(dt); this.dust.update(dt); this.aimSun();
  }
  /** One tight shadow box ahead of the camera, snapped to texels so edges do not crawl. */
  private aimSun() {
    const b = this.opt.box, f = this.camera.getWorldDirection(d), h = Math.hypot(f.x, f.z) || 1, cx = this.camera.position.x + (f.x / h) * b * 0.72, cz = this.camera.position.z + (f.z / h) * b * 0.72, texel = (b * 2) / this.opt.shadow * 4;
    this.sun.target.position.set(Math.round(cx / texel) * texel, 0, Math.round(cz / texel) * texel); this.sun.position.copy(this.sun.target.position).addScaledVector(SUN, 190); this.sun.target.updateMatrixWorld();
  }
  render() { if (this.pipeline) this.pipeline.render(); else this.renderer.render(this.scene, this.camera); const i = this.renderer.info.render; this.info.calls = i.drawCalls; this.info.tris = i.triangles; }
  /** Rolling frame statistics and resolution scaling. Physics never reads any of this. */
  tickStats(ms: number) {
    const f = this.frame; f.ms[f.n++ % f.ms.length] = ms; if (!this.adaptive || ms > 250) return;
    if (ms > 19.5) this.slow++; else this.slow = Math.max(0, this.slow - 0.34); if (ms < 17.4) this.fast++; else this.fast = 0;
    if (this.slow > 45 && this.scale > 0.6) { this.scale = Math.max(0.6, this.scale - 0.12); this.slow = 0; this.fast = -1200; this.resize(); } else if (this.fast > 900 && this.scale < 1) { this.scale = Math.min(1, this.scale + 0.06); this.fast = 0; this.resize(); }
  }
  stats() {
    const n = Math.min(this.frame.n, this.frame.ms.length), a = Array.from(this.frame.ms.subarray(0, n)).sort((x, y) => x - y), at = (p: number) => +(a[Math.min(n - 1, Math.floor(n * p))] ?? 0).toFixed(2), i = this.renderer.info;
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory; return { backend: this.backend, adapter: this.adapter, tier: this.tier, scale: +this.scale.toFixed(2), size: [this.canvas.width, this.canvas.height], p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1), stalls: a.filter((x) => x > 50).length, calls: this.info.calls, triangles: this.info.tris, geometries: i.memory.geometries, textures: i.memory.textures, heapMB: mem ? Math.round(mem.usedJSHeapSize / 1e6) : null };
  }
  /** Collider wireframe from Rapier itself, to check rails and deck against the mesh. */
  toggleDebug(on: boolean) { if (!on) { this.debug?.removeFromParent(); this.debug = null; return; } this.debug = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false })); this.debug.frustumCulled = false; this.scene.add(this.debug); }
  updateDebug() { if (!this.debug || !this.session) return; const b = this.session.sim.world.debugRender(); this.debug.geometry.dispose(); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(b.vertices.slice(), 3)); const c = new Float32Array((b.colors.length / 4) * 3); for (let i = 0; i < b.colors.length / 4; i++) c.set(b.colors.subarray(i * 4, i * 4 + 3), i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); this.debug.geometry = g; }
  dispose() { this.ro?.disconnect(); void this.renderer.setAnimationLoop(null); this.renderer.dispose(); }
}
export const castOf = (n: KartName) => CAST.find((c) => c.name === n)!;
