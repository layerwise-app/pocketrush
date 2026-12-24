import { DT } from './tuning';
/** Fixed-step accumulator. Catch-up is bounded, so a stall slows time instead of spiralling. */
export class Clock {
  acc = 0; dropped = 0;
  constructor(readonly maxSteps = 24) {}
  /** Runs the due steps and returns the interpolation fraction towards the next one. */
  advance(seconds: number, step: () => void) {
    this.acc += Math.max(0, seconds);
    let n = 0;
    while (this.acc >= DT - 1e-9) { if (n++ >= this.maxSteps) { this.dropped += Math.floor(this.acc / DT); this.acc %= DT; break; } step(); this.acc -= DT; }
    return Math.min(1, Math.max(0, this.acc / DT));
  }
}
