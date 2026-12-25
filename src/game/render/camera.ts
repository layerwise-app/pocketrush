import * as THREE from 'three/webgpu';
import * as T from '../sim/track';
import { tuning } from '../sim/tuning';
import type { Pose } from '../session/base';
import type { KartState, KartView } from '../sim/types';

const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));
const wrapA = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const proj: T.Projection = { s: 0, lat: 0, y: 0 }, ahead = { x: 0, y: 0, z: 0 };
export class ChaseCamera {
  yaw = 0; private height = 0; private fov = 60; private look = new THREE.Vector3(); private shake = 0; private started = false; private lift = 0; private side = 0; boost = 0;
  reduced = false; baseFov = 72; back = false; distance = 6;
  hit(v: number) { if (!this.reduced) this.shake = Math.min(0.32, this.shake + v); }
  reset() { this.started = false; }
  update(cam: THREE.PerspectiveCamera, p: Pose, k: KartState, v: KartView, dt: number) {
    const heading = Math.atan2(2 * (p.qx * p.qz + p.qw * p.qy), 1 - 2 * (p.qx * p.qx + p.qy * p.qy));
    // Mostly follow travel while sliding, so the exit of a drift stays in view.
    const target = heading + (v.speed > 6 ? v.slip * (k.drift ? 0.55 : 0.35) : 0);
    if (!this.started) { this.yaw = heading; this.height = p.y; this.started = true; this.fov = this.baseFov; this.look.set(p.x, p.y + 1, p.z); this.side = 0; }
    if (k.hitT <= 0) this.yaw += wrapA(target - this.yaw) * (1 - Math.exp(-(this.reduced ? 9 : 6.5) * dt));
    const falling = k.fallT > 0; if (!falling) this.height = damp(this.height, p.y, v.grounded ? 14 : 7, dt);
    const boosting = k.boostT > 0 || k.jetT > 0; this.boost = damp(this.boost, boosting ? 1 : 0, boosting ? 11 : 2.4, dt);
    const speed = Math.min(1, Math.max(0, v.speed) / tuning.topSpeed), dir = this.back ? -1 : 1;
    const dist = this.distance + (this.reduced ? 0 : speed * 0.3 + this.boost * 0.35);
    // Look a little into the next bend; T.curvature is positive for right-handers.
    const i = Math.floor(T.wrap(k.s + 26 + speed * 22)); this.side = damp(this.side, T.curvature[i]! * 26 * speed, 2.6, dt);
    const sx = Math.sin(this.yaw), cx = Math.cos(this.yaw);
    let x = p.x - sx * dist * dir, z = p.z - cx * dist * dir, y = this.height + 2.75;
    // Never dip into a crest behind the kart, and stay below the upper bridge deck.
    T.project(x, z, k.s, proj, 40); if (Math.abs(proj.lat) < T.HALF_WIDTH + 2) this.lift = damp(this.lift, Math.max(0, proj.y + 2 - y), 9, dt); y += this.lift;
    if (!this.reduced && this.boost > 0.05) { const t = performance.now(); x += Math.sin(t * 0.071) * this.boost * 0.018; y += Math.sin(t * 0.097) * this.boost * 0.022; }
    if (this.shake > 0.002) { const t = performance.now(); x += Math.sin(t * 0.09) * this.shake * 0.5; y += Math.sin(t * 0.123) * this.shake * 0.5; this.shake *= Math.exp(-9 * dt); }
    cam.position.set(x, y, z);
    // Aim past the kart; the right-hand vector of the view is (-cos, sin).
    T.tangentAt(k.s + 30, ahead); const rise = Math.max(-1.2, Math.min(1.6, ahead.y * 7));
    this.look.set(p.x + (sx * 7 - cx * this.side) * dir, this.height + 1.3 + rise * dir, p.z + (cx * 7 + sx * this.side) * dir);
    cam.up.set(0, 1, 0); cam.lookAt(this.look);
    const wide = cam.aspect < 1 ? 10 : cam.aspect < 1.5 ? 4 : 0;
    this.fov = damp(this.fov, this.baseFov + wide + (this.reduced ? 0 : speed * speed * 7 + this.boost * 13), boosting ? 11 : 4, dt);
    if (Math.abs(cam.fov - this.fov) > 0.01) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
  }
}
