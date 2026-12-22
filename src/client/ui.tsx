import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { AVATAR_COLORS, AVATAR_FACES, type Award, type PublicPlayer, type RecapItem, type Result, type View } from '../shared/types.ts';
import { useCountdown, type Reaction } from './lib.ts';
import { audio, music, sfx } from './sound.ts';
import { setting3d, stage } from './stage.tsx';

export const pts = (n: number) => n.toLocaleString('en-US');
export const signed = (n: number) => `${n > 0 ? '+' : ''}${pts(n)}`;
export const byId = (view: View, id: string | null | undefined) => view.players.find((p) => p.id === id);
/** Everyone competing, best first. A classic quizmaster doesn't compete. */
export const ranked = (view: View) =>
  view.players.filter((p) => !(view.mode === 'classic' && p.isHost)).sort((a, b) => b.score - a.score);

export function TeamScores({ view }: { view: View }) {
  const teams = Array.from({ length: view.settings.teams }, (_, t) => {
    const members = view.players.filter((p) => !p.isHost && p.team === t);
    return { t, members, score: members[0]?.score ?? 0 };
  }).sort((a, b) => b.score - a.score);
  return (
    <ol class="board-list">
      {teams.map(({ t, members, score }) => (
        <li key={t} class={`team team-${t}`}>
          <span class="name"><b>{view.teamNames[t]}</b><small>{members.map((p) => p.name).join(', ')}</small></span>
          <strong class={score < 0 ? 'neg' : ''}>{pts(score)}</strong>
        </li>
      ))}
    </ol>
  );
}

export function Avatar({ player, size = 40 }: { player: Pick<PublicPlayer, 'color' | 'face'>; size?: number | string }) {
  return (
    <span class="avatar" style={{ '--c': AVATAR_COLORS[player.color], '--s': typeof size === 'number' ? `${size}px` : size }}>
      {AVATAR_FACES[player.face]}
    </span>
  );
}

export function Wordmark({ big }: { big?: boolean }) {
  return (
    <div class={big ? 'wordmark big' : 'wordmark'} aria-label="Jeoparty">
      {[...'JEOPARTY'].map((c, i) => <span key={i} style={{ '--i': i }} aria-hidden="true">{c}</span>)}
    </div>
  );
}

export function Toggles() {
  const [, force] = useState(0);
  const redraw = () => force((n) => n + 1);
  return (
    <div class="toggles">
      <button class="icon" aria-label={audio.muted ? 'Turn sound on' : 'Mute sound'} onClick={() => { audio.toggle(); if (audio.muted) music(null); redraw(); }}>
        {audio.muted ? '🔇' : '🔊'}
      </button>
      <button class="icon" aria-pressed={setting3d.on} aria-label="Toggle 3D background" onClick={() => { setting3d.toggle(); redraw(); }}>
        {setting3d.on ? '🧊' : '⬜'}
      </button>
    </div>
  );
}

export function Timer({ view, skew }: { view: View; skew: number }) {
  const left = useCountdown(view.deadline, skew);
  if (view.paused) return <div class="timer paused">⏸ Paused</div>;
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
  text: string;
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
        <p>{text}</p>
        {photo && <img src={`/uploads/${photo}`} alt="Evidence attached to this story" />}
        {children}
        <div class="barcode" aria-hidden="true" />
        {stamp && <div class="stamp" aria-hidden="true">{stamp}</div>}
      </article>
    </div>
  );
}

/** False for a couple of suspenseful seconds after something new appears. */
export function useSuspense(id: string | null, ms: number, loud: boolean): boolean {
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    if (!id) return setShown(null);
    if (loud) sfx.drumroll();
    const t = setTimeout(() => setShown(id), ms);
    return () => clearTimeout(t);
  }, [id]);
  return id !== null && shown === id;
}

/** The unmasking: who the room accused, then the stamp. */
export function Unmask({ view, revealed }: { view: View; revealed: boolean }) {
  const result = view.result!;
  const author = byId(view, result.authorId);
  const total = result.rows.filter((r) => r.pick).length;
  const bars = result.suspects
    .map((id) => ({ player: byId(view, id)!, voters: result.rows.filter((r) => r.pick === id).map((r) => byId(view, r.playerId)!).filter(Boolean) }))
    .filter((b) => b.player)
    .sort((a, b) => b.voters.length - a.voters.length);
  const scorers = result.rows.filter((r) => r.delta !== 0).sort((a, b) => b.delta - a.delta);

  return (
    <div class="unmask">
      <Receipt category={result.category} text={result.text} photo={result.photo} stamp={revealed ? 'BUSTED' : undefined} />
      <div class="verdict">
        <h2>{revealed ? 'It was…' : 'The room says…'}</h2>
        {revealed && author && (
          <div class="culprit">
            <div class="halo"><Avatar player={author} size="clamp(84px, 14vmin, 190px)" /></div>
            <div class="culprit-name">{author.name}</div>
            <div class="chips-row">
              {result.authorDelta > 0 && <span class="pill lime">{signed(result.authorDelta)} for fooling people</span>}
              {result.frameBonus > 0 && <span class="pill pink">{signed(result.frameBonus)} frame job</span>}
              {result.authorDelta === 0 && total > 0 && <span class="pill">Fooled nobody</span>}
            </div>
          </div>
        )}
        <ul class="bars">
          {bars.map(({ player, voters }, i) => (
            <li key={player.id} class={revealed ? (player.id === result.authorId ? 'guilty' : 'innocent') : ''} style={{ '--i': i }}>
              <Avatar player={player} size={34} />
              <div class="bar">
                <div class="bar-fill" style={{ '--w': total ? voters.length / total : 0 }} />
                <span>{player.name}</span>
              </div>
              <b>{voters.length}</b>
              <span class="voters">{voters.slice(0, 20).map((v) => <Avatar key={v.id} player={v} size={18} />)}</span>
            </li>
          ))}
        </ul>
        {revealed && scorers.length > 0 && (
          <ul class="scorers">
            {scorers.map((r, i) => {
              const p = byId(view, r.playerId);
              return p ? (
                <li key={p.id} style={{ '--i': i }} class={r.delta < 0 ? 'neg' : ''}>
                  <Avatar player={p} size={20} /> {p.name} <b>{signed(r.delta)}</b>{r.allIn && ' 💰'}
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
export function useImpact(result: Result | null, revealed: boolean, loud: boolean) {
  useEffect(() => {
    if (!revealed || !result) return;
    stage.shake();
    stage.burst('confetti');
    if (loud) {
      sfx.reveal();
      setTimeout(() => (result.rows.some((r) => r.correct) ? sfx.applause() : sfx.wrong()), 450);
    }
  }, [revealed, result?.id]);
}

export function Leaderboard({ view, limit, focus, compact }: { view: View; limit?: number; focus?: string; compact?: boolean }) {
  const all = ranked(view).map((p, i) => ({ ...p, rank: i + 1 }));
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
              <span>{item.correct}/{item.guesses} got it{item.votes > 0 && ` · ${item.votes} ♥`}</span>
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
