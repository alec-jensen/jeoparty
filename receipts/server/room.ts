// The data model. A room is one plain JSON document.
import type { Category, Phase, QuestionStyle, Result, SetStyle, Settings, Story } from '../shared/types.ts';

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
  /** Shows started before there were styles have none, and ask who. */
  style?: QuestionStyle;
  /** The story's blacked-out words. */
  blank?: string | null;
  /** Whose name is on trial. Chosen when the clue opens. */
  accusedId?: string | null;
  special: boolean;
  used: boolean;
  /** Set when the author is removed. */
  dropped: boolean;
  /** Chosen when the clue opens; always includes the author. */
  suspects: string[];
}

/** Somebody's guess at the blacked-out words, and what the room made of it. */
export interface Judged {
  text: string;
  /** More than one if they wrote the same thing. */
  byIds: string[];
  right: boolean | null;
  yes: number;
  no: number;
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
  | { kind: 'match'; sets: string[][]; styles?: SetStyle[]; targets?: (string | null)[]; index: number }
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
  /** The order this set's stories are unsealed in. */
  order?: string[];
  chosen?: Record<string, string[]>;
  swept?: string[];
  /** What everyone guessed was blacked out, for each redacted story. */
  fills?: Record<string, Record<string, { text: string; ms: number }>>;
  judge?: { stage: 'truth' | 'vote' | 'named'; index: number; items: Judged[]; votes: Record<string, boolean> } | null;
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
  /** The host has let everyone in to play. Until then people can only add stories. */
  open?: boolean;
  deadline: number | null;
  duration: number;
  paused: boolean;
  pausedLeft: number | null;
  /** Paused by itself because nobody was connected. Carries on when somebody is. */
  waiting?: boolean;
  /** Goes up with every step of the show, so a tap meant for the last one can be told apart. */
  turn?: number;
  settings: Settings;
  categories: Category[];
  players: Player[];
  stories: Story[];
  show: Show | null;
}
