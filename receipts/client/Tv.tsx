import { BASE } from './base.ts';
// The big screen: read-only and safe to screen-share. It never learns a secret early.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { FINALE, type ActKind, type View } from '../shared/types.ts';
import { line, verdictLine } from './lines.ts';
import { ACT_NAMES } from './Lobby.tsx';
import { joinLink, useAwake, useCountdown, useRoom, type Room } from './lib.ts';
import { heading, PinReveal, SET_TITLES, VoteCards } from './Play.tsx';
import { audio, music, riser, sfx, unlockAudio, useCues, useTicks, type Track } from './sound.ts';
import { Backdrop, setting3d, stage, useScene, type Actor, type Drama, type Mood3, type Rect, type Scene3D } from './stage.tsx';
import {
  Avatar, AwardCards, byId, DoubledDown, Leaderboard, Notice, pts, ranked, Reactions, Receipt, RecapList, SlowText, Timer,
  Restored, Toggles, Unmask, useFit, useImpact, useReveal, Wordmark, type Reveal,
} from './ui.tsx';

type FinalePage = 'over' | 'third' | 'second' | 'blackout' | 'winner' | 'awards' | 'recap';
/** How many places have been announced by each stage of the ending. */
const PLACES: Partial<Record<FinalePage, number>> = { over: 0, third: 1, second: 2, blackout: 2, winner: 3 };

/** How each moment is lit and shot. */
function dramaFor(view: View, reveal: Reveal, page: FinalePage): Drama {
  const trial = view.clue?.onTrialIds[0];
  switch (view.phase) {
    case 'intro': return { dim: view.act?.kind === 'final' ? 0.55 : 0.2 };
    case 'board': return { dim: 0, focus: view.pickerId };
    case 'fill': return { dim: 0.3 };
    case 'judge': return { dim: view.judge!.stage === 'named' ? 0.35 : 0.5 };
    case 'clue': return view.act?.kind === 'final' ? { dim: 0.68 } : trial ? { dim: 0.55, focus: trial, push: 0.25 } : { dim: 0.32 };
    case 'match': return { dim: 0.3, focus: view.match?.targetId };
    case 'match_reveal': return view.matchReveal!.step < view.matchReveal!.items.length ? { dim: 0.45 } : { dim: 0 };
    case 'wager': return { dim: 0.6 };
    case 'reveal': case 'rapsheet': {
      const last = reveal.doubled[reveal.doubled.length - 1];
      if (reveal.stage === 'answers') return { dim: view.act?.kind === 'final' ? 0.85 : 0.6, push: 0.2 };
      if (reveal.stage === 'doubled') return { dim: 0.88, focus: last, push: 0.7 };
      if (reveal.stage === 'rising') return { dim: 0.94, focus: last, push: 1 };
      return { dim: 0.12, focus: view.result?.authorId, push: 0.15 };
    }
    case 'over': return page === 'blackout' ? { dim: 1, push: 0.6 } : page === 'winner' || page === 'awards' || page === 'recap' ? { dim: 0 } : { dim: 0.62, push: 0.2 };
    default: return { dim: 0 };
  }
}

function sceneFor(view: View, rect: Rect | null, page: string): Scene3D {
  switch (view.phase) {
    case 'lobby': return { kind: 'ring', mood: 'lobby', title: 'RECEIPTS', players: view.players.filter((p) => view.open && p.online).map(({ name, color, face }) => ({ name, color, face })) };
    case 'intro': return { kind: 'title', mood: view.act!.kind === 'final' ? 'tense' : view.act!.kind === 'board' ? 'board' : view.act!.kind, title: view.act!.title.toUpperCase(), y: 2.3, size: 0.26 };
    // The podium makes way for the trophies and the look back, or they'd be standing in each other.
    case 'over': {
      const shown = PLACES[page as FinalePage];
      return shown === undefined ? { kind: 'ambient', mood: 'win' } : { kind: 'podium', mood: shown === 3 ? 'win' : 'tense', players: ranked(view).slice(0, 3), shown };
    }
    case 'reveal': case 'rapsheet': case 'match_reveal': return { kind: 'ambient', mood: 'reveal' };
    case 'wager': return { kind: 'title', mood: 'tense', title: 'THE VERDICT', y: 3.6, size: 0.2 };
    case 'vote': return { kind: 'ambient', mood: 'win' };
    case 'board': return rect ? { kind: 'board', mood: 'board', columns: view.board!.columns, rect } : { kind: 'ambient', mood: 'board' };
    case 'clue': return { kind: 'ambient', mood: view.act?.kind === 'final' ? 'tense' : view.act?.kind === 'speed' ? 'speed' : 'board', picked: view.clue!.id };
    default: return { kind: 'ambient', mood: view.act?.kind === 'final' ? 'tense' : view.act?.kind === 'speed' ? 'speed' : view.act?.kind === 'match' ? 'match' : 'board' };
  }
}

/** What every player on the stage is up to. */
function castFor(view: View, reveal: Reveal, page: string): Actor[] {
  const { result } = view;
  const row = (id: string) => result?.rows.find((r) => r.playerId === id);
  const top = ranked(view).slice(0, 3);
  const places = view.phase === 'over' ? PLACES[page as FinalePage] : undefined;
  // Whoever has been called up is on the podium.
  const podium = places === undefined ? null : new Set(top.filter((_, i) => top.length - i <= places).map((p) => p.id));
  const done = new Set(view.clue?.answeredIds ?? view.fill?.doneIds ?? view.match?.doneIds ?? view.wager?.doneIds ?? view.vote?.doneIds ?? []);
  const mood = (id: string, online: boolean): { mood: Mood3; star?: boolean } => {
    if (!online) return { mood: 'asleep' };
    switch (view.phase) {
      case 'lobby': return { mood: 'dance' };
      case 'over': return { mood: places !== undefined && places < 3 ? (page === 'blackout' ? 'nervous' : 'watch') : 'dance' };
      case 'intro': return { mood: 'cheer' };
      case 'board': return id === view.pickerId ? { mood: 'pick', star: true } : { mood: 'idle' };
      case 'clue': case 'fill': case 'match': case 'wager': case 'vote':
        if (view.clue?.onTrialIds.includes(id) || view.match?.targetId === id) return { mood: 'nervous', star: true };
        return { mood: done.has(id) ? 'ready' : 'think' };
      // Nobody can be seen to have voted, or to be the one who can't: that would be the author of the guess.
      case 'judge': return { mood: !view.judge!.byIds.includes(id) ? 'watch' : view.judge!.right ? 'cheer' : 'sad', star: view.judge!.byIds.includes(id) };
      case 'reveal': case 'rapsheet':
        if (reveal.stage !== 'shown') return reveal.doubled.includes(id) ? { mood: reveal.stage === 'rising' ? 'nervous' : 'swagger', star: true } : { mood: 'watch' };
        if (result?.authorId === id) return { mood: 'caught', star: true };
        return { mood: !row(id) ? 'idle' : row(id)!.delta > 0 ? 'cheer' : row(id)!.pick ? 'sad' : 'idle' };
      case 'match_reveal': {
        const { items, step, sweptIds, gains } = view.matchReveal!;
        if (items.some((i) => i.open && i.authorId === id) && step < items.length) return { mood: 'caught' };
        if (step < items.length) return { mood: 'watch' };
        return { mood: sweptIds.includes(id) || (gains[id] ?? 0) > 0 ? 'cheer' : 'sad' };
      }
    }
  };
  return view.players
    .filter((p) => (view.phase !== 'lobby' || (view.open && p.online)) && !podium?.has(p.id))
    .map((p) => ({ id: p.id, name: p.name, color: p.color, face: p.face, ...mood(p.id, p.online) }));
}

/** What each kind of round sounds like, all the way through: its title, its questions and its answers. */
const ROUND: Record<ActKind, Track> = { board: 'pick', speed: 'rush', match: 'think', final: 'verdict' };

/** Only a paused show is silent. */
function trackFor(view: View, page: FinalePage): Track {
  if (view.paused) return null;
  switch (view.phase) {
    case 'lobby': case 'vote': return 'house';
    // Waits its turn behind the fanfare.
    case 'over': return page === 'winner' || page === 'awards' || page === 'recap' ? 'victory' : page === 'blackout' ? null : 'verdict';
    case 'wager': return 'verdict';
    case 'clue': return view.act?.kind === 'board' ? 'clue' : ROUND[view.act?.kind ?? 'board'];
    default: return ROUND[view.act?.kind ?? 'board'];
  }
}

function Ready({ view, done, without = [] }: { view: View; done: string[]; without?: (string | null)[] }) {
  return (
    <div class="ready">
      {view.players.filter((p) => (p.online || done.includes(p.id)) && !without.includes(p.id)).map((p) => (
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

/** The ending: the places from third up, then the trophies, then the confessions. */
function Finale({ view, onPage, live, loud }: { view: View; onPage: (page: FinalePage) => void; live: boolean; loud: boolean }) {
  // Someone who reloads afterwards has seen the ceremony.
  const [page, setPage] = useState<FinalePage>(live ? 'over' : 'winner');
  const [, second, third] = ranked(view);
  const winner = ranked(view)[0]!;
  useEffect(() => {
    if (!live) return;
    const timers = ([['third', FINALE.third], ['second', FINALE.second], ['blackout', FINALE.blackout], ['winner', FINALE.winner]] as const).map(([to, at]) => setTimeout(() => setPage(to), at));
    return () => timers.forEach(clearTimeout);
  }, []);
  useEffect(() => {
    onPage(page);
    if (page === 'over' && loud) sfx.act();
    if (page === 'third' || page === 'second') {
      stage.shake();
      if (loud) sfx.stamp();
    }
    if (page === 'blackout' && loud) sfx.drumroll();
    if (page === 'winner' && live) {
      stage.shake();
      stage.burst('confetti');
      stage.burst('fireworks', 18);
      if (loud) { sfx.fanfare(); sfx.applause(); }
      const t = setTimeout(() => stage.burst('coins'), 1800);
      return () => clearTimeout(t);
    }
    if (page === 'awards' && loud) sfx.award();
  }, [page]);
  // Then round and round: trophies, stories, and the winner again. A show ended early may have none.
  useEffect(() => {
    if (!['winner', 'awards', 'recap'].includes(page)) return;
    const loop = (['winner', 'awards', 'recap'] as const).filter((p) => p === 'winner' || view[p]?.length);
    const t = setTimeout(() => setPage(loop[(loop.indexOf(page as 'winner') + 1) % loop.length]!), page === 'winner' ? 14_000 : 11_000);
    return () => clearTimeout(t);
  }, [page]);
  const place = page === 'third' ? third : page === 'second' ? second : page === 'winner' ? winner : null;
  return (
    <div class={`finale ${PLACES[page] !== undefined ? 'winner' : page}`}>
      {page === 'over' && <div class="act-card"><h1>It’s over.</h1><p class="caption">Some of you did well. Some of you did this.</p></div>}
      {page === 'blackout' && <div class="act-card"><h2>And the winner is…</h2></div>}
      {place && (
        <>
          <div class="act-card" key={page}><div class="eyebrow">{page === 'winner' ? 'And the winner is' : page === 'second' ? 'In second place. So close.' : 'In third place'}</div><h1>{place.name}</h1>{page !== 'winner' && <p>{pts(place.score)} points</p>}</div>
          {page === 'winner' && <Leaderboard view={view} compact />}
        </>
      )}
      {page === 'awards' && <AwardCards view={view} awards={view.awards!} />}
      {page === 'recap' && (
        <>
          <h2>{view.bestStory ? '♥ Story of the night' : 'The semester, unredacted'}</h2>
          <RecapList view={view} items={view.bestStory ? [view.bestStory] : view.recap!.slice(0, 3)} />
        </>
      )}
    </div>
  );
}

function Screen({ view, skew, reveal, onRect, onPage, live, loud, leader }: { live: boolean; loud: boolean; leader: string | null; view: View; skew: number; reveal: Reveal; onRect: (rect: Rect) => void; onPage: (page: FinalePage) => void }) {
  const revealed = reveal.stage === 'shown';
  const picker = byId(view, view.pickerId);
  switch (view.phase) {
    case 'lobby': {
      const link = joinLink(view.code, view.origin);
      return (
        <div class="tv-lobby">
          <div class="panel join-card">
            <img class="qr" src={`${BASE}/qr.svg?text=${encodeURIComponent(link)}`} alt={`QR code for ${link}`} />
            <div class="code">{view.code}</div>
            <div class="tv-link">{link.replace(/^https?:\/\//, '')}</div>
          </div>
          <div class="tv-cast">
            {!view.open && <h2>Doors open soon</h2>}
            <div class="counter"><b key={view.storyTotal}>{view.storyTotal}</b> confessions filed</div>
            <ul class="cast">
              {view.players.map((p) => (
                <li key={p.id} class={p.online ? '' : 'offline'}>
                  <Avatar player={p} size="clamp(36px, 6vmin, 96px)" />
                  <b>{p.name}</b>
                  <small class={p.storyCount ? 'good' : 'muted'}>{p.storyCount}</small>
                </li>
              ))}
            </ul>
            {view.plan && (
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
            <p class="caption">{line('board', `board ${view.turn}`)}</p>
          </div>
          <Timer view={view} skew={skew} />
          <TvBoard columns={view.board!.columns} onRect={onRect} />
        </>
      );
    case 'fill': {
      const fill = view.fill!;
      return (
        <div class="tv-clue" key={fill.id}>
          <div class="tv-clue-main">
            <Receipt category={fill.category} value={fill.special ? `⚡ DOUBLE TROUBLE ${pts(fill.value)}` : pts(fill.value)} text={fill.text} photo={fill.photo} />
            <div class="suspects-wall judging">
              <h2>What's under the ink?</h2>
              <p class="tv-hint">Type your guess on your phone.</p>
              <p class="caption">{line('redacted', fill.id)}</p>
            </div>
          </div>
          <Timer view={view} skew={skew} />
          <Ready view={view} done={fill.doneIds} />
        </div>
      );
    }
    case 'judge': {
      const judge = view.judge!;
      const writers = judge.byIds.map((id) => byId(view, id)).filter((p) => !!p);
      return (
        <div class="tv-clue" key={judge.id}>
          <div class="tv-clue-main">
            <Receipt category={judge.category} value={judge.special ? `⚡ DOUBLE TROUBLE ${pts(judge.value)}` : pts(judge.value)} text={<Restored result={{ text: judge.text, blank: judge.blank, style: 'redacted' }} />} photo={judge.photo} />
            <div class="suspects-wall judging" key={`${judge.number}${judge.stage}`}>
              {judge.stage === 'truth' ? (
                <><h2>It really was</h2><ul class="tv-options"><li>{judge.blank}</li></ul></>
              ) : (
                <>
                  <p class="tv-hint">Guess {judge.number} of {judge.of}</p>
                  <ul class="tv-options"><li>{judge.guess}</li></ul>
                  {judge.stage === 'vote' ? (
                    <><h2>Did they get it?</h2><p class="tv-hint">{judge.votes} of {judge.voters} votes in</p></>
                  ) : (
                    <>
                      <div class={judge.right ? 'banner lime' : 'banner pink'}>{judge.right ? '✓ Got it' : '✕ Nope'}{judge.yes + judge.no > 0 && ` · ${judge.yes} yes, ${judge.no} no`}</div>
                      <div class="wall small">{writers.map((p, i) => <div class="mugshot" key={p.id} style={{ '--i': i }}><Avatar player={p} size="calc(clamp(52px, 13vmin, 190px) * var(--fit, 1))" /><b>{p.name}</b></div>)}</div>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
          {judge.stage === 'vote' && <Timer view={view} skew={skew} />}
        </div>
      );
    }
    case 'clue': {
      const clue = view.clue!;
      const accused = byId(view, clue.accusedId);
      const wall = accused ? [accused.id] : clue.suspects;
      return (
        <div class={`tv-clue is-${clue.style}`} key={clue.id}>
          <div class="tv-clue-main">
            <Receipt
              category={clue.number ? `${clue.category} · ${clue.number}/${clue.of}` : clue.category}
              value={clue.special ? `⚡ DOUBLE TROUBLE ${pts(clue.value)}` : pts(clue.value)}
              text={clue.style === 'slow' ? <SlowText view={view} skew={skew} text={clue.text} /> : clue.text}
              photo={clue.photo}
            />
            <div class="suspects-wall">
              <h2>{heading(view)}</h2>
              {!clue.number && <p class="caption">{line(clue.style === 'who' ? 'clue' : clue.style, clue.id)}</p>}
                <div class={`wall n${wall.length}`}>
                  {wall.map((id, i) => {
                    const p = byId(view, id);
                    return p ? (
                      <div class="mugshot" key={id} style={{ '--i': i }}>
                        <Avatar player={p} size={wall.length < 3 ? 'calc(clamp(90px, 25vmin, 340px) * var(--fit, 1))' : 'calc(clamp(52px, 13vmin, 190px) * var(--fit, 1))'} />
                        <b>{p.name}</b>
                      </div>
                    ) : null;
                  })}
                </div>
            </div>
          </div>
          <Timer view={view} skew={skew} />
          <Ready view={view} done={clue.answeredIds} without={clue.onTrialIds} />
        </div>
      );
    }
    case 'reveal':
    case 'rapsheet':
      return view.result ? (
        <>
          {view.rapsheet && <div class="eyebrow center">Rap sheet {view.rapsheet.number} of {view.rapsheet.of}</div>}
          {reveal.stage === 'doubled' || reveal.stage === 'rising' ? <DoubledDown view={view} reveal={reveal} /> : <Unmask key={view.result.id} view={view} revealed={revealed} caption={revealed ? verdictLine(view, leader) : line('answers', `said ${view.result.id}`)} />}
        </>
      ) : null;
    case 'match': {
      const match = view.match!;
      const target = byId(view, match.targetId);
      const wall = match.style === 'match' ? match.suspects : target ? [target.id] : [];
      return (
        <div class="tv-clue">
          <h2 class="center">{SET_TITLES[match.style](target?.name ?? 'theirs')}</h2>
          <p class="caption">{line('match', `match ${view.turn}`)}</p>
          <div class="pin-reveal">
            {match.stories.map((s, i) => <Receipt key={s.id} category={s.category} value={`#${i + 1}`} text={s.text} photo={s.photo} />)}
          </div>
          <div class="wall small">
            {wall.map((id, i) => {
              const p = byId(view, id);
              return p ? <div class="mugshot" key={id} style={{ '--i': i }}><Avatar player={p} size="calc(11vmin * var(--fit, 1))" /><b>{p.name}</b></div> : null;
            })}
          </div>
          <Timer view={view} skew={skew} />
          <Ready view={view} done={match.doneIds} without={[match.targetId]} />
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
            <p>Place your bets. The sooner you lock in, the more it pays.</p>
            <p class="caption">{line('wager', `wager ${view.turn}`)}</p>
          </div>
          <Timer view={view} skew={skew} />
          <Ready view={view} done={view.wager!.doneIds} />
        </div>
      );
    case 'vote':
      return (
        <div class="tv-clue">
          <h1 class="center">Story of the night</h1>
          <p class="caption">{line('vote', `vote ${view.turn}`)}</p>
          <VoteCards view={view} />
          <Timer view={view} skew={skew} />
          <Ready view={view} done={view.vote!.doneIds} />
        </div>
      );
    case 'over':
      return <Finale view={view} onPage={onPage} live={live} loud={loud} />;
  }
}

/** Shown only on a screen signed in as the show's creator. */
function Controls({ view, room }: { view: View; room: Room }) {
  const send = (type: 'pause' | 'next' | 'revealNow' | 'skip' | 'skipRound' | 'end') => () => room.send({ type });
  if (view.phase === 'lobby' || view.phase === 'over') return null;
  const showing = ['intro', 'reveal', 'rapsheet', 'match_reveal'].includes(view.phase);
  return (
    <>
      <button class="icon" aria-label={view.paused ? 'Resume' : 'Pause'} onClick={send('pause')}>{view.paused ? '▶' : '⏸'}</button>
      <button class="icon" aria-label={showing ? 'Next' : "Time's up"} disabled={view.paused} onClick={send(showing ? 'next' : 'revealNow')}>⏭</button>
      {['clue', 'fill', 'judge'].includes(view.phase) && <button class="icon" aria-label="Skip this story" title="Skip this story" disabled={view.paused} onClick={send('skip')}>⏩</button>}
      {view.phase !== 'vote' && <button class="tiny" disabled={view.paused} onClick={send('skipRound')}>Skip round ⏭</button>}
      <button class="icon" aria-label="End the show" title="End the show" onClick={() => confirm('End the show now and go to the results?') && room.send({ type: 'end' })}>⏹</button>
    </>
  );
}

export function Tv({ code }: { code: string }) {
  const room = useRoom(code, null);
  const [started, setStarted] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [rect, setRect] = useState<Rect | null>(null);
  const { view } = room;
  useAwake(true);
  const result = view?.result ?? null;
  const [page, setPage] = useState<FinalePage>('over');
  const live = useRef(false);
  if (view && view.phase !== 'over') live.current = true;
  // Who was winning before the answer on screen, to notice when that changes.
  const leader = useRef<string | null>(null);
  if (view && !view.result) leader.current = [...view.players].sort((a, b) => b.score - a.score)[0]?.id ?? null;
  const [urgent, setUrgent] = useState(false);
  const reveal = useReveal(view, room.skew, (r, left) => {
    if (!started) return;
    if (r.stage === 'answers') sfx.drumroll();
    if (r.stage === 'doubled') {
      stage.shake();
      sfx.doubleDown();
      // One long climb under all of it, however many there are.
      if (r.doubled.length === 1) riser(left / 1000);
    }
  });
  const revealed = reveal.stage === 'shown';
  useImpact(result, revealed, started, view);
  useCues(started ? view : null, true);
  useScene(view ? sceneFor(view, rect, page) : { kind: 'ambient', mood: 'lobby' });
  const actors = view ? castFor(view, reveal, page) : [];
  const floor: [number, number] = !view || view.phase === 'intro' ? [0.05, 0.95] : view.phase === 'lobby' ? [0.27, 1] : view.phase === 'over' ? [0, 1] : [0, 0.8];
  const drama = view ? { ...dramaFor(view, reveal, page), pulse: urgent && ['clue', 'fill', 'match', 'wager', 'vote'].includes(view.phase) } : { dim: 0 };
  useEffect(() => stage.drama(drama), [JSON.stringify(drama)]);
  const cast = JSON.stringify([actors, floor]);
  useEffect(() => stage.cast(actors, floor), [cast]);
  const track = started && view ? trackFor(view, page) : null;
  useEffect(() => music(track), [track, audio.muted]);
  useEffect(() => () => music(null), []);

  const fitted = useFit<HTMLElement>(view ? [view.phase, view.turn, reveal.stage, reveal.doubled.length, page, setting3d.on, view.matchReveal?.step, view.players.filter((p) => p.online).length].join() : '');
  const solid = useCallback((el: HTMLElement | null) => stage.ui(el), []);
  const side = !!view && !['lobby', 'intro', 'over'].includes(view.phase);
  return (
    <>
      <Backdrop high onReady={() => setLoaded(true)} />
      <div class={loaded ? 'loading done' : 'loading'} aria-hidden={loaded} role="status">
        <Wordmark big />
        <div class="loading-bar"><i /></div>
        <p>Setting the stage…</p>
      </div>
      {view && <Ticks loud={started} view={view} skew={room.skew} onUrgent={setUrgent} />}
      {room.gone === 'private' ? (
        <main class="page"><Notice title="The big screen is for the host"><p>Sign in on this computer with the account that made the show, then come back to this page.</p><div class="row center"><a class="button cta" href="/" target="_blank" rel="noreferrer">Sign in</a><button onClick={() => location.reload()}>Try again</button></div><p class="muted">Here to play? <a href={`${BASE}/p/${code}`}>Join from your phone</a> instead.</p></Notice></main>
      ) : room.gone ? (
        <main class="page"><Notice title="Show not found"><a href={`${BASE}/`}>Home</a></Notice></main>
      ) : !view ? (
        <main class="page"><Notice title="Connecting…" /></main>
      ) : (
        <main class={side ? 'tv with-side' : 'tv'} ref={solid}>
          <header>
            {view.phase !== 'lobby' && <Wordmark />}
            <span class="grow" />
            {!room.connected && <span class="pill" role="status">Reconnecting…</span>}
            {view.phase !== 'lobby' && <span class="pill">Join: {joinLink(view.code, view.origin).replace(/^https?:\/\//, '')}</span>}
            {!started && (
              <button class="cta" onClick={() => { unlockAudio(); setStarted(true); sfx.act(); }}>🔊 Turn on the sound</button>
            )}
            {view.canRun && <Controls view={view} room={room} />}
            <Toggles sound={started} />
            <button class="icon" aria-label="Full screen" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())}>⛶</button>
          </header>
          <section class="stage" ref={fitted} key={`${view.phase}${setting3d.on}`}><Screen view={view} skew={room.skew} reveal={reveal} live={live.current} loud={started} leader={leader.current} onPage={setPage} onRect={(r) => setRect((old) => (old?.join() === r.join() ? old : r))} /></section>
          {side && (
            <aside class="panel">
              <Leaderboard view={view.result && !revealed ? hold(view) : view} compact={view.players.length > 9} />
            </aside>
          )}
          <Reactions view={view} reactions={room.reactions} />
        </main>
      )}
    </>
  );
}

/** The last few seconds of a question. On its own, so the clock doesn't redraw the whole screen. */
function Ticks({ view, skew, loud, onUrgent }: { view: View; skew: number; loud: boolean; onUrgent: (on: boolean) => void }) {
  const left = useCountdown(view.deadline, skew);
  useTicks(left, loud && ['clue', 'fill', 'match', 'wager', 'vote'].includes(view.phase));
  const urgent = left !== null && left < 5500 && !view.paused;
  useEffect(() => onUrgent(urgent), [urgent]);
  return null;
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
