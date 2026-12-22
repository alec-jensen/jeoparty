import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { AVATAR_COLORS, AVATAR_FACES, type BoardView, type PublicPlayer, type Result, type View } from '../shared/types.ts';
import { money, useCountdown, type Reaction } from './lib.ts';
import { sfx } from './sound.ts';

export function Avatar({ player, size = 40 }: { player: Pick<PublicPlayer, 'color' | 'face'>; size?: number }) {
  return (
    <span class="avatar" style={{ background: AVATAR_COLORS[player.color], width: `${size}px`, height: `${size}px`, fontSize: `${size * 0.58}px` }}>
      {AVATAR_FACES[player.face]}
    </span>
  );
}

export function Logo({ small }: { small?: boolean }) {
  return <div class={small ? 'logo small' : 'logo'}>JEOPARTY<span>!</span></div>;
}

export const byId = (view: View, id: string | null | undefined) => view.players.find((p) => p.id === id);

export function TimerBar({ deadline, duration, skew, paused }: { deadline: number | null; duration: number; skew: number; paused: boolean }) {
  const left = useCountdown(deadline, skew);
  if (paused) return <div class="timer paused">⏸ Paused</div>;
  if (left === null || !duration) return null;
  return (
    <div class={left < 5500 ? 'timer urgent' : 'timer'}>
      <div class="timer-fill" style={{ transform: `scaleX(${Math.min(1, left / duration)})` }} />
      <span>{Math.ceil(left / 1000)}</span>
    </div>
  );
}

export function Board({ board, onPick }: { board: BoardView; onPick?: (tileId: string) => void }) {
  const rows = Math.max(...board.columns.map((c) => c.tiles.length));
  return (
    <div class="board" style={{ gridTemplateColumns: `repeat(${board.columns.length}, minmax(0, 1fr))` }}>
      {board.columns.map((col, x) => (
        <div class="board-cat" key={`h${x}`}><span>{col.title}</span></div>
      ))}
      {Array.from({ length: rows }, (_, y) =>
        board.columns.map((col, x) => {
          const tile = col.tiles[y];
          if (!tile) return <div key={`${x}-${y}`} />;
          return (
            <button
              key={tile.id}
              class={tile.used ? 'tile used' : 'tile'}
              style={{ animationDelay: `${(x + y) * 60}ms` }}
              disabled={tile.used || !onPick}
              onClick={() => onPick?.(tile.id)}
              aria-label={`${col.title} for ${money(tile.value)}${tile.used ? ', played' : ''}`}
            >
              {tile.used ? '' : `$${tile.value}`}
            </button>
          );
        }),
      )}
    </div>
  );
}

export function Photo({ name }: { name: string | null }) {
  return name ? <img class="photo" src={`/uploads/${name}`} alt="Submitted by the mystery player" /> : null;
}

/** Scores sorted high to low. `hide` holds back points that haven't been revealed yet. */
export function Scoreboard({ view, hide, limit }: { view: View; hide?: Result | null; limit?: number }) {
  const rows = view.players
    .filter((p) => !p.quizmaster)
    .map((p) => ({ ...p, score: p.score - pendingPoints(hide, p.id) }))
    .sort((a, b) => b.score - a.score);
  return (
    <ol class="scores">
      {rows.slice(0, limit ?? rows.length).map((p, i) => (
        <li key={p.id} class={p.online ? '' : 'offline'}>
          <span class="rank">{i + 1}</span>
          <Avatar player={p} size={30} />
          <span class="name">{p.name}</span>
          <strong class={p.score < 0 ? 'neg' : ''}>{money(p.score)}</strong>
        </li>
      ))}
    </ol>
  );
}

export function pendingPoints(result: Result | null | undefined, playerId: string): number {
  if (!result) return 0;
  const row = result.rows.find((r) => r.playerId === playerId);
  return (row?.delta ?? 0) + (result.authorId === playerId ? result.authorDelta + result.frameBonus : 0);
}

/** False for a few suspenseful seconds after a result first appears. */
export function useSuspense(result: Result | null, sound: boolean): boolean {
  const [shown, setShown] = useState<string | null>(null);
  const id = result?.tileId ?? null;
  useEffect(() => {
    if (!id) return setShown(null);
    if (sound) sfx.drum();
    const t = setTimeout(() => {
      setShown(id);
      if (sound) result!.rows.some((r) => r.correct) ? sfx.reveal() : sfx.wrong();
    }, 2400);
    return () => clearTimeout(t);
  }, [id]);
  return id !== null && shown === id;
}

export function Confetti() {
  const bits = useMemo(
    () => Array.from({ length: 70 }, (_, i) => ({
      left: `${Math.random() * 100}%`,
      background: AVATAR_COLORS[i % AVATAR_COLORS.length]!,
      animationDelay: `${Math.random() * 0.8}s`,
      animationDuration: `${2.2 + Math.random() * 2}s`,
    })),
    [],
  );
  return <div class="confetti" aria-hidden="true">{bits.map((style, i) => <i key={i} style={style} />)}</div>;
}

/** The big moment: who got blamed, then who actually did it. */
export function Reveal({ view, revealed }: { view: View; revealed: boolean }) {
  const result = view.result!;
  const story = view.mode === 'story';
  const author = byId(view, result.authorId);
  const picks = result.rows.filter((r) => r.pick);
  const suspects = view.players
    .map((p) => ({ player: p, voters: picks.filter((r) => r.pick === p.id).map((r) => byId(view, r.playerId)).filter(Boolean) as PublicPlayer[] }))
    .filter((s) => s.voters.length || (revealed && s.player.id === result.authorId))
    .sort((a, b) => b.voters.length - a.voters.length);

  return (
    <div class="reveal">
      {revealed && <Confetti />}
      <div class="eyebrow">{result.category} · {money(result.value)}</div>
      <p class="clue-text smaller">{result.text}</p>
      <Photo name={result.photo} />

      {story && (
        <>
          <h2 class="reveal-title">{revealed ? 'It was…' : suspects.length ? 'The room blames…' : 'Nobody guessed!'}</h2>
          {revealed && author && (
            <div class="culprit">
              <Avatar player={author} size={96} />
              <div class="culprit-name">{author.name}</div>
              {result.authorDelta + result.frameBonus > 0 && (
                <div class="good">
                  +{money(result.authorDelta + result.frameBonus)} for fooling people
                  {result.frameBonus > 0 && ' (frame job bonus!)'}
                </div>
              )}
            </div>
          )}
          <ul class="suspects">
            {suspects.map(({ player, voters }) => (
              <li key={player.id} class={revealed && player.id === result.authorId ? 'guilty' : ''}>
                <Avatar player={player} size={34} />
                <span class="name">{player.name}</span>
                <span class="voters">{voters.map((v) => <Avatar key={v.id} player={v} size={24} />)}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {!story && revealed && (
        <div class="culprit">
          <div class="eyebrow">Answer</div>
          <div class="culprit-name">{result.answer}</div>
        </div>
      )}

      {revealed && (
        <ul class="deltas">
          {result.rows.filter((r) => r.delta !== 0 || r.answerText !== null).map((r, i) => {
            const p = byId(view, r.playerId);
            return p ? (
              <li key={i}>
                <Avatar player={p} size={24} />
                <span class="name">
                  {p.name}
                  {r.doubled && r.wager === null && ' ⚡'}
                  {r.answerText !== null && <em> “{r.answerText || '—'}”</em>}
                </span>
                <strong class={r.delta < 0 || !r.correct ? 'neg' : 'good'}>{r.delta > 0 ? '+' : ''}{money(r.delta)}</strong>
              </li>
            ) : null;
          })}
        </ul>
      )}
    </div>
  );
}

export function Awards({ view }: { view: View }) {
  const ranked = view.players.filter((p) => !p.quizmaster).sort((a, b) => b.score - a.score);
  const podium = [ranked[1], ranked[0], ranked[2]];
  return (
    <div class="finale">
      <Confetti />
      <h1>{ranked[0]?.name} wins!</h1>
      <div class="podium">
        {podium.map((p, i) => p && (
          <div key={p.id} class={`step place${[2, 1, 3][i]}`}>
            <Avatar player={p} size={i === 1 ? 76 : 56} />
            <div class="name">{p.name}</div>
            <div class="block">{money(p.score)}</div>
          </div>
        ))}
      </div>
      <div class="awards">
        {view.awards?.map((a) => {
          const p = byId(view, a.playerId);
          return p ? (
            <div class="award" key={a.title}>
              <Avatar player={p} size={44} />
              <div>
                <h3>{a.title}</h3>
                <div><b>{p.name}</b> · {a.stat}</div>
                <div class="muted">{a.blurb}</div>
              </div>
            </div>
          ) : null;
        })}
      </div>
    </div>
  );
}

export function Recap({ view }: { view: View }) {
  if (!view.recap?.length) return null;
  return (
    <section class="recap">
      <h2>{view.mode === 'story' ? 'The Semester, Unredacted' : 'Every clue'}</h2>
      {view.recap.map((item, i) => {
        const author = byId(view, item.authorId);
        return (
          <article class="card" key={i}>
            <div class="eyebrow">{item.category}</div>
            <p>{item.text}</p>
            <Photo name={item.photo} />
            {author ? (
              <div class="byline">
                <Avatar player={author} size={28} /> <b>{author.name}</b>
                <span class="muted">{item.correct} of {item.guesses} guessed right</span>
              </div>
            ) : item.answer && <div class="byline"><b>{item.answer}</b></div>}
          </article>
        );
      })}
    </section>
  );
}

export function Reactions({ reactions }: { reactions: Reaction[] }) {
  return (
    <div class="reactions" aria-hidden="true">
      {reactions.map((r) => <span key={r.id} style={{ left: `${(r.id * 37) % 90}%` }}>{r.emoji}</span>)}
    </div>
  );
}

export function Notice({ title, children }: { title: string; children?: ComponentChildren }) {
  return (
    <div class="notice">
      <h2>{title}</h2>
      {children}
    </div>
  );
}
