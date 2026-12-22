import { useEffect, useState } from 'preact/hooks';
import { parseBoard } from '../server/boardText.ts';
import { AVATAR_COLORS, AVATAR_FACES, type GameLength, type View } from '../shared/types.ts';
import { copyText, type Room } from './lib.ts';
import { Stories } from './Stories.tsx';
import { Avatar } from './ui.tsx';

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" onClick={async () => { if (await copyText(text)) { setDone(true); setTimeout(() => setDone(false), 1500); } }}>
      {done ? '✓ Copied' : label}
    </button>
  );
}

function Invite({ view }: { view: View }) {
  const link = `${location.origin}/p/${view.code}`;
  async function share() {
    if (navigator.share) await navigator.share({ title: 'Jeoparty', text: view.mode === 'story' ? 'Add your stories, then we play.' : 'Join my game!', url: link }).catch(() => {});
    else await copyText(link);
  }
  return (
    <section class="card stack center">
      <div class="eyebrow">Send this to your friends</div>
      <div class="code">{view.code}</div>
      <div class="muted break">{link}</div>
      <div class="row">
        <CopyButton text={link} label="Copy link" />
        {'share' in navigator && <button type="button" onClick={share}>Share…</button>}
        <a class="button" href={`/tv/${view.code}`} target="_blank" rel="noreferrer">📺 Big screen</a>
      </div>
    </section>
  );
}

function Players({ view, room }: { view: View; room: Room }) {
  return (
    <section class="card">
      <h3>Who's in ({view.players.length})</h3>
      <ul class="roster">
        {view.players.map((p) => (
          <li key={p.id}>
            <Avatar player={p} size={34} />
            <span class="name">
              {p.name}
              {p.isHost && <small> host</small>}
              {p.id === view.me?.id && <small> you</small>}
            </span>
            {view.mode === 'story' && <span class={p.storyCount ? 'good' : 'muted'}>{p.storyCount ? `${p.storyCount} 🤫` : 'nothing yet'}</span>}
            <span class={p.online ? 'dot on' : 'dot'} title={p.online ? 'Online' : 'Away'} />
            {view.me?.isHost && p.id !== view.me.id && (
              <button class="tiny" aria-label={`Remove ${p.name}`} onClick={() => confirm(`Remove ${p.name}? Their stories go too.`) && room.send({ type: 'kick', playerId: p.id })}>✕</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Look({ view, room }: { view: View; room: Room }) {
  const me = view.players.find((p) => p.id === view.me!.id)!;
  return (
    <details class="card">
      <summary><Avatar player={me} size={28} /> Change your look</summary>
      <div class="swatches">
        {AVATAR_COLORS.map((c, i) => (
          <button key={c} class={me.color === i ? 'on' : ''} style={{ background: c }} aria-label={`Colour ${i + 1}`} onClick={() => room.send({ type: 'profile', color: i, face: me.face })} />
        ))}
      </div>
      <div class="swatches">
        {AVATAR_FACES.map((f, i) => (
          <button key={f} class={me.face === i ? 'on' : ''} onClick={() => room.send({ type: 'profile', color: me.color, face: i })}>{f}</button>
        ))}
      </div>
    </details>
  );
}

function HostSetup({ view, room }: { view: View; room: Room }) {
  const [newCategory, setNewCategory] = useState('');
  const { settings } = view;
  const set = (next: Partial<typeof settings>) => room.send({ type: 'settings', settings: next });
  const story = view.mode === 'story';

  return (
    <details class="card">
      <summary>⚙️ Game settings</summary>
      <div class="stack">
        {story && (
          <>
            <label>Length</label>
            <div class="segmented">
              {([['quick', 'Quick · 12'], ['standard', 'Standard · 25'], ['full', 'Marathon · 50']] as [GameLength, string][]).map(([v, l]) => (
                <button key={v} class={settings.length === v ? 'on' : ''} onClick={() => set({ length: v })}>{l}</button>
              ))}
            </div>
            <label>Seconds to guess</label>
            <div class="segmented">
              {[20, 30, 45, 60].map((s) => <button key={s} class={settings.answerSeconds === s ? 'on' : ''} onClick={() => set({ answerSeconds: s })}>{s}</button>)}
            </div>
          </>
        )}
        <label class="check">
          <input type="checkbox" checked={settings.doubles} onChange={(e) => set({ doubles: e.currentTarget.checked })} />
          {story ? 'Hidden Double Trouble tiles (worth 2×)' : 'Daily Doubles (marked with * on your board)'}
        </label>
        {story && (
          <>
            <label>Categories</label>
            <div class="chips">
              {view.categories.map((c) => (
                <button key={c.id} class="chip on" aria-label={`Remove category ${c.title}`} onClick={() => room.send({ type: 'categories', categories: view.categories.filter((o) => o.id !== c.id) })}>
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
              <input value={newCategory} onInput={(e) => setNewCategory(e.currentTarget.value)} placeholder="Add your own category" maxLength={40} />
              <button>Add</button>
            </form>
          </>
        )}
      </div>
    </details>
  );
}

function BoardEditor({ view, room }: { view: View; room: Room }) {
  const [text, setText] = useState(view.boardText ?? '');
  const [saved, setSaved] = useState(true);
  // Save shortly after typing stops.
  useEffect(() => {
    if (saved) return;
    const t = setTimeout(() => { room.send({ type: 'boardText', text }); setSaved(true); }, 800);
    return () => clearTimeout(t);
  }, [text, saved]);
  const parsed = parseBoard(text);
  const save = () => { if (!saved) { room.send({ type: 'boardText', text }); setSaved(true); } };
  return (
    <section class="card stack">
      <h3>Your board</h3>
      <p class="muted">
        <code># Category</code>, then one <code>200 | clue | answer</code> per line. Put <code>*</code> before a value for a Daily Double,
        <code>=== </code> starts a second round, and <code># FINAL: name</code> adds a final.
      </p>
      <textarea class="mono" rows={16} value={text} onInput={(e) => { setText(e.currentTarget.value); setSaved(false); }} aria-label="Board" spellcheck={false} onBlur={save} />
      {'error' in parsed && <div class="error">{parsed.error}</div>}
      <div class="muted right">{saved ? 'Saved' : 'Typing…'}</div>
    </section>
  );
}

export function Lobby({ view, room, token }: { view: View; room: Room; token: string }) {
  const host = view.me!.isHost;
  const story = view.mode === 'story';
  const enough = story
    ? view.players.length >= 3 && view.storyTotal >= 3
    : view.players.length >= 2;
  const personal = `${location.origin}/p/${view.code}#key=${token}`;

  return (
    <div class="stack">
      <Invite view={view} />
      {story && <Stories view={view} token={token} />}
      {view.mode === 'classic' && host && <BoardEditor view={view} room={room} />}
      <Players view={view} room={room} />
      <Look view={view} room={room} />
      <details class="card">
        <summary>📱 Switch devices</summary>
        <p class="muted">This private link logs you in as you on another phone or laptop. Don't share it: it shows your secret stories.</p>
        <CopyButton text={personal} label="Copy my personal link" />
      </details>
      {host && <HostSetup view={view} room={room} />}
      {host ? (
        <button class="primary big" disabled={!enough} onClick={() => room.send({ type: 'start' })}>
          {enough ? `Start the game${story ? ` (${view.storyTotal} stories)` : ''}` : story ? 'Need 3 players and 3 stories' : 'Waiting for contestants'}
        </button>
      ) : (
        <p class="center muted">{story ? 'Add stories any time. The host starts the game when everyone’s ready.' : 'Waiting for the host to start…'}</p>
      )}
    </div>
  );
}
