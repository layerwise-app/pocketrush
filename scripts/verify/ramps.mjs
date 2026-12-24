// Drives every ramp with real key presses, tricks off the lip and captures it: node scripts/verify/ramps.mjs
import { launch, open, ready, OUT } from './browser.mjs';
const b = await launch(), p = await open(b, '/'); await ready(p); await p.evaluate(() => void window.pocketRush.solo('practice')); await p.waitForFunction(() => window.pocketRush.session?.sim.phase === 'race', null, { timeout: 20000 });
await p.evaluate(() => { window.seen = []; window.pocketRush.eventCbs.add((e) => window.seen.push(e.type)); });
for (const [n, s, lat, end] of [['a', 112, 3, 128], ['b', 266, 0, 286], ['c', 600, 4, 616], ['d', 938, 0, 954]]) {
  await p.evaluate(([s, lat]) => { window.seen.length = 0; const g = window.pocketRush, k = g.session.sim.states[0]; k.safeS = s - 13; k.safeLat = lat; g.session.sim.respawn(0); k.ghostT = 0; g.stage.chase.reset(); }, [s, lat]); await p.keyboard.down('ArrowUp'); await p.waitForTimeout(60); await p.screenshot({ path: `${OUT}/${n}-near.png` });
  await p.waitForFunction((end) => window.pocketRush.session.sim.states[0].s > end - 3, end, { polling: 'raf' }); await p.keyboard.press('Space', { delay: 40 }); await p.waitForTimeout(110); await p.screenshot({ path: `${OUT}/${n}-air.png` }); await p.waitForTimeout(1100); await p.keyboard.up('ArrowUp'); console.log(n, await p.evaluate(() => window.seen.join(' ')));
}
console.log(p.errors); await b.close();
