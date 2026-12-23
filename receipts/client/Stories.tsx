import { BASE } from './base.ts';
// The confession booth: one prompt at a time, so there is always something to write.
import { useMemo, useRef, useState } from 'preact/hooks';
import { DEFAULT_CATEGORIES, PROMPTS } from '../shared/prompts.ts';
import { MAX_STARS, MAX_STORIES, MAX_STORY_CHARS, type Story, type View } from '../shared/types.ts';
import { api, preparePhoto, type Room } from './lib.ts';
import { sfx } from './sound.ts';
import { stage } from './stage.tsx';

const emoji = (id: string) => DEFAULT_CATEGORIES.find((c) => c.id === id)?.emoji ?? '🧾';

const shuffled = <T,>(items: T[]) => items.map((v) => [Math.random(), v] as const).sort((a, b) => a[0] - b[0]).map(([, v]) => v);

export function Stories({ view, room, token }: { view: View; room: Room; token: string }) {
  const deck = useMemo(
    () => shuffled(Object.entries(PROMPTS).flatMap(([categoryId, list]) => list.map((prompt) => ({ categoryId, prompt })))),
    [],
  );
  const [at, setAt] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [text, setText] = useState('');
  /** undefined: unchanged · null: removed · string: new data URL */
  const [photo, setPhoto] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const booth = useRef<HTMLFormElement>(null);

  const stories = view.me!.stories;
  const total = view.players.find((p) => p.id === view.me!.id)!.storyCount;
  const usable = deck.filter((d) => view.categories.some((c) => c.id === d.categoryId));
  const card = usable[at % Math.max(1, usable.length)];
  const categoryId = chosen && view.categories.some((c) => c.id === chosen) ? chosen : (card?.categoryId ?? view.categories[0]!.id);
  const category = view.categories.find((c) => c.id === categoryId)!;
  const current = stories.find((s) => s.id === editing);
  const preview = photo === undefined ? current?.photo && `${BASE}/uploads/${current.photo}` : photo;
  const full = !editing && total >= MAX_STORIES;
  const stars = stories.filter((s) => s.starred).length;

  function reset() {
    setEditing(null);
    setChosen(null);
    setText('');
    setPhoto(undefined);
    setError('');
  }

  function shuffle() {
    sfx.flip();
    setChosen(null);
    setAt((n) => n + 1);
  }

  function edit(story: Story) {
    setEditing(story.id);
    setChosen(story.categoryId);
    setText(story.text);
    setPhoto(undefined);
    booth.current?.scrollIntoView({ behavior: 'smooth' });
  }

  async function submit(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/rooms/${view.code}/stories${editing ? `/${editing}` : ''}`, { token, body: { categoryId, text, photo } });
      if (!editing) {
        sfx.print();
        setTimeout(() => sfx.stamp(), 650);
        stage.burst('confetti');
        setSent((n) => n + 1);
        setAt((n) => n + 1);
      }
      reset();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  async function remove(story: Story) {
    if (!confirm('Shred this story?')) return;
    try {
      await api(`/rooms/${view.code}/stories/${story.id}`, { method: 'DELETE', token });
      if (editing === story.id) reset();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function choosePhoto(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      setPhoto(await preparePhoto(file));
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <section class="stack">
      <div class="meter">
        <b>{total}</b>
        <span>
          {total === 0 ? 'confessions yet. Start with one.'
            : total < 5 ? 'on file. More stories, better show.'
            : total < 12 ? 'on file. You’re a goldmine.'
            : 'on file. Seek help.'}
        </span>
        <div class="meter-bar"><div style={{ width: `${Math.min(100, (total / 10) * 100)}%` }} /></div>
      </div>

      <form class="booth" onSubmit={submit} ref={booth}>
        {!editing && card && (
          <div class="prompt-card" key={`${card.prompt}${sent}`}>
            <span class="prompt-emoji">{emoji(card.categoryId)}</span>
            <p>{card.prompt}</p>
            <button type="button" class="ghost" onClick={shuffle}>🔀 Different prompt</button>
          </div>
        )}
        <div class="panel stack">
          {editing && <h2>Edit story</h2>}
          <textarea
            value={text}
            onInput={(e) => setText(e.currentTarget.value)}
            placeholder="Spill it. Don't use your own name."
            maxLength={MAX_STORY_CHARS}
            rows={4}
            aria-label="Your story"
          />
          <div class="row">
            <label class="select">
              <span class="sr">Category</span>
              <select value={category.id} onChange={(e) => setChosen(e.currentTarget.value)}>
                {view.categories.map((c) => <option key={c.id} value={c.id}>{emoji(c.id)} {c.title}</option>)}
              </select>
            </label>
            <span class="muted grow right">{text.length}/{MAX_STORY_CHARS}</span>
          </div>

          <input ref={fileInput} type="file" accept="image/*" hidden onChange={choosePhoto} />
          {preview ? (
            <div class="preview">
              <img src={preview} alt="Your attachment" />
              <button type="button" onClick={() => setPhoto(null)}>Remove photo</button>
            </div>
          ) : (
            <button type="button" onClick={() => fileInput.current?.click()}>📸 Attach evidence</button>
          )}

          <button class="cta" disabled={busy || !text.trim() || full}>
            {busy ? 'Filing…' : editing ? 'Save changes' : full ? `${MAX_STORIES} is the limit` : '🤫 File it secretly'}
          </button>
          {editing && <button type="button" onClick={reset}>Cancel</button>}
          {error && <div class="error">{error}</div>}
        </div>
      </form>

      {view.me!.claimed && total > 0 && (
        <p class="panel muted">Your filed stories are hidden here, in case someone else picked your name. To read or change them, use the browser you wrote them in.</p>
      )}

      {stories.length > 0 && (
        <details class="panel" open={stories.length <= 3}>
          <summary>🗂️ My file ({stories.length})</summary>
          <p class="muted">Not everything fits in one show. Star up to {MAX_STARS} you most want in ({stars}/{MAX_STARS}).</p>
          <ul class="my-stories">
            {[...stories].reverse().map((s) => (
              <li key={s.id}>
                <button
                  class={s.starred ? 'star on' : 'star'}
                  aria-pressed={s.starred}
                  aria-label={s.starred ? 'Unstar' : 'Star this story'}
                  onClick={() => { sfx.select(); room.send({ type: 'star', storyId: s.id, starred: !s.starred }); }}
                >
                  ★
                </button>
                <div class="grow">
                  <small>{emoji(s.categoryId)} {view.categories.find((c) => c.id === s.categoryId)?.title}{s.photo && ' · 📸'}{s.played && ' · already aired'}</small>
                  <p>{s.text}</p>
                </div>
                <button class="icon" aria-label="Edit" onClick={() => edit(s)}>✏️</button>
                <button class="icon" aria-label="Delete" onClick={() => remove(s)}>🗑️</button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
