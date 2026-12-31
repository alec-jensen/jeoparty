// Plays the recordings in public/sounds/receipts (see the README there), and nothing else: no sound is
// ever generated. One without a recording stays silent.
import { haptic, type Haptic } from '../../src/scripts/haptics.ts';
import { BASE } from './base.ts';
import { follow, meter } from './meter.ts';
import { useEffect, useRef } from 'preact/hooks';
import { FINALE, type View } from '../shared/types.ts';
import { stage } from './stage.tsx';

let ctx: AudioContext | null = null;
let master: GainNode;
let analyser: AnalyserNode;
let musicLevel: GainNode;
/** Everything ends up here on its way out. */
let out: GainNode;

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
    out = ctx.createGain();
    out.channelCount = 2;
    out.channelCountMode = 'explicit';
    out.connect(ctx.destination);
    master.connect(limiter).connect(out);
    meter.listen = standSpeakers(ctx);
    // Listens in on everything, for the speakers and lights on the set.
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.55;
    master.connect(analyser);
    follow(analyser);
    meter.firework = firework;
    musicLevel = ctx.createGain();
    musicLevel.connect(out);
    musicLevel.connect(analyser);
    void loadOwnSounds();
  }
  void ctx.resume();
  measureMusic();
  // Browsers only let audio start from a tap, so a track refused earlier gets another go here.
  if (player?.paused && playing) void player.play().catch(() => {});
}

// Laptops and phones suspend sound when they sleep, and don't always bring it back.
document.addEventListener('visibilitychange', () => { if (!document.hidden) void ctx?.resume(); });

// ── The recordings ─────────────────────────────────────────────────────────

/** Sound name to file URL, for whatever is in public/sounds/receipts. */
const files = new Map<string, string>();
const buffers = new Map<string, AudioBuffer>();
/** Music is streamed, and can come as a numbered set: round-1, round-2… */
const MUSIC = /^(lobby|round|think|speed|final|victory)(-\d+)?$/;

/** The files for a sound: `name`, or `name-1`, `name-2`… Uncut `-full` originals are never used. */
const variants = (name: string) => [...files.keys()].filter((k) => k === name || (k.startsWith(`${name}-`) && /^\d+$/.test(k.slice(name.length + 1)))).sort();

let listing: Promise<void> | null = null;
/** Music waits for this, to know which tracks there are. */
let listed = false;

function listOwnSounds() {
  return (listing ??= fetch(`${BASE}/api/sounds`)
    .then((res) => res.json())
    .then((list: string[]) => {
      for (const file of list) files.set(file.replace(/\.[a-z0-9]+$/i, '').toLowerCase(), `/sounds/receipts/${encodeURIComponent(file)}`);
    })
    .catch((err) => console.warn('Could not list custom sounds', err))
    .then(() => {
      listed = true;
      music(wanted);
    }));
}

async function loadOwnSounds() {
  try {
    await listOwnSounds();
    await Promise.all([...files].filter(([name]) => !MUSIC.test(name) && !name.endsWith('-full')).map(async ([name, url]) => {
      buffers.set(name, await ctx!.decodeAudioData(await (await fetch(url)).arrayBuffer()));
      // The tap that first allows sound is over before the files arrive, so catch up if it was just now.
      const sound = [...missed].find(([want]) => variants(want).includes(name));
      if (!sound) return;
      missed.delete(sound[0]);
      if (performance.now() - sound[1] < 900) playFile(sound[0]);
    }));
  } catch (err) {
    console.warn('Could not load custom sounds', err);
  }
}

/** Sounds asked for before they had loaded, and when. */
const missed = new Map<string, number>();

interface How { /** Seconds into the recording to start at. */ from?: number; rate?: number; gain?: number }

function playFile(name: string, { from = 0, rate = 1, gain = 1 }: How = {}) {
  const names = variants(name);
  const buffer = buffers.get(names[Math.floor(Math.random() * names.length)] ?? '');
  if (!buffer || !ctx) return void missed.set(name, performance.now());
  if (audio.muted) return;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = rate;
  if (gain === 1) src.connect(master);
  else src.connect(new GainNode(ctx, { gain })).connect(master);
  src.start(0, from);
  if (SOLO.has(name)) hush(Math.min(QUIET[name] ?? 99, buffer.duration - from));
}

/** Recordings with a long tail give the music back sooner than their full length. */
const QUIET: Record<string, number> = { doubledown: 2.6, riser: 8.5 };
/** Big moments that the music makes way for. Quick ones play over it. */
const SOLO = new Set(['act', 'fanfare', 'reveal', 'airhorn', 'drumroll', 'applause', 'alarm', 'correct', 'wrong', 'fooled', 'doubledown', 'riser']);
let quietUntil = 0;

/** Fades the music out now, and back in once the longest of these sounds has finished. */
function hush(seconds: number) {
  const now = ctx!.currentTime;
  quietUntil = Math.max(quietUntil, now + seconds);
  musicLevel.gain.cancelScheduledValues(now);
  musicLevel.gain.setTargetAtTime(0, now, 0.05);
  musicLevel.gain.setTargetAtTime(1, quietUntil, 0.4);
}

const SOUNDS = [
  'tap', 'select', 'join', 'whoosh', 'flip', 'deal', 'lock', 'coins', 'print', 'stamp', 'drumroll', 'reveal', 'correct', 'wrong',
  'applause', 'tick', 'alarm', 'airhorn', 'act', 'yourTurn', 'fanfare', 'doubleDown', 'fooled', 'streak', 'perfect', 'award',
] as const;
type Sound = (typeof SOUNDS)[number];

/** What a phone feels for each sound. On a computer these do nothing. */
const FEEL: Partial<Record<Sound, Haptic>> = {
  tap: 'tap', select: 'select', lock: 'lock', flip: 'clue', coins: 'coins', stamp: 'stamp',
  yourTurn: 'yourturn', correct: 'correct', wrong: 'wrong', fanfare: 'win',
};

export const sfx = Object.fromEntries(SOUNDS.map((name) => [name, () => {
  const feel = FEEL[name];
  if (feel) haptic(feel);
  playFile(name.toLowerCase());
}])) as Record<Sound, () => void>;

/** How far into the riser its big hit lands. */
const PEAK = 6.9;
/** The build-up before an answer, started so that it peaks exactly as the answer drops. */
export const riser = (seconds: number) => playFile('riser', { from: Math.max(0, PEAK - seconds) });

let lastFirework = 0;
/** A firework leaving the ground, and then going off: one bang and its crackle, layered. */
export const firework = {
  up() {
    // A sky full of them would only be noise.
    if (!ctx || ctx.currentTime - lastFirework < 0.4) return;
    lastFirework = ctx.currentTime;
    playFile('firework-scream', { rate: 0.92 + Math.random() * 0.25, gain: 0.3 });
  },
  burst() {
    const rate = 0.88 + Math.random() * 0.24;
    playFile('firework-single', { rate, gain: 0.55 });
    playFile('firework-crackle', { rate, gain: 0.6 });
  },
};

// ── Music ──────────────────────────────────────────────────────────────────

/** `pick` and `clue` are a normal round: the board, and a clue on it. */
export type Track = 'house' | 'pick' | 'clue' | 'think' | 'rush' | 'verdict' | 'victory' | null;

/** Which recordings each moment uses: the first of these that exists. */
const SOURCES = {
  house: ['lobby'],
  pick: ['round', 'lobby'],
  clue: ['round', 'think'],
  think: ['think', 'round'],
  rush: ['speed'],
  verdict: ['final'],
  victory: ['victory', 'lobby'],
} as const;

let player: HTMLAudioElement | null = null;
/** What is sounding now, so moving between moments that share music doesn't restart it. */
let playing = '';
/** The track the game is asking for, remembered while muted. */
let wanted: Track = null;
/** Where each set of tracks had got to. */
const places = new Map<string, { index: number; time: number }>();

/**
 * Plays the left and right channels out of the stacks on either side of the set, as heard from the
 * camera. Until a set asks for it by calling this, sound is plain stereo.
 */
function standSpeakers(audioContext: AudioContext) {
  let placed = false;
  return (at: { x: number; y: number; z: number }, facing: { x: number; y: number; z: number }) => {
    if (!placed) {
      placed = true;
      const sides = audioContext.createChannelSplitter(2);
      out.disconnect();
      out.connect(sides);
      [-1, 1].forEach((side, channel) => {
        const speaker = new PannerNode(audioContext, {
          panningModel: 'equalpower', distanceModel: 'inverse', refDistance: 22, rolloffFactor: 1.6,
          // Set wider than the stacks look: true to scale, they'd be almost on top of each other.
          positionX: side * 17, positionY: 0.4, positionZ: -7.2,
        });
        // Each stack only gets half the signal, so give back what the split takes away.
        const lift = new GainNode(audioContext, { gain: 1.4 });
        sides.connect(speaker, channel).connect(lift).connect(audioContext.destination);
      });
    }
    const { listener, currentTime } = audioContext;
    const set = (name: 'positionX' | 'positionY' | 'positionZ' | 'forwardX' | 'forwardY' | 'forwardZ', value: number) => listener[name]?.setTargetAtTime(value, currentTime, 0.03);
    set('positionX', at.x);
    set('positionY', at.y);
    set('positionZ', at.z);
    set('forwardX', facing.x);
    set('forwardY', facing.y);
    set('forwardZ', facing.z);
  };
}

let measured = false;
/** Sends the music player through the audio graph, once both exist, so it can be faded and measured. */
function measureMusic() {
  if (measured || !ctx || !player) return;
  measured = true;
  const source = ctx.createMediaElementSource(player);
  source.connect(musicLevel);
}

export function music(track: Track) {
  wanted = track;
  if (!listed) {
    if (track) void listOwnSounds();
    return;
  }
  const key = (track && !audio.muted && SOURCES[track].find((n) => variants(n).length)) || '';
  if (key === playing) return;
  const old = places.get(playing);
  if (old && player) old.time = player.currentTime;
  playing = key;
  player?.pause();
  if (!key) return;

  const list = variants(key).map((n) => files.get(n)!);
  let place = places.get(key);
  if (!place) places.set(key, (place = { index: Math.floor(Math.random() * list.length), time: 0 }));
  const here = place;
  player ??= new Audio();
  measureMusic();
  player.volume = 0.35;
  player.loop = list.length === 1;
  player.src = list[here.index % list.length]!;
  player.currentTime = here.time;
  player.onended = () => {
    here.index = (here.index + 1) % list.length;
    player!.src = list[here.index]!;
    void player!.play().catch(() => {});
  };
  player.onerror = () => {
    // The connection dropped while streaming. Ask again once it may be back.
    if (!playing) return;
    playing = '';
    setTimeout(() => music(wanted), 3000);
  };
  void player.play().catch(() => {});
}

// ── Cues ───────────────────────────────────────────────────────────────────

/** Sound and 3D reactions to the game moving on. `big` is the shared screen. */
export function useCues(view: View | null, big: boolean) {
  const last = useRef<{ phase: string; players: number; asked: number; open: boolean; answered: number; act: number; key: string } | null>(null);
  useEffect(() => {
    if (!view) return;
    const now = {
      phase: view.phase,
      players: view.players.length,
      asked: view.players.filter((p) => p.online && !view.clue?.onTrialIds.includes(p.id)).length,
      open: view.open,
      answered: view.clue?.answeredIds.length ?? view.fill?.doneIds.length ?? view.judge?.votes ?? view.wager?.doneIds.length ?? view.vote?.doneIds.length ?? view.match?.doneIds.length ?? 0,
      act: view.act?.number ?? 0,
      key: `${view.phase}:${view.clue?.id ?? (view.judge ? `${view.judge.number}${view.judge.stage}` : '')}:${view.act?.number ?? ''}`,
    };
    const before = last.current;
    last.current = now;
    if (!before) return;
    if (big) {
      if (now.players > before.players) sfx.join();
      if (now.open && !before.open) stage.burst('fireworks', 6);
      if (now.answered > before.answered) sfx.lock();
    }
    if (now.key === before.key) return;
    if (!big) {
      if (now.phase === 'intro' || now.phase === 'match' || now.phase === 'wager' || now.phase === 'vote') haptic('alert');
      if (now.phase === 'over') setTimeout(() => haptic('win'), FINALE.winner);
    }
    switch (now.phase) {
      case 'intro': if (big) sfx.act(); break;
      // The answer is coming up without everyone having locked in: time ran out.
      case 'reveal': if (big && before.phase === 'clue' && before.answered < before.asked) sfx.alarm(); break;
      case 'board': big ? sfx.deal() : view.pickerId === view.me?.id && sfx.yourTurn(); break;
      case 'fill': if (big) sfx.print(); else haptic('alert'); break;
      case 'judge':
        if (view.judge!.stage === 'vote') big ? sfx.flip() : haptic('alert');
        else if (big) view.judge!.stage === 'truth' ? sfx.reveal() : view.judge!.right ? sfx.correct() : sfx.wrong();
        break;
      case 'clue': if (big) view.clue?.special ? sfx.airhorn() : sfx.print(); else sfx.flip(); break;
      case 'match': case 'wager': if (big) sfx.whoosh(); break;
      case 'vote': if (big) sfx.applause(); break;
      // The big screen announces the winner in its own time: see Finale.
      case 'over': if (!big) setTimeout(() => stage.burst('confetti'), FINALE.winner); break;
    }
  });
}

export function useTicks(msLeft: number | null, on: boolean, phone = false) {
  const second = msLeft === null ? null : Math.ceil(msLeft / 1000);
  useEffect(() => {
    if (on && second !== null && second > 0 && second <= 5) {
      sfx.tick();
      if (phone) haptic(second <= 3 ? 'urgent' : 'tick');
    }
  }, [second, on]);
}
