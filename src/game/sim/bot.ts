import * as T from './track';
import { DT, tuning } from './tuning';
import type { Sim } from './sim';
import { ITEMS, type Input } from './types';

const p = { x: 0, y: 0, z: 0 };
/** Middles of everything worth driving over. */
const LURES = [...T.PADS.map((q) => ({ s: q.s + T.PAD_LENGTH / 2, lat: q.lat })), ...T.RAMPS.map((q) => ({ s: q.s + q.len / 2, lat: q.lat }))];
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** Drives through the same Input struct as a player: no extra grip, speed or knowledge of item rolls. */
export const LEVELS = { Easy: 0.1, Normal: 0.36, Hard: 0.82 } as const;
/** Skill of the bot on grid slot i: a spread of drivers around the level, never a wall of equals. */
export const skillFor = (level: string, i: number) => clamp((LEVELS[level as keyof typeof LEVELS] ?? LEVELS.Normal) + 0.16 - (i % 8) * 0.045, 0.08, 1);
export class Bot {
  private lane = 0; private laneT = 0; private itemT = 1; private seed: number; private driftT = 0; private stuck = 0; private calm = 0;
  private slip = 0; private slipT = 0; private slipLane = 0; private nextSlip = 0; private skip = new Map<number, boolean>();
  /** `humans` are the karts it races against: it eases off once it is too far ahead of all of them.
   * How far depends on skill, and weaker bots ease off while still behind, so the field spreads around a player instead of sitting in front. */
  constructor(readonly index: number, readonly skill = 0.8, seed = index + 1, private humans: number[] = []) { this.seed = seed * 7919; this.nextSlip = 5 + this.rnd() * 8; }
  /** Share of its kart's top speed this driver holds. Never above 1: a bot has no speed a player could not have. */
  protected pace(sim: Sim) {
    const own = 0.77 + 0.23 * this.skill, k = sim.states[this.index]!; let best = -Infinity; for (const i of this.humans) if (sim.active[i] && !sim.states[i]!.finish) best = Math.max(best, sim.states[i]!.prog); if (best === -Infinity) return own;
    const lead = (k.prog - best) * T.STEP; return clamp(own - clamp((lead - (this.skill - 0.42) * 130) / 50, 0, 1) * 0.28 + clamp((-lead - 25) / 90, 0, 1) * 0.05, 0.6, 1);
  }
  private rnd() { this.seed = (this.seed * 1664525 + 1013904223) >>> 0; return this.seed / 4294967296; }
  update(sim: Sim, out: Input) {
    const k = sim.states[this.index]!, v = sim.views[this.index]!;
    const speed = Math.max(0, v.speed), look = 7 + speed * 0.42, ahead = T.wrap(k.s + look / T.STEP);
    // Now and then it loses concentration: runs wide and lifts off, more often the less skilled it is.
    if ((this.nextSlip -= DT * 2) <= 0) { this.nextSlip = (5 + this.rnd() * 9) * (0.6 + this.skill); this.slipT = 0.5 + this.rnd() * 0.7; this.slipLane = (this.rnd() < 0.5 ? -1 : 1) * (2 + 3 * this.rnd()) * (1.2 - this.skill); } this.slipT -= DT * 2; this.slip += ((this.slipT > 0 ? this.slipLane : 0) - this.slip) * 0.05;
    if ((this.laneT -= DT) <= 0) { this.laneT = 1.5 + this.rnd() * 2.5; this.lane = (this.rnd() - 0.5) * 2 * (5 - 3.6 * this.skill); }
    let lat = T.racingLine[Math.floor(ahead)]! + this.lane + this.slip;
    // Line up for the easiest boost pad when it is close enough to take without swerving.
    let reach = 5.5 * this.skill; for (const [n, q] of LURES.entries()) { const d = T.delta(k.s, q.s) * T.STEP; if (d <= 2 || d > 60) { this.skip.delete(n); continue; } if (!this.skip.has(n)) this.skip.set(n, this.rnd() > this.skill * this.skill * 1.05); if (!this.skip.get(n) && d < 40 && Math.abs(q.lat - k.lat) < reach) { reach = Math.abs(q.lat - k.lat); lat = q.lat; } }
    // Avoid slower karts and butter by choosing the emptier side.
    for (let i = 0; i < sim.states.length; i++) {
      const o = sim.states[i]!; if (i === this.index || !sim.active[i] || o.fallT > 0) continue;
      const d = T.delta(k.s, o.s) * T.STEP; if (d > 0 && d < 11 && Math.abs(o.lat - lat) < 2.8 && speed > sim.views[i]!.speed - 1) lat = o.lat + (lat >= o.lat ? 3.1 : -3.1);
    }
    for (const m of sim.butters) { const d = T.delta(k.s, m.s) * T.STEP; if (d > 0 && d < 20) { T.project(m.x, m.z, m.s, proj); if (Math.abs(proj.lat - lat) < 3) lat = proj.lat + (lat >= proj.lat ? 3.6 : -3.6); } }
    lat = clamp(lat, -9.6, 9.6);
    T.pointAt(ahead, lat, 0, p);
    const hx = 2 * (k.qx * k.qz + k.qw * k.qy), hz = 1 - 2 * (k.qx ** 2 + k.qy ** 2), dx = p.x - k.x, dz = p.z - k.z;
    const travel = speed > 8, vx = travel ? k.vx : hx, vz = travel ? k.vz : hz, dist = Math.hypot(dx, dz) || 1, spec = sim.specs[this.index]!, grip = tuning.steerGrip * spec.handling;
    const err = Math.atan2(vx * dz - vz * dx, vx * dx + vz * dz); // + = target is to the right
    // Pure pursuit: the yaw rate whose arc passes through the target.
    const omega = (2 * speed * Math.sin(clamp(err, -1.4, 1.4))) / dist, t = tuning;
    out.steer = clamp((omega / Math.min((Math.max(speed, 2) / t.minRadius) * spec.handling, grip / Math.max(speed, 1))) * 1.1, -1, 1);
    let bend = 0; for (let d = 5; d < 44; d += 4) { const c = T.curvature[Math.floor(T.wrap(k.s + d / T.STEP))]!; if (Math.abs(c) > Math.abs(bend)) bend = c; }
    const need = Math.abs(bend) * speed * speed;
    if (k.drift) {
      this.driftT += DT;
      const x = clamp((omega * k.drift * 1.12 - t.driftTurnMin) / (t.driftTurnMax * spec.drift - t.driftTurnMin), 0, 1) ** (1 / 1.15);
      out.steer = k.drift * (2 * x - 1);
      const excess = omega * k.drift < t.driftTurnMin * 0.75;
      this.calm = excess ? this.calm + DT : 0;
      out.drift = this.calm < 0.07 && this.driftT < 5;
    } else {
      this.driftT = this.calm = 0;
      const wants = this.skill > 0.45 && speed > 19 && need > grip * 0.8 && Math.sign(bend) === Math.sign(omega) && Math.abs(omega) > 0.55 && k.boostT < 0.3;
      out.drift = (wants && v.grounded) || (out.drift && k.hopT > 0);
      if (out.drift) out.steer = Math.sign(k.hopT > 0 ? out.steer || bend : bend) * Math.max(0.5, Math.abs(out.steer));
    }
    const ramp = T.rampAt(k.s, k.lat); if (!k.drift && this.skill > 0.5) { if (ramp) out.drift = k.s > ramp.s + ramp.len * 0.6; else if (!v.grounded && k.airT > 0.1) out.drift = false; }
    let limit = Math.sqrt((k.drift ? t.driftGrip * spec.handling * 0.82 : grip * (0.98 + 0.25 * this.skill)) / Math.max(0.004, Math.abs(bend)));
    if (k.drift) limit = Math.min(limit, (t.driftTurnMax * spec.drift * 0.92) / Math.max(0.004, Math.abs(bend)));
    out.brake = !k.drift && speed > limit * 1.15 ? 0.6 : 0; out.throttle = speed > limit * 1.05 ? 0.2 : speed > t.topSpeed * spec.speed * this.pace(sim) || this.slipT > 0 ? 0 : 1;
    if (Math.abs(err) > 1.3 && speed > 8) { out.throttle = 0.2; out.brake = 0.5; }
    if (sim.phase === 'race' && speed < 2.5) this.stuck += DT; else this.stuck = Math.max(0, this.stuck - DT * 2);
    if (this.stuck > 1.2) { out.brake = 1; out.throttle = 0; out.steer = -out.steer; if (this.stuck > 2.2) this.stuck = 0; }
    if (sim.phase === 'countdown') { out.throttle = sim.countdown < 0.25 + (1 - this.skill) ? 1 : 0; out.brake = 0; }
    this.items(sim, out, Math.abs(bend));
  }
  private items(sim: Sim, out: Input, bend: number) {
    const k = sim.states[this.index]!; out.item = false; out.back = false;
    if (!k.item || k.rollT > 0 || k.hitT > 0) { this.itemT = 0.5 + this.rnd() * 1.8; return; }
    if ((this.itemT -= DT) > 0) return;
    const near = (a: number, b: number) => sim.states.some((o, i) => { if (i === this.index || !sim.active[i]) return false; const d = T.delta(k.s, o.s) * T.STEP; return d > a && d < b && Math.abs(o.lat - k.lat) < 5; });
    const name = ITEMS[k.item - 1]!;
    const go = name === 'jet' ? bend < 0.02 : name === 'butter' ? near(-22, -3) : name === 'shield' ? near(-30, 30) || this.itemT < -3
      : name === 'berry' ? near(5, 32) || near(-14, -4) : name === 'whisk' ? near(-7, 7) : true;
    if (go || this.itemT < -9) { out.item = true; out.back = name === 'berry' && !near(5, 32); }
  }
}
const proj: T.Projection = { s: 0, lat: 0, y: 0 };
