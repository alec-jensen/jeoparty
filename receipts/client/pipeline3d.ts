// How a big-screen frame is made, pass by pass:
//   mirror    the set as the floor sees it, then three widths of true Gaussian blur
//   scene     the set itself, with depth
//   haze      volumetric light, marched through the haze at half size and smoothed
//   composite the haze in front of the scene
//   grade     tone mapping, vignette and the impact punch
//   edges     SMAA on the finished picture: multisampling alone can't smooth a very bright edge,
//             because it averages before tone mapping; then a sharpen to win back what that softens, and film grain
import * as THREE from 'three/webgpu';
import { sharpen } from 'three/examples/jsm/tsl/display/SharpenNode.js';
import { smaa } from 'three/examples/jsm/tsl/display/SMAANode.js';
import { BEAM, FLOOR, HEADS, SPOTS, t, type MoodNodes } from './shaders.ts';

const { Fn, If, Loop, Continue, int, float, vec2, vec3, vec4, uniform, uniformArray, texture, texture3D, uv, screenCoordinate, mix, smoothstep, sin, cos, abs, length, max, min, pow, exp, sqrt, fract, floor, normalize, dot, atan, mod, select, getViewPosition, renderOutput } = t;

const buffer = (options: Partial<THREE.RenderTargetOptions> = {}) => new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, ...options });

function quad(node: any) {
  const material = new THREE.NodeMaterial();
  material.fragmentNode = node;
  material.depthTest = material.depthWrite = false;
  material.blending = THREE.NoBlending;
  return new THREE.QuadMesh(material);
}

// ── Mirror ─────────────────────────────────────────────────────────────────

/** Every texel under the curve is read, one texel apart, so nothing can show up twice. */
function gaussian(source: THREE.Texture, axis: any, sigma: number) {
  const RADIUS = 10;
  return quad(Fn(() => {
    const sum = vec3(0).toVar();
    let total = 0;
    for (let x = -RADIUS; x <= RADIUS; x++) {
      const w = Math.exp((-0.5 * x * x) / (sigma * sigma));
      total += w;
      // The clamp stops one very bright pixel from flickering across the floor.
      sum.addAssign(min(texture(source, uv().add(axis.mul(x))).rgb, vec3(6)).mul(w));
    }
    return vec4(sum.div(total), 1);
  })());
}

export class Mirror {
  readonly matrix = new THREE.Matrix4();
  readonly blurs: THREE.Texture[];
  enabled = true;
  /** Size of the reflection next to the screen. */
  detail = 0.6;
  // Set up exactly like the main picture, so every material's shader is compiled once and not twice.
  private image = buffer({ depthBuffer: true, samples: 4 });
  private camera = new THREE.PerspectiveCamera();
  private levels;
  private at = new THREE.Vector3();

  constructor() {
    // Each level blurs the one before, the wider ones at half its size, so wide blurs stay smooth and cheap.
    let from = this.image.texture;
    this.levels = [1, 2, 4].map((scale) => {
      const across = buffer();
      const done = buffer();
      const dx = uniform(new THREE.Vector2());
      const dy = uniform(new THREE.Vector2());
      const level = {
        scale, across, done, dx, dy,
        // The nearest level is only just softened, so the floor reads as polished.
        first: gaussian(from, dx, scale === 1 ? 0.8 : 2),
        // Reflections on a floor smear towards the viewer more than sideways.
        second: gaussian(across.texture, dy, scale === 1 ? 1.2 : 3.2),
      };
      from = done.texture;
      return level;
    });
    this.blurs = this.levels.map((l) => l.done.texture);
  }

  setSize(width: number, height: number) {
    const w = Math.round(width * this.detail);
    const h = Math.round(height * this.detail);
    this.image.setSize(w, h);
    for (const l of this.levels) {
      const lw = Math.max(1, Math.round(w / l.scale));
      const lh = Math.max(1, Math.round(h / l.scale));
      l.across.setSize(lw, lh);
      l.done.setSize(lw, lh);
      l.dx.value.set(1 / lw, 0);
      l.dy.value.set(0, 1 / lh);
    }
  }

  /** Draws the set from below the floor. Nothing stands under it, so no clipping is needed. */
  render(renderer: THREE.WebGPURenderer, scene: THREE.Scene, viewer: THREE.PerspectiveCamera, look: THREE.Vector3, hide: THREE.Object3D[]) {
    const c = this.camera;
    c.position.set(viewer.position.x, 2 * FLOOR - viewer.position.y, viewer.position.z);
    c.up.set(0, -1, 0);
    c.lookAt(this.at.set(look.x, 2 * FLOOR - look.y, look.z));
    c.near = viewer.near;
    c.far = viewer.far;
    c.projectionMatrix.copy(viewer.projectionMatrix);
    c.projectionMatrixInverse.copy(viewer.projectionMatrixInverse);
    c.coordinateSystem = viewer.coordinateSystem;
    c.updateMatrixWorld();
    this.matrix.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    if (!this.enabled) return;
    for (const o of hide) o.visible = false;
    renderer.setRenderTarget(this.image);
    renderer.render(scene, c);
    for (const o of hide) o.visible = true;
    for (const l of this.levels) {
      renderer.setRenderTarget(l.across);
      l.first.render(renderer);
      renderer.setRenderTarget(l.done);
      l.second.render(renderer);
    }
    renderer.setRenderTarget(null);
  }

  dispose() {
    this.image.dispose();
    for (const l of this.levels) {
      l.across.dispose();
      l.done.dispose();
      (l.first.material as THREE.Material).dispose();
      (l.second.material as THREE.Material).dispose();
    }
  }
}

// ── Volumetric light ───────────────────────────────────────────────────────

interface March {
  depth: THREE.Texture;
  noise: THREE.Data3DTexture;
  shadow: THREE.Texture | null;
  mood: MoodNodes;
  camera: { projInverse: any; world: any; eye: any };
  key: { matrix: any; toLight: any };
  spots: { at: any; dir: any; colour: any };
  heads: number;
  /** Light from things that go off, everywhere at once. */
  flash: any;
  strength: any;
  steps: number;
  coneSteps: number;
}

/**
 * Follows each pixel's line of sight through the haze to the first solid surface, collecting
 * light from every fixture: moving heads, neon tubes and rings, the LED wall, the side lights,
 * and the key light, whose shadow map lets solid things cut shafts out of the haze.
 * Light in rgb; how much of the scene still shows through in alpha.
 */
function march({ depth, noise, shadow, mood, camera, key, spots, heads, flash, strength, steps, coneSteps }: March) {
  const density = (p: any) => {
    const q = p.mul(0.1).add(vec3(mood.time.mul(0.018), mood.time.mul(-0.03), mood.time.mul(0.01)));
    const n = texture3D(noise, q).r.mul(0.65).add(texture3D(noise, q.mul(2.7).add(0.37)).r.mul(0.35));
    return smoothstep(0.25, 0.85, n).mul(1.25).add(0.4).mul(exp(max(p.y.sub(FLOOR), 0).mul(-0.06)));
  };
  // Falloff of a glowing line seen through haze, softened so the march can't step over it.
  const glow = (d2: any, soft: number) => float(1).div(d2.add(soft));
  const square = (v: any) => dot(v, v);
  const tube = (p: any, x: any, z: any, low: any, high: any) => square(vec3(p.x.sub(x), p.y.sub(p.y.clamp(low, high)), p.z.sub(z)));
  const ring = (p: any, y: number, z: number, radius: number) => square(vec2(length(p.xz.sub(vec2(0, z))).sub(radius), p.y.sub(y)));

  const fixtures = (p: any) => {
    // Neon rings in the floor.
    let a = glow(ring(p, -2.57, 0, 3.4), 0.3).add(glow(ring(p, -2.57, 0, 9.4), 0.3)).mul(0.06);
    let b = glow(ring(p, -2.57, 0, 6.2), 0.3).mul(0.06);
    // Lit lips of the risers, which only run round the back.
    const back = float(1).sub(smoothstep(1, 2.5, p.z)).mul(0.066);
    a = a.add(glow(ring(p, -2.37, 2, 12.6), 0.3).add(glow(ring(p, -1.63, 2, 15.8), 0.3)).mul(back));
    b = b.add(glow(ring(p, -2.03, 2, 14.2), 0.3).mul(back));
    // The dancing bars: only the nearest one matters.
    const turn = atan(p.z.add(2).div(-12), p.x.div(-17));
    const n = floor(turn.div(Math.PI).sub(0.08).div(0.84).mul(27).add(0.5)).clamp(0, 27);
    const at = n.mul(0.84 / 27).add(0.08).mul(Math.PI);
    const tall = sin(mood.time.mul(1.4).add(n.mul(0.55))).mul(1.4).add(2.5).add(mood.bass.mul(1.6));
    const bar = glow(tube(p, cos(at).mul(-17), sin(at).mul(-12).sub(2), FLOOR, tall.add(FLOOR)), 0.3).mul(0.1);
    const odd = mod(n, 2);
    a = a.add(bar.mul(odd));
    b = b.add(bar.mul(odd.oneMinus()));
    // Strips between the wall panels.
    const pitch = (Math.PI * 0.86) / 26;
    const bearing = atan(p.x, float(2).sub(p.z));
    const m = floor(bearing.div(pitch).add(11).mul(0.5).add(0.5)).clamp(0, 12);
    const wallAt = m.mul(2).sub(11).mul(pitch);
    const strip = glow(tube(p, sin(wallAt).mul(21.05), cos(wallAt).mul(-21.05).add(2), -2.5, 1.6), 0.35).mul(0.08);
    const evenStrip = mod(m, 2).oneMinus();
    a = a.add(strip.mul(evenStrip));
    b = b.add(strip.mul(evenStrip.oneMinus()));
    // Side towers.
    const side = vec3(abs(p.x), p.y, p.z);
    a = a.add(glow(tube(side, 12.08, -4.4, -2.2, 9), 0.3).mul(0.11));
    b = b.add(glow(tube(side, 10.08, -7.9, -2.3, 6.1), 0.3).mul(0.11));
    // The LED wall is a broad, soft source.
    const inward = float(19.6).sub(length(p.xz.sub(vec2(0, 2))));
    const across = max(abs(bearing).sub(0.625), 0).mul(19.6);
    const updown = max(abs(p.y.sub(4.3)).sub(3.5), 0);
    const wall = glow(square(vec3(inward, across, updown)), 7).mul(0.55);
    const drift = sin(bearing.mul(4.4).add(mood.time.mul(0.3))).mul(0.5).add(0.5);
    // Coloured side lights.
    a = a.add(wall.mul(drift)).add(glow(square(p.sub(vec3(-8, 3, 1))), 5).mul(0.16));
    b = b.add(wall.mul(drift.oneMinus())).add(glow(square(p.sub(vec3(8, 4, 0))), 5).mul(0.16));
    return mood.a.mul(a).add(mood.b.mul(b)).mul(0.066);
  };

  const keyLight = (p: any) => {
    if (!shadow) return float(1);
    const s = key.matrix.mul(vec4(p, 1));
    const c = s.xyz.div(s.w);
    const inside = c.x.greaterThan(0).and(c.x.lessThan(1)).and(c.y.greaterThan(0)).and(c.y.lessThan(1)).and(c.z.lessThan(1));
    return select(inside, texture(shadow, vec2(c.x, c.y.oneMinus())).compare(c.z.sub(0.001)), float(1));
  };
  /** How strongly haze scatters light onwards: mostly forwards, as real fog does. */
  const phase = (c: any, g: number) => float(1 - g * g).div(pow(c.mul(-2 * g).add(1 + g * g), 1.5));

  return Fn(() => {
    const view = getViewPosition(uv(), texture(depth, uv()).r, camera.projInverse);
    const end = camera.world.mul(vec4(view, 1)).xyz;
    const dir = end.sub(camera.eye).toVar();
    const reach = length(dir).toVar();
    dir.divAssign(reach);
    reach.assign(min(reach, 38));
    const jitter = fract(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715))).mul(52.9829189)).toVar();

    // Broad light, along the whole line of sight.
    const light = vec3(0).toVar();
    const thick = float(0).toVar();
    const stride = reach.div(steps).toVar();
    const keyPhase = phase(dot(dir, key.toLight.negate()), 0.35).toVar();
    Loop(steps, ({ i }: any) => {
      const p = camera.eye.add(dir.mul(stride).mul(float(i).add(jitter))).toVar();
      const d = density(p).mul(stride).toVar();
      thick.addAssign(d);
      const here = fixtures(p).add(vec3(1, 0.92, 0.82).mul(0.0007).mul(keyPhase).mul(keyLight(p))).add(flash.mul(0.004));
      light.addAssign(here.mul(d).mul(exp(thick.mul(-0.012))));
    });

    // Moving heads: solve where the line enters and leaves each cone, and spend samples only there.
    const TAN = BEAM.radius / BEAM.height;
    const k = 1 + TAN * TAN;
    Loop({ start: int(0), end: int(heads), type: 'int', condition: '<', name: 's' }, ({ s }: any) => {
      const from = spots.at.element(s).toVar();
      const axis = spots.dir.element(s).toVar();
      const o = camera.eye.sub(from).toVar();
      const dv = dot(dir, axis).toVar();
      const ov = dot(o, axis).toVar();
      const qa = float(1).sub(dv.mul(dv).mul(k)).toVar();
      const qb = dot(dir, o).sub(dv.mul(ov).mul(k)).toVar();
      const qc = dot(o, o).sub(ov.mul(ov).mul(k));
      const disc = qb.mul(qb).sub(qa.mul(qc)).toVar();
      If(disc.lessThanEqual(0).or(abs(qa).lessThan(1e-5)), () => Continue());
      const root = sqrt(disc);
      const u = qb.negate().sub(root).div(qa).toVar();
      const v = qb.negate().add(root).div(qa).toVar();
      const t0 = min(u, v).toVar();
      const t1 = max(u, v).toVar();
      // Keep the half of the double cone below the lamp, and only its length.
      const h0 = ov.add(dv.mul(t0)).toVar();
      const h1 = ov.add(dv.mul(t1)).toVar();
      If(h0.lessThan(0).and(h1.lessThan(0)), () => Continue());
      If(h0.lessThan(0), () => {
        t0.assign(t1);
        t1.assign(1e4);
      }).ElseIf(h1.lessThan(0), () => {
        t1.assign(t0);
        t0.assign(0);
      });
      If(dv.greaterThan(1e-4), () => {
        t1.assign(min(t1, float(BEAM.height).sub(ov).div(dv)));
      }).ElseIf(dv.lessThan(-1e-4), () => {
        t0.assign(max(t0, float(BEAM.height).sub(ov).div(dv)));
      });
      t0.assign(max(t0, 0));
      t1.assign(min(t1, reach));
      If(t1.lessThanEqual(t0), () => Continue());
      const len = t1.sub(t0).div(coneSteps).toVar();
      const sum = float(0).toVar();
      Loop({ start: int(0), end: int(coneSteps), type: 'int', condition: '<', name: 'j' }, ({ j }: any) => {
        const p = camera.eye.add(dir.mul(t0.add(len.mul(float(j).add(jitter))))).toVar();
        const q = p.sub(from).toVar();
        const along = dot(q, axis).toVar();
        const off = length(q.sub(axis.mul(along))).div(along.mul(TAN).add(0.05));
        const edge = max(off.oneMinus(), 0).toVar();
        // Hot near the lens, thinning as the beam widens.
        const fall = along.div(BEAM.height).oneMinus().mul(float(1.6).div(along.mul(along).mul(0.35).add(1)).add(0.35));
        sum.addAssign(edge.mul(sqrt(edge)).mul(fall).mul(density(p)).mul(len));
      });
      light.addAssign(spots.colour.element(s).mul(sum).mul(0.5).mul(phase(dv.negate(), 0.25)));
    });

    return vec4(light.mul(strength), exp(thick.mul(-0.012)));
  })();
}

// ── The whole frame ────────────────────────────────────────────────────────

export class Pipeline {
  readonly mirror = new Mirror();
  private scenery = buffer({ depthBuffer: true, samples: 4 });
  private haze = [buffer(), buffer()] as const;
  private image = buffer();
  private camera;
  private keyNodes;
  private spotNodes;
  private strength = uniform(1);
  private punch = uniform(0);
  /** How dark the edges close in, 0 to 1. */
  readonly gloom = uniform(0);
  private hazeTexel = uniform(new THREE.Vector2());
  private passes: { march: THREE.QuadMesh; across: THREE.QuadMesh; down: THREE.QuadMesh; composite: THREE.QuadMesh } | null = null;
  private final: THREE.RenderPipeline;
  private size = new THREE.Vector2(1, 1);
  private hazeScale = 0.5;
  private quality = { steps: 20, coneSteps: 8, heads: SPOTS };
  /** For measuring what each part costs: see stageFx in stage3d.ts. */
  skip = { haze: false, smoothing: false };
  private plain: THREE.RenderPipeline | null = null;
  readonly flash = uniform(new THREE.Color(0));

  constructor(
    private renderer: THREE.WebGPURenderer, private viewer: THREE.PerspectiveCamera, private key: THREE.DirectionalLight,
    private noise: THREE.Data3DTexture, private mood: MoodNodes, private beams: THREE.Object3D[],
  ) {
    this.scenery.depthTexture = new THREE.DepthTexture(1, 1);
    this.camera = { projInverse: uniform(viewer.projectionMatrixInverse), world: uniform(viewer.matrixWorld), eye: uniform(new THREE.Vector3()) };
    this.keyNodes = { matrix: uniform(key.shadow.matrix), toLight: uniform(new THREE.Vector3()) };
    this.spotNodes = {
      // Unused slots sit far below the set, where no line of sight meets them.
      at: uniformArray(Array.from({ length: SPOTS }, () => new THREE.Vector3(0, -9999, 0))),
      dir: uniformArray(Array.from({ length: SPOTS }, () => new THREE.Vector3(0, -1, 0))),
      colour: uniformArray(Array.from({ length: SPOTS }, () => new THREE.Vector3())),
    };
    this.final = new THREE.RenderPipeline(renderer, this.finish());
    this.final.outputColorTransform = false;
  }

  /** The shadow map only exists once something has been drawn, so this waits for the first frame. */
  private build() {
    const depth = this.scenery.depthTexture!;
    const depthAt = (at: any) => getViewPosition(at, texture(depth, at).r, this.camera.projInverse).z.negate();

    // Smooths the march's grain without letting light bleed across the edges of things.
    const smooth = (source: THREE.Texture, axis: any) => quad(Fn(() => {
      const here = depthAt(uv()).toVar();
      const sum = vec4(0).toVar();
      const total = float(0).toVar();
      for (let x = -5; x <= 5; x++) {
        const at = uv().add(axis.mul(x));
        const w = exp(abs(depthAt(at).sub(here)).mul(-0.7)).mul(Math.exp(-x * x * 0.08)).toVar();
        sum.addAssign(texture(source, at).mul(w));
        total.addAssign(w);
      }
      return sum.div(total);
    })());

    const scenery = this.scenery.texture;
    const composite = quad(Fn(() => {
      const at = uv();
      const col = texture(scenery, at).rgb.toVar();
      const here = depthAt(at).toVar();
      // The haze is half size. Take it from the nearby texels at this pixel's own distance, so it
      // doesn't fringe around the edges of things.
      const grid = at.div(this.hazeTexel).sub(0.5);
      const corner = floor(grid);
      const f = grid.sub(corner);
      const haze = vec4(0).toVar();
      const weight = float(0).toVar();
      for (let i = 0; i < 4; i++) {
        const [x, y] = [i % 2, i >> 1];
        const p = corner.add(vec2(x + 0.5, y + 0.5)).mul(this.hazeTexel);
        const w = (x ? f.x : f.x.oneMinus()).mul(y ? f.y : f.y.oneMinus()).div(abs(depthAt(p).sub(here)).mul(0.6).add(0.02)).add(1e-5).toVar();
        haze.addAssign(texture(this.haze[0].texture, p).mul(w));
        weight.addAssign(w);
      }
      haze.divAssign(weight);
      return vec4(col.mul(haze.a).add(haze.rgb), 1);
    })());

    return {
      march: quad(march({
        depth, noise: this.noise, shadow: this.key.shadow.map?.depthTexture ?? null, mood: this.mood, camera: this.camera,
        key: this.keyNodes, spots: this.spotNodes, flash: this.flash, strength: this.strength, ...this.quality,
      })),
      across: smooth(this.haze[0].texture, vec2(this.hazeTexel.x, 0)),
      down: smooth(this.haze[1].texture, vec2(0, this.hazeTexel.y)),
      composite,
    };
  }

  private finish() {
    const grain = fract(sin(dot(uv().mul(913.7).add(fract(this.mood.time)), vec2(12.9898, 78.233))).mul(43758.5453)).sub(0.5);
    return (sharpen(smaa(this.grade()) as any, 0.35) as any).add(vec4(vec3(grain.mul(0.014)), 0));
  }

  private grade() {
    const { punch } = this;
    return Fn(() => {
      const c = uv().sub(0.5);
      const r2 = dot(c, c);
      const at = uv().sub(c.mul(punch).mul(0.035).mul(r2.oneMinus()));
      const shift = c.mul(punch.mul(0.02));
      const shown = (p: any) => renderOutput(texture(this.image.texture, p), THREE.ACESFilmicToneMapping, THREE.SRGBColorSpace);
      const col = vec3(shown(at.add(shift)).r, shown(at).g, shown(at.sub(shift)).b).toVar();
      col.assign(mix(col, col.mul(col).mul(vec3(3).sub(col.mul(2))), 0.18));
      col.mulAssign(smoothstep(mix(float(0.18), float(0.02), this.gloom), mix(float(0.75), float(0.5), this.gloom), r2).mul(mix(float(0.55), float(0.92), this.gloom)).oneMinus());
      return vec4(col.add(punch.mul(punch).mul(0.18)), 1);
    })();
  }

  setSize(width: number, height: number) {
    this.size.set(width, height);
    this.scenery.setSize(width, height);
    this.image.setSize(width, height);
    this.mirror.setSize(width, height);
    // Haze is soft, so a sharper screen doesn't need more of it.
    const fit = Math.min(this.hazeScale, (this.hazeScale * 1600) / width);
    const w = Math.max(1, Math.round(width * fit));
    const h = Math.max(1, Math.round(height * fit));
    for (const target of this.haze) target.setSize(w, h);
    this.hazeTexel.value.set(1 / w, 1 / h);
  }

  /** Colour and brightness of one moving light. */
  setSpot(i: number, r: number, g: number, b: number) {
    this.spotNodes.colour.array[i].set(r, g, b);
  }

  /** How much light the haze gives back. */
  setHaze(strength: number) {
    this.strength.value = strength;
  }

  /** For machines that can't keep up: fewer, larger haze samples and a smaller mirror. */
  cheap = false;
  cheaper() {
    this.cheap = true;
    this.hazeScale = 0.33;
    this.mirror.detail = 0.4;
    this.quality = { steps: 16, coneSteps: 6, heads: HEADS };
    this.setSize(this.size.x, this.size.y);
    this.dropPasses();
  }

  render(scene: THREE.Scene, look: THREE.Vector3, floor: THREE.Object3D[], punch: number, reflect = true) {
    const { renderer, viewer } = this;
    this.punch.value = punch;
    viewer.updateMatrixWorld();
    this.camera.eye.value.setFromMatrixPosition(viewer.matrixWorld);
    this.keyNodes.toLight.value.copy(this.key.position).normalize();
    this.beams.slice(0, SPOTS).forEach((beam, i) => {
      this.spotNodes.at.array[i].copy(beam.position);
      this.spotNodes.dir.array[i].set(0, -1, 0).applyQuaternion(beam.quaternion);
    });

    if (reflect) this.mirror.render(renderer, scene, viewer, look, floor);
    renderer.setRenderTarget(this.scenery);
    renderer.render(scene, viewer);
    this.passes ??= this.build();
    for (const [pass, target] of this.skip.haze ? [] : [
      [this.passes.march, this.haze[0]], [this.passes.across, this.haze[1]], [this.passes.down, this.haze[0]], [this.passes.composite, this.image],
    ] as const) {
      renderer.setRenderTarget(target);
      pass.render(renderer);
    }
    renderer.setRenderTarget(null);
    if (this.skip.smoothing) {
      if (!this.plain) {
        this.plain = new THREE.RenderPipeline(renderer, this.grade());
        this.plain.outputColorTransform = false;
      }
      this.plain.render();
    } else this.final.render();
  }

  private dropPasses() {
    for (const pass of Object.values(this.passes ?? {})) (pass.material as THREE.Material).dispose();
    this.passes = null;
  }

  dispose() {
    this.dropPasses();
    this.mirror.dispose();
    this.scenery.dispose();
    this.image.dispose();
    for (const target of this.haze) target.dispose();
    this.final.dispose();
    this.plain?.dispose();
  }
}
