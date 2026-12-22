import { useRef, useState } from 'preact/hooks';
import { MAX_STORIES, MAX_STORY_CHARS, type Difficulty, type Story, type View } from '../shared/types.ts';
import { api, preparePhoto } from './lib.ts';

const DIFFICULTY: [Difficulty, string][] = [[1, 'Kinda obvious'], [2, 'Could be anyone'], [3, 'Never guessing it']];

/** Write, edit and delete your own secret stories. Nobody else can see them. */
export function Stories({ view, token }: { view: View; token: string }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState('');
  const [text, setText] = useState('');
  const [difficulty, setDifficulty] = useState<Difficulty>(2);
  /** undefined: unchanged · null: removed · string: new data URL */
  const [photo, setPhoto] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);

  const stories = view.me!.stories;
  const category = view.categories.find((c) => c.id === categoryId) ?? view.categories[0]!;
  const current = stories.find((s) => s.id === editing);
  const preview = photo === undefined ? current?.photo && `/uploads/${current.photo}` : photo;

  function reset() {
    setEditing(null);
    setText('');
    setPhoto(undefined);
    setError('');
  }

  function edit(story: Story) {
    setEditing(story.id);
    setCategoryId(story.categoryId);
    setText(story.text);
    setDifficulty(story.difficulty);
    setPhoto(undefined);
    form.current?.scrollIntoView({ behavior: 'smooth' });
  }

  async function submit(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/rooms/${view.code}/stories${editing ? `/${editing}` : ''}`, {
        token,
        body: { categoryId: category.id, text, difficulty, photo },
      });
      reset();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  async function remove(story: Story) {
    if (!confirm('Delete this story?')) return;
    try {
      await api(`/rooms/${view.code}/stories/${story.id}`, { method: 'DELETE', token });
      if (editing === story.id) reset();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function choosePhoto(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (!file) return;
    try {
      setPhoto(await preparePhoto(file));
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const full = !editing && stories.length >= MAX_STORIES;

  return (
    <section class="stack">
      <form class="card stack" onSubmit={submit} ref={form}>
        <h2>{editing ? 'Edit story' : 'Spill something'}</h2>
        <p class="muted">Stays secret until it comes up in the game. Even the host can't peek. Don't use your own name!</p>
        <div class="chips">
          {view.categories.map((c) => (
            <button type="button" key={c.id} class={c.id === category.id ? 'chip on' : 'chip'} onClick={() => setCategoryId(c.id)}>
              {c.title}
            </button>
          ))}
        </div>
        <textarea
          value={text}
          onInput={(e) => setText(e.currentTarget.value)}
          placeholder={category.prompt || 'What happened?'}
          maxLength={MAX_STORY_CHARS}
          rows={4}
          aria-label="Your story"
        />
        <div class="muted right">{text.length}/{MAX_STORY_CHARS}</div>

        <input ref={fileInput} type="file" accept="image/*" hidden onChange={choosePhoto} />
        {preview ? (
          <div class="preview">
            <img src={preview} alt="Your attachment" />
            <button type="button" onClick={() => setPhoto(null)}>Remove photo</button>
          </div>
        ) : (
          <button type="button" onClick={() => fileInput.current?.click()}>📷 Add a photo (optional)</button>
        )}

        <label class="muted">How hard is it to pin on you?</label>
        <div class="segmented">
          {DIFFICULTY.map(([value, label]) => (
            <button type="button" key={value} class={difficulty === value ? 'on' : ''} onClick={() => setDifficulty(value)}>{label}</button>
          ))}
        </div>

        <button class="primary" disabled={busy || !text.trim() || full}>
          {busy ? 'Saving…' : editing ? 'Save changes' : full ? "That's the limit" : '🤫 Submit secretly'}
        </button>
        {editing && <button type="button" onClick={reset}>Cancel</button>}
        {error && <div class="error">{error}</div>}
      </form>

      {stories.length > 0 && (
        <div class="stack">
          <h3>Your stories ({stories.length})</h3>
          {stories.map((s) => (
            <article class="card" key={s.id}>
              <div class="eyebrow">
                {view.categories.find((c) => c.id === s.categoryId)?.title}
                {s.played && ' · already played'}
              </div>
              <p>{s.text}</p>
              {s.photo && <img class="thumb" src={`/uploads/${s.photo}`} alt="" />}
              <div class="row">
                <button onClick={() => edit(s)}>Edit</button>
                <button onClick={() => remove(s)}>Delete</button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
