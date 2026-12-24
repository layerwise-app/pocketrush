import { expect, test } from 'vitest';
import { loadPhysics, Sim } from '../src/game/sim/sim';
import { Bot } from '../src/game/sim/bot';
import { rollItem, RULES } from '../src/game/sim/items';
import { ITEMS, itemId } from '../src/game/sim/types';
import * as T from '../src/game/sim/track';
import { log, make, put, run } from './helpers';

test.concurrent.each([1, 2, 3])('eight bots finish three laps (seed %i)', async (seed) => {
  await loadPhysics(); const sim = new Sim({ karts: 8, seed }), bots = sim.states.map((_, i) => new Bot(i, 0.95 - i * 0.075, seed * 10 + i)); sim.startCountdown(1);
  const count: Record<string, number> = {}; const t0 = performance.now(); let n = 0, slowest = 0;
  while (sim.phase !== 'done' && n < 120 * 180) { const a = performance.now(); if (n % 2 === 0) bots.forEach((b, i) => b.update(sim, sim.inputs[i]!)); sim.step(); slowest = Math.max(slowest, performance.now() - a); n++; for (const e of sim.events) count[e.type] = (count[e.type] ?? 0) + 1; sim.events.length = 0; }
  const times = sim.states.map((k) => +(k.finish / 120).toFixed(2));
  log('race', seed, times, 'best laps', sim.states.map((k) => (k.best / 120).toFixed(1)), JSON.stringify(count), 'ms/tick', ((performance.now() - t0) / n).toFixed(3), 'max', slowest.toFixed(1));
  expect(sim.phase).toBe('done'); expect(new Set(sim.states.map((k) => k.place)).size).toBe(8);
  const byPlace = [...sim.states].sort((a, b) => a.place - b.place).map((k) => k.finish); expect(byPlace).toEqual([...byPlace].sort((a, b) => a - b));
  sim.states.forEach((k) => expect(k.gate).toBeGreaterThanOrEqual(3 * T.GATES + 1)); sim.dispose();
});
test('spawn counts and stable coordinates', () => { expect(T.BOXES.length).toBe(27); expect(T.STARS.length).toBe(35); expect(T.BOXES[0]!.p[0]).toBeCloseTo(-13.598, 2); });
test('driving backwards over the line never counts a lap; wrong way is detected', async () => {
  const sim = await make({ karts: 1 }); put(sim, 0, T.START + 40, 0, 10, Math.PI); const k = sim.states[0]!; k.prog = 40; k.gate = 1; k.lap = 1; let wrong = 0;
  run(sim, 6, () => { Object.assign(sim.inputs[0]!, { throttle: 1, steer: 0 }); wrong = Math.max(wrong, k.wrongT); }); expect(k.lap).toBe(1); expect(k.gate).toBe(1); expect(wrong).toBeGreaterThan(0.8);
});
const arm = async (item: (typeof ITEMS)[number], gap = 14) => { const sim = await make({ karts: 2 }); put(sim, 0, 1380, 0, 20); put(sim, 1, 1380 + gap / T.STEP, 0, 20); sim.states[0]!.item = itemId(item); return sim; };
const fire = (sim: Sim) => (t: number) => { sim.inputs[0]!.item = t > 0.05 && t < 0.15; sim.inputs[0]!.throttle = sim.inputs[1]!.throttle = 0.8; };
test('jet boosts', async () => { const s = await arm('jet'); run(s, 1, fire(s)); expect(s.views[0]!.speed).toBeGreaterThan(30); });
test('berry hits once and grants immunity', async () => { const s = await arm('berry'); const e = run(s, 2, fire(s)); expect(e.filter((x) => x.type === 'hit' && x.kart === 1).length).toBe(1); expect(s.berries.length).toBe(0); });
test('shield blocks exactly one hit', async () => { const s = await arm('berry'); s.states[1]!.shieldT = 8; const e = run(s, 2, fire(s)); expect(e.filter((x) => x.type === 'block').length).toBe(1); expect(e.some((x) => x.type === 'hit')).toBe(false); expect(s.states[1]!.shieldT).toBe(0); });
test('butter slips a follower and is consumed', async () => { const s = await arm('butter', -12); const e = run(s, 2, fire(s)); expect(e.filter((x) => x.type === 'slip' && x.kart === 1).length).toBe(1); expect(s.butters.length).toBe(0); });
test('whisk shoves neighbours and clears hazards', async () => { const s = await arm('whisk', 5); s.butters.push({ id: 9, owner: 1, x: s.states[0]!.x, y: 0, z: s.states[0]!.z - 6, s: 1380, life: 9, arm: 9 }); const e = run(s, 0.4, fire(s)); expect(e.some((x) => x.type === 'shoved' && x.kart === 1)).toBe(true); expect(s.butters.length).toBe(0); });
test('magnet widens star pickup and stars are capped', async () => {
  const s = await arm('magnet'); const e = run(s, 2.5, fire(s)); expect(e.filter((x) => x.type === 'star' && x.kart === 0).length).toBeGreaterThan(0); s.states[0]!.stars = RULES.starCap; run(s, 1, fire(s)); expect(s.states[0]!.stars).toBeLessThanOrEqual(RULES.starCap);
});
test('a box is granted once and respawns', async () => {
  const s = await make({ karts: 2 }); for (const i of [0, 1]) put(s, i, 70, 0, 20); s.states[1]!.x += 2.6; s.pushState(1); const e = run(s, 1); const ids = e.filter((x) => x.type === 'box').map((x) => x.value); expect(new Set(ids).size).toBe(ids.length); run(s, 4.2); expect([...s.boxT].every((t) => t === 0)).toBe(true);
});
test('item odds favour the back without shutting anyone out', () => { let lead = 0, last = 0; for (let i = 0; i < 1000; i++) { if (rollItem(1, 8, i / 1000) === 'jet') lead++; if (rollItem(8, 8, i / 1000) === 'jet') last++; } expect(last).toBeGreaterThan(lead * 3); expect(lead).toBeGreaterThan(30); });
test('ten laps in one kart: no drift in state, no stuck moments, consistent pace', async () => {
  await loadPhysics(); const sim = new Sim({ karts: 1, mode: 'practice', seed: 5 }), bot = new Bot(0, 0.9, 77), laps: number[] = []; sim.startCountdown(1); let slow = 0, worst = 0;
  for (let n = 0; laps.length < 10 && n < 120 * 330; n++) { if (n % 2 === 0) bot.update(sim, sim.inputs[0]!); sim.step(); if (sim.phase === 'race' && sim.states[0]!.fallT <= 0 && sim.views[0]!.speed < 4) worst = Math.max(worst, ++slow); else slow = 0; for (const e of sim.events) if (e.type === 'lap') laps.push(e.value / 120); sim.events.length = 0; }
  log('ten laps', laps.map((l) => l.toFixed(1)).join(' ')); expect(laps.length).toBe(10); expect(Math.max(...laps)).toBeLessThan(34); expect(worst / 120).toBeLessThan(2.5);
});
test('simultaneous hits settle once', async () => {
  const s = await make({ karts: 3 }); [0, 1, 2].forEach((i) => put(s, i, 1380 + i * 30, 0, 0)); const k = s.states[1]!;
  for (const owner of [0, 2]) s.berries.push({ id: 50 + owner, owner, x: k.x, y: k.y + 0.8, z: k.z, vx: 0, vz: 0, s: k.s, life: 3, bounces: 0, h: 0.8, vh: 0 }); s.butters.push({ id: 70, owner: 0, x: k.x, y: k.y, z: k.z, s: k.s, life: 9, arm: 0 });
  const e = run(s, 0.5).filter((x) => x.kart === 1 && ['hit', 'slip'].includes(x.type)); expect(e.length).toBe(1);
});
