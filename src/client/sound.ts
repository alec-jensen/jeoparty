// Every sound is synthesized here, so there is nothing to license.
import { useEffect, useRef } from 'preact/hooks';
import type { View } from '../shared/types.ts';

let audio: AudioContext | null = null;

export function unlockAudio() {
  audio ??= new AudioContext();
  void audio.resume();
}

function tone(freq: number, start: number, length: number, type: OscillatorType = 'triangle', volume = 0.2, glideTo?: number) {
  if (!audio) return;
  const t = audio.currentTime + start;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, t + length);
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(volume, t + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.001, t + length);
  osc.connect(gain).connect(audio.destination);
  osc.start(t);
  osc.stop(t + length + 0.05);
}

const notes = (freqs: number[], step: number, length: number, type?: OscillatorType, volume?: number) =>
  freqs.forEach((f, i) => tone(f, i * step, length, type, volume));

export const sfx = {
  join: () => notes([523, 784], 0.08, 0.15),
  start: () => notes([392, 523, 659, 784, 1047], 0.12, 0.35, 'square', 0.12),
  open: () => tone(220, 0, 0.35, 'sawtooth', 0.12, 660),
  special: () => notes([330, 415, 494, 659, 494, 659, 831], 0.09, 0.2, 'square', 0.14),
  lock: () => tone(880, 0, 0.08, 'sine', 0.15),
  buzz: () => tone(180, 0, 0.25, 'square', 0.25),
  tick: () => tone(1200, 0, 0.05, 'sine', 0.12),
  drum: () => { for (let i = 0; i < 26; i++) tone(90 + (i % 2) * 14, i * 0.075, 0.08, 'triangle', 0.08 + i * 0.008); },
  reveal: () => { notes([523, 659, 784], 0, 0.7, 'sawtooth', 0.09); tone(1047, 0.1, 0.6, 'triangle', 0.18); },
  wrong: () => tone(200, 0, 0.6, 'sawtooth', 0.18, 90),
  win: () => notes([523, 523, 523, 659, 587, 659, 784, 1047], 0.16, 0.3, 'square', 0.12),
};

/** Plays cues as the game moves between states. */
export function useGameSounds(view: View | null, enabled: boolean) {
  const last = useRef<{ phase: string; players: number; answered: number; buzz: string | null; result: string | null }>(null);
  useEffect(() => {
    if (!view) return;
    const now = {
      phase: view.phase,
      players: view.players.length,
      answered: view.clue?.answeredIds.length ?? 0,
      buzz: view.clue?.buzzWinnerId ?? null,
      result: view.result?.tileId ?? null,
    };
    const before = last.current;
    last.current = now;
    if (!enabled || !before) return;
    if (now.players > before.players) sfx.join();
    if (now.answered > before.answered) sfx.lock();
    if (now.buzz && now.buzz !== before.buzz) sfx.buzz();
    if (now.phase === before.phase) return;
    if (before.phase === 'lobby' && now.phase === 'board') sfx.start();
    else if (now.phase === 'clue' || now.phase === 'final_clue') view.clue?.special ? sfx.special() : sfx.open();
    else if (now.phase === 'wager' || now.phase === 'final_wager') sfx.special();
    else if (now.phase === 'over') sfx.win();
  });
}

/** Ticks through the last five seconds of a countdown. */
export function useTicks(msLeft: number | null, enabled: boolean) {
  const second = msLeft === null ? null : Math.ceil(msLeft / 1000);
  useEffect(() => {
    if (enabled && second !== null && second > 0 && second <= 5) sfx.tick();
  }, [second, enabled]);
}
