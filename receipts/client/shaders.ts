// The set's own materials, in three.js's node shading language: it compiles to WGSL on WebGPU and
// to GLSL on browsers that fall back to WebGL 2.
import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';

// The published types can't follow swizzles and mixed arithmetic through long shaders.
export const t = TSL as any;
const { Fn, vec2, vec3, float, uniform, texture, texture3D, uv, mix, smoothstep, sin, cos, abs, length, max, pow, exp, fract, floor, step, normalize, dot, fwidth, positionWorld, positionLocal, normalView, positionViewDirection, cameraPosition } = t;

/** Shared by everything on the set: the two mood colours and the clock. */
export function createMood() {
  return { a: uniform(new THREE.Color()), b: uniform(new THREE.Color()), time: uniform(0), bass: uniform(0) };
}
export type MoodNodes = ReturnType<typeof createMood>;

/** Tileable 3D noise, sampled by the haze and the sky instead of computing it per pixel. */
export function noiseTexture(size = 32) {
  const data = new Uint8Array(size ** 3);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 256;
  const map = new THREE.Data3DTexture(data, size, size, size);
  map.format = THREE.RedFormat;
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.wrapS = map.wrapT = map.wrapR = THREE.RepeatWrapping;
  map.unpackAlignment = 1;
  map.needsUpdate = true;
  return map;
}

/**
 * The fine detail of real surfaces, as a block of tileable material: which way each speck of the surface
 * leans in rgb, and how high it stands in alpha. One look-up gives a material its grain, from any side.
 */
let grain: THREE.Data3DTexture | null = null;
function grainTexture() {
  if (grain) return grain;
  const size = 48;
  const height = new Float32Array(size ** 3);
  const at = (x: number, y: number, z: number) => ((x + size) % size) + size * (((y + size) % size) + size * ((z + size) % size));
  // Two sizes of lumps: smoothed noise, and the raw specks on top.
  const rough = Float32Array.from(height, () => Math.random());
  for (let z = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let soft = 0;
    for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) soft += rough[at(x + a, y + b, z + c)]!;
    height[at(x, y, z)] = (soft / 27 - 0.5) * 2.6 + (rough[at(x, y, z)]! - 0.5) * 0.35;
  }
  const data = new Uint8Array(size ** 3 * 4);
  for (let z = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = at(x, y, z);
    const g = [height[at(x + 1, y, z)]! - height[at(x - 1, y, z)]!, height[at(x, y + 1, z)]! - height[at(x, y - 1, z)]!, height[at(x, y, z + 1)]! - height[at(x, y, z - 1)]!];
    for (let n = 0; n < 3; n++) data[i * 4 + n] = Math.max(0, Math.min(255, 127.5 + g[n]! * 160));
    data[i * 4 + 3] = Math.max(0, Math.min(255, 127.5 + height[i]! * 200));
  }
  grain = new THREE.Data3DTexture(data, size, size, size);
  grain.format = THREE.RGBAFormat;
  // WebGPU can't shrink a block for the distance, so the grain fades out there instead: see finish().
  grain.minFilter = grain.magFilter = THREE.LinearFilter;
  grain.wrapS = grain.wrapT = grain.wrapR = THREE.RepeatWrapping;
  grain.needsUpdate = true;
  return grain;
}

export interface Finish {
  /** How many times the grain repeats per unit. Three numbers stretch it, as brushing does. */
  scale: number | [number, number, number];
  /** How deep it is. */
  bump: number;
  /** How unevenly it shines: worn, smudged and handled things vary a lot. */
  wear: number;
  /** Ties the grain to the room, for things drawn many times over at different sizes. */
  world?: boolean;
}

/** Gives a physically based material a real surface: grain that catches the light, and uneven shine. */
export function finish<T extends THREE.MeshStandardNodeMaterial>(material: T, { scale, bump, wear, world = false }: Finish, roughness: any = float(material.roughness)): T {
  const by = Array.isArray(scale) ? vec3(...scale) : float(scale);
  const place = world ? positionWorld : t.positionGeometry;
  const speck = t.varying(place.mul(by));
  const sample = texture3D(grainTexture(), speck.div(8));
  // Broad patches of wear as well as the fine grain.
  const patch = texture3D(grainTexture(), speck.div(61)).a;
  // Too far off to make out, it would only shimmer.
  const near = smoothstep(0.9, 0.25, length(fwidth(speck)));
  if (bump) {
    const lean = sample.xyz.mul(2).sub(1).mul(bump).mul(near);
    const inView = world ? t.cameraViewMatrix.mul(t.vec4(lean, 0)).xyz : t.modelNormalMatrix.mul(lean);
    material.normalNode = normalize(t.normalView.sub(inView));
  }
  material.roughnessNode = roughness.add(patch.sub(0.5).mul(wear * 1.6)).add(sample.a.sub(0.5).mul(wear * 0.5).mul(near)).clamp(0.04, 1);
  return material;
}

/** A physically based material with a real surface. */
export const surface = (look: THREE.MeshStandardMaterialParameters, how: Finish) => finish(new THREE.MeshStandardNodeMaterial(look), how);

/** The spotlight cones. Apex at the origin, pointing down. */
export const BEAM = { height: 15, radius: 2.7 };
export const FLOOR = -2.6;
/** Moving heads on the truss, then the uplights standing behind the stage. */
export const HEADS = 6;
export const SPOTS = 12;

export function coneMaterial(color: { value: unknown }) {
  const edge = pow(abs(dot(normalView, positionViewDirection)), 2);
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false });
  material.colorNode = color as any;
  material.opacityNode = edge.mul(uv().y).mul(uv().y).mul(0.2);
  return material;
}

export interface FloorNodes { pools: { array: THREE.Vector2[] }; mirror: { value: number } }

/** Polished stage floor: reflections, an LED grid, and rings of light rolling outwards. */
export function floorMaterial(mood: MoodNodes, reflection: { blurs: THREE.Texture[]; matrix: THREE.Matrix4 } | null) {
  const pools = t.uniformArray(Array.from({ length: HEADS }, () => new THREE.Vector2(999, 999)));
  const mirror = uniform(1);
  // Black polished stone. The mirror image and the lines of light are added on top of what the lamps do to it.
  const material = surface({ color: 0x07060d, roughness: 0.3, metalness: 0.05, fog: false, envMapIntensity: 0.12 }, { scale: 1.1, bump: reflection ? 0.05 : 0, wear: 0.16, world: true });
  material.emissiveNode = Fn(() => {
    const p = positionWorld.xz;
    const r = length(p);
    const base = vec3(0.006, 0.003, 0.016).toVar();
    if (reflection) {
      const clip = uniform(reflection.matrix).mul(positionWorld.toVec4 ? positionWorld.toVec4() : t.vec4(positionWorld, 1));
      // Not perfectly flat, so reflections waver a touch.
      const ripple = texture3D(grainTexture(), positionWorld.mul(0.09)).xy.sub(0.5).mul(0.006);
      const at = clip.xy.div(clip.w).mul(vec2(0.5, -0.5)).add(0.5).add(ripple);
      const [near, middle, far] = reflection.blurs.map((b) => texture(b, at).rgb);
      // Polished stone: clearest at the front of the stage, softer with distance.
      const soft = smoothstep(5, 24, r).mul(1.7);
      const image = mix(mix(near, middle, soft.clamp(0, 1)), far, soft.sub(1).clamp(0, 1));
      const worn = texture3D(grainTexture(), positionWorld.mul(0.035)).a.sub(0.5).mul(0.35).add(1);
      const fresnel = pow(float(1).sub(abs(normalize(cameraPosition.sub(positionWorld)).y)), 3).mul(0.6).add(0.42).mul(worn);
      base.addAssign(image.mul(fresnel).mul(mirror));
    }
    const fade = exp(r.mul(-0.11));
    const hue = mix(mood.a, mood.b, sin(r.mul(0.35).sub(mood.time.mul(0.5))).mul(0.5).add(0.5));
    const line = (x: any) => {
      const d = abs(fract(x.sub(0.5)).sub(0.5));
      return float(1).sub(smoothstep(0, fwidth(x).mul(1.5).add(0.008), d));
    };
    const grid = max(line(p.x.div(1.6)), line(p.y.div(1.6)));
    const wave = pow(sin(r.mul(1.15).sub(mood.time.mul(2.2))).mul(0.5).add(0.5), 14);
    base.addAssign(hue.mul(grid.mul(wave.mul(0.55).add(0.05)).add(wave.mul(0.025))).mul(fade));
    // Pools of light where the beams land.
    for (let i = 0; i < HEADS; i++) {
      const c = p.sub(pools.element(i));
      base.addAssign((i % 2 ? mood.b : mood.a).mul(exp(dot(c, c).mul(-0.4))).mul(0.16));
    }
    return mix(base, vec3(0.003, 0.002, 0.008), smoothstep(19, 27, r));
  })();
  return { material, nodes: { pools, mirror } as unknown as FloorNodes };
}

/** Pin-sharp stars in a few sizes and colours. `d` is the direction being looked in. */
const stars = (d: any, time: any) => {
  let sum = vec3(0);
  for (const [scale, chance, size] of [[70, 0.93, 0.11], [130, 0.95, 0.15]] as const) {
    const p = d.mul(scale);
    const cell = p.floor();
    const rnd = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))).mul(43758.5453));
    const hue = fract(rnd.mul(91.7));
    const spot = smoothstep(size, 0, length(fract(p).sub(0.5)));
    const twinkle = sin(time.mul(hue.mul(2).add(0.6)).add(rnd.mul(400))).mul(0.25).add(0.75);
    sum = sum.add(mix(vec3(0.65, 0.78, 1), vec3(1, 0.82, 0.62), hue).mul(spot).mul(smoothstep(chance, 1, rnd).mul(1.5).add(rnd.greaterThan(chance).select(0.35, 0))).mul(twinkle));
  }
  return sum;
};

/** A slow nebula with a few twinkling stars behind everything. */
export function skyMaterial(noise: THREE.Data3DTexture, mood: MoodNodes) {
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
  const fbm = (p: any) => [0.5, 0.25, 0.125, 0.0625].reduce((sum, a, i) => sum.add(texture3D(noise, p.mul(2.1 ** i)).r.mul(a)), float(0));
  material.colorNode = Fn(() => {
    const d = normalize(positionLocal);
    const p = d.mul(0.16).add(vec3(mood.time.mul(0.0025), 0, mood.time.mul(0.0015)));
    const warp = fbm(p.mul(1.7)).toVar();
    const a = smoothstep(0.42, 0.78, fbm(p.add(warp.mul(0.12))));
    const b = smoothstep(0.45, 0.8, fbm(p.mul(1.3).sub(warp.mul(0.1)).add(0.5)));
    const horizon = exp(abs(d.y.sub(0.02)).mul(-4));
    return vec3(0.0035, 0.0018, 0.011)
      .add(mood.a.mul(a).mul(a).mul(0.2)).add(mood.b.mul(b).mul(b).mul(0.17)).add(vec3(0.16, 0.05, 0.3).mul(a.mul(b)))
      .add(mix(mood.a, mood.b, warp).mul(horizon).mul(0.045))
      .add(stars(d, mood.time));
  })();
  return material;
}

/** The studio's LED wall. */
export function screenMaterial(mood: MoodNodes, level: { value: number }) {
  // Lamps behind black plastic that catches a little of the room.
  const material = surface({ color: 0x050507, roughness: 0.42, metalness: 0, side: THREE.BackSide, fog: false, envMapIntensity: 0.25 }, { scale: 2, bump: 0, wear: 0.15, world: true });
  material.emissiveNode = Fn(() => {
    // Real LED walls are a grid of lamps: draw the picture once per lamp.
    const at = uv();
    const grid = vec2(300, 78);
    const cell = floor(at.mul(grid)).add(0.5).div(grid);
    const p = cell.sub(0.5).mul(vec2(3.9, 1));
    const r = length(p.mul(vec2(0.55, 1)));
    const angle = t.atan(p.y, p.x.mul(0.55));
    const rays = pow(sin(angle.mul(14).add(mood.time.mul(0.25))).mul(0.5).add(0.5), 3).mul(smoothstep(0.05, 0.9, r));
    const rings = pow(sin(r.mul(22).sub(mood.time.mul(1.1))).mul(0.5).add(0.5), 10).mul(mood.bass.mul(1.8).add(1));
    const drift = sin(p.x.mul(2.2).add(mood.time.mul(0.3))).mul(0.5).add(0.5);
    const col = mix(mood.a, mood.b, drift).mul(rays.mul(0.13).add(rings.mul(0.12)).add(0.05));
    const lamp = fract(at.mul(grid)).sub(0.5);
    const dots = float(1).sub(smoothstep(0.25, 0.5, length(lamp)));
    // Far away the lamps blend together; fade the mask out before it shimmers.
    const detail = float(1).sub(smoothstep(0.3, 0.8, max(fwidth(at.x.mul(grid.x)), fwidth(at.y.mul(grid.y)))));
    const seam = max(step(0.992, fract(at.x.mul(12))), step(0.985, fract(at.y.mul(3))));
    return col.mul(mix(0.55, dots, detail)).mul(level).mul(float(1).sub(seam.mul(0.6)));
  })();
  return material;
}

export interface FaceMaterial { material: THREE.MeshStandardNodeMaterial; words: { value: THREE.Texture } }

/**
 * The lit glass faces of the game board: a gradient, moving foil and a neon bevel, under real glass. All
 * the tiles share it. Each carries where its words are on the sheet in `cell`, and in `face` whether
 * it is a heading, a number of its own and how wide it is; how brightly it flashes is set on the tile.
 */
export function faceMaterial(time: any, sheet: THREE.Texture): FaceMaterial {
  const cell = t.varying(t.attribute('cell', 'vec4'));
  const face = t.varying(t.attribute('face', 'vec3'));
  const flash = uniform(0).onObjectUpdate(({ object }: any) => object.userData.flash ?? 0);
  const words = texture(sheet);
  const [header, seed, aspect] = [face.x, face.y, face.z];
  const q = uv().sub(0.5).mul(vec2(aspect, 1));
  const half = vec2(aspect.div(2).sub(0.1), 0.4);
  const d = length(max(abs(q).sub(half), 0)).sub(0.07);
  const material = finish(new THREE.MeshStandardNodeMaterial({ metalness: 0.1, fog: false, envMapIntensity: 0.6 }), { scale: 2.5, bump: 0.02, wear: 0.1 }, float(0.16));
  material.maskNode = d.lessThan(0.012);
  const low = mix(vec3(0.006, 0.012, 0.11), vec3(0.12, 0.012, 0.2), header);
  const high = mix(vec3(0.028, 0.09, 0.52), vec3(0.22, 0.07, 0.72), header);
  material.colorNode = mix(low, high, uv().y).mul(0.5);
  material.emissiveNode = Fn(() => {
    const at = uv();
    const col = mix(low, high, smoothstep(0, 1, at.y)).add(high.mul(0.7).mul(exp(dot(q, q).mul(-4)))).toVar();
    col.mulAssign(sin(at.y.mul(160)).mul(0.07).add(0.93));
    const facing = pow(float(1).sub(abs(dot(normalView, positionViewDirection))), 2);
    const sweep = fract(time.mul(0.16).add(seed)).mul(4).sub(1.5);
    const band = exp(pow(abs(at.x.add(at.y.mul(0.45)).sub(sweep).mul(6)), 2).negate());
    const foil = cos(vec3(0, 0.33, 0.67).add(at.x.mul(0.6)).add(time.mul(0.05)).mul(6.2831)).mul(0.5).add(0.5);
    col.addAssign(foil.mul(0.08).add(0.07).mul(band).add(foil.mul(facing).mul(0.18)));
    const neon = mix(vec3(0.05, 0.6, 1), vec3(1, 0.1, 0.45), sin(time.mul(0.9).add(seed.mul(6)).add(at.x.mul(2))).mul(0.5).add(0.5));
    col.assign(mix(col, neon.mul(1.5), smoothstep(-0.035, -0.004, d).mul(0.85)));
    const ink = words.sample(cell.xy.add(at.mul(cell.zw)));
    col.assign(mix(col, ink.rgb.mul(band.mul(0.12).add(1)), ink.a));
    return col.add(flash.mul(vec3(1.6, 1.2, 0.5))).mul(0.92);
  })();
  return { material, words: words as unknown as { value: THREE.Texture } };
}
