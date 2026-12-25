import { AudioEngine } from './audio/engine';
import { Controls } from './input/input';
import { backgroundTicker } from './net/link';
import { Room, type RoomView } from './net/room';
import { CAST, type KartName } from './render/assets';
import { Stage, type Tier } from './render/stage';
import type { Racer, Session } from './session/base';
import { GuestSession } from './session/guest';
import { HostSession } from './session/host';
import { LocalSession } from './session/local';
import { loadSettings, saveSettings, type Settings } from './settings';
import { Bot } from './sim/bot';
import { loadPhysics } from './sim/sim';
import { applyPreset } from './sim/tuning';
import type { Mode, SimEvent } from './sim/types';

export type Screen = 'loading' | 'menu' | 'lobby' | 'race' | 'results' | 'error';
export type Result = { i: number; name: string; kart: KartName; time: number; best: number; me: boolean; place: number };
export type UiState = { screen: Screen; progress: number; error: string; modal: 'settings' | 'credits' | 'pause' | 'join' | null; kart: KartName; settings: Settings; room: RoomView | null; mode: Mode; results: Result[]; dev: boolean; touch: boolean; busy: string };
const qs = () => new URLSearchParams(location.search);
export class Game {
  state: UiState; stage!: Stage; audio: AudioEngine; controls: Controls; session: Session | null = null; room: Room | null = null; private subs = new Set<() => void>(); private last = 0; private menuSession: Session | null = null; private finishedAt = 0; private stopTicker: (() => void) | null = null; private disposed = false; private started = false; frameCbs = new Set<(dt: number) => void>(); eventCbs = new Set<(e: SimEvent) => void>(); marks: Record<string, number> = {}; inputLatency = 0; private inputAt = 0; private resultsDelay = 0;
  constructor() {
    const settings = loadSettings(); this.state = { screen: 'loading', progress: 0, error: '', modal: null, kart: (CAST.find((c) => c.name === settings.kart)?.name ?? 'Nori') as KartName, settings, room: null, mode: 'race', results: [], dev: qs().has('dev'), touch: matchMedia('(pointer: coarse)').matches, busy: '' };
    this.audio = new AudioEngine(() => this.state.settings); this.controls = new Controls(() => this.state.settings); this.controls.onAction = (a) => { if (this.state.screen !== 'race') return; if (a === 'pause') this.pause(); else this.resetKart(); }; applyPreset(settings.preset);
  }
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; }; get = () => this.state;
  set(p: Partial<UiState>) { this.state = { ...this.state, ...p }; for (const f of this.subs) f(); }
  update(p: Partial<Settings>) { const settings = { ...this.state.settings, ...p }; this.set({ settings }); saveSettings(settings); this.audio.applyVolumes(); if (p.preset && !(this.session instanceof GuestSession) && !(this.session instanceof HostSession)) applyPreset(p.preset); if (this.stage) { this.stage.chase.reduced = settings.reducedMotion; this.stage.chase.baseFov = settings.fov; } }
  private tier(): Tier { const q = qs().get('quality') ?? this.state.settings.quality; if (q === 'high' || q === 'medium' || q === 'low') return q; const mobile = matchMedia('(pointer: coarse)').matches, cores = navigator.hardwareConcurrency ?? 4; return mobile ? 'low' : cores >= 8 ? 'high' : 'medium'; }
  async boot(canvas: HTMLCanvasElement) {
    const t0 = performance.now();
    try {
      const st = (this.stage = new Stage(canvas, this.tier())); st.chase.reduced = this.state.settings.reducedMotion; st.chase.baseFov = this.state.settings.fov; st.onLost = (m) => { if (!this.disposed) this.set({ screen: 'error', error: `The graphics device was lost. Reload to continue. ${m}` }); }; const total = this.tier() === 'low' ? 6.8e6 : 7.75e6; let got = 0; const bytes = (n: number) => { got += n; const p = Math.min(0.94, got / total); if (p - this.state.progress > 0.02) this.set({ progress: p }); };
      await Promise.all([st.init(qs().get('renderer') === 'webgl'), loadPhysics()]); this.marks.renderer = performance.now() - t0; if (this.disposed) return; await st.loadWorld(bytes); this.marks.world = performance.now() - t0; await this.showMenu(); await st.prewarm(); this.marks.ready = performance.now() - t0;
      this.set({ progress: 1, screen: 'menu' }); this.last = performance.now(); void st.renderer.setAnimationLoop((t: number) => this.frame(t)); document.addEventListener('visibilitychange', this.vis);
      const code = qs().get('room'); if (code) this.set({ modal: 'join' });
    } catch (e) { console.error(e); if (!this.disposed) this.set({ screen: 'error', error: e instanceof Error ? e.message : 'The game could not start' }); }
  }
  private vis = () => { if (document.hidden) { this.controls.clear(); if (this.session instanceof LocalSession && this.state.screen === 'race' && this.state.modal === null) this.pause(); if (this.session instanceof HostSession) this.stopTicker = backgroundTicker(() => this.background()); } else { this.stopTicker?.(); this.stopTicker = null; this.last = performance.now(); } };
  /** A hidden host still owns the race, so it keeps stepping without drawing. */
  private background() { const t = performance.now(); this.session?.update(Math.min(0.2, (t - this.last) / 1000)); this.last = t; this.session?.drain(); }
  private async showMenu() {
    const racers: Racer[] = CAST.map((c) => ({ name: c.name, kart: c.name, bot: true })); const s = new LocalSession(racers, 0, 'practice'); s.sim.phase = 'grid'; for (let i = 0; i < 90; i++) s.sim.step(); s.sim.events.length = 0; s.paused = true; this.menuSession = s; this.session = s; await this.stage.setSession(s); s.update(0); this.focusMenu(); this.stage.camera.layers.set(0); this.stage.camera.layers.enable(2);
  }
  private focusMenu() { const i = CAST.findIndex((c) => c.name === this.state.kart); this.stage.orbit = { yaw: -0.62, focus: i }; }
  pick(kart: KartName) { this.update({ kart }); this.set({ kart }); if (this.stage.orbit) this.focusMenu(); this.room?.setProfile({ name: this.state.settings.name, kart }); }
  private async enter(s: Session) { const old = this.session; this.session = null; this.stage.orbit = null; await this.stage.setSession(s); this.stage.chase.distance = 6; if (old && old !== s) old.dispose(); this.menuSession = null; this.session = s; this.finishedAt = 0; this.resultsDelay = 0; this.audio.unlock(); this.audio.startEngine(); this.controls.clear(); this.controls.enabled = true; this.controls.touch.active = this.state.touch; this.set({ screen: 'race', modal: null, busy: '', results: [] }); this.last = performance.now(); }
  async solo(mode: Mode) {
    if (this.state.busy) return; this.audio.unlock(); this.set({ busy: 'solo', mode }); const mine: Racer = { name: this.state.settings.name || 'You', kart: this.state.kart, bot: false }; const others = CAST.filter((c) => c.name !== this.state.kart).map((c) => ({ name: c.name, kart: c.name, bot: true }));
    // The player starts sixth: a pack to chase, and room to recover from the start.
    const racers = mode === 'race' ? [...others.slice(0, 5), mine, ...others.slice(5)] : [mine]; applyPreset(this.state.settings.preset); const s = new LocalSession(racers, racers.indexOf(mine), mode, { level: this.state.settings.rivals }); if (qs().has('autopilot')) s.autopilot = new Bot(s.me, 0.9); await this.enter(s);
  }
  async online(host: boolean, code = '') {
    if (this.state.busy) return; this.audio.unlock(); this.set({ busy: 'online', mode: 'race' }); applyPreset('Default'); this.room?.close();
    const room = (this.room = new Room({ view: (v) => { if (this.room !== room) return; this.set({ room: v }); if (v.phase === 'closed' && this.state.screen === 'race') { this.controls.enabled = false; this.session!.paused = true; } }, start: async (s) => { if (qs().has('autopilot')) s.autopilot = new Bot(s.me, 0.85); await this.enter(s); }, lobby: () => { void this.leaveRace('lobby'); } }, host, code, { name: this.state.settings.name, kart: this.state.kart }, qs().has('relay')));
    this.set({ room: room.view, screen: 'lobby', modal: null }); try { await room.open(); } catch (e) { this.set({ room: { ...room.view, phase: 'closed', note: e instanceof Error ? e.message : 'Could not connect' } }); } this.set({ busy: '' });
  }
  private async leaveRace(screen: Screen) { this.controls.enabled = false; this.set({ screen, modal: null, busy: '' }); if (this.session === this.menuSession && this.session) return; const old = this.session; this.session = null; await this.showMenu(); old?.dispose(); }
  async quit() { this.audio.ui('ui-back'); this.room?.close(); this.room = null; this.set({ room: null }); await this.leaveRace('menu'); applyPreset(this.state.settings.preset); }
  async rematch() { this.audio.ui('ui-select'); if (this.room) this.room.toLobby(); else await this.solo(this.state.mode); }
  pause() { const m = this.state.modal; if (m && m !== 'pause') return; const on = m !== 'pause'; this.set({ modal: on ? 'pause' : null }); this.controls.enabled = !on; this.controls.clear(); if (this.session instanceof LocalSession) this.session.paused = on; }
  resume() { this.set({ modal: null }); this.controls.enabled = true; if (this.session) this.session.paused = false; this.last = performance.now(); }
  resetKart() { const s = this.session; if (s instanceof LocalSession && s.sim.phase === 'race' && s.sim.states[s.me]!.fallT <= 0) s.sim.respawn(s.me); }
  private frame(t: number) {
    const ms = t - this.last; this.last = t; if (ms <= 0) return; const dt = Math.min(0.1, ms / 1000), s = this.session; let ev: SimEvent[] = [];
    if (s) {
      if (s !== this.menuSession) { const k = s.sim.states[s.me]!; const auto = (s as LocalSession).autopilot; if (!auto) this.controls.read(s.input, k, s.sim.views[s.me]!.speed); this.stage.chase.back = this.controls.look; s.update(ms > 400 ? 0.1 : ms / 1000); ev = s.drain(); this.handle(s, ev, dt); }
    }
    this.stage.update(dt, ev); this.audio.update(s && s !== this.menuSession ? s : null, this.stage.camera, dt, this.state.screen === 'race'); if (this.stage.debug) this.stage.updateDebug(); for (const f of this.frameCbs) f(dt); this.stage.render(); if (!document.hidden) this.stage.tickStats(ms);
  }
  private handle(s: Session, ev: SimEvent[], dt: number) {
    for (const e of ev) { this.audio.event(e, s.me); for (const f of this.eventCbs) f(e); if (e.kart === s.me || e.other === s.me) { if (e.type === 'rail' || e.type === 'bump') this.controls.vibrate(Math.min(1, e.value / 14), 90); else if (e.type === 'hit') this.controls.vibrate(1, 260); else if (e.type === 'boost' || e.type === 'jet' || e.type === 'pad') this.controls.vibrate(0.45, 140); else if (e.type === 'land' && e.value > 4) this.controls.vibrate(0.35, 60); } }
    const k = s.sim.states[s.me]!; if (s.sim.mode === 'trial' && ev.some((e) => e.type === 'lap' && e.kart === s.me)) { const b = this.state.settings.trialBest; if (!b || k.best < b) this.update({ trialBest: k.best }); }
    if ((k.finish > 0 || s.sim.phase === 'done') && s.sim.mode === 'race' && s !== this.menuSession) { this.resultsDelay += dt; const all = s.sim.phase === 'done'; if (this.state.screen === 'race' && this.resultsDelay > 2.6) { this.controls.enabled = false; this.set({ screen: 'results', results: this.standings(s) }); } else if (this.state.screen === 'results' && (this.finishedAt += dt) > (all ? 1e9 : 0.5)) { this.finishedAt = 0; this.set({ results: this.standings(s) }); } else if (all && this.state.screen === 'results' && this.state.results.some((r) => !r.time)) this.set({ results: this.standings(s) }); }
  }
  standings(s = this.session!): Result[] { return s.racers.map((r, i) => ({ i, name: r.name, kart: r.kart, time: s.sim.states[i]!.finish / 120, best: s.sim.states[i]!.best / 120, me: i === s.me, place: s.sim.states[i]!.place })).sort((a, b) => a.place - b.place); }
  /** Everything the verification scripts read. */
  report() { const s = this.session; return { marks: this.marks, screen: this.state.screen, frame: this.stage?.stats(), stepMs: s?.stepMs, audio: this.audio.meter(), engine: this.audio.engineState, net: s instanceof HostSession || s instanceof GuestSession ? s.metrics() : null, me: s ? { ...s.sim.states[s.me] } : null, view: s ? { ...s.sim.views[s.me] } : null, phase: s?.sim.phase, tick: s?.sim.tick, room: this.state.room }; }
  dispose() { this.disposed = true; document.removeEventListener('visibilitychange', this.vis); this.stopTicker?.(); this.room?.close(); this.controls.dispose(); this.audio.dispose(); this.stage?.dispose(); }
}
