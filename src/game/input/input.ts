import * as T from '../sim/track';
import type { KartState, Input } from '../sim/types';
import type { Action, Settings } from '../settings';

/** Merges keyboard, gamepad and touch into the one Input struct the simulation accepts. */
export class Controls {
  private down = new Set<string>(); private taps = new Set<Action>(); private padWas = 0; touch = { steer: 0, brake: false, drift: false, item: false, active: false }; look = false; source: 'keyboard' | 'gamepad' | 'touch' = 'keyboard'; enabled = false; capture: ((code: string) => void) | null = null; onAction: (a: 'pause' | 'reset') => void = () => {};
  constructor(private settings: () => Settings) { addEventListener('keydown', this.kd); addEventListener('keyup', this.ku); addEventListener('blur', this.clear); }
  dispose() { removeEventListener('keydown', this.kd); removeEventListener('keyup', this.ku); removeEventListener('blur', this.clear); }
  clear = () => { this.down.clear(); this.touch.steer = 0; this.touch.brake = this.touch.drift = this.touch.item = false; };
  private is(a: Action) { return this.settings().keys[a].some((k) => this.down.has(k)); }
  private kd = (e: KeyboardEvent) => {
    if (this.capture) { e.preventDefault(); const c = this.capture; this.capture = null; c(e.code); return; }
    if (e.target instanceof HTMLInputElement || !this.enabled || e.metaKey || e.ctrlKey) return;
    const keys = this.settings().keys, a = (Object.keys(keys) as Action[]).find((k) => keys[k].includes(e.code)); if (!a) return;
    e.preventDefault(); if (e.repeat) return; this.source = 'keyboard'; this.down.add(e.code); this.taps.add(a); if (a === 'pause' || a === 'reset') this.onAction(a);
  };
  private ku = (e: KeyboardEvent) => { this.down.delete(e.code); };
  vibrate(strength: number, ms: number) {
    if (!this.settings().vibration) return;
    if (this.source === 'gamepad') { const p = navigator.getGamepads?.().find(Boolean); void p?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: strength * 0.6 }).catch(() => {}); } else if (this.source === 'touch') navigator.vibrate?.(Math.min(60, ms * strength));
  }
  read(out: Input, k: KartState, speed: number) {
    const s = this.settings(); if (!this.enabled) { out.steer = out.throttle = out.brake = 0; out.drift = out.item = out.back = false; return; }
    let steer = Number(this.is('right')) - Number(this.is('left')), gas = Number(this.is('gas')), brake = Number(this.is('brake')), drift = this.is('drift') || this.taps.has('drift'), item = this.is('item') || this.taps.has('item'); let look = this.is('look');
    this.taps.clear();
    for (const p of navigator.getGamepads?.() ?? []) {
      if (!p?.connected) continue; const x = p.axes[0] ?? 0, b = (i: number) => p.buttons[i]?.value ?? 0, mag = Math.max(0, (Math.abs(x) - s.deadzone) / (1 - s.deadzone));
      // Cubic blend: fine control around the centre, full lock at the rim.
      const curved = Math.sign(x) * (0.45 * mag + 0.55 * mag ** 3), dpad = b(15) - b(14), used = curved !== 0 || dpad !== 0 || p.buttons.some((q) => q.pressed); if (used) this.source = 'gamepad'; if (this.source !== 'gamepad') continue;
      if (curved || dpad) steer = Math.max(-1, Math.min(1, curved * s.sensitivity + dpad)); gas = Math.max(gas, b(7), b(0)); brake = Math.max(brake, b(6), b(1)); drift ||= b(5) > 0.5 || b(4) > 0.5; item ||= b(2) > 0.5 || b(3) > 0.5; look ||= b(11) > 0.5;
      const start = b(9) > 0.5 ? 1 : 0; if (start && !this.padWas) this.onAction('pause'); this.padWas = start;
    }
    const t = this.touch; if (t.active) { this.source = 'touch'; if (t.steer) steer = Math.sign(t.steer) * Math.min(1, Math.abs(t.steer) ** 1.35 * s.sensitivity); brake = Math.max(brake, Number(t.brake)); drift ||= t.drift; item ||= t.item; }
    if ((s.autoGas || t.active) && !brake) gas = 1;
    // Edge assist only softens the player's own steering near an open edge; physics is identical for everyone.
    const side = Math.sign(k.lat), room = T.HALF_WIDTH - 1.4 - Math.abs(k.lat); if (s.edgeAssist > 0 && room < 3.4 && speed > 6 && !T.railAt(k.s, side)) { const out01 = k.vx * T.rx[Math.floor(k.s)]! * side + k.vz * T.rz[Math.floor(k.s)]! * side; if (out01 > 0) steer += -side * s.edgeAssist * Math.min(1, (3.4 - room) / 3.4) * Math.min(1, out01 / 5); }
    out.steer = Math.max(-1, Math.min(1, steer)); out.throttle = gas; out.brake = brake; out.drift = drift; out.item = item; out.back = this.look = look;
  }
}
