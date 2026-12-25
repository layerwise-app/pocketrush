import { expect, test } from 'vitest';
import { log, make, put, run } from './helpers';

/** Drifts right on the start straight, then does something with the stick for a moment, as a keyboard player would. */
async function drift(model: string, stick: (t: number) => number, seconds = 0.8) {
  const sim = await make({ karts: 1, mode: 'practice', models: [model] }); put(sim, 0, 1378, -10, 27); const yaw: number[] = [], slip: number[] = [];
  run(sim, seconds, (t) => { Object.assign(sim.inputs[0]!, { throttle: 1, drift: t > 0.02, steer: stick(t) }); yaw.push(Math.abs(sim.views[0]!.yawRate)); slip.push(Math.abs(sim.views[0]!.slip)); }); return { yaw, slip };
}
test('drift steering is calm: a short tap barely moves the kart, and low handling is calmer still', async () => {
  const rows: Record<string, { peak: number; tap: number; swing: number }> = {};
  for (const m of ['Nori', 'Poko', 'Bobo', 'Kuma']) {
    const hold = await drift(m, () => 1), tap = await drift(m, (t) => (t > 0.5 && t < 0.6 ? 0 : 1)), at = (a: number[]) => a.slice(60, 84);
    rows[m] = { peak: Math.max(...hold.yaw.slice(50)), tap: Math.max(...at(hold.yaw).map((v, i) => Math.abs(v - at(tap.yaw)[i]!))), swing: Math.max(...at(hold.slip).map((v, i) => Math.abs(v - at(tap.slip)[i]!))) };
  }
  log('drift turn rate / change from a 0.1 s tap / nose swing', Object.entries(rows).map(([k, r]) => `${k} ${r.peak.toFixed(2)}/${r.tap.toFixed(2)}/${r.swing.toFixed(3)}`).join('  '));
  if (process.env.MEASURE) return; expect(rows.Bobo!.peak).toBeLessThan(rows.Nori!.peak * 0.92); expect(rows.Bobo!.tap).toBeLessThan(rows.Nori!.tap * 0.65); for (const r of Object.values(rows)) expect(r.tap).toBeLessThan(0.65);
});
