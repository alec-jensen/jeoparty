import { useState } from 'preact/hooks';
import {
  AVATAR_COLORS, AVATAR_FACES, MAX_PLAYERS, MIN_PLAYERS, MIN_STORIES,
  type ActKind, type Minutes, type Pace, type View,
} from '../shared/types.ts';
import { copyText, type Room } from './lib.ts';
import { sfx } from './sound.ts';
import { useScene } from './stage.tsx';
import { Stories } from './Stories.tsx';
import { Avatar, Wordmark } from './ui.tsx';
import { BoardEditor, TeamSetup } from './Classic.tsx';
import { playableBoard } from '../shared/boardDoc.ts';

export const ACT_NAMES: Record<ActKind, string> = { board: '🎯 The Board', speed: '⚡ Speed Trial', match: '📌 The Pin-Up', final: '⚖️ The Verdict' };

function CopyButton({ text, label, cta }: { text: string; label: string; cta?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" class={cta ? 'cta' : ''} onClick={async () => { if (await copyText(text)) { sfx.select(); setDone(true); setTimeout(() => setDone(false), 1500); } }}>
      {done ? '✓ Copied' : label}
    </button>
  );
}

function Invite({ view }: { view: View }) {
  const link = `${location.origin}/p/${view.code}`;
  async function share() {
    if (navigator.share) await navigator.share({ title: 'Jeoparty', text: 'Join my game!', url: link }).catch(() => {});
    else await copyText(link);
  }
  return (
    <section class="panel stack center">
      <div class="eyebrow">Send this to your friends</div>
      <div class="code">{[...view.code].map((c, i) => <span key={i} style={{ '--i': i }}>{c}</span>)}</div>
      <div class="muted break">{link}</div>
      <div class="row">
        <CopyButton text={link} label="Copy link" />
        {'share' in navigator && <button type="button" onClick={share}>Share…</button>}
        <a class="button" href={`/tv/${view.code}`} target="_blank" rel="noreferrer">📺 Big screen</a>
      </div>
    </section>
  );
}

function Cast({ view, room }: { view: View; room: Room }) {
  return (
    <section class="panel">
      <h3>{view.mode === 'classic' ? 'Players' : 'The suspects'} <small class="muted">{view.players.length}/{MAX_PLAYERS}{view.mode === 'receipts' && ` · ${view.storyTotal} stories filed`}</small></h3>
      <ul class="cast">
        {view.players.map((p) => (
          <li key={p.id} class={p.online ? '' : 'offline'}>
            <Avatar player={p} size={48} />
            <b>{p.name}</b>
            {view.mode === 'receipts'
              ? <small class={p.storyCount ? 'good' : 'muted'}>{p.storyCount ? `${p.storyCount} filed` : 'nothing yet'}</small>
              : <small class="muted">{p.isHost ? 'quizmaster' : 'contestant'}</small>}
            {p.id === view.me?.id && <span class="you">YOU</span>}
            {view.me?.isHost && p.id !== view.me.id && (
              <button class="remove" aria-label={`Remove ${p.name}`} onClick={() => confirm(`Remove ${p.name}? Their stories go too.`) && room.send({ type: 'kick', playerId: p.id })}>✕</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Look({ view, room }: { view: View; room: Room }) {
  const me = view.players.find((p) => p.id === view.me!.id)!;
  const taken = new Set(view.players.filter((p) => p.id !== me.id).map((p) => p.face));
  return (
    <details class="panel">
      <summary><Avatar player={me} size={30} /> Change your look</summary>
      <div class="swatches">
        {AVATAR_COLORS.map((c, i) => (
          <button key={c} class={me.color === i ? 'on' : ''} style={{ background: c }} aria-label={`Colour ${i + 1}`} onClick={() => room.send({ type: 'profile', color: i, face: me.face })} />
        ))}
      </div>
      <div class="swatches">
        {AVATAR_FACES.map((f, i) => (
          <button key={f} class={me.face === i ? 'on' : ''} disabled={taken.has(i)} onClick={() => room.send({ type: 'profile', color: me.color, face: i })}>{f}</button>
        ))}
      </div>
    </details>
  );
}

function RunningOrder({ view }: { view: View }) {
  const plan = view.plan;
  if (!plan) return <p class="muted">The running order appears once there are a few stories.</p>;
  const [low, high] = plan.perPlayer;
  return (
    <div class="stack">
      <ol class="running-order">
        {plan.acts.map((a, i) => (
          <li key={i} style={{ '--i': i }}><span>{ACT_NAMES[a.kind]}</span><b>{a.stories}</b></li>
        ))}
      </ol>
      <p class="muted">
        About {plan.minutes} minutes. {plan.used} of {plan.total} stories air
        {plan.used < plan.total ? `; the other ${plan.total - plan.used} wait for a rematch` : ''}.{' '}
        Each writer gets {low === high ? low : `${low} to ${high}`} in.
      </p>
    </div>
  );
}

function HostSetup({ view, room }: { view: View; room: Room }) {
  const [newCategory, setNewCategory] = useState('');
  const { settings } = view;
  const set = (next: Partial<typeof settings>) => { sfx.select(); room.send({ type: 'settings', settings: next }); };

  return (
    <section class="panel stack">
      <h3>🎬 Your show</h3>
      <div class="segmented" role="group" aria-label="Show length">
        {([20, 40, 60, 90] as Minutes[]).map((m) => (
          <button key={m} class={settings.minutes === m ? 'on' : ''} aria-pressed={settings.minutes === m} onClick={() => set({ minutes: m })}>
            <b>{m}</b> min
          </button>
        ))}
      </div>
      <RunningOrder view={view} />
      <details>
        <summary>More settings</summary>
        <div class="stack">
          <label>Guessing pace</label>
          <div class="segmented">
            {([['chill', '🐢 Chill'], ['normal', '🚶 Normal'], ['fast', '🐇 Fast']] as [Pace, string][]).map(([v, l]) => (
              <button key={v} class={settings.pace === v ? 'on' : ''} onClick={() => set({ pace: v })}>{l}</button>
            ))}
          </div>
          <label class="check">
            <input type="checkbox" checked={settings.doubles} onChange={(e) => set({ doubles: e.currentTarget.checked })} />
            Hidden Double Trouble tiles (worth 2×)
          </label>
          <label>Categories</label>
          <div class="chips">
            {view.categories.map((c) => (
              <button key={c.id} class="chip" aria-label={`Remove category ${c.title}`} onClick={() => room.send({ type: 'categories', categories: view.categories.filter((o) => o.id !== c.id) })}>
                {c.title} ✕
              </button>
            ))}
          </div>
          <form class="row" onSubmit={(e) => {
            e.preventDefault();
            if (!newCategory.trim()) return;
            room.send({ type: 'categories', categories: [...view.categories, { title: newCategory }] });
            setNewCategory('');
          }}>
            <input value={newCategory} onInput={(e) => setNewCategory(e.currentTarget.value)} placeholder="Add your own category" maxLength={32} />
            <button>Add</button>
          </form>
        </div>
      </details>
    </section>
  );
}

export function Lobby({ view, room, token }: { view: View; room: Room; token: string }) {
  useScene({ kind: 'ambient', mood: 'lobby' });
  const host = view.me!.isHost;
  const classic = view.mode === 'classic';
  const enough = classic
    ? view.players.length >= Math.max(2, view.settings.teams + 1) && !!view.editor && playableBoard(view.editor).rounds.length > 0
    : view.players.length >= MIN_PLAYERS && view.storyTotal >= MIN_STORIES;
  const personal = `${location.origin}/p/${view.code}#key=${token}`;

  return (
    <div class="stack">
      <Wordmark />
      {host ? (
        <div class="segmented modes" role="group" aria-label="Game mode">
          <button class={classic ? 'on' : ''} aria-pressed={classic} onClick={() => room.send({ type: 'mode', mode: 'classic' })}>🎯 Classic</button>
          <button class={classic ? '' : 'on'} aria-pressed={!classic} onClick={() => room.send({ type: 'mode', mode: 'receipts' })}>🧾 Receipts</button>
        </div>
      ) : <div class="eyebrow center">{classic ? 'Classic Jeoparty' : 'Receipts mode'}</div>}
      <Invite view={view} />
      {!classic && <Stories view={view} room={room} token={token} />}
      {classic && host && <BoardEditor view={view} room={room} />}
      {classic && host && <TeamSetup view={view} room={room} />}
      <Cast view={view} room={room} />
      {!classic && host && <HostSetup view={view} room={room} />}
      {classic && host && (
        <label class="panel check">
          <input type="checkbox" checked={view.settings.doubles} onChange={(e) => room.send({ type: 'settings', settings: { doubles: e.currentTarget.checked } })} />
          Daily Doubles
        </label>
      )}
      <Look view={view} room={room} />
      <details class="panel">
        <summary>📱 Switch devices</summary>
        <p class="muted">This private link logs you in as you on another phone or laptop. Don't share it: it shows your secret stories.</p>
        <CopyButton text={personal} label="Copy my personal link" />
      </details>
      {host ? (
        <button class="cta huge" disabled={!enough} onClick={() => room.send({ type: 'start' })}>
          {enough ? '▶ Start the show'
            : classic ? `Need ${Math.max(1, view.settings.teams)} contestant${view.settings.teams > 1 ? 's' : ''} and a clue` : `Need ${MIN_PLAYERS} players and ${MIN_STORIES} stories`}
        </button>
      ) : (
        <p class="center muted">{classic ? 'Hang tight. The host starts the game when the board is ready.' : 'Add stories any time. The host starts the show when everyone’s ready.'}</p>
      )}
    </div>
  );
}
