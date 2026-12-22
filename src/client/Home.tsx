import { useEffect, useState } from 'preact/hooks';
import type { Mode } from '../shared/types.ts';
import { api, saveToken } from './lib.ts';
import { Logo } from './ui.tsx';

export function Home() {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [mode, setMode] = useState<Mode>('story');
  const [password, setPassword] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { api('/config').then((c) => setNeedsPassword(c.needsPassword)).catch(() => {}); }, []);

  async function create(e: Event) {
    e.preventDefault();
    setBusy(true);
    try {
      const game = await api('/rooms', { body: { name, mode, password } });
      saveToken(game.code, game.token);
      location.assign(`/p/${game.code}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main class="page">
      <Logo />
      <p class="tagline">The quiz show where <em>your friends</em> are the clues.</p>

      <form class="card stack" onSubmit={create}>
        <h2>Start a game</h2>
        <div class="choice" role="radiogroup">
          <button type="button" role="radio" aria-checked={mode === 'story'} class={mode === 'story' ? 'on' : ''} onClick={() => setMode('story')}>
            <b>🕵️ Who Did That?</b>
            <span>Everyone secretly submits stories. Guess who it was.</span>
          </button>
          <button type="button" role="radio" aria-checked={mode === 'classic'} class={mode === 'classic' ? 'on' : ''} onClick={() => setMode('classic')}>
            <b>🔔 Classic trivia</b>
            <span>You write the board and host. Friends buzz in.</span>
          </button>
        </div>
        <input value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="Your name" maxLength={18} required autoComplete="nickname" />
        {needsPassword && <input type="password" value={password} onInput={(e) => setPassword(e.currentTarget.value)} placeholder="Host password" required />}
        <button class="primary" disabled={busy || !name.trim()}>Create game</button>
        {error && <div class="error">{error}</div>}
      </form>

      <form class="card row" onSubmit={(e) => { e.preventDefault(); if (code.trim()) location.assign(`/p/${code.trim().toUpperCase()}`); }}>
        <input value={code} onInput={(e) => setCode(e.currentTarget.value.toUpperCase())} placeholder="Game code" maxLength={5} aria-label="Game code" autoCapitalize="characters" />
        <button>Join</button>
      </form>
    </main>
  );
}
