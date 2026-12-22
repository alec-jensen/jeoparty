// The data model. A room is one plain JSON document.
import type { BoardDoc } from '../shared/boardDoc.ts';
import type { Category, Mode, Phase, QuizOutcome, Result, Settings, Story } from '../shared/types.ts';

export const ROOM_VERSION = 3;

export interface Player {
  id: string;
  token: string;
  name: string;
  color: number;
  face: number;
  score: number;
  online: boolean;
  team: number | null;
  allIns: number;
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
  /** Times wrongly accused. */
  blamed: number;
  fastestMs: number | null;
  bestStreak: number;
}

export interface Clue {
  id: string;
  storyId: string;
  authorId: string;
  category: string;
  text: string;
  photo: string | null;
  value: number;
  special: boolean;
  used: boolean;
  /** Set when the author is removed. */
  dropped: boolean;
  /** Chosen when the clue opens; always includes the author. */
  suspects: string[];
}

export interface Guess {
  pick: string;
  allIn: boolean;
  /** Milliseconds it took. */
  ms: number;
}

export type Act =
  | { kind: 'board'; columns: { title: string; clueIds: string[] }[] }
  | { kind: 'speed'; clueIds: string[]; index: number }
  | { kind: 'match'; sets: string[][]; index: number }
  | { kind: 'final'; clueId: string };

export interface Show {
  acts: Act[];
  act: number;
  clues: Record<string, Clue>;
  pickerId: string | null;
  current: string | null;
  openedAt: number;
  guesses: Record<string, Record<string, Guess>>;
  result: Result | null;
  /** Progress through a rapsheet or match reveal. */
  step: number;
  matchPicks: Record<string, Record<string, string>>;
  matchDone: Record<string, true>;
  gains: Record<string, number>;
  wagers: Record<string, number>;
  shortlist: string[];
  votes: Record<string, string>;
  history: { clueId: string; correct: number; guesses: number }[];
  /** How often each player has stood in a lineup, to share the suspicion around. */
  accused: Record<string, number>;
}

export interface QuizClue {
  id: string;
  category: string;
  value: number;
  text: string;
  answer: string;
  double: boolean;
  used: boolean;
}

export interface Quiz {
  rounds: { columns: { title: string; clueIds: string[] }[] }[];
  clues: Record<string, QuizClue>;
  round: number;
  pickerId: string | null;
  active: {
    clueId: string;
    openedAt: number;
    buzzes: { playerId: string; pressedAt: number }[];
    buzzerOpen: boolean;
    /** Buzzes are collected until this time so latency doesn't decide the winner. */
    buzzWindowEnds: number | null;
    buzzWinnerId: string | null;
    /** Sides that have already missed this one. */
    lockedOut: string[];
    earlyUntil: Record<string, number>;
    wagerPlayerId: string | null;
    wager: number | null;
    rows: QuizOutcome[];
  } | null;
  outcome: { clueId: string; rows: QuizOutcome[] } | null;
  last: string | null;
  /** Keyed by side: a team, or a lone player. */
  final: { clueId: string; eligible: string[]; wagers: Record<string, number>; answers: Record<string, string>; judgments: Record<string, boolean> } | null;
}

export interface Room {
  version: number;
  mode: Mode;
  boardDoc: BoardDoc;
  teamNames: string[];
  quiz: Quiz | null;
  code: string;
  hostId: string;
  createdAt: number;
  touchedAt: number;
  phase: Phase;
  deadline: number | null;
  duration: number;
  paused: boolean;
  pausedLeft: number | null;
  settings: Settings;
  categories: Category[];
  players: Player[];
  stories: Story[];
  show: Show | null;
}
