// The players on the big screen. alien-sculpt.ts shapes them, off to one side where it can't hold up
// the show; this dresses them in one shared material, so a stage full of them costs very little.
import * as THREE from 'three/webgpu';
import { jointsOf, sculptAlien, type Sculpture } from './alien-sculpt.ts';
import { finish, t } from './shaders.ts';

/** The one material every alien wears. `time` keeps them breathing, blinking and looking about. */
function flesh(time: any) {
  const { Fn, attribute, vec2, vec3, float, sin, floor, fract, dot, normalize, length, mix, smoothstep, positionLocal, positionGeometry, normalView, positionViewDirection, pow, abs, max, uniform, varying } = t;
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const eye = attribute('eye', 'vec4');
  const extra = attribute('extra', 'vec2');
  const phase = extra.y;
  /** Asleep is 1. Set on each alien, not on the material they share. */
  const sleep = uniform(0).onObjectUpdate(({ object }: any) => object.userData.sleep ?? 0);
  const nerve = uniform(0).onObjectUpdate(({ object }: any) => object.userData.nerve ?? 0);

  // The pose, set on each alien: limbs turn at their joints and the body bends, all in the shader.
  const pose = (pick: (p: Pose) => number[]) => uniform(new THREE.Vector4()).onObjectUpdate(({ object }: any, self: any) => { const o = object.userData.pose; if (o) self.value.fromArray(pick(o)); return self.value; });
  const limbs = uniform(new THREE.Vector4(0, 0, 0, 1)).onObjectUpdate(({ object }: any, self: any) => {
    const { pose: o, joints: j } = object.userData;
    const lift = (n: number) => n * (n > 0 ? j.up : j.down);
    if (o) self.value.set(lift(o.left), lift(o.right), o.stride, o.squash);
    return self.value;
  });
  const body = pose((o) => [o.bend, o.tilt, o.twist, o.swing]);
  const joints = uniform(new THREE.Vector4()).onObjectUpdate(({ object }: any, self: any) => { const j = object.userData.joints; if (j) self.value.set(j.arm[0], j.arm[1], j.arm[2], j.hip); return self.value; });
  const rig = attribute('rig', 'vec2');
  const { cos, sign, normalLocal } = t;
  /** Turns a pair of coordinates by an angle. */
  const spin = (v: any, a: any) => vec2(v.x.mul(cos(a)).sub(v.y.mul(sin(a))), v.x.mul(sin(a)).add(v.y.mul(cos(a))));

  material.positionNode = Fn(() => {
    const p = positionLocal.toVar();
    const n = normalLocal.toVar();
    const side = sign(p.x.add(0.0001)).toVar();
    // Arms: up and down from the shoulder, and swinging as it walks.
    const lift = mix(limbs.x, limbs.y, side.mul(0.5).add(0.5)).mul(rig.x).mul(side);
    const shoulder = vec3(joints.x.mul(side), joints.y, joints.z);
    const arm = p.sub(shoulder).toVar();
    arm.xy.assign(spin(arm.xy, lift));
    n.xy.assign(spin(n.xy, lift));
    const swing = body.w.mul(rig.x).mul(side);
    arm.yz.assign(spin(arm.yz, swing));
    p.assign(mix(p, arm.add(shoulder), t.step(0.01, rig.x)));
    // Legs: one forward, one back.
    const stride = limbs.z.mul(rig.y).mul(side);
    const leg = p.sub(vec3(0, joints.w, 0)).toVar();
    leg.yz.assign(spin(leg.yz, stride));
    p.assign(mix(p, leg.add(vec3(0, joints.w, 0)), t.step(0.01, rig.y)));
    // The body: turning, leaning and squashing, more the higher up.
    const up = smoothstep(-1, 1.1, p.y).toVar();
    p.xz.assign(spin(p.xz, body.z.mul(up)));
    n.xz.assign(spin(n.xz, body.z.mul(up)));
    const high = max(p.y.add(1), 0).toVar();
    p.x.addAssign(body.y.mul(high).mul(high).mul(0.3));
    p.z.addAssign(body.x.mul(high).mul(high).mul(0.3));
    p.y.assign(high.mul(limbs.w).sub(1).add(t.min(p.y.add(1), 0)));
    p.xz.mulAssign(t.inverseSqrt(limbs.w));
    normalLocal.assign(normalize(n));
    const beat = time.mul(2.3).add(phase.mul(40));
    // Loose parts trail and wave; the body breathes.
    const loose = extra.x.mul(float(1).sub(sleep.mul(0.7)));
    p.x.addAssign(sin(beat.add(p.y.mul(3.2))).mul(loose).mul(0.055));
    p.z.addAssign(sin(beat.mul(0.83).add(p.y.mul(2.4)).add(1)).mul(loose).mul(0.05));
    p.y.addAssign(sin(beat.mul(1.1).add(abs(p.x).mul(5))).mul(loose).mul(0.035));
    const breath = sin(beat.mul(0.7)).mul(0.018);
    p.xz.mulAssign(breath.mul(smoothstep(-1, 0, p.y)).add(1));
    // Somebody waiting on an answer can't quite stand still.
    p.x.addAssign(sin(time.mul(38).add(phase.mul(9))).mul(nerve).mul(0.012));
    return p;
  })();

  const isEye = varying(t.step(0.0001, eye.w));
  const dir = varying(positionGeometry.sub(eye.xyz).div(max(eye.w, 0.001)));
  const colour = varying(attribute('color', 'vec3'));
  const when = varying(phase);
  /** How far down the lids are, 0 to 1. */
  const lid = Fn(() => {
    const turn = time.mul(0.31).add(when.mul(7));
    const blink = smoothstep(0.045, 0, abs(fract(turn).sub(0.5))).max(smoothstep(0.03, 0, abs(fract(turn.mul(0.37)).sub(0.2))));
    // Below zero they hold their eyes open, for a portrait.
    return max(blink.mul(t.step(0, sleep)), max(sleep, 0.1));
  });
  /** 1 where a lid covers the eye. */
  const covered = (d: any) => {
    const down = lid();
    return max(smoothstep(-0.02, 0.02, d.y.sub(float(1.04).sub(down.mul(2.1)))), smoothstep(0.02, -0.02, d.y.add(float(1.02).sub(down.mul(0.25)))));
  };
  material.colorNode = Fn(() => {
    const d = normalize(dir);
    // Eyes jump from one thing to the next, as eyes do, and mostly look at the audience.
    const n = floor(time.mul(0.45).add(when.mul(13)));
    const spot = vec2(fract(sin(n.mul(12.7).add(when.mul(50))).mul(4375.5)), fract(sin(n.mul(39.3).add(when.mul(70))).mul(2437.7))).sub(0.5);
    const look = normalize(vec3(spot.x.mul(0.75), spot.y.mul(0.4), 1));
    const off = length(d.sub(look));
    const iris = fract(when.mul(3.7).add(0.1));
    const hue = t.cos(vec3(0, 0.33, 0.67).add(iris).mul(Math.PI * 2)).mul(0.45).add(0.5);
    const ring = smoothstep(0.24, 0.62, off);
    const ball = vec3(0.97, 0.95, 0.92).toVar();
    ball.assign(mix(ball, hue.mul(mix(float(1.15), float(0.4), ring)), smoothstep(0.66, 0.62, off)));
    ball.assign(mix(ball, vec3(0.012), smoothstep(0.34, 0.31, off)));
    // Always the same glint, however the lights move.
    ball.assign(mix(ball, vec3(1), smoothstep(0.13, 0.1, length(d.sub(normalize(vec3(-0.3, 0.42, 1)))))));
    return mix(colour, mix(ball, colour, covered(d)), isEye);
  })();
  // Skin with pores and a sheen that comes and goes; eyes are wet.
  const wet = Fn(() => isEye.mul(covered(normalize(dir)).oneMinus()))();
  finish(material, { scale: 15, bump: 0.1, wear: 0.3 }, float(0.47));
  material.roughnessNode = mix(material.roughnessNode as any, float(0.08), wet) as any;
  material.normalNode = normalize(mix(material.normalNode as any, normalView, isEye)) as any;
  // Light glowing through thin edges is what makes skin look alive.
  const rim = pow(float(1).sub(max(dot(normalView, positionViewDirection), 0)), 2.6);
  material.emissiveNode = mix(colour.mul(rim.mul(0.85).add(0.1)), vec3(0.03), isEye.mul(0.7));
  return material;
}

// ── Fetching them ──────────────────────────────────────────────────────────

/** Aliens that have left the stage, ready to come back on. Making a new object each time would leave
 * the renderer remembering every one there had ever been. */
const resting = new Map<THREE.BufferGeometry, THREE.Mesh[]>();
const geometries = new Map<string, Promise<THREE.BufferGeometry>>();
const waiting = new Map<string, (made: Sculpture) => void>();
let worker: Worker | null | undefined;

function sculptor() {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL('./alien.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: { key, made } }) => { waiting.get(key)?.(made); waiting.delete(key); };
    worker.onerror = () => {
      // No worker here after all: do it ourselves, now and from now on.
      worker = null;
      for (const [key, done] of waiting) done(sculptAlien(...(key.split(':').map(Number) as [number, number, number])));
      waiting.clear();
    };
  } catch {
    worker = null;
  }
  return worker;
}

function geometryFor(face: number, color: number, cells: number) {
  const key = `${face}:${color}:${cells}`;
  let made = geometries.get(key);
  if (!made) {
    made = new Promise<Sculpture>((done) => {
      const helper = sculptor();
      if (!helper) return done(sculptAlien(face, color, cells));
      waiting.set(key, done);
      helper.postMessage({ key, face, color, cells });
    }).then((s) => {
      const geometry = new THREE.BufferGeometry();
      for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['eye', 4], ['extra', 2], ['rig', 2]] as const) geometry.setAttribute(name, new THREE.BufferAttribute(s[name], size));
      geometry.setIndex(new THREE.BufferAttribute(s.index, 1));
      geometry.computeBoundingSphere();
      return geometry;
    });
    geometries.set(key, made);
  }
  return made;
}

/** How an alien is holding itself. Arms go from -1, hanging, through 0, at rest, to 1, in the air. The rest
 * are angles in radians, except `squash`: 1 is its own height. */
export interface Pose { left: number; right: number; stride: number; squash: number; bend: number; tilt: number; twist: number; swing: number }
export const AT_EASE: Pose = { left: 0, right: 0, stride: 0, squash: 1, bend: 0, tilt: 0, twist: 0, swing: 0 };

export interface AlienModel {
  pose: Pose;
  group: THREE.Group;
  /** 0 awake, 1 dozing off. */
  sleep: (amount: number) => void;
  /** 0 calm, 1 shaking. */
  nerve: (amount: number) => void;
  ready: Promise<void>;
}

/** Takes an alien off the stage. Whoever clears the stage calls this instead of disposing of it. */
export function rest(mesh: THREE.Mesh) {
  mesh.removeFromParent();
  resting.set(mesh.geometry, [...(resting.get(mesh.geometry) ?? []), mesh]);
}

/** Makes aliens for one stage. They share a material, which goes when the stage does. */
export function createAliens(time: any) {
  const material = flesh(time);
  material.userData.shared = true;
  return {
    /** `radius`: half its height. The smaller it stands, the simpler it is made. */
    make(player: { color: number; face: number }, radius: number, castShadow: boolean): AlienModel {
      const group = new THREE.Group();
      const pose = { ...AT_EASE };
      const mind = { sleep: 0, nerve: 0, pose, joints: jointsOf(player.face) };
      const ready = geometryFor(player.face, player.color, radius > 0.75 ? 80 : radius > 0.3 ? 58 : 36).then((geometry) => {
        const spare = resting.get(geometry);
        const mesh = spare?.pop() ?? new THREE.Mesh(geometry, material);
        mesh.userData = mind;
        mesh.name = 'alien';
        mesh.castShadow = castShadow;
        mesh.scale.setScalar(radius * 0.88);
        group.add(mesh);
      });
      return { group, ready, pose, sleep: (n) => { mind.sleep = n; }, nerve: (n) => { mind.nerve = n; } };
    },
    dispose() {
      material.dispose();
      for (const g of geometries.values()) void g.then((geometry) => geometry.dispose());
      geometries.clear();
      resting.clear();
    },
  };
}
