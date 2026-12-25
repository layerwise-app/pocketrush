import { describe, expect, test } from 'vitest';
import { Bot } from '../src/game/sim/bot';
import { Clock } from '../src/game/sim/clock';
import { tuning } from '../src/game/sim/tuning';
import { loadPhysics } from '../src/game/sim/sim';
import * as T from '../src/game/sim/track';
import { log, make, put, run } from './helpers';

describe('suspension', () => {
  test('settles on the wood with every wheel loaded', async () => {
    const sim = await make({ karts: 1, mode: 'practice' }); put(sim, 0, 20, 0, 0); run(sim, 1.5);
    const k = sim.states[0]!; expect(sim.views[0]!.wheels).toBe(4); expect(Math.abs(k.y - 0)).toBeLessThan(0.03); expect(Math.abs(k.vy)).toBeLessThan(0.15); expect(Math.hypot(k.vx, k.vz)).toBeLessThan(0.1);
  });
  test('stays planted over the whole lap, the wrap seam and both bridge decks at boost speed', async () => {
    const sim = await make({ karts: 1, mode: 'practice' }); let lost = 0, worst = 0;
    for (let s = 0; s < T.N; s += 12) for (const lat of [-9, 0, 9]) { if (T.RAMPS.some((r) => s > r.s - 22 && s < r.s + r.len + 40 && Math.abs(lat - r.lat) < r.half + 2)) continue; // ramps are meant to launch
      put(sim, 0, s, lat, 50); run(sim, 0.16); const k = sim.states[0]!, p = { s: 0, lat: 0, y: 0 }; T.project(k.x, k.z, k.s, p);
      worst = Math.max(worst, Math.abs(k.y - p.y)); if (k.y < p.y - 0.4) lost++;
    }
    log('deck tracking worst height error', worst.toFixed(3)); expect(lost).toBe(0); expect(worst).toBeLessThan(0.5);
  });
});
describe('steering', () => {
  test('quick taps move the line without oscillation', async () => {
    const sim = await make({ karts: 1, mode: 'practice' }); put(sim, 0, 1380, 0, 26); const yaw: number[] = [];
    run(sim, 0.9, (t) => { const i = sim.inputs[0]!; i.throttle = 1; i.steer = t < 0.1 ? 1 : 0; yaw.push(sim.views[0]!.yawRate); });
    const after = yaw.slice(30); const flips = after.filter((v, i) => i && Math.abs(v) > 0.03 && Math.sign(v) !== Math.sign(after[i - 1]!)).length;
    log('tap peak yaw', Math.max(...yaw.map(Math.abs)).toFixed(2), 'residual', Math.abs(yaw.at(-1)!).toFixed(4), 'reversals', flips);
    expect(flips).toBe(0); expect(Math.abs(yaw.at(-1)!)).toBeLessThan(0.02);
  });
  test('steering reaches the tyres within two 60 Hz frames', async () => {
    const sim = await make({ karts: 1, mode: 'practice' }); put(sim, 0, 1380, 0, 24); run(sim, 0.2); let first = 0;
    run(sim, 0.2, () => { sim.inputs[0]!.steer = 1; if (!first && Math.abs(sim.views[0]!.yawRate) > 0.02) first = sim.tick; });
    const used = first - (sim.tick - 24); log('steer to yaw', used, 'ticks of 8.3 ms'); expect(used).toBeLessThanOrEqual(4);
  });
  test('slalom at speed keeps momentum and control', async () => {
    const sim = await make({ karts: 1, mode: 'practice' }); put(sim, 0, 1375, 0, 26); let slip = 0;
    run(sim, 1.6, (t) => { const i = sim.inputs[0]!; i.throttle = 1; i.steer = Math.sign(Math.sin(t * 2 * Math.PI * 1.25 + 1.2)) * 0.8; slip = Math.max(slip, Math.abs(sim.views[0]!.slip)); });
    log('slalom exit speed', sim.views[0]!.speed.toFixed(1), 'max slip', slip.toFixed(2)); expect(sim.views[0]!.speed).toBeGreaterThan(24); expect(slip).toBeLessThan(0.45);
  });
  test('braking tightens the turn; reverse works', async () => {
    const turn = async (brake: number) => { const sim = await make({ karts: 1, mode: 'practice' }); put(sim, 0, 1385, 0, 24); run(sim, 0.45, () => { Object.assign(sim.inputs[0]!, { steer: 1, throttle: 1 - brake, brake }); }); return Math.abs(sim.views[0]!.yawRate); };
    expect(await turn(0.4)).toBeGreaterThan(await turn(0));
    const sim = await make({ karts: 1, mode: 'practice' }); put(sim, 0, 20, 0, 0); run(sim, 1.5, () => { sim.inputs[0]!.brake = 1; }); expect(sim.views[0]!.speed).toBeLessThan(-6); expect(sim.views[0]!.speed).toBeGreaterThan(-10);
  });
  test('climbs keep momentum', async () => {
    const sim = await make({ karts: 1, mode: 'practice' }); put(sim, 0, 250, 0, 36); run(sim, 0.6, () => { sim.inputs[0]!.throttle = 1; }); log('uphill speed', sim.views[0]!.speed.toFixed(1)); expect(sim.views[0]!.speed).toBeGreaterThan(32);
  });
});
describe('boost pads', () => {
  test('every pad fires once, reaches boost speed, wears off and keeps the kart on the road', async () => {
    const sim = await make({ karts: 1, mode: 'practice' }), peaks: string[] = [];
    for (const p of T.PADS) {
      put(sim, 0, p.s - 12, p.lat, 36); sim.states[0]!.boostT = 0; let peak = 0, high = 0;
      const ev = run(sim, 0.75, () => { sim.inputs[0]!.throttle = 1; const k = sim.states[0]!, q = { s: 0, lat: 0, y: 0 }; T.project(k.x, k.z, k.s, q); peak = Math.max(peak, sim.views[0]!.speed); high = Math.max(high, k.y - q.y); });
      expect(ev.filter((e) => e.type === 'pad').length, `pad ${p.s}`).toBe(1); expect(peak).toBeGreaterThan(tuning.boostSpeed * 0.9); peaks.push(`${p.s}:${peak.toFixed(0)}/${high.toFixed(2)}`);
    }
    log('pad peak speed / height', peaks.join(' '));
  });
  test('missing a pad or being airborne gives nothing, and pads never overlap the grid', async () => {
    const sim = await make({ karts: 8 }); expect(sim.states.some((k) => T.onPad(k.s, k.lat))).toBe(false);
    const p = T.PADS[0]!; put(sim, 0, p.s - 8, p.lat - 6, 36); expect(run(sim, 0.4).some((e) => e.type === 'pad' && e.kart === 0)).toBe(false);
    put(sim, 0, p.s - 2, p.lat, 36); sim.states[0]!.y += 3; sim.pushState(0); expect(run(sim, 0.15).some((e) => e.type === 'pad' && e.kart === 0)).toBe(false);
  });
});
describe('jump ramps', () => {
  test('every ramp launches, clears the lip and lands back on the road', async () => {
    const sim = await make({ karts: 1, mode: 'practice' }), out: string[] = [], bad: string[] = [], bot = new Bot(0, 0.9, 3);
    for (const r of T.RAMPS) for (const [name, speed, off] of [['fast', 36, 0], ['slow', 24, 0], ['edge', 36, r.half - 0.5]] as const) {
      put(sim, 0, r.s - 14, r.lat + off, speed); Object.assign(sim.states[0]!, { boostT: 0, trickT: 0, airT: 0, fallT: 0 }); let air = 0, high = 0, wide = 0, land = 0, left = 0; const k = sim.states[0]!;
      run(sim, 2.2, (t) => { if (t < 0.35) Object.assign(sim.inputs[0]!, { steer: 0, throttle: 1, drift: false, brake: 0 }); else bot.update(sim, sim.inputs[0]!); const q = { s: 0, lat: 0, y: 0 }; T.project(k.x, k.z, k.s, q); if (!sim.views[0]!.grounded) { if (!left && k.airT > 0.05) left = k.s; if (!land) air = Math.max(air, k.airT); } else if (air > 0.25 && !land) land = k.s; high = Math.max(high, k.y - q.y); wide = Math.max(wide, Math.abs(k.lat)); });
      out.push(`${r.s}/${name} air ${air.toFixed(2)}s high ${high.toFixed(1)} land +${(T.delta(r.s + r.len, land) * T.STEP).toFixed(0)}u lat ${wide.toFixed(1)}`); bad.push(...(name !== 'edge' && air < 0.3 ? [out.at(-1)! + ' SHORT'] : []), ...(air > 1.5 || wide > 12.6 || k.fallT ? [out.at(-1)! + ' OFF'] : []));
    }
    log('ramps\n  ' + out.join('\n  ')); expect(bad).toEqual([]);
  });
  test('a trick in the air pays out once, on landing; none without the ramp', async () => {
    const jump = async (press: boolean) => { const sim = await make({ karts: 1, mode: 'practice' }), r = T.RAMPS[1]!; put(sim, 0, r.s - 14, r.lat, 36); return run(sim, 2, () => { const i = sim.inputs[0]!; i.throttle = 1; i.drift = press && sim.states[0]!.airT > 0.05 && sim.states[0]!.airT < 0.2; }); };
    const yes = await jump(true), no = await jump(false); expect(yes.filter((e) => e.type === 'trick').length).toBe(1); expect(yes.filter((e) => e.type === 'boost').length).toBe(1); expect(yes.find((e) => e.type === 'boost')!.tick).toBeGreaterThan(yes.find((e) => e.type === 'trick')!.tick + 20); expect(no.some((e) => e.type === 'trick' || e.type === 'boost')).toBe(false);
    const flat = await make({ karts: 1, mode: 'practice' }); put(flat, 0, 1390, 0, 30); expect(run(flat, 0.8, (t) => { flat.inputs[0]!.drift = t > 0.1; }).some((e) => e.type === 'trick')).toBe(false);
  });
  test('both edges are guarded all the way round', () => { for (let s = 0; s < T.N; s++) for (const side of [1, -1]) expect(T.railAt(s, side, 2), `${s} ${side}`).toBe(true); });
});
describe('drift', () => {
  test('hop, tiers, tighten and widen, release boost', async () => {
    const path = async (steer: number) => {
      const sim = await make({ karts: 1, mode: 'practice' }); put(sim, 0, 1390, -10.5, 25); let turned = 0;
      const ev = run(sim, 1.1, (t) => { Object.assign(sim.inputs[0]!, { throttle: 1, drift: t > 0.02, steer: t < 0.45 ? 1 : steer }); turned += Math.abs(sim.views[0]!.yawRate) / 120; }); return { turned, ev, sim };
    };
    const tight = await path(1), wide = await path(-0.8); log('drift rotation tight', tight.turned.toFixed(2), 'wide', wide.turned.toFixed(2)); expect(tight.turned).toBeGreaterThan(wide.turned * 1.35);
    expect(tight.ev.filter((e) => e.type === 'hop').length).toBe(1); expect(tight.ev.some((e) => e.type === 'tier')).toBe(true);
    const out = run(tight.sim, 0.2, () => { tight.sim.inputs[0]!.drift = false; }); expect(out.some((e) => e.type === 'boost')).toBe(true);
  });
  test('cannot be charged parked or in a straight line', async () => {
    for (const [speed, steer, throttle] of [[0, 1, 0], [25, 0, 1], [6, 1, 0]] as const) {
      const sim = await make({ karts: 1, mode: 'practice' }); put(sim, 0, 1370, 0, speed);
      const ev = run(sim, 1.2, (t) => Object.assign(sim.inputs[0]!, { throttle, steer, drift: t > 0.02 })); expect(ev.some((e) => e.type === 'tier' || e.type === 'boost')).toBe(false);
    }
  });
  test('braking cancels cleanly without a boost', async () => {
    const sim = await make({ karts: 1, mode: 'practice' }); put(sim, 0, 1390, -7, 25);
    const ev = run(sim, 1.3, (t) => Object.assign(sim.inputs[0]!, { throttle: 1, steer: 1, drift: t > 0.02 && t < 1.2, brake: t > 1.1 ? 1 : 0 })); expect(sim.states[0]!.drift).toBe(0); expect(ev.some((e) => e.type === 'boost')).toBe(false);
  });
});
describe('contacts', () => {
  test('rail scrape keeps tangential speed and never sticks or climbs', async () => {
    const sim = await make({ karts: 1, mode: 'practice' }); put(sim, 0, 1200, 8, 26, -0.3); let min = 99, high = 0;
    const ev = run(sim, 1.5, () => { sim.inputs[0]!.throttle = 1; min = Math.min(min, sim.views[0]!.speed || 99); high = Math.max(high, Math.abs(sim.states[0]!.lat)); });
    log('rail scrape min speed', min.toFixed(1), 'exit', sim.views[0]!.speed.toFixed(1), 'max lateral', high.toFixed(2), 'contacts', ev.filter((e) => e.type === 'rail').length); expect(ev.some((e) => e.type === 'rail')).toBe(true); expect(min).toBeGreaterThan(17); expect(high).toBeLessThan(12.5);
  });
  test('no tunnelling through any guard at peak boost, including near endpoints', async () => {
    const sim = await make({ karts: 1, mode: 'practice' }); let through = 0, n = 0;
    for (const g of T.RAILS) for (let s = g.start + 5; s < g.end - 14; s += 17) for (const a of [0.5, 1.2]) { put(sim, 0, s, g.side * 9.5, 58, -g.side * a); sim.states[0]!.fallT = 0; run(sim, 0.12); n++; if (sim.states[0]!.lat * g.side > 12.9) through++; }
    log('rail shots', n, 'through', through); expect(through).toBe(0);
  });
  test('hopping into a guard at boost speed never clears it', async () => {
    const sim = await make({ karts: 1, mode: 'practice' }); let over = 0, n = 0;
    for (let s = 0; s < T.N; s += 24) for (const side of [1, -1]) { put(sim, 0, s, side * 9, 50, -side * 0.5); Object.assign(sim.states[0]!, { fallT: 0, held: 0, airT: 0, trickT: 0, hopT: 0 }); run(sim, 0.7, (t) => Object.assign(sim.inputs[0]!, { throttle: 1, steer: 0, drift: t > 0.03 && t < 0.1 || t > 0.2 && t < 0.25 })); n++; if (Math.abs(sim.states[0]!.lat) > 12.9 || sim.states[0]!.fallT > 0) over++; }
    log('hops into guards', n, 'over', over); expect(over).toBe(0);
  });
  test('going over a guard is a real fall that returns quickly to a clear safe spot without gaining progress', async () => {
    const sim = await make({ karts: 1, mode: 'practice' }); put(sim, 0, 340, 11, 26, -0.8); sim.states[0]!.y += 4.5; sim.pushState(0); const before = sim.states[0]!.prog; let fell = 0, back = 0;
    run(sim, 3, (t) => { const k = sim.states[0]!; if (!fell && k.fallT > 0) fell = t; if (fell && !back && k.fallT <= 0) back = t; });
    log('fall recovery', (back - fell).toFixed(2), 's'); expect(fell).toBeGreaterThan(0); expect(back - fell).toBeLessThan(1); expect(sim.states[0]!.prog).toBeLessThan(before + 60); expect(sim.states[0]!.ghostT).toBeGreaterThanOrEqual(0);
  });
  test('falling from the upper bridge deck is never a shortcut to the lower one', async () => {
    const sim = await make({ karts: 1, mode: 'practice' }); let bad = 0;
    for (let s = 285; s < 365; s += 8) for (const side of [-1, 1]) { put(sim, 0, s, side * 11, 26, -side * 0.9); sim.states[0]!.y += 4.5; sim.pushState(0); const p = sim.states[0]!.prog; run(sim, 2.2); if (Math.abs(sim.states[0]!.prog - p) > 130) bad++; } expect(bad).toBe(0);
  });
  test('head-on, side swipe and eight-kart pile-up settle without launches', async () => {
    const sim = await make({ karts: 8, mode: 'practice' });
    for (let i = 0; i < 8; i++) put(sim, i, 1385 + (i % 4) * 9, i < 4 ? -2 : 2, i % 4 === 3 ? 0 : 26); let up = 0, spin = 0;
    const ev = run(sim, 1.5, () => { sim.states.forEach((k, i) => { sim.inputs[i]!.throttle = 1; up = Math.max(up, k.y); spin = Math.max(spin, Math.abs(sim.views[i]!.yawRate)); }); });
    const speeds = sim.views.map((v) => v.speed); log('pile-up bumps', ev.filter((e) => e.type === 'bump').length, 'peak height', up.toFixed(2), 'peak yaw', spin.toFixed(1), 'exit speeds', speeds.map((v) => v.toFixed(0)));
    expect(up).toBeLessThan(5); expect(Math.min(...speeds)).toBeGreaterThan(8);
  });
  test('boosted landing settles inside half a second', async () => {
    const sim = await make({ karts: 1, mode: 'practice' }); put(sim, 0, 1385, 0, 48); sim.states[0]!.y += 2.2; sim.states[0]!.vy = 0; sim.pushState(0); sim.states[0]!.boostT = 1; let landed = 0, settled = 0;
    run(sim, 1.15, (t) => { const v = sim.views[0]!; sim.inputs[0]!.throttle = 1; if (!landed && v.grounded && t > 0.1) landed = t; if (landed && Math.abs(v.airSpeed) > 0.6) settled = t; });
    log('landing settle', (settled - landed).toFixed(2), 's'); expect(landed).toBeGreaterThan(0); expect(settled - landed).toBeLessThan(0.5);
  });
});
test('render rate does not change the simulation', async () => {
  await loadPhysics(); const ends: string[] = [];
  for (const fps of [30, 60, 120]) {
    const sim = await make({ karts: 1, mode: 'practice' }); put(sim, 0, 1380, 0, 20); const clock = new Clock();
    for (let f = 0; f < fps * 2; f++) clock.advance(1 / fps, () => { const t = sim.tick / 120; if (sim.tick >= 230) return; Object.assign(sim.inputs[0]!, { throttle: 1, steer: Math.sin(t * 5) * 0.4 }); sim.step(); });
    const k = sim.states[0]!; expect(sim.tick).toBe(230); ends.push([k.x, k.y, k.z, k.vx].map((v) => v.toFixed(6)).join());
  }
  expect(new Set(ends).size).toBe(1); expect(tuning.gravity).toBe(32);
});
