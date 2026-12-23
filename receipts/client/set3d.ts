// The studio around the stage on big screens: wall, LED screen, risers, truss,
// moving lights and the reflections they make. Phones never load any of this into a scene.
import * as THREE from 'three';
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
export function studioEnvironment(renderer: THREE.WebGLRenderer) {
  const room = new THREE.Scene();
  const add = (color: number, power: number, size: [number, number], at: [number, number, number]) => {
    const material = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide });
    const light = new THREE.Mesh(new THREE.PlaneGeometry(...size), material);
    light.position.set(...at);
    light.lookAt(0, 0, 0);
    room.add(light);
  };
  room.add(new THREE.Mesh(new THREE.SphereGeometry(30, 24, 16), new THREE.MeshBasicMaterial({ color: 0x0d0a1a, side: THREE.BackSide })));
  add(0xfff1dc, 7, [9, 3], [3, 12, 7]);
  // Broad and dim, so flat fronts facing the camera aren't black.
  add(0xfff1dc, 1.5, [16, 7], [0, 3, 14]);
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

const screenMaterial = () =>
  new THREE.ShaderMaterial({
    uniforms: { colorA: { value: new THREE.Color() }, colorB: { value: new THREE.Color() }, time: { value: 0 }, level: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform vec3 colorA, colorB; uniform float time, level; varying vec2 vUv;
      void main() {
        // Real LED walls are a grid of lamps: draw the picture once per lamp.
        vec2 grid = vec2(300.0, 78.0);
        vec2 cell = (floor(vUv * grid) + 0.5) / grid;
        vec2 p = (cell - 0.5) * vec2(3.9, 1.0);
        float r = length(p * vec2(0.55, 1.0));
        float a = atan(p.y, p.x * 0.55);
        float rays = pow(0.5 + 0.5 * sin(a * 14.0 + time * 0.25), 3.0) * smoothstep(0.05, 0.9, r);
        float rings = pow(0.5 + 0.5 * sin(r * 22.0 - time * 1.1), 10.0);
        float drift = sin(p.x * 2.2 + time * 0.3) * 0.5 + 0.5;
        vec3 col = mix(colorA, colorB, drift) * (0.05 + rays * 0.13 + rings * 0.12);
        vec2 lamp = fract(vUv * grid) - 0.5;
        float dotMask = 1.0 - smoothstep(0.25, 0.5, length(lamp));
        // Far away the lamps blend together; fade the mask out before it shimmers.
        float detail = 1.0 - smoothstep(0.3, 0.8, max(fwidth(vUv.x * grid.x), fwidth(vUv.y * grid.y)));
        col *= mix(0.55, dotMask, detail);
        float seam = max(step(0.992, fract(vUv.x * 12.0)), step(0.985, fract(vUv.y * 3.0)));
        gl_FragColor = vec4(col * level * (1.0 - seam * 0.6), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
  });

export interface Studio {
  group: THREE.Group;
  colors: (a: number, b: number, quiet: boolean) => void;
  update: (t: number) => void;
}

/** `beams` are the volumetric spotlights; each gets a real lamp on the truss that turns with it. */
export function createStudio(beams: THREE.Mesh[], strips: [THREE.Material, THREE.Material]): Studio {
  const group = new THREE.Group();
  const scratches = brushed();
  const metal = (color: number, roughness: number, repeat = 1) => {
    const map = scratches.clone();
    map.repeat.set(repeat, repeat);
    map.needsUpdate = true;
    return new THREE.MeshStandardMaterial({ color, metalness: 0.92, roughness, roughnessMap: map });
  };
  const dark = metal(0x2a2540, 0.55, 2);
  const steel = metal(0x8b90a8, 0.45, 3);
  const black = new THREE.MeshStandardMaterial({ color: 0x08070d, roughness: 0.6, metalness: 0.4 });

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
    for (const [y, tilt] of [[-0.4, 0], [4, 0], [8.4, 0.12], [12.6, 0.24]] as const) {
      panels.push(() => {
        onArc(angleOf(i), RADIUS - tilt * 6, y);
        put.rotation.order = 'YXZ';
        put.rotation.x = tilt;
      });
    }
    if (i % 2) gaps[i % 4 === 1 ? 0 : 1].push(() => onArc(angleOf(i) + step / 2, RADIUS + 0.05, 4));
  }
  instances(new RoundedBoxGeometry(RADIUS * step - 0.16, 4.22, 0.4, 2, 0.09), dark, panels);
  gaps.forEach((places, i) => instances(new THREE.BoxGeometry(0.05, 13, 0.05), strips[i]!, places));

  // ── LED screen, in a steel frame ─────────────────────────────────────────
  const screen = screenMaterial();
  const span = 1.25;
  const led = new THREE.Mesh(new THREE.CylinderGeometry(19.6, 19.6, 7, 64, 1, true, Math.PI - span / 2, span), screen);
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

  const housing = new THREE.CapsuleGeometry(0.27, 0.34, 6, 20);
  const yoke = new THREE.TorusGeometry(0.42, 0.05, 8, 24, Math.PI);
  const heads = beams.map((beam, i) => {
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
    colors(a, b, quiet) {
      screen.uniforms.colorA!.value.set(a);
      screen.uniforms.colorB!.value.set(b);
      screen.uniforms.level!.value = quiet ? 0.5 : 1;
    },
    update(t) {
      screen.uniforms.time!.value = t;
      for (const { head, beam } of heads) head.rotation.copy(beam.rotation);
    },
  };
}

/** Struck gold: a raised star inside a ring, and a milled edge. */
export function coinMaterials(gold: THREE.MeshPhysicalMaterial) {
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
  face.bumpScale = 5;
  face.bumpMap = draw(256, 256, (g) => {
    g.fillStyle = '#555';
    g.fillRect(0, 0, 256, 256);
    g.filter = 'blur(1.5px)';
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
  edge.bumpScale = 4;
  edge.bumpMap = draw(512, 4, (g) => {
    for (let x = 0; x < 512; x += 8) {
      g.fillStyle = '#fff';
      g.fillRect(x, 0, 4, 4);
    }
  });
  return [edge, face, face];
}
