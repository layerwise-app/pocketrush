/** All handling numbers live here. Units: scene units, seconds, radians. */
export const defaultTuning = {
  gravity: 32,
  // Drive
  topSpeed: 36, accel: 34, coast: 6, brake: 58, reverseSpeed: 9, overspeedDrag: 1.5, slopeAssist: 0.72,
  // Steering
  steerRise: 7.5, steerFall: 15, minRadius: 5.2, steerGrip: 60, yawResponse: 15, brakeTurnIn: 0.22,
  // Tyres
  lateralGrip: 105, lateralResponse: 13, slickGrip: 0.16, bumpGrip: 0.35,
  // Drift
  hop: 5.2, driftMinSpeed: 14, driftTurnMin: 0.55, driftTurnMax: 2.3, driftSlip: 0.42, driftSlipRange: 0.2, driftGrip: 94, driftDrag: 1.4,
  driftTier1: 0.6, driftTier2: 1.35, driftTier3: 2.3,
  // Boost
  boostSpeed: 50, boostAccel: 130, boostT1: 0.6, boostT2: 1.05, boostT3: 1.6, jetTime: 1.6, startBoost: 0.9, padTime: 0.95, trickBoost: 0.9, airTurn: 0.9,
  // Suspension
  springHz: 3.4, damping: 0.62, droop: 0.24, restLength: 0.75,
  // Contact
  kartRestitution: 0.28, railRestitution: 0.12, railAlign: 5
};
export type Tuning = typeof defaultTuning;
export const tuning: Tuning = { ...defaultTuning };
export const presets: Record<string, Partial<Tuning>> = {
  Default: {},
  Relaxed: { topSpeed: 30, boostSpeed: 42, driftTier1: 0.5, driftTier2: 1.15, driftTier3: 2 },
  Loose: { lateralGrip: 62, lateralResponse: 8, driftSlip: 0.52, driftTurnMax: 2.45 }
};
export function applyPreset(name: string) { Object.assign(tuning, defaultTuning, presets[name] ?? {}); }

export const HZ = 120;
export const DT = 1 / HZ;
/** One input frame covers this many simulation ticks (60 Hz input). */
export const TICKS_PER_INPUT = 2;
export const LAPS = 3;
/** Seconds the rest of the field has to finish once the first kart is home. */
export const FINISH_WINDOW = 40;
export const MAX_KARTS = 8;
export const KART_SCALE = 0.76;
/** The model wheelbase is 2.07 * 0.76 = 1.573 units; a real racing kart's is about 1.04 m. */
export const METERS_PER_UNIT = 1.04 / (2.07 * KART_SCALE);
export const toKmh = (unitsPerSecond: number) => unitsPerSecond * METERS_PER_UNIT * 3.6;
