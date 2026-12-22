// The big screen: read-only and safe to screen-share. It never learns a secret early.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { View } from '../shared/types.ts';
import { ClassicScreen, classicScene, classicTrack, Scores } from './Classic.tsx';
import { ACT_NAMES } from './Lobby.tsx';
import { useCountdown, useRoom } from './lib.ts';
import { PinReveal, VoteCards } from './Play.tsx';
import { audio, music, sfx, unlockAudio, useCues, useTicks, type Track } from './sound.ts';
import { Backdrop, setting3d, useScene, type Rect, type Scene3D } from './stage.tsx';
import {
  Avatar, AwardCards, byId, Leaderboard, Notice, pts, ranked, Reactions, Receipt, RecapList, Timer,
  Toggles, Unmask, useImpact, useSuspense, Wordmark,
} from './ui.tsx';

function sceneFor(view: View, rect: Rect | null): Scene3D {
  if (view.quiz) return classicScene(view, rect);
  switch (view.phase) {
    case 'lobby': return { kind: 'ring', mood: 'lobby', title: 'JEOPARTY', players: view.players.map(({ name, color, face }) => ({ name, color, face })) };
    case 'intro': return { kind: 'title', mood: view.act!.kind === 'final' ? 'tense' : view.act!.kind === 'board' ? 'board' : view.act!.kind, title: view.act!.title.toUpperCase(), y: 2.3, size: 0.26 };
    case 'over': return { kind: 'podium', mood: 'win', players: ranked(view).slice(0, 3) };
    case 'reveal': case 'rapsheet': case 'match_reveal': return { kind: 'ambient', mood: 'reveal' };
    case 'wager': return { kind: 'title', mood: 'tense', title: 'THE VERDICT', y: 3.6, size: 0.2 };
    case 'vote': return { kind: 'ambient', mood: 'win' };
    case 'board': return rect ? { kind: 'board', mood: 'board', columns: view.board!.columns, rect } : { kind: 'ambient', mood: 'board' };
    case 'clue': return { kind: 'ambient', mood: view.act?.kind === 'final' ? 'tense' : view.act?.kind === 'speed' ? 'speed' : 'board', picked: view.clue!.id };
    default: return { kind: 'ambient', mood: view.act?.kind === 'final' ? 'tense' : view.act?.kind === 'speed' ? 'speed' : view.act?.kind === 'match' ? 'match' : 'board' };
  }
}

function trackFor(view: View): Track {
  if (view.quiz && view.phase !== 'over') return classicTrack(view);
  if (view.paused) return null;
  switch (view.phase) {
    case 'lobby': case 'board': case 'over': case 'vote': return 'house';
    case 'clue': return view.act?.kind === 'speed' ? 'rush' : view.act?.kind === 'final' ? 'verdict' : 'think';
    case 'match': return 'think';
    case 'wager': return 'verdict';
    default: return null;
  }
}

function Ready({ view, done }: { view: View; done: string[] }) {
  return (
    <div class="ready">
      {view.players.map((p) => (
        <div key={p.id} class={done.includes(p.id) ? 'in' : ''}>
          <Avatar player={p} size="clamp(28px, 4.6vmin, 72px)" />
          <span>{p.name}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Reserves the board's space and reports where it is, so the 3D board can stand
 * there. With 3D off, this flat version is what shows.
 */
function TvBoard({ columns, onRect }: { columns: NonNullable<View['board']>['columns']; onRect: (rect: Rect) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const el = ref.current!;
      // Offsets ignore the entrance animation, unlike getBoundingClientRect.
      let x = 0;
      let y = 0;
      for (let at: HTMLElement | null = el; at; at = at.offsetParent as HTMLElement | null) {
        x += at.offsetLeft;
        y += at.offsetTop;
      }
      onRect([x, y, el.offsetWidth, el.offsetHeight]);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(ref.current!);
    addEventListener('resize', measure);
    return () => {
      watch.disconnect();
      removeEventListener('resize', measure);
    };
  }, []);
  return (
    <div class="tiles" ref={ref} style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
      {columns.map((col, x) => (
        <div class="column" key={x}>
          <div class="column-title">{col.title}</div>
          {col.tiles.map((t, y) => <div key={t.id} class={t.used ? 'tile used' : 'tile'} style={{ '--i': x + y }}>{t.used ? '' : t.value}</div>)}
        </div>
      ))}
    </div>
  );
}

/** The final ceremony: the podium first, then trophies, then the confessions. */
function Finale({ view }: { view: View }) {
  const [page, setPage] = useState(0);
  const pages = view.recap ? (['winner', 'awards', 'recap'] as const) : (['winner', 'awards'] as const);
  useEffect(() => {
    const t = setTimeout(() => setPage((p) => (p + 1) % pages.length), page === 0 ? 14_000 : 11_000);
    return () => clearTimeout(t);
  }, [page]);
  const winner = ranked(view)[0]!;
  return (
    <div class={`finale ${pages[page]}`}>
      {pages[page] === 'winner' && (
        <>
          <div class="act-card"><div class="eyebrow">And the winner is</div><h1>{winner.name}</h1></div>
          <Scores view={view} compact />
        </>
      )}
      {pages[page] === 'awards' && <AwardCards view={view} awards={view.awards!} />}
      {pages[page] === 'recap' && view.recap && (
        <>
          <h2>{view.bestStory ? '♥ Story of the night' : 'The semester, unredacted'}</h2>
          <RecapList view={view} items={view.bestStory ? [view.bestStory] : view.recap!.slice(0, 3)} />
        </>
      )}
    </div>
  );
}

function Screen({ view, skew, revealed, onRect }: { view: View; skew: number; revealed: boolean; onRect: (rect: Rect) => void }) {
  const picker = byId(view, view.pickerId);
  if (view.quiz && view.phase !== 'over') return <ClassicScreen view={view} skew={skew} onRect={onRect} BoardSlot={TvBoard} />;
  switch (view.phase) {
    case 'lobby': {
      const link = `${location.origin}/p/${view.code}`;
      return (
        <div class="tv-lobby">
          <div class="panel join-card">
            <img class="qr" src={`/qr.svg?text=${encodeURIComponent(link)}`} alt={`QR code for ${link}`} />
            <div class="code">{view.code}</div>
            <div class="tv-link">{link.replace(/^https?:\/\//, '')}</div>
          </div>
          <div class="tv-cast">
            {view.mode === 'receipts'
              ? <div class="counter">Receipts · <b key={view.storyTotal}>{view.storyTotal}</b> confessions filed</div>
              : <div class="counter"><b key={view.players.length - 1}>{view.players.length - 1}</b> contestants ready</div>}
            <ul class="cast">
              {view.players.map((p) => (
                <li key={p.id} class={p.online ? '' : 'offline'}>
                  <Avatar player={p} size="clamp(36px, 6vmin, 96px)" />
                  <b>{p.name}</b>
                  {view.mode === 'receipts' && <small class={p.storyCount ? 'good' : 'muted'}>{p.storyCount}</small>}
                </li>
              ))}
            </ul>
            {view.mode === 'receipts' && view.plan && (
              <ol class="running-order">
                {view.plan.acts.map((a, i) => <li key={i} style={{ '--i': i }}><span>{ACT_NAMES[a.kind]}</span><b>{a.stories}</b></li>)}
              </ol>
            )}
          </div>
        </div>
      );
    }
    case 'intro':
      return (
        <div class="tv-intro" key={view.act!.number}>
          <h1 class="fallback-title">{view.act!.title}</h1>
          <div class="act-card">
            <div class="eyebrow">Act {view.act!.number} of {view.act!.of}</div>
            <p>{view.act!.blurb}</p>
          </div>
        </div>
      );
    case 'board':
      return (
        <>
          <div class="picking">
            {picker && <Avatar player={picker} size="6vmin" />}
            <h2>{picker?.name} picks</h2>
          </div>
          <Timer view={view} skew={skew} />
          <TvBoard columns={view.board!.columns} onRect={onRect} />
        </>
      );
    case 'clue': {
      const clue = view.clue!;
      return (
        <div class="tv-clue" key={clue.id}>
          <div class="tv-clue-main">
            <Receipt
              category={clue.number ? `${clue.category} · ${clue.number}/${clue.of}` : clue.category}
              value={clue.special ? `⚡ DOUBLE TROUBLE ${pts(clue.value)}` : pts(clue.value)}
              text={clue.text}
              photo={clue.photo}
            />
            <div class="suspects-wall">
              <h2>Who did this?</h2>
              <div class="wall">
                {clue.suspects.map((id, i) => {
                  const p = byId(view, id);
                  return p ? (
                    <div class="mugshot" key={id} style={{ '--i': i }}>
                      <Avatar player={p} size="clamp(48px, 10vmin, 150px)" />
                      <b>{p.name}</b>
                    </div>
                  ) : null;
                })}
              </div>
            </div>
          </div>
          <Timer view={view} skew={skew} />
          <Ready view={view} done={clue.answeredIds} />
        </div>
      );
    }
    case 'reveal':
    case 'rapsheet':
      return view.result ? (
        <>
          {view.rapsheet && <div class="eyebrow center">Rap sheet {view.rapsheet.number} of {view.rapsheet.of}</div>}
          <Unmask key={view.result.id} view={view} revealed={revealed} />
        </>
      ) : null;
    case 'match': {
      const match = view.match!;
      return (
        <div class="tv-clue">
          <h2 class="center">Pin each story on the right person</h2>
          <div class="pin-reveal">
            {match.stories.map((s, i) => <Receipt key={s.id} category={s.category} value={`#${i + 1}`} text={s.text} photo={s.photo} />)}
          </div>
          <div class="wall small">
            {match.suspects.map((id, i) => {
              const p = byId(view, id);
              return p ? <div class="mugshot" key={id} style={{ '--i': i }}><Avatar player={p} size="8vmin" /><b>{p.name}</b></div> : null;
            })}
          </div>
          <Timer view={view} skew={skew} />
          <Ready view={view} done={match.doneIds} />
        </div>
      );
    }
    case 'match_reveal':
      return <PinReveal view={view} />;
    case 'wager':
      return (
        <div class="tv-intro">
          <h1 class="fallback-title">The Verdict</h1>
          <div class="act-card">
            <div class="eyebrow">Filed under</div>
            <h1>{view.wager!.category}</h1>
            <p>Place your bets.</p>
          </div>
          <Timer view={view} skew={skew} />
          <Ready view={view} done={view.wager!.doneIds} />
        </div>
      );
    case 'vote':
      return (
        <div class="tv-clue">
          <h1 class="center">Story of the night</h1>
          <VoteCards view={view} />
          <Timer view={view} skew={skew} />
          <Ready view={view} done={view.vote!.doneIds} />
        </div>
      );
    case 'over':
      return <Finale view={view} />;
  }
}

export function Tv({ code }: { code: string }) {
  const room = useRoom(code, null);
  const [started, setStarted] = useState(false);
  const [rect, setRect] = useState<Rect | null>(null);
  const { view } = room;
  const result = view?.result ?? null;
  const revealed = useSuspense(result?.id ?? null, view?.phase === 'rapsheet' ? 1400 : 2400, started);
  useImpact(result, revealed, started);
  useCues(started ? view : null, true);
  useScene(view ? sceneFor(view, rect) : { kind: 'ambient', mood: 'lobby' });
  const track = started && view ? trackFor(view) : null;
  useEffect(() => music(track), [track, audio.muted]);
  useEffect(() => () => music(null), []);
  const left = useCountdown(view?.deadline ?? null, room.skew);
  useTicks(left, started && view?.phase === 'clue');

  const side = !!view && !['lobby', 'intro', 'over', 'q_break'].includes(view.phase);
  return (
    <>
      <Backdrop high />
      {room.gone ? (
        <main class="page"><Notice title="Show not found"><a href="/">Home</a></Notice></main>
      ) : !view ? (
        <main class="page"><Notice title="Connecting…" /></main>
      ) : (
        <main class={side ? 'tv with-side' : 'tv'}>
          <header>
            {view.phase !== 'lobby' && <Wordmark />}
            <span class="grow" />
            {view.phase !== 'lobby' && <span class="pill">Join: {location.host}/p/{view.code}</span>}
            {!started && (
              <button class="cta" onClick={() => { unlockAudio(); setStarted(true); sfx.act(); }}>🔊 Turn on the sound</button>
            )}
            <Toggles />
            <button class="icon" aria-label="Full screen" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())}>⛶</button>
          </header>
          <section class="stage" key={`${view.phase}${setting3d.on}`}><Screen view={view} skew={room.skew} revealed={revealed} onRect={(r) => setRect((old) => (old?.join() === r.join() ? old : r))} /></section>
          {side && (
            <aside class="panel">
              <Scores view={view.result && !revealed ? hold(view) : view} compact={view.players.length > 9} />
            </aside>
          )}
          <Reactions view={view} reactions={room.reactions} />
        </main>
      )}
    </>
  );
}

/** Scores as they stood before the answer on screen, so they don't spoil it. */
function hold(view: View): View {
  const r = view.result!;
  return {
    ...view,
    players: view.players.map((p) => ({
      ...p,
      score: p.score - (r.rows.find((x) => x.playerId === p.id)?.delta ?? 0) - (p.id === r.authorId ? r.authorDelta + r.frameBonus : 0),
    })),
  };
}
