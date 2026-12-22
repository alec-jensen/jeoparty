// Turns boards from the old MariaDB version into text you can paste into Classic mode (Saved boards and import).
//
//   npm install --no-save mysql2
//   DATABASE_URL=mysql://user:pass@localhost:3306/jeoparty node scripts/export-old-boards.mjs
import mysql from 'mysql2/promise';
import { writeFileSync } from 'node:fs';

const db = await mysql.createConnection(process.env.DATABASE_URL);
const all = async (sql, ...args) => (await db.execute(sql, args))[0];
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').replaceAll('|', '/').trim();

for (const board of await all('SELECT * FROM boards')) {
  const out = [];
  const rounds = await all('SELECT * FROM rounds WHERE board_id = ? ORDER BY position', board.id);
  for (const [i, round] of rounds.entries()) {
    if (i) out.push(`=== ${clean(round.title)}`);
    for (const cat of await all('SELECT * FROM categories WHERE round_id = ? ORDER BY position', round.id)) {
      out.push('', `# ${clean(cat.title)}`);
      for (const q of await all('SELECT * FROM questions WHERE category_id = ? ORDER BY position', cat.id)) {
        out.push(`${q.is_daily_double ? '*' : ''}${q.value} | ${clean(q.question)} | ${clean(q.answer)}`);
      }
    }
  }
  if (board.final_question && board.final_answer) {
    out.push('', `# FINAL: ${clean(board.final_category) || 'Final'}`, `${clean(board.final_question)} | ${clean(board.final_answer)}`);
  }
  const file = `board-${board.id}.txt`;
  writeFileSync(file, `${out.join('\n').trim()}\n`);
  console.log(`${file}  (${board.title})`);
}
await db.end();
