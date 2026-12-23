// The data model. A room is one plain JSON document.
import type { Category, Phase, Result, Settings, Story } from '../shared/types.ts';

export const ROOM_VERSION = 3;

export interface Player {
  id: string;
  token: string;
  name: string;
  color: number;
  face: number;
  score: number;
  online: boolean;
  /** Keys for people who picked this name when joining. They play as this player but can't read their stories. */
  claims?: string[];
  /** They said they have added all their stories. */
  done?: boolean;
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

export interface Room {
  version: number;
  code: string;
  hostId: string;
  /** The Jeoparty account that started the show. Shows made before this was recorded have none. */
  account?: string;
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
