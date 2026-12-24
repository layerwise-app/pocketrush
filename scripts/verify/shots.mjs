// Chase-camera captures around the lap: node scripts/verify/shots.mjs [renderer=webgl]
import { mkdirSync } from 'node:fs'; import { launch, open, ready, report, OUT } from './browser.mjs';
const q = process.argv[2] ? '&' + process.argv[2] : '', tag = process.env.TAG ?? 'turn', at = (process.env.AT ?? '40,190,330,480,600,760,900,1000,1110,1210,1330').split(',').map(Number); mkdirSync(OUT, { recursive: true });
const b = await launch(), p = await open(b, '/?autopilot' + q); await ready(p); await p.screenshot({ path: `${OUT}/${tag}-menu.png` });
await p.evaluate(() => { const g = window.pocketRush; void g.solo('race'); }); await p.waitForFunction(() => window.pocketRush.state.screen === 'race');
await p.waitForFunction(() => window.pocketRush.session.sim.countdown < 1.6); await p.screenshot({ path: `${OUT}/${tag}-grid.png` });
for (const s of at) { await p.waitForFunction((s) => { const k = window.pocketRush.session.sim.states[window.pocketRush.session.me]; return k.lap >= 1 && k.s >= s && k.s < s + 60; }, s, { timeout: 60000, polling: 'raf' }); await p.screenshot({ path: `${OUT}/${tag}-${String(s).padStart(4, '0')}.png` }); }
const r = await report(p); console.log(JSON.stringify(r.frame), JSON.stringify(r.audio), 'step', r.stepMs); console.log(p.errors.slice(0, 10).join('\n')); await b.close();
