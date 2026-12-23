// The 3D set behind every screen. One renderer, a few "scenes" the UI can ask
// for. It draws with WebGPU, or WebGL 2 where
// that is missing. Big screens get shadows, reflections and haze; phones get a lighter version.
import * as THREE from 'three/webgpu';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js';
import { FontLoader, type Font } from 'three/examples/jsm/loaders/FontLoader.js';
import { boardKit, createBoard, type Board3D } from './board3d.ts';
import { coinMaterials, createStudio, studioEnvironment } from './set3d.ts';
import { createHud } from './hud3d.ts';
import { createFireworks, createLasers } from './lights3d.ts';
import { meter } from './meter.ts';
import { Pipeline } from './pipeline3d.ts';
import { createSpace } from './space3d.ts';
import { BEAM, coneMaterial, createMood, FLOOR, HEADS, floorMaterial, noiseTexture, surface, skyMaterial, t as tsl } from './shaders.ts';
import { createAliens, rest as restAlien } from './alien3d.ts';
import { createCast } from './cast3d.ts';
import { vary } from './vary.ts';
import { AVATAR_COLORS } from '../shared/types.ts';
import type { Drama, Scene3D, StageApi } from './stage.tsx';

const MOODS = {
  lobby: [0xff2e88, 0x3ad7ff],
  board: [0x7b4dff, 0x3ad7ff],
  speed: [0xc6ff3d, 0x3ad7ff],
  match: [0xff77e1, 0xffc933],
  tense: [0xff2e88, 0x7b4dff],
  reveal: [0xffc933, 0xff2e88],
  win: [0xffc933, 0xff8a3d],
} as const;

function canvasTexture(width: number, height: number, draw: (g: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d')!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

const glowTexture = () =>
  canvasTexture(64, 64, (g) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
  });

const receiptTexture = (seed: number) =>
  canvasTexture(128, 320, (g) => {
    g.fillStyle = '#fff8e7';
    g.fillRect(0, 0, 128, 320);
    g.fillStyle = '#231b38';
    g.font = '700 17px monospace';
    g.textAlign = 'center';
    g.fillText('RECEIPTS', 64, 28);
    g.fillRect(10, 40, 108, 2);
    let n = seed;
    for (let y = 56; y < 250; y += 14) {
      n = (n * 48271) % 2147483647;
      g.globalAlpha = 0.75;
      g.fillRect(12, y, 30 + (n % 50), 5);
      g.fillRect(96, y, 20, 5);
    }
    g.globalAlpha = 1;
    for (let x = 16; x < 112; x += 4) g.fillRect(x, 270, 1 + ((x * seed) % 3), 30);
  });

function labelSprite(text: string) {
  const texture = canvasTexture(512, 112, (g) => {
    g.font = '64px Anton, Impact, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = 10;
    g.strokeStyle = 'rgba(10,6,20,0.9)';
    g.strokeText(text, 256, 58, 490);
    g.fillStyle = '#fff8e7';
    g.fillText(text, 256, 58, 490);
  });
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, alphaTest: 0.2, depthWrite: true }));
  sprite.scale.set(2.3, 0.5, 1);
  sprite.renderOrder = 5;
  return sprite;
}

/** Frees GPU memory for everything under an object. */
function dispose(object: THREE.Object3D) {
  const resting: THREE.Mesh[] = [];
  object.traverse((o) => { if (o.name === 'alien') resting.push(o as THREE.Mesh); });
  resting.forEach(restAlien);
  object.traverse((o) => {
    const mesh = o as THREE.Mesh;
    // Every sprite shares one geometry, and some materials belong to the whole set.
    if (!(o as THREE.Sprite).isSprite) mesh.geometry?.dispose();
    for (const m of [mesh.material].flat().filter(Boolean) as (THREE.MeshStandardMaterial)[]) {
      if (m.userData.shared) continue;
      for (const texture of [m.map, m.bumpMap]) if (texture && !texture.userData.shared) texture.dispose();
      m.dispose();
    }
  });
  object.removeFromParent();
}

/**
 * three.js (0.184) keeps a record of everything it has drawn until the material is disposed. The gold
 * trim and the shadows use the same material all night, so every timer and token ever shown would stay
 * in memory. This lets go of the record when the geometry goes too, and takes it off the lists that
 * long-lived textures, such as the reflections, keep of everything that used them.
 */
function forgetWithGeometry(renderer: THREE.WebGPURenderer) {
  interface BindGroup { bindings: { isSampledTexture?: boolean; texture?: THREE.Texture }[] }
  interface Drawn { geometry: THREE.BufferGeometry; _bindings?: BindGroup[] | null; dispose: () => void }
  interface Insides {
    _objects?: { createRenderObject?: (...args: unknown[]) => Drawn };
    _textures?: { has: (texture: THREE.Texture) => boolean; get: (texture: THREE.Texture) => { bindGroups?: Set<BindGroup> } };
  }
  const { _objects: objects, _textures: textures } = renderer as unknown as Insides;
  const make = objects?.createRenderObject;
  if (!objects || !make) return;
  objects.createRenderObject = function (...args) {
    const drawn = make.apply(this, args);
    const { geometry } = drawn;
    const release = drawn.dispose;
    const forget = () => drawn.dispose();
    drawn.dispose = () => {
      geometry.removeEventListener('dispose', forget);
      drawn.dispose = () => {};
      for (const group of drawn._bindings ?? []) {
        for (const { isSampledTexture, texture } of group.bindings) {
          if (isSampledTexture && texture && textures?.has(texture)) textures.get(texture).bindGroups?.delete(group);
        }
      }
      release.call(drawn);
    };
    geometry.addEventListener('dispose', forget);
    return drawn;
  };
}

const easeOutBack = (t: number) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

/** `props` picks what floats around the set: paper and magnifiers suit Receipts only. */
export async function createStage(canvas: HTMLCanvasElement, high: boolean, props_: 'receipts' | 'classic' = 'receipts', onLost?: () => void): Promise<StageApi> {
  const forceWebGL = (() => { try { return localStorage.getItem('rc:webgl') === '1'; } catch { return false; } })();
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: !high, powerPreference: high ? 'high-performance' : 'low-power', forceWebGL });
  await renderer.init();
  forgetWithGeometry(renderer);
  // The graphics driver can restart or run out of memory, often when a laptop wakes up.
  let broken = false;
  const giveUp = () => {
    if (broken) return;
    broken = true;
    cancelAnimationFrame(raf);
    onLost?.();
  };
  let raf = 0;
  renderer.onDeviceLost = (info) => {
    console.error('Lost the graphics device:', info);
    giveUp();
  };
  // A proper graphics card has room to draw bigger than the screen and shrink it down, which is the
  // sharpest smoothing there is.
  const card = (renderer.backend as unknown as { device?: { adapterInfo?: { vendor?: string } } }).device?.adapterInfo?.vendor ?? '';
  const strong = /nvidia|apple/i.test(card);
  /** The sharpest this ever draws: past about six million pixels nobody can see the difference, only the wait. */
  const sharpest = () => (high
    ? Math.min(2, strong ? Math.max(1.5, devicePixelRatio) : devicePixelRatio, Math.sqrt(6e6 / (innerWidth * innerHeight)))
    : Math.min(devicePixelRatio, 1.25));
  /** Turned down on machines that can't keep up: 1 is as sharp as it gets. */
  let sharpness = 1;
  renderer.setPixelRatio(sharpest());
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.shadowMap.enabled = high;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const noise = noiseTexture();
  const mood = createMood();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(70, 32, 20), skyMaterial(noise, mood));
  scene.add(sky);
  scene.fog = new THREE.FogExp2(0x0b0714, 0.028);
  const environment = high ? studioEnvironment(renderer) : new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04);
  scene.environment = environment.texture;
  scene.environmentIntensity = high ? 0.7 : 0.45;

  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120);
  camera.position.set(0, 2.2, 14);
  const look = new THREE.Vector3(0, 1.4, 0);

  // ── Lights ───────────────────────────────────────────────────────────────
  const sky3 = new THREE.HemisphereLight(0x8f7bff, 0x1a0a22, 0.6);
  scene.add(sky3);
  const key = new THREE.DirectionalLight(0xfff0dd, 1.6);
  key.position.set(4, 9, 8);
  key.castShadow = high;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.03;
  key.shadow.radius = 5;
  key.shadow.autoUpdate = false;
  Object.assign(key.shadow.camera, { left: -10, right: 10, top: 10, bottom: -6 });
  scene.add(key);
  const rimA = new THREE.PointLight(MOODS.lobby[0], 90, 30);
  rimA.position.set(-8, 3, 1);
  const rimB = new THREE.PointLight(MOODS.lobby[1], 90, 30);
  rimB.position.set(8, 4, 0);
  scene.add(rimA, rimB);

  // ── The set: glossy floor, neon rings, light bars ────────────────────────
  const floorGeometry = new THREE.PlaneGeometry(70, 70);
  const down = new THREE.Vector3();
  // Built before the lights are placed, so it is told about the beams as they are made.
  const beams: THREE.Mesh[] = [];
  const pipeline = high ? new Pipeline(renderer, camera, key, noise, mood, beams) : null;
  const { material: floorSurface, nodes: floorNodes } = floorMaterial(mood, pipeline?.mirror ?? null);
  const floor = new THREE.Mesh(floorGeometry, floorSurface);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = FLOOR;
  scene.add(floor);
  const flooring: THREE.Object3D[] = [floor];
  if (high) {
    // The mirror can't receive shadows, so a clear sheet on top of it does.
    const shade = new THREE.Mesh(floorGeometry, new THREE.ShadowMaterial({ opacity: 0.6 }));
    shade.rotation.x = -Math.PI / 2;
    shade.position.y = -2.594;
    shade.receiveShadow = true;
    scene.add(shade);
    flooring.push(shade);
  }

  const neon = (color: number) => new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: 1.7 });
  const neonA = neon(MOODS.lobby[0]);
  const neonB = neon(MOODS.lobby[1]);
  [3.4, 6.2, 9.4].forEach((radius, i) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.025, 8, 120), i % 2 ? neonB : neonA);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -2.57;
    scene.add(ring);
  });

  const bars: THREE.Mesh[] = [];
  const barGeometry = new RoundedBoxGeometry(0.18, 1, 0.18, 2, 0.08);
  for (let i = 0; i < 28; i++) {
    const angle = Math.PI * (0.08 + (0.84 * i) / 27);
    const bar = new THREE.Mesh(barGeometry, i % 2 ? neonA : neonB);
    bar.position.set(-Math.cos(angle) * 17, 0, -Math.sin(angle) * 12 - 2);
    bars.push(bar);
    scene.add(bar);
  }

  // Spotlight beams. Phones draw a cheap glowing cone; on the big screen these only
  // say where each beam points, and the volumetric pass lights the haze inside it.
  const coneGeometry = new THREE.ConeGeometry(BEAM.radius, BEAM.height, 40, 1, true).translate(0, -BEAM.height / 2, 0);
  const lamps: [number, number][] = high ? [[-10, -4], [-5.5, -6], [-1.8, -8], [1.8, -8], [5.5, -6], [10, -4]] : [[-7, -5], [-2.5, -5], [2.5, -5], [7, -5]];
  beams.push(...lamps.map(([x, z], i) => {
    const beam = new THREE.Mesh(coneGeometry, coneMaterial(i % 2 ? mood.b : mood.a));
    beam.position.set(x, high ? 8.75 : 9.5, z);
    if (!high) scene.add(beam);
    return beam;
  }));
  if (high) for (const x of [-11.5, -4.4, -1.5, 1.5, 4.4, 11.5]) {
    const uplight = new THREE.Mesh(coneGeometry, beams[0]!.material);
    uplight.position.set(x, -1.45, x * x > 100 ? -9.5 : -11.6);
    beams.push(uplight);
  }
  // Two of the beams light what they sweep across. Every real light adds its own copy of the lighting
  // maths to every material's shader, and that is most of the loading time, so not all of them do.
  const spots = (high ? [1, 4] : []).map((i) => {
    const light = new THREE.SpotLight(0xffffff, 560, 24, 0.42, 0.8, 1.6);
    light.position.copy(beams[i]!.position);
    scene.add(light, light.target);
    return { i, light };
  });
  const studio = high ? createStudio(beams, [neonA, neonB], mood) : null;
  if (studio) scene.add(studio.group);
  const space = high ? createSpace(noise) : null;
  if (space) scene.add(space.group);

  // ── Atmosphere and floating props ────────────────────────────────────────
  const glow = glowTexture();
  const lasers = high ? createLasers(noise, mood) : null;
  const fireworks = high ? createFireworks(glow) : null;
  if (lasers && fireworks) scene.add(lasers.mesh, fireworks.sprite);
  const dustCount = high ? 420 : 140;
  const dustPositions = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustPositions.set([(Math.random() - 0.5) * 30, Math.random() * 13 - 2.5, (Math.random() - 0.7) * 18], i * 3);
  }
  // WebGPU has no sized points, so each mote is an instance of one sprite.
  const dustMaterial = new THREE.PointsNodeMaterial({ map: glow, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xbba8ff });
  dustMaterial.positionNode = tsl.instancedBufferAttribute(new THREE.InstancedBufferAttribute(dustPositions, 3));
  dustMaterial.sizeNode = tsl.float(0.16);
  dustMaterial.sizeAttenuation = true;
  const dust = new THREE.Sprite(dustMaterial as unknown as THREE.SpriteMaterial) as THREE.Sprite & { count: number };
  dust.count = dustCount;
  dust.frustumCulled = false;
  scene.add(dust);

  // Phones make do with plain versions of the same materials.
  const made3 = (look: THREE.MeshStandardMaterialParameters, how: Parameters<typeof surface>[1]) => (high ? surface(look, how) : new THREE.MeshStandardMaterial(look));
  const gold = made3({ color: 0xffc23d, metalness: 1, roughness: 0.17, envMapIntensity: 1.7, emissive: 0x5a3400, emissiveIntensity: 0.35 }, { scale: 16, bump: 0.03, wear: 0.12 });
  const chrome = made3({ color: 0xdfe6ff, metalness: 1, roughness: 0.1 }, { scale: 20, bump: 0.015, wear: 0.16 });
  gold.userData.shared = chrome.userData.shared = true;
  const aliens = createAliens(mood.time);
  // Moulded plastic, faintly orange-peeled.
  const gloss = (color: number) => made3({ color, roughness: 0.24, metalness: 0.02 }, { scale: 9, bump: 0.03, wear: 0.14 });

  interface Prop {
    object: THREE.Object3D; home: THREE.Vector3; spin: THREE.Vector3; phase: number;
    /** Room it needs to turn any way without touching anything. */
    radius: number;
    /** How far others have nudged it from where it would be. */
    push: THREE.Vector3;
  }
  const props: Prop[] = [];
  /** The farthest any part of it gets from its own centre of rotation. */
  function reachOf(object: THREE.Object3D) {
    const point = new THREE.Vector3();
    let far = 0;
    const [x, y, z] = [object.position.x, object.position.y, object.position.z];
    object.updateMatrixWorld(true);
    object.traverse((o) => {
      const at = (o as THREE.Mesh).geometry?.attributes.position;
      if (!at) return;
      for (let i = 0; i < at.count; i++) {
        point.fromBufferAttribute(at, i).applyMatrix4(o.matrixWorld);
        far = Math.max(far, Math.hypot(point.x - x, point.y - y, point.z - z));
      }
    });
    return far;
  }
  /** Things standing on the set that floating ones go round: a centre, how thick, and how tall. */
  const standing = high ? [
    ...[-1, 1].flatMap((side) => [[8.5, -6.2, 1.35, 2.2], [6.3, -8.1, 1.35, 2.2], [12.6, -5, 0.85, 10], [10.6, -8.5, 0.85, 7]].map(([x, z, thick, top]) => ({ x: side * x!, z: z!, thick: thick!, top: top! }))),
  ] : [];
  /** Player chips, which float too but always get right of way. */
  let chips: { object: THREE.Object3D; radius: number }[] = [];
  const apart = new THREE.Vector3();

  /** Moves everything to where it should be this frame, then eases apart whatever would touch. */
  function floatProps(time: number) {
    const GAP = 0.18;
    for (const p of props) {
      p.push.multiplyScalar(0.985);
      p.object.position.set(p.home.x + Math.sin(time * 0.23 + p.phase) * 0.6, p.home.y + Math.sin(time * 0.6 + p.phase) * 0.5, p.home.z).add(p.push);
    }
    const shove = (p: Prop, by: THREE.Vector3, amount: number) => {
      p.push.addScaledVector(by, amount);
      p.object.position.addScaledVector(by, amount);
    };
    for (let pass = 0; pass < 4; pass++) {
      for (let i = 0; i < props.length; i++) {
        const p = props[i]!;
        const at = p.object.position;
        for (let j = i + 1; j < props.length; j++) {
          const q = props[j]!;
          apart.subVectors(at, q.object.position);
          const gap = apart.length();
          const over = p.radius + q.radius + GAP - gap;
          if (over <= 0) continue;
          if (gap < 0.001) apart.set(0, 1, 0);
          else apart.divideScalar(gap);
          shove(p, apart, over / 2);
          shove(q, apart, -over / 2);
        }
        for (const chip of chips) {
          if (!chip.object.visible) continue;
          apart.subVectors(at, chip.object.position);
          const gap = Math.max(0.001, apart.length());
          const over = p.radius + chip.radius + GAP - gap;
          if (over > 0) shove(p, apart.divideScalar(gap), over);
        }
        for (const o of standing) {
          if (at.y - p.radius > o.top) continue;
          apart.set(at.x - o.x, 0, at.z - o.z);
          const gap = Math.max(0.001, apart.length());
          const over = p.radius + o.thick + GAP - gap;
          if (over > 0) shove(p, apart.divideScalar(gap), over);
        }
        const low = -2.6 + p.radius + GAP - at.y;
        if (low > 0) shove(p, apart.set(0, 1, 0), low);
      }
    }
  }

  const scatter = (object: THREE.Object3D, i: number, total: number) => {
    // Keep them to the sides so they frame the UI instead of hiding behind it.
    const side = i % 2 ? 1 : -1;
    const home = new THREE.Vector3(side * (6 + Math.random() * 6), -1 + (i / total) * 8 + Math.random(), -6 + Math.random() * 6);
    object.position.copy(home);
    object.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    object.traverse((o) => (o.castShadow = high));
    scene.add(object);
    props.push({
      object, home, push: new THREE.Vector3(), radius: reachOf(object), phase: Math.random() * 6,
      spin: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.5),
    });
  };

  const paper = (seed: number) => {
    const geometry = new THREE.PlaneGeometry(0.9, 2.25, 1, 24);
    const p = geometry.attributes.position!;
    for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getY(i) * 2.1) * 0.28);
    geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, made3({ map: receiptTexture(seed), roughness: 0.86, side: THREE.DoubleSide }, { scale: 26, bump: 0.12, wear: 0.12 }));
  };
  // Struck from their own dies, so with a pattern in place of the grain.
  const struck = high ? coinMaterials(new THREE.MeshStandardMaterial({ color: 0xffc23d, metalness: 1, roughness: 0.18, envMapIntensity: 1.7, emissive: 0x5a3400, emissiveIntensity: 0.35 })) : gold;
  const coin = () => {
    const group = new THREE.Group();
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.12, high ? 72 : 36), struck);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.07, high ? 16 : 10, high ? 80 : 40), gold);
    rim.rotation.x = Math.PI / 2;
    group.add(disc, rim);
    return group;
  };
  const magnifier = () => {
    const group = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.11, 16, 48), chrome);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.6, 40), new THREE.MeshStandardMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.25, roughness: 0, side: THREE.DoubleSide }));
    const handle = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.8, 6, 14), gloss(0xff2e88));
    handle.position.y = -1.2;
    group.add(ring, lens, handle);
    return group;
  };
  const extras = [
    ...Array.from({ length: high ? 6 : 3 }, (_, i) => () => paper(i * 977 + 13)),
    ...Array.from({ length: high ? 6 : 3 }, () => coin),
    magnifier,
    () => new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 0), gloss(0x3ad7ff)),
    () => new THREE.Mesh(new THREE.TorusKnotGeometry(0.36, 0.13, 90, 14), gloss(0xc6ff3d)),
    ...(high ? [magnifier, () => new THREE.Mesh(new THREE.OctahedronGeometry(0.6, 0), gloss(0x7b4dff))] : []),
  ];
  const chosen = props_ === 'receipts' ? extras : extras.map((make, i) => (i < (high ? 6 : 3) || make === magnifier ? coin : make));
  chosen.forEach((make, i) => scatter(make(), (i * 7) % chosen.length, chosen.length));

  // ── Bursts: confetti and coins, one instanced mesh each ──────────────────
  function burstSystem(count: number, geometry: THREE.BufferGeometry, material: THREE.Material, colors?: readonly string[]) {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.frustumCulled = false;
    mesh.visible = false;
    const bits = Array.from({ length: count }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3() }));
    if (colors) bits.forEach((_, i) => mesh.setColorAt(i, new THREE.Color(colors[i % colors.length])));
    const dummy = new THREE.Object3D();
    let life = 0;
    scene.add(mesh);
    return {
      fire(originY: number) {
        life = 5;
        mesh.visible = true;
        const way = vary('burst', 4);
        for (const [i, b] of bits.entries()) {
          const side = i % 2 ? 1 : -1;
          const r = Math.random;
          switch (way) {
            // A fountain in the middle; cannons at both sides; a downpour; or a ring thrown outwards.
            case 0: b.p.set((r() - 0.5) * 3, originY + r(), 2 + r() * 2); b.v.set((r() - 0.5) * 11, r() * 9 + 2, (r() - 0.5) * 6); break;
            case 1: b.p.set(side * 9, -2, 3); b.v.set(-side * (5 + r() * 9), 7 + r() * 7, (r() - 0.5) * 5); break;
            case 2: b.p.set((r() - 0.5) * 18, 7 + r() * 5, r() * 4); b.v.set((r() - 0.5) * 2, -r() * 3, (r() - 0.5) * 2); break;
            default: { const a = r() * 6.28; b.p.set(Math.cos(a), originY + 0.5, 2); b.v.set(Math.cos(a) * (7 + r() * 4), Math.sin(a) * (7 + r() * 4) + 2.5, r() * 3); }
          }
          b.w.set(Math.random() * 9, Math.random() * 9, Math.random() * 9);
        }
      },
      stop() {
        mesh.visible = false;
      },
      step(dt: number) {
        if (!mesh.visible) return;
        life -= dt;
        if (life <= 0) return void (mesh.visible = false);
        bits.forEach((b, i) => {
          b.v.y -= 7 * dt;
          b.v.multiplyScalar(1 - 0.9 * dt);
          b.p.addScaledVector(b.v, dt);
          b.r.x += b.w.x * dt;
          b.r.y += b.w.y * dt;
          dummy.position.copy(b.p);
          dummy.rotation.copy(b.r);
          dummy.scale.setScalar(Math.min(1, life));
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
        });
        mesh.instanceMatrix.needsUpdate = true;
      },
    };
  }
  const confetti = burstSystem(high ? 1100 : 220, new THREE.PlaneGeometry(0.11, 0.2), new THREE.MeshStandardMaterial({ roughness: 0.28, metalness: 0.65, side: THREE.DoubleSide }), AVATAR_COLORS);
  const coins = burstSystem(high ? 90 : 40, new THREE.CylinderGeometry(0.17, 0.17, 0.05, 28), new THREE.MeshStandardMaterial({ color: 0xffc23d, metalness: 1, roughness: 0.24, envMapIntensity: 1.7, emissive: 0xd98a00, emissiveIntensity: 0.55 }));

  // ── Foreground: title, player ring, podium ───────────────────────────────
  let front = new THREE.Group();
  scene.add(front);
  let font: Font | null = null;
  let current: Scene3D = { kind: 'ambient', mood: 'lobby' };
  let built = 0;
  let frontKey = '';
  /** When each title or token first appeared, so a rebuild doesn't replay it. */
  const born = new Map<string, number>();
  const ageOf = (key: string) => {
    const now = performance.now() / 1000;
    if (!born.has(key)) born.set(key, now);
    return still ? 100 : now - born.get(key)!;
  };
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  interface Animated { object: THREE.Object3D; update: (t: number, age: number) => void }
  let animated: Animated[] = [];
  let board: Board3D | null = null;
  let leaving: { board: Board3D; picked?: string } | null = null;
  /** The board, kept while the round lasts: making one takes longer than a frame. */
  let kept: { board: Board3D; key: string } | null = null;
  const putAway = (b: Board3D) => (b === kept?.board ? b.group.removeFromParent() : dispose(b.group));
  const seenUsed = new Set<string>();

  const kit = boardKit(mood.time);

  /** Stands the board exactly over the space the page has reserved for it. */
  function placeBoard(columns: Extract<Scene3D, { kind: 'board' }>['columns'], [x, y, w, h]: [number, number, number, number]) {
    const eye = new THREE.PerspectiveCamera(42, camera.aspect, 0.1, 100);
    eye.position.set(0, 2.2, 14);
    eye.lookAt(look);
    eye.updateMatrixWorld();
    const distance = 12;
    const unit = (2 * Math.tan((eye.fov * Math.PI) / 360) * distance) / innerHeight;
    const key = JSON.stringify([columns.map((c) => c.tiles.map((tile) => tile.id)), w, h, innerWidth, innerHeight]);
    const old = kept;
    if (old?.key === key) {
      if (leaving?.board === old.board) leaving = null;
      old.board.again(columns);
    } else {
      kept = { board: createBoard(columns, w * unit * 0.97, h * unit * 0.95, seenUsed, kit), key };
      if (old && leaving?.board !== old.board) dispose(old.board.group);
    }
    const made = kept!.board;
    made.group.position.set((x + w / 2 - innerWidth / 2) * unit, -(y + h / 2 - innerHeight / 2) * unit, -distance).applyMatrix4(eye.matrixWorld);
    made.group.quaternion.copy(eye.quaternion);
    return made;
  }

  // Beaten gold on the front and painted steel round the sides.
  const letterMaterials = [
    made3({ color: 0xffbf45, metalness: 0.95, roughness: 0.22, envMapIntensity: 1.6 }, { scale: 7, bump: 0.025, wear: 0.12 }),
    made3({ color: 0xff2e88, metalness: 0.4, roughness: 0.3, emissive: 0x55082c }, { scale: 9, bump: 0.03, wear: 0.12 }),
  ] as const;
  for (const m of letterMaterials) m.userData.shared = true;
  const silver = made3({ color: 0xbfc7e8, metalness: 0.95, roughness: 0.26 }, { scale: [1.5, 26, 26], bump: 0.05, wear: 0.24 });
  const bronze = made3({ color: 0xd8854a, metalness: 0.95, roughness: 0.28 }, { scale: [1.5, 26, 26], bump: 0.05, wear: 0.24 });
  silver.userData.shared = bronze.userData.shared = true;

  /** The way something makes its entrance, kept for as long as it is on. */
  const ways = new Map<string, number>();
  function entrance(key: string, n: number) {
    if (!born.has(key)) {
      ageOf(key);
      ways.set(key, vary(key.split(':')[0]!, n));
    }
    return ways.get(key)!;
  }

  function viewSize(z: number) {
    const height = 2 * Math.tan((42 * Math.PI) / 360) * (14 - z);
    return { width: height * camera.aspect, height };
  }

  function title(text: string, y: number, maxHeight: number) {
    const group = new THREE.Group();
    if (!font) return group;
    const [face, side] = letterMaterials;
    const letters: { mesh: THREE.Mesh; x: number; i: number }[] = [];
    const way = entrance(`title:${text}`, 5);
    let x = 0;
    [...text].forEach((char, i) => {
      if (char === ' ') return void (x += 0.55);
      const geometry = new TextGeometry(char, { font: font!, size: 2, depth: 0.6, curveSegments: high ? 8 : 4, bevelEnabled: true, bevelThickness: 0.09, bevelSize: 0.045, bevelSegments: high ? 4 : 1 });
      geometry.computeBoundingBox();
      const box = geometry.boundingBox!;
      const width = box.max.x - box.min.x;
      geometry.translate(-box.min.x - width / 2, -1, -0.3);
      const mesh = new THREE.Mesh(geometry, [face, side]);
      mesh.castShadow = high;
      letters.push({ mesh, x: x + width / 2, i });
      x += width + 0.16;
      group.add(mesh);
    });
    const scale = Math.min((viewSize(0).width * 0.82) / x, maxHeight / 2.4);
    group.scale.setScalar(scale);
    group.position.y = y;
    for (const l of letters) {
      l.mesh.position.x = l.x - x / 2;
      animated.push({
        object: l.mesh,
        update: (t) => {
          const k = clamp01(ageOf(`title:${text}`) * 1.6 - l.i * 0.07);
          const off = 1 - easeOutBack(k);
          const side = l.i % 2 ? 1 : -1;
          // Rain from above; rise from the floor; fly in from both wings; roll over the back; or burst out of nowhere.
          l.mesh.position.x = l.x - x / 2 + [0, 0, side * 16, 0, 0][way]! * off;
          l.mesh.position.y = [7, -8, 0, 5, 0][way]! * off + Math.sin(t * 1.6 + l.i * 0.55) * 0.07;
          l.mesh.position.z = [0, 0, 0, -14, 9][way]! * off;
          l.mesh.rotation.x = (1 - k) * [0, 0, 0, -6.3, 0][way]!;
          l.mesh.rotation.z = (1 - k) * [0, 0, side * 3.1, 0, side * 1.5][way]!;
          l.mesh.rotation.y = (1 - k) * [4, 2, 0, 0, 0][way]! + Math.sin(t * 0.8 + l.i * 0.3) * 0.13;
          l.mesh.visible = k > 0;
        },
      });
    }
    return group;
  }

  /** A player in person. Their name goes underneath, or over their head where they stand on something. */
  function token(player: { name: string; color: number; face: number }, radius: number, above = false) {
    const group = new THREE.Group();
    const spinner = new THREE.Group();
    const alien = aliens.make(player, radius, high);
    spinner.add(alien.group);
    group.add(spinner);
    if (player.name) {
      const label = labelSprite(player.name);
      label.position.y = above ? radius * 1.28 + 0.1 : -radius - 0.32;
      label.scale.multiplyScalar(Math.min(1.2, radius / 0.7));
      group.add(label);
    }
    return { group, spinner, sleep: alien.sleep, nerve: alien.nerve };
  }

  function buildFront() {
    // Comes off first, so that clearing the stage doesn't throw it out.
    if (board) putAway(board);
    board = null;
    dispose(front);
    front = new THREE.Group();
    scene.add(front);
    animated = [];
    chips = [];
    built = performance.now() / 1000;
    const s = current;
    const view = viewSize(0);

    if (s.kind === 'board') {
      board = placeBoard(s.columns, s.rect);
      front.add(board.group);
      animated.push({ object: board.group, update: (t) => board?.update(t, ageOf('board')) });
    } else if (s.kind === 'title') {
      front.add(title(s.title, s.y ?? 2.4, view.height * (s.size ?? 0.3)));
    } else if (s.kind === 'ring') {
      if (s.title) front.add(title(s.title, 4.6, view.height * 0.17));
      // On a big screen they stand on the floor instead: see cast3d.ts.
      const n = high ? 0 : s.players.length;
      // Off centre, to leave room for the join card on the left.
      const centre = view.width * 0.11;
      const radius = Math.min(view.width * 0.32, 7.5);
      s.players.slice(0, n).forEach((p, i) => {
        const t = token(p, n > 12 ? 0.6 : 0.82);
        front.add(t.group);
        // Counts the name underneath as part of it.
        chips.push({ object: t.group, radius: n > 12 ? 0.95 : 1.2 });
        animated.push({
          object: t.group,
          update: (time) => {
            const angle = (i / Math.max(1, n)) * Math.PI * 2 + time * 0.12;
            const k = clamp01(ageOf(`token:${p.name}`) * 2);
            t.group.position.set(centre + Math.sin(angle) * radius, 1.55 + Math.sin(time * 1.8 + i) * 0.12 - Math.cos(angle) * 1.25, Math.cos(angle) * 2);
            t.group.scale.setScalar(easeOutBack(k) || 0.001);
            t.spinner.rotation.y = Math.sin(time * 1.3 + i * 0.7) * 0.45;
            // Every so often somebody hops.
            t.spinner.position.y = Math.max(0, Math.sin(time * 5 + i)) * (Math.sin(time * 0.6 + i * 2.4) > 0.75 ? 0.3 : 0);
          },
        });
      });
    } else if (s.kind === 'hero') {
      // Whoever buzzed in, front and centre above the clue.
      const t = token(s.player, 1.15);
      front.add(t.group);
      animated.push({
        object: t.group,
        update: (time) => {
          const k = easeOutBack(clamp01(ageOf(`hero:${s.player.name}`) * 2.2));
          t.group.position.set(0, 4.3 + Math.sin(time * 2) * 0.12, 0);
          t.group.scale.setScalar(k || 0.001);
          t.spinner.rotation.y = (1 - k) * 9 + Math.sin(time * 1.5) * 0.4;
        },
      });
    } else if (s.kind === 'podium') {
      const spots = [
        { x: 0, h: 2.6 },
        { x: -2.7, h: 1.7 },
        { x: 2.7, h: 1.1 },
      ];
      const fit = Math.min(1, view.width / 9);
      const way = entrance('podium:', 3);
      front.scale.setScalar(fit);
      front.position.y = 1.25;
      const shown = s.shown ?? 3;
      s.players.slice(0, 3).forEach((p, i) => {
        // Third place first.
        if (Math.min(3, s.players.length) - i > shown) return;
        const spot = spots[i]!;
        const entered = `place ${i}`;
        ageOf(entered);
        const block = new THREE.Mesh(
          new RoundedBoxGeometry(2.4, spot.h, 1.8, 4, 0.14),
          [gold, silver, bronze][i]!,
        );
        block.castShadow = block.receiveShadow = true;
        const number = title(String(i + 1), 0, 0.9);
        number.position.z = 1;
        const t = token(p, i === 0 ? 1.15 : 0.98, true);
        const stand = (i === 0 ? 1.15 : 0.98) * 0.86;
        front.add(block, number, t.group);
        animated.push({
          object: block,
          update: (time) => {
            const age = ageOf(entered);
            const k = easeOutBack(clamp01(age * 1.4));
            block.position.set(spot.x, -2.6 - spot.h / 2 + spot.h * k, 0);
            number.position.set(spot.x, -2.6 + spot.h * (k - 0.5), 1.02);
            number.visible = k > 0.6;
            // Riding the block up; dropping out of the sky; or spinning up out of it.
            const land = clamp01((age - 0.35) * 1.5);
            const jump = Math.abs(Math.sin(time * (i === 0 ? 4.4 : 2.6) + i)) * (i === 0 ? 0.42 : 0.1) * land;
            t.group.position.set(spot.x, -2.6 + spot.h * k + stand + jump + (way === 1 ? (1 - land) ** 2 * 11 : 0), 0);
            t.group.scale.setScalar(way === 2 ? Math.max(0.001, easeOutBack(land)) : 1);
            t.spinner.rotation.y = (way === 2 ? (1 - land) * 12 : 0) + Math.sin(time * (i === 0 ? 2.2 : 1) + i) * 0.55;
          },
        });
      });
    }
  }

  // The players themselves, on big screens.
  const cast = high ? createCast({ scene, make: (p, radius) => aliens.make(p, radius, true), label: labelSprite, dispose, still }) : null;

  /** Where the camera swoops in from when a new scene starts, relative to its resting place. */
  const SWOOP: Record<Scene3D['kind'], [number, number, number][]> = {
    title: [[-4.5, 2.6, 5], [6, -1, 3], [0, 6, 2], [0, -1.5, 9]], ring: [[5, 2.4, 4], [-6, 3, 3], [0, 5, 6]],
    board: [[0, 1.4, 3.5], [3, 0.4, 3], [-3, 0.4, 3], [0, 3.5, 1]], hero: [[2.2, -1.2, 3], [-2.2, -1.2, 3]],
    podium: [[-6, -1.2, 2.5], [6, 0, 3], [0, 6, 4]], ambient: [[1.6, 0.6, 1.8], [-1.6, 0.6, 1.8], [0, 1.6, 2], [0, -0.8, 2.6]],
  };
  let swoop = SWOOP.ambient[0]!;
  /** Which way round this scene's flight goes. */
  let bank = 1;
  let arrived = performance.now() / 1000;
  const rest = camera.position.clone();

  /**
   * The camera's flight: how far round the stage it is (radians), how high, and how near. The sound
   * comes from the speakers on the set, so flying past them can be heard as well as seen.
   */
  const flight = { round: 0, high: 0, near: 0 };
  const gaze = look.clone();
  function fly(dt: number, t: number) {
    const age = performance.now() / 1000 - arrived;
    let round = 0;
    let up = 0;
    let near = 0;
    switch (current.kind) {
      case 'ring':
        round = Math.sin(t * 0.23) * 0.62;
        up = Math.sin(t * 0.17) * 1.3 + 0.9;
        // Not so close that the players would come through the interface, which hangs in front of the camera.
        near = Math.sin(t * 0.31) - 0.8;
        break;
      // One long pass across the front of the stage.
      case 'title':
        round = (-0.7 + Math.min(1, age / 7) * 1.25) * bank;
        up = 1.4 - Math.min(1, age / 7) * 2.2;
        near = 1.5;
        break;
      case 'podium':
        round = Math.sin(age * 0.36 - 0.9) * 0.58 * bank;
        up = Math.sin(age * 0.29) * 1.5 + 0.5;
        // Always far enough back that the podium stands behind everything on screen.
        near = Math.sin(age * 0.22) * 0.9 - 1.9;
        break;
      // The board stands in the set, not with the camera, so it has to stay square on.
      case 'board': break;
      default: {
        const wide = current.mood === 'reveal' || current.mood === 'win' ? 0.45 : 0.22;
        round = Math.sin(t * 0.27) * wide;
        up = Math.sin(t * 0.21) * wide * 2;
        near = Math.sin(t * 0.19) * wide * 3;
      }
    }
    const ease = 1 - Math.exp(-dt * 1.1);
    flight.round += (round - flight.round) * ease;
    flight.high += (up - flight.high) * ease;
    flight.near += (near - flight.near) * ease;
    const distance = rest.z - flight.near;
    camera.position.set(rest.x + Math.sin(flight.round) * distance, Math.max(-1.4, rest.y + flight.high), Math.cos(flight.round) * distance);
    // Looks a little past the middle on the way round, which swings the speakers across.
    gaze.set(look.x + Math.sin(flight.round) * 2.4, look.y + flight.high * 0.12, look.z);
    // Pushing in, it drifts down towards whoever is in the light.
    if (lit.push > 0.01) gaze.lerp(aimAt.copy(spotAt).setY(spotAt.y + 1.9), lit.push * lit.focus * 0.45);
  }

  /** Full on for the big moments, and barely there while people have something to read. */
  function laserLevel() {
    switch (current.kind) {
      case 'title': case 'podium': return 1;
      case 'ring': return 0.6;
      case 'board': return 0.15;
      default: return { reveal: 0.8, win: 0.8, speed: 0.5, tense: 0.4, lobby: 0.4, board: 0.2, match: 0.2 }[current.mood];
    }
  }

  function setScene(next: Scene3D) {
    if (board && next.kind !== 'board') {
      // Let the old board play itself off while the next thing arrives.
      if (leaving) putAway(leaving.board);
      leaving = { board, picked: next.kind === 'ambient' ? next.picked : undefined };
      scene.attach(board.group);
      board = null;
    }
    if (next.kind !== current.kind || ('title' in next && 'title' in current && next.title !== current.title)) born.clear();
    if (next.kind !== current.kind) {
      arrived = performance.now() / 1000;
      swoop = SWOOP[next.kind][vary(`swoop ${next.kind}`, SWOOP[next.kind].length)]!;
      bank = vary('bank', 2) ? 1 : -1;
    }
    current = next;
    const [a, b] = MOODS[next.mood];
    moodNow.a.set(a);
    moodNow.b.set(b);
    studio?.quiet(next.kind === 'board');
    rimA.color.set(a);
    rimB.color.set(b);
    neonA.emissive.set(a);
    neonB.emissive.set(b);
    for (const { i, light } of spots) light.color.set(i % 2 ? b : a);
    // Keep the haze from washing out the board.
    pipeline?.setHaze(next.kind === 'board' ? 0.55 : 1);
    const { mood: _mood, ...shape } = next;
    const key = JSON.stringify(shape);
    if (key === frontKey) return;
    frontKey = key;
    buildFront();
  }

  // ── Loop ─────────────────────────────────────────────────────────────────
  const hud = high ? createHud({ scene, camera, look, canvas, gold, still, token, dispose, shake: () => { shake = Math.max(shake, 0.35); } }) : null;
  let solid = false;

  const pointer = { x: 0, y: 0 };
  const onPointer = (e: PointerEvent) => {
    pointer.x = e.clientX / innerWidth - 0.5;
    pointer.y = e.clientY / innerHeight - 0.5;
  };
  addEventListener('pointermove', onPointer, { passive: true });

  function setPixels() {
    const [w, h] = [innerWidth, innerHeight];
    renderer.setPixelRatio(sharpest() * sharpness);
    renderer.setSize(w, h, false);
    pipeline?.setSize(Math.round(w * renderer.getPixelRatio()), Math.round(h * renderer.getPixelRatio()));
  }
  function resize() {
    setPixels();
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    hud?.resize();
    buildFront();
  }
  addEventListener('resize', resize);
  resize();

  new FontLoader().load('/fonts/Anton.typeface.json', (loaded) => {
    font = loaded;
    hud?.setFont(loaded);
    buildFront();
    warmUp();
  });

  /** Puts everything a show will need in front of the camera at once, behind the loading screen: the first
   * time the graphics card meets a new material it stops to think, and this is the time for it. */
  let warm: THREE.Group | null = null;
  function warmUp() {
    if (!hud) return;
    warm = hud.samples();
    const tiles = [{ title: ' ', tiles: [{ id: 'warm', value: 0, used: false }, { id: 'warm too', value: 0, used: true }] }];
    const sample = createBoard(tiles, 1, 1, new Set(['warm too']), kit);
    sample.update(0, 9);
    const player = aliens.make({ color: 0, face: 0 }, 0.5, true);
    const letters = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), [...letterMaterials, silver, bronze, letterMaterials[0], letterMaterials[1]]);
    letters.castShadow = true;
    const blocks = [silver, bronze, gold].map((m) => { const b = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), m); b.castShadow = b.receiveShadow = true; return b; });
    warm.add(sample.group, player.group, letters, ...blocks, labelSprite('.'));
    warm.position.set(0, 1.4, 6);
    warm.scale.setScalar(0.3);
    scene.add(warm);
    confetti.fire(1);
    coins.fire(1);
    fireworks?.show(1);
  }

  // ── Drama: the house lights, two follow spots and the camera's push ────────
  let drama: Drama = { dim: 0 };
  const lit = { dim: 0, focus: 0, push: 0 };
  const spotAt = new THREE.Vector3(0, FLOOR + 0.7, 2);
  const aimAt = new THREE.Vector3();
  const aimed = new THREE.Quaternion();
  const FOV = camera.fov;
  const moodNow = { a: new THREE.Color(MOODS.lobby[0]), b: new THREE.Color(MOODS.lobby[1]) };
  function light(dt: number, t: number) {
    const wantFocus = drama.focus && cast?.find(drama.focus, aimAt) ? 1 : 0;
    // Lights snap off and creep back up; the push is slow all the way, and never quite stops.
    lit.dim += (drama.dim - lit.dim) * (1 - Math.exp(-dt * (drama.dim > lit.dim ? 5 : 2.2)));
    lit.focus += (wantFocus - lit.focus) * (1 - Math.exp(-dt * 4));
    lit.push += ((drama.push ?? 0) - lit.push) * (1 - Math.exp(-dt * ((drama.push ?? 0) > lit.push ? 0.55 : 2.4)));
    if (wantFocus) spotAt.lerp(aimAt, 1 - Math.exp(-dt * 5));
    const throb = drama.pulse && !still ? 0.5 + 0.5 * Math.cos(t * Math.PI * 2) : 0;
    const up = 1 - Math.min(1, lit.dim + (drama.pulse ? (1 - throb) * 0.4 : 0));
    sky3.intensity = 0.6 * (0.12 + 0.88 * up);
    key.intensity = 1.6 * (0.1 + 0.9 * up);
    rimA.intensity = rimB.intensity = 90 * (0.25 + 0.75 * up);
    scene.environmentIntensity = (high ? 0.7 : 0.45) * (0.3 + 0.7 * up);
    studio?.dim(1 - up);
    const glow = 0.3 + 0.7 * up;
    (mood.a.value as THREE.Color).copy(moodNow.a).multiplyScalar(glow);
    (mood.b.value as THREE.Color).copy(moodNow.b).multiplyScalar(glow);
    neonA.emissiveIntensity = neonB.emissiveIntensity = 1.7 * glow;
    if (pipeline) pipeline.gloom.value = Math.max(lit.dim * 0.85, throb * 0.5);
    const fov = FOV - (still ? 0 : lit.push * 9);
    if (Math.abs(fov - camera.fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  let shake = 0;
  let punch = 0;
  // Settles on the best picture this machine can draw smoothly, by watching how long frames take.
  const adapt = (() => { try { return localStorage.getItem('rc:quality') !== 'max'; } catch { return true; } })();
  const made = performance.now();
  /** Frames between redraws of the reflections, and of the shadows. They take turns. */
  let every = 2;
  let tick = 0;
  const facing = new THREE.Vector3();
  /** Settles once the set is built and being drawn smoothly, so nobody watches it assemble. */
  let show: (() => void) | null = null;
  const ready = new Promise<void>((done) => { show = done; });
  let smooth = 0;
  const recent: number[] = [];
  let judgeFrom = Infinity;
  let level = 0;
  /** What the last turn down was, and the frame time before it, to see whether it helped. */
  let trial: { before: number; undo: () => void } | null = null;
  let useless = 0;
  function keepSmooth(frameSeconds: number, now: number) {
    // A hidden page, or one that has just been given something new to compile, says nothing about the machine.
    if (now < judgeFrom || document.hidden || frameSeconds > 0.25 || useless > 1 || level > 9) return void (recent.length = 0);
    recent.push(frameSeconds * 1000);
    if (recent.length < 45) return;
    const typical = recent.sort((x, y) => x - y)[recent.length >> 1]!;
    recent.length = 0;
    if (trial && typical > trial.before * 0.95) {
      // Drawing less didn't make it faster, so something else is setting the pace: a 30 Hz television,
      // say. Put it back.
      trial.undo();
      trial = null;
      useless++;
      judgeFrom = now + 1500;
      return;
    }
    trial = null;
    if (typical < 19) return;
    level++;
    judgeFrom = now + 700;
    if (sharpness > (strong ? 0.62 : 0.7)) {
      const was = sharpness;
      trial = { before: typical, undo: () => { sharpness = was; setPixels(); } };
      sharpness = Math.max(strong ? 0.62 : 0.7, sharpness * Math.max(0.75, Math.min(0.92, Math.sqrt(17 / typical))));
      setPixels();
    } else if (typical < 24) level = 99; // Smooth enough: the rest costs more than it gives.
    else if (every < 4) every = 4;
    else if (!pipeline?.cheap) {
      pipeline?.cheaper();
      judgeFrom = now + 3000;
    } else {
      floorNodes.mirror.value = 0;
      pipeline.mirror.enabled = false;
      level = 99;
    }
  }
  // With ?stats in the address: what it has settled on, and switches for measuring what everything costs.
  const off = { shadows: false, fireworks: true };
  if (import.meta.env?.DEV || new URLSearchParams(location.search).has('stats')) Object.assign(window, {
    stageStats: () => ({ card, pixels: `${canvas.width}x${canvas.height}`, sharpness: +sharpness.toFixed(2), level, every, useless }),
    stageSet: (s: number, e: number) => { sharpness = s; every = e; judgeFrom = Infinity; setPixels(); },
    stageButtons: () => hud?.buttons(),
    /** Each true leaves something out. */
    stageFx: (cut: Record<string, boolean>) => {
      judgeFrom = Infinity;
      if (!pipeline) return;
      pipeline.mirror.enabled = !cut.reflections;
      floorNodes.mirror.value = cut.reflections ? 0 : 1;
      pipeline.skip.haze = !!cut.haze;
      pipeline.skip.smoothing = !!cut.smoothing;
      off.shadows = !!cut.shadows;
      off.fireworks = !!cut.fireworks;
      cutOut.lasers = !!cut.lasers;
      if (space) space.group.visible = !cut.planets;
      cast?.show(!cut.players);
      hud?.show(!cut.interface);
    },
  });
  const cutOut = { lasers: false };
  let last = performance.now();
  let frame = 0;
  let failures = 0;
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    try {
      draw(now);
      failures = 0;
    } catch (err) {
      if (++failures === 1) console.error('Could not draw the set:', err);
      // Not a passing hiccup. The interface is part of the picture, so nobody could see it.
      if (failures > 30) giveUp();
    }
  };
  const draw = (now: number) => {
    // Phones run at half rate to save battery.
    if (!high && ++frame % 2) return;
    const raw = (now - last) / 1000;
    const dt = Math.min(0.05, raw);
    last = now;
    if (high && adapt) keepSmooth(raw, now);
    if (show) {
      smooth = font && raw < 0.08 ? smooth + 1 : 0;
      if (smooth > 12 || now - made > 9000) {
        confetti.stop();
        coins.stop();
        if (warm) dispose(warm);
        warm = null;
        show();
        show = null;
        judgeFrom = now + 1200;
        // Start the entrance over, now that there is someone to see it.
        arrived = now / 1000;
        born.clear();
      }
    }
    const t = still ? 0 : now / 1000;
    const age = still ? 100 : now / 1000 - built;

    for (const p of props) {
      if (!still) {
        p.object.rotation.x += p.spin.x * dt;
        p.object.rotation.y += p.spin.y * dt;
        p.object.rotation.z += p.spin.z * dt;
      }
    }
    meter.read?.();
    mood.bass.value = meter.bass;
    light(dt, t);
    bars.forEach((bar, i) => {
      bar.scale.y = 2.5 + Math.sin(t * 1.4 + i * 0.55) * 1.4 + meter.bass * 1.6;
      bar.position.y = -2.6 + bar.scale.y / 2;
    });
    beams.forEach((beam, i) => {
      if (i >= HEADS) {
        // Standing lights: point up, fan out, and swing wider with the music.
        const out = Math.sign(beam.position.x) * 0.22;
        beam.rotation.z = Math.PI + out + Math.sin(t * 0.7 + i * 0.9) * (0.3 + meter.mid * 0.2);
        beam.rotation.x = Math.sin(t * 0.5 + i * 1.3) * 0.22;
        const lit = 0.3 + meter.bass * 1.5 + punch * 2;
        const at = t * 0.06 + i * 0.13;
        pipeline?.setSpot(i, ...([0, 0.33, 0.67] as const).map((o) => (0.5 + 0.5 * Math.cos((at + o) * Math.PI * 2)) * lit) as [number, number, number]);
        return;
      }
      beam.rotation.z = Math.sin(t * 0.45 + i * 1.7) * 0.42;
      beam.rotation.x = Math.sin(t * 0.31 + i) * 0.16 - 0.08;
      const colour = (i % 2 ? mood.b : mood.a).value as THREE.Color;
      const beat = 1 + meter.bass * 0.7 + punch * 1.5;
      const real = spots.find((spot) => spot.i === i)?.light;
      if (real) {
        // These two double as follow spots: they leave their dance, turn white and find their mark.
        aimed.setFromUnitVectors(down.set(0, -1, 0), aimAt.copy(spotAt).sub(beam.position).normalize());
        beam.quaternion.slerp(aimed, lit.focus);
        const white = lit.focus * 0.8;
        const power = 1 + lit.focus * 0.9;
        pipeline?.setSpot(i, (colour.r + (1 - colour.r) * white) * beat * power, (colour.g + (0.95 - colour.g) * white) * beat * power, (colour.b + (0.86 - colour.b) * white) * beat * power);
        real.intensity = 560 * beat * power;
        real.angle = 0.42 - lit.focus * 0.24;
      } else pipeline?.setSpot(i, colour.r * beat, colour.g * beat, colour.b * beat);
      down.set(0, -1, 0).applyQuaternion(beam.quaternion);
      real?.target.position.copy(beam.position).addScaledVector(down, 10);
      const landing = (beam.position.y + 2.6) / -down.y;
      floorNodes.pools.array[i]!.set(beam.position.x + down.x * landing, beam.position.z + down.z * landing);
    });
    studio?.update();
    if (pipeline && lasers && fireworks && !still) {
      lasers.update(dt, cutOut.lasers ? 0 : laserLevel(), punch);
      if (cutOut.lasers) lasers.mesh.visible = false;
      fireworks.update(dt);
      pipeline.flash.value.copy(fireworks.flash);
    }
    if (!still) space?.update(dt);
    mood.time.value = t;
    dust.rotation.y = Math.sin(t * 0.05) * 0.25;
    for (const a of animated) a.update(t, age);
    // After the chips have moved, so it goes by where they are now.
    floatProps(t);
    cast?.update(dt);
    hud?.update(t, dt);
    confetti.step(dt);
    coins.step(dt);
    if (leaving && !leaving.board.leave(Math.min(raw, 0.25), leaving.picked, camera)) {
      putAway(leaving.board);
      leaving = null;
    }

    shake *= 1 - 5 * dt;
    // Hold steadier in front of the board, which has to stay inside its frame.
    const sway = solid || current.kind === 'board' ? 0.18 : 1;
    rest.x += ((pointer.x * 1.6 + Math.sin(t * 0.17) * 0.35) * sway - rest.x) * 0.04;
    rest.y += (2.2 - pointer.y * sway - rest.y) * 0.04;
    if (high && !still) fly(dt, t);
    else camera.position.copy(rest);
    if (high && !still) {
      const away = (1 - clamp01((now / 1000 - arrived) / 2.4)) ** 3;
      const [x, y, z] = swoop;
      camera.position.x += x * away;
      camera.position.y += y * away;
      camera.position.z += z * away;
    }
    camera.position.x += (Math.random() - 0.5) * shake;
    camera.position.y += (Math.random() - 0.5) * shake;
    camera.lookAt(gaze);
    hud?.follow(dt);
    if (high) {
      camera.getWorldDirection(facing);
      meter.listen?.(camera.position, facing);
    }
    punch *= Math.exp(-4 * dt);
    // Both are soft, and a frame old is too new to notice. Never on the same frame, so none takes longer than the rest.
    tick++;
    key.shadow.needsUpdate = !off.shadows && (tick < 4 || tick % every === 0);
    // While measuring, there is always a firework in the sky.
    if (!off.fireworks && tick % 40 === 0) fireworks?.show(1);
    if (pipeline) pipeline.render(scene, gaze, flooring, punch, tick < 4 || tick % every === every >> 1);
    else renderer.render(scene, camera);
  };
  raf = requestAnimationFrame(loop);

  return {
    set: setScene,
    /** Stands a page's interface on the set. Returns whether this stage can. */
    ui(root) {
      hud?.attach(root);
      solid = !!hud && !!root;
      return solid;
    },
    burst: (kind, amount = 6) => {
      if (kind === 'fireworks') return still ? undefined : fireworks?.show(amount);
      (kind === 'coins' ? coins : confetti).fire(1);
    },
    drama(next) { drama = next; },
    cast(actors, [from, to]) {
      // The line they stand along, as wide as the picture is at that depth.
      const { width } = viewSize(1.7);
      cast?.set(actors, [(from - 0.5) * width + 0.6, (to - 0.5) * width - 0.6]);
    },
    ready,
    shake: () => {
      if (still) return;
      shake = 0.7;
      punch = 1;
    },
    destroy() {
      cancelAnimationFrame(raf);
      removeEventListener('resize', resize);
      removeEventListener('pointermove', onPointer);
      hud?.dispose();
      cast?.dispose();
      if (kept) dispose(kept.board.group);
      dispose(scene);
      aliens.dispose();
      kit.dispose();
      for (const m of [gold, chrome, ...letterMaterials, silver, bronze]) m.dispose();
      pipeline?.dispose();
      noise.dispose();
      environment.dispose();
      renderer.dispose();
    },
  };
}
