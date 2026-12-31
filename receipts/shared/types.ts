export type ActKind = 'board' | 'speed' | 'match' | 'final';

export type Phase =
  | 'lobby'
  | 'intro'        // act title card
  | 'board'        // picker chooses a tile
  | 'fill'         // everyone guesses the blacked-out words
  | 'judge'        // the real words, then each guess for the room to vote on
  | 'clue'         // everyone accuses someone
  | 'reveal'       // one story unmasked
  | 'rapsheet'     // the speed-round stories unmasked one after another
  | 'match'        // pin four stories on four people
  | 'match_reveal'
  | 'wager'        // bet on the final before seeing it
  | 'vote'         // story of the night
  | 'over';

/** What a single confession asks. */
export type QuestionStyle =
  | 'who'          // who did this?
  | 'evidence'     // the same, from the photo alone
  | 'redacted'     // some words are blacked out: what were they?
  | 'verdict'      // one name: guilty or innocent?
  | 'versus'       // one of these two did it
  | 'slow';        // the story comes out a few words at a time
/** What a set of four asks. */
export type SetStyle =
  | 'match'        // pin each on a person
  | 'rapsheet'     // one person: which of the four is theirs?
  | 'twice';       // which two are by the same person?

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
  /** Words the author picked to be blacked out, exactly as they appear in the text. */
  blank?: string | null;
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
  /** Stories it takes to fill each show length. */
  fills: Record<Minutes, number>;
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
  style: QuestionStyle;
  /** Verdict: whose name is on trial. */
  accusedId: string | null;
  /** People with their name on the line, who don't get to answer this one. */
  onTrialIds: string[];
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
  style: QuestionStyle;
  accusedId: string | null;
  /** The blacked-out words. */
  blank: string | null;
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
  style: SetStyle;
  /** Rap sheet: whose confession to find. */
  targetId: string | null;
  /** What you picked in the styles where you pick stories, not people. */
  myChoice: string[];
  stories: { id: string; category: string; text: string; photo: string | null; mine: boolean }[];
  suspects: string[];
  myPicks: Record<string, string>;
  doneIds: string[];
}

export interface MatchRevealView {
  style: SetStyle;
  targetId: string | null;
  myChoice: string[];
  /** Everyone who got the whole set right, once it's all out. */
  sweptIds: string[];
  items: { id: string; text: string; photo: string | null; open: boolean; authorId: string | null; correctIds: string[]; myPick: string | null }[];
  suspects: string[];
  /** Items before this index are unmasked. */
  step: number;
  /** Points each player has made from this set so far. */
  gains: Record<string, number>;
}

export interface FillView {
  id: string;
  category: string;
  value: number;
  special: boolean;
  text: string;
  photo: string | null;
  mine: string | null;
  /** True only in the author's own view. */
  isMine: boolean;
  doneIds: string[];
}

export interface JudgeView {
  id: string;
  category: string;
  value: number;
  special: boolean;
  text: string;
  photo: string | null;
  /** What was really there. */
  blank: string;
  /** The truth on its own; a guess to vote on; whose it was. */
  stage: 'truth' | 'vote' | 'named';
  number: number;
  of: number;
  guess: string | null;
  /** Whose guess it is. Empty until the vote is over. */
  byIds: string[];
  right: boolean | null;
  yes: number;
  no: number;
  /** How many have voted, and how many can. Never who: whoever is missing wrote it. */
  votes: number;
  voters: number;
  myVote: boolean | null;
  /** True only in the view of whoever wrote it. */
  isMine: boolean;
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
  /** Which step of the show this is. Sent back with every action, so late taps don't land on the next one. */
  turn: number;
  /** Where players reach the server, when that isn't the address this page was opened on. */
  origin?: string;
  /** The host has let everyone in to play. Until then people can only add stories. */
  open: boolean;
  paused: boolean;
  /** Paused because nobody is connected. */
  waiting: boolean;
  deadline: number | null;
  duration: number;
  settings: Settings;
  categories: Category[];
  players: PublicPlayer[];
  /** `claimed`: joined by picking a name, so their stories stay hidden in case it isn't really them. */
  /** This big screen is signed in as the show's creator, so it gets the controls. */
  canRun: boolean;
  me: { id: string; isHost: boolean; allIns: number; claimed: boolean; stories: Story[] } | null;
  storyTotal: number;
  plan: PlanPreview | null;
  act: ActView | null;
  board: BoardView | null;
  pickerId: string | null;
  fill: FillView | null;
  judge: JudgeView | null;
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
  | { type: 'open'; open: boolean }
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
  | { type: 'choose'; storyIds: string[] }
  | { type: 'fill'; text: string }
  | { type: 'judge'; right: boolean }
  | { type: 'wager'; amount: number }
  | { type: 'vote'; storyId: string }
  | { type: 'hold' }
  | { type: 'next' }
  | { type: 'revealNow' }
  | { type: 'skip' }
  | { type: 'skipRound' }
  | { type: 'pause' }
  | { type: 'adjust'; playerId: string; delta: number }
  | { type: 'end' }
  | { type: 'rematch' };

export type ServerMessage =
  | { type: 'state'; view: View }
  | { type: 'error'; message: string }
  /** Nothing new: just shows the connection still works. */
  | { type: 'beat' }
  | { type: 'react'; playerId: string; emoji: string }
  | { type: 'gone'; reason: 'kicked' | 'missing' | 'private' };

export const REACTIONS = ['😂', '😱', '💀', '👏', '🧢', '🔥', '❤️', '🤨'] as const;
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

/** How many stories you pick in each kind of set. */
export const CHOICES: Record<SetStyle, number> = { match: 0, rapsheet: 1, twice: 2 };
export const MAX_BLANK_CHARS = 40;
/** What stands in for the blacked-out words. */
export const REDACTED = '\u2588\u2588\u2588\u2588\u2588\u2588';

/**
 * The timing of an answer, shared so that the clock, the big screen and every phone agree on when it
 * drops: the drum roll, then a beat for each person who doubled down, then the build-up.
 */
export function buildUp(result: Pick<Result, 'rows'>, quick = false) {
  const doubled = result.rows.filter((r) => r.allIn).map((r) => r.playerId);
  const roll = quick ? 1400 : 2400;
  const each = doubled.length ? Math.max(1300, 2800 - doubled.length * 250) : 0;
  const rise = doubled.length ? 3000 : 0;
  return { doubled, roll, each, rise, total: roll + each * doubled.length + rise };
}

/** When each place is announced once a show is over: third, second, the lights going out, and the winner. */
export const FINALE = { third: 2600, second: 5600, blackout: 8400, winner: 11_200 };
