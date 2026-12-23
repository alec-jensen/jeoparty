import { BASE } from './base.ts';
import { useEffect, useState } from 'preact/hooks';
import { api, forgetToken, loadToken, saveToken, useAwake, useRoom } from './lib.ts';
import { Lobby } from './Lobby.tsx';
import { Play } from './Play.tsx';
import { Backdrop, useScene } from './stage.tsx';
import { Avatar, Notice, Reactions, SoundNote, Toggles, Wordmark } from './ui.tsx';

interface Info { host: string; players: number; cast: { id: string; name: string; color: number; face: number; online: boolean }[] }

function Join({ code, onJoined }: { code: string; onJoined: (token: string) => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState<Info | null>(null);
  const [fresh, setFresh] = useState(false);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  useScene({ kind: 'ambient', mood: 'lobby' });

  const [away, setAway] = useState(false);
  // Kept fresh, so a name frees up here as soon as it does on the server.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const load = () => api(`/rooms/${code}`).then(
      (got) => { setInfo(got); setAway(false); return true; },
      (err: { status?: number }) => {
        if (err.status === 404) setMissing(true);
        else setAway(true);
        return err.status !== 404;
      },
    ).then((more) => { if (more && !stopped) timer = setTimeout(load, 3000); });
    void load();
    return () => { stopped = true; clearTimeout(timer); };
  }, [code]);

  async function enter(path: 'join' | 'claim', body: unknown) {
    setBusy(true);
    setError('');
    try {
      const res = await api(`/rooms/${code}/${path}`, { body });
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
          {away && <div class="banner" role="status">Can't reach the show. Trying again…</div>}
          <SoundNote />
          {info && info.cast.length > 0 && !fresh ? (
            <section class="panel stack">
              <h2>Who are you?</h2>
              <div class="who">
                {info.cast.map((p) => (
                  <button key={p.id} type="button" disabled={busy || p.online} onClick={() => enter('claim', { playerId: p.id })}>
                    <Avatar player={p} size={40} />
                    <span>{p.name}{p.online && <small>already here</small>}</span>
                  </button>
                ))}
              </div>
              <button type="button" class="cta" onClick={() => setFresh(true)}>I'm new here</button>
              {error && <div class="error">{error}</div>}
            </section>
          ) : info && <form class="panel stack" onSubmit={(e) => { e.preventDefault(); void enter('join', { name }); }}>
            <input value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="Your name (as your friends know you)" maxLength={18} aria-label="Your name" autoComplete="nickname" />
            <button class="cta" disabled={busy || !name.trim()}>I'm in</button>
            {info.cast.length > 0 && <button type="button" onClick={() => { setFresh(false); setError(''); }}>← Pick from the list</button>}
            {error && <div class="error">{error}</div>}
          </form>}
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
  useAwake(!!view && view.open && view.phase !== 'over');

  useEffect(() => {
    if (room.gone) forgetToken(code);
  }, [room.gone]);

  let content;
  if (room.gone === 'kicked') content = <main class="page"><Notice title="The host removed you"><a href={`${BASE}/`}>Home</a></Notice></main>;
  else if (!token || room.gone === 'missing') content = <Join code={code} onJoined={setToken} />;
  else if (!view?.me) content = <main class="page"><Notice title="Connecting…" /></main>;
  else {
    content = (
      <main class={view.phase === 'lobby' ? 'page' : 'page playing'}>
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
