import * as THREE from 'three/webgpu';
import { KART_SCALE } from '../sim/tuning';
import type { KartState, KartView } from '../sim/types';
import { loadKart, SOCKETS, type KartName } from './assets';
import { hair, strands } from './hair';

const PARTS = ['Chassis', 'Driver', 'Steering', 'Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR', 'Windup', 'Fan'];
const TMP = new THREE.Vector3();
const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));
/** Visual kart: body recoil, independent wheel travel, steering and driver lean on top of the physics pose. */
export class KartModel {
  root = new THREE.Group(); /** Whole kart, turned around its middle during a trick. */ flip = new THREE.Group(); private style = 0; body = new THREE.Group(); parts: Record<string, THREE.Object3D> = {}; sockets; ready: Promise<void>;
  private rest: Record<string, THREE.Vector3> = {}; private roll = 0; private pitch = 0; private bounce = 0; private bounceV = 0; private spin = 0; private lean = 0; private nod = 0; private lastSpeed = 0; private accel = 0; private near = true;
  constructor(readonly name: KartName, rich: boolean, onBytes?: (n: number) => void) {
    this.sockets = SOCKETS[name]; this.root.scale.setScalar(KART_SCALE); this.root.add(this.flip); this.flip.add(this.body); this.flip.rotation.order = 'YXZ';
    this.ready = loadKart(name, rich, onBytes).then((g) => {
      for (const p of PARTS) {
        const a = g.getObjectByName(p)?.clone(), b = g.getObjectByName(p + '_lod1')?.clone(); if (!a) continue;
        const pivot = new THREE.Group(); pivot.position.copy(a.position); this.rest[p] = a.position.clone(); a.position.set(0, 0, 0); pivot.add(a);
        // The light LOD is what casts shadows; the detailed one is what the camera sees.
        if (b) { b.position.set(0, 0, 0); b.name = 'lod1'; pivot.add(b); b.traverse((o) => { if (o instanceof THREE.Mesh) o.layers.set(1); }); }
        a.name = 'lod0'; this.parts[p] = pivot; if (p === 'Driver' && rich) { const skin = a.getObjectByProperty('isMesh', true) as THREE.Mesh | undefined; if (skin) this.fur = hair(skin, name); if (this.fur) pivot.add(this.fur); } (p.startsWith('Wheel') ? this.flip : this.body).add(pivot);
      }
    });
  }
  /** Puts both detail levels in view at once, so their shaders compile while loading instead of mid-race. */
  showAll(on: boolean) { for (const p of Object.values(this.parts)) for (const c of p.children) if (c.name === 'lod0') c.visible = on || this.near; else if (c.name !== 'fur') c.traverse((o) => { if (o instanceof THREE.Mesh) o.layers.set(!on && this.near ? 1 : 0); }); }
  private fur: THREE.Mesh | null = null; private gust = new THREE.Vector3();
  /** Strand count for this distance, and the air pushing the coat back as the kart moves and turns. */
  coat(distance: number, v: KartView, dt: number) {
    if (!this.fur) return; this.fur.visible = distance < 34; if (!this.fur.visible) return; (this.fur.geometry as THREE.InstancedBufferGeometry).instanceCount = strands(distance);
    const w = this.gust; w.x = damp(w.x, Math.max(-0.4, Math.min(0.4, v.speed * v.yawRate * 0.006)), 7, dt); w.y = damp(w.y, -this.bounceV * 0.05, 14, dt); w.z = damp(w.z, -Math.min(0.5, Math.abs(v.speed) * 0.011), 5, dt); (this.fur.userData.wind as THREE.Vector3).copy(w);
  }
  kick(v: number) { this.bounceV -= Math.min(2.6, v); }
  update(s: KartState, v: KartView, dt: number, distance: number, detail: number, still = false) {
    const near = distance < detail; if (near !== this.near) { this.near = near; for (const p of Object.values(this.parts)) for (const c of p.children) if (c.name === 'lod0') c.visible = near; else if (c.name !== 'fur') c.traverse((o) => { if (o instanceof THREE.Mesh) o.layers.set(near ? 1 : 0); }); }
    const acc = dt > 0 ? (v.speed - this.lastSpeed) / dt : 0; this.lastSpeed = v.speed; this.accel = damp(this.accel, Math.max(-60, Math.min(60, acc)), 9, dt);
    const c = v.comp, lat = v.speed * v.yawRate;
    this.roll = damp(this.roll, still ? 0 : lat * 0.0026 + (c[0]! + c[2]! - c[1]! - c[3]!) * 0.12, 10, dt); this.pitch = damp(this.pitch, still ? 0 : -this.accel * 0.0022, 9, dt);
    this.bounceV += (-this.bounce * 420 - this.bounceV * 19) * dt; this.bounce += this.bounceV * dt;
    this.body.rotation.set(this.pitch, 0, this.roll); this.body.position.y = this.bounce * 0.5;
    // Tricks: a barrel roll towards the stick, or a flat spin when it is centred.
    if (s.trickT > 0) { if (s.trickT > 1.9) this.style = Math.abs(v.steer) > 0.25 ? Math.sign(v.steer) : 0; const u = Math.min(1, (2 - s.trickT) / 0.6), a = (1 - (1 - u) ** 2.2) * Math.PI * 2; this.flip.rotation.set(0, this.style ? 0 : a, this.style * a); } else this.flip.rotation.set(0, 0, 0);
    this.flip.position.set(0, 0.8, 0).sub(TMP.set(0, 0.8, 0).applyEuler(this.flip.rotation));
    this.spin += (v.speed * dt) / 0.4;
    ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR'].forEach((n, i) => {
      const w = this.parts[n]; if (!w) return; const r = this.rest[n]!;
      // comp 0.24 is the resting compression; hanging wheels drop, loaded ones tuck in.
      w.position.y = damp(w.position.y, r.y + Math.max(-0.2, Math.min(0.2, (c[i]! - 0.24) / KART_SCALE)), 40, dt);
      w.rotation.order = 'YXZ'; w.rotation.y = i < 2 ? -v.steer * 0.42 : 0; w.rotation.x = this.spin * (0.52 / r.y);
    });
    if (this.parts.Steering) this.parts.Steering.rotation.z = v.steer * 0.55;
    const d = this.parts.Driver;
    if (d) { this.lean = damp(this.lean, v.steer * 0.13 + s.drift * 0.1, 8, dt); this.nod = damp(this.nod, -this.accel * 0.004 + (v.grounded ? 0 : -0.1), 7, dt); d.rotation.set(this.nod, -v.steer * 0.16, this.lean); d.position.y = -this.bounce * 0.35; }
    if (this.parts.Windup) this.parts.Windup.rotation.y += dt * (2 + Math.abs(v.speed) * 0.35);
    if (this.parts.Fan) this.parts.Fan.rotation.z += dt * (6 + Math.abs(v.speed) * 1.4);
    this.root.visible = !(s.ghostT > 0 && Math.floor(s.ghostT * 5) % 2 === 0);
  }
}
