// Close-ups of the drivers' fur, on the menu and from the chase camera: OUT=dir TAG=x node scripts/verify/fur.mjs [names]
import { launch, open, ready, OUT } from './browser.mjs';
const tag = process.env.TAG ?? 'fur', names = (process.argv[2] ?? 'Nori,Mochi,Kuma,Tora').split(','), b = await launch(), p = await open(b, '/?quality=high', { width: 1200, height: 800 }); await ready(p, 60000);
await p.addStyleTag({ content: '.pr-menu{display:none!important}' });
for (const n of names) { await p.evaluate((n) => { const g = window.pocketRush, c = g.stage.camera; g.pick(n); if (!c._look) { c._look = c.lookAt.bind(c); c.lookAt = (x, y, z) => { const k = g.stage.poses[g.stage.orbit?.focus ?? 0]; if (g.stage.orbit) { c.position.lerp({ x: k.x, y: k.y + 1.7, z: k.z }, 0.45); c._look(k.x, k.y + 1.65, k.z); } else c._look(x, y, z); }; } }, n); await p.waitForTimeout(900); await p.screenshot({ path: `${OUT}/${tag}-${n}.png` }); }
console.log(p.errors.slice(0, 4).join('\n').slice(0, 1500)); await b.close();
