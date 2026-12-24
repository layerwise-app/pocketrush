import { loadPhysics, Sim, type SimOptions } from '../src/game/sim/sim';
import type { SimEvent } from '../src/game/sim/types';
import * as T from '../src/game/sim/track';
export async function make(o: SimOptions) { await loadPhysics(); const s = new Sim(o); s.phase = 'race'; return s; }
/** Put a kart on the route with a given speed. */
export function put(sim: Sim, i: number, s: number, lat: number, speed: number, yaw = 0) {
  const k = sim.states[i]!, p = { x: 0, y: 0, z: 0 }, t = { x: 0, y: 0, z: 0 }; T.pointAt(s, lat, 0.03, p); T.tangentAt(s, t);
  const a = Math.atan2(t.x, t.z) + yaw, b = -Math.asin(t.y), cy = Math.cos(a / 2), sy = Math.sin(a / 2), cp = Math.cos(b / 2), sp = Math.sin(b / 2);
  Object.assign(k, p, { qx: cy * sp, qy: sy * cp, qz: -sy * sp, qw: cy * cp, vx: Math.sin(a) * speed, vy: t.y * speed, vz: Math.cos(a) * speed, wx: 0, wy: 0, wz: 0, s: T.wrap(s), lat, safeS: T.wrap(s), safeLat: lat, prog: T.wrap(s - T.START) });
  sim.pushState(i);
}
export function run(sim: Sim, seconds: number, each?: (t: number) => void) {
  const all: SimEvent[] = [];
  for (let i = 0; i < seconds * 120; i++) { each?.(i / 120); sim.step(); all.push(...sim.events); sim.events.length = 0; }
  return all;
}
export const log = (...a: unknown[]) => process.stdout.write(a.join(' ') + '\n');
