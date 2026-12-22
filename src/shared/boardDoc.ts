// A classic Jeoparty board: up to two rounds of categories, plus a final.

export interface QClue { value: number; text: string; answer: string; double: boolean }
export interface BoardDoc {
  rounds: { categories: { title: string; clues: QClue[] }[] }[];
  final: { category: string; text: string; answer: string };
}

export const MAX_ROUNDS = 2;
export const MAX_CATEGORIES = 6;
export const MAX_CLUES = 6;

export const emptyClue = (value: number): QClue => ({ value, text: '', answer: '', double: false });
export const emptyCategory = (round: number) => ({ title: '', clues: [1, 2, 3, 4, 5].map((i) => emptyClue(i * 200 * (round + 1))) });

const str = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').slice(0, max);
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** Forces anything a client sends into a well-formed board. */
export function cleanBoard(raw: any): BoardDoc {
  const rounds = list(raw?.rounds).slice(0, MAX_ROUNDS).map((r) => ({
    categories: list(r?.categories).slice(0, MAX_CATEGORIES).map((c) => ({
      title: str(c?.title, 40),
      clues: list(c?.clues).slice(0, MAX_CLUES).map((q) => ({
        value: Math.max(1, Math.min(100_000, Math.floor(Number(q?.value)) || 200)),
        text: str(q?.text, 300),
        answer: str(q?.answer, 120),
        double: !!q?.double,
      })),
    })),
  }));
  return {
    rounds: rounds.length ? rounds : [{ categories: [emptyCategory(0)] }],
    final: { category: str(raw?.final?.category, 40), text: str(raw?.final?.text, 300), answer: str(raw?.final?.answer, 120) },
  };
}

/** What can actually be played: finished clues only. */
export function playableBoard(doc: BoardDoc) {
  const rounds = doc.rounds
    .map((r) => ({
      categories: r.categories
        .map((c) => ({ title: c.title.trim() || 'Untitled', clues: c.clues.filter((q) => q.text.trim() && q.answer.trim()) }))
        .filter((c) => c.clues.length),
    }))
    .filter((r) => r.categories.length);
  const f = doc.final;
  return { rounds, final: f.text.trim() && f.answer.trim() ? { ...f, category: f.category.trim() || 'Final' } : null };
}

/**
 * The text form, for pasting:
 *   # Category            200 | clue | answer       *400 = Daily Double
 *   === (second round)    # FINAL: name  then  clue | answer
 */
export function parseBoardText(source: string): BoardDoc | { error: string } {
  const rounds: BoardDoc['rounds'] = [{ categories: [] }];
  let final = { category: '', text: '', answer: '' };
  let inFinal = false;
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    const fail = (why: string) => ({ error: `Line ${i + 1}: ${why}` });
    if (!line || line.startsWith('//')) continue;
    if (line.startsWith('===')) {
      if (rounds.at(-1)!.categories.length) rounds.push({ categories: [] });
      continue;
    }
    if (line.startsWith('#')) {
      const title = line.replace(/^#+\s*/, '');
      const match = title.match(/^final\s*:\s*(.+)$/i);
      inFinal = !!match;
      if (match) final.category = match[1]!;
      else rounds.at(-1)!.categories.push({ title, clues: [] });
      continue;
    }
    const parts = line.split('|').map((p) => p.trim());
    if (inFinal) {
      if (parts.length !== 2) return fail('the final clue looks like "clue | answer"');
      final = { ...final, text: parts[0]!, answer: parts[1]! };
      continue;
    }
    const category = rounds.at(-1)!.categories.at(-1);
    if (!category) return fail('start with a "# Category" line');
    if (parts.length !== 3) return fail('clues look like "200 | clue | answer"');
    const value = Number(parts[0]!.replace(/[*$,]/g, ''));
    if (!Number.isInteger(value) || value <= 0) return fail('the value must be a whole number');
    category.clues.push({ value, text: parts[1]!, answer: parts[2]!, double: parts[0]!.startsWith('*') });
  }
  if (rounds.length > MAX_ROUNDS || rounds.some((r) => r.categories.length > MAX_CATEGORIES || r.categories.some((c) => c.clues.length > MAX_CLUES))) {
    return { error: `A board fits ${MAX_ROUNDS} rounds of ${MAX_CATEGORIES} categories with ${MAX_CLUES} clues each.` };
  }
  if (!rounds.some((r) => r.categories.length)) return { error: 'No categories found.' };
  return cleanBoard({ rounds, final });
}

export function sampleBoard(): BoardDoc {
  return parseBoardText(`# Science
200 | This planet has the most moons | Saturn
400 | The powerhouse of the cell | The mitochondria
*600 | The chemical symbol for gold | Au

# Movies
200 | The toy cowboy in Toy Story | Woody
400 | The year Titanic hit theaters | 1997
600 | He directed Jaws | Steven Spielberg

# Geography
200 | The longest river in South America | The Amazon
400 | The capital of Canada | Ottawa
600 | The smallest country in the world | Vatican City

# FINAL: Geography
The only continent with no active volcano | Australia`) as BoardDoc;
}
