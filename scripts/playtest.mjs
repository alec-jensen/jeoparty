// Local playtest: runs the app on its own SQLite database, with a Receipts show
// already full of players and stories, and bots playing everyone but you.
// Shows are kept between runs; delete them from the Receipts page.
//   npm run playtest        the built app
//   npm run playtest:dev    the same, but Receipts reloads in the browser as you edit it
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import WebSocket from 'ws';
import { moves } from '../receipts/shared/bot.ts';

// Set before server.mjs loads .env, so a real database is never touched.
Object.assign(process.env, {
  DATABASE_URL: 'file:./data/playtest.db',
  RECEIPTS_DATA_DIR: 'data/playtest-receipts',
  JWT_SECRET: 'playtest-local-only',
  DISABLE_REGISTRATION: 'false',
});
const dev = process.argv.includes('--dev');
const port = Number(process.env.PORT || 3000);
// In dev mode Vite sits in front on the usual port and passes everything else through.
process.env.PORT = String(dev ? port + 100 : port);
mkdirSync('data', { recursive: true });
if (dev) {
  // Quick starts: build the rest of the site only if it never has been, and skip the schema sync
  // once the database exists. After changing the schema, delete data/playtest.db.
  if (!existsSync('dist/server/entry.mjs')) execSync('npm run build', { stdio: 'inherit' });
  if (existsSync('data/playtest.db')) process.env.__JEOPARTY_DB_SYNCED = '1';
}

await import('../server.mjs');

if (dev) {
  const { createServer } = await import('vite');
  const app = { target: `http://localhost:${process.env.PORT}` };
  const vite = await createServer({
    // Loaded here because Vite's own loader writes a temporary file, which restarts the watcher forever.
    ...(await import('../receipts/vite.config.ts')).default,
    configFile: false,
    server: {
      port, strictPort: true, hmr: { port: port + 101 }, fs: { allow: ['..'] },
      proxy: {
        '^/receipts/(api|uploads)/': app,
        '^/receipts/qr\\.svg': app,
        '/receipts/ws': { ...app, ws: true },
        '^/(?!receipts(/|$|\\?))': app,
      },
    },
  });
  await vite.listen();
}

const origin = `http://localhost:${process.env.PORT}`;
// Test account that only exists in data/playtest.db.
const account = { email: 'host@playtest.test', password: 'playtest-local-only' };

async function post(path, body, headers = {}) {
  const res = await fetch(origin + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { res, data: await res.json().catch(() => ({})) };
}

async function ok(path, body, headers) {
  const { res, data } = await post(path, body, headers);
  if (!res.ok) throw new Error(`${path}: ${res.status} ${data.error ?? ''}`);
  return { res, data };
}

let auth = await post('/api/auth/register', account);
if (auth.res.status === 409) auth = await ok('/api/auth/login', account);
if (!auth.res.ok) throw new Error(`Could not sign in: ${auth.res.status} ${auth.data.error ?? ''}`);
const cookie = auth.res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

// Category, story, and the words to black out, if any.
const STORIES = {
  Casey: [
    ['academic', 'Told my professor my laptop died. Emailed it to him from the laptop.', 'the laptop'],
    ['food', 'Ate shredded cheese out of the bag over the sink for dinner. Three nights in a row.', 'shredded cheese'],
    ['cringe', 'Practiced a casual hello in the mirror, then said "good, you?" when she waved.'],
    ['chaos', 'I have a spreadsheet ranking every bathroom on campus.', 'bathroom'],
    ['money', 'Paid for a gym membership all semester. Went once, for the vending machine.', 'the vending machine'],
    ['firsts', 'Found out at 21 that you are supposed to clean the dryer lint.'],
  ],
  Maya: [
    ['wins', 'Told my roommate I am allergic to cilantro. It has been two years. I just hate it.', 'cilantro'],
    ['money', 'Bought a kayak at 3am. I do not live near water.', 'a kayak'],
    ['night', 'Cried at a party because the DJ played a song from a car commercial.'],
    ['chaos', 'Blamed the dog for something at my friend\'s house. They do not have a dog.', 'the dog'],
    ['cringe', 'Liked a photo from 2017 at 3am, panicked, and deleted my whole account.'],
    ['food', 'Threw out my roommate\'s lasagna and helped her look for it for an hour.', 'lasagna'],
  ],
  Jordan: [
    ['food', 'Ate a decorative candle. Only a bite. It smelled like pie.', 'a decorative candle'],
    ['chaos', 'Hid in my own closet for an hour because my roommate brought people over.', 'my own closet'],
    ['cringe', 'Called the professor "mom" in front of the whole seminar, then doubled down and said "I love you, bye".'],
    ['night', 'Drunk texted my landlord "I love this house".', 'my landlord'],
    ['wins', 'Still using my ex\'s streaming account. I named the profile after his mom.'],
    ['firsts', 'Called my mom to ask how long to boil water.', 'boil water'],
  ],
  Priya: [
    ['academic', 'Gave a full presentation with the wrong slides open and nobody noticed.', 'the wrong slides'],
    ['chaos', 'Clogged the toilet at a housewarming and left through the window.', 'the window'],
    ['money', 'Wore a dress with the tags in to three weddings and returned it.'],
    ['wins', 'Moved my roommate\'s stuff one inch to the left every day for a month.', 'one inch to the left'],
    ['cringe', 'Pretended to love climbing for a guy. I am afraid of stairs.', 'stairs'],
    ['night', 'Fell asleep on a date. He finished the movie and texted me a review.'],
  ],
  Sam: [
    ['food', 'Told everyone the cookies were my grandma\'s recipe. It is the back of the bag.', 'the back of the bag'],
    ['night', 'Woke up holding a traffic cone I had apparently named Kevin.', 'a traffic cone'],
    ['firsts', 'Thought narwhals were made up until this October.', 'narwhals'],
    ['chaos', 'Went eleven days without a shower and told everyone it was a hair mask.'],
    ['cringe', 'Took the long way to class for six weeks to run into someone. He had transferred.'],
    ['money', 'Told my parents the money was for textbooks. It was for a karaoke machine.', 'a karaoke machine'],
  ],
  Theo: [
    ['wins', 'Replaced my roommate\'s fish. Twice. He says it seems happier.', 'fish'],
    ['academic', 'Skipped class for a dentist appointment I made up, then had to fake being numb.', 'being numb'],
    ['chaos', 'Snooped in a medicine cabinet and it all fell out during the toast.'],
    ['money', 'Spent $60 at a claw machine for a toy I could buy for $4.', 'a claw machine'],
    ['night', 'Gave a best man style speech at a stranger\'s birthday.', 'a stranger\'s birthday'],
    ['firsts', 'Have been saying "supposably" since middle school and nobody told me.'],
  ],
};

const [hostName, ...botNames] = Object.keys(STORIES);

/** Shows from earlier runs that have our bots in them, newest first. */
function savedShows() {
  const dir = `${process.env.RECEIPTS_DATA_DIR}/rooms`;
  return readdirSync(dir).filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')))
    .filter((r) => botNames.every((name) => r.players.some((p) => p.name === name)))
    .sort((x, y) => y.createdAt - x.createdAt)
    .map((r) => ({
      code: r.code,
      unplayed: r.phase === 'lobby' && r.stories.some((s) => s.blank) && !r.stories.some((s) => s.played),
      token: r.players.find((p) => p.id === r.hostId).token,
      bots: r.players.filter((p) => botNames.includes(p.name)),
    }));
}

async function createShow() {
  const { code, token } = (await ok('/receipts/api/rooms', { name: hostName }, { Cookie: cookie })).data;
  const bots = [];
  for (const name of botNames) {
    bots.push({ name, token: (await ok(`/receipts/api/rooms/${code}/join`, { name })).data.token });
  }
  for (const seat of [{ name: hostName, token }, ...bots]) {
    for (const [categoryId, text, blank] of STORIES[seat.name]) {
      await ok(`/receipts/api/rooms/${code}/stories`, { categoryId, text, blank }, { Authorization: `Bearer ${seat.token}` });
    }
  }
  return { code, token, bots };
}

const shows = savedShows();
// One you haven't started yet, or a new one.
if (!shows[0]?.unplayed) shows.unshift(await createShow());
const host = shows[0];

for (const { code, bots } of shows) for (const [i, seat] of bots.entries()) {
  const ws = new WebSocket(`${origin.replace('http', 'ws')}/receipts/ws`);
  let view = null;
  let timer = null;
  ws.on('open', () => {
    ws.send(JSON.stringify({ type: 'hello', room: code, token: seat.token }));
    // The last bot never finishes, so there is someone to wait for.
    if (i < bots.length - 1) ws.send(JSON.stringify({ type: 'done', done: true }));
  });
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.type !== 'state') return;
    view = msg.view;
    if (timer || view.paused || !moves(view).length) return;
    // Think for a moment, then act on whatever is on screen by then.
    timer = setTimeout(() => {
      timer = null;
      if (!view.paused && ws.readyState === 1) for (const move of moves(view)) ws.send(JSON.stringify(move));
    }, 2000 + Math.random() * 5000);
  });
}

const shown = origin.replace(process.env.PORT, String(port));
console.log(`
Receipts playtest is ready (show ${host.code}).

  Your player (you are the host): ${shown}/receipts/p/${host.code}#key=${host.token}
  Big screen:                     ${shown}/receipts/tv/${host.code}

Open your player link, then press Start. Ctrl+C stops everything.
`);
