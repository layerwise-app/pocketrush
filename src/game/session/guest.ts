import { Bot } from '../sim/bot';
import { Sim } from '../sim/sim';
import { TICKS_PER_INPUT } from '../sim/tuning';
import * as T from '../sim/track';
import { copyState, type EventType, type SimEvent } from '../sim/types';
import { decodeSnapshot, encodeInput, fromFrame, MAX_FRAMES, toFrame, type Frame, type Snapshot } from '../net/codec';
import type { Link } from '../net/link';
import { Session, type Racer } from './base';

/** Shown the instant they are predicted; the host's copy is ignored for the local kart. */
const PREDICTED = new Set<EventType>(['pad', 'trick', 'hop', 'land', 'drift', 'tier', 'boost', 'cancel', 'rail', 'jet', 'fall', 'respawn', 'go', 'count']);
type Mark = { frame: Frame; x: number; y: number; z: number; vx: number; vz: number; drift: number; tick: number };
const mix = (a: number, b: number, u: number) => a + (b - a) * u;
export class GuestSession extends Session {
  private seq = 0; private history: Mark[] = []; private ring: Snapshot[] = []; private seen = new Set<number>(); private sub = 0; private offsetTicks = 0; private synced = false; private delay = 7; private lastAt = 0; private laps: { finish: number; lapTick: number; best: number; last: number }[] = []; autopilot: Bot | null = null;
  rtt = 0; jitter = 0; corrections: number[] = []; warps = 0; replays = 0; lost = 0; lastTick = 0; stale = 0; extrapolated = 0; warpLog: object[] = []; private lastState = '';
  constructor(racers: Racer[], me: number, public link: Link, laps?: number) {
    super(); this.me = me; this.attach(new Sim({ karts: racers.length, models: racers.map((r) => r.kart), mode: 'race', authority: false, laps }), racers); this.laps = racers.map(() => ({ finish: 0, lapTick: 0, best: 0, last: 0 })); this.sim.driven = racers.map((_, i) => i === me); this.bind(link);
  }
  bind(link: Link) { this.link = link; link.onFast = (b) => { const s = decodeSnapshot(b); if (s && s.karts.length === this.racers.length) this.receive(s); }; this.synced = false; this.history = []; this.sub = 0; }
  hostEvents(list: unknown) {
    if (!Array.isArray(list)) return;
    for (const r of list as [number, number, EventType, number, number, number, number, number, number][]) { if (!Array.isArray(r) || this.seen.has(r[0])) continue; this.seen.add(r[0]); if (this.seen.size > 4000) this.seen = new Set([...this.seen].slice(-1500)); const e: SimEvent = { id: r[0], tick: r[1], type: r[2], kart: r[3], other: r[4], value: r[5], x: r[6], y: r[7], z: r[8] }; if (PREDICTED.has(e.type) && (e.kart === this.me || e.kart < 0)) continue; this.events.push(e); }
  }
  private receive(s: Snapshot) {
    const t = performance.now(); if (this.synced && s.tick <= this.lastTick) { this.stale++; return; } if (this.synced) this.lost += Math.max(0, (s.tick - this.lastTick) / 4 - 1);
    if (s.echo) { const r = Math.max(0, (t >>> 0) - s.echo - s.hold); if (r < 5000) { this.jitter += (Math.abs(r - this.rtt) - this.jitter) * 0.06; this.rtt = this.rtt ? this.rtt + (r - this.rtt) * 0.1 : r; } }
    s.karts.forEach((k, i) => { const l = this.laps[i]!; if (k.hasLaps) Object.assign(l, { finish: k.state.finish, lapTick: k.state.lapTick, best: k.state.best, last: k.state.last }); else Object.assign(k.state, l); });
    // Remote timeline: ticks behind the newest snapshot, widening with measured jitter.
    const at = s.tick - (t * 120) / 1000; if (!this.synced) this.offsetTicks = at; else this.offsetTicks += (at - this.offsetTicks) * (at > this.offsetTicks ? 0.12 : 0.012);
    const want = 5 + Math.min(18, this.jitter * 0.12 * 2.2 + (this.lost > 0 ? 2 : 0)); this.delay += (want - this.delay) * 0.05; this.synced = true; this.lastTick = s.tick; this.lastAt = t; this.ring.push(s); if (this.ring.length > 30) this.ring.shift();
    const { sim } = this; for (let i = 0; i < sim.boxT.length; i++) sim.boxT[i] = s.boxes & (1 << i) ? 0 : 1; for (let i = 0; i < sim.starT.length; i++) sim.starT[i] = s.stars[i] ? 0 : 1; sim.butters = s.butters; s.karts.forEach((k, i) => { sim.active[i] = k.active; }); this.reconcile(s);
  }
  private reconcile(s: Snapshot) {
    const { sim, me } = this, truth = s.karts[me]!.state, k = sim.states[me]!; while (this.history.length && this.history[0]!.frame.seq < s.ack) this.history.shift();
    const mark = this.history[0]?.frame.seq === s.ack ? this.history[0] : undefined; if (mark && !mark.tick) return; // acknowledged before this frame's second tick ran here
    const err = mark ? Math.hypot(mark.x - truth.x, mark.y - truth.y, mark.z - truth.z) : 99, dv = mark ? Math.hypot(mark.vx - truth.vx, mark.vz - truth.vz) : 99;
    const same = mark && err < 0.04 && dv < 0.25 && mark.drift === truth.drift && sim.phase === s.phase && s.phase !== 'countdown' && Math.abs(mark.tick - s.tick) <= 6 && truth.hitT === 0 && k.hitT === 0 && k.fallT === 0 && truth.fallT === 0 && truth.slickT === 0;
    // Host-owned results always apply, even when the motion already agrees.
    if (same) { k.item = k.jetT > truth.jetT + 0.2 ? k.item : truth.item; k.stars = truth.stars; k.place = truth.place; k.rollT = truth.rollT; k.shieldT = truth.shieldT; k.magnetT = truth.magnetT; k.immuneT = truth.immuneT; Object.assign(k, this.laps[me]); return; }
    this.lastState = `s${k.s.toFixed(0)} lat${k.lat.toFixed(1)} fall${k.fallT.toFixed(2)} ghost${k.ghostT.toFixed(2)}`; const ox = k.x + this.offset[me * 3]!, oy = k.y + this.offset[me * 3 + 1]!, oz = k.z + this.offset[me * 3 + 2]!; copyState(truth, k); sim.pushState(me); sim.tick = s.tick; sim.phase = s.phase; sim.countdown = s.countdown; sim.raceTick = s.raceTick; sim.mute = true; this.replays++;
    const pending = this.history.filter((h) => h.frame.seq > s.ack), before = sim.phase;
    pending.forEach((h, i) => { fromFrame(h.frame, sim.inputs[me]!); const n = i === pending.length - 1 && this.sub ? this.sub : TICKS_PER_INPUT; for (let j = 0; j < n; j++) sim.step(); this.mark(h); }); sim.mute = false; void before;
    const dx = ox - k.x, dy = oy - k.y, dz = oz - k.z, d = Math.hypot(dx, dy, dz); if (mark) { this.corrections.push(err); if (this.corrections.length > 2000) this.corrections.shift(); }
    // Small errors melt away over a few frames; teleports (falls, respawns) are shown as they are.
    const snap = d > 5; if (snap && k.fallT <= 0 && k.ghostT < 1.5) { this.warps++; this.warpLog.push({ d: +d.toFixed(1), err: +err.toFixed(1), pending: pending.length, was: this.lastState, now: `s${k.s.toFixed(0)} lat${k.lat.toFixed(1)} fall${truth.fallT.toFixed(2)} ghost${truth.ghostT.toFixed(2)} hit${truth.hitT.toFixed(2)}` }); } this.offset[me * 3] = snap ? 0 : dx; this.offset[me * 3 + 1] = snap ? 0 : dy; this.offset[me * 3 + 2] = snap ? 0 : dz; this.savePrev();
  }
  private mark(h: Mark) { const k = this.sim.states[this.me]!; h.x = k.x; h.y = k.y; h.z = k.z; h.vx = k.vx; h.vz = k.vz; h.drift = k.drift; h.tick = this.sim.tick; }
  private remotes() {
    const t = (performance.now() * 120) / 1000 + this.offsetTicks - this.delay, r = this.ring; if (!r.length) return; let i = r.length - 1; while (i > 0 && r[i]!.tick > t) i--; const a = r[i]!, b = r[i + 1], u = b ? Math.max(0, Math.min(1, (t - a.tick) / (b.tick - a.tick))) : 0, extra = b ? 0 : Math.max(0, Math.min(14, t - a.tick)) / 120; if (extra > 0.03) this.extrapolated++;
    this.sim.states.forEach((k, j) => {
      if (j === this.me) return; const A = a.karts[j]!, B = b?.karts[j], x = A.state, y = B?.state ?? x, v = this.sim.views[j]!, place = r[r.length - 1]!.karts[j]!.state.place; copyState(u < 0.5 ? x : y, k); k.place = place; const jump = Math.abs(x.x - y.x) + Math.abs(x.z - y.z) > 6, w = jump ? (u < 0.5 ? 0 : 1) : u;
      k.x = mix(x.x, y.x, w) + x.vx * extra; k.y = mix(x.y, y.y, w); k.z = mix(x.z, y.z, w) + x.vz * extra; const s = x.qx * y.qx + x.qy * y.qy + x.qz * y.qz + x.qw * y.qw < 0 ? -1 : 1; k.qx = mix(x.qx, y.qx * s, w); k.qy = mix(x.qy, y.qy * s, w); k.qz = mix(x.qz, y.qz * s, w); k.qw = mix(x.qw, y.qw * s, w); const l = Math.hypot(k.qx, k.qy, k.qz, k.qw) || 1; k.qx /= l; k.qy /= l; k.qz /= l; k.qw /= l; k.vx = mix(x.vx, y.vx, w); k.vy = mix(x.vy, y.vy, w); k.vz = mix(x.vz, y.vz, w);
      const p = { s: 0, lat: 0, y: 0 }; T.project(k.x, k.z, k.s, p); k.s = p.s; k.lat = p.lat; const hx = 2 * (k.qx * k.qz + k.qw * k.qy), hz = 1 - 2 * (k.qx ** 2 + k.qy ** 2); v.speed = k.vx * hx + k.vz * hz; v.slip = Math.abs(v.speed) > 2 ? Math.atan2(k.vx * hz - k.vz * hx, Math.max(0.1, v.speed)) : 0; v.yawRate = k.wy; v.steer = k.steer; v.throttle = A.throttle; v.brake = A.brake; v.grounded = k.y < p.y + 0.35 && Math.abs(p.lat) < T.HALF_WIDTH; v.comp.fill(v.grounded ? 0.24 : 0); this.sim.pushState(j);
    });
    const nb = b && u > 0 ? b.berries : []; this.sim.berries = a.berries.map((m) => { const n = nb.find((q) => q.id === m.id); return n ? { ...m, x: mix(m.x, n.x, u), y: mix(m.y, n.y, u), z: mix(m.z, n.z, u) } : { ...m, x: m.x + m.vx * extra, z: m.z + m.vz * extra }; });
  }
  protected step() {
    const { sim, me } = this; if (!this.synced) return; this.remotes();
    if (this.sub === 0) { this.autopilot?.update(sim, this.input); const f = toFrame(++this.seq, this.input); this.history.push({ frame: f, x: 0, y: 0, z: 0, vx: 0, vz: 0, drift: 0, tick: 0 }); if (this.history.length > 240) this.history.shift(); this.link.sendFast(encodeInput(this.history.slice(-MAX_FRAMES).map((h) => h.frame), performance.now() >>> 0)); }
    const h = this.history[this.history.length - 1]!; fromFrame(h.frame, sim.inputs[me]!); sim.step(); if (++this.sub >= TICKS_PER_INPUT) { this.sub = 0; this.mark(h); }
    if (sim.events.length) { for (const e of sim.events) if (PREDICTED.has(e.type)) { this.events.push({ ...e, id: -e.id }); if (e.type === 'ready') continue; } sim.events.length = 0; }
  }
  override net() { const quiet = performance.now() - this.lastAt; if (this.link.closed || quiet > 2500) return { state: 'lost' as const, rtt: this.rtt, note: 'Reconnecting to the host' }; const weak = quiet > 400 || this.rtt > 220 || this.jitter > 45; return { state: weak ? ('weak' as const) : ('ok' as const), rtt: this.rtt, note: weak ? 'Connection is unstable' : undefined }; }
  metrics() { const c = [...this.corrections].sort((a, b) => a - b), at = (p: number) => +(c[Math.floor((c.length - 1) * p)] ?? 0).toFixed(3); return { role: 'guest', route: this.link.route, rtt: +this.rtt.toFixed(1), jitter: +this.jitter.toFixed(1), delayTicks: +this.delay.toFixed(1), snapshotsLost: Math.round(this.lost), stale: this.stale, replays: this.replays, corrections: { n: c.length, p50: at(0.5), p95: at(0.95), max: at(1) }, warps: this.warps, warpLog: this.warpLog.slice(-6), extrapolated: this.extrapolated, dropped: this.link.dropped, peakBuffered: this.link.peakBuffered, channels: this.link.channels() }; }
}
