import type { Tier } from './render/stage';
export type Action = 'left' | 'right' | 'gas' | 'brake' | 'drift' | 'item' | 'look' | 'reset' | 'pause';
export const ACTIONS: { id: Action; label: string }[] = [
  { id: 'left', label: 'Steer left' }, { id: 'right', label: 'Steer right' }, { id: 'gas', label: 'Accelerate' }, { id: 'brake', label: 'Brake / reverse' }, { id: 'drift', label: 'Hop / drift / trick' }, { id: 'item', label: 'Use item' }, { id: 'look', label: 'Look back' }, { id: 'reset', label: 'Return to track' }, { id: 'pause', label: 'Pause' }
];
export const defaultKeys: Record<Action, string[]> = { left: ['ArrowLeft', 'KeyA'], right: ['ArrowRight', 'KeyD'], gas: ['ArrowUp', 'KeyW'], brake: ['ArrowDown', 'KeyS'], drift: ['Space', 'ShiftLeft'], item: ['KeyE', 'Enter'], look: ['KeyC'], reset: ['KeyR'], pause: ['Escape', 'KeyP'] };
export const defaults = {
  quality: 'auto' as Tier | 'auto', reducedMotion: false, autoGas: false, edgeAssist: 0.35, sensitivity: 1, deadzone: 0.12, vibration: true, fov: 72, version: 3,
  master: 0.8, engine: 0.7, effects: 0.85, ambience: 0.5, keys: defaultKeys, name: '', kart: 'Nori', trialBest: 0, preset: 'Default', rivals: 'Normal'
};
export type Settings = typeof defaults;
const KEY = 'pocket-rush-settings';
export function loadSettings(): Settings {
  const s = structuredClone(defaults); if (typeof window === 'undefined') return s; s.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  try { const j = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>; if (!j.version) { if (j.fov === 62) delete j.fov; j.version = 2; } if (j.version < 3) { delete j.trialBest; j.version = 3; } /* karts got slower, so old lap records could never be beaten */ Object.assign(s, j, { keys: { ...defaultKeys, ...j.keys } }); } catch { /* unreadable storage keeps defaults */ } return s;
}
export const saveSettings = (s: Settings) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ } };
