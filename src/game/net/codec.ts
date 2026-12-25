import { KartState, type Berry, type Butter, type Input, type Phase, type StateKey } from '../sim/types';
export const PROTOCOL = 7;
export const MSG = { input: 1, snapshot: 2 } as const;
const PHASES: Phase[] = ['grid', 'countdown', 'race', 'done'];
/** Timers are usually zero, so a bitmask says which ones follow (u16, 0.5 ms units). */
const TIMERS: StateKey[] = ['hopT', 'airT', 'boostT', 'jetT', 'slickT', 'bumpT', 'hitT', 'immuneT', 'ghostT', 'shieldT', 'magnetT', 'fallT', 'rollT', 'wrongT', 'charge', 'trickT'];
export type Frame = { seq: number; steer: number; gas: number; brake: number; flags: number };
export const toFrame = (seq: number, i: Input): Frame => ({ seq, steer: Math.round(i.steer * 127), gas: Math.round(i.throttle * 15), brake: Math.round(i.brake * 15), flags: (i.drift ? 1 : 0) | (i.item ? 2 : 0) | (i.back ? 4 : 0) });
export function fromFrame(f: Frame, o: Input) { o.steer = Math.max(-1, f.steer / 127); o.throttle = f.gas / 15; o.brake = f.brake / 15; o.drift = !!(f.flags & 1); o.item = !!(f.flags & 2); o.back = !!(f.flags & 4); return o; }

export const MAX_FRAMES = 12;
export function encodeInput(frames: Frame[], clock: number): ArrayBuffer {
  const n = Math.min(MAX_FRAMES, frames.length), b = new ArrayBuffer(10 + n * 3), d = new DataView(b), last = frames.length ? frames[frames.length - 1]!.seq : 0;
  d.setUint8(0, MSG.input); d.setUint32(1, last); d.setUint32(5, clock >>> 0); d.setUint8(9, n);
  for (let i = 0; i < n; i++) { const f = frames[frames.length - n + i]!; d.setInt8(10 + i * 3, f.steer); d.setUint8(11 + i * 3, (f.gas << 4) | f.brake); d.setUint8(12 + i * 3, f.flags); } return b;
}
export function decodeInput(b: ArrayBuffer): { clock: number; frames: Frame[] } | null {
  if (b.byteLength < 10) return null; const d = new DataView(b), n = d.getUint8(9), last = d.getUint32(1); if (d.getUint8(0) !== MSG.input || n > MAX_FRAMES || b.byteLength !== 10 + n * 3) return null;
  return { clock: d.getUint32(5), frames: Array.from({ length: n }, (_, i) => { const p = d.getUint8(11 + i * 3); return { seq: last - n + 1 + i, steer: Math.max(-127, d.getInt8(10 + i * 3)), gas: p >> 4, brake: p & 15, flags: d.getUint8(12 + i * 3) & 7 }; }) };
}
export type KartSnap = { state: KartState; throttle: number; brake: number; active: boolean; hasLaps: boolean };
export type Snapshot = { tick: number; phase: Phase; countdown: number; raceTick: number; ack: number; echo: number; hold: number; depth: number; boxes: number; stars: boolean[]; karts: KartSnap[]; butters: Butter[]; berries: Berry[] };
export const HEADER = { ack: 14, echo: 18, hold: 22, depth: 24 };
const buf = new ArrayBuffer(4096), D = new DataView(buf);
export function encodeSnapshot(s: { tick: number; phase: Phase; countdown: number; raceTick: number; boxT: ArrayLike<number>; starT: ArrayLike<number>; states: KartState[]; inputs: Input[]; active: boolean[]; butters: Butter[]; berries: Berry[] }, serial: number): ArrayBuffer {
  let o = 0; const u8 = (v: number) => { D.setUint8(o, v); o += 1; }, i8 = (v: number) => { D.setInt8(o, Math.max(-127, Math.min(127, Math.round(v)))); o += 1; }, u16 = (v: number) => { D.setUint16(o, Math.max(0, Math.min(65535, Math.round(v)))); o += 2; }, i16 = (v: number) => { D.setInt16(o, Math.max(-32767, Math.min(32767, Math.round(v)))); o += 2; }, u32 = (v: number) => { D.setUint32(o, v >>> 0); o += 4; }, f32 = (v: number) => { D.setFloat32(o, v); o += 4; };
  u8(MSG.snapshot); u32(s.tick); u8(PHASES.indexOf(s.phase)); f32(s.countdown); u32(s.raceTick); u32(0); u32(0); u16(0); u8(0);
  let boxes = 0; for (let i = 0; i < 27; i++) if (s.boxT[i] === 0) boxes |= 1 << i; u32(boxes); for (let b = 0; b < 5; b++) { let v = 0; for (let i = 0; i < 8; i++) if (b * 8 + i < s.starT.length && s.starT[b * 8 + i] === 0) v |= 1 << i; u8(v); }
  u8(s.states.length);
  s.states.forEach((k, i) => {
    const laps = serial % s.states.length === i, inp = s.inputs[i]!; u8((s.active[i] ? 1 : 0) | (laps ? 2 : 0) | ((k.drift + 1) << 2) | (k.tier << 4) | (k.held << 6)); u8((Math.round(inp.throttle * 15) << 4) | Math.round(inp.brake * 15));
    f32(k.x); f32(k.y); f32(k.z); for (const q of [k.qx, k.qy, k.qz, k.qw]) i16(q * 32767); for (const v of [k.vx, k.vy, k.vz]) i16(v * 256); for (const w of [k.wx, k.wy, k.wz]) i16(w * 1024); i16(k.steer * 32767);
    let mask = 0; TIMERS.forEach((t, b) => { if (k[t] > 0) mask |= 1 << b; }); u16(mask); TIMERS.forEach((t) => { if (k[t] > 0) u16(k[t] * 2000); });
    u8((k.item << 4) | Math.min(15, k.stars)); u8((k.place << 4) | Math.min(15, k.lap)); u16(k.s * 45); i16(k.lat * 256); u16(k.safeS * 45); i8(k.safeLat * 10); f32(k.prog); u8(Math.min(255, k.gate)); if (laps) { f32(k.finish); f32(k.lapTick); f32(k.best); f32(k.last); }
  });
  u8(s.butters.length); for (const b of s.butters) { u16(b.id & 65535); f32(b.x); f32(b.y); f32(b.z); u16(b.s * 45); u8(b.life * 10); u8(b.owner); }
  u8(s.berries.length); for (const b of s.berries) { u16(b.id & 65535); f32(b.x); f32(b.y); f32(b.z); i16(b.vx * 256); i16(b.vz * 256); u16(b.s * 45); u8(b.life * 40); u8(b.owner); }
  return buf.slice(0, o);
}
/** Patches the per-recipient fields so one encoding serves the whole room. */
export function address(b: ArrayBuffer, ack: number, echo: number, hold: number, depth: number) { const c = b.slice(0), d = new DataView(c); d.setUint32(HEADER.ack, ack >>> 0); d.setUint32(HEADER.echo, echo >>> 0); d.setUint16(HEADER.hold, Math.min(65535, hold)); d.setUint8(HEADER.depth, Math.min(255, depth)); return c; }
export function decodeSnapshot(b: ArrayBuffer): Snapshot | null {
  try {
    const d = new DataView(b); let o = 0; const u8 = () => d.getUint8(o++), i8 = () => d.getInt8(o++), u16 = () => { o += 2; return d.getUint16(o - 2); }, i16 = () => { o += 2; return d.getInt16(o - 2); }, u32 = () => { o += 4; return d.getUint32(o - 4); }, f32 = () => { o += 4; return d.getFloat32(o - 4); };
    if (u8() !== MSG.snapshot) return null; const tick = u32(), phase = PHASES[u8()]!, countdown = f32(), raceTick = u32(), ack = u32(), echo = u32(), hold = u16(), depth = u8(), boxes = u32(), stars: boolean[] = []; for (let i = 0; i < 5; i++) { const v = u8(); for (let k = 0; k < 8; k++) stars.push(!!(v & (1 << k))); }
    const karts = Array.from({ length: u8() }, (): KartSnap => {
      const f = u8(), p = u8(), k = new KartState(); k.drift = ((f >> 2) & 3) - 1; k.tier = (f >> 4) & 3; k.held = f >> 6; k.x = f32(); k.y = f32(); k.z = f32(); k.qx = i16() / 32767; k.qy = i16() / 32767; k.qz = i16() / 32767; k.qw = i16() / 32767; k.vx = i16() / 256; k.vy = i16() / 256; k.vz = i16() / 256; k.wx = i16() / 1024; k.wy = i16() / 1024; k.wz = i16() / 1024; k.steer = i16() / 32767;
      const mask = u16(); TIMERS.forEach((t, b2) => { if (mask & (1 << b2)) k[t] = u16() / 2000; }); const it = u8(); k.item = it >> 4; k.stars = it & 15; const pl = u8(); k.place = pl >> 4; k.lap = pl & 15; k.s = u16() / 45; k.lat = i16() / 256; k.safeS = u16() / 45; k.safeLat = i8() / 10; k.prog = f32(); k.gate = u8(); const hasLaps = !!(f & 2); if (hasLaps) { k.finish = f32(); k.lapTick = f32(); k.best = f32(); k.last = f32(); }
      return { state: k, throttle: (p >> 4) / 15, brake: (p & 15) / 15, active: !!(f & 1), hasLaps };
    });
    const butters = Array.from({ length: u8() }, () => ({ id: u16(), x: f32(), y: f32(), z: f32(), s: u16() / 45, life: u8() / 10, owner: u8(), arm: 0 })), berries = Array.from({ length: u8() }, () => ({ id: u16(), x: f32(), y: f32(), z: f32(), vx: i16() / 256, vz: i16() / 256, s: u16() / 45, life: u8() / 40, owner: u8(), bounces: 0, h: 0, vh: 0 }));
    return { tick, phase, countdown, raceTick, ack, echo, hold, depth, boxes, stars, karts, butters, berries };
  } catch { return null; }
}
