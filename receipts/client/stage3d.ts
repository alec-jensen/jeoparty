// The 3D set behind every screen. One renderer, a few "scenes" the UI can ask
// for. Big screens get bloom and shadows; phones get a lighter version.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js';
import { FontLoader, type Font } from 'three/examples/jsm/loaders/FontLoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { createBoard, type Board3D } from './board3d.ts';
import { coinMaterials, createStudio, studioEnvironment } from './set3d.ts';
import { BEAM, floorShader, gradeShader, hazeComposite, hazeMaterial, noiseTexture, skyMaterial } from './shaders.ts';
import { AVATAR_COLORS, AVATAR_FACES } from '../shared/types.ts';
import type { Scene3D, StageApi } from './stage.tsx';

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

const tokenTexture = (color: number, face: number) =>
  canvasTexture(256, 256, (g) => {
    const base = AVATAR_COLORS[color]!;
    const r = g.createRadialGradient(96, 80, 10, 128, 128, 180);
    r.addColorStop(0, '#ffffff');
    r.addColorStop(0.25, base);
    r.addColorStop(1, base);
    g.fillStyle = r;
    g.fillRect(0, 0, 256, 256);
    g.font = '150px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(AVATAR_FACES[face]!, 128, 140);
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
  object.traverse((o) => {
    const mesh = o as THREE.Mesh;
    mesh.geometry?.dispose();
    for (const m of [mesh.material].flat().filter(Boolean) as (THREE.MeshStandardMaterial)[]) {
      m.map?.dispose();
      m.bumpMap?.dispose();
      m.dispose();
    }
  });
  object.removeFromParent();
}

const easeOutBack = (t: number) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

/** `props` picks what floats around the set: paper and magnifiers suit Receipts only. */
export function createStage(canvas: HTMLCanvasElement, high: boolean, props_: 'receipts' | 'classic' = 'receipts'): StageApi {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: high ? 'high-performance' : 'low-power' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, high ? 1.75 : 1.25));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.shadowMap.enabled = high;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const noise = noiseTexture();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(70, 32, 20), skyMaterial(noise));
  scene.add(sky);
  scene.fog = new THREE.FogExp2(0x0b0714, 0.028);
  const environment = high ? studioEnvironment(renderer) : new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04);
  scene.environment = environment.texture;
  scene.environmentIntensity = high ? 0.7 : 0.45;

  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120);
  camera.position.set(0, 2.2, 14);
  const look = new THREE.Vector3(0, 1.4, 0);

  // ── Lights ───────────────────────────────────────────────────────────────
  scene.add(new THREE.HemisphereLight(0x8f7bff, 0x1a0a22, 0.6));
  const key = new THREE.DirectionalLight(0xfff0dd, 1.6);
  key.position.set(4, 9, 8);
  key.castShadow = high;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.03;
  key.shadow.radius = 5;
  Object.assign(key.shadow.camera, { left: -10, right: 10, top: 10, bottom: -6 });
  scene.add(key);
  const rimA = new THREE.PointLight(MOODS.lobby[0], 90, 30);
  rimA.position.set(-8, 3, 1);
  const rimB = new THREE.PointLight(MOODS.lobby[1], 90, 30);
  rimB.position.set(8, 4, 0);
  scene.add(rimA, rimB);

  // ── The set: glossy floor, neon rings, light bars ────────────────────────
  const floorGeometry = new THREE.PlaneGeometry(70, 70);
  let floor: THREE.Mesh;
  if (high) {
    floor = new Reflector(floorGeometry, {
      shader: floorShader, clipBias: 0.003, multisample: 0,
      textureWidth: Math.round(innerWidth * 0.55), textureHeight: Math.round(innerHeight * 0.55),
    });
  } else {
    floor = new THREE.Mesh(floorGeometry, new THREE.ShaderMaterial({ ...floorShader, uniforms: THREE.UniformsUtils.clone(floorShader.uniforms) }));
    const u = (floor.material as THREE.ShaderMaterial).uniforms;
    u.mirror!.value = 0;
    // No reflection here, but the shader still declares these.
    u.textureMatrix!.value = new THREE.Matrix4();
    u.color!.value = new THREE.Color();
  }
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -2.6;
  scene.add(floor);
  if (high) {
    // The mirror can't receive shadows, so a clear sheet on top of it does.
    const shade = new THREE.Mesh(floorGeometry, new THREE.ShadowMaterial({ opacity: 0.6 }));
    shade.rotation.x = -Math.PI / 2;
    shade.position.y = -2.594;
    shade.receiveShadow = true;
    scene.add(shade);
  }
  const floorUniforms = (floor.material as THREE.ShaderMaterial).uniforms;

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

  // Spotlight beams. The big screen marches them through smoke in their own
  // half-resolution buffer; phones draw a cheap glowing cone.
  const haze = new THREE.Scene();
  const coneMaterial = (color: number) =>
    new THREE.ShaderMaterial({
      uniforms: { color: { value: new THREE.Color(color) } },
      vertexShader: `varying float h; varying vec3 n; varying vec3 v;
        void main(){ h = uv.y; n = normalize(normalMatrix*normal); vec4 p = modelViewMatrix*vec4(position,1.0); v = -normalize(p.xyz); gl_Position = projectionMatrix*p; }`,
      fragmentShader: `uniform vec3 color; varying float h; varying vec3 n; varying vec3 v;
        void main(){ float edge = pow(abs(dot(n,v)), 2.0); gl_FragColor = vec4(color, edge * h * h * 0.2); }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    });
  const coneGeometry = new THREE.ConeGeometry(BEAM.radius, BEAM.height, 40, 1, true).translate(0, -BEAM.height / 2, 0);
  const lamps: [number, number][] = high ? [[-10, -4], [-5.5, -6], [-1.8, -8], [1.8, -8], [5.5, -6], [10, -4]] : [[-7, -5], [-2.5, -5], [2.5, -5], [7, -5]];
  const beams = lamps.map(([x, z], i) => {
    const color = i % 2 ? MOODS.lobby[1] : MOODS.lobby[0];
    const material = high ? hazeMaterial(noise, color) : coneMaterial(color);
    const beam = new THREE.Mesh(coneGeometry, material);
    beam.position.set(x, high ? 8.75 : 9.5, z);
    (high ? haze : scene).add(beam);
    return beam;
  });
  const studio = high ? createStudio(beams, [neonA, neonB]) : null;
  if (studio) scene.add(studio.group);

  // ── Atmosphere and floating props ────────────────────────────────────────
  const glow = glowTexture();
  const dustCount = high ? 420 : 140;
  const dustPositions = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustPositions.set([(Math.random() - 0.5) * 30, Math.random() * 13 - 2.5, (Math.random() - 0.7) * 18], i * 3);
  }
  const dustGeometry = new THREE.BufferGeometry();
  dustGeometry.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const dust = new THREE.Points(
    dustGeometry,
    new THREE.PointsMaterial({ map: glow, size: 0.16, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xbba8ff }),
  );
  scene.add(dust);

  const gold = new THREE.MeshPhysicalMaterial({ color: 0xffc933, metalness: 1, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.15 });
  const chrome = new THREE.MeshPhysicalMaterial({ color: 0xdfe6ff, metalness: 1, roughness: 0.12 });
  const gloss = (color: number) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.2, metalness: 0.15, clearcoat: 1 });

  interface Prop { object: THREE.Object3D; home: THREE.Vector3; spin: THREE.Vector3; phase: number }
  const props: Prop[] = [];
  const scatter = (object: THREE.Object3D, i: number, total: number) => {
    // Keep them to the sides so they frame the UI instead of hiding behind it.
    const side = i % 2 ? 1 : -1;
    const home = new THREE.Vector3(side * (6 + Math.random() * 6), -1 + (i / total) * 8 + Math.random(), -6 + Math.random() * 6);
    object.position.copy(home);
    object.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    object.traverse((o) => (o.castShadow = high));
    scene.add(object);
    props.push({
      object, home, phase: Math.random() * 6,
      spin: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.5),
    });
  };

  const paper = (seed: number) => {
    const geometry = new THREE.PlaneGeometry(0.9, 2.25, 1, 24);
    const p = geometry.attributes.position!;
    for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getY(i) * 2.1) * 0.28);
    geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map: receiptTexture(seed), roughness: 0.85, side: THREE.DoubleSide }));
  };
  const struck = high ? coinMaterials(gold) : gold;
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
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.6, 40), new THREE.MeshPhysicalMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.25, roughness: 0, side: THREE.DoubleSide }));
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
        for (const b of bits) {
          b.p.set((Math.random() - 0.5) * 3, originY + Math.random(), 2 + Math.random() * 2);
          b.v.set((Math.random() - 0.5) * 11, Math.random() * 9 + 2, (Math.random() - 0.5) * 6);
          b.w.set(Math.random() * 9, Math.random() * 9, Math.random() * 9);
        }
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
  const confetti = burstSystem(high ? 1100 : 220, new THREE.PlaneGeometry(0.11, 0.2), new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.3, side: THREE.DoubleSide }), AVATAR_COLORS);
  const coins = burstSystem(high ? 90 : 40, new THREE.CylinderGeometry(0.17, 0.17, 0.05, 20), gold);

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
  const seenUsed = new Set<string>();

  /** Stands the board exactly over the space the page has reserved for it. */
  function placeBoard(columns: Extract<Scene3D, { kind: 'board' }>['columns'], [x, y, w, h]: [number, number, number, number]) {
    const eye = new THREE.PerspectiveCamera(camera.fov, camera.aspect, 0.1, 100);
    eye.position.set(0, 2.2, 14);
    eye.lookAt(look);
    eye.updateMatrixWorld();
    const distance = 12;
    const unit = (2 * Math.tan((eye.fov * Math.PI) / 360) * distance) / innerHeight;
    const made = createBoard(columns, w * unit * 0.97, h * unit * 0.95, seenUsed);
    made.group.position.set((x + w / 2 - innerWidth / 2) * unit, -(y + h / 2 - innerHeight / 2) * unit, -distance).applyMatrix4(eye.matrixWorld);
    made.group.quaternion.copy(eye.quaternion);
    return made;
  }

  function viewSize(z: number) {
    const height = 2 * Math.tan((camera.fov * Math.PI) / 360) * (14 - z);
    return { width: height * camera.aspect, height };
  }

  function title(text: string, y: number, maxHeight: number) {
    const group = new THREE.Group();
    if (!font) return group;
    const face = new THREE.MeshPhysicalMaterial({ color: 0xf0c264, metalness: 0.35, roughness: 0.5, clearcoat: 0.2, envMapIntensity: 0.6 });
    const side = new THREE.MeshPhysicalMaterial({ color: 0xff2e88, metalness: 0.55, roughness: 0.28, clearcoat: 1, emissive: 0x55082c });
    const letters: { mesh: THREE.Mesh; x: number; i: number }[] = [];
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
          l.mesh.position.y = (1 - easeOutBack(k)) * 7 + Math.sin(t * 1.6 + l.i * 0.55) * 0.07;
          l.mesh.position.z = 0;
          l.mesh.rotation.y = (1 - k) * 4 + Math.sin(t * 0.8 + l.i * 0.3) * 0.13;
          l.mesh.visible = k > 0;
        },
      });
    }
    return group;
  }

  function token(player: { name: string; color: number; face: number }, radius: number) {
    const group = new THREE.Group();
    const spinner = new THREE.Group();
    const color = new THREE.Color(AVATAR_COLORS[player.color]);
    const edge = new THREE.MeshPhysicalMaterial({ color, metalness: 0.6, roughness: 0.22, clearcoat: 1 });
    const faceMaterial = new THREE.MeshStandardMaterial({ map: tokenTexture(player.color, player.face), roughness: 0.35, emissive: 0x222222 });
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, radius * 0.3, high ? 96 : 48), [edge, faceMaterial, faceMaterial]);
    disc.rotation.set(Math.PI / 2, Math.PI / 2, 0);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(radius, radius * 0.09, high ? 20 : 12, high ? 96 : 48), gold);
    rim.position.z = radius * 0.15;
    disc.castShadow = rim.castShadow = high;
    spinner.add(disc, rim);
    const label = labelSprite(player.name);
    label.position.y = -radius - 0.32;
    label.scale.multiplyScalar(Math.min(1, radius / 0.6));
    group.add(spinner, label);
    return { group, spinner };
  }

  function buildFront() {
    board = null;
    dispose(front);
    front = new THREE.Group();
    scene.add(front);
    animated = [];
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
      const n = s.players.length;
      // Off centre, to leave room for the join card on the left.
      const centre = view.width * 0.11;
      const radius = Math.min(view.width * 0.32, 7.5);
      s.players.forEach((p, i) => {
        const t = token(p, n > 12 ? 0.48 : 0.62);
        front.add(t.group);
        animated.push({
          object: t.group,
          update: (time) => {
            const angle = (i / Math.max(1, n)) * Math.PI * 2 + time * 0.12;
            const k = clamp01(ageOf(`token:${p.name}`) * 2);
            t.group.position.set(centre + Math.sin(angle) * radius, 1.3 + Math.sin(time * 1.8 + i) * 0.12 - Math.cos(angle) * 1.5, Math.cos(angle) * 2);
            t.group.scale.setScalar(easeOutBack(k) || 0.001);
            t.spinner.rotation.y = Math.sin(time * 1.3 + i * 0.7) * 0.45;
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
        { x: 0, h: 2.6, delay: 1.6 },
        { x: -2.7, h: 1.7, delay: 0.9 },
        { x: 2.7, h: 1.1, delay: 0.2 },
      ];
      const fit = Math.min(1, view.width / 9);
      front.scale.setScalar(fit);
      front.position.y = 1.25;
      s.players.slice(0, 3).forEach((p, i) => {
        const spot = spots[i]!;
        const block = new THREE.Mesh(
          new RoundedBoxGeometry(2.4, spot.h, 1.8, 4, 0.14),
          i === 0 ? gold : new THREE.MeshPhysicalMaterial({ color: i === 1 ? 0xbfc7e8 : 0xd8854a, metalness: 0.9, roughness: 0.25, clearcoat: 1 }),
        );
        block.castShadow = block.receiveShadow = true;
        const number = title(String(i + 1), 0, 0.9);
        number.position.z = 1;
        const t = token(p, 0.85);
        front.add(block, number, t.group);
        animated.push({
          object: block,
          update: (time, age) => {
            const k = easeOutBack(clamp01((age - spot.delay) * 1.4));
            block.position.set(spot.x, -2.6 - spot.h / 2 + spot.h * k, 0);
            number.position.set(spot.x, -2.6 + spot.h * (k - 0.5), 1.02);
            number.visible = k > 0.6;
            t.group.position.set(spot.x, -2.6 + spot.h * k + 1.45 + Math.sin(time * 2 + i) * 0.1, 0);
            t.group.visible = age > spot.delay;
            t.spinner.rotation.y = i === 0 ? time * 1.4 : Math.sin(time + i) * 0.5;
          },
        });
      });
    }
  }

  /** Where the camera swoops in from when a new scene starts, relative to its resting place. */
  const SWOOP: Record<Scene3D['kind'], [number, number, number]> = {
    title: [-4.5, 2.6, 5], ring: [5, 2.4, 4], board: [0, 1.4, 3.5], hero: [2.2, -1.2, 3], podium: [-6, -1.2, 2.5], ambient: [1.6, 0.6, 1.8],
  };
  let arrived = performance.now() / 1000;
  const rest = camera.position.clone();

  function setScene(next: Scene3D) {
    if (board && next.kind !== 'board') {
      // Let the old board play itself off while the next thing arrives.
      if (leaving) dispose(leaving.board.group);
      leaving = { board, picked: next.kind === 'ambient' ? next.picked : undefined };
      scene.attach(board.group);
      board = null;
    }
    if (next.kind !== current.kind || ('title' in next && 'title' in current && next.title !== current.title)) born.clear();
    if (next.kind !== current.kind) arrived = performance.now() / 1000;
    current = next;
    const [a, b] = MOODS[next.mood];
    for (const u of [floorUniforms, (sky.material as THREE.ShaderMaterial).uniforms]) {
      u.colorA!.value.set(a);
      u.colorB!.value.set(b);
    }
    studio?.colors(a, b, next.kind === 'board');
    rimA.color.set(a);
    rimB.color.set(b);
    neonA.emissive.set(a);
    neonB.emissive.set(b);
    beams.forEach((beam, i) => {
      const u = (beam.material as THREE.ShaderMaterial).uniforms;
      u.color!.value.set(i % 2 ? b : a);
      // Keep the smoke from washing out the board.
      if (u.strength) u.strength.value = next.kind === 'board' ? 0.55 : 1;
    });
    const { mood: _mood, ...shape } = next;
    const key = JSON.stringify(shape);
    if (key === frontKey) return;
    frontKey = key;
    buildFront();
  }

  // ── Loop ─────────────────────────────────────────────────────────────────
  let composer: EffectComposer | null = null;
  let grade: ShaderPass | null = null;
  let composite: ShaderPass | null = null;
  const hazeTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  if (high) {
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(1, 1) });
    composer = new EffectComposer(renderer, target);
    composer.addPass(new RenderPass(scene, camera));
    composite = new ShaderPass(hazeComposite);
    composer.addPass(composite);
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.05, 0.25, 1.6));
    composer.addPass(new OutputPass());
    grade = new ShaderPass(gradeShader);
    composer.addPass(grade);
  }

  const pointer = { x: 0, y: 0 };
  const onPointer = (e: PointerEvent) => {
    pointer.x = e.clientX / innerWidth - 0.5;
    pointer.y = e.clientY / innerHeight - 0.5;
  };
  addEventListener('pointermove', onPointer, { passive: true });

  function resize() {
    const w = innerWidth;
    const h = innerHeight;
    renderer.setSize(w, h, false);
    composer?.setSize(w, h);
    if (composite) {
      const hw = Math.max(1, Math.round((w * renderer.getPixelRatio()) / 2));
      const hh = Math.max(1, Math.round((h * renderer.getPixelRatio()) / 2));
      hazeTarget.setSize(hw, hh);
      composite.uniforms.tHaze!.value = hazeTarget.texture;
      composite.uniforms.texel!.value.set(1 / hw, 1 / hh);
    }
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    buildFront();
  }
  addEventListener('resize', resize);
  resize();

  new FontLoader().load('/fonts/Anton.typeface.json', (loaded) => {
    font = loaded;
    buildFront();
  });

  let shake = 0;
  let punch = 0;
  // Step the quality down on machines that can't hold the frame rate.
  const adapt = (() => { try { return localStorage.getItem('rc:quality') !== 'max'; } catch { return true; } })();
  let slow = 0;
  let level = 0;
  function keepSmooth(frameSeconds: number) {
    if (level > 2 || document.hidden || frameSeconds > 1) return;
    // Under 27, not 32: a TV running at 30 Hz isn't a slow computer.
    slow = Math.max(0, slow + (frameSeconds > 1 / 27 ? frameSeconds : -frameSeconds));
    if (slow < 3) return;
    slow = 0;
    if (++level === 1) {
      renderer.setPixelRatio(1);
      composer?.setPixelRatio(1);
      resize();
    } else if (level === 2) {
      if (composite) composite.uniforms.focus!.value = 0;
      key.shadow.autoUpdate = false;
    } else {
      floorUniforms.mirror!.value = 0;
      floor.onBeforeRender = () => {};
    }
  }
  let last = performance.now();
  let frame = 0;
  let raf = 0;
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    // Phones run at half rate to save battery.
    if (!high && ++frame % 2) return;
    const raw = (now - last) / 1000;
    const dt = Math.min(0.05, raw);
    last = now;
    if (high && adapt) keepSmooth(raw);
    const t = still ? 0 : now / 1000;
    const age = still ? 100 : now / 1000 - built;

    for (const p of props) {
      p.object.position.y = p.home.y + Math.sin(t * 0.6 + p.phase) * 0.5;
      p.object.position.x = p.home.x + Math.sin(t * 0.23 + p.phase) * 0.6;
      if (!still) {
        p.object.rotation.x += p.spin.x * dt;
        p.object.rotation.y += p.spin.y * dt;
        p.object.rotation.z += p.spin.z * dt;
      }
    }
    bars.forEach((bar, i) => {
      bar.scale.y = 2.5 + Math.sin(t * 1.4 + i * 0.55) * 1.4;
      bar.position.y = -2.6 + bar.scale.y / 2;
    });
    beams.forEach((beam, i) => {
      beam.rotation.z = Math.sin(t * 0.45 + i * 1.7) * 0.42;
      beam.rotation.x = Math.sin(t * 0.31 + i) * 0.16 - 0.08;
      const u = (beam.material as THREE.ShaderMaterial).uniforms;
      if (u.time) u.time.value = t;
    });
    studio?.update(t);
    floorUniforms.time!.value = t;
    (sky.material as THREE.ShaderMaterial).uniforms.time!.value = t;
    dust.rotation.y = Math.sin(t * 0.05) * 0.25;
    for (const a of animated) a.update(t, age);
    confetti.step(dt);
    coins.step(dt);
    if (leaving && !leaving.board.leave(Math.min(raw, 0.25), leaving.picked, camera)) {
      dispose(leaving.board.group);
      leaving = null;
    }

    shake *= 1 - 5 * dt;
    // Hold steadier in front of the board, which has to stay inside its frame.
    const sway = current.kind === 'board' ? 0.18 : 1;
    rest.x += ((pointer.x * 1.6 + Math.sin(t * 0.17) * 0.35) * sway - rest.x) * 0.04;
    rest.y += (2.2 - pointer.y * sway - rest.y) * 0.04;
    camera.position.copy(rest);
    if (high && !still) {
      const away = (1 - clamp01((now / 1000 - arrived) / 2.4)) ** 3;
      const [x, y, z] = SWOOP[current.kind];
      camera.position.x += x * away;
      camera.position.y += y * away;
      camera.position.z += z * away;
    }
    camera.position.x += (Math.random() - 0.5) * shake;
    camera.position.y += (Math.random() - 0.5) * shake;
    camera.lookAt(look);
    if (grade) {
      punch *= Math.exp(-4 * dt);
      grade.uniforms.time!.value = t;
      grade.uniforms.punch!.value = punch;
      renderer.setRenderTarget(hazeTarget);
      renderer.setClearColor(0x000000, 1);
      renderer.clear();
      renderer.render(haze, camera);
      renderer.setRenderTarget(null);
    }
    if (composite && composer) composite.uniforms.tDepth!.value = composer.readBuffer.depthTexture;
    if (composer) composer.render();
    else renderer.render(scene, camera);
  };
  raf = requestAnimationFrame(loop);

  return {
    set: setScene,
    burst: (kind) => (kind === 'coins' ? coins.fire(1) : confetti.fire(1)),
    shake: () => {
      if (still) return;
      shake = 0.7;
      punch = 1;
    },
    destroy() {
      cancelAnimationFrame(raf);
      removeEventListener('resize', resize);
      removeEventListener('pointermove', onPointer);
      dispose(scene);
      dispose(haze);
      (floor as Partial<Reflector>).getRenderTarget?.().dispose();
      hazeTarget.dispose();
      noise.dispose();
      environment.dispose();
      composer?.dispose();
      renderer.dispose();
    },
  };
}
