// A real server, real sockets and real uploads.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createApp } from '../src/server/app.ts';
import type { ServerMessage, View } from '../src/shared/types.ts';

const dir = mkdtempSync(join(tmpdir(), 'jeoparty-'));
let app = createApp({ dataDir: dir, staticDir: join(dir, 'static') });
let base = '';
const listen = () => new Promise<void>((done) => app.server.listen(0, () => { base = `127.0.0.1:${(app.server.address() as AddressInfo).port}`; done(); }));

beforeAll(listen);
afterAll(() => { app.close(); rmSync(dir, { recursive: true, force: true }); });

const call = async (path: string, body?: unknown, token?: string, method?: string) => {
  const res = await fetch(`http://${base}/api${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
};

async function connect(room: string, token?: string) {
  const ws = new WebSocket(`ws://${base}/ws`);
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
    const host = (await call('/rooms', { name: 'Ana', mode: 'receipts' })).body;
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
    expect((await fetch(`http://${base}/uploads/${photo}`)).status).toBe(200);
    expect((await fetch(`http://${base}/uploads/..%2Frooms%2F${code}.json`)).status).toBe(404);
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

    app.close();
    app = createApp({ dataDir: dir, staticDir: join(dir, 'static') });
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

  it('protects game creation when a password is set', async () => {
    const locked = createApp({ dataDir: join(dir, 'locked'), staticDir: dir, createPassword: 'sesame' });
    await new Promise<void>((r) => locked.server.listen(0, r));
    const url = `http://127.0.0.1:${(locked.server.address() as AddressInfo).port}/api/rooms`;
    const make = (password: string) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'A', password }) });
    expect((await make('nope')).status).toBe(403);
    expect((await make('sesame')).status).toBe(200);
    locked.close();
  });
});
