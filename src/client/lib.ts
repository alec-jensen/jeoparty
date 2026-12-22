import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Action, ServerMessage, View } from '../shared/types.ts';

export async function api<T = any>(path: string, options: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: options.method ?? (options.body ? 'POST' : 'GET'),
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  }).catch(() => {
    throw new Error("Can't reach the server.");
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any).error ?? 'Something went wrong.');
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

export interface Reaction { id: number; emoji: string; playerId: string }

export interface Room {
  view: View | null;
  connected: boolean;
  gone: 'kicked' | 'missing' | null;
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

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout>;
    let nextId = 0;
    setGone(null);

    const connect = () => {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      socket.current = ws;
      ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', room: code, token }));
      ws.onmessage = (event) => {
        const msg = JSON.parse(event.data) as ServerMessage;
        if (msg.type === 'state') {
          skew.current = msg.view.serverNow - Date.now();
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
        setConnected(false);
        if (!stopped) retry = setTimeout(connect, 1000);
      };
    };
    connect();

    // Phones freeze sockets in the background; reconnect as soon as we return.
    const wake = () => {
      if (!document.hidden && socket.current && socket.current.readyState > 1 && !stopped) {
        clearTimeout(retry);
        connect();
      }
    };
    document.addEventListener('visibilitychange', wake);
    return () => {
      stopped = true;
      clearTimeout(retry);
      document.removeEventListener('visibilitychange', wake);
      socket.current?.close();
    };
  }, [code, token, enabled]);

  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 3500);
    return () => clearTimeout(t);
  }, [error]);

  const send = useCallback<Room['send']>((action) => {
    if (socket.current?.readyState === 1) socket.current.send(JSON.stringify(action));
    else setError('Reconnecting… try that again.');
  }, []);

  return { view, connected, gone, error, reactions, skew: skew.current, send };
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

export const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US')}`;
