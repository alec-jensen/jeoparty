import { BASE } from './base.ts';
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ALIENS, alienPicture } from '../shared/aliens.ts';
import { AVATAR_COLORS, buildUp, type Award, type PublicPlayer, type RecapItem, type Result, type View } from '../shared/types.ts';
import { useCountdown, type Reaction } from './lib.ts';
import { audio, sfx } from './sound.ts';
import { setting3d, stage } from './stage.tsx';

export const pts = (n: number) => n.toLocaleString('en-US');
export const signed = (n: number) => `${n > 0 ? '+' : ''}${pts(n)}`;
export const byId = (view: View, id: string | null | undefined) => view.players.find((p) => p.id === id);
/** How many people a question is waiting on, counting those who answered and then left. */
export const taking = (view: View, done: string[]) => view.players.filter((p) => p.online || done.includes(p.id)).length;
export const ranked = (view: View) => [...view.players].sort((a, b) => b.score - a.score);

export function Avatar({ player, size = 40 }: { player: Pick<PublicPlayer, 'color' | 'face'>; size?: number | string }) {
  return (
    <span class="avatar" data-face={player.face} data-color={player.color} style={{ '--c': AVATAR_COLORS[player.color], '--s': typeof size === 'number' ? `${size}px` : size }}>
      <img src={alienPicture(player.face, player.color)} alt={ALIENS[player.face]?.name ?? ''} draggable={false} />
    </span>
  );
}

export function Wordmark({ big }: { big?: boolean }) {
  return (
    <div class={big ? 'wordmark big' : 'wordmark'} aria-label="Jeoparty Receipts">
      <small aria-hidden="true">JEOPARTY</small>
      {[...'RECEIPTS'].map((c, i) => <span key={i} style={{ '--i': i }} aria-hidden="true">{c}</span>)}
    </div>
  );
}

/** Shown to players before the show starts. iPhones also go quiet with the silent switch on. */
export function SoundNote() {
  return <p class="banner">🔊 Turn your sound on for the full experience <small>(silent mode off, volume up)</small></p>;
}

/** `sound` only where something is playing that could be muted. */
export function Toggles({ sound = false }: { sound?: boolean }) {
  const [, force] = useState(0);
  const redraw = () => force((n) => n + 1);
  return (
    <div class="toggles">
      {sound && <button class="icon" aria-label={audio.muted ? 'Turn sound on' : 'Mute sound'} onClick={() => { audio.toggle(); redraw(); }}>
        {audio.muted ? '🔇' : '🔊'}
      </button>}
      <button class="icon" aria-pressed={setting3d.on} aria-label="Toggle 3D background" onClick={() => { setting3d.toggle(); redraw(); }}>
        {setting3d.on ? '🧊' : '⬜'}
      </button>
    </div>
  );
}

export function Timer({ view, skew }: { view: View; skew: number }) {
  const left = useCountdown(view.deadline, skew);
  if (view.paused) return <div class="timer paused">{view.waiting ? '⏸ Waiting for players' : '⏸ Paused'}</div>;
  if (left === null || !view.duration) return null;
  return (
    <div class={left < 5500 ? 'timer urgent' : 'timer'} role="timer">
      <div class="timer-fill" style={{ transform: `scaleX(${Math.min(1, left / view.duration)})` }} />
      <span>{Math.ceil(left / 1000)}</span>
    </div>
  );
}

/** A confession, printed like a till receipt. */
export function Receipt({ category, value, text, photo, children, stamp, style }: {
  category: string;
  value?: string;
  text: ComponentChildren;
  photo?: string | null;
  children?: ComponentChildren;
  stamp?: string;
  style?: Record<string, string>;
}) {
  return (
    <div class="receipt-wrap">
      <article class="receipt tilt" style={style}>
        <header>
          <span>{category}</span>
          {value && <span>{value}</span>}
        </header>
        {text !== '' && <p>{text}</p>}
        {photo && <img src={`${BASE}/uploads/${photo}`} alt="Evidence attached to this story" />}
        {children}
        <div class="barcode" aria-hidden="true" />
        {stamp && <div class="stamp" aria-hidden="true">{stamp}</div>}
      </article>
    </div>
  );
}

/**
 * Measures with every entrance already over, then puts it back where it was. Things flying or flipping in
 * stick out of the page for a moment, which looks just like not fitting, and no amount of shrinking helps.
 */
export function atRest(el: HTMLElement, measure: () => void) {
  const moving = el.getAnimations({ subtree: true }).flatMap((a) => {
    const end = a.effect?.getComputedTiming().endTime;
    return typeof end === 'number' && Number.isFinite(end) && a.playState !== 'finished' ? [{ a, end, at: a.currentTime }] : [];
  });
  for (const { a, end } of moving) a.currentTime = end;
  try { measure(); } finally { for (const { a, at } of moving) a.currentTime = at; }
}

/**
 * Shrinks what is inside an element until all of it fits, by setting --fit on it: long stories, photos
 * and a full house add up. Nothing in a show may need scrolling.
 */
export function useFit<T extends HTMLElement>(key: string) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => atRest(el, () => {
      let size = 1;
      el.style.setProperty('--fit', '1');
      while (el.scrollHeight > el.clientHeight + 2 && size > 0.35) el.style.setProperty('--fit', (size -= 0.05).toFixed(2));
    });
    fit();
    // Photos have no size until they arrive.
    el.addEventListener('load', fit, true);
    addEventListener('resize', fit);
    void document.fonts?.ready.then(fit);
    return () => {
      el.removeEventListener('load', fit, true);
      removeEventListener('resize', fit);
    };
  }, [key]);
  return ref;
}

/** Cards to swipe or step through, one at a time, instead of a long page. */
export function Pager({ pages, at, onTurn }: { pages: ComponentChildren[]; at: number; onTurn: (to: number) => void }) {
  const from = useRef<number | null>(null);
  const [way, setWay] = useState('');
  const last = pages.length - 1;
  const here = Math.min(at, last);
  const turn = (by: number) => {
    const to = Math.min(last, Math.max(0, here + by));
    if (to === here) return;
    setWay(by > 0 ? 'on' : 'back');
    sfx.flip();
    onTurn(to);
  };
  const fitted = useFit<HTMLDivElement>(`${here}/${pages.length}`);
  return (
    <div class="pager" onTouchStart={(e) => { from.current = e.touches[0]!.clientX; }} onTouchEnd={(e) => {
      const moved = e.changedTouches[0]!.clientX - (from.current ?? 0);
      if (from.current !== null && Math.abs(moved) > 45) turn(moved < 0 ? 1 : -1);
      from.current = null;
    }}>
      <div class={`pager-page ${way}`} key={here} ref={fitted}>{pages[here]}</div>
      {pages.length > 1 && (
        <nav>
          <button type="button" class="icon" aria-label="Back" disabled={here === 0} onClick={() => turn(-1)}>‹</button>
          <span>{pages.length > 8 ? `${here + 1} / ${pages.length}` : pages.map((_, i) => <i key={i} class={i === here ? 'on' : ''} />)}</span>
          <button type="button" class="icon" aria-label="Next" disabled={here === last} onClick={() => turn(1)}>›</button>
        </nav>
      )}
    </div>
  );
}

/** The final story, coming out a few words at a time. The rest holds its place, unseen. */
export function SlowText({ view, skew, text }: { view: View; skew: number; text: string }) {
  const left = useCountdown(view.deadline, skew);
  const words = text.split(/(\s+)/);
  const held = useRef(1);
  if (left !== null && view.duration) held.current = Math.ceil(words.length * Math.min(1, (1 - left / view.duration) / 0.8));
  return <>{words.slice(0, held.current).join('')}<span class="unsaid">{words.slice(held.current).join('')}</span></>;
}

export interface Reveal {
  /** Everyone's answers; each person who doubled down; the build-up; the truth. */
  stage: 'answers' | 'doubled' | 'rising' | 'shown';
  /** Who has doubled down so far, in order. */
  doubled: string[];
}

/** Takes an answer through its stages, in time with every other screen. */
export function useReveal(view: View | null, skew: number, onStage?: (reveal: Reveal, left: number) => void): Reveal {
  const result = view?.result ?? null;
  const quick = view?.phase === 'rapsheet';
  const [step, setStep] = useState<{ id: string; at: number } | null>(null);
  const at = step && step.id === result?.id ? step.at : 0;
  const plan = result ? buildUp(result, quick) : null;
  const n = plan?.doubled.length ?? 0;
  const stageAt = (i: number): Reveal => ({
    stage: i > n + (n ? 1 : 0) ? 'shown' : i === 0 ? 'answers' : i <= n ? 'doubled' : 'rising',
    doubled: plan?.doubled.slice(0, i) ?? [],
  });
  useEffect(() => {
    if (!result || !plan || !view) return;
    // Someone who has just reloaded joins at the right moment. With the clock held, it's all out already.
    const gone = view.duration && view.deadline !== null ? view.duration - (view.deadline - Date.now() - skew) : view.paused ? 0 : 1e6;
    const starts = [0, ...plan.doubled.map((_, i) => plan.roll + i * plan.each), ...(n ? [plan.roll + n * plan.each] : []), plan.total];
    const timers = starts.map((start, i) => {
      const enter = () => {
        setStep({ id: result.id, at: i });
        // Only the latest stage is worth a noise when catching up.
        if (i === starts.length - 1 || gone < starts[i + 1]!) onStage?.(stageAt(i), plan.total - Math.max(start, gone));
      };
      return start <= gone ? void enter() : setTimeout(enter, start - gone);
    });
    return () => timers.forEach((t) => t && clearTimeout(t));
  }, [result?.id]);
  return result ? stageAt(at) : { stage: 'answers', doubled: [] };
}

/** "BUT, Riley decided to double down." "AND Marcus also doubled down." */
export function DoubledDown({ view, reveal }: { view: View; reveal: Reveal }) {
  if (reveal.stage !== 'doubled' && reveal.stage !== 'rising') return null;
  const id = reveal.doubled[reveal.doubled.length - 1];
  const p = byId(view, id);
  if (!p) return null;
  if (reveal.stage === 'rising' && reveal.doubled.length) {
    const stake = view.result!.value;
    return (
      <div class="doubled rising" key="rising">
        <div class="doubled-row">{reveal.doubled.map((d) => { const who = byId(view, d); return who && <Avatar key={d} player={who} size="calc(clamp(54px, 13vmin, 170px) * var(--fit, 1))" />; })}</div>
        <h1>{reveal.doubled.length > 1 ? 'Were they right?' : 'Was it worth it?'}</h1>
        <p>+{pts(stake * 2)} or −{pts(stake)}</p>
      </div>
    );
  }
  const first = reveal.doubled.length === 1;
  return (
    <div class="doubled" key={id}>
      <h1>{first ? 'BUT,' : 'AND'}</h1>
      <Avatar player={p} size="calc(clamp(84px, 22vmin, 260px) * var(--fit, 1))" />
      <h1>{p.name}</h1>
      <h2>{first ? 'decided to double down' : 'also doubled down'}</h2>
    </div>
  );
}

interface Choice { key: string; label: string; player?: PublicPlayer; right: boolean }

/** What could be picked on a question, whatever its style. */
function choicesOf(view: View, r: Result): Choice[] {
  if (r.style === 'verdict') return ['guilty', 'innocent'].map((key) => ({ key, label: key === 'guilty' ? '🔨 Guilty' : '😇 Innocent', right: (key === 'guilty') === (r.accusedId === r.authorId) }));
  return r.suspects.map((id) => ({ key: id, label: byId(view, id)?.name ?? '', player: byId(view, id), right: id === r.authorId })).filter((c) => c.player);
}

/** The answer in a few words, for a style where it isn't simply who did it. */
export function answerLine(view: View, r: Result): string {
  if (r.style === 'verdict') return `${byId(view, r.accusedId)?.name ?? 'They'} ${r.accusedId === r.authorId ? 'did it. Guilty!' : 'is innocent!'}`;
  if (r.style === 'redacted') return `“${r.blank}”`;
  return '';
}

/** A story with its blacked-out words put back and marked. */
export function Restored({ result }: { result: Pick<Result, 'text' | 'blank' | 'style'> }) {
  if (!result.blank || result.style !== 'redacted') return <>{result.text}</>;
  const at = result.text.indexOf(result.blank);
  return <>{result.text.slice(0, at)}<mark>{result.blank}</mark>{result.text.slice(at + result.blank.length)}</>;
}

/** The unmasking: what the room said, then the stamp. */
export function Unmask({ view, revealed, caption }: { view: View; revealed: boolean; caption?: string }) {
  const result = view.result!;
  const author = byId(view, result.authorId);
  const total = result.rows.filter((r) => r.pick).length;
  const bars = choicesOf(view, result)
    .map((choice) => ({ choice, voters: result.rows.filter((r) => r.pick === choice.key).map((r) => ({ player: byId(view, r.playerId)!, allIn: r.allIn })).filter((v) => v.player) }))
    .sort((a, b) => b.voters.length - a.voters.length);
  const scorers = result.rows.filter((r) => r.delta !== 0).sort((a, b) => b.delta - a.delta);
  // By now the room has seen the real words and judged every guess. All that's left is who got it, and whose it was.
  const redacted = result.style === 'redacted';
  const got = result.rows.filter((r) => r.correct);

  return (
    <div class="unmask">
      <Receipt category={result.category} photo={result.photo} stamp={revealed ? 'BUSTED' : undefined}
        text={result.style === 'evidence' && !revealed ? '' : <Restored result={result} />} />
      <div class="verdict">
        <h2>{redacted ? (revealed ? 'It was…' : 'And whose was it?') : revealed ? answerLine(view, result) || 'It was…' : 'The room says…'}</h2>
        {caption && !redacted && !revealed && <p class="caption">{caption}</p>}
        {revealed && author && (
          <div class="culprit">
            <div class="halo"><Avatar player={author} size="calc(clamp(84px, 14vmin, 190px) * var(--fit, 1))" /></div>
            <div class="culprit-name">{author.name}</div>
            <div class="chips-row">
              {result.authorDelta > 0 && <span class="pill lime">{signed(result.authorDelta)} for {redacted ? 'stumping' : 'fooling'} people</span>}
              {result.frameBonus > 0 && <span class="pill pink">{signed(result.frameBonus)} frame job</span>}
              {result.authorDelta === 0 && total > 0 && <span class="pill">{redacted ? 'Stumped' : 'Fooled'} nobody</span>}
            </div>
          </div>
        )}
        {caption && !redacted && revealed && <p class="caption">{caption}</p>}
        {redacted ? (
          <div class="got-it">
            <h3>{got.length ? '✓ Got it right' : 'Nobody got it right'}</h3>
            {got.length > 0 && <ul class="scorers">{got.map((r, i) => {
              const p = byId(view, r.playerId);
              return p && <li key={p.id} style={{ '--i': i }}><Avatar player={p} size="calc(26px * var(--fit, 1))" /> {p.name} {r.delta > 0 && <b>{signed(r.delta)}</b>}</li>;
            })}</ul>}
          </div>
        ) : <ul class="bars">
          {bars.map(({ choice, voters }, i) => (
            <li key={choice.key} class={revealed ? (choice.right ? 'guilty' : 'innocent') : ''} style={{ '--i': i }}>
              {choice.player ? <Avatar player={choice.player} size="calc(34px * var(--fit, 1))" /> : <span class="bar-mark">{revealed ? (choice.right ? '✓' : '✕') : '•'}</span>}
              <div class="bar">
                <div class="bar-fill" style={{ '--w': total ? voters.length / total : 0 }} />
                <span>{choice.label}</span>
              </div>
              <b>{voters.length}</b>
              <span class="voters">{voters.slice(0, 20).map(({ player, allIn }) => <span key={player.id} class={allIn ? 'voter all' : 'voter'}><Avatar player={player} size="calc(20px * var(--fit, 1))" /></span>)}</span>
            </li>
          ))}
        </ul>}
        {revealed && !redacted && scorers.length > 0 && (
          <ul class="scorers">
            {scorers.map((r, i) => {
              const p = byId(view, r.playerId);
              return p ? (
                <li key={p.id} style={{ '--i': i }} class={`${r.delta < 0 ? 'neg' : ''}${r.allIn ? ' doubler' : ''}`}>
                  <Avatar player={p} size="calc(20px * var(--fit, 1))" /> {p.name} <b>{signed(r.delta)}</b>{r.allIn && ' ×2'}
                </li>
              ) : null;
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Plays the stamp, shake and confetti at the moment of truth. */
export function useImpact(result: Result | null, revealed: boolean, loud: boolean, view: View | null = null) {
  const streakOf = (id: string) => view?.players.find((p) => p.id === id)?.streak;
  useEffect(() => {
    if (!revealed || !result) return;
    stage.shake();
    stage.burst('confetti');
    if (loud) {
      sfx.reveal();
      const right = result.rows.some((r) => r.correct);
      // A double down that comes off is worth more of a show.
      if (right) stage.burst('fireworks', result.rows.some((r) => r.correct && r.allIn) ? 7 : 3);
      setTimeout(() => (right ? sfx.applause() : sfx.fooled()), 450);
      const streaks = result.rows.some((r) => r.correct && (streakOf(r.playerId) ?? 0) >= 3);
      if (streaks) setTimeout(() => sfx.streak(), 1500);
    }
  }, [revealed, result?.id]);
}

/** `players`: just these, the first of them in place `from` + 1. */
export function Leaderboard({ view, limit, focus, compact, players, from = 0 }: { view: View; limit?: number; focus?: string; compact?: boolean; players?: PublicPlayer[]; from?: number }) {
  const all = (players ?? ranked(view)).map((p, i) => ({ ...p, rank: from + i + 1 }));
  let rows = limit ? all.slice(0, limit) : all;
  const mine = focus ? all.find((p) => p.id === focus) : undefined;
  if (mine && !rows.includes(mine)) rows = [...rows, mine];
  return (
    <ol class={compact ? 'board-list compact' : 'board-list'}>
      {rows.map((p) => (
        <li key={p.id} class={`${p.online ? '' : 'offline'} ${p.id === focus ? 'mine' : ''}`}>
          <span class="rank">{p.rank}</span>
          <Avatar player={p} size={compact ? 22 : 30} />
          <span class="name">{p.name}{p.streak >= 3 && ' 🔥'}</span>
          <strong class={p.score < 0 ? 'neg' : ''}>{pts(p.score)}</strong>
        </li>
      ))}
    </ol>
  );
}

export function AwardCards({ view, awards }: { view: View; awards: Award[] }) {
  return (
    <div class="awards">
      {awards.map((a, i) => {
        const p = byId(view, a.playerId);
        return p ? (
          <div class="award tilt" key={a.title} style={{ '--i': i }}>
            <span class="award-icon">{a.icon}</span>
            <h3>{a.title}</h3>
            <Avatar player={p} size={40} />
            <b>{p.name}</b>
            <span class="pill">{a.stat}</span>
            <span class="muted">{a.blurb}</span>
          </div>
        ) : null;
      })}
    </div>
  );
}

export function RecapList({ view, items }: { view: View; items: RecapItem[] }) {
  return (
    <div class="recap">
      {items.map((item) => {
        const author = byId(view, item.authorId);
        return (
          <Receipt key={item.id} category={item.category} text={item.text} photo={item.photo}>
            <footer>
              {author && <Avatar player={author} size={26} />}
              <b>{author?.name ?? 'Someone who left'}</b>
              <span>{item.guesses > 0 && `${item.correct}/${item.guesses} got it`}{item.votes > 0 && ` · ${item.votes} ♥`}</span>
            </footer>
          </Receipt>
        );
      })}
    </div>
  );
}

export function Reactions({ view, reactions }: { view: View; reactions: Reaction[] }) {
  return (
    <div class="reactions" aria-hidden="true">
      {reactions.map((r) => {
        const p = byId(view, r.playerId);
        return (
          <span key={r.id} style={{ left: `${8 + ((r.id * 37) % 82)}%` }}>
            {r.emoji}
            {p && <small>{p.name}</small>}
          </span>
        );
      })}
    </div>
  );
}

export function Notice({ title, children }: { title: string; children?: ComponentChildren }) {
  return (
    <div class="panel notice">
      <h2>{title}</h2>
      {children}
    </div>
  );
}
