import type { Item } from './types';
/** Central item rules: durations in seconds, distances in scene units. */
export const RULES = {
  roll: 1.1, boxRespawn: 4, starRespawn: 6, boxRadius: 1.95, boxScale: 0.64, starRadius: 2.1,
  starCap: 10, starSpeed: 0.0045, starLoss: 3, hitImmunity: 2.6, hitTime: 0.95, hitSpeedKeep: 0.42,
  shield: 8, magnet: 6, magnetRadius: 15,
  butterRadius: 2.3, butterLife: 24, butterArm: 0.45, slick: 1.05, maxButter: 16,
  berrySpeed: 58, berryLife: 5, berryBounces: 5, berryRadius: 1.75, berryOwnerSafe: 0.35, maxBerries: 12,
  whiskRadius: 10, whiskPush: 15,
  respawn: 0.75, protection: 1.8
} as const;
export const ITEM_INFO: Record<Item, { name: string; hint: string }> = {
  jet: { name: 'Espresso Jet', hint: 'A burst of thrust' },
  butter: { name: 'Butter Slick', hint: 'Drops a low-grip pat behind you' },
  shield: { name: 'Citrus Shield', hint: 'Blocks one hit for 8 seconds' },
  berry: { name: 'Berry Pop', hint: 'Bounces off rails. Hold brake to throw back' },
  whisk: { name: 'Whisk Pulse', hint: 'Shoves nearby karts and clears hazards' },
  magnet: { name: 'Sugar Magnet', hint: 'Pulls in nearby stars' }
};
/** Weights for the leader and for last place; positions between are blended. */
const LEAD: Record<Item, number> = { jet: 8, butter: 30, shield: 28, berry: 14, whisk: 8, magnet: 12 };
const LAST: Record<Item, number> = { jet: 38, butter: 6, shield: 10, berry: 22, whisk: 14, magnet: 10 };
export function rollItem(place: number, count: number, random: number): Item {
  const t = count > 1 ? (place - 1) / (count - 1) : 0.5;
  const names = Object.keys(LEAD) as Item[], w = names.map((n) => LEAD[n] * (1 - t) + LAST[n] * t);
  let r = random * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < names.length; i++) if ((r -= w[i]!) <= 0) return names[i]!;
  return 'jet';
}
