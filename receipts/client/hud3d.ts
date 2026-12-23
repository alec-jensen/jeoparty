// Turns a page's interface into objects standing on the set. The page itself stays in place but
// unseen: it still does the layout, and still takes the clicks and keyboard. Several times a second
// this reads what it holds, and keeps one solid thing in the scene for each part of it: receipts on
// paper, avatars as tokens, headings as cut letters, the timer as a glass tube, the rest as slabs.
import * as THREE from 'three/webgpu';
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js';
import type { Font } from 'three/examples/jsm/loaders/FontLoader.js';
import { vary } from './vary.ts';

type Kind = 'paper' | 'slab' | 'text' | 'heading' | 'token' | 'tube' | 'stamp' | 'reaction';

const KINDS: [string, Kind][] = [
  ['.reactions > span', 'reaction'],
  ['.stamp', 'stamp'],
  ['.receipt', 'paper'],
  ['.avatar', 'token'],
  ['.timer', 'tube'],
  ['.join-card, .award, .vote-card, .notice, .pill, .banner, .toast, button, .button, .running-order li, .board-list li, .scorers li, .bars li, .mugshot b, .tv-options li', 'slab'],
  ['.wordmark', 'text'],
  ['h1, h2', 'heading'],
];
/** How far from the camera the interface stands. */
const DISTANCE = 11;
const SCAN_MS = 110;

interface Item {
  el: HTMLElement;
  kind: Kind;
  signature: string;
  object: THREE.Group;
  home: THREE.Vector3;
  size: [number, number];
  born: number;
  order: number;
  /** Which way it made its entrance. */
  way: number;
  leaving: number | null;
  dim: number;
  /** Extra motion a kind needs each frame. */
  tick?: (time: number, age: number, dt: number) => void;
}

export interface Hud {
  attach: (root: HTMLElement | null) => void;
  setFont: (font: Font) => void;
  update: (time: number, dt: number) => void;
  resize: () => void;
  /** One of every kind of thing this ever makes, to have the graphics card learn them ahead of time. */
  samples: () => THREE.Group;
  show: (on: boolean) => void;
  /** Where each button is drawn right now, and where the page has it, for testing. */
  buttons: () => { name: string; x: number; y: number; px: number; py: number }[];
  /** Carries the interface along with the camera, so it can always be read and clicked. */
  follow: (dt: number) => void;
  dispose: () => void;
}

export interface HudOptions {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  look: THREE.Vector3;
  /** What clicks land on. */
  canvas: HTMLCanvasElement;
  gold: THREE.Material;
  still: boolean;
  token: (player: { name: string; color: number; face: number }, radius: number) => { group: THREE.Group; spinner: THREE.Group; sleep: (n: number) => void; nerve: (n: number) => void };
  dispose: (object: THREE.Object3D) => void;
  shake: () => void;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const easeOutBack = (n: number) => 1 + 2.7 * (n - 1) ** 3 + 1.7 * (n - 1) ** 2;

// ── Drawing page elements onto textures ────────────────────────────────────

const colours = (css: string) => css.match(/(?:rgba?|color|oklab|oklch|hsla?)\([^()]*\)|#[0-9a-f]{3,8}/gi) ?? [];
const clear = (css: string) => !css || css === 'transparent' || /^(?:rgba|hsla)\([^)]*,\s*0\)$|\/\s*0\)$/.test(css);

/** Draws an element as the browser laid it out. Returns false if an image hasn't loaded yet. */
function paint(el: HTMLElement, g: CanvasRenderingContext2D, from: DOMRect, own: boolean, skip?: string): boolean {
  if (skip && el.matches(skip)) return true;
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return true;
  const r = el.getBoundingClientRect();
  const x = r.left - from.left;
  const y = r.top - from.top;
  let complete = true;
  g.save();
  g.globalAlpha *= own ? 1 : Number(style.opacity);

  if (el.classList.contains('avatar')) {
    g.fillStyle = 'rgba(255, 255, 255, 0.14)';
    g.beginPath();
    g.arc(x + r.width / 2, y + r.height / 2, r.width / 2, 0, 7);
    g.fill();
  } else if (el.classList.contains('barcode')) {
    g.fillStyle = style.color;
    for (let at = 0; at < r.width; at += 14) for (const [o, w] of [[0, 2], [4, 1], [9, 3]] as const) g.fillRect(x + at + o, y, w, r.height);
  } else if (!own) {
    const gradient = colours(style.backgroundImage);
    const radius = Math.min(parseFloat(style.borderTopLeftRadius) || 0, r.height / 2);
    g.beginPath();
    g.roundRect(x, y, r.width, r.height, radius);
    if (gradient.length > 1 && style.backgroundClip !== 'text') {
      const fill = g.createLinearGradient(x, y, x, y + r.height);
      gradient.forEach((c, i) => { try { fill.addColorStop(i / (gradient.length - 1), c); } catch {} });
      g.fillStyle = fill;
      g.fill();
    } else if (!clear(style.backgroundColor)) {
      g.fillStyle = style.backgroundColor;
      g.fill();
    }
    if (el.classList.contains('bar-fill')) {
      const wide = r.width * (Number(style.getPropertyValue('--w')) || 0);
      const fill = g.createLinearGradient(x, 0, x + r.width, 0);
      fill.addColorStop(0, '#7b4dff');
      fill.addColorStop(1, '#3ad7ff');
      g.clearRect(x + wide, y, r.width - wide, r.height);
      g.fillStyle = fill;
      g.fillRect(x, y, wide, r.height);
    }
  }
  for (const [side, x1, y1, x2, y2] of [['Top', x, y, x + r.width, y], ['Bottom', x, y + r.height, x + r.width, y + r.height]] as const) {
    const width = parseFloat(style[`border${side}Width`]);
    if (own || !width || clear(style[`border${side}Color`])) continue;
    g.strokeStyle = style[`border${side}Color`];
    g.lineWidth = width;
    g.setLineDash(style[`border${side}Style`] === 'dashed' ? [width * 3, width * 2.5] : []);
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.stroke();
  }
  if (style.overflowX === 'hidden') {
    g.beginPath();
    g.rect(x, y, r.width, r.height);
    g.clip();
  }

  if (el instanceof HTMLImageElement) {
    if (el.complete && el.naturalWidth) {
      if (style.objectFit === 'cover') {
        // Photos that fill their frame are cropped, not squashed.
        const zoom = Math.max(r.width / el.naturalWidth, r.height / el.naturalHeight);
        const w = r.width / zoom;
        const h = r.height / zoom;
        g.drawImage(el, (el.naturalWidth - w) / 2, (el.naturalHeight - h) / 2, w, h, x, y, r.width, r.height);
      } else g.drawImage(el, x, y, r.width, r.height); // the QR code is an SVG, which can't be cropped by its natural size
    }
    // One that failed to load never will: leave it out instead of trying forever.
    else if (!el.complete) complete = false;
  }
  for (const node of el.childNodes) {
    if (node instanceof HTMLElement) complete = paint(node, g, from, false, skip) && complete;
    else if (node.nodeType === Node.TEXT_NODE && node.textContent!.trim()) paintText(node as Text, style, g, from);
  }
  g.restore();
  return complete;
}

const range = document.createRange();

function paintText(node: Text, style: CSSStyleDeclaration, g: CanvasRenderingContext2D, from: DOMRect) {
  g.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  if ('letterSpacing' in g) g.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
  g.fillStyle = clear(style.color) || clear(style.webkitTextFillColor) ? '#ffc933' : style.color;
  g.textBaseline = 'alphabetic';
  const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = g.measureText('Hg');
  const draw = (start: number, end: number): void => {
    range.setStart(node, start);
    range.setEnd(node, end);
    const rects = range.getClientRects();
    // A long word broken over two lines has to be drawn letter by letter.
    if (rects.length > 1 && end - start > 1) {
      const letters = [...node.data.slice(start, end)];
      if (letters.length === 1) return;
      for (let at = start, i = 0; i < letters.length; at += letters[i]!.length, i++) draw(at, at + letters[i]!.length);
      return;
    }
    const r = rects[0];
    if (!r) return;
    const word = node.data.slice(start, end);
    g.fillText(style.textTransform === 'uppercase' ? word.toUpperCase() : word, r.left - from.left, r.top - from.top + (r.height - up - down) / 2 + up);
  };
  for (const word of node.data.matchAll(/\S+/g)) draw(word.index!, word.index! + word[0].length);
}

function picture(el: HTMLElement, options: { own?: boolean; skip?: string; pad?: number; under?: (g: CanvasRenderingContext2D, w: number, h: number) => void; shadow?: boolean } = {}) {
  const r = el.getBoundingClientRect();
  const pad = options.pad ?? 0;
  const from = new DOMRect(r.left - pad, r.top - pad, r.width + pad * 2, r.height + pad * 2);
  const scale = Math.min(2.5, 2048 / Math.max(from.width, from.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.ceil(from.width * scale));
  canvas.height = Math.max(2, Math.ceil(from.height * scale));
  const g = canvas.getContext('2d')!;
  g.scale(scale, scale);
  options.under?.(g, from.width, from.height);
  if (options.shadow) {
    g.shadowColor = 'rgba(0,0,0,0.85)';
    g.shadowBlur = 8 * scale;
  }
  const complete = paint(el, g, from, options.own ?? true, options.skip);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return { texture, complete, width: from.width, height: from.height };
}

/** A tileable picture of a surface's bumps or shine. Every screen uses the same few, so they are never thrown away. */
function relief(size: number, repeat: number, draw: (g: CanvasRenderingContext2D, size: number) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#808080';
  g.fillRect(0, 0, size, size);
  draw(g, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.setScalar(repeat);
  texture.anisotropy = 4;
  texture.userData.shared = true;
  return texture;
}
const streaks = (g: CanvasRenderingContext2D, size: number, count: number, long: number, strong: number, any: boolean) => {
  for (let i = 0; i < count; i++) {
    const [x, y] = [Math.random() * size, Math.random() * size];
    const a = any ? Math.random() * 7 : (Math.random() - 0.5) * 0.3;
    g.strokeStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},${Math.random() * strong})`;
    g.lineWidth = 0.6 + Math.random() * 1.2;
    // Drawn again across each edge, so that it tiles.
    for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) {
      g.beginPath();
      g.moveTo(x + dx, y + dy);
      g.lineTo(x + dx + Math.cos(a) * long * Math.random(), y + dy + Math.sin(a) * long * Math.random());
      g.stroke();
    }
  }
};
/** Pressed paper fibres; and lacquer that has been wiped down a few hundred times. */
let reliefs: { fibre: THREE.Texture; scuffs: THREE.Texture } | null = null;
const grains = () => (reliefs ??= { fibre: relief(256, 3, (g, size) => streaks(g, size, 2600, 14, 0.2, true)), scuffs: relief(256, 1.4, (g, size) => streaks(g, size, 700, 90, 0.35, false)) });

/** Lit like anything else, with enough light of its own to stay readable in a dark mood. */
const printed = (map: THREE.Texture, own: number, options: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: own, roughness: 0.7, transparent: true, ...options });
/** Words with nothing behind them: nearly all their own light, so they can be read over anything. */
const floating = (map: THREE.Texture | null) => new THREE.MeshStandardMaterial({ map, emissiveMap: map, color: 0x222222, emissive: 0xffffff, emissiveIntensity: 0.95, roughness: 0.6, transparent: true, depthWrite: false });

/** A slab with properly round corners and a softened edge. */
function block(w: number, h: number, depth: number, radius: number) {
  const bevel = Math.min(depth * 0.3, radius * 0.6, 0.05);
  const x = w / 2 - bevel;
  const y = h / 2 - bevel;
  const r = Math.max(0.001, Math.min(radius - bevel, x, y));
  const shape = new THREE.Shape();
  shape.moveTo(-x + r, -y);
  shape.lineTo(x - r, -y);
  shape.absarc(x - r, -y + r, r, -Math.PI / 2, 0);
  shape.lineTo(x, y - r);
  shape.absarc(x - r, y - r, r, 0, Math.PI / 2);
  shape.lineTo(-x + r, y);
  shape.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI);
  shape.lineTo(-x, -y + r);
  shape.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5);
  const thick = depth - bevel * 2;
  return new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: 10 }).translate(0, 0, -thick / 2);
}

// ── The interface itself ───────────────────────────────────────────────────

export function createHud({ scene, camera, look, canvas, gold, still, token, dispose, shake }: HudOptions): Hud {
  const FOV = camera.fov;
  const stand = new THREE.Group();
  scene.add(stand);
  const items = new Map<HTMLElement, Item>();
  const gone: Item[] = [];
  let root: HTMLElement | null = null;
  let font: Font | null = null;
  let unit = 1;
  let nextScan = 0;
  let count = 0;
  let way = 0;
  const goal = new THREE.Vector3();

  function resize() {
    const eye = new THREE.PerspectiveCamera(FOV, camera.aspect, 0.1, 100);
    eye.position.set(0, 2.2, 14);
    eye.lookAt(look);
    eye.updateMatrixWorld();
    unit = (2 * Math.tan((eye.fov * Math.PI) / 360) * DISTANCE) / innerHeight;
    stand.position.set(0, 0, -DISTANCE).applyMatrix4(eye.matrixWorld);
    stand.quaternion.copy(eye.quaternion);
    // A little inside the page's edges, since solid things lean and curl past their own outline.
    stand.scale.setScalar(0.965);
    for (const item of items.values()) item.signature = '';
    nextScan = 0;
  }

  function classify(el: HTMLElement): Kind | null {
    for (const [selector, kind] of KINDS) if (el.matches(selector)) return kind;
    // Anything else with words directly in it.
    for (const node of el.childNodes) if (node.nodeType === Node.TEXT_NODE && node.textContent!.trim()) return 'text';
    return null;
  }

  function collect(el: HTMLElement, opacity: number, found: { el: HTMLElement; kind: Kind; opacity: number }[]) {
    const style = getComputedStyle(el);
    // The people waiting are standing on the stage in person.
    if (style.display === 'none' || style.visibility === 'hidden' || el.classList.contains('ready')) return;
    const seen = el === root ? 1 : opacity * Number(style.opacity);
    const kind = el === root ? null : classify(el);
    if (kind) {
      const r = el.getBoundingClientRect();
      if (r.width > 1 && r.height > 1) found.push({ el, kind, opacity: seen });
      if (kind === 'paper') for (const mark of el.querySelectorAll<HTMLElement>('.stamp')) found.push({ el: mark, kind: 'stamp', opacity: 1 });
      return;
    }
    for (const child of el.children) if (child instanceof HTMLElement) collect(child, seen, found);
  }

  function slab(el: HTMLElement, group: THREE.Group, w: number, h: number) {
    const style = getComputedStyle(el);
    const radius = Math.min((parseFloat(style.borderTopLeftRadius) || 6) * unit, h / 2 - 0.001, w / 2 - 0.001);
    const depth = Math.min(0.32, Math.max(0.07, h * 0.24));
    const fills = colours(style.backgroundImage);
    const css = fills.length ? fills[Math.floor(fills.length / 2)]! : style.backgroundColor;
    // The page's see-through panels become dark lacquer; real colours are kept.
    const glass = clear(css) || /rgba\(.*0?\.\d+\)$/.test(css);
    const color = new THREE.Color(0x1b1238);
    if (!glass) try { color.setStyle(css); } catch {}
    const body = new THREE.Mesh(
      block(w, h, depth, radius),
      new THREE.MeshStandardMaterial({ color, metalness: glass ? 0.55 : 0.1, roughness: 0.52, roughnessMap: grains().scuffs, emissive: color, emissiveIntensity: glass ? 0.25 : 0.4 }),
    );
    body.castShadow = body.receiveShadow = true;
    const made = picture(el);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), printed(made.texture, 0.85, { depthWrite: false }));
    face.position.z = depth / 2 + 0.006;
    group.add(body, face);
    return made.complete;
  }

  function heading(el: HTMLElement, group: THREE.Group, w: number, h: number): boolean {
    const style = getComputedStyle(el);
    const raw = el.textContent!.trim();
    const text = style.textTransform === 'uppercase' ? raw.toUpperCase() : raw;
    const glyphs = (font?.data as { glyphs?: Record<string, unknown> } | undefined)?.glyphs;
    const oneLine = el.getBoundingClientRect().height < parseFloat(style.fontSize) * 1.9;
    if (!font || !glyphs || !oneLine || ![...text].every((c) => c === ' ' || c in glyphs)) return false;
    const size = parseFloat(style.fontSize) * unit * 0.72;
    const geometry = new TextGeometry(text, { font, size, depth: size * 0.22, curveSegments: 6, bevelEnabled: true, bevelThickness: size * 0.03, bevelSize: size * 0.018, bevelSegments: 3 });
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    const wide = box.max.x - box.min.x;
    geometry.translate(-box.min.x - wide / 2, -(box.min.y + box.max.y) / 2, 0);
    const mesh = new THREE.Mesh(geometry, [
      new THREE.MeshStandardMaterial({ color: 0xfff2d8, metalness: 0.05, roughness: 0.7, roughnessMap: grains().scuffs, emissive: 0xffe6b8, emissiveIntensity: 0.35 }),
      new THREE.MeshStandardMaterial({ color: 0xff2e88, metalness: 0.45, roughness: 0.55, roughnessMap: grains().scuffs, emissive: 0x55082c }),
    ]);
    mesh.castShadow = true;
    mesh.scale.setScalar(Math.min(1, w / wide));
    if (style.textAlign !== 'center' && wide < w) mesh.position.x = -(w - wide) / 2;
    void h;
    group.add(mesh);
    return true;
  }

  function paper(el: HTMLElement, group: THREE.Group, w: number, h: number) {
    const tooth = parseFloat(getComputedStyle(el).getPropertyValue('--tooth')) || 9;
    const made = picture(el, {
      skip: '.stamp',
      under: (g, width, height) => {
        const fill = g.createLinearGradient(0, 0, width, height);
        fill.addColorStop(0, '#fffdf5');
        fill.addColorStop(0.5, '#fff8e7');
        fill.addColorStop(1, '#f4ead0');
        g.fillStyle = fill;
        // Torn off the roll: a row of teeth along the top and bottom.
        const teeth = Math.max(4, Math.round(width / (tooth * 2)));
        const step = width / teeth;
        g.beginPath();
        g.moveTo(0, tooth);
        for (let i = 0; i < teeth; i++) {
          g.lineTo((i + 0.5) * step, 0);
          g.lineTo((i + 1) * step, tooth);
        }
        g.lineTo(width, height - tooth);
        for (let i = teeth; i > 0; i--) {
          g.lineTo((i - 0.5) * step, height);
          g.lineTo((i - 1) * step, height - tooth);
        }
        g.fill();
      },
    });
    const geometry = new THREE.PlaneGeometry(w, h, 2, 28);
    const p = geometry.attributes.position!;
    // It never quite forgets being rolled up.
    for (let i = 0; i < p.count; i++) {
      const v = p.getY(i) / h;
      // Long ones curl no more than short ones, or they'd swallow the stamp.
      p.setZ(i, (Math.abs(v) ** 3) * Math.min(h, 4) * 0.4 + Math.sin(v * 9) * h * 0.008);
    }
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, printed(made.texture, 0.3, { roughness: 0.9, bumpMap: grains().fibre, bumpScale: 1.4, side: THREE.DoubleSide, alphaTest: 0.5, transparent: false }));
    mesh.castShadow = true;
    group.add(mesh);
    return made.complete;
  }

  function build(el: HTMLElement, kind: Kind, item: Item): boolean {
    const group = item.object;
    const [w, h] = item.size;
    switch (kind) {
      case 'slab': return slab(el, group, w, h);
      case 'paper': return paper(el, group, w, h);
      case 'token': {
        const made = token({ name: '', color: Number(el.dataset.color), face: Number(el.dataset.face) }, w / 2);
        group.add(made.group);
        // Anyone with their name on the line can't keep still.
        if (el.closest('.is-verdict .wall, .is-versus .wall')) made.nerve(1);
        let lie = item.dim < 0.6 ? 1 : 0;
        item.tick = (time, _age, dt) => {
          // Players still thinking nod off; they wake, with a hop, once they're in.
          const want = item.dim < 0.6 ? 1 : 0;
          lie += (want - lie) * Math.min(1, dt * 7);
          made.sleep(lie);
          made.spinner.rotation.z = lie * 0.16;
          made.spinner.rotation.y = Math.sin(time * 1.2 + item.order) * 0.35 * (1 - lie);
          made.group.scale.set(1 + lie * 0.04, 1 - lie * 0.12, 1);
          made.group.position.y = Math.sin(Math.PI * Math.min(1, Math.abs(want - lie))) * w * 0.35;
        };
        return true;
      }
      case 'tube': {
        const r = h / 2;
        const glass = new THREE.Mesh(new THREE.CapsuleGeometry(r, w - h, 10, 28), new THREE.MeshStandardMaterial({ color: 0xbfd8ff, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.2, depthWrite: false }));
        glass.rotation.z = Math.PI / 2;
        const liquid = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x3ad7ff, emissiveIntensity: 0.9, roughness: 0.4 });
        const fill = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.72, r * 0.72, 1, 28).rotateZ(Math.PI / 2).translate(0.5, 0, 0), liquid);
        fill.position.x = -w / 2 + r * 0.4;
        const caps = [-1, 1].map((s) => {
          const cap = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.18, r * 1.18, r * 0.7, 28), gold);
          cap.rotation.z = Math.PI / 2;
          cap.position.x = s * (w / 2 - r * 0.3);
          cap.castShadow = true;
          return cap;
        });
        const words = new THREE.Mesh(new THREE.PlaneGeometry(w, h), floating(null));
        words.position.z = r * 1.05;
        words.renderOrder = 3;
        group.add(fill, glass, ...caps, words);
        let level = 1;
        let shown = '';
        const calm = new THREE.Color(0x3ad7ff);
        const hot = new THREE.Color(0xff2e88);
        item.tick = (time, _age, dt) => {
          const bar = el.querySelector<HTMLElement>('.timer-fill');
          const want = Number(bar?.style.transform.match(/scaleX\(([\d.]+)/)?.[1] ?? 1);
          level += (want - level) * Math.min(1, dt * 12);
          fill.scale.x = Math.max(0.001, (w - r * 0.8) * level);
          const urgent = el.classList.contains('urgent');
          liquid.emissive.lerp(urgent ? hot : calm, Math.min(1, dt * 5));
          group.scale.setScalar(urgent ? 1 + Math.sin(time * 12) * 0.012 : 1);
          if (el.textContent !== shown) {
            shown = el.textContent!;
            const first = !words.material.map;
            words.material.map?.dispose();
            words.material.emissiveMap = words.material.map = picture(el, { skip: '.timer-fill', shadow: true }).texture;
            // Only the first one changes what the material is made of.
            if (first) words.material.needsUpdate = true;
          }
        };
        return true;
      }
      case 'stamp': {
        const made = picture(el, { own: false });
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), printed(made.texture, 0.45, { depthWrite: false }));
        mesh.renderOrder = 4;
        group.add(mesh);
        let landed = false;
        const way = vary('stamp', 4);
        item.tick = (_time, age) => {
          const k = clamp01(age * 4.5);
          const away = 1 - k;
          // Slammed down; spun in; swung from one side; or bounced off the desk first.
          mesh.scale.setScalar(1 + away ** 2 * (way === 1 ? 5 : 3));
          mesh.rotation.z = 0.21 + away * [0.5, 6.3, -1.6, 0.2][way]!;
          mesh.position.x = way === 2 ? -away * 4 : 0;
          mesh.position.y = way === 3 ? Math.sin(away * Math.PI) * 1.6 : 0;
          mesh.position.z = 0.25 + away * 4;
          if (k === 1 && !landed) {
            landed = true;
            shake();
          }
        };
        return true;
      }
      case 'reaction': {
        const made = picture(el, { pad: 6 });
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(made.width * unit, made.height * unit), floating(made.texture));
        mesh.renderOrder = 6;
        group.add(mesh);
        const drift = (Math.random() - 0.5) * 0.8;
        item.tick = (_time, age) => {
          const k = age / 2.6;
          mesh.position.set(Math.sin(age * 3) * 0.25 + drift * k, innerHeight * unit * (0.02 + k * 0.75), 1 + k);
          mesh.rotation.z = Math.sin(age * 4) * 0.2;
          mesh.scale.setScalar(Math.min(1, age * 5) * 1.3);
          mesh.material.opacity = clamp01((1 - k) * 3);
        };
        return true;
      }
      case 'heading':
        if (heading(el, group, w, h)) return true;
      // falls through: long or accented headings are drawn instead of cut
      default: {
        const made = picture(el, { own: false, pad: 10, shadow: true });
        group.add(new THREE.Mesh(new THREE.PlaneGeometry(made.width * unit, made.height * unit), floating(made.texture)));
        return made.complete;
      }
    }
  }

  /** Things still to be made. Doing them all at once would hold up the picture. */
  const due = new Map<Item, string>();
  const FRAME_MS = 5;
  function make(most: number) {
    const start = performance.now();
    for (const [item, signature] of due) {
      due.delete(item);
      if (items.get(item.el) !== item) continue;
      for (const child of [...item.object.children]) dispose(child);
      item.tick = undefined;
      // Its entrance starts when there is something to see.
      if (!item.object.children.length && !item.signature) item.born = Math.max(item.born, performance.now() / 1000);
      item.signature = build(item.el, item.kind, item) ? signature : '';
      if (performance.now() - start > most) break;
    }
  }

  function scan(now: number) {
    if (!root) return;
    const found: { el: HTMLElement; kind: Kind; opacity: number }[] = [];
    collect(root, 1, found);
    const alive = new Set<HTMLElement>();
    let order = 0;
    // A whole new screen arrives in its own way, different from the last.
    if (found.filter((f) => !items.has(f.el)).length > 4) way = vary('screen', 5);
    for (const { el, kind, opacity } of found) {
      alive.add(el);
      const r = el.getBoundingClientRect();
      const size: [number, number] = [r.width * unit, r.height * unit];
      let item = items.get(el);
      const fresh = !item || item.kind !== kind;
      if (fresh) {
        if (item) leave(item);
        item = { el, kind, signature: '', object: new THREE.Group(), home: new THREE.Vector3(), size, born: now + order * 0.045, order: ++count, way, leaving: null, dim: opacity };
        items.set(el, item);
        stand.add(item.object);
      }
      order++;
      const it = item!;
      it.dim = opacity;
      it.home.set((r.left + r.width / 2 - innerWidth / 2) * unit, -(r.top + r.height / 2 - innerHeight / 2) * unit, 0);
      if (fresh) it.object.position.copy(it.home);
      // The tube redraws itself, and flying reactions never change.
      const text = kind === 'tube' || kind === 'reaction' ? '' : el.outerHTML;
      const signature = `${Math.round(r.width)}x${Math.round(r.height)}${font ? 1 : 0}${text}`;
      if (signature === it.signature) continue;
      it.size = size;
      due.set(it, signature);
    }
    for (const [el, item] of items) if (!alive.has(el)) leave(item);
  }

  function leave(item: Item) {
    items.delete(item.el);
    item.leaving = 0;
    gone.push(item);
  }

  // ── Clicks ───────────────────────────────────────────────────────────────
  // The page underneath stays still while its objects lean, drift and turn with the camera. So where
  // a click lands is worked out from the objects: you press what you see.
  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2(9, 9);
  let over: Item | null = null;
  let held = false;
  let nextLook = 0;
  const PRESSABLE = 'button:not(:disabled), a[href]';
  function under(x: number, y: number): Item | null {
    ray.setFromCamera(pointer.set((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2), camera);
    let best: Item | null = null;
    let near = Infinity;
    for (const item of items.values()) {
      if (!item.object.visible || !item.el.matches(PRESSABLE)) continue;
      const [hit] = ray.intersectObject(item.object, true);
      if (hit && hit.distance < near) [best, near] = [item, hit.distance];
    }
    return best;
  }
  const at = { x: -1, y: -1 };
  const onMove = (e: PointerEvent) => { at.x = e.clientX; at.y = e.clientY; };
  const onDown = (e: PointerEvent) => { onMove(e); over = root ? under(at.x, at.y) : null; held = true; };
  const onUp = () => { held = false; };
  const onClick = (e: MouseEvent) => {
    // Keyboards and scripts press the page itself; those have no position.
    if (!root || !e.isTrusted || e.detail === 0 || !(e.target instanceof Node) || !document.body.contains(e.target)) return;
    const hit = under(e.clientX, e.clientY);
    if (hit?.el.contains(e.target)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    hit?.el.click();
  };
  document.addEventListener('pointermove', onMove, { passive: true });
  document.addEventListener('pointerdown', onDown, { capture: true });
  document.addEventListener('pointerup', onUp, { capture: true });
  document.addEventListener('click', onClick, { capture: true });
  void canvas;

  return {
    attach(next) {
      if (next === root) return;
      root = next;
      for (const item of [...items.values()]) leave(item);
      nextScan = 0;
    },
    setFont(next) {
      font = next;
      nextScan = 0;
    },
    resize,
    show(on) { stand.visible = on; },
    buttons() {
      return [...items.values()].filter((i) => i.el.matches(PRESSABLE)).map((i) => {
        const p = i.object.getWorldPosition(new THREE.Vector3()).project(camera);
        const r = i.el.getBoundingClientRect();
        return { name: i.el.getAttribute('aria-label') ?? i.el.textContent!, x: ((p.x + 1) / 2) * innerWidth, y: ((1 - p.y) / 2) * innerHeight, px: r.left + r.width / 2, py: r.top + r.height / 2 };
      });
    },
    samples() {
      const group = new THREE.Group();
      const blank = () => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 4; canvas.getContext('2d'); return new THREE.CanvasTexture(canvas); };
      const plane = (material: THREE.Material, shadow = false) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.1), material); m.castShadow = shadow; group.add(m); return m; };
      plane(printed(blank(), 0.85, { depthWrite: false }));
      plane(printed(blank(), 0.3, { roughness: 0.9, bumpMap: grains().fibre, bumpScale: 1.4, side: THREE.DoubleSide, alphaTest: 0.5, transparent: false }), true);
      plane(floating(blank()));
      const solid = plane(new THREE.MeshStandardMaterial({ metalness: 0.5, roughness: 0.52, roughnessMap: grains().scuffs, emissive: 0x111111 }), true);
      solid.receiveShadow = true;
      plane(new THREE.MeshStandardMaterial({ metalness: 0.45, roughness: 0.55, roughnessMap: grains().scuffs, emissive: 0x55082c }), true);
      plane(new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.2, depthWrite: false }));
      plane(new THREE.MeshStandardMaterial({ color: 0, emissive: 0x3ad7ff }));
      const cap = plane(gold, true);
      cap.position.x = 0.2;
      return group;
    },
    follow(dt) {
      // A touch behind, so it has weight, but never far enough off to miss a click.
      const ease = still ? 1 : 1 - Math.exp(-dt * 16);
      goal.set(0, 0, -DISTANCE).applyQuaternion(camera.quaternion).add(camera.position);
      stand.position.lerp(goal, ease);
      stand.quaternion.slerp(camera.quaternion, ease);
      // When the camera zooms in, only the world gets closer.
      stand.scale.setScalar(0.965 * (Math.tan((camera.fov * Math.PI) / 360) / Math.tan((FOV * Math.PI) / 360)));
    },
    update(time, dt) {
      const now = performance.now() / 1000;
      if (root && now >= nextLook) {
        nextLook = now + 0.09;
        over = at.x < 0 ? null : under(at.x, at.y);
        document.documentElement.style.setProperty('--cursor', over ? 'pointer' : 'default');
      }
      if (now >= nextScan) {
        nextScan = now + SCAN_MS / 1000;
        scan(now);
      }
      if (due.size) make(FRAME_MS);
      for (const item of items.values()) {
        const age = still ? 100 : now - item.born;
        const o = item.object;
        o.visible = age > 0;
        if (!o.visible) continue;
        item.tick?.(time, age, dt);
        if (item.kind === 'reaction' || item.kind === 'stamp') {
          o.position.copy(item.home);
          continue;
        }
        const k = easeOutBack(clamp01(age * 2.4));
        const pressed = item === over ? (held ? -0.18 : 0.3) : item.el.matches('button:focus-visible, a:focus-visible') ? 0.3 : 0;
        const ease = Math.min(1, dt * 9);
        o.position.x += (item.home.x - o.position.x) * ease;
        o.position.y += (item.home.y - o.position.y) * ease;
        const off = 1 - k;
        const side = Math.sign(item.home.x) || 1;
        if (age < 0.6) {
          // Flipped up from behind; dropped in; swept in from the wings; spun up from the floor; or thrown at the camera.
          o.position.x = item.home.x + [0, 0, side * 9, 0, 0][item.way]! * off;
          o.position.y = item.home.y + [0, 7, 0, -7, 0][item.way]! * off;
        }
        o.position.z += (off * [-7, -1, -1, -2, 5][item.way]! + pressed + (still ? 0 : Math.sin(time * 1.1 + item.order) * 0.03) - o.position.z) * (age < 0.6 ? 1 : ease);
        // Things at the sides turn in a little towards the middle, like a real desk.
        o.rotation.set(off * [-1.2, 0.9, 0, 0, 0.6][item.way]!, item.home.x * -0.028 + off * [1.3, 0, side * -1.5, 3, 0][item.way]! + (still ? 0 : Math.sin(time * 0.7 + item.order * 1.7) * 0.012), 0);
      }
      for (let i = gone.length; i--;) {
        const item = gone[i]!;
        item.leaving! += dt;
        const k = clamp01(item.leaving! / 0.35);
        item.object.position.z -= dt * 16 * k;
        item.object.scale.setScalar(Math.max(0.001, 1 - k * k));
        if (k < 1) continue;
        dispose(item.object);
        gone.splice(i, 1);
      }
    },
    dispose() {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerdown', onDown, { capture: true });
      document.removeEventListener('pointerup', onUp, { capture: true });
      document.removeEventListener('click', onClick, { capture: true });
      root = null;
      dispose(stand);
    },
  };
}
