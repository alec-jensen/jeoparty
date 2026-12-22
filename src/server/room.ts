// The data model. A room is one plain JSON document.
import type { Category, Mode, Phase, Result, Settings, Story } from '../shared/types.ts';

export interface Player {
  id: string;
  token: string;
  name: string;
  color: number;
  face: number;
  score: number;
  online: boolean;
  chips: number;
  streak: number;
  stats: Stats;
}

export interface Stats {
  correct: number;
  guesses: number;
  /** Wrong guesses made about this player's stories. */
  fooled: number;
  /** All guesses made about this player's stories. */
  faced: number;
  /** Times wrongly accused of someone else's story. */
  blamed: number;
  fastestMs: number | null;
}

export interface Clue {
  id: string;
  category: string;
  value: number;
  special: boolean;
  used: boolean;
  text: string;
  photo: string | null;
  storyId: string | null;
  authorId: string | null;
  answer: string | null;
}

export interface Guess {
  pick: string;
  double: boolean;
  at: number;
}

export interface Active {
  clueId: string;
  openedAt: number;
  guesses: Record<string, Guess>;
  buzzes: { playerId: string; pressedAt: number }[];
  buzzerOpen: boolean;
  /** Buzzes are collected until this time so latency doesn't decide the winner. */
  buzzWindowEnds: number | null;
  buzzWinnerId: string | null;
  lockedOut: string[];
  earlyUntil: Record<string, number>;
  wagerPlayerId: string | null;
  wager: number | null;
  rows: Result['rows'];
}

export interface Final {
  clue: Clue;
  eligible: string[];
  wagers: Record<string, number>;
  guesses: Record<string, string>;
  answers: Record<string, string>;
  judgments: Record<string, boolean>;
}

export interface Game {
  rounds: { columns: { title: string; clueIds: string[] }[] }[];
  clues: Record<string, Clue>;
  round: number;
  pickerId: string | null;
  active: Active | null;
  result: Result | null;
  final: Final | null;
  finalClue: Clue | null;
  history: { clueId: string; correct: number; guesses: number }[];
}

export interface Room {
  code: string;
  mode: Mode;
  hostId: string;
  createdAt: number;
  touchedAt: number;
  phase: Phase;
  deadline: number | null;
  duration: number;
  /** Milliseconds left on the clock while paused. */
  pausedLeft: number | null;
  paused: boolean;
  settings: Settings;
  categories: Category[];
  players: Player[];
  stories: Story[];
  boardText: string;
  game: Game | null;
}
