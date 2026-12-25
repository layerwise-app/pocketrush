import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import manifest from '../audio/manifest.json';
import { Game, type UiState } from '../game';
import { cleanCode } from '../net/room';
import { CAST, type KartName } from '../render/assets';
import { ACTIONS, defaultKeys, type Action, type Settings } from '../settings';
import { ITEM_INFO } from '../sim/items';
import { LEVELS } from '../sim/bot';
import { KART_STATS, STATS } from '../sim/karts';
import { presets } from '../sim/tuning';
import { ITEMS } from '../sim/types';
import { Dev } from './Dev';
import { clock, Hud, ordinal } from './Hud';
import { ItemIcon } from './icons';

const keyName = (k: string) => k.replace(/^Key|^Digit/, '').replace('ArrowLeft', '←').replace('ArrowRight', '→').replace('ArrowUp', '↑').replace('ArrowDown', '↓').replace('ShiftLeft', 'Left Shift').replace('Escape', 'Esc');
export function App() {
  const [game, setGame] = useState<Game | null>(null); const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => { const g = new Game(); setGame(g); (window as unknown as { pocketRush: Game }).pocketRush = g; void g.boot(canvas.current!); return () => g.dispose(); }, []);
  return <main className='pr-root'><canvas ref={canvas} className='pr-canvas' tabIndex={-1} aria-label='Race view' />{game && <Ui game={game} />}</main>;
}
function Ui({ game }: { game: Game }) {
  const s = useSyncExternalStore(game.subscribe, game.get, game.get);
  return <>
    {s.screen === 'loading' && <div className='pr-loading'><h1 className='pr-logo'>Pocket <span>Rush</span></h1><div className='pr-bar' role='progressbar' aria-label='Loading' aria-valuenow={Math.round(s.progress * 100)}><i style={{ transform: `scaleX(${Math.max(0.02, s.progress)})` }} /></div></div>}
    {s.screen === 'error' && <div className='pr-loading'><h1 className='pr-logo'>Pocket <span>Rush</span></h1><p>{s.error}</p><button className='pr-btn primary' onClick={() => location.reload()}>Reload</button></div>}
    {s.screen === 'menu' && <Menu game={game} s={s} />}{s.screen === 'lobby' && s.room && <Lobby game={game} s={s} />}
    {(s.screen === 'race' || s.screen === 'results') && game.session && <Hud game={game} touch={s.touch && s.screen === 'race'} />}{s.screen === 'results' && <Results game={game} s={s} />}
    {s.screen === 'race' && s.room?.phase === 'closed' && <Modal title='Room closed' onClose={() => void game.quit()}><p>{s.room.note}</p><button className='pr-btn primary' onClick={() => void game.quit()}>Back to menu</button></Modal>}
    {s.modal === 'pause' && <Modal title='Paused' onClose={() => game.resume()}><div className='pr-stack'><button className='pr-btn primary' autoFocus onClick={() => game.resume()}>Resume</button>{!s.room && <button className='pr-btn' onClick={() => void game.solo(s.mode)}>Restart</button>}<button className='pr-btn' onClick={() => game.set({ modal: 'settings' })}>Settings</button><button className='pr-btn' onClick={() => void game.quit()}>{s.room ? 'Leave room' : 'Quit to menu'}</button></div>{s.room && <p className='pr-dim'>The race keeps running while this menu is open.</p>}</Modal>}
    {s.modal === 'settings' && <SettingsPanel game={game} s={s} />}{s.modal === 'credits' && <Credits onClose={() => game.set({ modal: null })} />}{s.modal === 'join' && <Join game={game} s={s} />}
    {s.dev && s.screen !== 'loading' && <Dev game={game} />}
  </>;
}
function Modal({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null); useEffect(() => { const d = ref.current; d?.showModal(); return () => d?.close(); }, []);
  return <dialog ref={ref} className='pr-modal' data-wide={wide} onCancel={(e) => { e.preventDefault(); onClose(); }} aria-label={title}><header><h2>{title}</h2><button className='pr-x' aria-label='Close' onClick={onClose}><svg width='16' height='16' viewBox='0 0 16 16' aria-hidden><path d='M2 2l12 12M14 2L2 14' stroke='currentColor' strokeWidth='2.500' strokeLinecap='round' /></svg></button></header><div className='pr-modalbody'>{children}</div></dialog>;
}
function Racers({ game, s }: { game: Game; s: UiState }) {
  const q = KART_STATS[s.kart];
  return <div className='pr-pick'><section className='pr-stats' aria-label={`${s.kart}'s kart`} aria-live='polite'><h2>{s.kart}</h2><dl>{STATS.map((x) => <div key={x.key} title={x.hint}><dt>{x.name}</dt><dd><span className='pr-sr'>{q[x.key]} of 5</span><i aria-hidden>{[1, 2, 3, 4, 5].map((n) => <b key={n} data-on={n <= q[x.key]} />)}</i></dd></div>)}</dl></section><fieldset className='pr-racers'><legend>Choose your racer</legend>{CAST.map((c) => <label key={c.name} style={{ '--tint': c.tint } as React.CSSProperties}><input type='radio' name='kart' checked={s.kart === c.name} onChange={() => { game.audio.ui('ui-move'); game.pick(c.name); }} /><img src={`/portraits/${c.name}.webp`} alt='' width={96} height={96} /><b>{c.name}</b></label>)}</fieldset></div>;
}
function Menu({ game, s }: { game: Game; s: UiState }) {
  const go = (f: () => void) => () => { game.audio.ui('ui-select'); f(); };
  return <div className='pr-menu'>
    <div className='pr-side'><h1 className='pr-logo'>Pocket <span>Rush</span></h1>
      <nav className='pr-modes' aria-label='Play'><button className='pr-btn primary big' disabled={!!s.busy} onClick={go(() => void game.solo('race'))}>Race<small>Three laps, seven rivals</small></button><button className='pr-btn big' disabled={!!s.busy} onClick={go(() => game.set({ modal: 'join' }))}>Play with friends<small>Private room for 2 to 8</small></button><div className='pr-row'><button className='pr-btn' disabled={!!s.busy} onClick={go(() => void game.solo('trial'))}>Time trial{s.settings.trialBest > 0 && <small>{clock(s.settings.trialBest / 120)}</small>}</button><button className='pr-btn' disabled={!!s.busy} onClick={go(() => void game.solo('practice'))}>Practice</button></div></nav>
      <div className='pr-links'><button onClick={() => { game.audio.ui('ui-move'); game.set({ modal: 'settings' }); }}>Settings and controls</button><button onClick={() => { game.audio.ui('ui-move'); game.set({ modal: 'credits' }); }}>Credits</button></div></div>
    <Racers game={game} s={s} /></div>;
}
function Join({ game, s }: { game: Game; s: UiState }) {
  const [code, setCode] = useState(() => cleanCode(new URLSearchParams(location.search).get('room') ?? '')); const [name, setName] = useState(s.settings.name); const save = () => game.update({ name: name.trim().slice(0, 14) });
  return <Modal title='Play with friends' onClose={() => game.set({ modal: null })}><form onSubmit={(e) => { e.preventDefault(); if (code.length !== 5) return; save(); void game.online(false, code); }}><label className='pr-field'>Your name<input value={name} maxLength={14} autoComplete='nickname' onChange={(e) => setName(e.target.value)} /></label><label className='pr-field'>Room code<input className='pr-code' value={code} maxLength={5} autoCapitalize='characters' autoComplete='off' spellCheck={false} onChange={(e) => setCode(cleanCode(e.target.value))} /></label><button className='pr-btn primary' disabled={code.length !== 5}>Join room</button></form><div className='pr-or'>or</div><button className='pr-btn' onClick={() => { save(); void game.online(true); }}>Create a room</button></Modal>;
}
function Lobby({ game, s }: { game: Game; s: UiState }) {
  const r = s.room!, me = r.players[r.me], [copied, setCopied] = useState(false), link = `${location.origin}/?room=${r.code}`; const waiting = r.players.filter((p) => p.online && !p.ready).length;
  return <div className='pr-menu'><div className='pr-side pr-lobby'><h1 className='pr-roomcode'><small>Room</small>{r.code}</h1>
    {r.phase === 'closed' ? <><p role='alert'>{r.note}</p><button className='pr-btn primary' onClick={() => void game.quit()}>Back to menu</button></> : r.phase === 'connecting' ? <><p role='status'>{r.note || 'Connecting'}</p><button className='pr-btn' onClick={() => void game.quit()}>Cancel</button></> : <>
      <button className='pr-btn' onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { prompt('Invite link', link); } }}>{copied ? 'Link copied' : 'Copy invite link'}</button>
      <ul className='pr-players'>{r.players.map((p, i) => <li key={i} data-off={!p.online}><img src={`/portraits/${p.kart}.webp`} alt={p.kart} width={40} height={40} /><b>{p.name}{i === r.me && ' (you)'}</b><span data-ok={p.ready}>{!p.online ? 'Reconnecting' : p.host ? 'Host' : p.ready ? 'Ready' : 'Not ready'}</span></li>)}</ul>
      {r.host && <label className='pr-check'><input type='checkbox' checked={r.bots} onChange={(e) => game.room?.setBots(e.target.checked)} />Fill empty places with bots</label>}{r.note && <p role='status'>{r.note}</p>}
      {r.phase === 'loading' ? <p role='status'>Getting everyone on the grid</p> : r.host ? <button className='pr-btn primary big' disabled={!game.room?.canStart} onClick={() => { game.audio.ui('ui-select'); void game.room?.startRace(); }}>Start race{waiting > 0 ? <small>Waiting for {waiting} to be ready</small> : !r.bots && r.players.length < 2 ? <small>Invite a player or turn on bots</small> : null}</button> : <button className='pr-btn primary big' onClick={() => { game.audio.ui('ui-select'); game.room?.setReady(!me?.ready); }}>{me?.ready ? 'Not ready' : 'Ready'}{me?.ready && <small>The host starts the race</small>}</button>}
      <div className='pr-links'><button onClick={() => void game.quit()}>Leave room</button></div></>}</div><Racers game={game} s={s} /></div>;
}
function Results({ game, s }: { game: Game; s: UiState }) {
  const me = s.results.find((r) => r.me), top = s.results.slice(0, 3), order = [top[1], top[0], top[2]].filter(Boolean) as typeof top, guest = s.room && !s.room.host;
  return <div className='pr-results'><section><h2>{me ? <>{me.time ? 'You finished ' : 'Time is up. You were '}{me.place}<sup>{ordinal(me.place)}</sup></> : 'Results'}</h2><div className='pr-podium'>{order.map((r) => <div key={r.i} data-p={r.place}><img src={`/portraits/${r.kart}.webp`} alt='' width={96} height={96} /><b>{r.name}</b><i>{r.place}</i></div>)}</div>
    <table><thead><tr><th>Place</th><th>Racer</th><th>Time</th><th>Best lap</th></tr></thead><tbody>{s.results.map((r) => <tr key={r.i} data-me={r.me}><td>{r.place}</td><td>{r.name}</td><td className='pr-num'>{r.time ? clock(r.time) : game.session?.sim.phase === 'done' ? 'Not finished' : 'Racing'}</td><td className='pr-num'>{clock(r.best)}</td></tr>)}</tbody></table>
    <div className='pr-row'>{guest ? <p className='pr-dim'>Waiting for the host to start a rematch</p> : <button className='pr-btn primary' autoFocus onClick={() => void game.rematch()}>Rematch</button>}<button className='pr-btn' onClick={() => void game.quit()}>{s.room ? 'Leave room' : 'Menu'}</button></div></section></div>;
}
function SettingsPanel({ game, s }: { game: Game; s: UiState }) {
  const v = s.settings, up = (p: Partial<Settings>) => game.update(p), [wait, setWait] = useState<Action | null>(null); const close = () => { game.controls.capture = null; game.set({ modal: s.screen === 'race' ? 'pause' : null }); };
  const range = (label: string, k: 'master' | 'engine' | 'effects' | 'ambience' | 'edgeAssist' | 'sensitivity' | 'deadzone' | 'fov', min = 0, max = 1, step = 0.05) => <label className='pr-range'><span>{label}</span><input type='range' min={min} max={max} step={step} value={v[k]} onChange={(e) => up({ [k]: +e.target.value })} /><output className='pr-num'>{k === 'fov' ? `${v[k]}°` : `${Math.round(v[k] * 100)}%`}</output></label>;
  const check = (label: string, k: 'reducedMotion' | 'autoGas' | 'vibration') => <label className='pr-check'><input type='checkbox' checked={v[k]} onChange={(e) => up({ [k]: e.target.checked })} />{label}</label>;
  return <Modal title='Settings' onClose={close} wide><div className='pr-cols'><section><h3>Sound</h3>{range('Master', 'master')}{range('Engine', 'engine')}{range('Effects', 'effects')}{range('Kitchen ambience', 'ambience')}<h3>Picture</h3><label className='pr-range'><span>Quality</span><select value={v.quality} onChange={(e) => up({ quality: e.target.value as Settings['quality'] })}><option value='auto'>Automatic</option><option value='high'>High</option><option value='medium'>Medium</option><option value='low'>Low</option></select></label><p className='pr-dim'>Quality changes apply after a reload.</p>{range('Field of view', 'fov', 54, 76, 1)}{check('Reduced motion', 'reducedMotion')}</section>
    <section><h3>Handling</h3><label className='pr-range'><span>Solo rivals</span><select value={v.rivals} onChange={(e) => up({ rivals: e.target.value })}>{Object.keys(LEVELS).map((l) => <option key={l}>{l}</option>)}</select></label><label className='pr-range'><span>Solo handling</span><select value={v.preset} onChange={(e) => up({ preset: e.target.value })}>{Object.keys(presets).map((p) => <option key={p}>{p}</option>)}</select></label>{range('Open-edge assist', 'edgeAssist')}{range('Stick sensitivity', 'sensitivity', 0.5, 1.5)}{range('Stick deadzone', 'deadzone', 0, 0.4, 0.02)}{check('Accelerate automatically', 'autoGas')}{check('Vibration', 'vibration')}
      <h3>Keys</h3><ul className='pr-keys'>{ACTIONS.map((a) => <li key={a.id}><span>{a.label}</span><button data-wait={wait === a.id} onClick={() => { setWait(a.id); game.controls.capture = (c) => { setWait(null); if (c === 'Escape' && a.id !== 'pause') return; const keys = Object.fromEntries(Object.entries(game.state.settings.keys).map(([k, l]) => [k, l.filter((q) => q !== c)])) as Settings['keys']; keys[a.id] = [c, ...keys[a.id]].slice(0, 2); up({ keys }); }; }}>{wait === a.id ? 'Press a key' : v.keys[a.id].map(keyName).join(' or ') || 'Not set'}</button></li>)}</ul><button className='pr-textbtn' onClick={() => up({ keys: defaultKeys })}>Restore default keys</button><p className='pr-dim'>Gamepad: triggers drive, bumpers drift, X or Y uses an item.</p></section>
    <section className='pr-items'><h3>Items</h3>{ITEMS.map((i) => <div key={i}><ItemIcon item={i} /><span><b>{ITEM_INFO[i].name}</b>{ITEM_INFO[i].hint}</span></div>)}</section></div></Modal>;
}
type Source = { title: string; author: string; url: string; license: string; licenseUrl: string; attribution: string };
function Credits({ onClose }: { onClose: () => void }) {
  const src = Object.values(manifest.sources as Record<string, Source>).sort((a, b) => Number(b.license.startsWith('CC-BY')) - Number(a.license.startsWith('CC-BY')) || a.author.localeCompare(b.author));
  return <Modal title='Credits' onClose={onClose} wide><p>Karts, drivers and the kitchen are original Pocket Rush artwork. Built with Three.js, Rapier and PeerJS.</p><h3>Surface scans</h3><p>Oak, walnut, plaster and cloth are scans from <a href='https://polyhaven.com' target='_blank' rel='noreferrer'>Poly Haven</a> (CC0).</p><h3>Sound recordings</h3><p className='pr-dim'>Every sound is an edited recording: trimmed, levelled and, for loops, crossfaded.</p><ul className='pr-credits'>{src.map((x) => <li key={x.url + x.title}><a href={x.url} target='_blank' rel='noreferrer'>{x.title}</a><span>{x.author}</span><a href={x.licenseUrl} target='_blank' rel='noreferrer'>{x.license}</a>{x.license.startsWith('CC-BY') && <p>{x.attribution}</p>}</li>)}</ul></Modal>;
}
export type { KartName };
