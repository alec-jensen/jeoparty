// Effects and most of the music are synthesized here. A file in public/sounds/receipts named after a
// sound (see the README there) is played instead of the built-in one.
import { BASE } from './base.ts';
import { useEffect, useRef } from 'preact/hooks';
import type { View } from '../shared/types.ts';
import { stage } from './stage.tsx';

let ctx: AudioContext | null = null;
let master: GainNode;
let verb: ConvolverNode;
let noiseBuffer: AudioBuffer;

const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch {} };

export const audio = {
  muted: read('rc:mute') === '1',
  toggle() {
    this.muted = !this.muted;
    write('rc:mute', this.muted ? '1' : '0');
    if (master) master.gain.value = this.muted ? 0 : 0.8;
    music(wanted);
  },
};

export function unlockAudio() {
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = audio.muted ? 0 : 0.8;
    const limiter = ctx.createDynamicsCompressor();
    master.connect(limiter).connect(ctx.destination);
    // A generated room reverb, so the effects sound like a studio.
    const impulse = ctx.createBuffer(2, ctx.sampleRate * 1.6, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const data = impulse.getChannelData(c);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3;
    }
    verb = ctx.createConvolver();
    verb.buffer = impulse;
    const wet = ctx.createGain();
    wet.gain.value = 0.22;
    verb.connect(wet).connect(master);
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const n = noiseBuffer.getChannelData(0);
    for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
    void loadOwnSounds();
  }
  void ctx.resume();
  // Browsers only let audio start from a tap, so a track refused earlier gets another go here.
  if (player?.paused && playing) void player.play().catch(() => {});
}

// ── Your own files ─────────────────────────────────────────────────────────

/** Sound name to file URL, for whatever is in public/sounds/receipts. */
const files = new Map<string, string>();
const buffers = new Map<string, AudioBuffer>();
const MUSIC_NAMES = ['lobby', 'think', 'speed', 'final'];

async function loadOwnSounds() {
  try {
    const list: string[] = await (await fetch(`${BASE}/api/sounds`)).json();
    for (const file of list) files.set(file.replace(/\.[a-z0-9]+$/i, '').toLowerCase(), `/sounds/receipts/${encodeURIComponent(file)}`);
    // Music may already be playing the built-in version.
    const now = playing;
    if (now && files.has(FILE_FOR[now])) { playing = null; music(now); }
    await Promise.all([...files].filter(([name]) => !MUSIC_NAMES.includes(name)).map(async ([name, url]) => {
      buffers.set(name, await ctx!.decodeAudioData(await (await fetch(url)).arrayBuffer()));
    }));
  } catch (err) {
    console.warn('Could not load custom sounds', err);
  }
}

function playFile(name: string): boolean {
  const buffer = buffers.get(name);
  if (!buffer || !ctx) return false;
  if (!audio.muted) {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(master);
    src.start();
  }
  return true;
}

interface ToneOptions { type?: OscillatorType; vol?: number; to?: number; wet?: boolean; attack?: number }

function tone(freq: number, at: number, len: number, o: ToneOptions = {}) {
  if (!ctx || audio.muted) return;
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = o.type ?? 'triangle';
  osc.frequency.setValueAtTime(freq, t);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + len);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(o.vol ?? 0.18, t + (o.attack ?? 0.012));
  gain.gain.exponentialRampToValueAtTime(0.0001, t + len);
  osc.connect(gain).connect(master);
  if (o.wet) gain.connect(verb);
  osc.start(t);
  osc.stop(t + len + 0.05);
}

interface NoiseOptions { vol?: number; type?: BiquadFilterType; freq?: number; to?: number; q?: number; wet?: boolean; attack?: number }

function noise(at: number, len: number, o: NoiseOptions = {}) {
  if (!ctx || audio.muted) return;
  const t = ctx.currentTime + at;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer;
  src.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = o.type ?? 'bandpass';
  filter.frequency.setValueAtTime(o.freq ?? 1500, t);
  if (o.to) filter.frequency.exponentialRampToValueAtTime(o.to, t + len);
  filter.Q.value = o.q ?? 0.8;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(o.vol ?? 0.2, t + (o.attack ?? 0.008));
  gain.gain.exponentialRampToValueAtTime(0.0001, t + len);
  src.connect(filter).connect(gain).connect(master);
  if (o.wet) gain.connect(verb);
  src.start(t, Math.random());
  src.stop(t + len + 0.05);
}

const notes = (freqs: number[], step: number, len: number, o?: ToneOptions, at = 0) =>
  freqs.forEach((f, i) => tone(f, at + i * step, len, o));

const synth = {
  tap: () => tone(620, 0, 0.06, { type: 'sine', vol: 0.09, to: 420 }),
  select: () => notes([660, 990], 0.05, 0.1, { type: 'square', vol: 0.05 }),
  join: () => { tone(330, 0, 0.14, { to: 880, type: 'sine', vol: 0.2, wet: true }); tone(1320, 0.11, 0.2, { vol: 0.08, wet: true }); },
  whoosh: () => noise(0, 0.5, { freq: 300, to: 4500, q: 1.2, vol: 0.22, attack: 0.2, wet: true }),
  flip: () => noise(0, 0.11, { type: 'highpass', freq: 2500, vol: 0.14 }),
  deal: (n = 5) => { for (let i = 0; i < n; i++) noise(i * 0.07, 0.08, { type: 'highpass', freq: 1800 + i * 200, vol: 0.12 }); },
  lock: () => { tone(520, 0, 0.09, { type: 'square', vol: 0.07 }); tone(1040, 0.05, 0.16, { vol: 0.12, wet: true }); },
  coins: () => { for (let i = 0; i < 9; i++) tone(1800 + Math.random() * 1600, i * 0.045, 0.14, { type: 'sine', vol: 0.09, wet: true }); },
  print: () => { for (let i = 0; i < 18; i++) noise(i * 0.035, 0.028, { freq: 3200 + (i % 3) * 500, q: 6, vol: 0.2 }); },
  stamp: () => {
    tone(130, 0, 0.35, { to: 40, type: 'sine', vol: 0.6 });
    noise(0, 0.16, { type: 'lowpass', freq: 2400, to: 200, vol: 0.55, wet: true });
  },
  drumroll: () => {
    for (let i = 0; i < 44; i++) noise(i * 0.05, 0.07, { freq: 220 + (i % 2) * 60, q: 0.9, vol: 0.06 + i * 0.006 });
  },
  cymbal: () => noise(0, 1.6, { type: 'highpass', freq: 5000, vol: 0.2, wet: true }),
  reveal: () => {
    sfx.stamp();
    sfx.cymbal();
    notes([523, 659, 784, 1047], 0.02, 0.9, { type: 'sawtooth', vol: 0.06, wet: true }, 0.03);
  },
  correct: () => notes([784, 1047, 1319, 1568], 0.07, 0.3, { vol: 0.14, wet: true }),
  wrong: () => notes([311, 294, 277, 196], 0.17, 0.28, { type: 'sawtooth', vol: 0.1, to: 180 }),
  applause: () => { for (let i = 0; i < 110; i++) noise(Math.random() * 2.2, 0.05, { freq: 900 + Math.random() * 2200, q: 1.5, vol: 0.05 + Math.random() * 0.07, wet: true }); },
  tick: (urgent = false) => tone(urgent ? 1500 : 1100, 0, 0.05, { type: 'sine', vol: urgent ? 0.16 : 0.08 }),
  heartbeat: () => { tone(70, 0, 0.18, { type: 'sine', vol: 0.45, to: 45 }); tone(62, 0.2, 0.2, { type: 'sine', vol: 0.3, to: 40 }); },
  airhorn: () => [0, 0.22, 0.44].forEach((at, i) => [349, 440, 523].forEach((f) => tone(f, at, i === 2 ? 0.7 : 0.17, { type: 'sawtooth', vol: 0.07, wet: true }))),
  act: () => {
    sfx.whoosh();
    tone(55, 0.35, 0.9, { type: 'sine', vol: 0.5 });
    notes([262, 330, 392, 523], 0.09, 0.5, { type: 'square', vol: 0.07, wet: true }, 0.35);
    noise(0.35, 1, { type: 'highpass', freq: 4000, vol: 0.12, wet: true });
  },
  yourTurn: () => notes([587, 880, 1175], 0.09, 0.22, { vol: 0.16, wet: true }),
  fanfare: () => {
    notes([523, 523, 523, 659], 0.14, 0.2, { type: 'square', vol: 0.09, wet: true });
    notes([784, 659, 784, 1047], 0.16, 0.3, { type: 'square', vol: 0.09, wet: true }, 0.62);
    [523, 659, 784, 1047].forEach((f) => tone(f, 1.3, 1.6, { type: 'sawtooth', vol: 0.05, wet: true }));
  },
};

export const sfx = Object.fromEntries(
  Object.entries(synth).map(([name, built]) => [name, (arg?: never) => { if (!playFile(name.toLowerCase())) (built as (a?: never) => void)(arg); }]),
) as typeof synth;

// ── Music ──────────────────────────────────────────────────────────────────

export type Track = 'house' | 'think' | 'rush' | 'verdict' | null;

const LOOPS = {
  think: { bpm: 96, bass: [110, 0, 110, 0, 98, 0, 98, 131], lead: [440, 0, 523, 0, 392, 0, 494, 0], hat: false },
  rush: { bpm: 156, bass: [147, 147, 175, 147, 196, 147, 175, 131], lead: [587, 698, 0, 784, 0, 698, 587, 0], hat: true },
  verdict: { bpm: 72, bass: [73, 0, 0, 0, 69, 0, 0, 0], lead: [294, 0, 311, 0, 294, 0, 277, 0], hat: false },
};

let timer: ReturnType<typeof setInterval> | null = null;
let player: HTMLAudioElement | null = null;
let playing: Track = null;
/** The track the game is asking for, remembered while muted. */
let wanted: Track = null;

/** Names your own files go by. */
const FILE_FOR = { house: 'lobby', think: 'think', rush: 'speed', verdict: 'final' } as const;

export function music(track: Track) {
  wanted = track;
  if (audio.muted) track = null;
  if (track === playing) return;
  playing = track;
  if (timer) clearInterval(timer);
  timer = null;
  player?.pause();
  if (!track) return;
  const own = files.get(FILE_FOR[track]);
  if (own || track === 'house') {
    player ??= new Audio();
    player.volume = 0.35;
    player.loop = !!own;
    const next = () => { player!.src = `/sounds/bg_music/${1 + Math.floor(Math.random() * 6)}.mp3`; };
    if (own) player.src = own;
    else next();
    player.onended = own ? null : () => { next(); void player!.play().catch(() => {}); };
    void player.play().catch(() => {});
    return;
  }
  const loop = LOOPS[track];
  const beat = 60 / loop.bpm / 2;
  let step = 0;
  timer = setInterval(() => {
    const i = step++ % 8;
    if (loop.bass[i]) tone(loop.bass[i]!, 0, beat * 1.4, { type: 'sine', vol: 0.16 });
    if (loop.lead[i]) tone(loop.lead[i]!, 0, beat * 0.8, { type: 'triangle', vol: 0.04, wet: true });
    if (loop.hat) noise(0, 0.04, { type: 'highpass', freq: 7000, vol: i % 2 ? 0.05 : 0.1 });
    if (track === 'verdict' && i % 4 === 0) sfx.heartbeat();
  }, beat * 1000);
}

// ── Cues ───────────────────────────────────────────────────────────────────

/** Sound and 3D reactions to the game moving on. `big` is the shared screen. */
export function useCues(view: View | null, big: boolean) {
  const last = useRef<{ phase: string; players: number; answered: number; act: number; key: string } | null>(null);
  useEffect(() => {
    if (!view) return;
    const now = {
      phase: view.phase,
      players: view.players.length,
      answered: view.clue?.answeredIds.length ?? view.wager?.doneIds.length ?? view.vote?.doneIds.length ?? view.match?.doneIds.length ?? 0,
      act: view.act?.number ?? 0,
      key: `${view.phase}:${view.clue?.id ?? ''}:${view.act?.number ?? ''}`,
    };
    const before = last.current;
    last.current = now;
    if (!before) return;
    if (big) {
      if (now.players > before.players) sfx.join();
      if (now.answered > before.answered) sfx.lock();
    }
    if (now.key === before.key) return;
    switch (now.phase) {
      case 'intro': if (big) sfx.act(); break;
      case 'board': big ? sfx.deal(6) : view.pickerId === view.me?.id && sfx.yourTurn(); break;
      case 'clue': if (big) view.clue?.special ? sfx.airhorn() : sfx.print(); else sfx.flip(); break;
      case 'match': case 'wager': if (big) sfx.whoosh(); break;
      case 'vote': if (big) sfx.applause(); break;
      case 'over': if (big) { sfx.fanfare(); sfx.applause(); } stage.burst('confetti'); setTimeout(() => stage.burst('coins'), 1800); break;
    }
  });
}

export function useTicks(msLeft: number | null, on: boolean) {
  const second = msLeft === null ? null : Math.ceil(msLeft / 1000);
  useEffect(() => {
    if (on && second !== null && second > 0 && second <= 5) sfx.tick(second <= 3);
  }, [second, on]);
}
