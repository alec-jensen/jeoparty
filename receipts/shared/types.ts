export type ActKind = 'board' | 'speed' | 'match' | 'final';

export type Phase =
  | 'lobby'
  | 'intro'        // act title card
  | 'board'        // picker chooses a tile
  | 'clue'         // everyone accuses someone
  | 'reveal'       // one story unmasked
  | 'rapsheet'     // the speed-round stories unmasked one after another
  | 'match'        // pin four stories on four people
  | 'match_reveal'
  | 'wager'        // bet on the final before seeing it
  | 'vote'         // story of the night
  | 'over';

export type Minutes = 20 | 40 | 60 | 90;
export type Pace = 'chill' | 'normal' | 'fast';

export interface Settings {
  minutes: Minutes;
  pace: Pace;
  doubles: boolean;
}

export interface Category {
  id: string;
  title: string;
}

export interface Story {
  id: string;
  authorId: string;
  categoryId: string;
  text: string;
  photo: string | null;
  /** "Get this one in": picked first when not everything fits. */
  starred: boolean;
  played: boolean;
}

export interface PublicPlayer {
  id: string;
  name: string;
  color: number;
  face: number;
  score: number;
  streak: number;
  online: boolean;
  isHost: boolean;
  storyCount: number;
  /** They said they have added all their stories. */
  done: boolean;
}

export interface PlanPreview {
  acts: { kind: ActKind; stories: number }[];
  used: number;
  total: number;
  /** Fewest and most stories any one writer gets into the show. */
  perPlayer: [number, number];
  minutes: number;
}

export interface ActView {
  kind: ActKind;
  number: number;
  of: number;
  title: string;
  blurb: string;
}

export interface BoardView {
  columns: { title: string; tiles: { id: string; value: number; used: boolean }[] }[];
}

export interface ClueView {
  id: string;
  category: string;
  value: number;
  special: boolean;
  text: string;
  photo: string | null;
  suspects: string[];
  /** Position within a speed round. */
  number: number;
  of: number;
  answeredIds: string[];
  myPick: string | null;
  myAllIn: boolean;
  /** True only in the author's own view. */
  isMine: boolean;
}

export interface ResultRow {
  playerId: string;
  pick: string | null;
  correct: boolean;
  allIn: boolean;
  delta: number;
  wager: number | null;
}

export interface Result {
  id: string;
  category: string;
  value: number;
  text: string;
  photo: string | null;
  authorId: string;
  suspects: string[];
  rows: ResultRow[];
  authorDelta: number;
  frameBonus: number;
}

export interface MatchView {
  stories: { id: string; category: string; text: string; photo: string | null; mine: boolean }[];
  suspects: string[];
  myPicks: Record<string, string>;
  doneIds: string[];
}

export interface MatchRevealView {
  items: { id: string; text: string; photo: string | null; authorId: string | null; correctIds: string[]; myPick: string | null }[];
  suspects: string[];
  /** Items before this index are unmasked. */
  step: number;
  /** Points each player has made from this set so far. */
  gains: Record<string, number>;
}

export interface VoteView {
  items: { id: string; text: string; photo: string | null; authorId: string }[];
  myVote: string | null;
  doneIds: string[];
}

export interface Award {
  title: string;
  icon: string;
  blurb: string;
  playerId: string;
  stat: string;
}

export interface RecapItem {
  id: string;
  category: string;
  text: string;
  photo: string | null;
  authorId: string;
  correct: number;
  guesses: number;
  votes: number;
}

export interface View {
  serverNow: number;
  code: string;
  phase: Phase;
  paused: boolean;
  deadline: number | null;
  duration: number;
  settings: Settings;
  categories: Category[];
  players: PublicPlayer[];
  /** `claimed`: joined by picking a name, so their stories stay hidden in case it isn't really them. */
  me: { id: string; isHost: boolean; allIns: number; claimed: boolean; stories: Story[] } | null;
  storyTotal: number;
  plan: PlanPreview | null;
  act: ActView | null;
  board: BoardView | null;
  pickerId: string | null;
  clue: ClueView | null;
  result: Result | null;
  /** Speed round: which unmasking we're on. */
  rapsheet: { number: number; of: number } | null;
  match: MatchView | null;
  matchReveal: MatchRevealView | null;
  wager: { category: string; max: number; mine: number | null; doneIds: string[] } | null;
  vote: VoteView | null;
  awards: Award[] | null;
  recap: RecapItem[] | null;
  bestStory: RecapItem | null;
}

export type Action =
  | { type: 'start' }
  | { type: 'settings'; settings: Partial<Settings> }
  | { type: 'categories'; categories: { id?: string; title: string }[] }
  | { type: 'profile'; color: number; face: number }
  | { type: 'star'; storyId: string; starred: boolean }
  | { type: 'done'; done: boolean }
  | { type: 'kick'; playerId: string }
  | { type: 'pick'; tileId: string }
  | { type: 'guess'; pick: string; allIn?: boolean }
  | { type: 'match'; storyId: string; pick: string }
  | { type: 'matchDone' }
  | { type: 'wager'; amount: number }
  | { type: 'vote'; storyId: string }
  | { type: 'hold' }
  | { type: 'next' }
  | { type: 'revealNow' }
  | { type: 'skip' }
  | { type: 'pause' }
  | { type: 'adjust'; playerId: string; delta: number }
  | { type: 'end' }
  | { type: 'rematch' };

export type ServerMessage =
  | { type: 'state'; view: View }
  | { type: 'error'; message: string }
  | { type: 'react'; playerId: string; emoji: string }
  | { type: 'gone'; reason: 'kicked' | 'missing' };

export const REACTIONS = ['😂', '😱', '💀', '👏', '🧢', '🔥', '❤️', '🤨'] as const;
export const AVATAR_FACES = [
  '🦊', '🐸', '🐙', '🦉', '🐼', '🦖', '🐝', '🦄', '🐧', '🦝', '🐲', '🦩', '🐌', '🦈', '🐐', '👻',
  '🤖', '👽', '🐯', '🐨', '🦁', '🐷', '🐵', '🐺', '🦇', '🐢', '🦀', '🍄', '🌵', '🎃',
] as const;
export const AVATAR_COLORS = [
  '#FF2E88', '#FFC933', '#3AD7FF', '#C6FF3D', '#7B4DFF', '#FF8A3D', '#2EE6A8', '#FF5C5C',
  '#6C8CFF', '#FF77E1',
] as const;

export const MAX_PLAYERS = 20;
export const MAX_STORIES = 30;
export const MAX_STARS = 3;
export const MAX_STORY_CHARS = 320;
export const MIN_PLAYERS = 3;
export const MIN_STORIES = 4;
export const ALL_INS = 3;
export const BEST_STORY_BONUS = 500;
