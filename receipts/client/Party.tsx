import { BASE } from './base.ts';
import { useEffect, useState } from 'preact/hooks';
import { api, forgetToken, loadToken, saveToken, useRoom } from './lib.ts';
import { Lobby } from './Lobby.tsx';
import { Play } from './Play.tsx';
import { Backdrop, useScene } from './stage.tsx';
import { Notice, Reactions, SoundNote, Toggles, Wordmark } from './ui.tsx';

function Join({ code, onJoined }: { code: string; onJoined: (token: string) => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState<{ host: string; players: number } | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  useScene({ kind: 'ambient', mood: 'lobby' });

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

  return (
    <main class="page">
      <Wordmark big />
      {missing ? (
        <Notice title="Show not found"><p>Check the code, or <a href={`${BASE}/`}>start a new one</a>.</p></Notice>
      ) : (
        <>
          {info && <p class="tagline"><em>{info.host}</em> wants your dirt.<br /><span class="muted">{info.players} already in</span></p>}
          <SoundNote />
          <form class="panel stack" onSubmit={join}>
            <input value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="Your name (as your friends know you)" maxLength={18} aria-label="Your name" autoComplete="nickname" />
            <button class="cta" disabled={busy || !name.trim()}>I'm in</button>
            {error && <div class="error">{error}</div>}
          </form>
        </>
      )}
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

  let content;
  if (room.gone === 'kicked') content = <main class="page"><Notice title="The host removed you"><a href={`${BASE}/`}>Home</a></Notice></main>;
  else if (!token || room.gone === 'missing') content = <Join code={code} onJoined={setToken} />;
  else if (!view?.me) content = <main class="page"><Notice title="Connecting…" /></main>;
  else {
    content = (
      <main class="page">
        {!room.connected && <div class="banner" role="status">Reconnecting…</div>}
        {view.phase === 'lobby' && <SoundNote />}
        {view.phase === 'lobby' ? <Lobby view={view} room={room} token={token} /> : <Play view={view} room={room} />}
        <Reactions view={view} reactions={room.reactions} />
        {room.error && <div class="toast" role="alert">{room.error}</div>}
      </main>
    );
  }

  return (
    <>
      <Backdrop high={false} />
      {(!view || view.phase === 'lobby') && <Toggles />}
      {content}
    </>
  );
}
