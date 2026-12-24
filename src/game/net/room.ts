import type { Peer } from 'peerjs';
import { CAST, type KartName } from '../render/assets';
import type { Racer } from '../session/base';
import { GuestSession } from '../session/guest';
import { HostSession } from '../session/host';
import { LAPS } from '../sim/tuning';
import { PROTOCOL } from './codec';
import { Link, netConfig, openPeer, type NetConfig } from './link';

const PREFIX = `pocket-rush-${PROTOCOL}-`, LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export type Player = { name: string; kart: KartName; ready: boolean; host: boolean; online: boolean };
export type RoomView = { code: string; host: boolean; me: number; players: Player[]; bots: boolean; phase: 'connecting' | 'lobby' | 'loading' | 'race' | 'closed'; note: string; relayConfigured: boolean };
type Member = Player & { link: Link | null; token: string; loaded: boolean; msgs: number; msgAt: number };
export const cleanName = (s: unknown) => String(s ?? '').replace(/[^\p{L}\p{N} ._'-]/gu, '').trim().slice(0, 14) || 'Racer';
const cleanKart = (k: unknown): KartName => CAST.find((c) => c.name === k)?.name ?? 'Nori';
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => LETTERS[b % LETTERS.length]).join('');
export const cleanCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
export type RoomEvents = { view: (v: RoomView) => void; start: (s: HostSession | GuestSession) => Promise<void>; lobby: () => void };

/** Star topology: every guest connects only to the host, which also owns the lobby. */
export class Room {
  laps = LAPS; view: RoomView; session: HostSession | GuestSession | null = null; private peer: Peer | null = null; private members: Member[] = []; private link: Link | null = null; private token = crypto.randomUUID(); private config!: NetConfig; private dead = false; private retry = 0; private timer = 0;
  constructor(private ev: RoomEvents, host: boolean, code: string, private profile: { name: string; kart: KartName }, private relayOnly = false) { this.view = { code: code || newCode(), host, me: 0, players: [], bots: true, phase: 'connecting', note: '', relayConfigured: false }; }
  private push(p: Partial<RoomView> = {}) { this.view = { ...this.view, ...p }; if (!this.dead || p.phase === 'closed') this.ev.view(this.view); }
  async open() {
    this.config = await netConfig(); this.push({ relayConfigured: this.config.relay });
    if (!this.view.host) { this.peer = await openPeer(this.config, undefined, this.relayOnly); this.keepSignal(); return this.join(); }
    for (let i = 0; ; i++) { try { this.peer = await openPeer(this.config, PREFIX + this.view.code, this.relayOnly); break; } catch (e) { if ((e as { type?: string }).type !== 'unavailable-id' || i > 3) throw e; this.push({ code: newCode() }); } }
    this.keepSignal(); this.members = [{ ...this.profile, name: cleanName(this.profile.name), ready: true, host: true, online: true, link: null, token: this.token, loaded: true, msgs: 0, msgAt: 0 }];
    this.peer.on('connection', (c) => { c.once('open', () => this.admit(new Link(c))); }); this.roster(); this.push({ phase: 'lobby' });
  }
  /** Signalling can drop without hurting live races; it is only needed for new joins. */
  private keepSignal() { this.peer!.on('disconnected', () => { if (!this.dead) setTimeout(() => { if (!this.dead && this.peer && !this.peer.destroyed) this.peer.reconnect(); }, 1500); }); this.peer!.on('error', (e) => { if ((e as { type?: string }).type === 'peer-unavailable' && !this.view.host) this.failed('No room with that code'); }); }
  // ---- Host ----
  private admit(link: Link) {
    let m: Member | undefined; const wait = setTimeout(() => { if (!m) link.close(); }, 6000);
    link.onMessage = (x) => {
      if (m) { const t = performance.now(); if (t - m.msgAt > 1000) { m.msgAt = t; m.msgs = 0; } if (++m.msgs > 40) return link.close(); }
      if (x.t === 'hello' && !m) {
        clearTimeout(wait); const refuse = (why: string) => { link.send({ t: 'reject', why }); setTimeout(() => link.close(), 400); }; if (x.v !== PROTOCOL) return refuse('This room runs a different version of the game. Refresh the page and try again'); const token = String(x.token).slice(0, 60); const back = this.members.find((q) => !q.host && q.token === token);
        if (back) { m = back; back.link?.close(); back.link = link; back.online = true; } else { if (this.view.phase !== 'lobby') return refuse('A race is running. Join when it ends'); if (this.members.length >= 8) return refuse('This room is full'); m = { name: cleanName(x.name), kart: cleanKart(x.kart), ready: false, host: false, online: true, link, token, loaded: false, msgs: 0, msgAt: 0 }; this.members.push(m); }
        this.roster(); const s = this.session, i = this.seat(m); if (s instanceof HostSession && i > 0) { s.connect(i, link); link.send({ t: 'start', racers: s.racers, you: i, laps: s.sim.laps, resume: true }); }
      } else if (!m) link.close(); else if (x.t === 'profile') { m.name = cleanName(x.name); m.kart = cleanKart(x.kart); this.roster(); } else if (x.t === 'ready') { m.ready = !!x.on; this.roster(); } else if (x.t === 'loaded') { m.loaded = true; this.maybeBegin(); }
    };
    link.onClose = () => { clearTimeout(wait); if (!m || m.link !== link) return; m.link = null; m.online = false; m.ready = false; const i = this.seat(m); if (this.session instanceof HostSession && i > 0) this.session.drop(i); if (this.view.phase === 'lobby') { const gone = m; setTimeout(() => { if (!gone.online && this.view.phase === 'lobby') { this.members = this.members.filter((q) => q !== gone); this.roster(); } }, 8000); } this.roster(); this.maybeBegin(); };
  }
  private seats: Member[] = []; private seat(m: Member) { return this.seats.indexOf(m); }
  private roster() { const players = this.members.map(({ name, kart, ready, host, online }) => ({ name, kart, ready, host, online })); this.push({ players, me: 0 }); this.members.forEach((m, i) => m.link?.send({ t: 'roster', players, you: i, bots: this.view.bots, phase: this.view.phase })); }
  setBots(on: boolean) { if (!this.view.host) return; this.push({ bots: on }); this.roster(); }
  get canStart() { const v = this.view; return v.host && v.phase === 'lobby' && v.players.every((p) => p.ready || !p.online) && (v.players.filter((p) => p.online).length >= 2 || v.bots); }
  async startRace() {
    if (!this.canStart) return; this.seats = this.members.filter((m) => m.online); const racers: Racer[] = this.seats.map((m) => ({ name: m.name, kart: m.kart, bot: false })); if (this.view.bots) for (const c of CAST) { if (racers.length >= 8) break; if (!racers.some((r) => r.kart === c.name)) racers.push({ name: c.name, kart: c.name, bot: true }); } for (let i = 0; this.view.bots && racers.length < 8; i++) racers.push({ name: CAST[i]!.name, kart: CAST[i]!.name, bot: true });
    this.session?.dispose(); const s = new HostSession(racers, this.seats.map((m) => m.link), (Math.random() * 1e9) | 0, this.laps); this.session = s; this.push({ phase: 'loading' }); this.seats.forEach((m, i) => { m.loaded = i === 0 ? false : !m.link; m.link?.send({ t: 'start', racers, you: i, laps: s.sim.laps }); });
    await this.ev.start(s); this.members[0]!.loaded = true; clearTimeout(this.timer); this.timer = setTimeout(() => this.begin(), 15000) as unknown as number; this.maybeBegin();
  }
  private maybeBegin() { if (this.view.phase === 'loading' && this.seats.every((m) => m.loaded || !m.link)) this.begin(); }
  private begin() { if (this.view.phase !== 'loading') return; clearTimeout(this.timer); this.push({ phase: 'race' }); (this.session as HostSession).begin(); }
  /** Rematch: everyone returns to the lobby with the same room and connections. */
  toLobby() { if (!this.view.host) return; this.members = this.members.filter((m) => m.online); this.members.forEach((m) => { m.ready = m.host; m.loaded = false; m.link?.send({ t: 'lobby' }); }); this.seats = []; this.session = null; this.push({ phase: 'lobby' }); this.roster(); this.ev.lobby(); }
  // ---- Guest ----
  private join() {
    const c = this.peer!.connect(PREFIX + this.view.code, { reliable: true, serialization: 'raw' }), t = setTimeout(() => { if (!c.open) this.lost(); }, 12000);
    c.once('open', () => {
      clearTimeout(t); const link = (this.link = new Link(c)); link.onMessage = (m) => void this.fromHost(m, link); link.onClose = () => { if (this.link === link) this.lost(); }; link.send({ t: 'hello', v: PROTOCOL, token: this.token, name: this.profile.name, kart: this.profile.kart });
    });
  }
  private async fromHost(m: Record<string, unknown>, link: Link) {
    if (m.t === 'reject') { this.failed(String(m.why).slice(0, 120)); return; }
    if (m.t === 'roster') { this.retry = 0; const racing = this.session && this.view.phase === 'race'; this.push({ players: m.players as Player[], me: Number(m.you), bots: !!m.bots, note: '', phase: racing ? 'race' : 'lobby' }); }
    else if (m.t === 'start') { const racers = m.racers as Racer[], you = Number(m.you); if (this.session instanceof GuestSession && m.resume && this.session.racers.length === racers.length) { this.session.bind(link); this.push({ phase: 'race', note: '' }); return; } const s = new GuestSession(racers, you, link, Number(m.laps)); this.session = s; this.push({ phase: 'loading' }); await this.ev.start(s); link.send({ t: 'loaded' }); this.push({ phase: 'race' }); }
    else if (m.t === 'ev') (this.session as GuestSession | null)?.hostEvents(m.e); else if (m.t === 'lobby') { this.session = null; this.push({ phase: 'lobby' }); this.ev.lobby(); } else if (m.t === 'bye') this.failed('The host closed the room');
  }
  private lost() { if (this.dead) return; this.link = null; if (++this.retry > 5) return this.failed(this.config.relay ? 'Could not reach the host' : 'Could not reach the host. Some networks need a TURN relay, which is not set up here'); this.push({ note: `Connection lost. Retrying (${this.retry} of 5)` }); setTimeout(() => { if (!this.dead) { if (this.peer?.disconnected && !this.peer.destroyed) this.peer.reconnect(); this.join(); } }, 700 + this.retry * 700); }
  private failed(note: string) { this.push({ phase: 'closed', note }); this.close(false); }
  setProfile(p: { name: string; kart: KartName }) { this.profile = p; if (this.view.host) { const m = this.members[0]; if (m) { m.name = cleanName(p.name); m.kart = p.kart; this.roster(); } } else this.link?.send({ t: 'profile', ...p }); }
  setReady(on: boolean) { this.link?.send({ t: 'ready', on }); }
  close(tell = true) { if (this.dead) return; this.dead = true; clearTimeout(this.timer); if (tell) this.members.forEach((m) => m.link?.send({ t: 'bye' })); const p = this.peer, links = [this.link, ...this.members.map((m) => m.link)]; setTimeout(() => { links.forEach((l) => l?.close()); p?.destroy(); }, 250); }
  /** Test hook: cut the transport as a network failure would. */
  sever() { this.link?.conn.peerConnection.close(); this.link?.close(); }
}
