// Loads the 3D set lazily and lets any screen say what it wants behind it.
import { useEffect, useRef, useState } from 'preact/hooks';

export type Mood = 'lobby' | 'board' | 'speed' | 'match' | 'tense' | 'reveal' | 'win';
export interface TokenSpec { name: string; color: number; face: number }
export interface BoardColumn { title: string; tiles: { id: string; value: number; used: boolean; text?: string }[] }
/** Screen rectangle in CSS pixels: left, top, width, height. */
export type Rect = [number, number, number, number];
export type Scene3D =
  | { kind: 'ambient'; mood: Mood; picked?: string }
  | { kind: 'board'; mood: Mood; columns: BoardColumn[]; rect: Rect }
  | { kind: 'title'; mood: Mood; title: string; y?: number; size?: number }
  | { kind: 'ring'; mood: Mood; title?: string; players: TokenSpec[] }
  | { kind: 'hero'; mood: Mood; player: TokenSpec }
  | { kind: 'podium'; mood: Mood; players: TokenSpec[] };

export interface StageApi {
  set: (scene: Scene3D) => void;
  burst: (kind: 'confetti' | 'coins') => void;
  shake: () => void;
  destroy: () => void;
}

let api: StageApi | null = null;
let wanted: Scene3D = { kind: 'ambient', mood: 'lobby' };
const listeners = new Set<() => void>();

export const stage = {
  set(scene: Scene3D) { wanted = scene; api?.set(scene); },
  burst(kind: 'confetti' | 'coins') { api?.burst(kind); },
  shake() { api?.shake(); },
};

export const setting3d = {
  get on() { try { return localStorage.getItem('rc:3d') !== 'off'; } catch { return true; } },
  toggle() {
    try { localStorage.setItem('rc:3d', this.on ? 'off' : 'on'); } catch {}
    listeners.forEach((l) => l());
  },
};

export function Backdrop({ high }: { high: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [on, setOn] = useState(setting3d.on);

  useEffect(() => {
    const listen = () => setOn(setting3d.on);
    listeners.add(listen);
    return () => void listeners.delete(listen);
  }, []);

  useEffect(() => {
    if (!on) return;
    let cancelled = false;
    let mine: StageApi | null = null;
    void import('./stage3d.ts').then(({ createStage }) => {
      if (cancelled) return;
      try {
        mine = api = createStage(canvas.current!, high);
        api.set(wanted);
        document.documentElement.classList.add('has3d');
      } catch (err) {
        console.warn('3D unavailable on this device', err);
      }
    });
    return () => {
      cancelled = true;
      mine?.destroy();
      if (api === mine) api = null;
      document.documentElement.classList.remove('has3d');
    };
  }, [on, high]);

  return on ? <canvas class="backdrop" ref={canvas} aria-hidden="true" /> : null;
}

export function useScene(scene: Scene3D) {
  const key = JSON.stringify(scene);
  useEffect(() => stage.set(scene), [key]);
}
