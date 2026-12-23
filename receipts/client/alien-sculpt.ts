// The players, sculpted. Each alien is a handful of soft shapes melted into one skin (a signed
// distance field, turned into a mesh), with its colours, eyes and wobble baked into the vertices.
// Nothing in here touches the screen or three.js, so it can run in a worker: see alien3d.ts.
import { ALIENS, type Alien } from '../shared/aliens.ts';
import { AVATAR_COLORS } from '../shared/types.ts';

type V = [number, number, number];
/** What a shape is made of. */
const enum Tone { Skin, Pale, Accent, Dark, Bone }
interface Shape {
  /** Distance from a point to its surface; negative inside. */
  d: (x: number, y: number, z: number) => number;
  /** How softly it melts into the rest. */
  k: number;
  tone: Tone;
  /** 0 stands still, 1 waves about. */
  sway: number;
  /** Limbs turn at the joint when the alien moves. */
  part?: 'arm' | 'leg';
  carve?: boolean;
}

// ── Shapes ─────────────────────────────────────────────────────────────────

const ellipsoid = ([cx, cy, cz]: V, [rx, ry, rz]: V) => (x: number, y: number, z: number) => {
  const px = (x - cx) / rx;
  const py = (y - cy) / ry;
  const pz = (z - cz) / rz;
  const a = Math.hypot(px, py, pz);
  const b = Math.hypot(px / rx, py / ry, pz / rz);
  return b < 1e-6 ? -Math.min(rx, ry, rz) : (a * (a - 1)) / b;
};

/** A limb from one point to another, `ra` thick at the start and `rb` at the end. */
const limb = (a: V, b: V, ra: number, rb: number) => {
  const [bx, by, bz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = bx * bx + by * by + bz * bz;
  return (x: number, y: number, z: number) => {
    const [px, py, pz] = [x - a[0], y - a[1], z - a[2]];
    const h = Math.min(1, Math.max(0, (px * bx + py * by + pz * bz) / len));
    return Math.hypot(px - bx * h, py - by * h, pz - bz * h) - (ra + (rb - ra) * h);
  };
};

const box = ([cx, cy, cz]: V, [hx, hy, hz]: V, round: number) => (x: number, y: number, z: number) => {
  const qx = Math.abs(x - cx) - hx + round;
  const qy = Math.abs(y - cy) - hy + round;
  const qz = Math.abs(z - cz) - hz + round;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - round;
};

/** The same thing on both sides. */
const pair = (d: Shape['d']): Shape['d'] => (x, y, z) => d(Math.abs(x), y, z);

const melt = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

// ── Anatomy ────────────────────────────────────────────────────────────────

interface Face { eyeY: number; eyeR: number; spread: number; mouthY: number; mouthW: number; crownY: number; crownX: number; crownZ?: number; tops?: V[] }
/** Where the arms and legs turn: out from the middle, how high, and how far forward; and the hips. */
export interface Joints { arm: V; hip: number;
  /** How far the arms can be raised from where they rest, and lowered, in radians. */
  up: number; down: number }
interface Build { shapes: Shape[]; face: Face; joints: Pick<Joints, 'arm' | 'hip'>; heads?: number[] }

const skin = (d: Shape['d'], k = 0.18, tone = Tone.Skin, sway = 0): Shape => ({ d, k, tone, sway });

const part = (name: 'arm' | 'leg', shapes: Shape[]): Shape[] => shapes.map((s) => ({ ...s, part: name }));

/** Two stubby legs with round feet. */
const legs = (x: number, top: number, thick: number): Shape[] => part('leg', [
  skin(pair(limb([x, top, 0], [x * 1.05, -0.88, 0.02], thick, thick * 0.92)), 0.16),
  skin(pair(ellipsoid([x * 1.1, -0.92, 0.1], [thick * 1.35, 0.1, thick * 1.75])), 0.09, Tone.Accent),
]);
/** Two arms ending in little mitten hands. */
const arms = (from: V, to: V, thick: number): Shape[] => {
  const dx = to[0] - from[0];
  return part('arm', [
    skin(pair(limb(from, [from[0] + dx * 0.6, (from[1] + to[1]) / 2 - 0.05, to[2] * 0.5], thick, thick * 0.85)), 0.12, Tone.Skin, 0.35),
    skin(pair(limb([from[0] + dx * 0.6, (from[1] + to[1]) / 2 - 0.05, to[2] * 0.5], to, thick * 0.85, thick * 0.8)), 0.1, Tone.Skin, 0.7),
    skin(pair(ellipsoid(to, [thick * 1.45, thick * 1.35, thick * 1.2])), 0.08, Tone.Accent, 0.9),
    skin(pair(limb(to, [to[0] - thick * 1.2, to[1] + thick * 1.7, to[2] + thick * 0.7], thick * 0.6, thick * 0.5)), 0.06, Tone.Accent, 0.9),
  ]);
};

const cap = ellipsoid([0, 0.3, 0], [0.92, 0.62, 0.88]);
const trunk = limb([0, -0.72, 0], [0, 0.42, 0], 0.4, 0.4);

function build(body: Alien['body']): Build {
  switch (body) {
    case 'blob': return {
      joints: { arm: [0.6, -0.1, 0.05], hip: -0.6 },
      shapes: [skin(ellipsoid([0, -0.2, 0], [0.72, 0.62, 0.6])), skin(ellipsoid([0, 0.28, 0.02], [0.55, 0.5, 0.48]), 0.35), ...legs(0.3, -0.6, 0.17), ...arms([0.6, -0.1, 0.05], [0.88, -0.42, 0.28], 0.115)],
      face: { eyeY: 0.36, eyeR: 0.2, spread: 0.23, mouthY: -0.06, mouthW: 0.28, crownY: 0.7, crownX: 0.24 },
    };
    case 'ball': return {
      joints: { arm: [0.66, 0, 0.1], hip: -0.5 },
      shapes: [skin(ellipsoid([0, 0.05, 0], [0.74, 0.72, 0.68])), ...legs(0.27, -0.5, 0.12), ...arms([0.66, 0.0, 0.1], [0.94, 0.32, 0.26], 0.085)],
      face: { eyeY: 0.2, eyeR: 0.34, spread: 0.3, mouthY: -0.33, mouthW: 0.3, crownY: 0.62, crownX: 0.38 },
    };
    case 'grey': return {
      joints: { arm: [0.24, -0.33, 0], hip: -0.6 },
      shapes: [
        skin(ellipsoid([0, 0.5, 0], [0.62, 0.5, 0.52])), skin(ellipsoid([0, 0.12, 0.08], [0.32, 0.3, 0.32]), 0.3),
        skin(limb([0, 0.0, 0], [0, -0.3, 0], 0.11, 0.13), 0.14), skin(ellipsoid([0, -0.45, 0], [0.27, 0.3, 0.21]), 0.16),
        ...legs(0.15, -0.6, 0.095), ...arms([0.24, -0.33, 0], [0.52, -0.62, 0.2], 0.07),
      ],
      face: { eyeY: 0.4, eyeR: 0.23, spread: 0.27, mouthY: 0.02, mouthW: 0.13, crownY: 0.9, crownX: 0.24 },
    };
    case 'pear': return {
      joints: { arm: [0.5, -0.05, 0.05], hip: -0.7 },
      shapes: [skin(ellipsoid([0, -0.38, 0], [0.7, 0.52, 0.6])), skin(ellipsoid([0, 0.3, 0], [0.44, 0.5, 0.42]), 0.5), ...legs(0.32, -0.7, 0.16), ...arms([0.5, -0.05, 0.05], [0.76, 0.28, 0.24], 0.09)],
      face: { eyeY: 0.4, eyeR: 0.21, spread: 0.19, mouthY: 0.02, mouthW: 0.24, crownY: 0.74, crownX: 0.18 },
    };
    case 'squid': return {
      joints: { arm: [0, 0, 0], hip: -0.2 },
      shapes: [
        skin(ellipsoid([0, 0.36, 0], [0.62, 0.6, 0.56])), skin(ellipsoid([0, -0.12, 0], [0.42, 0.28, 0.4]), 0.25),
        ...Array.from({ length: 7 }, (_, i): Shape[] => {
          const a = (i / 7) * Math.PI * 2 + 0.22;
          const [sx, cz] = [Math.sin(a), Math.cos(a)];
          const knee: V = [sx * 0.5, -0.62, cz * 0.46];
          return part('leg', [
            skin(limb([sx * 0.26, -0.2, cz * 0.24], knee, 0.13, 0.105), 0.12, Tone.Skin, 0.25),
            skin(limb(knee, [sx * 0.74, -0.88, cz * 0.66], 0.105, 0.075), 0.07, Tone.Skin, 0.4),
            skin(limb([sx * 0.74, -0.88, cz * 0.66], [sx * 0.88, -0.7, cz * 0.78], 0.075, 0.05), 0.06, Tone.Accent, 0.9),
          ]);
        }).flat(),
      ],
      face: { eyeY: 0.3, eyeR: 0.23, spread: 0.26, mouthY: -0.1, mouthW: 0.16, crownY: 0.84, crownX: 0.3 },
    };
    case 'slug': return {
      joints: { arm: [0.38, -0.12, 0.2], hip: -1 },
      shapes: [
        skin(ellipsoid([0, -0.75, -0.1], [0.62, 0.24, 0.8])), skin(limb([0, -0.6, 0.05], [0, 0.25, 0.12], 0.46, 0.38), 0.4),
        skin(limb([0, -0.8, -0.6], [0, -0.86, -1.05], 0.2, 0.06), 0.3), ...arms([0.38, -0.12, 0.2], [0.62, -0.36, 0.46], 0.08),
      ],
      face: { eyeY: 0.26, eyeR: 0.19, spread: 0.19, mouthY: -0.1, mouthW: 0.24, crownY: 0.5, crownX: 0.2, crownZ: 0.12 },
    };
    case 'twins': return {
      joints: { arm: [0.52, -0.38, 0.05], hip: -0.7 },
      shapes: [
        skin(ellipsoid([0, -0.42, 0], [0.62, 0.46, 0.5])), skin(pair(limb([0.24, -0.2, 0], [0.42, 0.3, 0], 0.2, 0.17)), 0.2),
        skin(pair(ellipsoid([0.45, 0.45, 0.02], [0.37, 0.35, 0.36])), 0.12), ...legs(0.28, -0.7, 0.15), ...arms([0.52, -0.38, 0.05], [0.84, -0.55, 0.26], 0.09),
      ],
      heads: [-0.45, 0.45],
      face: { eyeY: 0.52, eyeR: 0.14, spread: 0.13, mouthY: 0.28, mouthW: 0.16, crownY: 0.74, crownX: 0.12 },
    };
    case 'mushroom': return {
      joints: { arm: [0.38, -0.25, 0.08], hip: -0.7 },
      shapes: [
        skin(limb([0, -0.6, 0], [0, 0.2, 0], 0.42, 0.36), 0.2, Tone.Pale),
        // A dome with the underside scooped out.
        skin((x, y, z) => -melt(-cap(x, y, z), -(0.24 - y + (x * x + z * z) * 0.12), 0.12) - 0.04, 0.1, Tone.Skin),
        ...legs(0.22, -0.7, 0.14), ...arms([0.38, -0.25, 0.08], [0.68, -0.5, 0.28], 0.08),
      ],
      face: { eyeY: 0.0, eyeR: 0.155, spread: 0.17, mouthY: -0.3, mouthW: 0.2, crownY: 0.86, crownX: 0.3 },
    };
    case 'star': return {
      joints: { arm: [0.35, 0.12, 0], hip: -0.3 },
      shapes: [
        skin(ellipsoid([0, 0, 0], [0.5, 0.5, 0.42])),
        ...[0, 1, 2, 3, 4].map((i) => {
          const a = (i / 5) * Math.PI * 2;
          const tip: V = [Math.sin(a) * 0.92, Math.cos(a) * 0.92 - 0.02, 0.06];
          return { ...skin(limb([0, 0, 0], tip, 0.4, 0.13), 0.16, Tone.Skin, 0.4), part: i === 1 || i === 4 ? 'arm' : i ? 'leg' : undefined } as Shape;
        }),
      ],
      face: { eyeY: 0.14, eyeR: 0.19, spread: 0.2, mouthY: -0.2, mouthW: 0.24, crownY: 0.88, crownX: 0.05 },
    };
    case 'grub': return {
      joints: { arm: [0.45, -0.2, 0.1], hip: -1 },
      shapes: [
        skin(ellipsoid([0, 0.38, 0.12], [0.5, 0.46, 0.46])), skin(ellipsoid([0, -0.08, 0], [0.48, 0.28, 0.42]), 0.07), skin(ellipsoid([0, -0.42, -0.02], [0.54, 0.3, 0.48]), 0.07),
        skin(ellipsoid([0, -0.76, 0], [0.5, 0.26, 0.46]), 0.07), ...arms([0.42, -0.06, 0.1], [0.72, 0.08, 0.34], 0.075), ...arms([0.48, -0.42, 0.1], [0.78, -0.42, 0.34], 0.075),
      ],
      face: { eyeY: 0.47, eyeR: 0.18, spread: 0.24, mouthY: 0.14, mouthW: 0.2, crownY: 0.76, crownX: 0.2, crownZ: 0.1 },
    };
    case 'ghost': return {
      joints: { arm: [0.5, -0.02, 0.1], hip: -1 },
      shapes: [
        skin((x, y, z) => {
          // A sheet: a dome that widens into a wavy hem.
          const a = Math.atan2(x, z);
          const drop = Math.max(0, 0.35 - y);
          const r = 0.5 + drop * 0.22 + Math.sin(a * 6) * drop * 0.05;
          const side = Math.hypot(x, z) - r;
          const dome = Math.hypot(x, Math.max(0, y - 0.35), z) - 0.5;
          return -melt(-(y > 0.35 ? dome : side), -(-0.76 + Math.sin(a * 6) * 0.08 - y), 0.1) * 0.8 - 0.04;
        }, 0.2, Tone.Skin, 0.15),
        ...arms([0.5, -0.02, 0.1], [0.84, 0.18, 0.3], 0.1),
      ],
      face: { eyeY: 0.42, eyeR: 0.19, spread: 0.21, mouthY: 0.02, mouthW: 0.18, crownY: 0.82, crownX: 0.26 },
    };
    case 'lizard': return {
      joints: { arm: [0.36, -0.12, 0.12], hip: -0.6 },
      shapes: [
        skin(ellipsoid([0, -0.32, -0.06], [0.48, 0.5, 0.44])), skin(limb([0, 0.0, 0], [0, 0.4, 0.05], 0.27, 0.27), 0.25), skin(ellipsoid([0, 0.5, 0.06], [0.42, 0.36, 0.4]), 0.15),
        skin(ellipsoid([0, 0.36, 0.4], [0.33, 0.21, 0.3]), 0.16), skin(limb([0, -0.6, -0.3], [0.35, -0.82, -0.75], 0.22, 0.12), 0.2, Tone.Skin, 0.2), skin(limb([0.35, -0.82, -0.75], [0.75, -0.6, -0.7], 0.12, 0.05), 0.1, Tone.Accent, 0.7),
        ...legs(0.28, -0.6, 0.17), ...arms([0.36, -0.12, 0.12], [0.5, -0.24, 0.46], 0.08),
      ],
      face: { eyeY: 0.62, eyeR: 0.17, spread: 0.23, mouthY: 0.3, mouthW: 0.24, crownY: 0.82, crownX: 0.2 },
    };
    case 'cube': return {
      joints: { arm: [0.6, -0.1, 0.1], hip: -0.6 },
      shapes: [skin(box([0, -0.02, 0], [0.62, 0.64, 0.52], 0.2), 0.1), ...legs(0.32, -0.6, 0.15), ...arms([0.6, -0.1, 0.1], [0.9, -0.34, 0.32], 0.1)],
      face: { eyeY: 0.22, eyeR: 0.18, spread: 0.29, mouthY: -0.18, mouthW: 0.3, crownY: 0.6, crownX: 0.36 },
    };
    case 'bird': return {
      joints: { arm: [0.44, -0.1, 0], hip: -0.7 },
      shapes: [
        skin(ellipsoid([0, -0.28, -0.04], [0.52, 0.52, 0.5])), skin(limb([0, 0, 0], [0, 0.42, 0.04], 0.25, 0.26), 0.25), skin(ellipsoid([0, 0.52, 0.06], [0.42, 0.38, 0.4]), 0.15),
        // The beak, upper and lower.
        skin(limb([0, 0.4, 0.36], [0, 0.3, 0.86], 0.17, 0.04), 0.05, Tone.Bone), skin(limb([0, 0.3, 0.34], [0, 0.18, 0.66], 0.11, 0.035), 0.03, Tone.Bone),
        // Wings, folded out.
        ...part('arm', [skin(pair(limb([0.44, -0.08, -0.02], [0.92, -0.3, 0.02], 0.17, 0.07)), 0.12, Tone.Skin, 0.6), skin(pair(limb([0.46, -0.22, -0.02], [0.8, -0.52, 0.02], 0.13, 0.06)), 0.1, Tone.Accent, 0.6)]),
        skin(limb([0, -0.45, -0.42], [0, -0.2, -0.85], 0.16, 0.08), 0.12, Tone.Accent, 0.4),
        ...part('leg', [skin(pair(limb([0.2, -0.7, 0], [0.2, -0.9, 0.02], 0.07, 0.06)), 0.08, Tone.Bone), ...[-0.12, 0, 0.12].map((o) => skin(pair(limb([0.2, -0.93, 0.02], [0.2 + o, -0.95, 0.26], 0.06, 0.045)), 0.05, Tone.Bone))]),
      ],
      face: { eyeY: 0.6, eyeR: 0.18, spread: 0.24, mouthY: 0.3, mouthW: 0.1, crownY: 0.86, crownX: 0.12 },
    };
    case 'cactus': return {
      joints: { arm: [0.36, -0.1, 0], hip: -1 },
      shapes: [
        skin((x, y, z) => trunk(x, y, z) + Math.cos(Math.atan2(x, z) * 10) * 0.018),
        ...part('arm', [skin(limb([0.36, -0.2, 0], [0.74, -0.16, 0.04], 0.13, 0.14), 0.1), skin(limb([0.74, -0.16, 0.04], [0.78, 0.26, 0.06], 0.15, 0.14), 0.08, Tone.Skin, 0.3),
        skin(limb([-0.36, 0.02, 0], [-0.7, 0.06, 0.04], 0.12, 0.13), 0.1), skin(limb([-0.7, 0.06, 0.04], [-0.72, 0.52, 0.06], 0.14, 0.13), 0.08, Tone.Skin, 0.3)]),
        skin(pair(ellipsoid([0.2, -0.95, 0.1], [0.18, 0.1, 0.24])), 0.08, Tone.Accent),
      ],
      face: { eyeY: 0.34, eyeR: 0.18, spread: 0.18, mouthY: 0.0, mouthW: 0.22, crownY: 0.78, crownX: 0.16 },
    };
  }
}

function crown(top: Alien['top'], face: Face, side: number): Shape[] {
  const { crownY: y, crownX: x, crownZ: z = 0 } = face;
  const at = (d: Shape['d']): Shape['d'] => (side ? (px, py, pz) => d(Math.abs(px - side), py, pz) : pair(d));
  const one = (d: Shape['d']): Shape['d'] => (side ? (px, py, pz) => d(px - side, py, pz) : d);
  switch (top) {
    case 'antennae': return [
      skin(at(limb([x, y - 0.12, z], [x * 1.35, y + 0.2, z + 0.02], 0.05, 0.036)), 0.09, Tone.Skin, 0.6),
      skin(at(ellipsoid([x * 1.42, y + 0.28, z + 0.03], [0.095, 0.095, 0.095])), 0.04, Tone.Accent, 1),
    ];
    case 'bulbs': return [
      skin(at(limb([x, y - 0.12, z], [x * 1.1, y + 0.1, z], 0.075, 0.06)), 0.1, Tone.Skin, 0.4),
      skin(at(ellipsoid([x * 1.15, y + 0.22, z], [0.15, 0.17, 0.15])), 0.06, Tone.Accent, 0.8),
    ];
    case 'horns': return [
      skin(at(limb([x, y - 0.14, z], [x * 1.55 + 0.06, y + 0.12, z], 0.12, 0.075)), 0.06, Tone.Bone),
      skin(at(limb([x * 1.55 + 0.06, y + 0.12, z], [x * 1.4 + 0.04, y + 0.36, z + 0.05], 0.078, 0.018)), 0.05, Tone.Bone),
    ];
    case 'ears': return [
      skin(at(limb([x, y - 0.14, z], [x * 1.9, y + 0.3, z - 0.04], 0.15, 0.07)), 0.12, Tone.Skin, 0.5),
      skin(at(limb([x * 1.1, y - 0.04, z + 0.1], [x * 1.8, y + 0.24, z + 0.05], 0.07, 0.03)), 0.04, Tone.Pale, 0.5),
    ];
    case 'crest': return [0, 1, 2, 3].map((i) => {
      const a = -0.25 + i * 0.5;
      return skin(one(limb([0, y - 0.08 - i * i * 0.022, z + 0.12 - i * 0.14], [0, y + Math.cos(a) * 0.3 - i * 0.05, z + 0.1 - i * 0.2 - Math.sin(a) * 0.14], 0.085, 0.05)), 0.07, Tone.Accent, 0.5);
    });
    case 'spikes': return [0, 1, 2, 3, 4].map((i) => skin(one(limb([0, y - 0.05 - i * i * 0.05, z - i * 0.13], [0, y + 0.2 - i * i * 0.05, z - 0.06 - i * 0.2], 0.085 - i * 0.006, 0.012)), 0.05, Tone.Bone));
    case 'curls': return [
      skin(one(limb([0, y - 0.1, z], [0.03, y + 0.16, z], 0.07, 0.055)), 0.1, Tone.Skin, 0.4),
      ...[0, 1, 2, 3, 4].map((i) => {
        const p = (n: number): V => { const a = n * 0.95; const r = 0.15 - n * 0.018; return [0.18 - Math.cos(a) * r, y + 0.17 + Math.sin(a) * r, z]; };
        return skin(one(limb(p(i), p(i + 1), 0.055 - i * 0.004, 0.051 - i * 0.004)), 0.03, Tone.Accent, 0.8);
      }),
    ];
    case 'none': return [];
  }
}

/** Where the eyes go: across, up, and how big, relative to the usual. */
const EYES: Record<number, [number, number, number][]> = {
  1: [[0, 0, 1.45]],
  2: [[-1, 0, 1], [1, 0, 1]],
  3: [[-1.12, -0.12, 0.8], [0, 0.5, 0.95], [1.12, -0.12, 0.8]],
  4: [[-1.25, 0.05, 0.72], [-0.42, 0.42, 0.72], [0.42, 0.42, 0.72], [1.25, 0.05, 0.72]],
  5: [[0, 0.1, 0.85], [-1.15, 0.35, 0.5], [1.15, 0.35, 0.5], [-0.95, -0.62, 0.42], [0.95, -0.62, 0.42]],
};

interface Eye { at: V; r: number }

function sculpt(alien: Alien) {
  const { shapes, face, heads } = build(alien.body);
  const eyes: Eye[] = [];
  const field = (list: Shape[]) => (x: number, y: number, z: number) => list.reduce((d, s) => melt(d, s.d(x, y, z), s.k), 9);
  const flesh = field(shapes);
  /** How far forward the surface is, straight ahead at this height. */
  const front = (x: number, y: number) => {
    let z = 1.6;
    for (let i = 0; i < 40; i++) {
      const d = flesh(x, y, z);
      if (d < 0.004) break;
      z -= Math.max(0.004, d * 0.7);
      if (z < -0.8) return 0;
    }
    return z;
  };
  for (const side of heads ?? [0]) {
    shapes.push(...crown(alien.top, face, side));
    const spread = alien.eyes === 1 ? 0 : face.spread;
    for (const [ex, ey, size] of EYES[alien.eyes]!) {
      const r = face.eyeR * size * (alien.eyes === 1 && face.eyeR > 0.3 ? 0.8 : 1);
      const [x, y] = [side + ex * spread, face.eyeY + ey * face.eyeR * 1.1];
      const at: V = [x, y, front(x, y) - r * 0.42];
      eyes.push({ at, r });
      // The brow and cheek swell around each eye, so it sits in the face and not on it.
      shapes.push(skin(ellipsoid([x, y, at[2] - r * 0.18], [r * 1.18, r * 1.18, r * 1.02]), 0.1));
    }
    if (alien.mouth === 'none') continue;
    const w = face.mouthW * (alien.mouth === 'ooh' ? 0.5 : alien.mouth === 'smirk' ? 0.8 : 1);
    const h = { smile: 0.05, smirk: 0.04, ooh: w * 1.15, grin: 0.13, fangs: 0.1, none: 0 }[alien.mouth];
    const mz = front(side, face.mouthY);
    const lift = alien.mouth === 'ooh' ? 0 : 0.34 / w;
    const tilt = alien.mouth === 'smirk' ? 0.35 : 0;
    /** Bends space so that a plain oval comes out as a smile that follows the curve of the face. */
    const bent = (d: Shape['d']): Shape['d'] => (x, y, z) => { const u = x - side; return d(u, y - lift * u * u - tilt * u, z + u * u * 0.55); };
    shapes.push({ ...skin(bent(ellipsoid([0, face.mouthY, mz + 0.02], [w, h, 0.17])), 0.035, Tone.Dark), carve: true });
    if (alien.mouth === 'grin') {
      // A row of blunt teeth along the top.
      for (let i = -2; i <= 2; i++) shapes.push(skin(bent(box([i * w * 0.34, face.mouthY + h * 0.62, mz - 0.03], [w * 0.155, h * 0.42, 0.045], 0.025)), 0.008, Tone.Bone));
    }
    if (alien.mouth === 'fangs') for (const s of [-1, 1]) {
      shapes.push(skin(bent(limb([s * w * 0.5, face.mouthY + h * 0.8, mz - 0.02], [s * w * 0.46, face.mouthY - h * 0.75, mz + 0.02], 0.05, 0.012)), 0.008, Tone.Bone));
      shapes.push(skin(bent(limb([s * w * 0.18, face.mouthY + h * 0.95, mz - 0.03], [s * w * 0.17, face.mouthY + h * 0.05, mz], 0.034, 0.01)), 0.008, Tone.Bone));
    }
  }
  return { shapes, eyes };
}

// ── From shapes to a mesh ──────────────────────────────────────────────────

const LOW: V = [-1.35, -1.12, -1.2];
const SPAN: V = [2.7, 2.55, 2.3];

interface Surface { points: number[]; normals: number[]; faces: number[]; tones: number[]; sway: number[]; rig: number[]; eyes: Eye[] }

/** Surface nets: one vertex in every cell the skin passes through, placed where it crosses. */
function skinOf(alien: Alien, cells: number): Surface {
  const { shapes, eyes } = sculpt(alien);
  const step = SPAN[1] / cells;
  const [nx, ny, nz] = SPAN.map((s) => Math.ceil(s / step) + 1) as V;
  const dist = (x: number, y: number, z: number, list = shapes) => {
    let d = 9;
    for (const s of list) {
      const n = s.d(x, y, z);
      d = s.carve ? -melt(-d, n, s.k) : melt(d, n, s.k);
    }
    return d;
  };
  const grid = new Float32Array(nx * ny * nz).fill(1);
  const id = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  // Most of the box is empty or solid: look at the middle of each block, and skip those far from the skin.
  const B = 6;
  const nearby = new Map<number, Shape[]>();
  for (let k = 0; k < nz; k += B) for (let j = 0; j < ny; j += B) for (let i = 0; i < nx; i += B) {
    const [x, y, z] = [LOW[0] + (i + B / 2) * step, LOW[1] + (j + B / 2) * step, LOW[2] + (k + B / 2) * step];
    const mid = dist(x, y, z);
    const far = Math.abs(mid) > B * step * 1.35 + 0.08;
    // Shapes out of reach of this block can't touch the skin inside it.
    const near = far ? shapes : shapes.filter((s) => s.d(x, y, z) < B * step * 1.9 + s.k + 0.12);
    if (!far) nearby.set(id(i, j, k), near);
    for (let c = k; c < Math.min(k + B, nz); c++) for (let b = j; b < Math.min(j + B, ny); b++) for (let a = i; a < Math.min(i + B, nx); a++) {
      grid[id(a, b, c)] = far ? mid : dist(LOW[0] + a * step, LOW[1] + b * step, LOW[2] + c * step, near);
    }
  }
  const out: Surface = { points: [], normals: [], faces: [], tones: [], sway: [], rig: [], eyes };
  const index = new Int32Array(nx * ny * nz).fill(-1);
  const corner = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let mask = 0;
    for (let n = 0; n < 8; n++) {
      corner[n] = grid[id(i + (n & 1), j + ((n >> 1) & 1), k + (n >> 2))]!;
      if (corner[n]! < 0) mask |= 1 << n;
    }
    if (mask === 0 || mask === 255) continue;
    let [px, py, pz, count] = [0, 0, 0, 0];
    for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) {
      if (a & bit) continue;
      const b = a | bit;
      if (corner[a]! < 0 === corner[b]! < 0) continue;
      const f = corner[a]! / (corner[a]! - corner[b]!);
      px += (a & 1) + (bit === 1 ? f : 0);
      py += ((a >> 1) & 1) + (bit === 2 ? f : 0);
      pz += (a >> 2) + (bit === 4 ? f : 0);
      count++;
    }
    index[id(i, j, k)] = out.points.length / 3;
    out.points.push(LOW[0] + (i + px / count) * step, LOW[1] + (j + py / count) * step, LOW[2] + (k + pz / count) * step);
  }
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => (flip ? out.faces.push(a, c, b, a, d, c) : out.faces.push(a, b, c, a, c, d));
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const here = grid[id(i, j, k)]! < 0;
    if (here !== grid[id(i + 1, j, k)]! < 0) quad(index[id(i, j - 1, k - 1)]!, index[id(i, j, k - 1)]!, index[id(i, j, k)]!, index[id(i, j - 1, k)]!, !here);
    if (here !== grid[id(i, j + 1, k)]! < 0) quad(index[id(i - 1, j, k - 1)]!, index[id(i - 1, j, k)]!, index[id(i, j, k)]!, index[id(i, j, k - 1)]!, !here);
    if (here !== grid[id(i, j, k + 1)]! < 0) quad(index[id(i - 1, j - 1, k)]!, index[id(i, j - 1, k)]!, index[id(i, j, k)]!, index[id(i - 1, j, k)]!, !here);
  }
  // Pull each vertex onto the true skin, then ask the field which way it faces and what it is made of.
  const e = step * 0.35;
  for (let v = 0; v < out.points.length; v += 3) {
    let [x, y, z] = [out.points[v]!, out.points[v + 1]!, out.points[v + 2]!];
    let n: V = [0, 1, 0];
    const block = (p: number, low: number) => Math.floor(Math.floor((p - low) / step) / B) * B;
    const list = nearby.get(id(block(x, LOW[0]), block(y, LOW[1]), block(z, LOW[2]))) ?? shapes;
    for (let pass = 0; pass < 2; pass++) {
      const d = pass ? 0 : dist(x, y, z, list);
      const g: V = [dist(x + e, y, z, list) - dist(x - e, y, z, list), dist(x, y + e, z, list) - dist(x, y - e, z, list), dist(x, y, z + e, list) - dist(x, y, z - e, list)];
      const len = Math.hypot(...g) || 1;
      n = [g[0] / len, g[1] / len, g[2] / len];
      if (pass) break;
      const move = Math.max(-step * 0.5, Math.min(step * 0.5, d));
      x -= n[0] * move;
      y -= n[1] * move;
      z -= n[2] * move;
    }
    out.points[v] = x;
    out.points[v + 1] = y;
    out.points[v + 2] = z;
    out.normals.push(...n);
    const mix = [0, 0, 0, 0, 0];
    let sway = 0;
    let total = 0;
    let [arm, leg] = [0, 0];
    for (const s of list) {
      const near = Math.exp(-Math.abs(s.d(x, y, z)) * (s.tone === Tone.Dark || s.tone === Tone.Bone ? 90 : 38)) * (s.tone === Tone.Dark || s.tone === Tone.Bone ? 3 : 1);
      mix[s.tone]! += near;
      sway += near * s.sway;
      if (s.part === 'arm') arm += near;
      if (s.part === 'leg') leg += near;
      total += near;
    }
    for (const m of mix) out.tones.push(m / (total || 1));
    out.sway.push(sway / (total || 1));
    out.rig.push(arm / (total || 1), leg / (total || 1));
  }
  return out;
}

// ── Paint ──────────────────────────────────────────────────────────────────

const hash = (x: number, y: number, z: number) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
const smooth = (a: number, b: number, x: number) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

/** Round spots scattered over the skin, about `size` apart. */
function spots(x: number, y: number, z: number, size: number, seed: number) {
  const [px, py, pz] = [x / size + seed, y / size, z / size];
  let best = 0;
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
    const [i, j, k] = [Math.floor(px) + a, Math.floor(py) + b, Math.floor(pz) + c];
    if (hash(i, j, k) < 0.45) continue;
    const d = Math.hypot(px - i - 0.2 - hash(i + 9, j, k) * 0.6, py - j - 0.2 - hash(i, j + 9, k) * 0.6, pz - k - 0.2 - hash(i, j, k + 9) * 0.6);
    best = Math.max(best, 1 - smooth(0.24 + hash(i + 5, j + 5, k) * 0.16 - 0.06, 0.3 + hash(i + 5, j + 5, k) * 0.16, d));
  }
  return best;
}

// Colours in linear light, as three.js mixes them.
type RGB = [number, number, number];
const linear = (hex: string): RGB => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c < 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as RGB;
const toHsl = ([r, g, b]: RGB): RGB => {
  const [hi, lo] = [Math.max(r, g, b), Math.min(r, g, b)];
  const l = (hi + lo) / 2;
  const c = hi - lo;
  if (!c) return [0, 0, l];
  const h = hi === r ? (g - b) / c + (g < b ? 6 : 0) : hi === g ? (b - r) / c + 2 : (r - g) / c + 4;
  return [h / 6, l <= 0.5 ? c / (hi + lo) : c / (2 - hi - lo), l];
};
const fromHsl = (h: number, s: number, l: number): RGB => {
  const f = (n: number) => { const k = (n + (h % 1) * 12) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0), f(8), f(4)];
};
const blend = (into: RGB, c: RGB, k: number) => { for (let i = 0; i < 3; i++) into[i]! += (c[i]! - into[i]!) * k; };

export interface Sculpture { position: Float32Array; normal: Float32Array; color: Float32Array; eye: Float32Array; extra: Float32Array; rig: Float32Array; index: Uint32Array }

const surfaces = new Map<string, Surface>();

/** One alien in one colour, a couple of units tall with its feet at y = -1. More `cells`, finer detail. */
export function sculptAlien(face: number, colour: number, cells: number): Sculpture {
  const alien = ALIENS[face % ALIENS.length]!;
  const mould = `${face}:${cells}`;
  let s = surfaces.get(mould);
  if (!s) surfaces.set(mould, (s = skinOf(alien, cells)));

  const base = linear(AVATAR_COLORS[colour]!);
  const [hue, sat, light] = toHsl(base);
  // A partner colour that suits the player's: a third of the way round for some, close by for others.
  const accent = fromHsl(hue + [0.42, 0.12, 0.55, 0.86, 0.33][face % 5]!, 0.85, 0.55);
  const deep = fromHsl(hue + 0.94, Math.min(1, sat * 1.05), light * 0.52);
  const pale = fromHsl(hue + 0.04, sat * 0.65, 0.84);
  const dark = linear('#2a0716');
  const bone = linear('#fff0d2');
  const position = [...s.points];
  const normal = [...s.normals];
  const index = [...s.faces];
  const color: number[] = [];
  const eyeAt: number[] = [];
  const extra: number[] = [];
  const rig = [...s.rig];
  const phase = (face * 0.618) % 1;
  for (let v = 0; v < s.points.length / 3; v++) {
    const [x, y, z] = [s.points[v * 3]!, s.points[v * 3 + 1]!, s.points[v * 3 + 2]!];
    const [ny, nz] = [s.normals[v * 3 + 1]!, s.normals[v * 3 + 2]!];
    const tint: RGB = [...base];
    switch (alien.skin) {
      case 'spots': blend(tint, deep, spots(x, y, z, 0.3, face) * 0.85); break;
      case 'freckles': blend(tint, pale, spots(x, y, z, 0.17, face) * 0.8 * smooth(-0.2, 0.5, ny)); break;
      case 'stripes': blend(tint, deep, smooth(0.35, 0.55, Math.sin(y * 13 + Math.abs(x) * 5 + Math.sin(x * 6) * 0.6)) * 0.8 * (1 - smooth(0.2, 0.8, nz) * 0.75)); break;
      case 'fade': blend(tint, accent, (1 - smooth(-0.95, 0.15, y)) * 0.9); break;
      case 'belly': break;
    }
    if (alien.skin === 'belly' || alien.skin === 'stripes') blend(tint, pale, smooth(0.35, 0.75, nz) * (1 - smooth(-0.15, 0.05, y)) * smooth(0.5, 0.25, Math.abs(x)) * 0.95);
    // Darker underneath and paler on top, like something that lives in light.
    blend(tint, deep, smooth(0.1, -0.9, ny) * 0.4);
    blend(tint, pale, smooth(0.5, 1, ny) * 0.12);
    const tone = (n: number) => s.tones[v * 5 + n]!;
    for (let i = 0; i < 3; i++) color.push(tint[i]! * tone(0) + pale[i]! * tone(1) + accent[i]! * tone(2) + dark[i]! * tone(3) + bone[i]! * tone(4));
    eyeAt.push(0, 0, 0, 0);
    extra.push(s.sway[v]!, phase);
  }
  const [around, up] = cells > 70 ? [32, 22] : cells > 50 ? [24, 16] : [16, 10];
  for (const eye of s.eyes) {
    const from = position.length / 3;
    for (let j = 0; j <= up; j++) for (let i = 0; i <= around; i++) {
      const [a, b] = [(i / around) * Math.PI * 2, (j / up) * Math.PI];
      const n: V = [-Math.cos(a) * Math.sin(b), Math.cos(b), Math.sin(a) * Math.sin(b)];
      position.push(eye.at[0] + n[0] * eye.r, eye.at[1] + n[1] * eye.r, eye.at[2] + n[2] * eye.r);
      normal.push(...n);
      // Its lid is skin; the iris is worked out in the shader.
      color.push(base[0] * 0.8, base[1] * 0.8, base[2] * 0.8);
      eyeAt.push(...eye.at, eye.r);
      extra.push(0, phase);
      rig.push(0, 0);
      if (i === around || j === up) continue;
      const at = from + j * (around + 1) + i;
      index.push(at + 1, at, at + around + 1, at + 1, at + around + 1, at + around + 2);
    }
  }
  return {
    position: new Float32Array(position), normal: new Float32Array(normal), color: new Float32Array(color),
    eye: new Float32Array(eyeAt), extra: new Float32Array(extra), rig: new Float32Array(rig), index: new Uint32Array(index),
  };
}

const REACH: Partial<Record<Alien['body'], [number, number]>> = { ball: [0.75, 1.5], pear: [0.85, 1.4], ghost: [1.05, 1], grub: [1.1, 0.8], star: [0.4, 0.5], cactus: [0.45, 0.5], bird: [1.35, 0.6], squid: [0, 0], lizard: [1.5, 0.5], twins: [1.5, 0.5] };
const known = new Map<number, Joints>();
/** Where an alien's limbs turn. */
export function jointsOf(face: number): Joints {
  let j = known.get(face);
  if (!j) {
    const { body } = ALIENS[face % ALIENS.length]!;
    // Some already hold their hands up, and a star can only flex.
    const [up, down] = REACH[body] ?? [1.75, 0.45];
    known.set(face, (j = { ...build(body).joints, up, down }));
  }
  return j;
}
