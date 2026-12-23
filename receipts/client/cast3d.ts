// The players on the stage: everyone stands on the floor in front of the set, in the light, and acts
// out what is happening to them. The interface hangs in front of the camera; they live in the world.
import * as THREE from 'three/webgpu';
import { AT_EASE, type AlienModel, type Pose } from './alien3d.ts';
import type { Actor, Mood3 } from './stage.tsx';
import { vary } from './vary.ts';

const FLOOR = -2.6;
const SIZE = 0.68;
const TAU = Math.PI * 2;

interface Player {
  actor: Actor;
  alien: AlienModel;
  label: THREE.Object3D;
  root: THREE.Group;
  /** Where they belong, and which way they face there. */
  mark: THREE.Vector3;
  heading: number;
  mood: Mood3;
  /** When this mood began, and which way of showing it they've picked. */
  since: number;
  way: number;
  beat: number;
  walking: number;
  leaving: boolean;
  sleep: number;
}

const POSES = Object.keys(AT_EASE) as (keyof Pose)[];
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** One hop: 0 on the ground, 1 at the top. */
const hop = (t: number) => Math.max(0, Math.sin(t * Math.PI));

/** How somebody in this mood holds themselves, `t` seconds into it. `air` is how far off the floor. */
function act(mood: Mood3, t: number, way: number, beat: number): { pose: Partial<Pose>; air: number; turn?: number; sleep?: number } {
  const time = t + beat * 3;
  const s = Math.sin;
  switch (mood) {
    case 'think': {
      const tap = s(time * 9) * 0.06;
      return [
        // A hand to the chin; looking about for ideas; tapping a foot.
        { pose: { right: 0.62, tilt: 0.16 + s(time * 0.8) * 0.1, twist: s(time * 0.5) * 0.4, bend: 0.12 }, air: 0 },
        { pose: { left: 0.35, right: 0.35, twist: s(time * 0.9) * 0.75, tilt: s(time * 0.7) * 0.18, bend: -0.12 }, air: 0 },
        { pose: { stride: tap, bend: 0.2, squash: 1 + s(time * 2) * 0.02, left: -0.4, twist: s(time * 0.4) * 0.3 }, air: 0 },
      ][way % 3]!;
    }
    case 'ready': {
      // A jump as they lock in, then quietly pleased with themselves.
      const jump = t < 0.75 ? hop(t / 0.75) : 0;
      if (jump) return { pose: { left: 1, right: 1, squash: 1 + jump * 0.12, stride: s(t * 20) * 0.4 }, air: jump * 0.9 };
      return { pose: [{ right: 0.75, tilt: -0.1 }, { left: -0.5, right: -0.5, bend: -0.18 }, { left: 0.4, right: 0.4, bend: -0.1 }][way % 3]!, air: Math.max(0, s(time * 3)) * 0.03 };
    }
    case 'pick': return { pose: { right: 0.8 + s(time * 6) * 0.15, bend: 0.1 + s(time * 3) * 0.08, tilt: s(time * 2) * 0.15 }, air: hop((time * 1.4) % 1) * 0.12 };
    case 'nervous': return { pose: { left: 0.35 + s(time * 15) * 0.05, right: 0.35 + s(time * 17) * 0.05, squash: 0.94 + s(time * 11) * 0.02, twist: s(time * 2.6) * 0.5, bend: 0.12 }, air: 0 };
    case 'watch': return { pose: { bend: -0.16, squash: 1.03, left: 0.15, right: 0.15, tilt: s(time) * 0.05 }, air: 0 };
    case 'swagger': return { pose: { left: 0.45, right: 0.45, bend: -0.25, twist: s(time * 3) * 0.35, tilt: s(time * 3) * 0.16, squash: 1.05 }, air: Math.abs(s(time * 3)) * 0.06 };
    case 'cheer': {
      const jump = hop((time * [2.1, 1.5, 2.6][way % 3]!) % 1);
      return [
        { pose: { left: 1, right: 1, squash: 0.94 + jump * 0.16 }, air: jump * 0.65 },
        // A spin in the air.
        { pose: { left: 0.8, right: 0.8, squash: 0.92 + jump * 0.2 }, air: jump * 0.8, turn: ((time * 1.5) % 1) * TAU },
        { pose: { left: s(time * 16) > 0 ? 1 : 0.3, right: s(time * 16) > 0 ? 0.3 : 1, tilt: s(time * 8) * 0.25, stride: s(time * 16) * 0.5 }, air: jump * 0.22 },
      ][way % 3]!;
    }
    case 'sad': {
      const fall = clamp01(t * 2.2);
      return [
        // Slumped; shaking their head; or flat on the floor.
        { pose: { left: -0.9 * fall, right: -0.9 * fall, bend: 0.75 * fall, squash: 1 - 0.16 * fall }, air: 0 },
        { pose: { left: 0.7 * fall, right: 0.7 * fall, bend: 0.35 * fall, twist: s(time * 6) * 0.45, squash: 1 - 0.1 * fall }, air: 0 },
        { pose: { squash: 1 - 0.42 * fall, left: 0.1, right: 0.1, bend: 0.3 }, air: 0 },
      ][way % 3]!;
    }
    // Caught: hands up, then playing to the crowd.
    case 'caught': return t < 1.3
      ? { pose: { left: 1, right: 1, squash: 1.1 + s(t * 30) * 0.03, bend: -0.3 }, air: t < 0.4 ? hop(t / 0.4) * 0.8 : 0 }
      : { pose: { left: 0.45 + s(time * 3.4) * 0.35, right: 0.45 - s(time * 3.4) * 0.35, twist: s(time * 1.7) * 0.45, tilt: s(time * 3.4) * 0.1, bend: -0.08 }, air: Math.abs(s(time * 3.4)) * 0.05 };
    case 'dance': {
      const b = time * 4.2;
      return [
        { pose: { left: 0.5 + s(b) * 0.5, right: 0.5 - s(b) * 0.5, tilt: s(b) * 0.28, squash: 1 + s(b * 2) * 0.06, stride: s(b) * 0.3 }, air: Math.abs(s(b)) * 0.12 },
        { pose: { left: 0.9, right: 0.9, twist: s(b * 0.5) * 0.9, squash: 0.95 + Math.abs(s(b)) * 0.1 }, air: Math.abs(s(b)) * 0.2 },
        { pose: { left: 0.35, right: 0.35, tilt: s(b * 0.5) * 0.4, stride: s(b) * 0.7, squash: 1 + s(b * 2) * 0.04 }, air: Math.abs(s(b)) * 0.08 },
        { pose: { left: s(b) * 0.9, right: s(b) * 0.9, bend: s(b * 0.5) * 0.35, squash: 0.96 + Math.abs(s(b * 0.5)) * 0.12 }, air: 0, turn: Math.floor(b / TAU) % 4 === 3 ? (b % TAU) : 0 },
      ][way % 4]!;
    }
    case 'asleep': return { pose: { bend: 0.4 + s(time * 1.2) * 0.05, squash: 0.86 + s(time * 1.2) * 0.02, left: -0.7, right: -0.7, tilt: 0.22 }, air: 0, sleep: 1 };
    case 'idle': return { pose: { tilt: s(time * 0.9) * 0.07, twist: s(time * 0.55) * 0.25, squash: 1 + s(time * 1.9) * 0.015, right: s(time * 0.45) > 0.9 ? 0.8 + s(time * 12) * 0.2 : 0.05 }, air: 0 };
  }
}

export function createCast(options: {
  scene: THREE.Scene;
  make: (player: { color: number; face: number }, radius: number) => AlienModel;
  label: (text: string) => THREE.Object3D;
  dispose: (object: THREE.Object3D) => void;
  still: boolean;
}) {
  const stage = new THREE.Group();
  options.scene.add(stage);
  const players = new Map<string, Player>();
  /** Which stretch of the floor they line up along, in world units, so nobody stands behind the scoreboard. */
  let across: [number, number] = [-6, 4];
  const step = new THREE.Vector3();

  /** Two gently curved rows, the second standing in the gaps of the first. */
  function arrange() {
    const all = [...players.values()].filter((p) => !p.leaving && !p.actor.star);
    const [from, to] = across;
    const rows = all.length > 11 ? 2 : 1;
    const front = Math.ceil(all.length / rows);
    all.forEach((p, i) => {
      const row = i < front ? 0 : 1;
      const n = row ? all.length - front : front;
      const k = (i - row * front + 0.5) / n;
      // A few people stand together in the middle, not strung out along the edge.
      const width = Math.min(to - from, n * 1.55);
      const x = (from + to) / 2 + (k - 0.5) * width;
      p.mark.set(x, FLOOR, (row ? 0.2 : 1.7) - Math.abs(k - 0.5) * 0.5);
      p.heading = -x * 0.05;
    });
    // Whoever this moment is about steps forward, or out to the middle.
    const stars = [...players.values()].filter((p) => !p.leaving && p.actor.star);
    // The others shuffle aside to make room.
    if (stars.length) for (const p of all) {
      const off = p.mark.x - (from + to) / 2;
      const room = 0.55 + stars.length * 0.85;
      if (Math.abs(off) < room * 2) p.mark.x = (from + to) / 2 + Math.sign(off || (p.beat - 0.5)) * (room + Math.abs(off) * 0.55);
    }
    stars.forEach((p, i) => {
      p.mark.set((from + to) / 2 + (i - (stars.length - 1) / 2) * 1.9, FLOOR, 2.3);
      p.heading = 0;
    });
  }

  return {
    /** Everyone who should be on stage, and how they are taking it. */
    set(actors: Actor[], room: [number, number]) {
      across = room;
      const now = performance.now() / 1000;
      const here = new Set(actors.map((a) => a.id));
      for (const [id, p] of players) if (!here.has(id) && !p.leaving) {
        p.leaving = true;
        p.mark.set(Math.sign(p.root.position.x || 1) * 12, FLOOR, 1);
      }
      actors.forEach((actor, i) => {
        let p = players.get(actor.id);
        const look = `${actor.color}:${actor.face}:${actor.name}`;
        if (p && `${p.actor.color}:${p.actor.face}:${p.actor.name}` !== look) {
          options.dispose(p.root);
          players.delete(actor.id);
          p = undefined;
        }
        if (!p) {
          const root = new THREE.Group();
          const alien = options.make(actor, SIZE);
          const label = options.label(actor.name);
          label.position.y = SIZE * 2.35;
          label.scale.multiplyScalar(0.62);
          alien.group.position.y = SIZE * 0.88;
          root.add(alien.group, label);
          // On from the wings.
          root.position.set(i % 2 ? 11 : -11, FLOOR, 1.5);
          stage.add(root);
          p = { actor, alien, label, root, mark: new THREE.Vector3(), heading: 0, mood: actor.mood, since: now, way: vary(actor.mood, 12), beat: (actor.face * 0.618) % 1, walking: 0, leaving: false, sleep: 0 };
          players.set(actor.id, p);
        }
        p.leaving = false;
        p.actor = actor;
        if (p.mood !== actor.mood) {
          p.mood = actor.mood;
          // Not everyone at the same instant: a crowd ripples.
          p.since = now + p.beat * 0.25;
          p.way = vary(actor.mood, 12);
        }
      });
      arrange();
    },
    /** Where to point a light at somebody. */
    find(id: string, into: THREE.Vector3): boolean {
      const p = players.get(id);
      if (p) into.copy(p.root.position).setY(FLOOR + SIZE);
      return !!p;
    },
    update(dt: number) {
      const now = performance.now() / 1000;
      for (const [id, p] of players) {
        step.subVectors(p.mark, p.root.position);
        const far = Math.hypot(step.x, step.z);
        if (p.leaving && far < 0.4) {
          options.dispose(p.root);
          players.delete(id);
          continue;
        }
        // Walks there, quicker the further it is, and slows down to arrive.
        const pace = options.still ? 1e3 : Math.min(far * 3.2, 1.6 + far * 0.8);
        const go = far > 0.03;
        if (go) p.root.position.addScaledVector(step, Math.min(1, (pace * dt) / far));
        const stepping = clamp01(far * 2.5);
        p.walking += pace * dt * (go ? 5.2 : 0);
        const t = Math.max(0, now - p.since);
        const { pose, air, turn = 0, sleep = 0 } = act(p.mood, options.still ? 1 : t, p.way, p.beat);
        const goal: Pose = { ...AT_EASE, ...pose };
        if (stepping > 0.1) {
          const s = Math.sin(p.walking);
          goal.stride += (s * 0.85 - goal.stride) * stepping;
          goal.swing += (-s * 0.6) * stepping;
          goal.squash += Math.abs(Math.cos(p.walking)) * 0.05 * stepping;
          goal.tilt += s * 0.08 * stepping;
        }
        const ease = 1 - Math.exp(-dt * 12);
        for (const k of POSES) p.alien.pose[k] += (goal[k] - p.alien.pose[k]) * ease;
        p.sleep += (sleep - p.sleep) * (1 - Math.exp(-dt * 4));
        p.alien.sleep(p.sleep);
        p.alien.nerve(p.mood === 'nervous' ? 1 : 0);
        p.alien.group.position.y = SIZE * 0.88 + (air + Math.abs(Math.sin(p.walking)) * 0.09 * stepping) * SIZE * 1.6;
        // Faces where it is going, then turns back to the audience.
        const facing = stepping > 0.35 ? Math.atan2(step.x, step.z + 0.8) * 0.85 : p.heading;
        const spin = p.alien.group.rotation;
        spin.y += (facing - (spin.y - (p.alien.group.userData.turn ?? 0))) * (1 - Math.exp(-dt * 8));
        spin.y += turn - (p.alien.group.userData.turn ?? 0);
        p.alien.group.userData.turn = turn;
        p.label.position.y = SIZE * 2.3 + air * SIZE * 1.2;
      }
    },
    show(on: boolean) { stage.visible = on; },
    dispose() {
      players.clear();
    },
  };
}
