// A real server, real sockets and real uploads.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect as connectTcp, type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createApp } from '../server/app.ts';
import type { ServerMessage, View } from '../shared/types.ts';

const dir = mkdtempSync(join(tmpdir(), 'jeoparty-'));
// Stands in for the Jeoparty server: hosting needs the right cookie.
function start() {
  const app = createApp({ dataDir: dir, staticDir: join(dir, 'static'), account: async (req) => (({ 'host=yes': '1', 'host=other': '2' }) as Record<string, string>)[req.headers.cookie ?? ''] ?? null });
  const server = createServer((req, res) => app.handle(req, res));
  app.attach(server);
  return { ...app, server, stop: () => { app.close(); server.closeAllConnections(); server.close(); } };
}
let app = start();
let base = '';
const listen = () => new Promise<void>((done) => app.server.listen(0, () => { base = `127.0.0.1:${(app.server.address() as AddressInfo).port}`; done(); }));

beforeAll(listen);
afterAll(() => { app.stop(); rmSync(dir, { recursive: true, force: true }); });

const call = async (path: string, body?: unknown, token?: string, method?: string) => {
  const res = await fetch(`http://${base}/receipts/api${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', Cookie: 'host=yes', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
};

async function connect(room: string, token?: string, cookie = 'host=yes') {
  const ws = new WebSocket(`ws://${base}/receipts/ws`, { headers: { Cookie: cookie } });
  const state: { view?: View; messages: ServerMessage[] } = { messages: [] };
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString()) as ServerMessage;
    state.messages.push(msg);
    if (msg.type === 'state') state.view = msg.view;
  });
  await new Promise((r) => ws.on('open', r));
  ws.send(JSON.stringify({ type: 'hello', room, token }));
  const until = async (test: () => boolean) => {
    for (let i = 0; i < 200 && !test(); i++) await new Promise((r) => setTimeout(r, 10));
    expect(test()).toBe(true);
  };
  await until(() => state.messages.length > 0);
  return { ws, state, until, send: (msg: unknown) => ws.send(JSON.stringify(msg)) };
}

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('server', () => {
  it('runs a game over the network and survives a restart', async () => {
    const host = (await call('/rooms', { name: 'Ana' })).body;
    const code = host.code as string;
    const ben = (await call(`/rooms/${code}/join`, { name: 'Ben' })).body;
    const cam = (await call(`/rooms/${code.toLowerCase()}/join`, { name: 'Cam' })).body;
    expect((await call(`/rooms/${code}/join`, { name: 'ben' })).status).toBe(409);

    for (const [i, p] of [host, ben, cam, host].entries()) {
      const res = await call(`/rooms/${code}/stories`, { categoryId: 'food', text: `story ${i}`, photo: PIXEL }, p.token);
      expect(res.status).toBe(200);
    }
    expect((await call(`/rooms/${code}/stories`, { categoryId: 'food', text: 'x' }, 'wrong')).status).toBe(401);
    expect((await call(`/rooms/${code}/stories`, { categoryId: 'food', text: 'x', photo: 'data:image/png;base64,aGVsbG8=' }, ben.token)).status).toBe(400);

    const a = await connect(code, host.token);
    const tv = await connect(code);
    const photo = a.state.view!.me!.stories[0]!.photo!;
    expect((await fetch(`http://${base}/receipts/uploads/${photo}`)).status).toBe(200);
    expect((await fetch(`http://${base}/receipts/uploads/..%2Frooms%2F${code}.json`)).status).toBe(404);
    expect(JSON.stringify(tv.state.view)).not.toContain('story 0');
    expect(tv.state.view!.me).toBeNull();

    tv.send({ type: 'start' }); // not until the lobby is open
    await tv.until(() => tv.state.view!.canRun);
    // The big screen is the host's alone.
    for (const cookie of ['host=other', '']) expect((await connect(code, undefined, cookie)).state.messages).toEqual([{ type: 'gone', reason: 'private' }]);
    a.send({ type: 'start' }); // not until the lobby is open
    const guest = await connect(code, ben.token);
    guest.send({ type: 'open', open: true });
    guest.send({ type: 'start' });
    await guest.until(() => guest.state.messages.filter((m) => m.type === 'error').length === 2);
    expect(guest.state.view!).toMatchObject({ phase: 'lobby', open: false });
    guest.ws.close();
    a.send({ type: 'open', open: true });
    a.send({ type: 'start' });
    await a.until(() => a.state.view!.phase === 'intro');
    a.send({ type: 'next' });
    await a.until(() => a.state.view!.phase === 'board');
    const tile = a.state.view!.board!.columns.flatMap((c) => c.tiles)[0]!;
    a.send({ type: 'pick', tileId: tile.id });
    await tv.until(() => tv.state.view!.phase === 'clue');

    app.stop();
    app = start();
    await listen();
    const again = await connect(code, host.token);
    expect(again.state.view!.phase).toBe('clue');
    // A tap made on an earlier step must not count on this one.
    const { turn, clue } = again.state.view!;
    again.send({ type: 'guess', pick: clue!.suspects[0], turn: turn - 1 });
    again.send({ type: 'revealNow', turn: turn - 1 });
    await again.until(() => again.state.messages.some((m) => m.type === 'error'));
    expect(again.state.view!).toMatchObject({ phase: 'clue', clue: { myPick: null } });
    again.send({ type: 'revealNow', turn });
    await again.until(() => again.state.view!.phase === 'reveal');
    again.ws.close();
  }, 20_000);

  it('shrugs off malformed traffic', async () => {
    const port = Number(base.split(':')[1]);
    const upgrade = 'Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n';
    for (const head of [`GET // HTTP/1.1\r\nHost: x\r\n${upgrade}`, `GET /receipts/ws HTTP/1.1\r\nHost: %%\r\n${upgrade}not a frame`]) {
      await new Promise<void>((done) => {
        const raw = connectTcp(port, '127.0.0.1', () => raw.end(head));
        raw.on('error', () => {}).on('close', () => done()).resume();
        raw.setTimeout(300, () => raw.destroy());
      });
    }
    expect((await call('/config')).status).toBe(200);
  });

  it('tells stale clients the game is gone', async () => {
    const c = await connect('ZZZZZ', 'nope');
    expect(c.state.messages[0]).toEqual({ type: 'gone', reason: 'missing' });
  });

  it('keeps a played show until its own host deletes it', async () => {
    const host = (await call('/rooms', { name: 'Ana' })).body;
    const code = host.code as string;
    const ben = (await call(`/rooms/${code}/join`, { name: 'Ben' })).body;
    await call(`/rooms/${code}/stories`, { categoryId: 'food', text: 'x', photo: PIXEL }, ben.token);
    const b = await connect(code, ben.token);
    b.send({ type: 'done', done: true });
    await b.until(() => b.state.view!.players.find((p) => p.name === 'Ben')!.done);

    const room = app.store.rooms.get(code)!;
    const photo = join(app.store.uploads, room.stories[0]!.photo!);
    room.phase = 'over';
    room.touchedAt = 0;
    app.stop();
    app = start();
    await listen();
    const mine = async () => (await call('/mine')).body.find((s: any) => s.code === code);
    expect(await mine()).toMatchObject({ phase: 'over', players: 2, done: 1, stories: 1, token: host.token });

    const remove = (cookie: string) => fetch(`http://${base}/receipts/api/rooms/${code}`, { method: 'DELETE', headers: { Cookie: cookie } });
    expect((await remove('host=other')).status).toBe(403);
    expect((await remove('')).status).toBe(403);
    expect(existsSync(photo)).toBe(true);

    const again = await connect(code, ben.token);
    expect((await remove('host=yes')).status).toBe(200);
    await again.until(() => again.state.messages.some((m) => m.type === 'gone'));
    expect(await mine()).toBeUndefined();
    expect(existsSync(photo)).toBe(false);
    app.stop();
    app = start();
    await listen();
    expect(app.store.rooms.has(code)).toBe(false);
  }, 20_000);

  it('lets someone pick who they are, without showing them the stories', async () => {
    const host = (await call('/rooms', { name: 'Ana' })).body;
    const code = host.code as string;
    const ben = (await call(`/rooms/${code}/join`, { name: 'Ben' })).body;
    await call(`/rooms/${code}/stories`, { categoryId: 'food', text: 'bens secret' }, ben.token);
    expect((await call(`/rooms/${code}`)).body.cast.map((p: any) => p.name)).toEqual(['Ben']);
    expect((await call(`/rooms/${code}/claim`, { playerId: host.playerId })).status).toBe(403);

    const claim = (await call(`/rooms/${code}/claim`, { playerId: ben.playerId })).body;
    expect(claim.token).not.toBe(ben.token);
    const phone = await connect(code, claim.token);
    expect(phone.state.view!.me).toMatchObject({ id: ben.playerId, claimed: true });
    expect(JSON.stringify(phone.state.messages)).not.toContain('bens secret');
    expect((await call(`/rooms/${code}/claim`, { playerId: ben.playerId })).status).toBe(409);

    const own = await connect(code, ben.token);
    expect(own.state.view!.me!.stories[0]!.text).toBe('bens secret');
  });

  it('only lets a logged-in host create a show', async () => {
    const make = (cookie: string) => fetch(`http://${base}/receipts/api/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ name: 'A' }) });
    expect((await make('')).status).toBe(401);
    expect((await make('host=yes')).status).toBe(200);
  });
});
