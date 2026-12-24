// Lists long frames in a live race with what the game was doing and any GPU pipeline built just before: node scripts/verify/stalls.mjs [seconds]
import { launch, open, ready } from './browser.mjs';
const b = await launch(), p = await open(b, '/?autopilot&quality=high', { width: 1920, height: 1080 }); await ready(p);
await p.evaluate(() => { const g = window.pocketRush, d = g.stage.renderer.backend.device; window.log = []; let last = performance.now(), ev = [];
  for (const n of ['createRenderPipeline', 'createRenderPipelineAsync', 'createShaderModule']) { const f = d[n].bind(d); d[n] = (x) => { window.log.push([Math.round(performance.now()), n, x.label ?? '', g.session?.sim.phase]); return f(x); }; }
  g.eventCbs.add((e) => ev.push(e.type)); g.frameCbs.add(() => { const t = performance.now(); if (t - last > 40) { const k = g.session.sim.states[g.session.me]; window.log.push([Math.round(t), 'FRAME ' + Math.round(t - last) + 'ms', 'physics ' + g.session.stepMs.toFixed(1), g.session.sim.phase, 's' + Math.round(k.s), ev.slice(-8).join(' ')]); } last = t; }); void g.solo('race'); });
await p.waitForTimeout((+process.argv[2] || 18) * 1000); console.log((await p.evaluate(() => window.log)).map((x) => x.join(' | ')).join('\n')); await b.close();
