import * as THREE from 'three/webgpu';
import { ao } from 'three/examples/jsm/tsl/display/GTAONode.js';
import { bloom } from 'three/examples/jsm/tsl/display/BloomNode.js';
import { godrays } from 'three/examples/jsm/tsl/display/GodraysNode.js';
import { reprojectedBeauty } from 'three/examples/jsm/tsl/display/ReprojectedBeautyNode.js';
import { ssr } from 'three/examples/jsm/tsl/display/SSRNode.js';
import { traa } from 'three/examples/jsm/tsl/display/TRAANode.js';
import { t } from './light';

/** Photographic finish: filmic response, a little lens falloff and grain. */
export function develop(color: any, exposure: any) {
  const off = t.screenUV.sub(0.5), shade = t.smoothstep(1.05, 0.25, off.length()).mul(0.3).add(0.7), mapped = t.renderOutput(t.vec4(color.rgb.mul(exposure).mul(shade).mul(t.vec3(0.94, 1, 1.13)), 1), THREE.AgXToneMapping, THREE.SRGBColorSpace).rgb;
  // AgX is flat on purpose; this puts back the contrast and colour a print would have.
  const punch = t.mix(t.vec3(t.dot(mapped, t.vec3(0.2126, 0.7152, 0.0722))), mapped, 1.2), curve = t.mix(punch, punch.mul(punch).mul(t.float(3).sub(punch.mul(2))), 0.62).clamp();
  return t.vec4(curve.add(t.interleavedGradientNoise(t.screenCoordinate.add(t.time.mul(61).fract().mul(97))).sub(0.5).mul(0.016)), 1);
}
export type Look = { exposure: any; shutter: any };
export const look = (): Look => ({ exposure: t.uniform(0.92), shutter: t.uniform(0.5) });
/**
 * WebGPU frame: a depth, normal and velocity pre-pass feeds occlusion and reflections, which light the main pass
 * properly instead of being painted over it. Then temporal antialiasing, light shafts, motion blur, bloom.
 */
export function photoPipeline(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, sun: THREE.DirectionalLight, o: Look) {
  const pre = t.pass(scene, camera); pre.transparent = false; pre.setLayers(new THREE.Layers()); /* everything but fur, whose skin is enough for depth and motion */ pre.setMRT(t.mrt({ output: t.vec4(t.packNormalToRGB(t.normalView), t.roughness), velocity: t.vec4(t.velocity, t.velocityViewZ, 1) }));
  const g = pre.getTextureNode('output'), depth = pre.getTextureNode('depth'), velocity = pre.getTextureNode('velocity'), normal = t.sample((uv: any) => t.unpackRGBToNormal(g.sample(uv).rgb));
  const main = t.pass(scene, camera), before = reprojectedBeauty(main, pre) as any;
  const occlusion = ao(depth, normal as any, camera) as any; occlusion.resolutionScale = 0.5; occlusion.radius.value = 2.6; occlusion.thickness.value = 1.4; occlusion.samples.value = 8; occlusion.useTemporalFiltering = true;
  const mirror = ssr(before, depth, normal as any, { camera, roughnessNode: g.a, /* Rays only start from smooth pixels; the tracer skips 'non-metals', so that is what rough means here. */ metalnessNode: t.step(g.a, 0.55), reflectNonMetals: false, stochastic: false } as any) as any; mirror.resolutionScale = 0.36; mirror.maxDistance.value = 40; mirror.thickness.value = 1.2; mirror.quality.value = 0.09; mirror.maxLuminance.value = 6;
  // Only smooth things show a readable reflection; on plaster it would just be noise.
  const sharp = mirror.getBlurredTextureNode(t.roughness).sample(t.screenUV).mul(t.smoothstep(0.55, 0.32, t.roughness)); // colour is already scaled by coverage, so both fade together
  main.contextNode = t.builtinIndirectSpecularContext(sharp, t.builtinAOContext(occlusion.getTextureNode().sample(t.screenUV).r));
  const steady = traa(main.getTextureNode('output'), depth, velocity, camera) as any;
  const move = velocity.xy.mul(t.vec2(0.5, -0.5)).mul(o.shutter), length = move.length().max(1e-5), still = steady.getTextureNode(), step = move.mul(length.min(0.04).div(length)).div(8);
  // Each pixel starts its samples at a different point, so fast things smear smoothly instead of showing eight copies.
  const start = t.interleavedGradientNoise(t.screenCoordinate).sub(4), taps = Array.from({ length: 8 }, (_, i) => still.sample(t.screenUV.add(step.mul(start.add(i)))).rgb), flat = t.convertToTexture(t.vec4(taps.reduce((a, b) => a.add(b)).div(8), 1));
  const shafts = godrays(depth, camera, sun) as any; shafts.raymarchSteps.value = 12; shafts.density.value = 0.05; shafts.maxDensity.value = 0.09; shafts.distanceAttenuation.value = 1.2; const air = shafts.getTextureNode().sample(t.screenUV).r;
  // Unsharp mask: gives back the crispness temporal antialiasing softens.
  const px = t.vec2(1).div(t.screenSize), near = (x: number, y: number) => flat.sample(t.screenUV.add(px.mul(t.vec2(x, y)))).rgb, detail = flat.rgb.sub(near(1, 0).add(near(-1, 0)).add(near(0, 1)).add(near(0, -1)).mul(0.25));
  const crisp = flat.rgb.add(detail.clamp(-0.35, 0.35).mul(0.75)).max(0), lit = crisp.mul(air.mul(0.3).oneMinus()).add(t.vec3(1, 0.86, 0.66).mul(air).mul(0.9)), halo = bloom(t.vec4(flat.rgb.clamp(0, 12), 1), 0.16, 0.65, 1.1) as any;
  const p = new THREE.RenderPipeline(renderer); p.outputColorTransform = false; p.outputNode = develop(lit.add(halo.rgb), o.exposure);
  return { pipeline: p, parts: { occlusion, mirror, shafts, pre, main }, async compile() { await pre.compileAsync(renderer); await main.compileAsync(renderer); }, dispose() { for (const n of [pre, main, occlusion, mirror, steady, shafts, halo]) n.dispose?.(); p.dispose(); } };
}
