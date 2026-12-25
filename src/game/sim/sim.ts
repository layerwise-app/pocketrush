import R from '@dimforge/rapier3d-compat';
import { specOf, type Spec } from './karts';
import { DT, FINISH_WINDOW, HZ, LAP_LIMIT, LAPS, tuning } from './tuning';
import * as T from './track';
import { RULES, rollItem } from './items';
import { copyState, ITEMS, itemId, KartState, KartView, neutral, type Berry, type Butter, type EventType, type Input, type Mode, type Phase, type SimEvent } from './types';

const WHEELS = [[1.0, 0.78], [-1.0, 0.78], [1.0, -0.8], [-1.0, -0.8]] as const; // +x is the driver's left, +z forward
const COM = 0.3, SCENERY = 1, KART = 2, GHOST = 4, RAMP = 8; // ramps are felt by the wheels only, so nobody can wedge against one
const groups = (member: number, filter: number) => (member << 16) | filter;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const ease = (rate: number) => 1 - Math.exp(-rate * DT);
const v0 = { x: 0, y: 0, z: 0 }, v1 = { x: 0, y: 0, z: 0 }, nrm = { x: 0, y: 1, z: 0 }, tan = { x: 0, y: 0, z: 0 }, q0 = { x: 0, y: 0, z: 0, w: 1 };
const proj: T.Projection = { s: 0, lat: 0, y: 0 };

let ready: Promise<void> | undefined;
export const loadPhysics = () => (ready ??= R.init());

export type SimOptions = { karts: number; /** Kart names in grid order; anything unknown gets average ratings. */ models?: string[]; mode?: Mode; seed?: number; laps?: number; /** False on network guests. */ authority?: boolean; stars?: boolean };

export class Sim {
  world: R.World;
  states: KartState[] = [];
  views: KartView[] = [];
  inputs: Input[] = [];
  /** False when a guest shows this kart as an interpolated proxy. */
  driven: boolean[] = [];
  active: boolean[] = [];
  specs: Spec[] = [];
  bodies: R.RigidBody[] = [];
  colliders: R.Collider[] = [];
  berries: Berry[] = [];
  butters: Butter[] = [];
  boxT = new Float32Array(T.BOXES.length);
  starT = new Float32Array(T.STARS.length);
  events: SimEvent[] = [];
  tick = 0; phase: Phase = 'grid'; countdown = 0; raceTick = 0; mute = false;
  readonly mode: Mode; readonly laps: number; readonly authority: boolean;
  private queue = new R.EventQueue(true);
  private kinds = new Map<number, number>(); // collider handle -> kart index, or -1 rail, -2 deck
  private nextId = 1; private rng: number; private ray = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  private lastContact = new Map<string, number>();
  private jumpStart: number[] = [];

  constructor(o: SimOptions) {
    this.mode = o.mode ?? 'race'; this.laps = o.laps ?? LAPS; this.authority = o.authority ?? true; this.rng = o.seed ?? 1;
    this.world = new R.World({ x: 0, y: -tuning.gravity, z: 0 });
    this.world.timestep = DT;
    const deck = T.deckMesh();
    const flags = R.TriMeshFlags.FIX_INTERNAL_EDGES | R.TriMeshFlags.MERGE_DUPLICATE_VERTICES;
    const dc = this.world.createCollider(R.ColliderDesc.trimesh(deck.v, deck.idx, flags).setFriction(0.05).setFrictionCombineRule(R.CoefficientCombineRule.Min).setRestitution(0).setCollisionGroups(groups(SCENERY, KART | GHOST)));
    this.kinds.set(dc.handle, -2);
    this.buildRails(); this.buildRamps();
    for (let i = 0; i < o.karts; i++) this.addKart(i, specOf(o.models?.[i]));
    this.world.step(this.queue); // builds the query structures before the first wheel ray
    this.placeGrid();
  }
  random() { this.rng = (this.rng * 1664525 + 1013904223) >>> 0; return this.rng / 4294967296; }
  dispose() { this.queue.free(); this.world.free(); }

  private buildRails() {
    // Taller than the model (1.3), so a hop or a bump against a guard never tips a kart over it.
    const seg = 3, a = { x: 0, y: 0, z: 0 }, b = { x: 0, y: 0, z: 0 }, thick = 0.5, tall = 1.6;
    for (const g of T.RAILS) for (let i = g.start; i < g.end; i += seg) {
      const e = Math.min(g.end, i + seg);
      // Inner face follows the modelled rail face; the depth extends outwards for tunnelling margin.
      T.pointAt(i, g.side * (T.RAIL_FACE + thick), 0.07 + tall, a); T.pointAt(e, g.side * (T.RAIL_FACE + thick), 0.07 + tall, b);
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, l = Math.hypot(dx, dy, dz);
      const yaw = Math.atan2(dx, dz), pitch = -Math.asin(dy / l), cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2);
      const c = this.world.createCollider(R.ColliderDesc.cuboid(thick, tall, l / 2 + 0.02).setTranslation((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2)
        .setRotation({ x: cy * sp, y: sy * cp, z: -sy * sp, w: cy * cp }).setFriction(0.02).setFrictionCombineRule(R.CoefficientCombineRule.Min)
        .setRestitution(tuning.railRestitution).setRestitutionCombineRule(R.CoefficientCombineRule.Min).setCollisionGroups(groups(SCENERY, KART | GHOST)));
      this.kinds.set(c.handle, -1);
    }
  }
  private buildRamps() {
    const p = { x: 0, y: 0, z: 0 }, steps = 12;
    for (const r of T.RAMPS) {
      const v = new Float32Array((steps + 1) * 6), idx = new Uint32Array(steps * 6);
      for (let i = 0; i <= steps; i++) {
        const s = r.s + (r.len * i) / steps; for (const k of [0, 1]) { T.pointAt(s, r.lat + (k ? r.half : -r.half), T.rampHeight(r, s), p); v.set([p.x, p.y, p.z], (i * 2 + k) * 3); }
        if (i < steps) idx.set([i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2], i * 6);
      }
      this.kinds.set(this.world.createCollider(R.ColliderDesc.trimesh(v, idx).setCollisionGroups(groups(RAMP, KART | GHOST))).handle, -2);
    }
  }
  private addKart(i: number, spec: Spec) {
    const w = spec.mass; this.specs.push(spec);
    const body = this.world.createRigidBody(R.RigidBodyDesc.dynamic().setCanSleep(false).setCcdEnabled(true).setLinearDamping(0).setAngularDamping(0.4)
      .setAdditionalMassProperties(w, { x: 0, y: COM, z: 0 }, { x: 0.95 * w, y: 1.15 * w, z: 0.8 * w }, { x: 0, y: 0, z: 0, w: 1 }));
    const c = this.world.createCollider(R.ColliderDesc.roundCuboid(0.83, 0.2, 1.05, 0.3).setTranslation(0, 0.72, 0).setDensity(0).setFriction(0.05)
      .setFrictionCombineRule(R.CoefficientCombineRule.Min).setRestitution(tuning.kartRestitution).setRestitutionCombineRule(R.CoefficientCombineRule.Min)
      .setCollisionGroups(groups(KART, SCENERY | KART)).setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(30), body);
    this.kinds.set(c.handle, i);
    this.bodies.push(body); this.colliders.push(c); this.states.push(new KartState()); this.views.push(new KartView());
    this.inputs.push(neutral()); this.driven.push(true); this.active.push(true); this.jumpStart.push(-1);
  }
  placeGrid() {
    for (let i = 0; i < this.states.length; i++) {
      const s = T.wrap(T.START - (5 + i * 3.1) / T.STEP), lat = i % 2 ? 4.2 : -4.2;
      const k = copyState(new KartState(), this.states[i]!);
      this.place(k, s, lat, 0); k.prog = T.delta(T.START, s); k.place = i + 1; k.lapTick = 0;
      this.pushState(i);
    }
  }
  private place(k: KartState, s: number, lat: number, speed: number) {
    T.pointAt(s, lat, 0.06, v0); T.tangentAt(s, tan);
    const yaw = Math.atan2(tan.x, tan.z), pitch = -Math.asin(tan.y), cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2);
    k.x = v0.x; k.y = v0.y; k.z = v0.z; k.qx = cy * sp; k.qy = sy * cp; k.qz = -sy * sp; k.qw = cy * cp;
    k.vx = tan.x * speed; k.vy = tan.y * speed; k.vz = tan.z * speed; k.wx = k.wy = k.wz = 0;
    k.s = s; k.lat = lat; k.safeS = s; k.safeLat = lat;
  }
  /** Copy a state into its rigid body (after a respawn, a snapshot or a rewind). */
  pushState(i: number) {
    const k = this.states[i]!, b = this.bodies[i]!;
    b.setTranslation({ x: k.x, y: k.y, z: k.z }, true); b.setRotation({ x: k.qx, y: k.qy, z: k.qz, w: k.qw }, true);
    b.setLinvel({ x: k.vx, y: k.vy, z: k.vz }, true); b.setAngvel({ x: k.wx, y: k.wy, z: k.wz }, true);
  }
  private pullState(i: number) {
    const k = this.states[i]!, b = this.bodies[i]!;
    const p = b.translation(v0); k.x = p.x; k.y = p.y; k.z = p.z;
    const q = b.rotation(q0); k.qx = q.x; k.qy = q.y; k.qz = q.z; k.qw = q.w;
    const v = b.linvel(v0); k.vx = v.x; k.vy = v.y; k.vz = v.z;
    const w = b.angvel(v0); k.wx = w.x; k.wy = w.y; k.wz = w.z;
  }
  emit(type: EventType, kart: number, value = 0, other = -1, at?: { x: number; y: number; z: number }) {
    if (this.mute) return;
    const p = at ?? this.states[kart] ?? v0;
    this.events.push({ id: this.nextId++, tick: this.tick, type, kart, other, value, x: p.x, y: p.y, z: p.z });
  }
  startCountdown(seconds = 3.6) { this.phase = 'countdown'; this.countdown = seconds; }

  step() {
    this.tick++;
    if (this.phase === 'countdown') {
      const before = Math.ceil(this.countdown); this.countdown -= DT;
      for (let i = 0; i < this.states.length; i++) this.jumpStart[i] = this.inputs[i]!.throttle > 0.5 ? (this.jumpStart[i]! < 0 ? this.countdown : this.jumpStart[i]!) : -1;
      if (this.countdown <= 0) {
        this.phase = 'race'; this.raceTick = this.tick; this.emit('go', -1);
        this.states.forEach((k, i) => { k.lapTick = this.tick; const j = this.jumpStart[i]!; if (j > 0.05 && j < 0.75 && this.driven[i]) { k.boostT = tuning.startBoost; this.emit('boost', i, 1); } });
      } else if (Math.ceil(this.countdown) !== before && before <= 4) this.emit('count', -1, Math.ceil(this.countdown));
    }
    for (let i = 0; i < this.states.length; i++) if (this.active[i] && this.driven[i]) this.drive(i);
    this.world.step(this.queue);
    for (let i = 0; i < this.states.length; i++) if (this.active[i] && this.driven[i]) { this.pullState(i); this.track(i); }
    this.contacts();
    if (this.authority) { this.stepItems(); this.standings(); }
  }

  /** Suspension, tyres, yaw and drift for one kart, applied to its rigid body before the solver runs. */
  private drive(i: number) {
    const k = this.states[i]!, view = this.views[i]!, b = this.bodies[i]!, t = tuning, spec = this.specs[i]!, raw = this.inputs[i]!;
    const frozen = this.phase !== 'race' && this.phase !== 'done', done = (k.finish > 0 || this.phase === 'done') && this.mode === 'race';
    for (const key of ['boostT', 'jetT', 'slickT', 'bumpT', 'hitT', 'immuneT', 'shieldT', 'magnetT', 'hopT', 'trickT'] as const) if (k[key] > 0) k[key] = Math.max(0, k[key] - DT);
    if (k.ghostT > 0) { k.ghostT = Math.max(0, k.ghostT - DT); }
    const solid = k.ghostT <= 0 && k.fallT <= 0;
    const want = solid ? groups(KART, SCENERY | KART) : groups(GHOST, SCENERY);
    if (this.colliders[i]!.collisionGroups() !== want && (!solid || this.clear(i))) this.colliders[i]!.setCollisionGroups(want);
    if (k.fallT > 0) { k.fallT -= DT; if (k.fallT <= 0) { this.respawn(i); return; } }

    const stunned = k.hitT > 0, throttle = stunned || k.fallT > 0 ? 0 : raw.throttle, brake = frozen ? 1 : raw.brake;
    const steerIn = stunned ? 0 : raw.steer, rate = k.drift ? t.driftSteer * spec.stick : Math.abs(steerIn) < Math.abs(k.steer) || steerIn * k.steer < 0 ? t.steerFall : t.steerRise;
    k.steer += clamp(steerIn - k.steer, -rate * DT, rate * DT);
    view.throttle = frozen ? raw.throttle : throttle; view.brake = brake; view.steer = k.steer;

    // Body axes.
    const { qx, qy, qz, qw } = k;
    const ux = 2 * (qx * qy - qw * qz), uy = 1 - 2 * (qx * qx + qz * qz), uz = 2 * (qy * qz + qw * qx);
    const hx = 2 * (qx * qz + qw * qy), hy = 2 * (qy * qz - qw * qx), hz = 1 - 2 * (qx * qx + qy * qy);
    const lx = uy * hz - uz * hy, ly = uz * hx - ux * hz, lz = ux * hy - uy * hx;
    T.normalAt(k.s, nrm);
    const ramp = T.rampAt(k.s, k.lat);
    if (ramp) { T.tangentAt(k.s, tan); const g = T.rampSlope(ramp, k.s), nx = nrm.x - tan.x * g, ny = nrm.y - tan.y * g, nz = nrm.z - tan.z * g, l = Math.hypot(nx, ny, nz); nrm.x = nx / l; nrm.y = ny / l; nrm.z = nz / l; }

    // Four suspension probes. Own collider is excluded by filtering to scenery only.
    const omega = t.springHz * 2 * Math.PI, spring = (omega * omega) / 4, damp = (2 * t.damping * omega) / 4;
    const cx = k.x + ux * COM, cy = k.y + uy * COM, cz = k.z + uz * COM;
    let wheels = 0;
    for (let w = 0; w < 4; w++) {
      const [ox, oz] = WHEELS[w]!, o = this.ray.origin, d = this.ray.dir;
      o.x = k.x + lx * ox + ux * t.restLength + hx * oz; o.y = k.y + ly * ox + uy * t.restLength + hy * oz; o.z = k.z + lz * ox + uz * t.restLength + hz * oz;
      d.x = -ux; d.y = -uy; d.z = -uz;
      const hit = uy > 0.2 ? this.world.castRay(this.ray, t.restLength + t.droop, false, undefined, groups(KART, SCENERY | RAMP), undefined, b, this.isDeck) : null;
      const comp = hit ? t.restLength + t.droop - hit.timeOfImpact : 0;
      view.comp[w] = comp;
      if (!hit) continue;
      wheels++;
      const x = o.x + d.x * hit.timeOfImpact, y = o.y + d.y * hit.timeOfImpact, z = o.z + d.z * hit.timeOfImpact;
      const ax = x - cx, ay = y - cy, az = z - cz;
      const vn = (k.vx + k.wy * az - k.wz * ay) * nrm.x + (k.vy + k.wz * ax - k.wx * az) * nrm.y + (k.vz + k.wx * ay - k.wy * ax) * nrm.z;
      // Static sag sits exactly at restLength, so the wheels touch the wood at rest.
      const f = clamp((t.gravity / 4) * nrm.y + spring * (comp - t.droop) - damp * vn, 0, t.gravity * 2.2) * DT * spec.mass;
      v1.x = nrm.x * f; v1.y = nrm.y * f; v1.z = nrm.z * f; v0.x = x; v0.y = y; v0.z = z;
      b.applyImpulseAtPoint(v1, v0, true);
    }
    const grounded = wheels >= 2;
    const lv = b.linvel(v0); let vx = lv.x, vy = lv.y, vz = lv.z;
    const av = b.angvel(v1); let wx = av.x, wy = av.y, wz = av.z;
    if (grounded && !view.grounded && k.airT > 0.12) { const impact = Math.max(0, -view.airSpeed); if (impact > 2) this.emit('land', i, impact); }
    if (grounded && k.airT > 0.25) {
      if (k.trickT > 0) { k.boostT = Math.max(k.boostT, t.trickBoost); k.trickT = 0; this.emit('boost', i, 2); }
      if (raw.drift && !k.drift) k.hopT = 0.3; // holding the button through a landing goes straight into a drift
    }
    k.airT = grounded ? 0 : k.airT + DT; view.grounded = grounded; view.wheels = wheels;
    view.airSpeed = vx * nrm.x + vy * nrm.y + vz * nrm.z;

    // Drive frame: heading projected onto the surface, and its left.
    let fx = hx, fy = hy, fz = hz; const fd = fx * nrm.x + fy * nrm.y + fz * nrm.z;
    fx -= nrm.x * fd; fy -= nrm.y * fd; fz -= nrm.z * fd; const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
    const sx = nrm.y * fz - nrm.z * fy, sy = nrm.z * fx - nrm.x * fz, sz = nrm.x * fy - nrm.y * fx;
    let vf = vx * fx + vy * fy + vz * fz, vl = vx * sx + vy * sy + vz * sz; const vf0 = vf, vl0 = vl;
    const planar = Math.hypot(vf, vl), slip = planar > 2 && vf > 0 ? Math.atan2(vl, vf) : 0; // + = sliding left, nose pointing right
    view.speed = vf; view.slip = slip;
    let yaw = wx * nrm.x + wy * nrm.y + wz * nrm.z; const yaw0 = yaw;

    // Drift state machine.
    const pressed = raw.drift && !(k.held & 1);
    k.held = (k.held & ~1) | (raw.drift ? 1 : 0);
    if (!stunned && !frozen && k.fallT <= 0) {
      if (pressed && !k.drift && k.trickT <= 0 && vf > 14 && (grounded ? ramp : T.pastLip(k.s, k.lat))) { k.trickT = 2; this.emit('trick', i); }
      else if (pressed && grounded && vf > 4) { vx += nrm.x * t.hop; vy += nrm.y * t.hop; vz += nrm.z * t.hop; k.hopT = 0.55; this.emit('hop', i); }
      if (raw.drift && !k.drift && k.hopT > 0 && vf > t.driftMinSpeed && Math.abs(steerIn) > 0.25) { k.drift = Math.sign(steerIn); k.hopT = 0; k.charge = 0; k.tier = 0; this.emit('drift', i); }
    }
    if (k.drift) {
      const broke = stunned || k.slickT > 0 || k.fallT > 0 || vf < t.driftMinSpeed * 0.8 || brake > 0.5 || k.airT > 1.2;
      if (broke) { if (k.tier) this.emit('cancel', i); k.drift = 0; k.charge = 0; k.tier = 0; }
      else if (!raw.drift) {
        if (k.tier) { k.boostT = Math.max(k.boostT, [0, t.boostT1, t.boostT2, t.boostT3][k.tier]!); this.emit('boost', i, k.tier); }
        k.drift = 0; k.charge = 0; k.tier = 0;
      } else if (grounded && -slip * -k.drift > 0.14 && Math.abs(yaw) > 0.18) {
        // Charge needs real rear slip and real rotation, so it cannot be farmed parked or in a straight line.
        k.charge += DT * (0.75 + 0.5 * clamp(k.steer * k.drift, 0, 1));
        const tier = k.charge > t.driftTier3 ? 3 : k.charge > t.driftTier2 ? 2 : k.charge > t.driftTier1 ? 1 : 0;
        if (tier > k.tier) { k.tier = tier; this.emit('tier', i, tier); }
      }
    }

    const grip = (k.slickT > 0 ? t.slickGrip : 1) * (k.bumpT > 0 ? t.bumpGrip : 1) * spec.grip;
    if (grounded) {
      // Longitudinal.
      const boosting = k.boostT > 0 || k.jetT > 0;
      const top = (boosting ? t.boostSpeed : t.topSpeed) * spec.speed * (1 + Math.min(RULES.starCap, k.stars) * RULES.starSpeed);
      let a = 0;
      if (boosting && !stunned) a = vf < top ? t.boostAccel * clamp((top - vf) / 6, 0.05, 1) : 0;
      else if (throttle > 0 && vf < top) a = throttle * t.accel * spec.accel * clamp(1.08 - Math.max(0, vf / top) ** 1.7, 0.02, 1);
      if (throttle < 0.05 && !boosting) a -= Math.sign(vf) * Math.min(t.coast, Math.abs(vf) / DT);
      if (vf > top) a -= (vf - top) * t.overspeedDrag + 1.5;
      if (!k.drift && !boosting && vf > 8) a -= t.scrub * spec.scrub * Math.abs(k.steer);
      if (brake > 0) {
        if (vf > 0.4) a -= brake * t.brake;
        else if (!frozen) a -= brake * t.accel * clamp(1 + vf / t.reverseSpeed, 0, 1);
        else a = -vf / DT;
      }
      if (done) a = vf > 9 ? -9 : a;
      // Climbs keep most of their momentum: cancel part of the along-slope gravity.
      a += t.gravity * nrm.y * fy * t.slopeAssist * (frozen ? 1 / t.slopeAssist : 1);
      vf += a * DT;
      if (k.drift) {
        // Path curvature follows the stick; the body is held at a readable angle inside it.
        const lean = clamp(k.steer * k.drift, -1, 1), v = Math.max(planar, 1);
        const turn = t.driftTurnMin + (t.driftTurnMax * spec.drift - t.driftTurnMin) * ((lean + 1) / 2) ** 1.15;
        const path = -k.drift * Math.min(turn, (t.driftGrip * Math.min(1.1, grip) * spec.handling) / v); // + yaw = left
        const c = Math.cos(path * DT), s = Math.sin(path * DT);
        const nf = vf * c - vl * s, nl = vf * s + vl * c; vf = nf - t.driftDrag * DT; vl = nl;
        const target = k.drift * (t.driftSlip + t.driftSlipRange * lean); // nose inside => velocity slides outward
        yaw += (path - (target - slip) * t.driftSwing - yaw) * ease(t.yawResponse);
      } else {
        const v = Math.abs(vf), turn = Math.min(v / t.minRadius, t.steerGrip / Math.max(v, 1)) * spec.handling * (1 + (brake > 0.2 && vf > 6 ? t.brakeTurnIn : 0));
        yaw += (-k.steer * turn * Math.sign(vf || 1) - yaw) * ease(t.yawResponse * spec.handling * (k.slickT > 0 || k.bumpT > 0 ? 0.35 : 1));
        const dv = -vl * ease(t.lateralResponse), max = t.lateralGrip * grip * DT; vl += clamp(dv, -max, max);
      }
    } else {
      // Some steering in the air, so a jump can be aimed at its landing.
      const turn = -k.steer * t.airTurn * DT, c = Math.cos(turn), s = Math.sin(turn), nf = vf * c - vl * s; vl = vf * s + vl * c; vf = nf;
      yaw += (-(k.drift || k.steer) * t.airTurn - yaw) * ease(4);
      // Settle pitch and roll towards the deck for a clean landing.
      const ex = uy * nrm.z - uz * nrm.y, ey = uz * nrm.x - ux * nrm.z, ez = ux * nrm.y - uy * nrm.x, g = 26 * DT, d = Math.exp(-5 * DT);
      wx = wx * d + ex * g; wy = wy * d + ey * g; wz = wz * d + ez * g; const y1 = wx * nrm.x + wy * nrm.y + wz * nrm.z; yaw += y1 - yaw0; 
      wx += nrm.x * (yaw - y1); wy += nrm.y * (yaw - y1); wz += nrm.z * (yaw - y1);
    }
    if (stunned) yaw = grounded ? 7.5 * Math.min(1, k.hitT * 2.2) : yaw;
    if (k.bumpT > 0 && !stunned) yaw = clamp(yaw, -3, 3); // shoves move karts, they do not spin them out
    if (view.rail > 0) {
      // A scraping kart is turned along the rail instead of digging its nose in.
      view.rail = Math.max(0, view.rail - DT * 5); T.tangentAt(k.s, tan);
      const dir = Math.sign(vf || 1), cross = (fz * tan.x - fx * tan.z) * dir * Math.sign(fx * tan.x + fz * tan.z);
      const side = Math.sign(k.lat); if (cross * side > 0) yaw += cross * t.railAlign * DT * 8;
    }
    vx += fx * (vf - vf0) + sx * (vl - vl0); vy += fy * (vf - vf0) + sy * (vl - vl0); vz += fz * (vf - vf0) + sz * (vl - vl0);
    if (grounded) { const d = yaw - yaw0; wx += nrm.x * d; wy += nrm.y * d; wz += nrm.z * d; }
    view.yawRate = yaw;
    v0.x = vx; v0.y = vy; v0.z = vz; b.setLinvel(v0, true); v1.x = wx; v1.y = wy; v1.z = wz; b.setAngvel(v1, true);

    // Item button. Jet is predicted by guests; everything else is settled by the host.
    const use = raw.item && !(k.held & 2); k.held = (k.held & ~2) | (raw.item ? 2 : 0);
    if (k.rollT > 0) { k.rollT -= DT; if (k.rollT <= 0) { k.rollT = 0; this.emit('ready', i, k.item); } }
    else if (use && k.item && !stunned && !frozen && k.fallT <= 0) {
      if (ITEMS[k.item - 1] === 'jet') { k.jetT = t.jetTime; k.item = 0; this.emit('jet', i); } else if (this.authority) this.useItem(i, raw.back || raw.brake > 0.5);
    }
  }
  private isDeck = (c: R.Collider) => this.kinds.get(c.handle) === -2;

  /** Route position, safe point, falls, ordered gates and laps. */
  private track(i: number) {
    const k = this.states[i]!, view = this.views[i]!;
    const was = k.s; T.project(k.x, k.z, k.s, proj); k.s = proj.s; k.lat = proj.lat;
    const moved = T.delta(was, k.s);
    if (k.fallT <= 0) k.prog += moved;
    if (view.grounded && Math.abs(k.lat) < 9.5 && k.hitT <= 0 && view.speed > 2 && k.fallT <= 0) { k.safeS = k.s; k.safeLat = k.lat; }
    if (k.fallT <= 0 && (k.y < proj.y - 2.6 || k.y < T.TABLE_Y + 1)) { k.fallT = RULES.respawn; k.drift = 0; k.charge = 0; k.tier = 0; this.emit('fall', i); }
    // Boost pads belong to the predicted motion, so guests feel them without waiting for the host.
    const over = view.grounded && k.fallT <= 0 && k.hitT <= 0 && view.speed > 1 && this.phase === 'race' && (T.onPad(k.s, k.lat) || !!T.rampAt(k.s, k.lat));
    if (over) { k.boostT = Math.max(k.boostT, tuning.padTime); if (!view.pad) this.emit('pad', i); }
    view.pad = over;
    const facing = view.speed * moved; k.wrongT = moved < -0.02 && facing < 0 ? Math.min(2, k.wrongT + DT) : Math.max(0, k.wrongT - DT * 3);
    if (this.phase !== 'race') return;
    // Gates are directional and must be taken in order; each lies GATES-th of a lap further than the last.
    const next = (k.gate * T.N) / T.GATES;
    if (k.prog >= next && moved > 0) {
      k.gate++;
      if ((k.gate - 1) % T.GATES === 0) {
        const lap = (k.gate - 1) / T.GATES;
        if (lap === 0) { k.lap = 1; k.lapTick = this.tick; }
        else {
          // Interpolate the crossing inside the tick so close finishes are ordered correctly.
          const at = this.tick - clamp((k.prog - next) / Math.max(moved, 1e-6), 0, 1), time = at - k.lapTick;
          k.last = time; k.best = k.best ? Math.min(k.best, time) : time; k.lapTick = at; k.lap = lap + 1;
          if (this.mode === 'race' && lap >= this.laps && !k.finish) { k.finish = at - this.raceTick; k.lap = this.laps; this.emit('finish', i, k.finish); }
          else this.emit('lap', i, time);
        }
      }
    }
  }
  /** Rail and kart contacts reported by the solver, used for grip loss and effects. */
  private contacts() {
    this.queue.drainContactForceEvents((e) => {
      const a = this.kinds.get(e.collider1()) ?? -3, b = this.kinds.get(e.collider2()) ?? -3, f = e.totalForceMagnitude() * DT;
      const kart = Math.max(a, b), other = Math.min(a, b);
      if (kart < 0) return;
      const k = this.states[kart]!, view = this.views[kart]!;
      const m = this.specs[kart]!.mass; if (other === -1) { view.rail = 1; this.report('rail', kart, -1, f / m, 0.16); if (k.drift && f / m > 14) { k.drift = 0; k.charge = 0; k.tier = 0; } }
      else if (other >= 0) {
        if (f > 1.2) { const hold = (mass: number) => Math.min(0.28, 0.06 + (f / mass) * 0.02), o = this.states[other]!; k.bumpT = Math.max(k.bumpT, hold(m)); o.bumpT = Math.max(o.bumpT, hold(this.specs[other]!.mass)); }
        this.report('bump', kart, other, f, 0.22);
      }
    });
  }
  private report(type: 'rail' | 'bump', a: number, b: number, value: number, gap: number) {
    if (value < 0.6) return;
    const key = type + a + '_' + b, last = this.lastContact.get(key) ?? -1e9;
    if (this.tick - last < gap * HZ) return;
    this.lastContact.set(key, this.tick);
    const k = this.states[a]!, o = this.states[b];
    if (o) this.emit(type, a, value, b, { x: (k.x + o.x) / 2, y: (k.y + o.y) / 2 + 0.6, z: (k.z + o.z) / 2 });
    else { T.pointAt(k.s, Math.sign(k.lat) * T.RAIL_FACE, 0.8, v0); this.emit(type, a, value, b, v0); }
  }
  private clear(i: number, x = this.states[i]!.x, y = this.states[i]!.y, z = this.states[i]!.z, r = 3) {
    return this.states.every((o, j) => j === i || !this.active[j] || o.fallT > 0 || (o.x - x) ** 2 + (o.y - y) ** 2 + (o.z - z) ** 2 > r * r);
  }
  respawn(i: number) {
    const k = this.states[i]!;
    // Step back a little, never forward, and take the first lane nobody occupies.
    const back = T.wrap(k.safeS - 5), moved = T.delta(k.s, back);
    let lane = clamp(k.safeLat, -6, 6);
    for (const l of [lane, 0, -5, 5, -2.5, 2.5, -8, 8]) { T.pointAt(back, l, 0, v0); if (this.clear(i, v0.x, v0.y, v0.z, 3.4)) { lane = l; break; } }
    const drop = Math.min(0, moved);
    this.place(k, back, lane, 16); k.prog += moved > 0 ? 0 : drop;
    k.fallT = 0; k.ghostT = RULES.protection; k.immuneT = RULES.protection; k.boostT = k.jetT = k.slickT = k.hitT = k.airT = k.trickT = 0; k.steer = 0; k.drift = 0; k.wrongT = 0;
    this.pushState(i); this.emit('respawn', i);
  }

  // ---- Items (host only) ----
  private useItem(i: number, back: boolean) {
    const k = this.states[i]!, name = ITEMS[k.item - 1]!; k.item = 0;
    const hx = 2 * (k.qx * k.qz + k.qw * k.qy), hz = 1 - 2 * (k.qx ** 2 + k.qy ** 2), h = Math.hypot(hx, hz) || 1, dx = hx / h, dz = hz / h;
    if (name === 'shield') { k.shieldT = RULES.shield; this.emit('shield', i); }
    else if (name === 'magnet') { k.magnetT = RULES.magnet; this.emit('magnet', i); }
    else if (name === 'butter') {
      T.project(k.x - dx * 2.6, k.z - dz * 2.6, k.s, proj);
      if (this.butters.length >= RULES.maxButter) this.butters.shift();
      if (Math.abs(proj.lat) < T.HALF_WIDTH) { const m = { id: this.nextId++, owner: i, x: k.x - dx * 2.6, y: proj.y, z: k.z - dz * 2.6, s: proj.s, life: RULES.butterLife, arm: RULES.butterArm }; this.butters.push(m); this.emit('butter', i, m.id, -1, m); }
    } else if (name === 'berry') {
      const d = back ? -1 : 1, sp = RULES.berrySpeed + (back ? -10 : Math.max(0, (k.vx * dx + k.vz * dz) * 0.25));
      if (this.berries.length >= RULES.maxBerries) this.berries.shift();
      this.berries.push({ id: this.nextId++, owner: i, x: k.x + dx * d * 2.2, y: k.y + 0.8, z: k.z + dz * d * 2.2, vx: dx * d * sp, vz: dz * d * sp, s: k.s, life: RULES.berryLife, bounces: 0, h: 0.9, vh: 3 }); this.emit('berry', i);
    } else if (name === 'whisk') {
      this.emit('whisk', i);
      this.states.forEach((o, j) => {
        const x = o.x - k.x, z = o.z - k.z, r = Math.hypot(x, z);
        if (j === i || !this.active[j] || r > RULES.whiskRadius || Math.abs(o.y - k.y) > 3 || o.immuneT > 0 || o.fallT > 0) return;
        if (this.block(j)) return;
        const push = (RULES.whiskPush / Math.sqrt(this.specs[j]!.mass) * (1 - (0.55 * r) / RULES.whiskRadius)) / (r || 1);
        o.vx += x * push; o.vz += z * push; o.vy += 2.5; o.bumpT = 0.45; o.immuneT = 1; o.drift = 0; o.charge = 0; o.tier = 0; this.pushState(j); this.emit('shoved', j, 0, i);
      });
      const near = (m: { x: number; y: number; z: number; owner: number }) => Math.hypot(m.x - k.x, m.z - k.z) < RULES.whiskRadius && Math.abs(m.y - k.y) < 3;
      for (const m of this.berries) if (near(m)) this.emit('pop', m.owner, m.id, -1, m);
      this.berries = this.berries.filter((m) => !near(m)); this.butters = this.butters.filter((m) => !near(m));
    }
  }
  private block(i: number) {
    const k = this.states[i]!; if (k.shieldT <= 0) return false;
    k.shieldT = 0; k.immuneT = 0.8; this.emit('block', i); return true;
  }
  private strike(i: number, by: number) {
    const k = this.states[i]!; if (k.immuneT > 0 || k.fallT > 0 || this.block(i)) return;
    k.hitT = RULES.hitTime; k.immuneT = RULES.hitImmunity; k.boostT = k.jetT = k.trickT = 0; k.drift = 0; k.charge = 0; k.tier = 0;
    k.stars = Math.max(0, k.stars - RULES.starLoss); k.vx *= RULES.hitSpeedKeep; k.vz *= RULES.hitSpeedKeep; k.vy = 6.5; this.pushState(i); this.emit('hit', i, 0, by);
  }
  private stepItems() {
    const live = this.phase === 'race';
    for (let b = 0; b < this.boxT.length; b++) if (this.boxT[b]! > 0) this.boxT[b] = Math.max(0, this.boxT[b]! - DT);
    for (let b = 0; b < this.starT.length; b++) if (this.starT[b]! > 0) this.starT[b] = Math.max(0, this.starT[b]! - DT);
    if (live) for (let i = 0; i < this.states.length; i++) {
      const k = this.states[i]!; if (!this.active[i] || k.fallT > 0) continue;
      if (this.mode !== 'trial') for (let b = 0; b < T.BOXES.length; b++) {
        const [x, y, z] = T.BOXES[b]!.p as [number, number, number];
        if (this.boxT[b] === 0 && (k.x - x) ** 2 + (k.z - z) ** 2 < RULES.boxRadius ** 2 && Math.abs(k.y + 1.5 - y) < 2.6) {
          this.boxT[b] = RULES.boxRespawn; this.emit('box', i, b, -1, { x, y, z });
          if (!k.item && !k.finish) { k.item = itemId(rollItem(k.place, this.states.filter((_, j) => this.active[j]).length, this.random())); k.rollT = RULES.roll; }
        }
      }
      const reach = k.magnetT > 0 ? RULES.magnetRadius : RULES.starRadius;
      for (let b = 0; b < T.STARS.length; b++) {
        const [x, y, z] = T.STARS[b]!.p as [number, number, number];
        if (this.starT[b] === 0 && (k.x - x) ** 2 + (k.z - z) ** 2 < reach * reach && Math.abs(k.y + 1 - y) < 3) { this.starT[b] = RULES.starRespawn; k.stars = Math.min(RULES.starCap, k.stars + 1); this.emit('star', i, b, -1, { x, y, z }); }
      }
    }
    for (const m of this.butters) {
      m.life -= DT; m.arm -= DT;
      this.states.forEach((k, i) => {
        if (!this.active[i] || m.life <= 0 || k.fallT > 0 || (m.arm > 0 && i === m.owner) || (k.x - m.x) ** 2 + (k.z - m.z) ** 2 > RULES.butterRadius ** 2 || Math.abs(k.y - m.y) > 1.2 || k.immuneT > 0) return;
        m.life = 0; if (this.block(i)) return;
        k.slickT = RULES.slick * this.specs[i]!.scrub; k.immuneT = RULES.hitImmunity; k.wy += (this.random() < 0.5 ? -1 : 1) * 4.5; this.pushState(i); this.emit('slip', i, 0, m.owner);
      });
    }
    if (this.butters.some((m) => m.life <= 0)) this.butters = this.butters.filter((m) => m.life > 0);
    for (const m of this.berries) {
      m.life -= DT; m.x += m.vx * DT; m.z += m.vz * DT; T.project(m.x, m.z, m.s, proj); m.s = proj.s;
      const over = Math.abs(proj.lat) > T.HALF_WIDTH;
      m.vh -= tuning.gravity * DT; m.h += m.vh * DT; if (m.h < 0.55 && !over && m.h > -1) { m.h = 0.55; m.vh = 7; }
      m.y = proj.y + m.h; if (over && m.h < -5) m.life = 0;
      const side = Math.sign(proj.lat), out = Math.abs(proj.lat) - (T.RAIL_FACE - 0.5), i = Math.floor(proj.s);
      if (out > 0 && out < 1.4 && T.railAt(proj.s, side) && m.h < 1.9) {
        const rx = T.rx[i]!, rz = T.rz[i]!, n = m.vx * rx + m.vz * rz;
        if (n * side > 0) { m.vx -= 2 * n * rx; m.vz -= 2 * n * rz; m.x -= rx * side * out; m.z -= rz * side * out; m.bounces++; this.emit('bounce', m.owner, 0, -1, m); if (m.bounces > RULES.berryBounces) m.life = 0; }
      }
      this.states.forEach((k, j) => {
        if (m.life <= 0 || !this.active[j] || k.fallT > 0 || k.ghostT > 0 || (j === m.owner && RULES.berryLife - m.life < RULES.berryOwnerSafe)) return;
        if ((k.x - m.x) ** 2 + (k.z - m.z) ** 2 < RULES.berryRadius ** 2 && Math.abs(k.y + 0.7 - m.y) < 1.9) { m.life = 0; this.strike(j, m.owner); this.emit('pop', m.owner, m.id, j, m); }
      });
    }
    if (this.berries.some((m) => m.life <= 0)) this.berries = this.berries.filter((m) => m.life > 0);
  }
  private order: number[] = [];
  private standings() {
    if (this.order.length !== this.states.length) this.order = this.states.map((_, i) => i);
    this.order.sort((a, b) => {
      const A = this.states[a]!, B = this.states[b]!;
      if (this.active[a] !== this.active[b]) return this.active[a] ? -1 : 1;
      if (A.finish || B.finish) return A.finish && B.finish ? A.finish - B.finish : A.finish ? -1 : 1;
      return B.prog - A.prog || a - b;
    });
    this.order.forEach((i, n) => { this.states[i]!.place = n + 1; });
    if (this.phase !== 'race' || this.mode !== 'race') return;
    if (this.timeLeft() <= 0 || this.states.every((k, i) => k.finish || !this.active[i])) this.phase = 'done';
  }
  /** Seconds until the race is called: a fixed limit, or a short window once the first kart is home. */
  timeLeft() {
    if (this.mode !== 'race' || this.phase !== 'race') return Infinity; let end = this.laps * LAP_LIMIT * HZ;
    for (const k of this.states) if (k.finish) end = Math.min(end, k.finish + FINISH_WINDOW * HZ); return (end - (this.tick - this.raceTick)) / HZ;
  }
}
