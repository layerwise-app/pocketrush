import { expect, test } from 'vitest';
import { Bot, skillFor } from '../src/game/sim/bot';
import { KART_STATS } from '../src/game/sim/karts';
import { loadPhysics, Sim } from '../src/game/sim/sim';
import { DT, FINISH_WINDOW, LAP_LIMIT, tuning } from '../src/game/sim/tuning';
import { log, make, put, run } from './helpers';

const names = Object.keys(KART_STATS), one = (model: string) => make({ karts: 1, mode: 'practice', models: [model] });
test('ratings all add up to the same budget and no two karts match', () => { for (const s of Object.values(KART_STATS)) expect(Object.values(s).reduce((a, b) => a + b)).toBe(15); expect(new Set(Object.values(KART_STATS).map((s) => Object.values(s).join())).size).toBe(8); });
test('no kart is much faster round the track than another', async () => {
  await loadPhysics(); const laps: Record<string, number> = {};
  for (const n of names) { const all: number[] = []; for (const seed of [77, 5, 23]) { const sim = new Sim({ karts: 1, mode: 'practice', models: [n], seed: 5 }), bot = new Bot(0, 1, seed), t: number[] = []; sim.startCountdown(1); for (let i = 0; t.length < 4 && i < 120 * 120; i++) { if (i % 2 === 0) bot.update(sim, sim.inputs[0]!); sim.step(); for (const e of sim.events) if (e.type === 'lap') t.push(e.value / 120); sim.events.length = 0; } all.push(...t); sim.dispose(); } laps[n] = all.reduce((a, b) => a + b, 0) / all.length; }
  const v = Object.values(laps); log('lap by kart', names.map((n) => `${n} ${laps[n]!.toFixed(2)}`).join('  ')); expect(Math.max(...v) / Math.min(...v)).toBeLessThan(1.09);
});
test('speed, acceleration, handling and traction each do what they say', async () => {
  const top = async (m: string) => { const sim = await one(m); put(sim, 0, 1372, 0, 33); run(sim, 0.8, () => { sim.inputs[0]!.throttle = 1; }); return sim.views[0]!.speed; };
  const launch = async (m: string) => { const sim = await one(m); put(sim, 0, 1330, 0, 0); run(sim, 0.7, () => { sim.inputs[0]!.throttle = 1; }); return sim.views[0]!.speed; };
  const turn = async (m: string) => { const sim = await one(m); put(sim, 0, 1385, 0, 26); run(sim, 0.4, () => { Object.assign(sim.inputs[0]!, { throttle: 1, steer: 1 }); }); return Math.abs(sim.views[0]!.yawRate); };
  const slide = async (m: string) => { const sim = await make({ karts: 2, models: [m, 'Poko'] }); put(sim, 0, 1385, 0, 24); put(sim, 1, 700, 0, 0); const k = sim.states[0]!; sim.butters.push({ id: 1, owner: 1, x: k.x, y: k.y, z: k.z, s: k.s, life: 9, arm: 0 }); run(sim, 0.05); return k.slickT; };
  const r = { top: [await top('Bobo'), await top('Mint')], launch: [await launch('Mint'), await launch('Bobo')], turn: [await turn('Nori'), await turn('Kuma')], slide: [await slide('Mochi'), await slide('Kuma')] };
  log('fast/slow', Object.entries(r).map(([k, [a, b]]) => `${k} ${a!.toFixed(2)}/${b!.toFixed(2)}`).join('  ')); for (const [a, b] of Object.values(r)) expect(a!).toBeGreaterThan(b! * 1.04);
});
test('a heavy kart shoves a light one, not the other way round', async () => {
  const sim = await make({ karts: 2, mode: 'practice', models: ['Bobo', 'Mochi'] }); put(sim, 0, 1385, 0, 18); put(sim, 1, 1391, 0, 6); const before = [sim.states[0]!.vz, sim.states[1]!.vz], b4 = [sim.states[0]!.vx, sim.states[1]!.vx]; run(sim, 0.35);
  const d = sim.states.map((k, i) => Math.hypot(k.vx - b4[i]!, k.vz - before[i]!)); log('velocity change heavy', d[0]!.toFixed(1), 'light', d[1]!.toFixed(1)); expect(d[1]!).toBeGreaterThan(d[0]! * 1.5);
});
test('a race always ends: at the limit if nobody finishes, soon after the winner otherwise', async () => {
  const sim = await make({ karts: 2, laps: 1 }); sim.raceTick = sim.tick; run(sim, LAP_LIMIT - 1); expect(sim.phase).toBe('race'); run(sim, 1.1); expect(sim.phase).toBe('done');
  const two = await make({ karts: 2, laps: 3 }); two.raceTick = two.tick; run(two, 5); two.states[1]!.finish = 600; run(two, FINISH_WINDOW - 1); expect(two.phase).toBe('race'); run(two, 1.1); expect(two.phase).toBe('done'); expect(two.states[1]!.place).toBe(1);
});
/** Stands in for a person: `skill` is steadiness, `held` the share of top speed they average on the throttle, then whether they ever drift. SWEEP=1 tries every level. */
class Person extends Bot { constructor(i: number, skill: number, seed: number, private held: number, private drifts: boolean) { super(i, skill, seed); } protected override pace() { return this.held; } override update(sim: Sim, out: Sim['inputs'][number]) { super.update(sim, out); if (!this.drifts) out.drift = false; } }
const sweep = !!process.env.SWEEP;
test.each(([['beginner', 0.15, 0.82, false], ['average', 0.5, 0.9, false], ['good', 0.85, 0.98, true]] as const).filter((p) => sweep || p[0] === 'average'))('rivals against a %s player', async (who, skill, held, drifts) => {
  await loadPhysics(); const rows: string[] = [];
  for (const level of sweep ? ['Easy', 'Normal', 'Hard'] : ['Normal']) { const places: number[] = [], times: string[] = []; for (let seed = 1; seed <= 3; seed++) {
    const order = names.filter((n) => n !== 'Poko'), models = [...order.slice(0, 5), 'Poko', ...order.slice(5)], sim = new Sim({ karts: 8, seed, models }), bots = models.map((_, i) => (i === 5 ? new Person(5, skill, seed, held, drifts) : new Bot(i, skillFor(level, i), seed * 100 + i * 31, [5]))); sim.startCountdown(1);
    for (let n = 0; sim.phase !== 'done' && n < 120 * 200; n++) { if (n % 2 === 0) bots.forEach((b, i) => b.update(sim, sim.inputs[i]!)); sim.step(); sim.events.length = 0; } places.push(sim.states[5]!.place); times.push((sim.states[5]!.finish * DT).toFixed(0)); sim.dispose(); }
    rows.push(`${level} ${places.join(' ')} (${times.join(' ')} s)`); if (who === 'average' && level === 'Normal') { const m = [...places].sort((a, b) => a - b); expect(m[1]!).toBeLessThanOrEqual(5); expect(m[2]!).toBeLessThan(8); } }
  log('places for a', who, 'player:', rows.join(' | '), 'top speed', tuning.topSpeed);
}, 60000);
