import { Clock } from '../sim/clock';
import { Sim } from '../sim/sim';
import { neutral, type Input, type SimEvent } from '../sim/types';
import type { KartName } from '../render/assets';

export type Racer = { name: string; kart: KartName; bot: boolean };
export type Pose = { x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number };
/** One running race as the renderer, HUD and audio see it, whoever owns the simulation. */
export abstract class Session {
  sim!: Sim; me = 0; racers: Racer[] = []; clock = new Clock(); alpha = 0; paused = false;
  input: Input = neutral(); protected events: SimEvent[] = []; protected prev: Float64Array = new Float64Array(0);
  /** Visual-only correction offset per kart, decayed every frame. */
  offset: Float64Array = new Float64Array(0);
  stepMs = 0;
  protected attach(sim: Sim, racers: Racer[]) { this.sim = sim; this.racers = racers; this.prev = new Float64Array(racers.length * 7); this.offset = new Float64Array(racers.length * 3); this.savePrev(); }
  protected savePrev() { const p = this.prev; this.sim.states.forEach((k, i) => { const o = i * 7; p[o] = k.x; p[o + 1] = k.y; p[o + 2] = k.z; p[o + 3] = k.qx; p[o + 4] = k.qy; p[o + 5] = k.qz; p[o + 6] = k.qw; }); }
  protected abstract step(): void;
  update(dt: number) {
    if (!this.paused) { const t = performance.now(); let n = 0; this.alpha = this.clock.advance(dt, () => { this.savePrev(); this.step(); n++; }); if (n) this.stepMs = (performance.now() - t) / n; }
    const f = Math.exp(-11 * dt); for (let i = 0; i < this.offset.length; i++) this.offset[i]! *= f;
  }
  drain() { const e = this.events; this.events = []; return e; }
  pose(i: number, out: Pose) {
    const k = this.sim.states[i]!, p = this.prev, o = i * 7, a = this.alpha, b = 1 - a;
    const far = Math.abs(p[o]! - k.x) + Math.abs(p[o + 2]! - k.z) > 3, u = far ? 1 : a, w = far ? 0 : b;
    out.x = p[o]! * w + k.x * u + this.offset[i * 3]!; out.y = p[o + 1]! * w + k.y * u + this.offset[i * 3 + 1]!; out.z = p[o + 2]! * w + k.z * u + this.offset[i * 3 + 2]!;
    const s = p[o + 3]! * k.qx + p[o + 4]! * k.qy + p[o + 5]! * k.qz + p[o + 6]! * k.qw < 0 ? -1 : 1;
    const x = p[o + 3]! * w * s + k.qx * u, y = p[o + 4]! * w * s + k.qy * u, z = p[o + 5]! * w * s + k.qz * u, q = p[o + 6]! * w * s + k.qw * u, l = Math.hypot(x, y, z, q);
    out.qx = x / l; out.qy = y / l; out.qz = z / l; out.qw = q / l; return out;
  }
  /** Room status shown in the HUD; null when offline. */
  net(): { state: 'ok' | 'weak' | 'lost'; rtt: number; note?: string } | null { return null; }
  dispose() { this.sim.dispose(); }
}
