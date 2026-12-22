// A real server, real sockets and real uploads.
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createApp } from '../server/app.ts';
import type { ServerMessage, View } from '../shared/types.ts';

const dir = mkdtempSync(join(tmpdir(), 'jeoparty-'));
// Stands in for the Jeoparty server: hosting needs the right cookie.
function start() {
  const app = createApp({ dataDir: dir, staticDir: join(dir, 'static'), account: async (req) => (req.headers.cookie === 'host=yes' ? '1' : null) });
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

async function connect(room: string, token?: string) {
  const ws = new WebSocket(`ws://${base}/receipts/ws`);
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

    tv.send({ type: 'start' }); // spectators can't act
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
    again.send({ type: 'revealNow' });
    await again.until(() => again.state.view!.phase === 'reveal');
    again.ws.close();
  }, 20_000);

  it('tells stale clients the game is gone', async () => {
    const c = await connect('ZZZZZ', 'nope');
    expect(c.state.messages[0]).toEqual({ type: 'gone', reason: 'missing' });
  });

  it('only lets a logged-in host create a show', async () => {
    const make = (cookie: string) => fetch(`http://${base}/receipts/api/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ name: 'A' }) });
    expect((await make('')).status).toBe(401);
    expect((await make('host=yes')).status).toBe(200);
  });
});
