import { BASE } from './base.ts';
import { useEffect, useState } from 'preact/hooks';
import type { Phase } from '../shared/types.ts';
import { api, copyText, joinLink, saveToken } from './lib.ts';
import { sfx } from './sound.ts';
import { Backdrop, useScene } from './stage.tsx';
import { Toggles, Wordmark } from './ui.tsx';

interface Mine { code: string; phase: Phase; createdAt: number; players: number; done: number; stories: number; token: string }

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Every show this account has made. They stay here, played or not, until deleted. */
function MyShows() {
  const [shows, setShows] = useState<Mine[]>([]);
  const [copied, setCopied] = useState('');
  const [error, setError] = useState('');
  const [origin, setOrigin] = useState<string>();
  useEffect(() => {
    api<Mine[]>('/mine').then(setShows).catch(() => {});
    api('/config').then((c) => setOrigin(c.origin)).catch(() => {});
  }, []);

  async function copy(show: Mine) {
    if (!(await copyText(joinLink(show.code, origin)))) return;
    sfx.select();
    setCopied(show.code);
    setTimeout(() => setCopied(''), 1500);
  }

  async function remove(show: Mine) {
    if (!confirm(`Delete show ${show.code}? Its ${count(show.stories, 'story', 'stories')} and all photos go too, for everyone. This can't be undone.`)) return;
    try {
      await api(`/rooms/${show.code}`, { method: 'DELETE' });
      setShows((all) => all.filter((s) => s.code !== show.code));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (!shows.length) return null;
  return (
    <section class="panel stack">
      <h2>Your shows</h2>
      <ul class="shows">
        {shows.map((s) => (
          <li key={s.code}>
            <div class="row">
              <b class="show-code">{s.code}</b>
              <span class={s.phase === 'over' ? 'pill' : 'pill lime'}>{s.phase === 'lobby' ? 'Collecting stories' : s.phase === 'over' ? 'Played' : 'In progress'}</span>
            </div>
            <small class="muted">
              {s.done} of {count(s.players, 'player', 'players')} done · {count(s.stories, 'story', 'stories')} · made {new Date(s.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
            </small>
            <div class="row">
              <a class="button" href={`${BASE}/p/${s.code}`} onClick={() => saveToken(s.code, s.token)}>Open</a>
              <a class="button" href={`${BASE}/tv/${s.code}`} target="_blank" rel="noreferrer">📺 Big screen</a>
              <button type="button" onClick={() => copy(s)}>{copied === s.code ? '✓ Copied' : 'Copy invite link'}</button>
              <button type="button" aria-label={`Delete show ${s.code}`} onClick={() => remove(s)}>Delete</button>
            </div>
          </li>
        ))}
      </ul>
      {error && <div class="error">{error}</div>}
    </section>
  );
}

export function Home() {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [canCreate, setCanCreate] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const wide = innerWidth > 900;
  useScene({ kind: 'title', mood: 'lobby', title: 'RECEIPTS', y: 4.6, size: wide ? 0.19 : 0.1 });

  useEffect(() => { api('/config').then((c) => setCanCreate(c.canCreate)).catch(() => {}); }, []);

  async function create(e: Event) {
    e.preventDefault();
    setBusy(true);
    try {
      const game = await api('/rooms', { body: { name } });
      saveToken(game.code, game.token);
      location.assign(`${BASE}/p/${game.code}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <Backdrop high={false} />
      <Toggles />
      <nav class="modes" aria-label="Jeoparty">
        <a class="brand" href="/">JEOPARTY</a>
        <a href="/dashboard">Classic</a>
        <a class="on" href={`${BASE}/`} aria-current="page">Receipts</a>
      </nav>
      <main class="page home">
        <Wordmark big />
        <p class="tagline">The game show about <em>your own semester</em>.<br />Everyone confesses. Nobody signs. Guess who.</p>

        <MyShows />
        {canCreate === false ? (
          <div class="panel stack">
            <h2>Start a show</h2>
            <p>Hosting uses your Jeoparty account.</p>
            <a class="button cta" href="/?showLogin=1&next=/receipts/">Log in</a>
          </div>
        ) : (
          <form class="panel stack" onSubmit={create}>
            <h2>Start a show</h2>
            <p>Set it up days ahead. Friends add stories from your link, and the show stays here until you delete it.</p>
            <input value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="Your name" maxLength={18} required autoComplete="nickname" aria-label="Your name" />
            <button class="cta" disabled={busy || !name.trim()}>Create and invite friends</button>
            {error && <div class="error">{error}</div>}
          </form>
        )}

        <form class="panel row" onSubmit={(e) => { e.preventDefault(); if (code.trim()) location.assign(`${BASE}/p/${code.trim().toUpperCase()}`); }}>
          <input value={code} onInput={(e) => setCode(e.currentTarget.value.toUpperCase())} placeholder="Got a code?" maxLength={5} aria-label="Game code" autoCapitalize="characters" />
          <button>Join</button>
        </form>

        <ol class="how">
          <li><b>Spill</b><span>Friends add stories for days, with photos.</span></li>
          <li><b>Accuse</b><span>3 to 20 players work out who did what.</span></li>
          <li><b>Expose</b><span>Lineups, speed trials, a final verdict.</span></li>
        </ol>
      </main>
    </>
  );
}
