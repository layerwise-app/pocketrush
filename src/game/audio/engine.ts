import manifest from './manifest.json';
import type { Session } from '../session/base';
import type { SimEvent } from '../sim/types';
import { tuning } from '../sim/tuning';
import type { Settings } from '../settings';

type Meta = { file: string; loop: boolean; gainDb: number; baseHz?: number; durationSec: number };
const META = manifest.sounds as unknown as Record<string, Meta>;
export type SoundName = keyof typeof manifest.sounds;
const db = (v: number) => 10 ** (v / 20), clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
type Loop = { src: AudioBufferSourceNode; gain: GainNode; base: number; hz: number };
const ON = ['engine-idle', 'engine-low', 'engine-mid', 'engine-high'] as const, OFF = ['engine-idle', 'engine-coast-low', 'engine-coast-high'] as const;
/** Equal-power weights for the two recorded bands either side of the wanted firing frequency. */
function bands(names: readonly string[], hz: number, out: Record<string, number>, scale: number) {
  const f = names.map((n) => META[n]!.baseHz!), last = f.length - 1; if (hz <= f[0]!) { out[names[0]!] = (out[names[0]!] ?? 0) + scale; return; } if (hz >= f[last]!) { out[names[last]!] = (out[names[last]!] ?? 0) + scale; return; }
  let i = 0; while (hz > f[i + 1]!) i++; const u = Math.log(hz / f[i]!) / Math.log(f[i + 1]! / f[i]!); out[names[i]!] = (out[names[i]!] ?? 0) + Math.cos((u * Math.PI) / 2) * scale; out[names[i + 1]!] = (out[names[i + 1]!] ?? 0) + Math.sin((u * Math.PI) / 2) * scale;
}
/** Playback, mixing and spatialisation of recorded files only. Nothing here generates sound. */
export class AudioEngine {
  ctx: AudioContext | null = null; private bus: Record<'master' | 'engine' | 'effects' | 'ambience', GainNode> | null = null; private buffers = new Map<string, AudioBuffer>(); private loops = new Map<string, Loop>(); private remotes: { src: AudioBufferSourceNode; gain: GainNode; pan: PannerNode }[] = []; private hz = 41; private load = 0; private voices: { end: number; pri: number; src: AudioBufferSourceNode }[] = []; private recent = new Map<string, number>(); private nextKitchen = 6; private lastThrottle = 0; private popT = 0; private wasActive = false; private levelTap: AnalyserNode | null = null; loaded = 0; failed: string[] = [];
  readonly engineState = { hz: 41, load: 0, weights: {} as Record<string, number> };
  constructor(private settings: () => Settings) { document.addEventListener('visibilitychange', this.vis); }
  /** Must be called from a user gesture. Safe to call again. */
  unlock() {
    if (!this.ctx) {
      const c = (this.ctx = new AudioContext({ latencyHint: 'interactive' })), g = () => c.createGain(), limiter = c.createDynamicsCompressor(); limiter.threshold.value = -9; limiter.knee.value = 6; limiter.ratio.value = 12; limiter.attack.value = 0.002; limiter.release.value = 0.16; this.levelTap = c.createAnalyser(); this.levelTap.fftSize = 2048;
      this.bus = { master: g(), engine: g(), effects: g(), ambience: g() }; for (const b of ['engine', 'effects', 'ambience'] as const) this.bus[b].connect(this.bus.master); this.bus.master.connect(limiter).connect(this.levelTap).connect(c.destination); this.applyVolumes();
      c.onstatechange = () => { if ((c.state as string) === 'interrupted') addEventListener('pointerdown', () => void c.resume(), { once: true }); }; void this.load_();
    }
    if (this.ctx.state !== 'running' && !document.hidden) void this.ctx.resume();
  }
  private async load_() {
    const names = Object.keys(META).sort((a, b) => Number(b.startsWith('engine') || b.startsWith('ui')) - Number(a.startsWith('engine') || a.startsWith('ui'))); let i = 0;
    const work = async () => { while (i < names.length) { const n = names[i++]!; try { const r = await fetch('/' + META[n]!.file); if (!r.ok) throw new Error(String(r.status)); this.buffers.set(n, await this.ctx!.decodeAudioData(await r.arrayBuffer())); this.loaded++; } catch (e) { this.failed.push(`${n}: ${e}`); } } };
    await Promise.all(Array.from({ length: 6 }, work)); this.startAmbience();
  }
  private vis = () => { if (!this.ctx) return; if (document.hidden) void this.ctx.suspend(); else void this.ctx.resume(); };
  applyVolumes() { if (!this.bus || !this.ctx) return; const s = this.settings(), t = this.ctx.currentTime; for (const b of ['master', 'engine', 'effects', 'ambience'] as const) this.bus[b].gain.setTargetAtTime(s[b] ** 1.6, t, 0.03); }
  private loop(name: string, bus: 'engine' | 'effects' | 'ambience' = 'effects') {
    let l = this.loops.get(name); if (l || !this.ctx) return l; const b = this.buffers.get(name); if (!b) return; const src = this.ctx.createBufferSource(), gain = this.ctx.createGain(); src.buffer = b; src.loop = true; gain.gain.value = 0; src.connect(gain).connect(this.bus![bus]); src.start(0, Math.random() * b.duration); l = { src, gain, base: db(META[name]!.gainDb), hz: META[name]!.baseHz ?? 0 }; this.loops.set(name, l); return l;
  }
  private level(name: string, g: number, rate = 1, tau = 0.05, bus: 'engine' | 'effects' = 'effects') { const l = this.loops.get(name) ?? (g > 0.001 ? this.loop(name, bus) : undefined); if (!l || !this.ctx) return; const t = this.ctx.currentTime; l.gain.gain.setTargetAtTime(g * l.base, t, tau); l.src.playbackRate.setTargetAtTime(rate, t, tau); }
  play(name: SoundName, o: { gain?: number; rate?: number; at?: { x: number; y: number; z: number }; pri?: number; gap?: number; bus?: 'effects' | 'ambience' | 'engine' } = {}) {
    const c = this.ctx, b = this.buffers.get(name); if (!c || !b || c.state !== 'running') return; const now = c.currentTime, pri = o.pri ?? 1; if (now - (this.recent.get(name) ?? -9) < (o.gap ?? 0.045)) return; this.recent.set(name, now);
    this.voices = this.voices.filter((v) => v.end > now); if (this.voices.length >= 22) { const low = this.voices.reduce((x, y) => (x.pri <= y.pri ? x : y)); if (low.pri > pri) return; low.src.stop(); this.voices.splice(this.voices.indexOf(low), 1); }
    const src = c.createBufferSource(), g = c.createGain(); src.buffer = b; src.playbackRate.value = o.rate ?? 1; g.gain.value = db(META[name]!.gainDb) * (o.gain ?? 1); src.connect(g); if (o.at) { const p = this.panner(); p.positionX.value = o.at.x; p.positionY.value = o.at.y; p.positionZ.value = o.at.z; g.connect(p).connect(this.bus![o.bus ?? 'effects']); } else g.connect(this.bus![o.bus ?? 'effects']); src.start(); this.voices.push({ end: now + b.duration / (o.rate ?? 1), pri, src });
  }
  private any(stem: string, n: number, o: Parameters<AudioEngine['play']>[1] = {}) { this.play(`${stem}-${1 + Math.floor(Math.random() * n)}` as SoundName, { rate: 0.93 + Math.random() * 0.14, ...o }); }
  private panner() { const p = this.ctx!.createPanner(); p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = 8; p.maxDistance = 160; p.rolloffFactor = 1.5; return p; }
  private startAmbience() { this.loop('ambience-room', 'ambience'); this.loop('ambience-hum', 'ambience'); this.level('ambience-room', 0.7, 1, 1.5); this.level('ambience-hum', 0.35, 1, 1.5); }
  ui(n: 'ui-move' | 'ui-select' | 'ui-back') { this.unlock(); this.play(n, { pri: 3 }); }

  event(e: SimEvent, me: number) {
    const mine = e.kart === me, o = mine ? { pri: 3 } : { at: e, pri: 1 }, v = e.value;
    switch (e.type) {
      case 'count': this.play('countdown-tick', { pri: 5 }); break; case 'go': this.play('countdown-go', { pri: 5 }); break;
      case 'hop': if (mine) this.any('land', 2, { gain: 0.25, rate: 1.35 }); break; case 'land': this.any('land', 2, { ...o, gain: clamp(v / 9, 0.2, 1) }); if (v > 5) this.any('impact-wood', 3, { ...o, gain: clamp(v / 16, 0.1, 0.7) }); break;
      case 'drift': if (mine) this.any('skid', 2, { gain: 0.45, gap: 0.4 }); break; case 'tier': if (mine) this.play('charge-tick', { rate: 0.85 + v * 0.22, pri: 4 }); break;
      case 'boost': this.play('boost-release', { ...o, gain: 0.55 + v * 0.15, rate: 0.94 + v * 0.05 }); if (mine) this.any('engine-pop', 2, { gain: 0.5, bus: 'engine' }); break; case 'jet': this.play('jet-ignite', o); break; case 'trick': this.any('whoosh', 2, { ...o, gain: 1, rate: 1.25 }); if (mine) this.play('charge-tick', { rate: 1.45, pri: 4 }); break; case 'pad': this.play('boost-release', { ...o, gain: 1, rate: 1.12 }); this.any('whoosh', 2, { ...o, gain: 0.7, rate: 1.1 }); break;
      case 'rail': this.any('impact-metal', 3, { ...o, gain: clamp(v / 12, 0.12, 1), gap: 0.12 }); break; case 'bump': this.any(v > 6 ? 'impact-plastic' : 'impact-soft', v > 6 ? 3 : 2, { ...(mine || e.other === me ? { pri: 3 } : { at: e }), gain: clamp(v / 10, 0.2, 1), gap: 0.1 }); break;
      case 'fall': this.play('fall', o); break; case 'respawn': if (mine) this.play('respawn', o); break; case 'star': if (mine) this.any('star', 3, { pri: 2, gain: 0.8 }); break;
      case 'box': this.play('itembox', { ...o, gain: mine ? 1 : 0.5 }); if (mine) this.play('item-roll', { pri: 2 }); break; case 'ready': if (mine) this.play('item-ready', { pri: 4 }); break;
      case 'butter': this.play('butter', o); break; case 'slip': this.play('butter', { ...o, rate: 1.15 }); this.any('skid', 2, { ...o, gain: 0.8 }); break; case 'shield': this.play('shield-up', o); break; case 'block': this.play('shield-hit', { ...o, pri: 4 }); break;
      case 'berry': this.play('berry-launch', o); this.any('whoosh', 2, { ...o, gain: 0.6 }); break; case 'bounce': this.any('berry-bounce', 2, { at: e }); break; case 'hit': case 'pop': this.play('berry-hit', { ...(mine && e.type === 'hit' ? { pri: 5 } : { at: e }), gain: 1.1 }); break;
      case 'whisk': this.play('whisk', o); this.any('whoosh', 2, o); break; case 'shoved': this.any('impact-soft', 2, o); break; case 'magnet': this.play('shield-up', { ...o, rate: 1.25, gain: 0.6 }); break; case 'lap': if (mine) this.play('lap', { pri: 4 }); break; case 'finish': if (mine) this.play('finish', { pri: 5 }); break;
    }
  }
  startEngine() { this.play('engine-start', { pri: 4, gain: 0.8, bus: 'engine' }); this.hz = 41; }
  update(s: Session | null, cam: { position: { x: number; y: number; z: number }; matrixWorld: { elements: ArrayLike<number> } }, dt: number, racing: boolean) {
    const c = this.ctx; if (!c || c.state !== 'running') return; const t = c.currentTime, L = c.listener, e = cam.matrixWorld.elements;
    if (L.positionX) { L.positionX.setTargetAtTime(cam.position.x, t, 0.02); L.positionY.setTargetAtTime(cam.position.y, t, 0.02); L.positionZ.setTargetAtTime(cam.position.z, t, 0.02); L.forwardX.setTargetAtTime(-e[8]!, t, 0.02); L.forwardY.setTargetAtTime(-e[9]!, t, 0.02); L.forwardZ.setTargetAtTime(-e[10]!, t, 0.02); L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0; } else { L.setPosition(cam.position.x, cam.position.y, cam.position.z); L.setOrientation(-e[8]!, -e[9]!, -e[10]!, 0, 1, 0); }
    if ((this.nextKitchen -= dt) < 0) { this.nextKitchen = 9 + Math.random() * 16; const p = { x: -105 + (Math.random() - 0.5) * 200, y: 10, z: -150 }, r = Math.random(); if (r < 0.6) this.any('kitchen-clink', 3, { bus: 'ambience', at: p, pri: 0, gain: 6 }); else this.play(r < 0.75 ? 'kitchen-tap' : r < 0.9 ? 'kitchen-pour' : 'kitchen-kettle', { bus: 'ambience', at: p, pri: 0, gain: 6 }); }
    const active = !!s && racing && !s.paused, all = [...new Set([...ON, ...OFF])];
    if (!active) { if (this.wasActive) { for (const n of [...all, 'tire-scrub', 'drift', 'roll-wood', 'rail-scrape', 'jet-burn', 'magnet-loop']) this.level(n, 0, 1, 0.12); for (const r of this.remotes) r.gain.gain.setTargetAtTime(0, t, 0.1); } this.wasActive = false; return; } this.wasActive = true;
    const st = s.sim.states[s.me]!, v = s.sim.views[s.me]!, sp = Math.abs(v.speed), ratio = clamp(sp / tuning.topSpeed, 0, 1.35), boosting = st.boostT > 0 || st.jetT > 0, slip = Math.abs(v.slip);
    // Firing frequency follows road speed, flares with rear slip and free-revs in the air.
    let target = 41 + 114 * ratio ** 1.2; if (v.grounded) target += st.drift ? 9 : slip * 14; else target += v.throttle > 0.1 ? 24 : -14; if (sp < 7) target = Math.max(target, 41 + v.throttle * 72); if (boosting) target += 8; if (st.fallT > 0) target = 60;
    this.hz += (clamp(target, 40, 176) - this.hz) * (1 - Math.exp(-(target > this.hz ? 8 : 5) * dt)); const want = st.hitT > 0 ? 0 : boosting ? 1 : v.throttle * (v.grounded ? 1 : 0.55); this.load += (want - this.load) * (1 - Math.exp(-14 * dt));
    if (this.lastThrottle > 0.6 && v.throttle < 0.2 && ratio > 0.45) { this.play('engine-lift', { pri: 3, gain: 0.55, gap: 1.2, bus: 'engine', rate: clamp(this.hz / 125, 0.85, 1.2) }); this.popT = 0.25 + Math.random() * 0.3; } this.lastThrottle = v.throttle; if (this.popT > 0 && (this.popT -= dt) <= 0 && v.throttle < 0.2) this.any('engine-pop', 2, { gain: 0.35, pri: 2, bus: 'engine' });
    const w: Record<string, number> = {}; bands(ON, this.hz, w, Math.sin((this.load * Math.PI) / 2)); bands(OFF, this.hz, w, Math.cos((this.load * Math.PI) / 2) * 0.72); const loud = 0.5 + 0.38 * this.load + 0.12 * Math.min(1, ratio);
    for (const n of all) this.level(n, (w[n] ?? 0) * loud, clamp(this.hz / META[n]!.baseHz!, 0.62, 1.62), 0.035, 'engine'); Object.assign(this.engineState, { hz: this.hz, load: this.load, weights: w });
    const g = v.grounded; this.level('roll-wood', g ? clamp(ratio, 0, 1) ** 1.3 * 0.55 : 0, 0.7 + ratio * 0.5); this.level('drift', g && st.drift ? clamp((slip - 0.12) * 2.2, 0, 0.8) : 0, 0.92 + ratio * 0.12, 0.06); this.level('tire-scrub', g ? clamp(st.slickT > 0 ? 0.7 : (slip - 0.08) * 2 + (v.brake > 0.5 && sp > 6 ? 0.4 : 0), 0, 0.7) : 0, 0.9 + ratio * 0.2); this.level('rail-scrape', v.rail > 0 && sp > 3 ? clamp(v.rail * ratio, 0, 0.8) : 0, 0.85 + ratio * 0.25, 0.04); this.level('jet-burn', st.jetT > 0 ? 0.9 : st.boostT > 0 ? 0.5 : 0, 1, st.boostT > 0 || st.jetT > 0 ? 0.03 : 0.12); this.level('magnet-loop', st.magnetT > 0 ? 0.5 : 0, 1, 0.1);
    let r = 0; for (let i = 0; i < s.sim.states.length; i++) {
      if (i === s.me || !s.sim.active[i]) continue; let q = this.remotes[r]; if (!q) { const b = this.buffers.get(r % 2 ? 'engine-mid' : 'engine-low'); if (!b) break; const src = c.createBufferSource(), gain = c.createGain(), pan = this.panner(); src.buffer = b; src.loop = true; gain.gain.value = 0; src.connect(gain).connect(pan).connect(this.bus!.engine); src.start(0, Math.random() * b.duration); q = this.remotes[r] = { src, gain, pan }; }
      const k = s.sim.states[i]!, o = s.sim.views[i]!, dx = k.x - cam.position.x, dy = k.y - cam.position.y, dz = k.z - cam.position.z, dist = Math.hypot(dx, dy, dz) || 1, base = r % 2 ? 123.9 : 103; const closing = ((st.vx - k.vx) * dx + (st.vy - k.vy) * dy + (st.vz - k.vz) * dz) / dist, hz = 41 + 114 * clamp(Math.abs(o.speed) / tuning.topSpeed, 0, 1.3) ** 1.2 + (i % 3) * 4;
      q.pan.positionX.setTargetAtTime(k.x, t, 0.02); q.pan.positionY.setTargetAtTime(k.y, t, 0.02); q.pan.positionZ.setTargetAtTime(k.z, t, 0.02); q.src.playbackRate.setTargetAtTime(clamp(hz / base, 0.62, 1.5) * clamp(1 + closing / 420, 0.92, 1.08), t, 0.06); q.gain.gain.setTargetAtTime(dist > 75 || k.fallT > 0 ? 0 : 0.42, t, 0.08); r++;
    } for (; r < this.remotes.length; r++) this.remotes[r]!.gain.gain.setTargetAtTime(0, t, 0.1);
  }
  /** Peak and RMS after the limiter, for headroom checks. */
  meter() { if (!this.levelTap) return null; const a = new Float32Array(this.levelTap.fftSize); this.levelTap.getFloatTimeDomainData(a); let p = 0, r = 0; for (const x of a) { p = Math.max(p, Math.abs(x)); r += x * x; } return { peak: p, rms: Math.sqrt(r / a.length), state: this.ctx!.state, loaded: this.loaded, failed: this.failed, voices: this.voices.length }; }
  /** Stream of the final mix, for recording gameplay. */
  stream() { const d = this.ctx?.createMediaStreamDestination(); if (d) this.levelTap!.connect(d); return d?.stream ?? null; }
  dispose() { document.removeEventListener('visibilitychange', this.vis); void this.ctx?.close(); }
}
