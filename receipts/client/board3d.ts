// The big screen's game board as solid tiles standing on the set.
import * as THREE from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { faceMaterial, surface, type FaceMaterial } from './shaders.ts';
import { vary } from './vary.ts';
import type { BoardColumn } from './stage.tsx';

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const easeOutBack = (t: number) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;
const smooth = (t: number) => t * t * (3 - 2 * t);

const PAGE = [8, 5] as const;
const CELL = 384;

/** Writes one tile's words into its place on the sheet they all share. */
function write(g: CanvasRenderingContext2D, x: number, y: number, h: number, text: string, header: boolean) {
  const w = CELL;
  g.save();
  g.translate(x, y);
  g.beginPath();
  g.rect(0, 0, w, h);
  g.clip();
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = 'rgba(0,0,0,0.75)';
  g.shadowOffsetY = h * 0.035;
  g.shadowBlur = h * 0.04;

  let lines = [text];
  let size = h * (header ? 0.42 : 0.62);
  const font = () => (g.font = `${size}px Anton, Impact, sans-serif`);
  font();
  if (header && g.measureText(text).width > w * 0.86 && text.includes(' ')) {
    // Break at the space nearest the middle.
    const spaces = [...text.matchAll(/ /g)].map((m) => m.index!);
    const cut = spaces.sort((a, b) => Math.abs(a - text.length / 2) - Math.abs(b - text.length / 2))[0]!;
    lines = [text.slice(0, cut), text.slice(cut + 1)];
    size = h * 0.34;
    font();
  }
  const widest = Math.max(...lines.map((l) => g.measureText(l).width));
  if (widest > w * 0.86) {
    size *= (w * 0.86) / widest;
    font();
  }
  const fill = g.createLinearGradient(0, h * 0.2, 0, h * 0.8);
  fill.addColorStop(0, header ? '#ffffff' : '#fff3b8');
  fill.addColorStop(1, header ? '#d9ccff' : '#ffab1f');
  g.fillStyle = fill;
  lines.forEach((l, i) => g.fillText(l, w / 2, h / 2 + (i - (lines.length - 1) / 2) * size * 1.12 + size * 0.05));

  g.restore();
}

/** What every board is made of, kept from one to the next, so that putting one up is quick. */
export interface BoardKit { face: FaceMaterial; shell: THREE.Material; spent: THREE.Material; canvas: HTMLCanvasElement; sheet: THREE.CanvasTexture; /** What is written on the sheet now. */ on: string; dispose: () => void }
export function boardKit(time: unknown): BoardKit {
  const canvas = document.createElement('canvas');
  canvas.width = PAGE[0] * CELL;
  canvas.height = 1024;
  const sheet = new THREE.CanvasTexture(canvas);
  sheet.colorSpace = THREE.SRGBColorSpace;
  sheet.anisotropy = 8;
  const face = faceMaterial(time, sheet);
  const shell = surface({ color: 0x6a4bd6, metalness: 0.95 }, { scale: [2, 40, 40], bump: 0.05, wear: 0.16 });
  const spent = surface({ color: 0x2b1d5c, metalness: 0.8, roughness: 0.35, transparent: true, opacity: 0.8 }, { scale: 14, bump: 0.05, wear: 0.2 });
  for (const m of [face.material, shell, spent]) m.userData.shared = true;
  return { face, shell, spent, canvas, sheet, on: '', dispose() { sheet.dispose(); face.material.dispose(); shell.dispose(); spent.dispose(); } };
}

interface Piece {
  id: string | null;
  group: THREE.Group;
  home: THREE.Vector3;
  face: THREE.Object3D;
  body: THREE.Mesh;
  used: boolean;
  order: number;
  /** Seconds since the board appeared when this tile should turn over, if newly used. */
  fresh: boolean;
}

export interface Board3D {
  group: THREE.Group;
  /** Puts the same board up again, with whatever has been played since. */
  again: (columns: BoardColumn[]) => void;
  update: (time: number, age: number) => void;
  /** Plays the board off; returns false once it has gone. */
  leave: (dt: number, picked: string | undefined, camera: THREE.Camera) => boolean;
}

/** `width` and `height` are world units; the group is centred on its own origin. */
export function createBoard(columns: BoardColumn[], width: number, height: number, seenUsed: Set<string>, kit: BoardKit): Board3D {
  const { shell, spent, face: glass, canvas, sheet } = kit;
  const group = new THREE.Group();
  const pieces: Piece[] = [];
  const gap = Math.min(width, height) * 0.022;
  const columnWidth = (width - gap * (columns.length - 1)) / columns.length;
  const rows = Math.max(...columns.map((c) => c.tiles.length));
  const headerHeight = height * 0.16;
  const tileHeight = (height - headerHeight - gap * rows) / rows;
  const depth = Math.min(0.5, tileHeight * 0.45);

  // One shape of box for the headings and one for the tiles.
  const boxes = new Map<number, [THREE.BufferGeometry, THREE.BufferGeometry]>();
  const g = canvas.getContext('2d')!;
  // The same board coming back has nothing new to write, or to send to the graphics card.
  const words = JSON.stringify([columns.map((c) => [c.title, c.tiles.map((tile) => tile.text ?? tile.value)]), columnWidth.toFixed(2), tileHeight.toFixed(2)]);
  const fresh = words !== kit.on;
  kit.on = words;
  if (fresh) g.clearRect(0, 0, canvas.width, canvas.height);
  // As tall as each kind needs, unless that's more than the sheet has room for.
  const row = Math.min(canvas.height / PAGE[1], CELL / (columnWidth / Math.max(headerHeight, tileHeight)));
  let written = 0;

  function piece(text: string, id: string | null, used: boolean, x: number, y: number, h: number, order: number) {
    const holder = new THREE.Group();
    const radius = Math.min(h, columnWidth) * 0.1;
    let shapes = boxes.get(h);
    if (!shapes) boxes.set(h, (shapes = [new RoundedBoxGeometry(columnWidth, h, depth, 4, radius), new RoundedBoxGeometry(columnWidth * 0.99, h * 0.99, depth * 0.3, 3, radius * 0.5)]));
    const body = new THREE.Mesh(shapes[0], shell);
    const [cx, cy] = [(written % PAGE[0]) * CELL, Math.floor(written / PAGE[0]) * row];
    written++;
    // Written at the shape it will be seen, then squeezed into its cell if that is a different one.
    if (fresh) write(g, cx, cy, Math.min(row, CELL / (columnWidth / h)), text, id === null);
    const plane = new THREE.PlaneGeometry(columnWidth * 0.965, h * 0.955);
    const tall = Math.min(row, CELL / (columnWidth / h));
    const attribute = (name: string, values: number[]) => plane.setAttribute(name, new THREE.Float32BufferAttribute(Array.from({ length: 4 }, () => values).flat(), values.length));
    attribute('cell', [cx / canvas.width, 1 - (cy + tall) / canvas.height, CELL / canvas.width, tall / canvas.height]);
    attribute('face', [id === null ? 1 : 0, (order * 0.137) % 1, columnWidth / h]);
    const front = new THREE.Mesh(plane, glass.material);
    front.position.z = depth / 2 + 0.004;
    const back = new THREE.Mesh(shapes[1], spent);
    back.position.z = -depth / 2 - depth * 0.1;
    holder.add(body, front, back);
    holder.position.set(x, y, 0);
    group.add(holder);
    const justUsed = used && !!id && !seenUsed.has(id);
    if (used && id) seenUsed.add(id);
    pieces.push({ id, group: holder, home: holder.position.clone(), face: front, body, used, order, fresh: justUsed });
    if (used) body.material = spent;
  }

  columns.forEach((column, x) => {
    const px = -width / 2 + columnWidth / 2 + x * (columnWidth + gap);
    piece(column.title.toUpperCase(), null, false, px, height / 2 - headerHeight / 2, headerHeight, x);
    column.tiles.forEach((tile, y) => {
      const py = height / 2 - headerHeight - gap - tileHeight / 2 - y * (tileHeight + gap);
      // A fresh one still shows its number until it turns.
      piece(tile.text ?? String(tile.value), tile.id, tile.used, px, py, tileHeight, x + (y + 1) * 1.3);
    });
  });

  if (fresh) sheet.needsUpdate = true;

  let leaving = 0;
  let [enter, exit, flight] = [vary('board in', 5), vary('board out', 4), vary('tile', 4)];
  return {
    group,
    again(now) {
      leaving = 0;
      [enter, exit, flight] = [vary('board in', 5), vary('board out', 4), vary('tile', 4)];
      const used = new Set(now.flatMap((c) => c.tiles.filter((tile) => tile.used).map((tile) => tile.id)));
      for (const p of pieces) {
        p.used = !!p.id && used.has(p.id);
        p.fresh = p.used && !seenUsed.has(p.id!);
        if (p.used) seenUsed.add(p.id!);
        p.body.material = p.used ? spent : shell;
        p.face.userData.flash = 0;
        p.group.visible = false;
        p.group.scale.setScalar(1);
      }
    },
    update(time, age) {
      for (const p of pieces) {
        const k = clamp01(age * 1.7 - p.order * 0.11);
        const arrive = easeOutBack(k);
        const turn = !p.used ? 0 : p.fresh ? smooth(clamp01((age - 1.3) * 1.5)) : 1;
        const float = p.used ? 0 : Math.sin(time * 1.4 + p.order) * depth * 0.14;
        p.group.visible = k > 0;
        const off = 1 - arrive;
        const side = Math.sign(p.home.x) || 1;
        // Tumbling up from the back; falling in rows; sliding in from the wings; unfolding from the middle; or rising out of the floor.
        p.group.position.set(
          p.home.x * (enter === 3 ? 1 - off : 1) + (enter === 2 ? side * 14 * off : 0),
          p.home.y * (enter === 3 ? 1 - off : 1) + [0, 9, 0, 0, -9][enter]! * off,
          off * [-9, 0, 0, -3, 0][enter]! + float - turn * depth * 0.6,
        );
        p.group.rotation.set(
          (1 - k) * [-1.6, 1.4, 0, 0, -0.6][enter]! + Math.sin(time * 0.9 + p.order * 1.7) * 0.035,
          (1 - k) * [2.4, 0, side * 1.6, 3.14, 0][enter]! + Math.sin(time * 0.7 + p.order) * 0.045 + turn * Math.PI,
          0,
        );
        p.group.scale.setScalar(p.fresh && p.used ? 1 + Math.sin(turn * Math.PI) * 0.18 : 1);
        p.face.userData.flash = p.fresh ? Math.sin(clamp01((age - 0.8) * 1.4) * Math.PI) * 0.35 : 0;
      }
    },
    leave(dt, picked, camera) {
      leaving += dt;
      const k = clamp01(leaving / 1.1);
      const target = group.worldToLocal(camera.position.clone().add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(5)));
      for (const p of pieces) {
        if (p.id && p.id === picked) {
          const e = smooth(clamp01(k * 1.25));
          p.group.position.lerpVectors(p.home, target, e);
          // Spins over sideways, head over heels, like a corkscrew, or swoops in on a curve.
          p.group.rotation.set(flight === 1 ? -e * Math.PI * 2 : 0, flight === 0 ? e * Math.PI * 2 : 0, flight === 2 ? e * Math.PI * 2 : 0);
          if (flight === 3) p.group.position.x += Math.sin(e * Math.PI) * width * 0.35 * (p.home.x > 0 ? -1 : 1);
          p.group.scale.setScalar(1 + Math.sin(e * Math.PI) * 0.25);
          p.face.userData.flash = e * e * 0.7;
        } else {
          const e = clamp01(k * 1.6 - (p.order % 3) * 0.08);
          const side = p.home.x > 0 ? 1 : -1;
          // Drops away; blows apart; parts like curtains; or is swept up into the lights.
          if (exit === 0) p.group.position.set(p.home.x * (1 + e * 0.6), p.home.y - e * e * height * 1.4, -e * 6);
          else if (exit === 1) p.group.position.set(p.home.x * (1 + e * 3), p.home.y * (1 + e * 3), -e * 9);
          else if (exit === 2) p.group.position.set(p.home.x + side * e * e * width * 1.3, p.home.y, -e * 2);
          else p.group.position.set(p.home.x, p.home.y + e * e * height * 1.6, -e * 4);
          p.group.rotation.x = e * [2.2, 3, 0, -1.4][exit]!;
          p.group.rotation.z = e * (p.order % 2 ? 0.8 : -0.8) * (exit === 2 ? 0 : 1);
          p.group.rotation.y = exit === 2 ? -side * e * 1.4 : 0;
        }
      }
      return k < 1;
    },
  };
}
