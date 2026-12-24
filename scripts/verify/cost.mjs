// What each part of the high WebGPU frame costs: turns parts off one at a time in a held race pack at 1080p. Run alone.
import { launch, open, ready } from './browser.mjs';
const b = await launch(['--disable-frame-rate-limit', '--disable-gpu-vsync']), p = await open(b, '/?quality=high', { width: 1920, height: 1080 }); await ready(p, 40000);
await p.evaluate(() => { const g = window.pocketRush; g.stage.adaptive = false; void g.solo('race'); }); await p.waitForFunction(() => window.pocketRush.session?.sim.phase === 'race', null, { timeout: 20000 }); await p.waitForTimeout(400); await p.evaluate(() => { window.pocketRush.session.paused = true; });
const cost = async (name, on, off) => { await p.evaluate(on); await p.waitForTimeout(500); await p.evaluate(() => { const f = window.pocketRush.stage.frame; f.ms = new Float32Array(9000); f.n = 0; }); await p.waitForTimeout(2200); const r = await p.evaluate(() => { const f = window.pocketRush.stage.frame, a = Array.from(f.ms.subarray(0, f.n)); return a.reduce((x, y) => x + y, 0) / a.length; }); if (off) await p.evaluate(off); console.log(name.padEnd(26), r.toFixed(1), 'ms'); };
await cost('everything', () => {});
await cost('no fur', () => { window.pocketRush.stage.karts.forEach((k) => { k._f = k.fur; if (k.fur) k.fur.visible = false; k.fur = null; }); }, () => window.pocketRush.stage.karts.forEach((k) => { k.fur = k._f; }));
await cost('no shadows', () => { window.pocketRush.stage.renderer.shadowMap.autoUpdate = false; window.pocketRush.stage.sun.shadow.autoUpdate = false; }, () => { window.pocketRush.stage.sun.shadow.autoUpdate = true; });
await cost('occlusion 1/8 size', () => { window.pocketRush.stage.photo.parts.occlusion.resolutionScale = 0.12; }, () => { window.pocketRush.stage.photo.parts.occlusion.resolutionScale = 0.5; });
await cost('reflections 1/8 size', () => { window.pocketRush.stage.photo.parts.mirror.resolutionScale = 0.12; }, () => { window.pocketRush.stage.photo.parts.mirror.resolutionScale = 0.5; });
await cost('light shafts 1/8 size', () => { window.pocketRush.stage.photo.parts.shafts.resolutionScale = 0.12; }, () => { window.pocketRush.stage.photo.parts.shafts.resolutionScale = 0.5; });
await cost('half pixels', () => { const s = window.pocketRush.stage; s.scale = 0.707; s.resize(); }, () => { const s = window.pocketRush.stage; s.scale = 1; s.resize(); });
await cost('no karts', () => { window.pocketRush.stage.karts.forEach((k) => k.root.removeFromParent()); }, () => window.pocketRush.stage.karts.forEach((k) => window.pocketRush.stage.scene.add(k.root)));
await cost('no road shading', () => { window.pocketRush.stage.scene.traverse((m) => { if (m.name.startsWith('02|Maple') && m.isMesh) m.visible = false; }); }, () => { window.pocketRush.stage.scene.traverse((m) => { if (m.name.startsWith('02|Maple') && m.isMesh) m.visible = true; }); });
await cost('everything again', () => {});
await b.close();
