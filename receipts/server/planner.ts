// Decides which stories make the show, and in which act, for a given length.
import type { PlanPreview, QuestionStyle, SetStyle, Settings, Story } from '../shared/types.ts';
import type { Act, Clue, Room, Show } from './room.ts';

export type Rng = () => number;

const PLANS = {
  20: { boards: [10], speed: 8, match: 1 },
  40: { boards: [20], speed: 12, match: 2 },
  60: { boards: [20, 10], speed: 16, match: 3 },
  90: { boards: [25, 20], speed: 24, match: 4 },
} as const;

export function capacity(settings: Settings): number {
  const p = PLANS[settings.minutes];
  return p.boards.reduce((a, b) => a + b, 0) + p.speed + p.match * 4 + 1;
}

export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * Equal airtime: one story per writer per pass. Within a writer's own pile,
 * unseen beats seen and starred beats unstarred.
 */
export function selectStories(stories: Story[], limit: number, rng: Rng): Story[] {
  const piles = new Map<string, Story[]>();
  for (const s of shuffle(stories, rng)) piles.set(s.authorId, [...(piles.get(s.authorId) ?? []), s]);
  for (const pile of piles.values()) {
    pile.sort((a, b) => Number(a.played) - Number(b.played) || Number(b.starred) - Number(a.starred));
  }
  const queues = shuffle([...piles.values()], rng);
  const picked: Story[] = [];
  for (let pass = 0; picked.length < limit; pass++) {
    const round = queues.map((q) => q[pass]).filter((s): s is Story => !!s);
    if (!round.length) break;
    picked.push(...round.slice(0, limit - picked.length));
  }
  return picked;
}

interface Split {
  final: Story | null;
  match: { style: SetStyle; stories: Story[] }[];
  speed: Story[];
  boards: Story[][];
}

/** Shares the chosen stories out between the acts. */
function split(picked: Story[], settings: Settings, rng: Rng): Split {
  const plan = PLANS[settings.minutes];
  let pool = shuffle(picked, rng);
  const final = pool.length >= MIN_FOR_FINAL ? (pool.find((s) => s.starred) ?? pool[0]!) : null;
  pool = pool.filter((s) => s !== final);

  const full = picked.length >= capacity(settings);
  const n = pool.length;

  const match: Split['match'] = [];
  // A different kind of set each time, until they have all had a go.
  const styles = shuffle<SetStyle>(['match', 'rapsheet', 'twice'], rng);
  const wantSets = full ? plan.match : Math.min(plan.match, Math.floor((n * 0.25) / 4 + 0.5));
  while (match.length < wantSets && pool.length >= 4) {
    const byAuthor = new Map<string, Story[]>();
    for (const s of pool) byAuthor.set(s.authorId, [...(byAuthor.get(s.authorId) ?? []), s]);
    // Photos and blacked-out words are saved for the board, which makes something of them.
    for (const pile of byAuthor.values()) pile.sort((a, b) => special(a) - special(b));
    // Draw from whoever has the most left, so nobody gets stranded.
    const piles = shuffle([...byAuthor.values()], rng).sort((a, b) => b.length - a.length);
    let style = styles[match.length % styles.length]!;
    if (style === 'twice' && (piles.length < 3 || piles[0]!.length < 2)) style = 'match';
    if (style !== 'twice' && piles.length < 4) break;
    const set = style === 'twice' ? [piles[0]![0]!, piles[0]![1]!, piles[1]![0]!, piles[2]![0]!] : piles.slice(0, 4).map((l) => l[0]!);
    match.push({ style, stories: shuffle(set, rng) });
    pool = pool.filter((s) => !set.includes(s));
  }

  const speedCount = full ? plan.speed : n < 8 ? 0 : Math.min(plan.speed, Math.round(n * 0.3));
  // Whatever is quickest to read goes in the speed round. The rest is the board's, in themes where it can be.
  const speed = shuffle([...pool].sort((a, b) => reading(a) - reading(b)).slice(0, speedCount), rng);
  const left = pool.filter((s) => !speed.includes(s));
  const forBoards = clustered(left, columnShape(Math.min(left.length, plan.boards[0])).rows);

  const boards: Story[][] = [];
  if (forBoards.length) {
    const count = Math.max(full ? plan.boards.length : 1, Math.ceil(forBoards.length / 25));
    const first = full ? plan.boards[0] : Math.ceil(forBoards.length / count);
    boards.push(forBoards.slice(0, first));
    if (forBoards.length > first) boards.push(forBoards.slice(first));
  }
  return { final, match, speed, boards };
}

/** Stories the board can ask about in a way of their own. */
const special = (s: Story) => Number(!!s.photo || !!s.blank);
/** How slow a story is to take in. */
const reading = (s: Story) => s.text.length + special(s) * 400;

const byCategory = (stories: Story[]) => {
  const groups = new Map<string, Story[]>();
  for (const s of stories) groups.set(s.categoryId, [...(groups.get(s.categoryId) ?? []), s]);
  return [...groups.values()].sort((a, b) => b.length - a.length);
};

/** Whole column-sized runs of one category first, then everything else. */
function clustered(stories: Story[], size: number): Story[] {
  const runs: Story[] = [];
  const rest: Story[] = [];
  for (const group of byCategory(stories)) {
    const whole = size ? group.length - (group.length % size) : 0;
    runs.push(...group.slice(0, whole));
    rest.push(...group.slice(whole));
  }
  return [...runs, ...rest];
}

function columnShape(n: number) {
  const count = Math.min(5, Math.max(Math.min(n, 3), Math.ceil(n / 5)));
  return { count, rows: count ? Math.ceil(n / count) : 0 };
}

const MIN_FOR_FINAL = 4;
const MAX_REDACTED = 5;

const MIXED = ['Mixed Bag', 'Assorted Shame', 'Loose Ends', 'Odds & Ends', 'Misc. Offences'];

export function columnsFor(stories: Story[], titles: Map<string, string>, rng: Rng): { title: string; stories: Story[] }[] {
  const { count } = columnShape(stories.length);
  const sizes = Array.from({ length: count }, (_, i) => Math.floor(stories.length / count) + (i < stories.length % count ? 1 : 0));
  let pool = shuffle(stories, rng);
  const themed: { title: string; stories: Story[] }[] = [];
  const open: number[] = [];
  for (const size of sizes) {
    const group = byCategory(pool)[0];
    if (!group || group.length < size) {
      open.push(size);
      continue;
    }
    const column = group.slice(0, size);
    pool = pool.filter((s) => !column.includes(s));
    themed.push({ title: titles.get(column[0]!.categoryId) ?? MIXED[0]!, stories: column });
  }
  const mixed = open.map((size, i) => ({ title: MIXED[i]!, stories: pool.splice(0, size) }));
  return [...themed, ...mixed];
}

function eligibleStories(room: Room): Story[] {
  const ids = new Set(room.players.map((p) => p.id));
  return room.stories.filter((s) => ids.has(s.authorId));
}

export function preview(room: Room): PlanPreview | null {
  const stories = eligibleStories(room);
  if (stories.length < MIN_FOR_FINAL) return null;
  // A fixed seed: the preview shouldn't flicker between updates.
  let seed = 11;
  const rng = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const picked = selectStories(stories, capacity(room.settings), rng);
  const parts = split(picked, room.settings, rng);
  const per = new Map(stories.map((s) => [s.authorId, 0]));
  for (const s of picked) per.set(s.authorId, per.get(s.authorId)! + 1);

  const acts: PlanPreview['acts'] = [];
  if (parts.boards[0]) acts.push({ kind: 'board', stories: parts.boards[0].length });
  if (parts.speed.length) acts.push({ kind: 'speed', stories: parts.speed.length });
  if (parts.match.length) acts.push({ kind: 'match', stories: parts.match.length * 4 });
  if (parts.boards[1]) acts.push({ kind: 'board', stories: parts.boards[1].length });
  if (parts.final) acts.push({ kind: 'final', stories: 1 });

  const boardClues = parts.boards.reduce((a, b) => a + b.length, 0);
  const seconds = boardClues * 50 + parts.speed.length * 18 + parts.match.length * 110 + 240;
  return {
    acts,
    used: picked.length,
    total: stories.length,
    perPlayer: [Math.min(...per.values()), Math.max(...per.values())],
    minutes: Math.max(5, Math.round(seconds / 60)),
    fills: { 20: capacity({ ...room.settings, minutes: 20 }), 40: capacity({ ...room.settings, minutes: 40 }), 60: capacity({ ...room.settings, minutes: 60 }), 90: capacity({ ...room.settings, minutes: 90 }) },
  };
}

/** A question style for each story in a round, never the same twice running if it can be helped. */
function stylist(rng: Rng) {
  let last: QuestionStyle | null = null;
  return (options: QuestionStyle[]) => {
    const fresh = options.filter((o) => o !== last);
    const pool = fresh.length ? fresh : options;
    return (last = pool[Math.floor(rng() * pool.length)]!);
  };
}

export function buildShow(room: Room, rng: Rng): Show {
  const picked = selectStories(eligibleStories(room), capacity(room.settings), rng);
  const parts = split(picked, room.settings, rng);
  const titles = new Map(room.categories.map((c) => [c.id, c.title]));
  const clues: Show['clues'] = {};

  const pick = stylist(rng);
  // Going through everyone's guesses takes a while, so there are only so many of these.
  let blanks = MAX_REDACTED;
  const clue = (s: Story, value: number, styles: QuestionStyle[]): string => {
    const id = `c_${s.id}`;
    const style = pick(styles);
    if (style === 'redacted') blanks--;
    clues[id] = {
      id, storyId: s.id, authorId: s.authorId, category: titles.get(s.categoryId) ?? 'Mixed Bag',
      text: s.text, photo: s.photo, value, style, blank: s.blank ?? null, special: false, used: false, dropped: false, suspects: [],
    };
    return id;
  };

  const boardAct = (stories: Story[], multiplier: number): Act => {
    const columns = columnsFor(stories, titles, rng).map((col) => ({
      title: col.title,
      clueIds: col.stories.map((s, row) => clue(s, (row + 1) * 100 * multiplier, ['who', ...(s.photo ? ['evidence' as const] : []), ...(s.blank && blanks > 0 ? ['redacted' as const] : [])])),
    }));
    if (room.settings.doubles) {
      const ids = columns.flatMap((c) => (c.clueIds.length > 1 ? c.clueIds.slice(1) : c.clueIds));
      for (const id of shuffle(ids, rng).slice(0, multiplier)) clues[id]!.special = true;
    }
    return { kind: 'board', columns };
  };

  const acts: Act[] = [];
  if (parts.boards[0]) acts.push(boardAct(parts.boards[0], 1));
  if (parts.speed.length) acts.push({ kind: 'speed', clueIds: parts.speed.map((s) => clue(s, 200, ['who', 'verdict', 'versus'])), index: 0 });
  if (parts.match.length) {
    acts.push({
      kind: 'match', index: 0, styles: parts.match.map((m) => m.style),
      sets: parts.match.map((m) => m.stories.map((s) => clue(s, 200, ['who']))),
      targets: parts.match.map((m) => (m.style === 'rapsheet' ? m.stories[Math.floor(rng() * 4)]!.authorId : null)),
    });
  }
  if (parts.boards[1]) acts.push(boardAct(parts.boards[1], 2));
  if (parts.final) acts.push({ kind: 'final', clueId: clue(parts.final, 1000, ['slow']) });

  return {
    acts, act: 0, clues, pickerId: null, current: null, openedAt: 0, guesses: {}, result: null, step: 0,
    matchPicks: {}, matchDone: {}, gains: {}, wagers: {}, shortlist: [], votes: {}, history: [], accused: {},
  };
}
