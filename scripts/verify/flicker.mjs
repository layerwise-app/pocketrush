// Counts pixels that flash bright for one or two frames while the camera glides along the road with no karts in view.
import { writeFileSync } from 'node:fs'; import { launch, open, ready, OUT } from './browser.mjs';
const b = await launch(), p = await open(b, '/?quality=high', { width: 1280, height: 720 }); await ready(p); await p.evaluate(() => void window.pocketRush.solo('practice')); await p.waitForFunction(() => window.pocketRush.session?.sim.phase === 'race', null, { timeout: 20000 });
const r = await p.evaluate(async () => {
  const g = window.pocketRush, st = g.stage, sim = g.session.sim, k = sim.states[0]; g.session.paused = true; st.adaptive = false;
  const W = 1280, H = 720, c = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true }), out = {}, maps = {};
  for (const s0 of [60, 420, 760, 1010, 1240]) {
    const frames = []; let mean = 0;
    for (let i = 0; i < 26; i++) {
      // Pass nodes refresh once per animation-loop frame, so the camera has to move inside the loop.
      const im = await new Promise((done) => void st.renderer.setAnimationLoop(() => { void st.renderer.setAnimationLoop(null); k.safeS = s0 + 5 + i * 1.2; k.safeLat = 0; sim.respawn(0); sim.events.length = 0; g.session.savePrev(); g.session.offset.fill(0); if (!i) st.chase.reset(); st.update(1 / 60, []); st.karts[0].root.visible = false; st.flames.group.visible = false; st.render(); done(createImageBitmap(st.canvas)); }));
      c.drawImage(im, 0, 0, W, H); im.close(); const d = c.getImageData(0, 0, W, H).data, l = new Uint8Array(W * H); for (let j = 0; j < l.length; j++) l[j] = d[j * 4] * 0.3 + d[j * 4 + 1] * 0.59 + d[j * 4 + 2] * 0.11; frames.push(l); mean += l.reduce((a, v) => a + v, 0) / l.length;
    }
    let n = 0; const map = new Uint8ClampedArray(W * H * 4); for (let j = 0; j < W * H; j++) { map[j * 4] = map[j * 4 + 1] = map[j * 4 + 2] = frames[16][j] * 0.35; map[j * 4 + 3] = 255; } for (let i = 8; i < 25; i++) for (let j = 0; j < W * H; j++) { const v = frames[i][j]; if (v > 190 && v - frames[i - 1][j] > 45 && v - frames[i + 1][j] > 45) { n++; map[j * 4] = 255; } } out[s0] = [Math.round(n / 17), 'mean ' + Math.round(mean / 26)]; c.putImageData(new ImageData(map, W, H), 0, 0); let blobs = 0; for (let y = 8; y < H - 8; y += 4) for (let x = 8; x < W - 8; x += 4) { let max = 0; for (let i = 8; i < 25; i++) { const at = (X, Y) => { const j = Y * W + X; return frames[i][j] - Math.max(frames[i - 1][j], frames[i + 1][j]); }; if (y < H * 0.6 && [[0, 0], [7, 0], [-7, 0], [0, 7], [0, -7]].every(([a, b]) => at(x + a, y + b) > 25)) max++; } blobs += max; } out[s0].push('glow discs ' + blobs); const u = await c.canvas.convertToBlob({ type: 'image/jpeg' }); maps[s0] = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(u); });
  } return { out, maps };
}); console.log('one-frame bright flashes, pixels per frame', JSON.stringify(r.out), p.errors); for (const [k, v] of Object.entries(r.maps)) writeFileSync(`${OUT}/flash-${k}.jpg`, Buffer.from(v.split(',')[1], 'base64')); await b.close();
