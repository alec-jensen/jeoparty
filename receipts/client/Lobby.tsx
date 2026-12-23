import { BASE } from './base.ts';
import { useState } from 'preact/hooks';
import {
  AVATAR_COLORS, MIN_PLAYERS, MIN_STORIES,
  type ActKind, type Minutes, type Pace, type View,
} from '../shared/types.ts';
import { ALIENS, alienPicture } from '../shared/aliens.ts';
import { copyText, joinLink, type Room } from './lib.ts';
import { sfx } from './sound.ts';
import { useScene } from './stage.tsx';
import { Stories } from './Stories.tsx';
import { Avatar, Wordmark } from './ui.tsx';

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
  const link = joinLink(view.code, view.origin);
  async function share() {
    if (navigator.share) await navigator.share({ title: 'Receipts', text: 'Add your stories, then we play.', url: link }).catch(() => {});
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
        <a class="button" href={`${BASE}/tv/${view.code}`} target="_blank" rel="noreferrer">📺 Big screen</a>
      </div>
    </section>
  );
}

function Cast({ view, room }: { view: View; room: Room }) {
  return (
    <section class="panel">
      <h3>The suspects <small class="muted">{view.players.filter((p) => p.done).length} of {view.players.length} done · {view.storyTotal} stories filed</small></h3>
      <ul class="cast">
        {view.players.map((p) => (
          <li key={p.id} class={p.online ? '' : 'offline'}>
            <Avatar player={p} size={48} />
            <b>{p.name}</b>
            <small class={p.done ? 'good' : 'muted'}>{p.done ? `✓ Done · ${p.storyCount}` : p.storyCount ? `${p.storyCount} so far` : 'Nothing yet'}</small>
            {p.id === view.me?.id && <span class="you">YOU</span>}
            {view.me?.isHost && !view.open && p.id !== view.me.id && (
              <button class="remove" aria-label={`Remove ${p.name}`} onClick={() => confirm(`Remove ${p.name}? Their stories go too.`) && room.send({ type: 'kick', playerId: p.id })}>✕</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Lets the host see who is still writing. Stories can still be added afterwards. */
function DoneToggle({ view, room }: { view: View; room: Room }) {
  const me = view.players.find((p) => p.id === view.me!.id)!;
  if (!me.storyCount) return null;
  return me.done ? (
    <div class="panel row">
      <span class="grow"><b class="good">✓ You're done.</b> You can still add or change stories until the show starts.</span>
      <button type="button" onClick={() => room.send({ type: 'done', done: false })}>Not done yet</button>
    </div>
  ) : (
    <button type="button" class="cta" onClick={() => { sfx.stamp(); room.send({ type: 'done', done: true }); }}>✓ I'm done adding stories</button>
  );
}

function Look({ view, room }: { view: View; room: Room }) {
  const me = view.players.find((p) => p.id === view.me!.id)!;
  const taken = new Set(view.players.filter((p) => p.id !== me.id).map((p) => p.face));
  return (
    <details class="panel">
      <summary><Avatar player={me} size={38} /> Change your alien</summary>
      <div class="swatches">
        {AVATAR_COLORS.map((c, i) => (
          <button key={c} class={me.color === i ? 'on' : ''} style={{ background: c }} aria-label={`Colour ${i + 1}`} onClick={() => room.send({ type: 'profile', color: i, face: me.face })} />
        ))}
      </div>
      <div class="swatches">
        {ALIENS.map((a, i) => (
          <button key={a.name} class={me.face === i ? 'alien on' : 'alien'} disabled={taken.has(i)} aria-label={a.name} title={a.name} onClick={() => room.send({ type: 'profile', color: me.color, face: i })}><img src={alienPicture(i, me.color)} alt="" loading="lazy" /></button>
        ))}
      </div>
    </details>
  );
}

function RunningOrder({ view }: { view: View }) {
  const plan = view.plan;
  if (!plan) return <p class="muted">The running order appears once there are a few stories.</p>;
  const [low, high] = plan.perPlayer;
  const short = plan.fills[view.settings.minutes] - plan.total;
  return (
    <div class="stack">
      <ol class="running-order">
        {plan.acts.map((a, i) => (
          <li key={i} style={{ '--i': i }}><span>{ACT_NAMES[a.kind]}</span><b>{a.stories}</b></li>
        ))}
      </ol>
      <p class="muted">
        {short > 0
          ? <><b>You have enough for about {plan.minutes} minutes.</b> {short} more {short === 1 ? 'story' : 'stories'} would fill {view.settings.minutes}. </>
          : <>About {plan.minutes} minutes. </>}
        {plan.used} of {plan.total} stories air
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
            {view.plan && <small>{view.plan.fills[m] <= view.plan.total ? '✓ filled' : `${view.plan.fills[m]} stories`}</small>}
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
  const here = view.players.filter((p) => p.online).length;
  const enough = view.players.length >= MIN_PLAYERS && view.storyTotal >= MIN_STORIES;
  const personal = `${joinLink(view.code, view.origin)}#key=${token}`;

  return (
    <div class="stack">
      <Wordmark />
      <Invite view={view} />
      <Stories view={view} room={room} token={token} />
      <DoneToggle view={view} room={room} />
      <Cast view={view} room={room} />
      {host && !view.open && <HostSetup view={view} room={room} />}
      <Look view={view} room={room} />
      {!view.me!.claimed && <details class="panel">
        <summary>📱 Switch devices</summary>
        <p class="muted">This private link logs you in as you on another phone or laptop. Don't share it: it shows your secret stories.</p>
        <CopyButton text={personal} label="Copy my personal link" />
      </details>}
      {host ? (
        view.open ? (
          <>
            <p class="center">The lobby is open. {here} of {view.players.length} {here === 1 ? 'is' : 'are'} here.</p>
            <button class="cta huge" disabled={!enough} onClick={() => room.send({ type: 'start' })}>
              {enough ? '▶ Start the show' : `Need ${MIN_PLAYERS} players and ${MIN_STORIES} stories`}
            </button>
            <button type="button" onClick={() => room.send({ type: 'open', open: false })}>Close the lobby again</button>
          </>
        ) : (
          <>
            <p class="center muted">Friends can only add stories for now. Open the lobby on game night to let them in.</p>
            <button class="cta huge" onClick={() => { sfx.select(); room.send({ type: 'open', open: true }); }}>🚪 Open the lobby</button>
          </>
        )
      ) : view.open ? (
        <p class="banner lime">You're in! The show starts when the host says so.</p>
      ) : (
        <p class="center muted">The game isn't open yet. Add your stories now, and come back to this page on game night.</p>
      )}
    </div>
  );
}
