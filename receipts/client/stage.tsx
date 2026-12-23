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
  /** `shown`: how many places have been announced, from third up. */
  | { kind: 'podium'; mood: Mood; players: TokenSpec[]; shown?: number };

/** How a player on the stage is taking things. */
export type Mood3 = 'idle' | 'think' | 'ready' | 'pick' | 'nervous' | 'watch' | 'swagger' | 'cheer' | 'sad' | 'caught' | 'dance' | 'asleep';
/** A player standing on the stage. The star of the moment steps forward. */
export interface Actor extends TokenSpec { id: string; mood: Mood3; star?: boolean }

/** How a moment is lit and shot. Everything is 0 to 1. */
export interface Drama {
  /** How far the house lights go down. */
  dim: number;
  /** Who the spotlights are on. */
  focus?: string | null;
  /** How far the camera pushes in. */
  push?: number;
  /** The lights throb, for running out of time. */
  pulse?: boolean;
}

export type Burst = 'confetti' | 'coins' | 'fireworks';

export interface StageApi {
  set: (scene: Scene3D) => void;
  drama: (drama: Drama) => void;
  /** Who is on stage. `room` is the stretch of screen they can stand along, from 0 at the left to 1. */
  cast: (actors: Actor[], room: [number, number]) => void;
  burst: (kind: Burst, amount?: number) => void;
  /** Settles when the set is worth looking at. */
  ready: Promise<void>;
  shake: () => void;
  ui: (root: HTMLElement | null) => boolean;
  destroy: () => void;
}

let api: StageApi | null = null;
let wanted: Scene3D = { kind: 'ambient', mood: 'lobby' };
let mood3: Drama = { dim: 0 };
let playing: { actors: Actor[]; room: [number, number] } = { actors: [], room: [0, 1] };
const listeners = new Set<() => void>();
let page: HTMLElement | null = null;

/** Hides the flat page only while something is standing in for it. */
const showSolid = () => document.documentElement.classList.toggle('ui3d', !!api?.ui(page));

export const stage = {
  set(scene: Scene3D) { wanted = scene; api?.set(scene); },
  drama(drama: Drama) { mood3 = drama; api?.drama(drama); },
  cast(actors: Actor[], room: [number, number]) { playing = { actors, room }; api?.cast(actors, room); },
  burst(kind: Burst, amount?: number) { api?.burst(kind, amount); },
  shake() { api?.shake(); },
  /** Shows this element's contents as objects in the scene instead of flat on top of it. */
  ui(root: HTMLElement | null) { page = root; showSolid(); },
};

export const setting3d = {
  get on() { try { return localStorage.getItem('rc:3d') !== 'off'; } catch { return true; } },
  toggle() {
    try { localStorage.setItem('rc:3d', this.on ? 'off' : 'on'); } catch {}
    listeners.forEach((l) => l());
  },
};

export function Backdrop({ high, onReady }: { high: boolean; onReady?: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [on, setOn] = useState(setting3d.on);
  /** Goes up each time the graphics driver gives out and the set is built again, on a new canvas. */
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const listen = () => setOn(setting3d.on);
    listeners.add(listen);
    return () => void listeners.delete(listen);
  }, []);

  useEffect(() => {
    if (!on) return onReady?.();
    let cancelled = false;
    let mine: StageApi | null = null;
    // Never leave anyone on the loading screen, whatever part of this is slow or stuck. The flat page
    // is there underneath until the set is standing.
    const enough = setTimeout(() => onReady?.(), 12_000);
    const lost = () => {
      if (cancelled) return;
      console.warn('The 3D set was lost');
      try { mine?.destroy(); } catch {}
      if (api === mine) api = null;
      mine = null;
      showSolid();
      document.documentElement.classList.remove('has3d');
      // Try again, but don't keep at it on a machine that can't.
      if (attempt < 3) setTimeout(() => { if (!cancelled) setAttempt((n) => n + 1); }, 1500);
    };
    void import('./stage3d.ts').then(async ({ createStage }) => {
      if (cancelled) return;
      try {
        const made = await createStage(canvas.current!, high, 'receipts', lost);
        if (cancelled) return made.destroy();
        mine = api = made;
        api.set(wanted);
        api.drama(mood3);
        api.cast(playing.actors, playing.room);
        showSolid();
        void made.ready.then(() => { if (!cancelled) onReady?.(); });
        document.documentElement.classList.add('has3d');
      } catch (err) {
        console.warn('3D unavailable on this device', err);
        onReady?.();
      }
    }).catch((err) => {
      console.warn('3D could not be loaded', err);
      onReady?.();
    });
    return () => {
      cancelled = true;
      clearTimeout(enough);
      mine?.destroy();
      if (api === mine) api = null;
      showSolid();
      document.documentElement.classList.remove('has3d');
    };
  }, [on, high, attempt]);

  return on ? <canvas key={attempt} class="backdrop" ref={canvas} aria-hidden="true" /> : null;
}

export function useScene(scene: Scene3D) {
  const key = JSON.stringify(scene);
  useEffect(() => stage.set(scene), [key]);
}

// Live reload, in development only. The set can't be swapped while it is running: half of it would
// be left holding on to the old half. Start the page over instead.
interface Hot { on: (event: 'vite:beforeUpdate', then: (change: { updates: { path: string }[] }) => void) => void }
(import.meta as { hot?: Hot }).hot?.on('vite:beforeUpdate', ({ updates }) => {
  if (updates.some((u) => /(3d|shaders|meter|stage)\.tsx?$/.test(u.path))) location.reload();
});
