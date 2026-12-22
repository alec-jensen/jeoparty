// The big screen's game board as solid tiles standing on the set.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { faceMaterial } from './shaders.ts';
import type { BoardColumn } from './stage.tsx';

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const easeOutBack = (t: number) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;
const smooth = (t: number) => t * t * (3 - 2 * t);

function label(text: string, aspect: number, header: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = Math.round(768 / aspect);
  const g = canvas.getContext('2d')!;
  const { width: w, height: h } = canvas;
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

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

interface Piece {
  id: string | null;
  group: THREE.Group;
  home: THREE.Vector3;
  face: THREE.ShaderMaterial;
  used: boolean;
  order: number;
  /** Seconds since the board appeared when this tile should turn over, if newly used. */
  fresh: boolean;
}

export interface Board3D {
  group: THREE.Group;
  update: (time: number, age: number) => void;
  /** Plays the board off; returns false once it has gone. */
  leave: (dt: number, picked: string | undefined, camera: THREE.Camera) => boolean;
}

/** `width` and `height` are world units; the group is centred on its own origin. */
export function createBoard(columns: BoardColumn[], width: number, height: number, seenUsed: Set<string>): Board3D {
  const group = new THREE.Group();
  const pieces: Piece[] = [];
  const gap = Math.min(width, height) * 0.022;
  const columnWidth = (width - gap * (columns.length - 1)) / columns.length;
  const rows = Math.max(...columns.map((c) => c.tiles.length));
  const headerHeight = height * 0.16;
  const tileHeight = (height - headerHeight - gap * rows) / rows;
  const depth = Math.min(0.5, tileHeight * 0.45);

  const shell = new THREE.MeshPhysicalMaterial({ color: 0x6a4bd6, metalness: 0.95, roughness: 0.2, clearcoat: 1 });
  const spent = new THREE.MeshPhysicalMaterial({ color: 0x2b1d5c, metalness: 0.8, roughness: 0.35, transparent: true, opacity: 0.8 });

  function piece(text: string, id: string | null, used: boolean, x: number, y: number, h: number, order: number) {
    const holder = new THREE.Group();
    const radius = Math.min(h, columnWidth) * 0.1;
    const body = new THREE.Mesh(new RoundedBoxGeometry(columnWidth, h, depth, 4, radius), shell);
    const face = faceMaterial(label(text, columnWidth / h, id === null), id === null, (order * 0.137) % 1);
    face.uniforms.aspect!.value = columnWidth / h;
    const front = new THREE.Mesh(new THREE.PlaneGeometry(columnWidth * 0.965, h * 0.955), face);
    front.position.z = depth / 2 + 0.004;
    const back = new THREE.Mesh(new RoundedBoxGeometry(columnWidth * 0.99, h * 0.99, depth * 0.3, 3, radius * 0.5), spent);
    back.position.z = -depth / 2 - depth * 0.1;
    holder.add(body, front, back);
    holder.position.set(x, y, 0);
    group.add(holder);
    const fresh = used && !!id && !seenUsed.has(id);
    if (used && id) seenUsed.add(id);
    pieces.push({ id, group: holder, home: holder.position.clone(), face, used, order, fresh });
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

  let leaving = 0;
  return {
    group,
    update(time, age) {
      for (const p of pieces) {
        const k = clamp01(age * 1.7 - p.order * 0.11);
        const arrive = easeOutBack(k);
        const turn = !p.used ? 0 : p.fresh ? smooth(clamp01((age - 1.3) * 1.5)) : 1;
        const float = p.used ? 0 : Math.sin(time * 1.4 + p.order) * depth * 0.14;
        p.group.visible = k > 0;
        p.group.position.set(p.home.x, p.home.y, (1 - arrive) * -9 + float - turn * depth * 0.6);
        p.group.rotation.set(
          (1 - k) * -1.6 + Math.sin(time * 0.9 + p.order * 1.7) * 0.035,
          (1 - k) * 2.4 + Math.sin(time * 0.7 + p.order) * 0.045 + turn * Math.PI,
          0,
        );
        p.group.scale.setScalar(p.fresh && p.used ? 1 + Math.sin(turn * Math.PI) * 0.18 : 1);
        p.face.uniforms.time!.value = time;
        p.face.uniforms.flash!.value = p.fresh ? Math.sin(clamp01((age - 0.8) * 1.4) * Math.PI) * 0.35 : 0;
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
          p.group.rotation.set(0, e * Math.PI * 2, 0);
          p.group.scale.setScalar(1 + Math.sin(e * Math.PI) * 0.25);
          p.face.uniforms.flash!.value = e * e * 0.7;
        } else {
          const e = clamp01(k * 1.6 - (p.order % 3) * 0.08);
          p.group.position.set(p.home.x * (1 + e * 0.6), p.home.y - e * e * height * 1.4, -e * 6);
          p.group.rotation.x = e * 2.2;
          p.group.rotation.z = e * (p.order % 2 ? 0.8 : -0.8);
        }
      }
      return k < 1;
    },
  };
}
