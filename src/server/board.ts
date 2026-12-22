// Turns a pile of submitted stories (or a written board) into rounds of tiles.
import type { Story } from '../shared/types.ts';
import { parseBoard } from './boardText.ts';
import type { Clue, Game, Room } from './room.ts';

export type Rng = () => number;

export const MIN_PLAYERS_STORY = 3;
export const MIN_STORIES = 3;
const LIMITS = { quick: 12, standard: 25, full: 50 } as const;

export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Take stories one author at a time so prolific writers don't take over. */
export function selectStories(stories: Story[], limit: number, rng: Rng): Story[] {
  const byAuthor = new Map<string, Story[]>();
  for (const s of shuffle(stories, rng)) {
    const list = byAuthor.get(s.authorId) ?? [];
    list.push(s);
    byAuthor.set(s.authorId, list);
  }
  // Stories nobody has seen yet go first.
  for (const list of byAuthor.values()) list.sort((a, b) => Number(a.played) - Number(b.played));

  const queues = shuffle([...byAuthor.values()], rng);
  const picked: Story[] = [];
  while (picked.length < limit && queues.some((q) => q.length)) {
    for (const q of queues) {
      if (picked.length >= limit) break;
      const next = q.shift();
      if (next) picked.push(next);
    }
  }
  return picked;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function columnsFor(stories: Story[], titles: Map<string, string>): { title: string; stories: Story[] }[] {
  const groups = new Map<string, Story[]>();
  for (const s of stories) {
    const list = groups.get(s.categoryId) ?? [];
    list.push(s);
    groups.set(s.categoryId, list);
  }
  const columns: { title: string; stories: Story[] }[] = [];
  const leftovers: Story[] = [];
  for (const [id, list] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
    if (list.length >= 2 && columns.length < 4) {
      columns.push({ title: titles.get(id) ?? 'Mixed Bag', stories: list.slice(0, 5) });
      leftovers.push(...list.slice(5));
    } else leftovers.push(...list);
  }
  for (const part of chunk(leftovers, 5)) columns.push({ title: 'Mixed Bag', stories: part });
  return columns;
}

function emptyGame(): Game {
  return { rounds: [], clues: {}, round: 0, pickerId: null, active: null, result: null, final: null, finalClue: null, history: [] };
}

export function buildStoryGame(room: Room, rng: Rng): Game | { error: string } {
  const playerIds = new Set(room.players.map((p) => p.id));
  const stories = room.stories.filter((s) => playerIds.has(s.authorId));
  if (room.players.length < MIN_PLAYERS_STORY) return { error: `You need at least ${MIN_PLAYERS_STORY} players.` };
  if (stories.length < MIN_STORIES) return { error: `You need at least ${MIN_STORIES} stories.` };
  if (new Set(stories.map((s) => s.authorId)).size < 2) return { error: 'Stories from at least two people, please.' };

  const picked = selectStories(stories, LIMITS[room.settings.length] + 1, rng);
  // Save the hardest one for the final (only if enough remain for a board).
  let finalStory: Story | null = null;
  if (picked.length > MIN_STORIES) {
    finalStory = [...picked].sort((a, b) => b.difficulty - a.difficulty)[0]!;
    picked.splice(picked.indexOf(finalStory), 1);
  } else if (picked.length > LIMITS[room.settings.length]) picked.pop();

  const titles = new Map(room.categories.map((c) => [c.id, c.title]));
  const game = emptyGame();
  const roundCount = picked.length > 14 ? 2 : 1;
  const ordered = [...picked].sort((a, b) => a.categoryId.localeCompare(b.categoryId));

  const toClue = (s: Story, value: number): Clue => ({
    id: `c_${s.id}`,
    category: titles.get(s.categoryId) ?? 'Mixed Bag',
    value,
    special: false,
    used: false,
    text: s.text,
    photo: s.photo,
    storyId: s.id,
    authorId: s.authorId,
    answer: null,
  });

  for (let r = 0; r < roundCount; r++) {
    const part = ordered.filter((_, i) => i % roundCount === r);
    const columns = columnsFor(part, titles).map((col) => {
      const sorted = shuffle(col.stories, rng).sort((a, b) => a.difficulty - b.difficulty);
      const clueIds = sorted.map((s, row) => {
        const clue = toClue(s, (row + 1) * 200 * (r + 1));
        game.clues[clue.id] = clue;
        return clue.id;
      });
      return { title: col.title, clueIds };
    });
    game.rounds.push({ columns });
    if (room.settings.doubles) {
      const ids = columns.flatMap((c) => c.clueIds);
      const harder = columns.flatMap((c) => c.clueIds.slice(1));
      const pool = harder.length ? harder : ids;
      game.clues[pool[Math.floor(rng() * pool.length)]!]!.special = true;
    }
  }
  if (finalStory) game.finalClue = toClue(finalStory, 2000);
  return game;
}

export function buildClassicGame(room: Room): Game | { error: string } {
  if (!room.players.some((p) => p.id !== room.hostId)) return { error: 'At least one contestant needs to join.' };
  const parsed = parseBoard(room.boardText);
  if ('error' in parsed) return parsed;

  const game = emptyGame();
  let n = 0;
  const base = { used: false, photo: null, storyId: null, authorId: null };
  for (const round of parsed.rounds) {
    game.rounds.push({
      columns: round.columns.map((col) => ({
        title: col.title,
        clueIds: col.clues.map((c) => {
          const id = `c${++n}`;
          game.clues[id] = { ...base, id, category: col.title, value: c.value, special: c.double && room.settings.doubles, text: c.text, answer: c.answer };
          return id;
        }),
      })),
    });
  }
  if (parsed.final) {
    game.finalClue = { ...base, id: 'final', category: parsed.final.category, value: 0, special: false, text: parsed.final.text, answer: parsed.final.answer };
  }
  return game;
}
