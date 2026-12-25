import { Bot, skillFor } from '../sim/bot';
import { Sim } from '../sim/sim';
import type { Mode } from '../sim/types';
import { Session, type Racer } from './base';

export class LocalSession extends Session {
  private bots: (Bot | null)[];
  /** Drives the player's kart too, for soak tests and the attract view. Never used in a normal race. */
  autopilot: Bot | null = null;
  constructor(racers: Racer[], me: number, mode: Mode, o: { level?: string; seed?: number; laps?: number } = {}) {
    super(); const seed = o.seed ?? (Math.random() * 1e9) | 0;
    this.me = me; this.attach(new Sim({ karts: racers.length, models: racers.map((r) => r.kart), mode, seed, laps: o.laps }), racers);
    this.bots = racers.map((r, i) => (r.bot ? new Bot(i, skillFor(o.level ?? 'Normal', i), seed + i * 31, [me]) : null));
    this.sim.startCountdown(3.8);
  }
  protected step() {
    const { sim } = this;
    Object.assign(sim.inputs[this.me]!, this.input);
    if (sim.tick % 2 === 0) { this.bots.forEach((b, i) => b?.update(sim, sim.inputs[i]!)); this.autopilot?.update(sim, this.input); }
    sim.step(); if (sim.events.length) { this.events.push(...sim.events); sim.events.length = 0; }
  }
}
