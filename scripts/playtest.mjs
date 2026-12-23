// Local playtest: runs the app on its own SQLite database, with a Receipts show
// already full of players and stories, and bots playing everyone but you.
// Shows are kept between runs; delete them from the Receipts page.
//   npm run playtest
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import WebSocket from 'ws';

// Set before server.mjs loads .env, so a real database is never touched.
Object.assign(process.env, {
  DATABASE_URL: 'file:./data/playtest.db',
  RECEIPTS_DATA_DIR: 'data/playtest-receipts',
  JWT_SECRET: 'playtest-local-only',
  DISABLE_REGISTRATION: 'false',
});
process.env.PORT ||= '3000';
mkdirSync('data', { recursive: true });

await import('../server.mjs');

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

const STORIES = {
  You: [
    ['academic', 'Submitted the lab report at 11:59:58 and the upload bar was still moving.'],
    ['food', 'Ate cereal with a fork because every spoon was in my room.'],
    ['night', 'Walked to the gas station at 2am for one (1) pickle.'],
    ['chaos', 'Set off the fire alarm making toast. Just toast.'],
  ],
  Maya: [
    ['academic', 'Sat through forty minutes of an organic chemistry lecture. I am an art major.'],
    ['money', 'Bought a kayak at 3am. I do not live near water.'],
    ['cringe', 'Waved back at someone who was waving at the person behind me, then kept waving.'],
    ['firsts', 'First time doing laundry: every white shirt is now pink.'],
  ],
  Jordan: [
    ['food', 'Lived on frozen dumplings for nine days straight.'],
    ['wins', 'Won a raffle for a rice cooker and cried a little.'],
    ['cringe', 'Called the professor "mom" in front of the whole seminar.'],
    ['night', 'Fell asleep on the bus and woke up in another town.'],
  ],
  Priya: [
    ['academic', 'Gave a full presentation with the wrong slides open and nobody noticed.'],
    ['chaos', 'Adopted a plant, named it Gerald, held a funeral the same week.'],
    ['money', 'Paid a late fee on the card I got to build credit.'],
    ['wins', 'Parallel parked first try with an audience.'],
  ],
  Sam: [
    ['food', 'Put dish soap in the dishwasher and flooded the kitchen.'],
    ['night', 'Had a serious heart to heart with a vending machine.'],
    ['firsts', 'Cooked a whole chicken for the first time with the bag still inside.'],
    ['chaos', 'Locked myself on the balcony in a towel.'],
  ],
  Theo: [
    ['cringe', 'Replied all to the entire department with just "lol".'],
    ['wins', 'Got an A on an essay I wrote on my phone in the shower line.'],
    ['money', 'Spent the textbook budget on a claw machine.'],
    ['academic', 'Showed up to an exam that was last week.'],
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
    for (const [categoryId, text] of STORIES[seat.name]) {
      await ok(`/receipts/api/rooms/${code}/stories`, { categoryId, text }, { Authorization: `Bearer ${seat.token}` });
    }
  }
  return { code, token, bots };
}

const shows = savedShows();
if (!shows.length) shows.push(await createShow());
const host = shows[0];

const any = (list) => list[Math.floor(Math.random() * list.length)];

/** What a bot does with this view: a list of actions, empty when it has nothing to do. */
function moves(view) {
  const me = view.me.id;
  switch (view.phase) {
    case 'board': {
      if (view.pickerId !== me) return [];
      const tiles = view.board.columns.flatMap((c) => c.tiles).filter((t) => !t.used);
      return tiles.length ? [{ type: 'pick', tileId: any(tiles).id }] : [];
    }
    case 'clue':
      if (view.clue.answeredIds.includes(me)) return [];
      return [{ type: 'guess', pick: any(view.clue.suspects.filter((id) => id !== me)) }];
    case 'match': {
      if (view.match.doneIds.includes(me)) return [];
      const free = view.match.suspects.filter((id) => id !== me).sort(() => Math.random() - 0.5);
      const picks = view.match.stories.filter((s) => !s.mine).slice(0, free.length)
        .map((s, i) => ({ type: 'match', storyId: s.id, pick: free[i] }));
      return [...picks, { type: 'matchDone' }];
    }
    case 'wager':
      if (view.wager.doneIds.includes(me)) return [];
      return [{ type: 'wager', amount: Math.floor(Math.random() * view.wager.max) }];
    case 'vote': {
      if (view.vote.myVote) return [];
      const items = view.vote.items.filter((i) => i.authorId !== me);
      return items.length ? [{ type: 'vote', storyId: any(items).id }] : [];
    }
    default:
      return [];
  }
}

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

console.log(`
Receipts playtest is ready (show ${host.code}).

  Your player (you are the host): ${origin}/receipts/p/${host.code}#key=${host.token}
  Big screen:                     ${origin}/receipts/tv/${host.code}

Open your player link, then press Start. Ctrl+C stops everything.
`);
