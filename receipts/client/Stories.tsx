import { BASE } from './base.ts';
// The confession booth: one prompt at a time, so there is always something to write.
import { useMemo, useRef, useState } from 'preact/hooks';
import { DEFAULT_CATEGORIES, DIGS, OPENERS, PROMPTS, STYLED, type PromptStyle } from '../shared/prompts.ts';
import { MAX_BLANK_CHARS, MAX_STARS, MAX_STORIES, MAX_STORY_CHARS, REDACTED, type Story, type View } from '../shared/types.ts';
import { api, preparePhoto, type Room } from './lib.ts';
import { sfx } from './sound.ts';
import { stage } from './stage.tsx';

const emoji = (id: string) => DEFAULT_CATEGORIES.find((c) => c.id === id)?.emoji ?? '🧾';

const shuffled = <T,>(items: T[]) => items.map((v) => [Math.random(), v] as const).sort((a, b) => a[0] - b[0]).map(([, v]) => v);

/** How much of a story is there: one point for each thing a good one has, and one for length. */
function depth(text: string) {
  if (text.trim().length < 12) return { score: 0, ask: null };
  const missing = DIGS.filter((d) => !d.has.test(text));
  return { score: DIGS.length - missing.length + (text.trim().length > 70 ? 1 : 0), ask: missing };
}

/** Reads over their shoulder and asks for the part they left out. */
function Dig({ text }: { text: string }) {
  const [turn, setTurn] = useState(0);
  const { score, ask } = depth(text);
  if (!ask) return null;
  const most = DIGS.length + 1;
  const next = ask.length ? ask[turn % ask.length]! : null;
  const question = next && next.ask[Math.floor(turn / ask.length) % next.ask.length];
  return (
    <div class="dig">
      <span class="dig-heat" aria-label={`${score} out of ${most}`}>{Array.from({ length: most }, (_, i) => <i key={i} class={i < score ? 'on' : ''}>🌶️</i>)}</span>
      <p>{!question || score >= most - 1 ? 'Oh, that’s good. File it before you lose your nerve.' : question}</p>
      {question && score < most - 1 && <button type="button" class="tiny" onClick={() => { sfx.flip(); setTurn((n) => n + 1); }}>Ask me something else</button>}
    </div>
  );
}

interface Card { categoryId: string; prompt: string; tier: number; style?: PromptStyle }

/** Long enough for a sentence that can be read at speed. */
const QUICK_CHARS = 110;

export function Stories({ view, room, token }: { view: View; room: Room; token: string }) {
  const deck = useMemo(
    // Easy ones first, then a mix that leans further in the more they have shared.
    () => {
      const tiers: Card[][] = [0, 1, 2].map((tier) => shuffled(Object.entries(PROMPTS).flatMap(([categoryId, levels]) => levels[tier]!.map((prompt) => ({ categoryId, prompt, tier })))));
      // These ask a normal question, but the answer needs a gap for the room to guess.
      const blanks = [1, 1, 1, 2, 2, 2].flatMap((tier) => tiers[tier]!.splice(0, 1)).map((c): Card => ({ ...c, style: 'blank' }));
      const told = view.players.find((p) => p.id === view.me!.id)!.storyCount;
      const order = told ? [1, 2] : [0, 0, 1, 1, 2];
      const deck: Card[] = [];
      for (let i = 0; tiers.some((t) => t.length); i++) {
        const want = order[i] ?? [2, 1, 2, 0][(i - order.length) % 4]!;
        const from = [want, 2, 1, 0].find((t) => tiers[t]!.length)!;
        deck.push(tiers[from]!.pop()!);
      }
      // Every third card asks in a different way, and the big one comes once they've warmed up.
      const styled = { blank: blanks, ...Object.fromEntries(Object.entries(STYLED).map(([style, list]) => [style, shuffled(list.map((c): Card => ({ ...c, tier: 1, style: style as PromptStyle })))])) } as Record<PromptStyle, Card[]>;
      const turns = shuffled<PromptStyle>(['blank', 'photo', 'quick']);
      for (let i = 2, n = 0; styled.blank.length + styled.photo.length + styled.quick.length; i += 3, n++) {
        const next = [turns[n % 3]!, ...turns].map((t) => styled[t]).find((l) => l.length)!;
        deck.splice(i, 0, next.pop()!);
      }
      styled.last.forEach((c, i) => deck.splice((told >= 4 ? 1 : 5) + i * 9, 0, c));
      return deck;
    },
    [],
  );
  const [at, setAt] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [text, setText] = useState('');
  /** undefined: unchanged · null: removed · string: new data URL */
  const [photo, setPhoto] = useState<string | null | undefined>(undefined);
  /** First and last word to black out. */
  const [ink, setInk] = useState<[number, number] | null>(null);
  /** Writing whatever they like, with no prompt. */
  const [free, setFree] = useState(false);
  /** Fill in the blank, second step: the answer is written, now which part is hidden? */
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const booth = useRef<HTMLFormElement>(null);

  const stories = view.me!.stories;
  const total = view.players.find((p) => p.id === view.me!.id)!.storyCount;
  const usable = deck.filter((d) => view.categories.some((c) => c.id === d.categoryId));
  const card = free ? undefined : usable[at % Math.max(1, usable.length)];
  const style = editing ? undefined : card?.style;
  const wild = view.categories.find((c) => c.id === 'wild')?.id;
  const categoryId = chosen && view.categories.some((c) => c.id === chosen) ? chosen : (card?.categoryId ?? wild ?? view.categories[0]!.id);
  const category = view.categories.find((c) => c.id === categoryId)!;
  const current = stories.find((s) => s.id === editing);
  const preview = photo === undefined ? current?.photo && `${BASE}/uploads/${current.photo}` : photo;
  const picking = style === 'blank' && choosing;
  const full = !editing && total >= MAX_STORIES;
  const words = [...text.matchAll(/\S+/g)].map((m) => ({ word: m[0], from: m.index!, to: m.index! + m[0].length }));
  // Leaves the full stop out of the ink.
  const blank = ink && words[ink[1]] ? text.slice(words[ink[0]]!.from, words[ink[1]]!.to).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') : null;
  function tapWord(i: number) {
    sfx.select();
    // Tapping next to the ink spreads it; tapping it again wipes it.
    const next: [number, number] = ink && i === ink[1] + 1 ? [ink[0], i] : ink && i === ink[0] - 1 ? [i, ink[1]] : [i, i];
    if (ink && i >= ink[0] && i <= ink[1]) return setInk(null);
    const length = words[next[1]]!.to - words[next[0]]!.from;
    setInk(length <= MAX_BLANK_CHARS && next[1] - next[0] < words.length - 1 ? next : [i, i]);
  }
  const stars = stories.filter((s) => s.starred).length;

  function reset() {
    setEditing(null);
    setChosen(null);
    setText('');
    setPhoto(undefined);
    setInk(null);
    setFree(false);
    setChoosing(false);
    setError('');
  }

  function shuffle() {
    sfx.flip();
    setChosen(null);
    setChoosing(false);
    setAt((n) => n + 1);
  }

  function edit(story: Story) {
    setFree(false);
    setEditing(story.id);
    setChosen(story.categoryId);
    setText(story.text);
    setPhoto(undefined);
    const start = story.blank ? story.text.indexOf(story.blank) : -1;
    const all = [...story.text.matchAll(/\S+/g)];
    const first = all.findIndex((m) => m.index! + m[0].length > start);
    const last = all.findIndex((m) => m.index! + m[0].length >= start + (story.blank?.length ?? 0));
    setInk(start < 0 ? null : [first, last < 0 ? first : last]);
    booth.current?.scrollIntoView({ behavior: 'smooth' });
  }

  async function submit(e: Event) {
    e.preventDefault();
    if (style === 'blank' && !choosing) {
      sfx.flip();
      setError('');
      if (words.length < 2) return setError('Write a bit more, so there’s something left to read around the blank.');
      setChoosing(true);
      booth.current?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api(`/rooms/${view.code}/stories${editing ? `/${editing}` : ''}`, { token, 
        // The one they were working up to is the one that should make the show.
        body: { categoryId, text, photo, blank, ...(style === 'last' ? { starred: true } : {}) } });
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
        {!editing && card && !picking && (
          <div class="prompt-card" key={`${card.prompt}${sent}`}>
            <span class="prompt-emoji">{emoji(card.categoryId)}</span>
            {card.tier === 2 && <small class="deep">Deep end</small>}
            <p>{card.prompt}</p>
            {style === 'blank' && <small>⬛ Fill in the blank: write your answer, then choose which word to hide. The room has to guess it.</small>}
            {style === 'photo' && <small>No faces, no names, no nudes.</small>}
            <div class="row center">
              <button type="button" class="ghost" onClick={shuffle}>🔀 New prompt</button>
              <button type="button" class="ghost" onClick={() => { sfx.flip(); setChosen(null); setFree(true); }}>🃏 Write anything</button>
            </div>
          </div>
        )}
        {!editing && free && (
          <div class="prompt-card" key="wild">
            <span class="prompt-emoji">🃏</span>
            <p>Wild card. Anything goes.</p>
            <button type="button" class="ghost" onClick={() => { sfx.flip(); setChosen(null); setFree(false); }}>← Back to the prompts</button>
          </div>
        )}
        {picking && (
          <div class="panel stack choose-blank">
            <h2>Choose which word is the blank</h2>
            <p>Tap it. For a phrase, tap the words next to it too.</p>
            <div class="blank-words">{words.map((w, i) => {
              const on = !!ink && i >= ink[0] && i <= ink[1];
              return <button type="button" key={i} class={on ? 'on' : ''} aria-pressed={on} onClick={() => tapWord(i)}>{w.word}</button>;
            })}</div>
            {blank && <p class="blank-preview">The room sees: <b>{text.split(blank).join(REDACTED)}</b></p>}
            <button class="cta" disabled={busy || !blank || full}>{busy ? 'Filing…' : full ? `${MAX_STORIES} is the limit` : blank ? '🤫 File it secretly' : '👆 Tap a word first'}</button>
            <button type="button" onClick={() => { sfx.flip(); setChoosing(false); }}>← Change my answer</button>
            {error && <div class="error">{error}</div>}
          </div>
        )}
        {!picking && <div class="panel stack">
          {editing && <h2>Edit story</h2>}
          <textarea
            ref={box}
            value={text}
            onInput={(e) => { setText(e.currentTarget.value); setInk(null); }}
            placeholder={style === 'photo' ? 'What are we looking at?' : style === 'quick' ? 'Just the one.' : style === 'blank' ? 'Write your whole answer. You choose the blank next.' : "Spill it. Nobody sees this until the show, and even then they have to guess it's you."}
            maxLength={style === 'quick' ? QUICK_CHARS : MAX_STORY_CHARS}
            rows={style === 'quick' ? 2 : 4}
            aria-label="Your story"
          />
          {!text && !editing && !style && (
            <div class="openers">{OPENERS.map((o) => <button type="button" class="tiny" key={o} onClick={() => { sfx.select(); setText(o); box.current?.focus(); }}>{o.trim()}…</button>)}</div>
          )}
          {(!style || style === 'last') && <Dig text={text} />}
          <div class="row">
            <label class="select">
              <span class="sr">Category</span>
              <select value={category.id} onChange={(e) => setChosen(e.currentTarget.value)}>
                {view.categories.map((c) => <option key={c.id} value={c.id}>{emoji(c.id)} {c.title}</option>)}
              </select>
            </label>
            <span class="muted grow right">{text.length}/{style === 'quick' ? QUICK_CHARS : MAX_STORY_CHARS}</span>
          </div>

          {words.length > 2 && style !== 'blank' && (
            <div class="ink">
              <small>⬛ <b>Black out a word?</b> Optional. Tap the best word or phrase, and everyone else has to guess it.</small>
              <p>{words.map((w, i) => <button type="button" key={i} class={ink && i >= ink[0] && i <= ink[1] ? 'word on' : 'word'} aria-pressed={!!ink && i >= ink[0] && i <= ink[1]} onClick={() => tapWord(i)}>{w.word}</button>)}</p>
            </div>
          )}

          <input ref={fileInput} type="file" accept="image/*" hidden onChange={choosePhoto} />
          {preview ? (
            <div class="preview">
              <img src={preview} alt="Your attachment" />
              <button type="button" onClick={() => setPhoto(null)}>Remove photo</button>
            </div>
          ) : (
            <button type="button" class={style === 'photo' ? 'cta' : ''} onClick={() => fileInput.current?.click()}>📸 {style === 'photo' ? 'Add the photo' : 'Attach evidence'}</button>
          )}

          <button class="cta" disabled={busy || !text.trim() || full}>
            {busy ? 'Filing…' : editing ? 'Save changes' : full ? `${MAX_STORIES} is the limit` : style === 'blank' ? 'Next: choose the blank →' : '🤫 File it secretly'}
          </button>
          {editing && <button type="button" onClick={reset}>Cancel</button>}
          {error && <div class="error">{error}</div>}
        </div>}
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
                  <small>{emoji(s.categoryId)} {view.categories.find((c) => c.id === s.categoryId)?.title}{s.photo && ' · 📸'}{s.blank && ' · ⬛'}{s.played && ' · already aired'}</small>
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
