import { BASE } from './base.ts';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Action, ServerMessage, View } from '../shared/types.ts';

export async function api<T = any>(path: string, options: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  const res = await fetch(`${BASE}/api${path}`, {
    method: options.method ?? (options.body ? 'POST' : 'GET'),
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    // Long enough for a photo on a bad connection, but not forever.
    signal: AbortSignal.timeout(60_000),
  }).catch(() => {
    throw new Error("Can't reach the server.");
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error((data as any).error ?? 'Something went wrong.'), { status: res.status });
  return data as T;
}

// Storage can be blocked (private mode, some in-app browsers).
const memory = new Map<string, string>();
export const saveToken = (code: string, token: string) => {
  memory.set(code, token);
  try { localStorage.setItem(`jp:${code}`, token); } catch {}
};
export const loadToken = (code: string): string | null => {
  try { return localStorage.getItem(`jp:${code}`) ?? memory.get(code) ?? null; } catch { return memory.get(code) ?? null; }
};
export const forgetToken = (code: string) => {
  memory.delete(code);
  try { localStorage.removeItem(`jp:${code}`); } catch {}
};

/** The link friends open to play. */
export const joinLink = (code: string, origin?: string) => `${origin ?? location.origin}${BASE}/p/${code}`;

export interface Reaction { id: number; emoji: string; playerId: string }

export interface Room {
  view: View | null;
  connected: boolean;
  gone: 'kicked' | 'missing' | 'private' | null;
  error: string | null;
  reactions: Reaction[];
  /** Server clock minus local clock, ms. */
  skew: number;
  send: (action: Action | { type: 'react'; emoji: string }) => void;
}

/** A live, self-reconnecting view of a room. The server sends whole snapshots. */
export function useRoom(code: string, token: string | null, enabled = true): Room {
  const [view, setView] = useState<View | null>(null);
  const [connected, setConnected] = useState(false);
  const [gone, setGone] = useState<Room['gone']>(null);
  const [error, setError] = useState<string | null>(null);
  const [reactions, setReactions] = useState<Reaction[]>([]);
  const socket = useRef<WebSocket | null>(null);
  const skew = useRef(0);
  const turn = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout>;
    let probe: ReturnType<typeof setTimeout>;
    let heard = 0;
    /** Whether this connection has said anything yet. A new one that hasn't gets less patience. */
    let greeted = false;
    let nextId = 0;
    setGone(null);

    const connect = () => {
      clearTimeout(retry);
      const old = socket.current;
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${BASE}/ws`);
      socket.current = ws;
      old?.close();
      heard = Date.now();
      greeted = false;
      ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', room: code, token }));
      ws.onmessage = (event) => {
        if (socket.current !== ws) return;
        heard = Date.now();
        greeted = true;
        const msg = JSON.parse(event.data) as ServerMessage;
        if (msg.type === 'state') {
          skew.current = msg.view.serverNow - Date.now();
          turn.current = msg.view.turn;
          setView(msg.view);
          setConnected(true);
        } else if (msg.type === 'error') setError(msg.message);
        else if (msg.type === 'gone') {
          stopped = true;
          setGone(msg.reason);
        } else if (msg.type === 'react') {
          const id = ++nextId;
          setReactions((r) => [...r.slice(-20), { id, emoji: msg.emoji, playerId: msg.playerId }]);
          setTimeout(() => setReactions((r) => r.filter((x) => x.id !== id)), 2500);
        }
      };
      ws.onclose = () => {
        if (socket.current !== ws) return;
        setConnected(false);
        // Not all at the same instant, when it was the server that went away.
        if (!stopped) retry = setTimeout(connect, 700 + Math.random() * 800);
      };
    };
    const reconnect = () => {
      setConnected(false);
      connect();
    };
    connect();

    // A connection can die without either end being told, such as when a phone changes network. The
    // server says something every five seconds, so silence means it's gone.
    const watch = setInterval(() => { if (!stopped && Date.now() - heard > (greeted ? 9000 : 4500)) reconnect(); }, 1000);

    // Phones freeze sockets in the background; check as soon as we return.
    const wake = () => {
      if (document.hidden || stopped) return;
      if (socket.current?.readyState !== 1) return reconnect();
      const asked = Date.now();
      socket.current.send(JSON.stringify({ type: 'ping' }));
      clearTimeout(probe);
      probe = setTimeout(() => { if (!stopped && heard < asked) reconnect(); }, 2500);
    };
    document.addEventListener('visibilitychange', wake);
    addEventListener('pageshow', wake);
    addEventListener('online', wake);
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearTimeout(probe);
      clearInterval(watch);
      document.removeEventListener('visibilitychange', wake);
      removeEventListener('pageshow', wake);
      removeEventListener('online', wake);
      socket.current?.close();
      socket.current = null;
    };
  }, [code, token, enabled]);

  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 3500);
    return () => clearTimeout(t);
  }, [error]);

  const send = useCallback<Room['send']>((action) => {
    if (socket.current?.readyState === 1) socket.current.send(JSON.stringify({ ...action, turn: turn.current }));
    else setError('Reconnecting… try that again.');
  }, []);

  return { view, connected, gone, error, reactions, skew: skew.current, send };
}

/** Keeps the screen from dimming or locking, where the browser allows it. */
export function useAwake(on: boolean) {
  useEffect(() => {
    if (!on || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | null = null;
    let stopped = false;
    // The browser drops it whenever the page is hidden.
    const ask = () => {
      if (document.hidden) return;
      navigator.wakeLock.request('screen').then((got) => {
        if (stopped) return void got.release();
        lock = got;
      }).catch(() => {});
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', ask);
      void lock?.release().catch(() => {});
    };
  }, [on]);
}

/** Milliseconds left until a server deadline, updated a few times a second. */
export function useCountdown(deadline: number | null, skew: number): number | null {
  const [, force] = useState(0);
  useEffect(() => {
    if (deadline === null) return;
    const t = setInterval(() => force((n) => n + 1), 100);
    return () => clearInterval(t);
  }, [deadline]);
  return deadline === null ? null : Math.max(0, deadline - (Date.now() + skew));
}

/**
 * Shrinks a photo in the browser before upload. Redrawing it on a canvas also
 * strips metadata such as the GPS location.
 */
export async function preparePhoto(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.82);
  } catch {
    throw new Error("Couldn't open that image. Try a JPG or PNG (a screenshot works).");
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard API needs HTTPS; fall back to the old way on a LAN address.
    const area = document.createElement('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

