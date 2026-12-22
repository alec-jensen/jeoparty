// Classic mode boards are written as plain text:
//
//   # Category name
//   200 | The clue | The answer
//   *400 | A Daily Double clue | The answer
//
//   === Round 2 ===      (optional)
//
//   # FINAL: Category name
//   The final clue | The answer

export interface ParsedBoard {
  rounds: { columns: { title: string; clues: { value: number; text: string; answer: string; double: boolean }[] }[] }[];
  final: { category: string; text: string; answer: string } | null;
}

export function parseBoard(source: string): ParsedBoard | { error: string } {
  const rounds: ParsedBoard['rounds'] = [{ columns: [] }];
  let final: ParsedBoard['final'] = null;
  let finalCategory: string | null = null;
  const lines = source.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    const fail = (why: string) => ({ error: `Line ${i + 1}: ${why}` });
    if (!line || line.startsWith('//')) continue;

    if (/^===.*$/.test(line)) {
      if (rounds.at(-1)!.columns.length) rounds.push({ columns: [] });
      continue;
    }
    if (line.startsWith('#')) {
      const title = line.replace(/^#+\s*/, '');
      const finalMatch = title.match(/^final\s*:\s*(.+)$/i);
      if (finalMatch) finalCategory = finalMatch[1]!;
      else if (!title) return fail('category needs a name');
      else {
        finalCategory = null;
        rounds.at(-1)!.columns.push({ title: title.slice(0, 60), clues: [] });
      }
      continue;
    }

    const parts = line.split('|').map((p) => p.trim());
    if (finalCategory !== null) {
      if (parts.length !== 2 || !parts[0] || !parts[1]) return fail('the final clue looks like "clue | answer"');
      final = { category: finalCategory.slice(0, 60), text: parts[0], answer: parts[1] };
      continue;
    }
    const column = rounds.at(-1)!.columns.at(-1);
    if (!column) return fail('start with a "# Category" line');
    if (parts.length !== 3 || parts.some((p) => !p)) return fail('clues look like "200 | clue | answer"');
    const double = parts[0]!.startsWith('*');
    const value = Number(parts[0]!.replace(/^\*|\$/g, '').replace('$', ''));
    if (!Number.isInteger(value) || value <= 0 || value > 100000) return fail('the value must be a positive whole number');
    column.clues.push({ value, text: parts[1]!.slice(0, 500), answer: parts[2]!.slice(0, 200), double });
  }

  const nonEmpty = rounds
    .map((r) => ({ columns: r.columns.filter((c) => c.clues.length) }))
    .filter((r) => r.columns.length);
  if (!nonEmpty.length) return { error: 'Add at least one category with a clue.' };
  if (nonEmpty.some((r) => r.columns.length > 6 || r.columns.some((c) => c.clues.length > 6))) {
    return { error: 'A round fits at most 6 categories of 6 clues each.' };
  }
  return { rounds: nonEmpty, final };
}

export const SAMPLE_BOARD = `# Science
200 | This planet has the most moons | Saturn
400 | The powerhouse of the cell | The mitochondria
*600 | The chemical symbol for gold | Au

# Movies
200 | The toy cowboy in Toy Story | Woody
400 | The year Titanic hit theaters | 1997
600 | He directed Jaws | Steven Spielberg

# FINAL: Geography
The only continent with no active volcano | Australia
`;
