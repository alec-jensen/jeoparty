import { useEffect, useState } from 'preact/hooks';
import { api, saveToken } from './lib.ts';
import { Backdrop, useScene } from './stage.tsx';
import { Toggles, Wordmark } from './ui.tsx';

export function Home() {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const wide = innerWidth > 900;
  useScene({ kind: 'title', mood: 'lobby', title: 'RECEIPTS', y: wide ? 5.3 : 5.1, size: wide ? 0.19 : 0.1 });

  useEffect(() => { api('/config').then((c) => setNeedsPassword(c.needsPassword)).catch(() => {}); }, []);

  async function create(e: Event) {
    e.preventDefault();
    setBusy(true);
    try {
      const game = await api('/rooms', { body: { name, password } });
      saveToken(game.code, game.token);
      location.assign(`/p/${game.code}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <Backdrop high={wide} />
      <Toggles />
      <main class="page home">
        <Wordmark big />
        <p class="tagline">The game show about <em>your own semester</em>.<br />Everyone confesses. Nobody signs. Guess who.</p>

        <form class="panel stack" onSubmit={create}>
          <h2>Start a show</h2>
          <input value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="Your name" maxLength={18} required autoComplete="nickname" aria-label="Your name" />
          {needsPassword && <input type="password" value={password} onInput={(e) => setPassword(e.currentTarget.value)} placeholder="Host password" required />}
          <button class="cta" disabled={busy || !name.trim()}>Create and invite friends</button>
          {error && <div class="error">{error}</div>}
        </form>

        <form class="panel row" onSubmit={(e) => { e.preventDefault(); if (code.trim()) location.assign(`/p/${code.trim().toUpperCase()}`); }}>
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
