export type Mode = 'story' | 'classic';

export type Phase =
  | 'lobby'
  | 'board'
  | 'wager'        // classic Daily Double wager
  | 'clue'         // story: everyone guesses. classic: buzzers
  | 'judging'      // classic: quizmaster judges the spoken answer
  | 'reveal'
  | 'round_break'
  | 'final_wager'
  | 'final_clue'
  | 'final_judging'
  | 'final_reveal'
  | 'over';

export type GameLength = 'quick' | 'standard' | 'full';
export type Difficulty = 1 | 2 | 3;

export interface Settings {
  length: GameLength;
  answerSeconds: number;
  doubles: boolean;
}

export interface Category {
  id: string;
  title: string;
  prompt: string;
}

export interface Story {
  id: string;
  authorId: string;
  categoryId: string;
  text: string;
  photo: string | null;
  difficulty: Difficulty;
  played: boolean;
}

export interface PublicPlayer {
  id: string;
  name: string;
  color: number;
  face: number;
  score: number;
  online: boolean;
  isHost: boolean;
  /** Classic mode: the host runs the game and does not compete. */
  quizmaster: boolean;
  storyCount: number;
}

export interface TileView {
  id: string;
  value: number;
  used: boolean;
}

export interface BoardView {
  round: number;
  totalRounds: number;
  columns: { title: string; tiles: TileView[] }[];
}

export interface ClueView {
  tileId: string;
  category: string;
  value: number;
  special: boolean;
  /** Empty while a Daily Double wager is pending. */
  text: string;
  photo: string | null;
  deadline: number | null;
  duration: number;
  /** Players who have locked in a guess (never what they guessed). */
  answeredIds: string[];
  myPick: string | null;
  myDouble: boolean;
  /** Story mode: true only in the author's own view. */
  isMine: boolean;
  buzzerOpen: boolean;
  buzzWinnerId: string | null;
  lockedOutIds: string[];
  wagerPlayerId: string | null;
  wager: number | null;
  wagerMax: number;
  /** Classic mode: only ever sent to the quizmaster before the reveal. */
  answer: string | null;
}

export interface ResultRow {
  playerId: string;
  pick: string | null;
  correct: boolean;
  doubled: boolean;
  delta: number;
  wager: number | null;
  answerText: string | null;
}

export interface Result {
  tileId: string;
  category: string;
  value: number;
  text: string;
  photo: string | null;
  authorId: string | null;
  answer: string | null;
  rows: ResultRow[];
  authorDelta: number;
  frameBonus: number;
}

export interface Award {
  title: string;
  blurb: string;
  playerId: string;
  stat: string;
}

export interface RecapItem {
  category: string;
  text: string;
  photo: string | null;
  authorId: string | null;
  answer: string | null;
  correct: number;
  guesses: number;
}

export interface View {
  serverNow: number;
  code: string;
  mode: Mode;
  phase: Phase;
  paused: boolean;
  /** The current phase clock, if it has one. */
  deadline: number | null;
  duration: number;
  settings: Settings;
  categories: Category[];
  players: PublicPlayer[];
  me: { id: string; isHost: boolean; quizmaster: boolean; chips: number; stories: Story[] } | null;
  /** Classic mode: the quizmaster's editable board source. */
  boardText: string | null;
  storyTotal: number;
  board: BoardView | null;
  pickerId: string | null;
  clue: ClueView | null;
  result: Result | null;
  final: {
    category: string;
    eligibleIds: string[];
    doneIds: string[];
    myWager: number | null;
    wagerMax: number;
    /** Classic final judging: quizmaster only. */
    judging: { playerId: string; answer: string; wager: number; correct: boolean | null }[] | null;
  } | null;
  awards: Award[] | null;
  recap: RecapItem[] | null;
}

export type Action =
  | { type: 'start' }
  | { type: 'settings'; settings: Partial<Settings> }
  | { type: 'categories'; categories: { id?: string; title: string; prompt?: string }[] }
  | { type: 'boardText'; text: string }
  | { type: 'profile'; color: number; face: number }
  | { type: 'kick'; playerId: string }
  | { type: 'pick'; tileId: string }
  | { type: 'guess'; pick: string; double?: boolean }
  | { type: 'wager'; amount: number }
  | { type: 'buzz' }
  | { type: 'openBuzzers' }
  | { type: 'judge'; correct: boolean }
  | { type: 'finalAnswer'; text: string }
  | { type: 'judgeFinal'; playerId: string; correct: boolean }
  | { type: 'revealFinal' }
  | { type: 'revealNow' }
  | { type: 'skip' }
  | { type: 'next' }
  | { type: 'pause' }
  | { type: 'adjust'; playerId: string; delta: number }
  | { type: 'end' }
  | { type: 'rematch' };

export type ServerMessage =
  | { type: 'state'; view: View }
  | { type: 'error'; message: string }
  | { type: 'react'; playerId: string; emoji: string }
  | { type: 'gone'; reason: 'kicked' | 'missing' };

export const REACTIONS = ['😂', '😱', '💀', '👏', '🧢', '❤️'] as const;
export const AVATAR_FACES = ['🦊', '🐸', '🐙', '🦉', '🐼', '🦖', '🐝', '🦄', '🐧', '🦝', '🐲', '🦩', '🐌', '🦈', '🐐', '👻', '🤖', '👽'] as const;
export const AVATAR_COLORS = ['#FF3D8E', '#FFC83D', '#5EEBC1', '#7C5CFF', '#FF8A3D', '#5BA9FF', '#FF6B6B', '#B8F35A'] as const;
export const MAX_STORIES = 12;
export const MAX_STORY_CHARS = 320;
export const MAX_PLAYERS = 30;
