import { Bot, skillFor } from '../sim/bot';
import { Sim } from '../sim/sim';
import { neutral, type Input } from '../sim/types';
import { address, decodeInput, encodeSnapshot, fromFrame, type Frame } from '../net/codec';
import type { Link } from '../net/link';
import { Session, type Racer } from './base';

const now = () => performance.now();
/** Per-player input queue: skips losses, repeats briefly when starved, and drains when it grows too deep. */
export class InputQueue {
  frames = new Map<number, Frame>(); ack = 0; starved = 0; started = false; clock = 0; clockAt = 0; skipped = 0; repeats = 0; retired = 0; private low = 99; private window = 0; private spare = 0; cushion = 2; private tokens = 40; private refill = now(); rejected = 0;
  push(b: ArrayBuffer): boolean {
    const t = now(); this.tokens = Math.min(40, this.tokens + ((t - this.refill) / 1000) * 100); this.refill = t; if (this.tokens < 1) { this.rejected++; return false; } this.tokens--;
    const m = decodeInput(b); if (!m) { this.rejected++; return false; } if (m.clock > this.clock || this.clock - m.clock > 1e9) { this.clock = m.clock; this.clockAt = t; }
    // A returning player's sequence continues from before the drop, so a new queue adopts it.
    if (!this.started && !this.frames.size && m.frames.length) this.ack = m.frames[0]!.seq - 1;
    for (const f of m.frames) if (f.seq > this.ack && f.seq < this.ack + 600) this.frames.set(f.seq, f); return true;
  }
  next(out: Input) {
    if (!this.started) { if (this.frames.size < 2) return; this.started = true; }
    // Keep only the cushion this player's jitter needs: when even the shallowest moment of the last
    // half second had spare frames, retire one early instead of carrying the delay all race.
    this.low = Math.min(this.low, this.frames.size); if (++this.window >= 30) { this.spare = Math.max(0, this.low - Math.round(this.cushion)); this.cushion = Math.max(1.6, this.cushion - 0.02); this.low = 99; this.window = 0; }
    if (this.spare > 0 && this.window % 5 === 0) { this.spare--; this.take(); this.retired++; }
    const f = this.take(); if (f) { fromFrame(f, out); this.starved = 0; } else { this.repeats++; if (!this.starved) this.cushion = Math.min(6, this.cushion + 0.8); if (++this.starved > 18) Object.assign(out, neutral()); }
  }
  private take(): Frame | undefined { let best = Infinity; for (const s of this.frames.keys()) if (s < best) best = s; if (best === Infinity) return; const f = this.frames.get(best)!; this.frames.delete(best); this.skipped += Math.max(0, best - this.ack - 1) * (this.ack ? 1 : 0); this.ack = best; return f; }
}
type Seat = { link: Link | null; queue: InputQueue; bot: Bot | null };
export class HostSession extends Session {
  seats: Seat[]; private serial = 0; private bytes = 0; private since = now(); uploadKbps = 0; packetBytes = 0; autopilot: Bot | null = null;
  constructor(racers: Racer[], links: (Link | null)[], seed: number, laps?: number) {
    super(); this.me = 0; this.attach(new Sim({ karts: racers.length, models: racers.map((r) => r.kart), mode: 'race', seed, laps }), racers);
    this.seats = racers.map((r, i) => ({ link: links[i] ?? null, queue: new InputQueue(), bot: r.bot ? new Bot(i, skillFor('Normal', i), seed + i, racers.flatMap((q, j) => (q.bot ? [] : [j]))) : null })); this.seats.forEach((s, i) => { if (s.link) this.connect(i, s.link); });
  }
  connect(i: number, link: Link) { const s = this.seats[i]!; s.link = link; s.queue = new InputQueue(); s.bot = null; link.onFast = (b) => { s.queue.push(b); }; }
  /** A bot keeps an absent player's kart moving until they return. */
  drop(i: number) { const s = this.seats[i]!; s.link = null; s.bot = new Bot(i, 0.6); }
  begin() { if (this.sim.phase === 'grid') this.sim.startCountdown(3.8); }
  protected step() {
    const { sim } = this; Object.assign(sim.inputs[0]!, this.input);
    if (sim.tick % 2 === 0) { this.autopilot?.update(sim, this.input); this.seats.forEach((s, i) => { if (i && s.bot) s.bot.update(sim, sim.inputs[i]!); else if (i) s.queue.next(sim.inputs[i]!); }); }
    sim.step(); if (sim.events.length) { this.events.push(...sim.events); const e = sim.events.map((x) => [x.id, x.tick, x.type, x.kart, x.other, +x.value.toFixed(3), +x.x.toFixed(2), +x.y.toFixed(2), +x.z.toFixed(2)]); for (const s of this.seats) s.link?.send({ t: 'ev', e }); sim.events.length = 0; }
    if (sim.tick % 4 === 0) this.broadcast();
  }
  private broadcast() {
    const b = encodeSnapshot(this.sim, this.serial++), t = now(); this.packetBytes = b.byteLength; for (const s of this.seats) if (s.link) { const q = s.queue; if (s.link.sendFast(address(b, q.ack, q.clock, t - q.clockAt, q.frames.size))) this.bytes += b.byteLength; }
    if (t - this.since > 1000) { this.uploadKbps = (this.bytes * 8) / (t - this.since); this.bytes = 0; this.since = t; }
  }
  override net() { const lost = this.seats.some((s, i) => i && !s.link && !this.racers[i]!.bot); return { state: lost ? ('weak' as const) : ('ok' as const), rtt: 0, note: lost ? 'A player dropped. A bot is driving until they return' : undefined }; }
  metrics() { return { role: 'host', uploadKbps: Math.round(this.uploadKbps), packetBytes: this.packetBytes, seats: this.seats.map((s, i) => s.link && { i, route: s.link.route, depth: s.queue.frames.size, skipped: s.queue.skipped, repeats: s.queue.repeats, retired: s.queue.retired, rejected: s.queue.rejected, dropped: s.link.dropped, peakBuffered: s.link.peakBuffered, channels: s.link.channels() }).filter(Boolean) }; }
}
