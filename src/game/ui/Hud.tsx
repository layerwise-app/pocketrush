import { useEffect, useRef, useState } from 'react';
import type { Game } from '../game';
import { castOf } from '../render/stage';
import { ITEM_INFO } from '../sim/items';
import * as T from '../sim/track';
import { toKmh, tuning } from '../sim/tuning';
import { ITEMS, type Item } from '../sim/types';
import { ItemIcon } from './icons';

export const clock = (s: number) => (s > 0 ? `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}` : '-:--.--');
export const ordinal = (n: number) => ['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? 'th';
const box = (() => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (let i = 0; i < T.N; i++) { a = Math.min(a, T.px[i]!); c = Math.max(c, T.px[i]!); b = Math.min(b, T.pz[i]!); d = Math.max(d, T.pz[i]!); } return [a - 16, b - 16, c - a + 32, d - b + 32] as const; })();
const path = Array.from({ length: T.N / 8 }, (_, i) => `${i ? 'L' : 'M'}${T.px[i * 8]!.toFixed(1)} ${T.pz[i * 8]!.toFixed(1)}`).join('') + 'Z';
const text = (el: Element | null, v: string) => { if (el && el.textContent !== v) el.textContent = v; };
export function Hud({ game, touch }: { game: Game; touch: boolean }) {
  const root = useRef<HTMLDivElement>(null); const s = game.session!; const [item, setItem] = useState<{ id: number; rolling: boolean }>({ id: 0, rolling: false }); const [toast, setToast] = useState<{ text: string; key: number; big?: boolean } | null>(null);
  useEffect(() => {
    const $ = (q: string) => root.current?.querySelector(q) ?? null; const el = { lap: $('[data-lap]'), time: $('[data-time]'), place: $('[data-place]'), suffix: $('[data-suffix]'), speed: $('[data-speed]'), stars: $('[data-stars]'), wrong: $('[data-wrong]') as HTMLElement | null, net: $('[data-net]') as HTMLElement | null, charge: $('[data-charge]') as HTMLElement | null, count: $('[data-count]') as HTMLElement | null, best: $('[data-best]'), left: $('[data-left]') as HTMLElement | null }; const dots = [...(root.current?.querySelectorAll('[data-dot]') ?? [])] as SVGElement[]; let shown = '', key = 0, goT = 0, lastPhase = '';
    const frame = (dt: number) => {
      const sim = s.sim, k = sim.states[s.me]!, v = sim.views[s.me]!, race = sim.mode === 'race'; text(el.lap, race ? `${Math.max(1, Math.min(sim.laps, k.lap))}/${sim.laps}` : `${Math.max(1, k.lap)}`); const live = sim.phase === 'race' || sim.phase === 'done'; text(el.time, clock(live ? (race ? (k.finish || sim.tick - sim.raceTick) : sim.tick - k.lapTick) / 120 : 0).replace('-:--.--', '0:00.00')); text(el.best, k.best ? clock(k.best / 120) : '-:--.--'); text(el.place, String(k.place)); text(el.suffix, ordinal(k.place)); text(el.speed, String(Math.round(Math.abs(toKmh(v.speed))))); text(el.stars, String(k.stars));
      s.sim.states.forEach((o, i) => { const d = dots[i]; if (!d) return; d.setAttribute('transform', `translate(${o.x.toFixed(1)} ${o.z.toFixed(1)})`); d.style.opacity = sim.active[i] ? '1' : '0'; });
      const tier = k.tier, f = k.drift ? (tier >= 3 ? 1 : tier === 2 ? (k.charge - tuning.driftTier2) / (tuning.driftTier3 - tuning.driftTier2) : tier === 1 ? (k.charge - tuning.driftTier1) / (tuning.driftTier2 - tuning.driftTier1) : k.charge / tuning.driftTier1) : 0; if (el.charge) { el.charge.style.opacity = k.drift ? '1' : '0'; el.charge.dataset.tier = String(tier); (el.charge.firstElementChild as HTMLElement).style.transform = `scaleX(${Math.max(0, Math.min(1, f)).toFixed(3)})`; }
      const left = sim.timeLeft(); if (el.left) { el.left.hidden = left > 30 || k.finish > 0; if (left <= 30) text(el.left, `Race ends in ${Math.max(0, Math.ceil(left))}`); } if (sim.phase === 'done' && lastPhase === 'race' && race && !k.finish) setToast({ text: 'Time is up', key: ++key, big: true });
      if (el.wrong) el.wrong.hidden = k.wrongT < 0.8; const n = s.net(); if (el.net) { el.net.hidden = !n?.note; text(el.net, n?.note ?? ''); }
      if (sim.phase === 'race' && lastPhase === 'countdown') goT = 0.9; lastPhase = sim.phase; goT = Math.max(0, goT - dt); const c = sim.phase === 'countdown' && sim.countdown <= 3 ? String(Math.ceil(sim.countdown)) : goT > 0 ? 'Go' : sim.phase === 'grid' ? 'Waiting for players' : ''; if (el.count && c !== shown) { shown = c; el.count.textContent = c; el.count.dataset.small = String(c.length > 2); el.count.classList.remove('pop'); void el.count.offsetWidth; if (c) el.count.classList.add('pop'); }
      setItem((p) => (p.id === k.item && p.rolling === k.rollT > 0 ? p : { id: k.item, rolling: k.rollT > 0 }));
    };
    const ev = (e: { type: string; kart: number; value: number; other: number }) => {
      const say = (t: string, big = false) => setToast({ text: t, key: ++key, big }), who = (i: number) => s.racers[i]?.name ?? 'Someone'; if (e.type === 'lap' && e.kart === s.me) { const k = s.sim.states[s.me]!; say(s.sim.mode === 'race' && k.lap === s.sim.laps ? 'Final lap' : `${clock(e.value / 120)}${e.value <= k.best + 0.01 && k.lap > 2 ? ' Best lap' : ''}`, true); } else if (e.type === 'finish' && e.kart === s.me) say('Finish', true); else if (e.type === 'hit' && e.kart === s.me && e.other >= 0) say(`${who(e.other)} hit you`); else if (e.type === 'hit' && e.other === s.me && e.kart !== s.me) say(`You hit ${who(e.kart)}`); else if (e.type === 'block' && e.kart === s.me) say('Blocked');
    };
    game.frameCbs.add(frame); game.eventCbs.add(ev as never); return () => { game.frameCbs.delete(frame); game.eventCbs.delete(ev as never); };
  }, [game, s]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 1900); return () => clearTimeout(t); }, [toast]);
  const race = s.sim.mode === 'race'; const name = item.id ? ITEMS[item.id - 1]! : null;
  return (
    <div className='pr-hud' ref={root} data-touch={touch}>
      <div className='pr-plate pr-lap'><b>Lap <span data-lap>1/3</span></b><span data-time className='pr-num'>0:00.00</span>{!race && <small>Best <span data-best className='pr-num'>-:--.--</span></small>}</div>
      <svg className='pr-map' viewBox={box.join(' ')} aria-label='Track map' role='img'><path d={path} fill='none' stroke='#29223a' strokeWidth='17' strokeLinejoin='round' opacity='.8' /><path d={path} fill='none' stroke='#fff2d8' strokeWidth='8' strokeLinejoin='round' /><path d={`M${T.px[T.START]! - 8} ${T.pz[T.START]}h16`} stroke='#f13949' strokeWidth='6' />{s.racers.map((r, i) => <g key={i} data-dot style={i === s.me ? { filter: 'none' } : undefined}><circle r={i === s.me ? 9 : 6.5} fill={castOf(r.kart).tint} stroke={i === s.me ? '#fff' : '#29223a'} strokeWidth={i === s.me ? 4 : 2.5} /></g>)}</svg>
      {race && <div className='pr-place'><b data-place>1</b><span><i data-suffix>st</i><small>of {s.racers.length}</small></span></div>}
      <div className='pr-corner'><div className='pr-star'><svg width='18' height='18' viewBox='0 0 20 20' aria-hidden><path d='M10 1l2.700 5.800 6.300.7-4.700 4.300 1.300 6.200L10 14.900 4.400 18l1.300-6.200L1 7.500l6.300-.7z' fill='#ffbe05' /></svg><b data-stars className='pr-num'>0</b></div><div className='pr-speed'><b data-speed className='pr-num'>0</b><small>km/h</small></div></div>
      {race && <div className='pr-item' data-rolling={item.rolling} data-empty={!name}>{item.rolling ? <div className='pr-reel'>{ITEMS.map((i) => <ItemIcon key={i} item={i} />)}</div> : name ? <ItemIcon item={name as Item} /> : null}{name && !item.rolling && <span>{ITEM_INFO[name as Item].name}</span>}</div>}
      <div className='pr-charge' data-charge data-tier='0'><i /></div>
      <div className='pr-count' data-count aria-live='assertive' />{toast && <div key={toast.key} className='pr-toast' data-big={toast.big}>{toast.text}</div>}
      <div className='pr-left pr-num' data-left role='timer' hidden /><div className='pr-warn' data-wrong hidden>Wrong way</div><div className='pr-net' data-net hidden />
      <button className='pr-pausebtn' aria-label='Pause' onClick={() => game.pause()}><svg width='18' height='18' viewBox='0 0 18 18' aria-hidden><path d='M4 2h3.500v14H4zM10.500 2H14v14h-3.500z' fill='currentColor' /></svg></button>
      {touch && <Touch game={game} hasItem={!!name && !item.rolling} />}
    </div>
  );
}
function Touch({ game, hasItem }: { game: Game; hasItem: boolean }) {
  const knob = useRef<HTMLElement>(null), id = useRef(-1), t = game.controls.touch;
  const move = (e: React.PointerEvent) => { if (e.pointerId !== id.current) return; const r = e.currentTarget.getBoundingClientRect(), x = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width - 0.5) * 2.3)); t.steer = x; if (knob.current) knob.current.style.transform = `translate(${x * r.width * 0.34}px)`; };
  const end = (e: React.PointerEvent) => { if (e.pointerId !== id.current) return; id.current = -1; t.steer = 0; if (knob.current) knob.current.style.transform = ''; };
  const hold = (k: 'brake' | 'drift' | 'item') => ({ onPointerDown: (e: React.PointerEvent) => { e.currentTarget.setPointerCapture(e.pointerId); t[k] = true; game.audio.unlock(); }, onPointerUp: () => { t[k] = false; }, onPointerCancel: () => { t[k] = false; }, onLostPointerCapture: () => { t[k] = false; } });
  return <div className='pr-touch'><div className='pr-stick' onPointerDown={(e) => { id.current = e.pointerId; e.currentTarget.setPointerCapture(e.pointerId); move(e); }} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}><i ref={knob} /></div><button className='pr-tbrake' {...hold('brake')}>Brake</button><button className='pr-titem' data-on={hasItem} {...hold('item')}>Item</button><button className='pr-tdrift' {...hold('drift')}>Drift</button></div>;
}
