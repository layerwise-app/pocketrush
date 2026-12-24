import { expect, test } from 'vitest';
import { address, decodeInput, decodeSnapshot, encodeInput, encodeSnapshot, toFrame } from '../src/game/net/codec';
import { cleanCode, cleanName } from '../src/game/net/room';
import { InputQueue } from '../src/game/session/host';
import { neutral } from '../src/game/sim/types';
import { make, put, run } from './helpers';
const f = (seq: number, steer = 0) => toFrame(seq, { ...neutral(), steer, throttle: 1 });
test('snapshot round trip keeps replay state and stays within one packet', async () => {
  const sim = await make({ karts: 8 }); for (let i = 0; i < 8; i++) put(sim, i, 60 + i * 9, (i % 3) * 3 - 3, 20 + i); run(sim, 0.5, () => { sim.inputs[2]!.steer = 0.7; sim.inputs[2]!.drift = true; });
  sim.states[3]!.shieldT = 7.25; sim.states[4]!.item = 6; sim.states[4]!.stars = 10; sim.butters.push({ id: 4, owner: 2, x: 1, y: 2, z: 3, s: 40, life: 20, arm: 0 });
  const b = address(encodeSnapshot(sim, 2), 77, 1234567, 12, 3), s = decodeSnapshot(b)!; expect(b.byteLength).toBeLessThan(1150); expect([s.ack, s.echo, s.hold, s.depth]).toEqual([77, 1234567, 12, 3]);
  sim.states.forEach((k, i) => { const q = s.karts[i]!.state; expect(q.x).toBeCloseTo(k.x, 3); expect(q.vx).toBeCloseTo(k.vx, 2); expect(q.qw).toBeCloseTo(k.qw, 3); expect(q.drift).toBe(k.drift); expect(q.charge).toBeCloseTo(k.charge, 3); expect(q.shieldT).toBeCloseTo(k.shieldT, 3); expect(q.item).toBe(k.item); expect(q.stars).toBe(k.stars); }); expect(s.butters.length).toBe(1);
});
test('malformed packets are refused', () => { expect(decodeSnapshot(new ArrayBuffer(9))).toBeNull(); expect(decodeInput(new ArrayBuffer(3))).toBeNull(); const b = encodeInput([f(1), f(2)], 5); new DataView(b).setUint8(9, 200); expect(decodeInput(b)).toBeNull(); });
test('redundant history survives lost packets and duplicates', () => {
  const q = new InputQueue(), out = neutral(), all = Array.from({ length: 12 }, (_, i) => f(i + 1, (i % 5) / 5)); q.push(encodeInput(all.slice(0, 3), 1)); q.push(encodeInput(all.slice(0, 9), 2)); q.push(encodeInput(all.slice(0, 9), 2)); q.push(encodeInput(all, 3)); for (let i = 0; i < 12; i++) q.next(out); expect(q.ack).toBe(12); expect(q.skipped).toBe(0); expect(q.repeats).toBe(0);
});
test('a reconnected player resumes from a high sequence number', () => { const q = new InputQueue(), out = neutral(); q.push(encodeInput([f(4000), f(4001), f(4002)], 9)); q.next(out); expect(q.ack).toBe(4000); expect(out.throttle).toBe(1); });
test('a silent player coasts to neutral and floods are limited', () => { const q = new InputQueue(), out = neutral(); q.push(encodeInput([f(1), f(2)], 1)); for (let i = 0; i < 30; i++) q.next(out); expect(out.throttle).toBe(0); let n = 0; for (let i = 0; i < 500; i++) if (!q.push(encodeInput([f(3)], 1))) n++; expect(n).toBeGreaterThan(400); });
test('names and codes are cleaned', () => { expect(cleanName('<b>Zoë</b> the very fast one')).toBe('bZoëb the very'); expect(cleanName('')).toBe('Racer'); expect(cleanCode('ab-c 9zq')).toBe('ABC9Z'); });
