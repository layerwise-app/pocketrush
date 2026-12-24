export type Input = { steer: number; throttle: number; brake: number; drift: boolean; item: boolean; back: boolean };
export const neutral = (): Input => ({ steer: 0, throttle: 0, brake: 0, drift: false, item: false, back: false });

export const ITEMS = ['jet', 'butter', 'shield', 'berry', 'whisk', 'magnet'] as const;
export type Item = (typeof ITEMS)[number];
/** Item slots store index + 1; 0 is empty. */
export const itemId = (i: Item) => ITEMS.indexOf(i) + 1;

export type EventType =
  | 'pad' | 'trick' | 'hop' | 'land' | 'drift' | 'tier' | 'boost' | 'jet' | 'cancel' | 'rail' | 'bump' | 'fall' | 'respawn' | 'star' | 'box' | 'ready'
  | 'butter' | 'slip' | 'shield' | 'block' | 'berry' | 'bounce' | 'hit' | 'whisk' | 'shoved' | 'magnet' | 'pop' | 'lap' | 'finish' | 'go' | 'count';
export type SimEvent = { id: number; tick: number; type: EventType; kart: number; other: number; value: number; x: number; y: number; z: number };

export type Phase = 'grid' | 'countdown' | 'race' | 'done';
export type Mode = 'race' | 'trial' | 'practice';

/** Everything that must be restored to replay a kart. Kept flat so it can be encoded and copied cheaply. */
export class KartState {
  x = 0; y = 0; z = 0; qx = 0; qy = 0; qz = 0; qw = 1;
  vx = 0; vy = 0; vz = 0; wx = 0; wy = 0; wz = 0;
  steer = 0; drift = 0; charge = 0; tier = 0; hopT = 0; airT = 0;
  boostT = 0; jetT = 0; slickT = 0; bumpT = 0; hitT = 0; immuneT = 0; ghostT = 0; shieldT = 0; magnetT = 0; fallT = 0; trickT = 0;
  item = 0; rollT = 0; stars = 0; held = 0;
  /** Route position, lateral offset, last safe position. */
  s = 0; lat = 0; safeS = 0; safeLat = 0;
  /** Unwrapped progress in samples from the start line, gates passed, finished tick. */
  prog = 0; gate = 0; lap = 0; finish = 0; lapTick = 0; best = 0; last = 0; wrongT = 0; place = 1;
}
export type StateKey = keyof KartState;
export const stateKeys = Object.keys(new KartState()) as StateKey[];
export function copyState(from: KartState, to: KartState) { for (const k of stateKeys) to[k] = from[k]; return to; }

/** Per-tick values that rendering and audio read; never needed for replay. */
export class KartView {
  grounded = false; pad = false; wheels = 0; speed = 0; slip = 0; yawRate = 0; throttle = 0; brake = 0; rail = 0; airSpeed = 0;
  comp = [0, 0, 0, 0]; steer = 0;
}
export type Berry = { id: number; owner: number; x: number; y: number; z: number; vx: number; vz: number; s: number; life: number; bounces: number; h: number; vh: number };
export type Butter = { id: number; owner: number; x: number; y: number; z: number; s: number; life: number; arm: number };
