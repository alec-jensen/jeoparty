// The show lighting that isn't always on: laser fans cutting through the haze, and fireworks in the
// sky behind the set.
import * as THREE from 'three/webgpu';
import { meter } from './meter.ts';
import { t, type MoodNodes } from './shaders.ts';

const { vec3, float, uniform, instancedBufferAttribute, varying, texture3D, positionWorld, positionGeometry, mix, smoothstep, cos, sin, exp, fract, max, step } = t;

/** A colour from anywhere round the wheel. */
export const hue = (at: any) => cos(vec3(0, 0.33, 0.67).add(at).mul(Math.PI * 2)).mul(0.5).add(0.5);

// ── Lasers ─────────────────────────────────────────────────────────────────

const PER_FAN = 9;
const REACH = 46;

export function createLasers(noise: THREE.Data3DTexture, mood: MoodNodes) {
  // Off the top of each speaker stack, and from the two back corners of the stage.
  const fans = [
    { x: -8.5, y: 2.2, z: -6.2 }, { x: 8.5, y: 2.2, z: -6.2 }, { x: -6.3, y: 2.2, z: -8.1 }, { x: 6.3, y: 2.2, z: -8.1 },
    { x: -13.5, y: -1.4, z: -9 }, { x: 13.5, y: -1.4, z: -9 },
  ];
  const count = fans.length * PER_FAN;
  const strength = uniform(0);
  const shade = new Float32Array(count);
  for (let i = 0; i < count; i++) shade[i] = Math.floor(i / PER_FAN) * 0.17 + (i % PER_FAN) * 0.035;

  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const tint = varying(instancedBufferAttribute(new THREE.InstancedBufferAttribute(shade, 1)));
  // A laser is only seen where there is haze to catch it, so it breaks up as the haze drifts by.
  const drift = vec3(mood.time.mul(0.05), mood.time.mul(-0.03), 0);
  const smoke = texture3D(noise, positionWorld.mul(0.16).add(drift)).r.mul(0.6).add(texture3D(noise, positionWorld.mul(0.53).add(drift)).r.mul(0.4));
  const along = positionGeometry.y;
  material.colorNode = mix(hue(tint.add(mood.time.mul(0.04))), vec3(1), 0.12)
    .mul(smoothstep(0.3, 0.75, smoke).mul(1.5).add(0.35))
    .mul(exp(along.mul(-2.2)))
    .mul(strength);
  const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.022, 0.022, 1, 6, 12, true).translate(0, 0.5, 0), material, count);
  mesh.frustumCulled = false;

  const place = new THREE.Object3D();
  place.rotation.order = 'YXZ';
  const up = new THREE.Vector3(0, 1, 0);
  const aim = new THREE.Vector3();
  let level = 0;
  let clock = 0;

  return {
    mesh,
    /** `want`: 0 off, 1 full. They move faster and flare with the beat. */
    update(dt: number, want: number, punch: number) {
      level += (want - level) * Math.min(1, dt * 2.5);
      clock += dt * (0.5 + meter.mid * 1.6);
      strength.value = level * (0.55 + meter.bass * 1.7 + punch * 2);
      mesh.visible = level > 0.01;
      if (!mesh.visible) return;
      // Each pattern holds for a while, then eases into the next.
      const turn = clock / 7;
      const which = Math.floor(turn);
      const ease = Math.min(1, (turn - which) * 5) ** 2;
      const pattern = (n: number, fan: number, k: number): [number, number] => {
        const side = Math.sign(fans[fan]!.x);
        switch (n % 4) {
          // Opening and closing like a hand fan.
          case 0: return [k * (0.35 + 0.3 * Math.sin(clock * 1.1 + fan)) - side * 0.35, 0.3 + 0.12 * Math.sin(clock * 0.6)];
          // A flat sheet that tips up and down.
          case 1: return [k * 0.75 - side * 0.2, 0.55 + 0.3 * Math.sin(clock * 0.9 + fan * 0.5)];
          // Both sides crossing overhead.
          case 2: return [-side * (0.55 + 0.25 * Math.sin(clock * 0.8)) + k * 0.16, 0.12 + k * 0.1];
          // Turning cones.
          default: return [Math.cos(k * Math.PI + clock * 1.4) * 0.42 - side * 0.2, 0.3 + Math.sin(k * Math.PI + clock * 1.4) * 0.3];
        }
      };
      for (let i = 0; i < count; i++) {
        const fan = Math.floor(i / PER_FAN);
        const k = ((i % PER_FAN) / (PER_FAN - 1)) * 2 - 1;
        const [x0, z0] = pattern(which + 3, fan, k);
        const [x1, z1] = pattern(which, fan, k);
        // Always up and away from the audience, so nobody has to read through them.
        aim.set(x0 + (x1 - x0) * ease, 1, -(z0 + (z1 - z0) * ease)).normalize();
        const at = fans[fan]!;
        place.position.set(at.x, at.y, at.z);
        place.quaternion.setFromUnitVectors(up, aim);
        place.scale.set(1, REACH, 1);
        place.updateMatrix();
        mesh.setMatrixAt(i, place.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

// ── Fireworks ──────────────────────────────────────────────────────────────

const SHELLS = 16;
const SPARKS = 110;
/** Copies of each spark a moment behind it, which make its tail. */
const TAIL = 4;
const ROCKET = 14;
const EACH = SPARKS * TAIL + ROCKET;

export function createFireworks(glow: THREE.Texture) {
  const total = SHELLS * EACH;
  // Where it starts and when; how it moves and for how long; its colour and how far behind it trails.
  const start = new THREE.InstancedBufferAttribute(new Float32Array(total * 4).fill(-999), 4);
  const motion = new THREE.InstancedBufferAttribute(new Float32Array(total * 4), 4);
  const look = new THREE.InstancedBufferAttribute(new Float32Array(total * 4), 4);
  const now = uniform(0);
  /** What the bursts throw back onto the haze. */
  const flash = new THREE.Color(0);

  const a = instancedBufferAttribute(start);
  const m = instancedBufferAttribute(motion);
  const c = instancedBufferAttribute(look);
  const age = max(now.sub(a.w).sub(c.w), 0);
  const life = max(m.w, 0.001);
  const k = varying(age.div(life));
  // Thrown out hard, slowed by the air, then falling.
  const drag = float(1).sub(exp(age.mul(-1.9))).div(1.9);
  const material = new THREE.PointsNodeMaterial({ map: glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  material.positionNode = a.xyz.add(m.xyz.mul(drag)).sub(vec3(0, age.mul(age).mul(0.75), 0));
  const seed = varying(fract(sin(m.x.mul(12.99).add(m.y.mul(78.2))).mul(43758.5)));
  const alive = varying(step(0.0001, now.sub(a.w).sub(c.w)).mul(step(age, life)));
  // White hot, then its colour, then a crackle as it dies.
  const crackle = mix(float(1), step(0.45, fract(seed.mul(17).add(now.mul(9)))), smoothstep(0.55, 0.8, k));
  const fade = varying(exp(c.w.mul(-13)));
  material.colorNode = mix(vec3(1.6, 1.5, 1.35), varying(c.xyz), smoothstep(0, 0.14, k)).mul(6).mul(fade).mul(crackle);
  material.opacityNode = alive.mul(float(1).sub(smoothstep(0.5, 1, k))).mul(t.texture(glow, t.uv()).a);
  material.sizeNode = float(0.85).mul(mix(float(1.25), float(0.5), age.div(life)));
  material.sizeAttenuation = true;
  const sprite = new THREE.Sprite(material as unknown as THREE.SpriteMaterial) as THREE.Sprite & { count: number };
  sprite.count = total;
  sprite.frustumCulled = false;
  sprite.visible = false;

  const queue: { at: number; x: number; y: number }[] = [];
  const bursts: { at: number; colour: THREE.Color; heard?: boolean }[] = [];
  let next = 0;
  let kind = 0;
  let clock = 0;
  let last = 0;

  function launch(x: number, y: number) {
    const shell = next++ % SHELLS;
    const z = -34 - Math.random() * 6;
    // As long as its scream.
    const climb = 1.4;
    meter.firework?.up();
    const boom = clock + climb;
    const base = new THREE.Color().setHSL(Math.random(), 1, 0.55);
    const other = Math.random() < 0.45 ? new THREE.Color().setHSL(Math.random(), 1, 0.6) : base;
    const power = 7 + Math.random() * 3.5;
    // Never the same kind twice running.
    kind = (kind + 1 + Math.floor(Math.random() * 4)) % 5;
    const ring = kind === 1;
    const willow = kind === 2;
    const palm = kind === 3;
    const star = kind === 4;
    const life = (willow ? 2.8 : 1.7) + Math.random() * 0.7;
    if (willow) base.set(0xffc46b);
    let i = shell * EACH;
    for (let s = 0; s < SPARKS; s++) {
      // Evenly over a sphere, or round a tilted ring.
      const v = ring ? (Math.random() - 0.5) * 0.12 : 1 - (2 * (s + 0.5)) / SPARKS;
      const turn = s * 2.39996;
      const flat = Math.sqrt(1 - v * v);
      const speed = power * (willow ? 0.55 + Math.random() * 0.25 : palm ? (s % 11 ? 0.18 + (Math.floor(s / 11) / 10) * 0.95 : 1.1) : star ? (s % 2 ? 1 : 0.5) : 0.88 + Math.random() * 0.2);
      // A palm throws a few thick fronds, not an even ball.
      const frond = palm ? (s % 11) * 0.571 : 0;
      const colour = s % 3 ? base : other;
      for (let tail = 0; tail < TAIL; tail++, i++) {
        start.setXYZW(i, x, y, z, boom);
        if (palm) motion.setXYZW(i, Math.cos(frond) * speed * 0.9, speed * (0.35 + 0.3 * Math.sin(frond * 3)), Math.sin(frond) * speed * 0.6, life);
        else motion.setXYZW(i, Math.cos(turn) * flat * speed, v * speed + (ring ? Math.sin(turn) * speed * 0.45 : 0), Math.sin(turn) * flat * speed, life);
        look.setXYZW(i, colour.r, colour.g, colour.b, tail * 0.055);
      }
    }
    for (let r = 0; r < ROCKET; r++, i++) {
      start.setXYZW(i, x, y - 13, z, clock);
      // Drag and gravity bring it to rest right where it bursts.
      motion.setXYZW(i, 0, (13 + 0.75 * climb * climb) / ((1 - Math.exp(-1.9 * climb)) / 1.9), 0, climb);
      look.setXYZW(i, 1, 0.75, 0.45, r * 0.02);
    }
    start.needsUpdate = motion.needsUpdate = look.needsUpdate = true;
    bursts.push({ at: boom, colour: base });
    last = boom + life + 0.5;
    sprite.visible = true;
  }

  return {
    sprite,
    flash,
    /** Sends up `shells`, spread over a few seconds. */
    show(shells: number) {
      for (let i = 0; i < shells; i++) {
        queue.push({ at: clock + i * (shells > 6 ? 0.55 : 0.28) + Math.random() * 0.25, x: (i % 2 ? 1 : -1) * (4 + Math.random() * 18), y: 13.5 + Math.random() * 4.5 });
      }
    },
    update(dt: number) {
      clock += dt;
      now.value = clock;
      for (let i = queue.length; i--;) if (queue[i]!.at <= clock) launch(queue[i]!.x, queue.splice(i, 1)[0]!.y);
      flash.setRGB(0, 0, 0);
      for (let i = bursts.length; i--;) {
        const since = clock - bursts[i]!.at;
        if (since > 1) bursts.splice(i, 1);
        else if (since > 0 && !bursts[i]!.heard) {
          bursts[i]!.heard = true;
          meter.firework?.burst();
        }
        if (since > 0 && since <= 1) flash.add(bursts[i]!.colour.clone().multiplyScalar(Math.exp(-since * 5)));
      }
      if (clock > last && !queue.length) sprite.visible = false;
    },
  };
}
