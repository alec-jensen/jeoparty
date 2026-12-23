// The studio around the stage on big screens: wall, LED screen, risers, truss,
// moving lights and the reflections they make. Phones never load any of this into a scene.
import * as THREE from 'three/webgpu';
import { finish, screenMaterial, surface, t, type MoodNodes } from './shaders.ts';
import { meter } from './meter.ts';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const FLOOR = -2.6;

/** Fine horizontal scratches, so metal catches the light like metal. */
function brushed() {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    let v = 128;
    for (let x = 0; x < size; x++) {
      v += (Math.random() - 0.5) * 26;
      v += (150 - v) * 0.06;
      const c = Math.max(70, Math.min(230, v + ((y * 7919) % 31) - 15));
      data.set([c, c, c, 255], (y * size + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/** What shiny things reflect: a dark studio with softboxes and long strip lights. */
export function studioEnvironment(renderer: THREE.WebGPURenderer) {
  const room = new THREE.Scene();
  const add = (color: number, power: number, size: [number, number], at: [number, number, number]) => {
    const material = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide });
    const light = new THREE.Mesh(new THREE.PlaneGeometry(...size), material);
    light.position.set(...at);
    light.lookAt(0, 0, 0);
    room.add(light);
  };
  room.add(new THREE.Mesh(new THREE.SphereGeometry(30, 24, 16), new THREE.MeshBasicMaterial({ color: 0x40364f, side: THREE.BackSide })));
  add(0xfff1dc, 7, [9, 3], [3, 12, 7]);
  // Broad and dim, so flat fronts facing the camera aren't black.
  add(0xfff1dc, 1.5, [16, 7], [0, 3, 14]);
  // Warm cards low and to the sides, so gold has something golden to reflect at any angle.
  add(0xffd9a0, 3, [10, 4], [-9, -4, 8]);
  add(0xffd9a0, 3, [10, 4], [9, -4, 8]);
  add(0xdfe8ff, 3.5, [2, 9], [-12, 3, 6]);
  add(0xdfe8ff, 3.5, [2, 9], [12, 3, 6]);
  add(0xff2e88, 5, [1.4, 14], [-13, 2, -7]);
  add(0x3ad7ff, 5, [1.4, 14], [13, 2, -7]);
  for (let i = -2; i <= 2; i++) add(0xffffff, 9, [1.1, 1.1], [i * 4, 9, -9]);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(room, 0.02);
  pmrem.dispose();
  room.traverse((o) => {
    const mesh = o as THREE.Mesh;
    mesh.geometry?.dispose();
    (mesh.material as THREE.Material | undefined)?.dispose();
  });
  return target;
}

export interface Studio {
  group: THREE.Group;
  /** Dims the LED wall behind something that has to be read. */
  quiet: (on: boolean) => void;
  /** Turns the LED wall down with the house lights, 0 to 1. */
  dim: (amount: number) => void;
  update: () => void;
}

/** `beams` are the volumetric spotlights; each gets a real lamp on the truss that turns with it. */
export function createStudio(beams: THREE.Mesh[], strips: [THREE.Material, THREE.Material], mood: MoodNodes): Studio {
  const group = new THREE.Group();
  const scratches = brushed();
  const metal = (color: number, roughness: number, repeat = 1) => {
    const map = scratches.clone();
    map.repeat.set(repeat, repeat);
    map.needsUpdate = true;
    // Brushed along its length, scuffed, and a little uneven under the lights.
    const material = new THREE.MeshStandardNodeMaterial({ color, metalness: 0.94 });
    return finish(material, { scale: 7, bump: 0.05, wear: 0.26, world: true }, t.texture(map).g.mul(roughness));
  };
  const dark = metal(0x2a2540, 0.55, 2);
  const steel = metal(0x8b90a8, 0.45, 3);
  // Powder-coated steel.
  const black = surface({ color: 0x08070d, roughness: 0.62, metalness: 0.35 }, { scale: 24, bump: 0.12, wear: 0.14, world: true });

  const put = new THREE.Object3D();
  function instances(geometry: THREE.BufferGeometry, material: THREE.Material, places: (() => void)[], shadows = false) {
    const mesh = new THREE.InstancedMesh(geometry, material, places.length);
    places.forEach((place, i) => {
      put.position.set(0, 0, 0);
      put.rotation.set(0, 0, 0);
      put.scale.set(1, 1, 1);
      place();
      put.updateMatrix();
      mesh.setMatrixAt(i, put.matrix);
    });
    mesh.castShadow = mesh.receiveShadow = shadows;
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  // ── Back wall: bevelled metal panels on a curve, light in every other gap ─
  const RADIUS = 21;
  const COLUMNS = 26;
  const onArc = (angle: number, radius: number, y: number) => {
    put.position.set(Math.sin(angle) * radius, y, 2 - Math.cos(angle) * radius);
    put.rotation.y = -angle;
  };
  const step = (Math.PI * 0.86) / COLUMNS;
  const angleOf = (i: number) => (i - (COLUMNS - 1) / 2) * step;
  const panels: (() => void)[] = [];
  const gaps: [(() => void)[], (() => void)[]] = [[], []];
  for (let i = 0; i < COLUMNS; i++) {
    // One row only: above it, the set is open to the sky.
    for (const [y, tilt] of [[-0.4, 0]] as const) {
      panels.push(() => {
        onArc(angleOf(i), RADIUS - tilt * 6, y);
        put.rotation.order = 'YXZ';
        put.rotation.x = tilt;
      });
    }
    if (i % 2) gaps[i % 4 === 1 ? 0 : 1].push(() => onArc(angleOf(i) + step / 2, RADIUS + 0.05, -0.45));
  }
  instances(new RoundedBoxGeometry(RADIUS * step - 0.16, 4.22, 0.4, 2, 0.09), dark, panels);
  gaps.forEach((places, i) => instances(new THREE.BoxGeometry(0.05, 4.1, 0.05), strips[i]!, places));

  // ── LED screen, in a steel frame ─────────────────────────────────────────
  const level = t.uniform(1);
  let full = 1;
  const span = 1.25;
  const led = new THREE.Mesh(new THREE.CylinderGeometry(19.6, 19.6, 7, 64, 1, true, Math.PI - span / 2, span), screenMaterial(mood, level));
  led.position.set(0, 4.3, 2);
  group.add(led);
  for (const y of [0.72, 7.88]) {
    const rail = new THREE.Mesh(new THREE.TorusGeometry(19.55, 0.12, 10, 90, span), steel);
    rail.rotation.set(Math.PI / 2, 0, -Math.PI / 2 - span / 2);
    rail.position.set(0, y, 2);
    group.add(rail);
  }
  instances(new RoundedBoxGeometry(0.34, 7.6, 0.5, 3, 0.08), steel, [-1, 1].map((s) => () => onArc((s * span) / 2, 19.55, 4.3)));

  // ── Risers: three curved steps with a lit lip ────────────────────────────
  [[12.6, 0.28], [14.2, 0.62], [15.8, 1.02]].forEach(([radius, height], i) => {
    const arc = Math.PI * 0.96;
    const start = Math.PI - arc / 2;
    const side = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 96, 1, true, start, arc), black);
    (side.material as THREE.Material).side = THREE.DoubleSide;
    side.position.set(0, FLOOR + height! / 2, 2);
    const top = new THREE.Mesh(new THREE.RingGeometry(radius, radius! + 1.6, 96, 1, Math.PI / 2 - arc / 2, arc), dark);
    top.rotation.x = -Math.PI / 2;
    top.position.set(0, FLOOR + height!, 2);
    top.receiveShadow = true;
    const lip = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.022, 6, 120, arc), strips[i % 2]!);
    lip.rotation.x = -Math.PI / 2;
    lip.rotation.z = Math.PI / 2 - arc / 2;
    lip.position.set(0, FLOOR + height! - 0.05, 2);
    group.add(side, top, lip);
  });

  // ── Side towers, framing the picture ─────────────────────────────────────
  const towers = [-1, 1].flatMap((s) => [{ x: s * 12.6, z: -5, h: 12 }, { x: s * 10.6, z: -8.5, h: 9 }]);
  instances(new RoundedBoxGeometry(1.1, 1, 1.1, 4, 0.05), dark, towers.map(({ x, z, h }) => () => {
    put.position.set(x, FLOOR + h / 2, z);
    put.rotation.y = -x * 0.05;
    put.scale.y = h;
  }), true);
  [0, 1].forEach((n) => instances(new THREE.BoxGeometry(0.06, 1, 0.06), strips[n]!, towers.filter((_, i) => i % 2 === n).map(({ x, z, h }) => () => {
    put.position.set(x - Math.sign(x) * 0.52, FLOOR + h / 2, z + 0.6);
    put.scale.y = h * 0.94;
  })));

  // ── Lighting truss, and a moving head for every beam ─────────────────────
  const chord = new THREE.CylinderGeometry(0.055, 0.055, 1, 10);
  const pipes: (() => void)[] = [];
  const from = new THREE.Vector3();
  const to = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const pipe = (a: [number, number, number], b: [number, number, number], thick = 1) => pipes.push(() => {
    from.set(...a);
    to.set(...b);
    put.position.copy(from).add(to).multiplyScalar(0.5);
    to.sub(from);
    put.scale.set(thick, to.length(), thick);
    put.quaternion.setFromUnitVectors(up, to.normalize());
  });
  for (const z of [-4, -6, -8]) {
    const y = 9.3;
    for (const [dy, dz] of [[0, -0.28], [0, 0.28], [0.5, 0]] as const) pipe([-15, y + dy, z + dz], [15, y + dy, z + dz]);
    for (let x = -15; x < 15; x += 1) {
      pipe([x, y, z - 0.28], [x + 0.5, y + 0.5, z], 0.5);
      pipe([x + 0.5, y + 0.5, z], [x + 1, y, z + 0.28], 0.5);
      pipe([x, y, z + 0.28], [x + 1, y, z - 0.28], 0.45);
    }
  }
  instances(chord, steel, pipes);

  // ── Speaker stacks: a sub, a pair of mids and a horn, each pumping to its own part of the sound ─
  // Black cabinets, and every driver its own colour, drifting slowly round the wheel.
  const levels = { bass: t.uniform(0), mid: t.uniform(0), high: t.uniform(0) };
  const hue = (at: any) => t.cos(t.vec3(0, 0.33, 0.67).add(at).mul(Math.PI * 2)).mul(0.5).add(0.5).pow(1.4);
  const wheel = t.positionWorld.x.mul(0.083).add(t.positionWorld.y.mul(0.21)).add(mood.time.mul(0.035));
  // Pebbled black vinyl, as on real cabinets, and drivers of coated paper.
  const cabinet = surface({ color: 0x0c0b12, roughness: 0.5, metalness: 0 }, { scale: 13, bump: 0.3, wear: 0.2, world: true });
  const rubber = finish(new THREE.MeshStandardNodeMaterial({ metalness: 0.15, side: THREE.DoubleSide }), { scale: 18, bump: 0.1, wear: 0.2 }, t.float(0.42));
  // Glows from the middle of the cone outwards on the beat.
  const middle = t.smoothstep(1, 0, t.length(t.positionGeometry.xy));
  rubber.colorNode = hue(wheel).mul(0.75).add(0.02);
  rubber.emissiveNode = hue(wheel).mul(middle.mul(levels.bass.mul(1.6).add(0.3)).add(0.06));
  const stacks = [-1, 1].flatMap((s) => [{ x: s * 8.5, z: -6.2 }, { x: s * 6.3, z: -8.1 }]);
  const turned = (x: number) => -x * 0.055;
  instances(new RoundedBoxGeometry(1.9, 1.9, 1.5, 3, 0.07), cabinet, stacks.flatMap(({ x, z }) => [0.95, 2.87].map((y) => () => {
    put.position.set(x, FLOOR + y, z);
    put.rotation.y = turned(x);
  })), true);
  instances(new RoundedBoxGeometry(1.9, 0.86, 1.3, 3, 0.07), cabinet, stacks.map(({ x, z }) => () => {
    put.position.set(x, FLOOR + 4.27, z);
    put.rotation.y = turned(x);
  }), true);
  // Cone profile, spun round: rolled edge, then a dish falling to the dust cap.
  const dish = new THREE.LatheGeometry([[0, -0.2], [0.24, -0.23], [0.3, -0.27], [0.78, -0.04], [0.86, 0.05], [0.95, 0.04], [1, -0.02]].map(([x, y]) => new THREE.Vector2(x, y)), 40).rotateX(Math.PI / 2);
  type Band = 'bass' | 'mid' | 'high';
  const cones = stacks.flatMap(({ x, z }) => ([
    ['bass', 0, 0.95, 0.76, 0.77], ['mid', -0.44, 2.87, 0.38, 0.77], ['mid', 0.44, 2.87, 0.38, 0.77],
    ['high', -0.5, 4.27, 0.28, 0.67], ['high', 0.5, 4.27, 0.28, 0.67],
  ] as [Band, number, number, number, number][]).map(([band, across, up, radius, out]) => ({ band, x, z, across, up, radius, out })));
  const coneMesh = new THREE.InstancedMesh(dish, rubber, cones.length);
  coneMesh.frustumCulled = false;
  group.add(coneMesh);
  const rim = new THREE.TorusGeometry(1.06, 0.05, 10, 56);
  // Volume meters up the front corners: lit to the level, with a dim track above it.
  // Lamps under clear plastic.
  const meterStrip = new THREE.MeshStandardNodeMaterial({ color: 0x050505, roughness: 0.2, fog: false });
  const climb = t.positionWorld.y.sub(FLOOR).div(4.7);
  const lit = t.smoothstep(0.02, -0.02, climb.sub(levels.bass.mul(0.6).add(levels.mid.mul(0.25)).add(0.22)));
  const segment = t.step(0.22, t.fract(climb.mul(22)));
  meterStrip.emissiveNode = hue(climb.mul(0.8).add(t.positionWorld.x.mul(0.05)).sub(mood.time.mul(0.08))).mul(lit.mul(1.6).add(0.1)).mul(segment);
  instances(new THREE.BoxGeometry(0.09, 4.62, 0.04), meterStrip, stacks.flatMap(({ x, z }) => [-0.86, 0.86].map((side) => () => {
    const turn = turned(x);
    put.position.set(x + Math.cos(turn) * side + Math.sin(turn) * 0.77, FLOOR + 2.35, z - Math.sin(turn) * side + Math.cos(turn) * 0.77);
    put.rotation.y = turn;
  })));
  const rims = (['bass', 'mid', 'high'] as const).map((band) => {
    // Lit in the mood's colours, brighter with the sound.
    const material = new THREE.MeshStandardNodeMaterial({ color: 0x050505, roughness: 0.25, fog: false });
    const level = levels[band];
    material.emissiveNode = hue(wheel.add(0.4)).mul(level.mul(2.6).add(0.8));
    const mine = cones.filter((c) => c.band === band);
    const mesh = new THREE.InstancedMesh(rim, material, mine.length);
    mesh.frustumCulled = false;
    group.add(mesh);
    return { band, level, mesh, mine };
  });
  const placeCone = (c: (typeof cones)[number], push: number, grow: number) => {
    const turn = turned(c.x);
    const out = c.out + push;
    put.position.set(c.x + Math.cos(turn) * c.across + Math.sin(turn) * out, FLOOR + c.up, c.z - Math.sin(turn) * c.across + Math.cos(turn) * out);
    put.rotation.set(0, turn, 0);
    put.scale.set(c.radius * grow, c.radius * grow, c.radius);
    put.updateMatrix();
    return put.matrix;
  };
  function pump() {
    cones.forEach((c, i) => coneMesh.setMatrixAt(i, placeCone(c, meter[c.band] * c.radius * 0.22, 1)));
    coneMesh.instanceMatrix.needsUpdate = true;
    for (const { band, level, mesh, mine } of rims) {
      level.value = meter[band];
      mine.forEach((c, i) => mesh.setMatrixAt(i, placeCone(c, 0.02, 1 + meter[band] * 0.05)));
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  const housing = new THREE.CapsuleGeometry(0.27, 0.34, 6, 20);
  const yoke = new THREE.TorusGeometry(0.42, 0.05, 8, 24, Math.PI);
  const heads = beams.map((beam, i) => {
    // The ones behind the stage stand on the riser instead of hanging.
    const hanger = new THREE.Group();
    hanger.position.copy(beam.position);
    const arm = new THREE.Mesh(yoke, black);
    const head = new THREE.Group();
    const body = new THREE.Mesh(housing, black);
    body.position.y = 0.1;
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.27, 0.16, 28), steel);
    collar.position.y = -0.3;
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.24, 28), strips[i % 2]!);
    lens.rotation.x = Math.PI / 2;
    lens.position.y = -0.385;
    head.add(body, collar, lens);
    hanger.add(arm, head);
    group.add(hanger);
    return { head, beam };
  });

  return {
    group,
    quiet(on) {
      full = on ? 0.5 : 1;
    },
    dim(amount) {
      level.value = full * (1 - amount * 0.85);
    },
    update() {
      pump();
      for (const { head, beam } of heads) head.rotation.copy(beam.rotation);
    },
  };
}

/** Struck gold: a raised star inside a ring, and a milled edge. */
export function coinMaterials(gold: THREE.MeshStandardMaterial) {
  const draw = (width: number, height: number, paint: (g: CanvasRenderingContext2D) => void) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    paint(canvas.getContext('2d')!);
    const texture = new THREE.CanvasTexture(canvas);
    texture.anisotropy = 8;
    return texture;
  };
  const face = gold.clone();
  face.bumpScale = 3.2;
  face.bumpMap = draw(256, 256, (g) => {
    g.fillStyle = '#555';
    g.fillRect(0, 0, 256, 256);
    g.filter = 'blur(2.5px)';
    g.strokeStyle = '#ddd';
    g.lineWidth = 7;
    g.beginPath();
    g.arc(128, 128, 98, 0, 7);
    g.stroke();
    g.fillStyle = '#eee';
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 30 : 74;
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      g.lineTo(128 + Math.cos(a) * r, 128 + Math.sin(a) * r);
    }
    g.fill();
  });
  const edge = gold.clone();
  edge.bumpScale = 1.5;
  edge.bumpMap = draw(512, 4, (g) => {
    for (let x = 0; x < 512; x += 8) {
      g.fillStyle = '#fff';
      g.fillRect(x, 0, 4, 4);
    }
  });
  // WebGPU draws a material shared by two sides only once.
  return [edge, face, face.clone()];
}
