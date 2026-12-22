// The in-game phone screen. It shows everything needed to play, so a TV is optional.
import { useEffect, useState } from 'preact/hooks';
import { BEST_STORY_BONUS, REACTIONS, type View } from '../shared/types.ts';
import { useCountdown, type Room } from './lib.ts';
import { ClassicPlay, classicScene, Scores } from './Classic.tsx';
import { sfx, useCues, useTicks } from './sound.ts';
import { stage, useScene, type Scene3D } from './stage.tsx';
import {
  Avatar, AwardCards, byId, Leaderboard, pts, ranked, Receipt, RecapList, signed, Timer, Toggles,
  Unmask, useImpact, useSuspense,
} from './ui.tsx';

function Lineup({ view, suspects, picked, onPick }: { view: View; suspects: string[]; picked: string | null; onPick: (id: string) => void }) {
  return (
    <div class="lineup">
      {suspects.map((id, i) => {
        const p = byId(view, id);
        if (!p) return null;
        const self = id === view.me!.id;
        return (
          <button
            key={id}
            class={`suspect tilt${picked === id ? ' picked' : ''}`}
            style={{ '--i': i }}
            disabled={self || !!picked}
            onClick={() => { sfx.lock(); navigator.vibrate?.(25); onPick(id); }}
          >
            <Avatar player={p} size={52} />
            <span>{self ? 'You' : p.name}</span>
          </button>
        );
      })}
    </div>
  );
}

function Guessing({ view, room }: { view: View; room: Room }) {
  const [allIn, setAllIn] = useState(false);
  const clue = view.clue!;
  const value = pts(clue.value);
  return (
    <>
      <Receipt
        category={view.act?.kind === 'speed' ? `${clue.category} · ${clue.number}/${clue.of}` : clue.category}
        value={clue.special ? `⚡ ${value}` : value}
        text={clue.text}
        photo={clue.photo}
      />
      <Timer view={view} skew={room.skew} />
      {clue.isMine && <div class="banner pink">🤫 This one's yours. Frame somebody.</div>}
      {view.act?.kind === 'board' && view.me!.allIns > 0 && !clue.myPick && (
        <button class={allIn ? 'allin on' : 'allin'} aria-pressed={allIn} onClick={() => { sfx.coins(); setAllIn(!allIn); }}>
          💰 All in <small>double if right, −{value} if wrong · {view.me!.allIns} left</small>
        </button>
      )}
      <h2 class="center">{clue.myPick ? `Locked. ${clue.answeredIds.length}/${view.players.length} in` : 'Who did this?'}</h2>
      <Lineup view={view} suspects={clue.suspects} picked={clue.myPick} onPick={(pick) => room.send({ type: 'guess', pick, allIn })} />
    </>
  );
}

function PinUp({ view, room }: { view: View; room: Room }) {
  const match = view.match!;
  const done = match.doneIds.includes(view.me!.id);
  const placed = Object.keys(match.myPicks).length;
  return (
    <>
      <Timer view={view} skew={room.skew} />
      {done ? (
        <div class="panel center"><h2>Pinned.</h2><p class="muted">{match.doneIds.length}/{view.players.length} finished</p></div>
      ) : (
        <>
          <h2 class="center">Pin each story on someone</h2>
          {match.stories.map((s, i) => (
            <Receipt key={s.id} category={s.category} value={`#${i + 1}`} text={s.text} photo={s.photo}>
              {s.mine && <div class="banner pink">🤫 Yours. Pin someone else to stay hidden.</div>}
              <div class="pins">
                {match.suspects.map((id) => {
                  const p = byId(view, id);
                  if (!p) return null;
                  return (
                    <button
                      key={id}
                      class={match.myPicks[s.id] === id ? 'pin on' : 'pin'}
                      aria-pressed={match.myPicks[s.id] === id}
                      disabled={id === view.me!.id}
                      onClick={() => { sfx.select(); room.send({ type: 'match', storyId: s.id, pick: id }); }}
                    >
                      <Avatar player={p} size={34} />
                      <span>{id === view.me!.id ? 'You' : p.name}</span>
                    </button>
                  );
                })}
              </div>
            </Receipt>
          ))}
          <button class="cta" disabled={!placed} onClick={() => { sfx.lock(); room.send({ type: 'matchDone' }); }}>Lock in {placed} of {match.stories.length}</button>
        </>
      )}
    </>
  );
}

export function PinReveal({ view }: { view: View }) {
  const reveal = view.matchReveal!;
  useEffect(() => {
    if (!reveal.step) return;
    sfx.stamp();
    stage.shake();
    if (reveal.step === reveal.items.length) stage.burst('confetti');
  }, [reveal.step]);
  return (
    <div class="pin-reveal">
      {reveal.items.map((item) => {
        const author = byId(view, item.authorId);
        const right = author && item.myPick === author.id;
        return (
          <Receipt key={item.id} category={author ? 'Solved' : 'Sealed'} text={item.text} photo={item.photo} stamp={author ? author.name : undefined}>
            {author && (
              <footer>
                <Avatar player={author} size={34} />
                <span>{item.correctIds.length ? `${item.correctIds.length} got it` : 'Fooled everyone'}</span>
                {view.me && item.myPick && author.id !== view.me.id && <b class={right ? 'good' : 'neg'}>{right ? '✓ you' : '✕ you'}</b>}
              </footer>
            )}
          </Receipt>
        );
      })}
    </div>
  );
}

function Wager({ view, room }: { view: View; room: Room }) {
  const wager = view.wager!;
  const [amount, setAmount] = useState(Math.round(wager.max / 2));
  return (
    <>
      <div class="panel center stack">
        <div class="eyebrow">The last confession is filed under</div>
        <h1>{wager.category}</h1>
      </div>
      <Timer view={view} skew={room.skew} />
      {wager.mine !== null ? (
        <p class="center">You bet <b>{pts(wager.mine)}</b>. {wager.doneIds.length}/{view.players.length} in.</p>
      ) : (
        <form class="panel stack center" onSubmit={(e) => { e.preventDefault(); sfx.coins(); room.send({ type: 'wager', amount }); }}>
          <div class="wager-amount">{pts(amount)}</div>
          <input type="range" min={0} max={wager.max} step={10} value={amount} onInput={(e) => { setAmount(Number(e.currentTarget.value)); sfx.tick(); }} aria-label="Wager" />
          <div class="row">
            <button type="button" onClick={() => setAmount(0)}>Chicken (0)</button>
            <button type="button" onClick={() => { sfx.coins(); setAmount(wager.max); }}>💰 Everything</button>
          </div>
          <button class="cta">Lock my bet</button>
        </form>
      )}
    </>
  );
}

export function VoteCards({ view, onVote }: { view: View; onVote?: (id: string) => void }) {
  const vote = view.vote!;
  return (
    <div class="vote-grid">
      {vote.items.map((item, i) => {
        const author = byId(view, item.authorId);
        const mine = item.authorId === view.me?.id;
        return (
          <button key={item.id} class={`vote-card tilt${vote.myVote === item.id ? ' on' : ''}`} style={{ '--i': i }} disabled={!onVote || mine} onClick={() => onVote?.(item.id)}>
            <p>{item.text}</p>
            {item.photo && <img src={`/uploads/${item.photo}`} alt="" />}
            <span>{author && <Avatar player={author} size={24} />} {author?.name}{vote.myVote === item.id && ' · ♥ your pick'}</span>
          </button>
        );
      })}
    </div>
  );
}

function HostBar({ view, room }: { view: View; room: Room }) {
  const [open, setOpen] = useState(false);
  const reveals = ['reveal', 'rapsheet', 'match_reveal'].includes(view.phase);
  const quizWaits = ['q_break', 'q_reveal', 'q_final_reveal'].includes(view.phase);
  return (
    <nav class="hostbar" aria-label="Host controls">
      {open && (
        <div class="hostpanel panel stack">
          {ranked(view).map((p) => (
            <div class="row" key={p.id}>
              <span class="grow">{p.name} · {pts(p.score)}{!p.online && ' (away)'}</span>
              <button class="tiny" onClick={() => room.send({ type: 'adjust', playerId: p.id, delta: -100 })}>−100</button>
              <button class="tiny" onClick={() => room.send({ type: 'adjust', playerId: p.id, delta: 100 })}>+100</button>
              {p.id !== view.me!.id && <button class="tiny" aria-label={`Remove ${p.name}`} onClick={() => confirm(`Remove ${p.name}?`) && room.send({ type: 'kick', playerId: p.id })}>✕</button>}
            </div>
          ))}
          <a class="button" href={`/tv/${view.code}`} target="_blank" rel="noreferrer">📺 Open big screen</a>
          <button onClick={() => confirm('End the show now?') && room.send({ type: 'end' })}>End the show</button>
        </div>
      )}
      <button onClick={() => room.send({ type: 'pause' })}>{view.paused ? '▶ Resume' : '⏸'}</button>
      {reveals && view.deadline !== null && <button onClick={() => room.send({ type: 'hold' })}>✋ Hold</button>}
      {(reveals || view.phase === 'intro' || quizWaits) && <button class="primary" onClick={() => room.send({ type: 'next' })}>Next ▶</button>}
      {['board', 'clue', 'match', 'wager', 'vote', 'q_clue', 'q_final_wager', 'q_final_clue'].includes(view.phase) && <button onClick={() => room.send({ type: 'revealNow' })}>⏭ Time's up</button>}
      {['clue', 'q_clue', 'q_wager', 'q_judging'].includes(view.phase) && <button onClick={() => room.send({ type: 'skip' })}>Skip</button>}
      <button aria-expanded={open} aria-label="More host controls" onClick={() => setOpen(!open)}>⋯</button>
    </nav>
  );
}

function sceneFor(view: View): Scene3D {
  if (view.quiz) return classicScene(view);
  if (view.phase === 'over') return { kind: 'podium', mood: 'win', players: ranked(view).slice(0, 3) };
  const mood = view.phase === 'reveal' || view.phase === 'rapsheet' || view.phase === 'match_reveal' ? 'reveal'
    : view.phase === 'wager' || view.act?.kind === 'final' ? 'tense'
    : view.act?.kind === 'speed' ? 'speed' : view.act?.kind === 'match' ? 'match' : 'board';
  return { kind: 'ambient', mood };
}

export function Play({ view, room }: { view: View; room: Room }) {
  const me = view.me!;
  const self = byId(view, me.id)!;
  const result = view.result;
  const revealed = useSuspense(result?.id ?? null, view.phase === 'rapsheet' ? 1400 : 2400, false);
  useCues(view, false);
  useImpact(result, revealed, false);
  useScene(sceneFor(view));
  const left = useCountdown(view.deadline, room.skew);
  useTicks(left, view.phase === 'clue' && !view.clue?.myPick);

  // Personal verdict: a buzz and a jingle for right or wrong.
  const row = result?.rows.find((r) => r.playerId === me.id);
  useEffect(() => {
    if (!revealed || !row?.pick) return;
    if (row.correct) sfx.correct();
    else sfx.wrong();
    navigator.vibrate?.(row.correct ? [30, 40, 30] : 180);
  }, [revealed]);

  // Don't let the header give the answer away during the drumroll.
  const pending = result && !revealed ? (row?.delta ?? 0) + (result.authorId === me.id ? result.authorDelta + result.frameBonus : 0) : 0;
  const rank = ranked(view).findIndex((p) => p.id === me.id) + 1;
  const picker = byId(view, view.pickerId);
  const myPick = view.pickerId === me.id;
  const reactions = (
    <div class="react-bar">
      {REACTIONS.map((emoji) => <button key={emoji} aria-label={`React ${emoji}`} onClick={() => room.send({ type: 'react', emoji })}>{emoji}</button>)}
    </div>
  );
  const holding = view.deadline === null && !view.paused;
  const tellIt = result && result.authorId === me.id && revealed && (
    <div class="panel stack center">
      <h2>Your turn. Explain yourself.</h2>
      <div class="row">
        {!holding && <button onClick={() => room.send({ type: 'hold' })}>✋ Hold the floor</button>}
        <button class="cta" onClick={() => room.send({ type: 'next' })}>Done explaining</button>
      </div>
    </div>
  );

  let body;
  const quizmaster = view.mode === 'classic' && me.isHost;
  if (view.quiz && view.phase !== 'over') body = <ClassicPlay view={view} room={room} />;
  else switch (view.phase) {
    case 'intro':
      body = (
        <div class="act-card" key={view.act!.number}>
          <div class="eyebrow">Act {view.act!.number} of {view.act!.of}</div>
          <h1>{view.act!.title}</h1>
          <p>{view.act!.blurb}</p>
        </div>
      );
      break;
    case 'board':
      body = (
        <>
          <h2 class="center">{myPick ? '👉 Your pick' : `${picker?.name ?? 'Someone'} is picking…`}</h2>
          <Timer view={view} skew={room.skew} />
          <div class="tiles" style={{ gridTemplateColumns: `repeat(${view.board!.columns.length}, minmax(0, 1fr))` }}>
            {view.board!.columns.map((col, x) => (
              <div class="column" key={x}>
                <div class="column-title">{col.title}</div>
                {col.tiles.map((t, y) => (
                  <button
                    key={t.id}
                    class={t.used ? 'tile used' : 'tile'}
                    style={{ '--i': x + y }}
                    disabled={t.used || !(myPick || me.isHost)}
                    aria-label={`${col.title} for ${t.value}${t.used ? ', played' : ''}`}
                    onClick={() => room.send({ type: 'pick', tileId: t.id })}
                  >
                    {t.used ? '' : t.value}
                  </button>
                ))}
              </div>
            ))}
          </div>
          <Leaderboard view={view} limit={5} focus={me.id} />
        </>
      );
      break;
    case 'clue':
      body = <Guessing key={view.clue!.id} view={view} room={room} />;
      break;
    case 'reveal':
    case 'rapsheet':
      if (!result) body = <p class="center muted">Next one coming…</p>;
      else {
        body = (
          <>
            {view.rapsheet && <div class="eyebrow center">Rap sheet {view.rapsheet.number} of {view.rapsheet.of}</div>}
            {revealed && row?.pick && <div class={row.correct ? 'banner lime' : 'banner pink'}>{row.correct ? `✓ Nailed it ${signed(row.delta)}` : `✕ Wrong one ${row.delta ? signed(row.delta) : ''}`}</div>}
            <Unmask view={view} revealed={revealed} />
            {tellIt}
            {revealed && reactions}
          </>
        );
      }
      break;
    case 'match':
      body = <PinUp view={view} room={room} />;
      break;
    case 'match_reveal':
      body = (
        <>
          <h2 class="center">{view.matchReveal!.step ? `You made ${signed(view.matchReveal!.gains[me.id] ?? 0)}` : 'Unsealing…'}</h2>
          <PinReveal view={view} />
          {reactions}
        </>
      );
      break;
    case 'wager':
      body = <Wager view={view} room={room} />;
      break;
    case 'vote':
      body = (
        <>
          <div class="center">
            <h1>Story of the night</h1>
            <p class="muted">Vote for your favourite. The winner gets {BEST_STORY_BONUS}.</p>
          </div>
          <Timer view={view} skew={room.skew} />
          <VoteCards view={view} onVote={(storyId) => { sfx.coins(); room.send({ type: 'vote', storyId }); }} />
        </>
      );
      break;
    case 'over': {
      const winner = ranked(view)[0]!;
      body = (
        <>
          <div class="act-card">
            <div class="eyebrow">{quizmaster ? 'That’s a wrap' : `You finished #${rank}`}</div>
            <h1>{view.quiz && view.settings.teams && winner.team !== null ? `${view.teamNames[winner.team]} wins!` : winner.id === me.id ? 'You win!' : `${winner.name} wins!`}</h1>
          </div>
          <Scores view={view} />
          {view.bestStory && (
            <>
              <h2 class="center">♥ Story of the night</h2>
              <RecapList view={view} items={[view.bestStory]} />
            </>
          )}
          <AwardCards view={view} awards={view.awards!} />
          {view.recap && <h2 class="center">The semester, unredacted</h2>}
          {view.recap && <RecapList view={view} items={view.recap} />}
          {me.isHost ? <button class="cta huge" onClick={() => room.send({ type: 'rematch' })}>Run it back</button> : <p class="center muted">Thanks for playing.</p>}
          {reactions}
        </>
      );
      break;
    }
  }

  return (
    <>
      <header class="topbar">
        <Avatar player={self} size={38} />
        <div class="grow">
          <b>{self.name}</b>
          <small>
            {quizmaster ? 'Quizmaster' : view.quiz && view.settings.teams && self.team !== null ? view.teamNames[self.team]
              : `#${rank} of ${ranked(view).length}`}
            {self.streak >= 3 && ` · 🔥 ${self.streak}`}
          </small>
        </div>
        {!quizmaster && <strong class="score" key={self.score - pending}>{pts(self.score - pending)}</strong>}
        <Toggles />
      </header>
      {view.paused && <div class="banner">⏸ Paused</div>}
      <div class="stack phase" key={view.phase}>{body}</div>
      {me.isHost && view.phase !== 'over' && <HostBar view={view} room={room} />}
    </>
  );
}
