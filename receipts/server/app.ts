// HTTP + WebSocket front end over the engine.
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import QRCode from 'qrcode';
import { MAX_PLAYERS, MAX_STORIES, MAX_STORY_CHARS, REACTIONS, type Action, type ServerMessage } from '../shared/types.ts';
import { act, addPlayer, isDone, nextWake, presence, tick, type Ctx } from './engine.ts';
import { DEFAULT_CATEGORIES } from '../shared/prompts.ts';
import { viewFor } from './view.ts';
import { PHOTO_NAME, Store } from './store.ts';
import { ROOM_VERSION, type Room } from './room.ts';

const MAX_BODY = 4 * 1024 * 1024;
const MAX_ROOMS = 2000;
// A refresh or a quick app switch shouldn't count as leaving.
const OFFLINE_GRACE_MS = 5000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.mp3': 'audio/mpeg',
};

class Refused extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

interface Conn {
  ws: WebSocket;
  code: string;
  playerId: string | null;
  claimed: boolean;
  alive: boolean;
  budget: number;
}

export interface AppOptions {
  dataDir: string;
  staticDir: string;
  /** Whether this request comes from someone allowed to host (a logged-in Jeoparty account). */
  account: (req: IncomingMessage) => Promise<string | null>;
  /** Folder of the host's own sound files, if any. */
  soundDir?: string;
}

/** Where Receipts is mounted. */
export const BASE = '/receipts';

const rng = () => randomInt(0, 2 ** 32) / 2 ** 32;

export function createApp(options: AppOptions) {
  const store = new Store(options.dataDir);
  const conns = new Set<Conn>();
  const timers = new Map<string, NodeJS.Timeout>();
  const leaving = new Map<string, NodeJS.Timeout>();
  const staticRoot = resolve(options.staticDir);

  const ctx = (): Ctx => ({ now: Date.now(), rng });

  function send(ws: WebSocket, msg: ServerMessage) {
    if (ws.readyState === 1) ws.send(JSON.stringify(msg));
  }

  /** After any change: save, re-arm the room's timer, and push fresh views. */
  function changed(room: Room) {
    room.touchedAt = Date.now();
    store.save(room.code);
    clearTimeout(timers.get(room.code));
    const wake = nextWake(room);
    if (wake !== null) {
      timers.set(room.code, setTimeout(() => {
        tick(room, ctx());
        changed(room);
      }, Math.max(0, wake - Date.now()) + 5));
    }
    const now = Date.now();
    for (const c of conns) {
      if (c.code !== room.code) continue;
      if (c.playerId && !room.players.some((p) => p.id === c.playerId)) {
        send(c.ws, { type: 'gone', reason: 'kicked' });
        c.ws.close();
        continue;
      }
      send(c.ws, { type: 'state', view: viewFor(room, c.playerId, now, c.claimed) });
    }
  }

  // Resume clocks for games that were in flight when the server stopped.
  for (const room of store.rooms.values()) if (nextWake(room) !== null) changed(room);

  // ── HTTP ─────────────────────────────────────────────────────────────────

  async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
    if (!String(req.headers['content-type']).startsWith('application/json')) throw new Refused('Expected JSON.', 415);
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > MAX_BODY) throw new Refused('That upload is too big.', 413);
      chunks.push(chunk as Buffer);
    }
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (body && typeof body === 'object') return body;
    } catch {}
    throw new Refused('Could not read that request.');
  }

  const cleanName = (raw: unknown) => {
    const name = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 18);
    if (!name) throw new Refused('Tell us your name.');
    return name;
  };

  const getRoom = (code: string) => {
    const room = store.rooms.get(code.toUpperCase());
    if (!room) throw new Refused('No game with that code.', 404);
    return room;
  };

  const byToken = (room: Room, token: string) => room.players.find((p) => p.token === token || p.claims?.includes(token));

  const authed = (req: IncomingMessage, room: Room) => {
    const token = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
    const player = byToken(room, token);
    if (!player) throw new Refused('You are not in this game.', 401);
    return player;
  };

  function join_(room: Room, name: string) {
    if (room.players.length >= MAX_PLAYERS) throw new Refused('This game is full.');
    if (room.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      throw new Refused('That name is taken. If it is you, pick it from the list.', 409);
    }
    return addPlayer(room, randomUUID(), randomBytes(18).toString('base64url'), name, rng);
  }

  function createRoom(body: Record<string, unknown>, account: string) {
    if (store.rooms.size >= MAX_ROOMS) throw new Refused('This server is full.', 503);
    const name = cleanName(body.name);
    let code = '';
    do code = Array.from({ length: 5 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    while (store.rooms.has(code));
    const room: Room = {
      version: ROOM_VERSION, code, hostId: '', account, createdAt: Date.now(), touchedAt: Date.now(), phase: 'lobby', deadline: null,
      duration: 0, paused: false, pausedLeft: null, settings: { minutes: 40, pace: 'normal', doubles: true },
      categories: DEFAULT_CATEGORIES.map(({ id, title }) => ({ id, title })), players: [], stories: [], show: null,
    };
    const host = join_(room, name);
    room.hostId = host.id;
    store.rooms.set(code, room);
    changed(room);
    return { code, token: host.token, playerId: host.id };
  }

  function deleteRoom(room: Room) {
    clearTimeout(timers.get(room.code));
    timers.delete(room.code);
    for (const [key, t] of leaving) {
      if (!key.startsWith(`${room.code}:`)) continue;
      clearTimeout(t);
      leaving.delete(key);
    }
    store.delete(room);
    for (const c of conns) {
      if (c.code !== room.code) continue;
      send(c.ws, { type: 'gone', reason: 'missing' });
      c.ws.close();
    }
  }

  const inUse = (room: Room, photo: string | null) => Object.values(room.show?.clues ?? {}).some((c) => c.photo === photo);

  async function api(req: IncomingMessage, url: URL): Promise<unknown> {
    const parts = url.pathname.split('/').filter(Boolean).slice(1);
    const method = req.method;

    if (parts[0] === 'config' && method === 'GET') return { canCreate: !!(await options.account(req)) };
    if (parts[0] === 'sounds' && method === 'GET') {
      const dir = options.soundDir;
      return dir && existsSync(dir) ? readdirSync(dir).filter((f) => /\.(mp3|ogg|wav|m4a)$/i.test(f)) : [];
    }
    // All of the signed-in host's shows, with the key that lets them back in from any device.
    if (parts[0] === 'mine' && method === 'GET') {
      const account = await options.account(req);
      if (!account) throw new Refused('Log in to your Jeoparty account.', 401);
      return [...store.rooms.values()]
        .filter((r) => r.account === account)
        .sort((a, b) => b.touchedAt - a.touchedAt)
        .map((r) => ({
          code: r.code, phase: r.phase, createdAt: r.createdAt, players: r.players.length, stories: r.stories.length,
          done: r.players.filter((p) => isDone(r, p)).length,
          token: r.players.find((p) => p.id === r.hostId)?.token,
        }));
    }
    if (parts[0] === 'rooms' && parts.length === 1 && method === 'POST') {
      const account = await options.account(req);
      if (!account) throw new Refused('Log in to your Jeoparty account to host.', 401);
      return createRoom(await readJson(req), account);
    }
    if (parts[0] !== 'rooms' || !parts[1]) throw new Refused('Not found.', 404);
    const room = getRoom(parts[1]);

    if (parts.length === 2 && method === 'GET') {
      const host = room.players.find((p) => p.id === room.hostId);
      return {
        code: room.code, host: host?.name ?? '', players: room.players.length,
        cast: room.players.filter((p) => p !== host).map(({ id, name, color, face, online }) => ({ id, name, color, face, online })),
      };
    }
    if (parts.length === 2 && method === 'DELETE') {
      const account = await options.account(req);
      if (!account || account !== room.account) throw new Refused('Only the host can delete this show.', 403);
      deleteRoom(room);
      return { ok: true };
    }
    if (parts[2] === 'join' && method === 'POST') {
      const player = join_(room, cleanName((await readJson(req)).name));
      changed(room);
      return { code: room.code, token: player.token, playerId: player.id };
    }
    if (parts[2] === 'claim' && method === 'POST') {
      const { playerId } = await readJson(req);
      const player = room.players.find((p) => p.id === playerId);
      if (!player) throw new Refused('They are not in this game.', 404);
      // Hosts come back through their account; the host's controls can't be picked from a list.
      if (player.id === room.hostId) throw new Refused('The host gets in from their own account.', 403);
      if (player.online) throw new Refused(`${player.name} is already here on another device.`, 409);
      const token = randomBytes(18).toString('base64url');
      player.claims = [...(player.claims ?? []), token].slice(-10);
      changed(room);
      return { code: room.code, token, playerId: player.id };
    }
    if (parts[2] === 'stories' && method === 'POST') {
      const player = authed(req, room);
      const body = await readJson(req);
      const editing = parts[3] ? room.stories.find((s) => s.id === parts[3] && s.authorId === player.id) : undefined;
      if (parts[3] && !editing) throw new Refused('Story not found.', 404);
      if (!editing && room.stories.filter((s) => s.authorId === player.id).length >= MAX_STORIES) {
        throw new Refused(`${MAX_STORIES} stories is the limit. Save some for next semester.`);
      }
      const text = String(body.text ?? '').trim();
      if (!text) throw new Refused('Write what happened.');
      if (text.length > MAX_STORY_CHARS) throw new Refused(`Keep it under ${MAX_STORY_CHARS} characters.`);

      // photo: a data URL to set one, null to remove it, absent to keep it.
      let photo = editing?.photo ?? null;
      if (typeof body.photo === 'string') {
        const match = body.photo.match(/^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
        const saved = match && store.savePhoto(Buffer.from(match[1]!, 'base64'));
        if (!saved) throw new Refused("That file doesn't look like a photo.");
        photo = saved;
      } else if (body.photo === null) photo = null;

      const oldPhoto = editing?.photo ?? null;
      // A story already on the board keeps its photo file until the game ends.
      const inPlay = (name: string | null) => !!name && !!room.show && Object.values(room.show.clues).some((c) => c.photo === name);
      const categoryId = String(body.categoryId);
      if (!room.categories.some((c) => c.id === categoryId)) {
        if (photo !== oldPhoto) store.deletePhoto(photo);
        throw new Refused('Pick a category.');
      }
      if (editing) {
        Object.assign(editing, { categoryId, text, photo });
        if (oldPhoto !== photo && !inPlay(oldPhoto)) store.deletePhoto(oldPhoto);
      } else {
        room.stories.push({ id: randomUUID(), authorId: player.id, categoryId, text, photo, starred: false, played: false });
      }
      changed(room);
      return { ok: true };
    }
    if (parts[2] === 'stories' && parts[3] && method === 'DELETE') {
      const player = authed(req, room);
      const story = room.stories.find((s) => s.id === parts[3] && s.authorId === player.id);
      if (!story) throw new Refused('Story not found.', 404);
      room.stories = room.stories.filter((s) => s !== story);
      if (!inUse(room, story.photo)) store.deletePhoto(story.photo);
      changed(room);
      return { ok: true };
    }
    throw new Refused('Not found.', 404);
  }

  function serveFile(res: ServerResponse, path: string, cache: string): boolean {
    try {
      const info = statSync(path);
      if (!info.isFile()) return false;
      res.writeHead(200, {
        'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream',
        'Content-Length': info.size,
        'Cache-Control': cache,
      });
      createReadStream(path).pipe(res);
      return true;
    } catch {
      return false;
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const url = new URL(req.url ?? '/', 'http://local');
    if (url.pathname === BASE) {
      res.writeHead(302, { Location: `${BASE}/` });
      return res.end();
    }
    url.pathname = url.pathname.slice(BASE.length) || '/';
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    try {
      if (url.pathname.startsWith('/api/')) return json(200, await api(req, url));
      if (url.pathname === '/qr.svg') {
        const svg = await QRCode.toString(String(url.searchParams.get('text') ?? '').slice(0, 300), { type: 'svg', margin: 1 });
        res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
        return res.end(svg);
      }
      if (url.pathname.startsWith('/uploads/')) {
        const name = url.pathname.slice('/uploads/'.length);
        if (PHOTO_NAME.test(name) && serveFile(res, join(store.uploads, name), 'private, max-age=86400')) return;
        return json(404, { error: 'Not found.' });
      }
      const path = normalize(join(staticRoot, decodeURIComponent(url.pathname)));
      const cache = url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
      if (path.startsWith(staticRoot + sep) && serveFile(res, path, cache)) return;
      if (serveFile(res, join(staticRoot, 'index.html'), 'no-cache')) return;
      json(404, { error: 'Not built yet. Run "npm run build".' });
    } catch (err) {
      if (err instanceof Refused) return json(err.status, { error: err.message });
      console.error(err);
      if (!res.headersSent) json(500, { error: 'Something broke on the server.' });
    }
  }


  // ── WebSocket ────────────────────────────────────────────────────────────

  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (new URL(req.url ?? '/', 'http://local').pathname !== `${BASE}/ws`) return;
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  };

  wss.on('connection', (ws, req: IncomingMessage) => {
    let conn: Conn | null = null;
    const helloTimeout = setTimeout(() => ws.close(), 10_000);

    ws.on('error', () => ws.terminate());

    ws.on('message', (raw) => {
      let msg: any;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (!msg || typeof msg !== 'object') return;

      if (!conn) {
        if (msg.type !== 'hello') return;
        clearTimeout(helloTimeout);
        const room = store.rooms.get(String(msg.room).toUpperCase());
        const player = room && msg.token ? byToken(room, String(msg.token)) : undefined;
        if (!room || (msg.token && !player)) {
          send(ws, { type: 'gone', reason: 'missing' });
          return ws.close();
        }
        conn = { ws, code: room.code, playerId: player?.id ?? null, claimed: !!player && player.token !== msg.token, alive: true, budget: 30 };
        conns.add(conn);
        if (player) presence(room, player.id, true, ctx());
        // Shows from before accounts were recorded join their host's list when the host comes back.
        if (player && player.id === room.hostId && !room.account) {
          void options.account(req).then((account) => {
            if (!account || room.account) return;
            room.account = account;
            store.save(room.code);
          }).catch(() => {});
        }
        ws.ping();
        return changed(room);
      }

      const room = store.rooms.get(conn.code);
      if (!room || !conn.playerId) return;
      if (--conn.budget < 0) return; // flood protection, refilled by the heartbeat

      if (msg.type === 'react') {
        if (!(REACTIONS as readonly string[]).includes(msg.emoji)) return;
        for (const c of conns) if (c.code === room.code) send(c.ws, { type: 'react', playerId: conn.playerId, emoji: msg.emoji });
        return;
      }
      try {
        const photos = msg.type === 'kick' ? room.stories.map((s) => s.photo) : [];
        const error = act(room, conn.playerId, msg as Action, ctx());
        // Don't keep a removed player's photos around.
        for (const photo of photos) {
          if (!room.stories.some((s) => s.photo === photo) && !inUse(room, photo)) store.deletePhoto(photo);
        }
        if (error) send(ws, { type: 'error', message: error });
        changed(room);
      } catch (err) {
        console.error('Action failed', msg.type, err);
        send(ws, { type: 'error', message: 'That did not work.' });
      }
    });

    ws.on('pong', () => {
      if (conn) conn.alive = true;
    });

    ws.on('close', () => {
      clearTimeout(helloTimeout);
      if (!conn || closed) return;
      conns.delete(conn);
      const room = store.rooms.get(conn.code);
      const { playerId } = conn;
      if (!room || !playerId) return;
      const key = `${room.code}:${playerId}`;
      clearTimeout(leaving.get(key));
      leaving.set(key, setTimeout(() => {
        leaving.delete(key);
        // Reconnected, or still here in another tab.
        if ([...conns].some((c) => c.code === room.code && c.playerId === playerId)) return;
        presence(room, playerId, false, ctx());
        changed(room);
      }, OFFLINE_GRACE_MS));
    });
  });

  let beats = 0;
  const heartbeat = setInterval(() => {
    beats++;
    for (const c of conns) {
      c.budget = 30;
      if (beats % 5 !== 0) continue;
      if (!c.alive) { c.ws.terminate(); continue; }
      c.alive = false;
      c.ws.ping();
    }
  }, 1000);

  let closed = false;

  function close() {
    closed = true;
    clearInterval(heartbeat);
    for (const t of [...timers.values(), ...leaving.values()]) clearTimeout(t);
    for (const c of conns) c.ws.terminate();
    conns.clear();
    wss.close();
    store.flush();
  }

  return {
    store,
    close,
    handles: (req: IncomingMessage) => /^\/receipts(\/|\?|$)/.test(req.url ?? ''),
    handle: (req: IncomingMessage, res: ServerResponse) => void handle(req, res),
    attach: (server: Server) => void server.on('upgrade', onUpgrade),
  };
}
