import { useEffect, useState } from 'preact/hooks';
import { api, forgetToken, loadToken, saveToken, useRoom } from './lib.ts';
import { Lobby } from './Lobby.tsx';
import { Play } from './Play.tsx';
import { Logo, Notice, Reactions } from './ui.tsx';

function Join({ code, onJoined }: { code: string; onJoined: (token: string) => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState<{ host: string; mode: string; players: number } | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => { api(`/rooms/${code}`).then(setInfo).catch(() => setMissing(true)); }, [code]);

  async function join(e: Event) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api(`/rooms/${code}/join`, { body: { name } });
      saveToken(code, res.token);
      onJoined(res.token);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  if (missing) return <main class="page"><Logo /><Notice title="Game not found"><p>Check the code, or <a href="/">start a new one</a>.</p></Notice></main>;
  return (
    <main class="page">
      <Logo />
      {info && (
        <p class="tagline">
          {info.host} invited you to {info.mode === 'story' ? <em>Who Did That?</em> : <em>trivia night</em>}
          <br />
          <span class="muted">{info.players} already in</span>
        </p>
      )}
      <form class="card stack" onSubmit={join}>
        <input value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="Your name (as your friends know you)" maxLength={18} aria-label="Your name" autoComplete="nickname" />
        <button class="primary" disabled={busy || !name.trim()}>I'm in</button>
        {error && <div class="error">{error}</div>}
      </form>
    </main>
  );
}

export function Party({ code }: { code: string }) {
  const [token, setToken] = useState(() => {
    // A personal link carries the key in the fragment, which never reaches server logs.
    const key = new URLSearchParams(location.hash.slice(1)).get('key');
    if (key) {
      saveToken(code, key);
      history.replaceState(null, '', location.pathname);
    }
    return key ?? loadToken(code);
  });
  const room = useRoom(code, token, !!token);
  const { view } = room;

  useEffect(() => {
    if (room.gone) forgetToken(code);
  }, [room.gone]);

  if (room.gone === 'kicked') return <main class="page"><Notice title="The host removed you"><a href="/">Home</a></Notice></main>;
  if (!token || room.gone === 'missing') return <Join code={code} onJoined={setToken} />;
  if (!view?.me) return <main class="page"><Notice title="Connecting…" /></main>;

  return (
    <main class="page">
      {!room.connected && <div class="secret" role="status">Reconnecting…</div>}
      {view.phase === 'lobby' ? <><Logo small /><Lobby view={view} room={room} token={token} /></> : <Play view={view} room={room} />}
      <Reactions reactions={room.reactions} />
      {room.error && <div class="toast" role="alert">{room.error}</div>}
    </main>
  );
}
