// HTTP + WebSocket front end over the engine.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import QRCode from 'qrcode';
import { MAX_PLAYERS, MAX_STORIES, MAX_STORY_CHARS, REACTIONS, type Action, type Mode, type ServerMessage } from '../shared/types.ts';
import { act, addPlayer, addStory, nextWake, presence, tick, type Ctx } from './engine.ts';
import { SAMPLE_BOARD } from './boardText.ts';
import { viewFor } from './view.ts';
import { PHOTO_NAME, Store } from './store.ts';
import type { Room } from './room.ts';

const MAX_BODY = 4 * 1024 * 1024;
const MAX_ROOMS = 2000;
// A refresh or a quick app switch shouldn't count as leaving.
const OFFLINE_GRACE_MS = 5000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

export const DEFAULT_CATEGORIES = [
  { id: 'academic', title: 'Academic Crimes', prompt: 'An exam, a deadline, an email to a professor you regret…' },
  { id: 'food', title: 'Food Incidents', prompt: 'The worst (or weirdest) thing you ate or cooked' },
  { id: 'night', title: 'After Dark', prompt: 'Something that only happens after midnight' },
  { id: 'wins', title: 'Big Wins', prompt: 'A moment you were weirdly proud of' },
  { id: 'cringe', title: 'Down Bad', prompt: 'The moment you wanted the floor to swallow you' },
  { id: 'chaos', title: 'Pure Chaos', prompt: 'Anything else that makes no sense out of context' },
];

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
  latencyMs: number;
  pingedAt: number;
  alive: boolean;
  budget: number;
}

export interface AppOptions {
  dataDir: string;
  staticDir: string;
  /** If set, required to create a new game. */
  createPassword?: string;
}

const rng = () => randomInt(0, 2 ** 32) / 2 ** 32;

export function createApp(options: AppOptions) {
  const store = new Store(options.dataDir);
  const conns = new Set<Conn>();
  const timers = new Map<string, NodeJS.Timeout>();
  const leaving = new Map<string, NodeJS.Timeout>();
  const staticRoot = resolve(options.staticDir);

  const ctx = (latencyMs?: number): Ctx => ({ now: Date.now(), rng, latencyMs });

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
      send(c.ws, { type: 'state', view: viewFor(room, c.playerId, now) });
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

  const authed = (req: IncomingMessage, room: Room) => {
    const token = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
    const player = room.players.find((p) => p.token === token);
    if (!player) throw new Refused('You are not in this game.', 401);
    return player;
  };

  function join_(room: Room, name: string) {
    if (room.players.length >= MAX_PLAYERS) throw new Refused('This game is full.');
    if (room.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      throw new Refused('That name is taken. If it is you, open your personal link from your other device.', 409);
    }
    if (room.phase.startsWith('final_')) throw new Refused('The final is underway. Join after this game.');
    return addPlayer(room, randomUUID(), randomBytes(18).toString('base64url'), name, rng);
  }

  function createRoom(body: Record<string, unknown>) {
    if (options.createPassword) {
      const given = Buffer.from(String(body.password ?? ''));
      const want = Buffer.from(options.createPassword);
      if (given.length !== want.length || !timingSafeEqual(given, want)) throw new Refused('Wrong host password.', 403);
    }
    if (store.rooms.size >= MAX_ROOMS) throw new Refused('This server is full.', 503);
    const name = cleanName(body.name);
    const mode: Mode = body.mode === 'classic' ? 'classic' : 'story';
    let code = '';
    do code = Array.from({ length: 5 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    while (store.rooms.has(code));
    const room: Room = {
      code, mode, hostId: '', createdAt: Date.now(), touchedAt: Date.now(), phase: 'lobby', deadline: null, duration: 0,
      paused: false, pausedLeft: null, settings: { length: 'standard', answerSeconds: 30, doubles: true },
      categories: structuredClone(DEFAULT_CATEGORIES), players: [], stories: [], boardText: mode === 'classic' ? SAMPLE_BOARD : '', game: null,
    };
    const host = join_(room, name);
    room.hostId = host.id;
    store.rooms.set(code, room);
    changed(room);
    return { code, token: host.token, playerId: host.id };
  }

  async function api(req: IncomingMessage, url: URL): Promise<unknown> {
    const parts = url.pathname.split('/').filter(Boolean).slice(1);
    const method = req.method;

    if (parts[0] === 'config' && method === 'GET') return { needsPassword: !!options.createPassword };
    if (parts[0] === 'rooms' && parts.length === 1 && method === 'POST') return createRoom(await readJson(req));
    if (parts[0] !== 'rooms' || !parts[1]) throw new Refused('Not found.', 404);
    const room = getRoom(parts[1]);

    if (parts.length === 2 && method === 'GET') {
      const host = room.players.find((p) => p.id === room.hostId);
      return { code: room.code, mode: room.mode, host: host?.name ?? '', players: room.players.length };
    }
    if (parts[2] === 'join' && method === 'POST') {
      const player = join_(room, cleanName((await readJson(req)).name));
      changed(room);
      return { code: room.code, token: player.token, playerId: player.id };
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

      const input = { categoryId: String(body.categoryId), text, photo, difficulty: Number(body.difficulty) };
      const oldPhoto = editing?.photo ?? null;
      // A story already on the board keeps its photo file until the game ends.
      const inPlay = (name: string | null) => !!name && !!room.game && Object.values(room.game.clues).some((c) => c.photo === name);
      const error = addStory(room, player.id, randomUUID(), input);
      if (error) {
        if (photo !== oldPhoto) store.deletePhoto(photo);
        throw new Refused(error);
      }
      if (editing) {
        const added = room.stories.pop()!;
        Object.assign(editing, { ...added, id: editing.id, played: editing.played });
        if (oldPhoto !== photo && !inPlay(oldPhoto)) store.deletePhoto(oldPhoto);
      }
      changed(room);
      return { ok: true };
    }
    if (parts[2] === 'stories' && parts[3] && method === 'DELETE') {
      const player = authed(req, room);
      const story = room.stories.find((s) => s.id === parts[3] && s.authorId === player.id);
      if (!story) throw new Refused('Story not found.', 404);
      room.stories = room.stories.filter((s) => s !== story);
      if (!room.game || !Object.values(room.game.clues).some((c) => c.photo === story.photo)) store.deletePhoto(story.photo);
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

  const server = createServer((req, res) => void handle(req, res));

  // ── WebSocket ────────────────────────────────────────────────────────────

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

  wss.on('connection', (ws) => {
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
        const player = msg.token ? room?.players.find((p) => p.token === msg.token) : undefined;
        if (!room || (msg.token && !player)) {
          send(ws, { type: 'gone', reason: 'missing' });
          return ws.close();
        }
        conn = { ws, code: room.code, playerId: player?.id ?? null, latencyMs: 60, pingedAt: Date.now(), alive: true, budget: 30 };
        conns.add(conn);
        if (player) presence(room, player.id, true, ctx());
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
        const error = act(room, conn.playerId, msg as Action, ctx(conn.latencyMs));
        // Don't keep a removed player's photos around.
        for (const photo of photos) {
          const used = room.stories.some((s) => s.photo === photo) || Object.values(room.game?.clues ?? {}).some((c) => c.photo === photo);
          if (!used) store.deletePhoto(photo);
        }
        if (error) send(ws, { type: 'error', message: error });
        changed(room);
      } catch (err) {
        console.error('Action failed', msg.type, err);
        send(ws, { type: 'error', message: 'That did not work.' });
      }
    });

    let best = Infinity;
    ws.on('pong', () => {
      if (!conn) return;
      conn.alive = true;
      best = Math.min(best, Date.now() - conn.pingedAt);
      conn.latencyMs = best / 2;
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
      c.pingedAt = Date.now();
      c.ws.ping();
    }
    if (beats % 3600 === 0) store.sweep();
  }, 1000);

  let closed = false;

  function close() {
    closed = true;
    clearInterval(heartbeat);
    for (const t of [...timers.values(), ...leaving.values()]) clearTimeout(t);
    for (const c of conns) c.ws.terminate();
    conns.clear();
    wss.close();
    server.close();
    store.flush();
  }

  return { server, store, close };
}
