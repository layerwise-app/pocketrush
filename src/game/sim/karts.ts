import type { KartName } from '../render/assets';

/** Five ratings from 1 to 5, as on Mario Kart 8's kart screen. Every kart's ratings add up to 15. */
export type Stats = { speed: number; acceleration: number; weight: number; handling: number; traction: number };
export const STATS: { key: keyof Stats; name: string; hint: string }[] = [
  { key: 'speed', name: 'Speed', hint: 'Top speed' }, { key: 'acceleration', name: 'Acceleration', hint: 'How quickly it reaches top speed' }, { key: 'weight', name: 'Weight', hint: 'Pushes lighter karts aside in a bump' },
  { key: 'handling', name: 'Handling', hint: 'How tightly it turns and drifts' }, { key: 'traction', name: 'Traction', hint: 'Keeps speed in bends and grip on butter' }
];
const s = (speed: number, acceleration: number, weight: number, handling: number, traction: number): Stats => ({ speed, acceleration, weight, handling, traction });
export const KART_STATS: Record<KartName, Stats> = {
  Nori: s(2, 4, 2, 5, 2), Mochi: s(4, 4, 1, 4, 2), Poko: s(3, 3, 3, 3, 3), Tora: s(5, 2, 4, 2, 2), Mint: s(1, 5, 1, 4, 4), Bobo: s(5, 1, 5, 2, 2), Choco: s(3, 3, 4, 2, 3), Kuma: s(4, 2, 4, 1, 4)
};
/** What the ratings do to the shared tuning. A 3 in everything drives exactly as tuned. */
export type Spec = { speed: number; accel: number; mass: number; handling: number; /** Handling again: how tightly it can turn in a drift. */ drift: number; /** And how quickly the stick takes effect in one, where handling is felt most. */ stick: number; grip: number; /** Multiplies speed lost in bends and time spent sliding on butter. */ scrub: number };
export function specOf(kart?: string): Spec {
  const q = KART_STATS[kart as KartName] ?? s(3, 3, 3, 3, 3), n = (k: keyof Stats) => q[k] - 3;
  return { speed: 1 + n('speed') * 0.02, accel: 1 + n('acceleration') * 0.15, mass: 1.28 ** n('weight'), handling: 1 + n('handling') * 0.06, drift: 1 + n('handling') * 0.07, stick: 1 + n('handling') * 0.15, grip: 1 + n('traction') * 0.15, scrub: 1 - n('traction') * 0.22 };
}
