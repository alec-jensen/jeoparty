// The in-game phone screen. It shows everything needed to play, so a TV is optional.
import { useState } from 'preact/hooks';
import { REACTIONS, type View } from '../shared/types.ts';
import { money, type Room } from './lib.ts';
import { Avatar, Awards, Board, byId, pendingPoints, Photo, Recap, Reveal, Scoreboard, TimerBar, useSuspense } from './ui.tsx';

function Clue({ view }: { view: View }) {
  const clue = view.clue!;
  return (
    <div class="card clue">
      <div class="eyebrow">{clue.category} · {money(clue.value)}</div>
      {clue.special && view.mode === 'story' && <div class="badge">⚡ Double Trouble</div>}
      <p class="clue-text">{clue.text}</p>
      <Photo name={clue.photo} />
    </div>
  );
}

function Suspects({ view, onPick }: { view: View; onPick: (id: string) => void }) {
  return (
    <div class="suspect-grid">
      {view.players.filter((p) => p.id !== view.me!.id).map((p) => (
        <button key={p.id} onClick={() => onPick(p.id)}>
          <Avatar player={p} size={44} />
          <span>{p.name}</span>
        </button>
      ))}
    </div>
  );
}

function Locked({ view, picked, done, total }: { view: View; picked: string | null; done: number; total: number }) {
  const p = byId(view, picked);
  return (
    <div class="card center stack">
      <div class="eyebrow">Locked in</div>
      {p && <><Avatar player={p} size={64} /><h2>{p.name}</h2></>}
      <div class="muted">{done} of {total} are in…</div>
    </div>
  );
}

function StoryGuess({ view, room }: { view: View; room: Room }) {
  const [double, setDouble] = useState(false);
  const clue = view.clue!;
  if (clue.myPick) return <Locked view={view} picked={clue.myPick} done={clue.answeredIds.length} total={view.players.length} />;
  return (
    <div class="stack">
      <h2 class="center">Who did this?</h2>
      {clue.isMine && <div class="secret">🤫 It's yours. Play it cool and frame someone.</div>}
      {view.me!.chips > 0 && (
        <button class={double ? 'double on' : 'double'} aria-pressed={double} onClick={() => setDouble(!double)}>
          ⚡ Double down <small>2× if right, lose {money(clue.value)} if wrong · {view.me!.chips} left</small>
        </button>
      )}
      <Suspects view={view} onPick={(pick) => room.send({ type: 'guess', pick, double })} />
    </div>
  );
}

function Wager({ max, min, onSubmit, label }: { max: number; min: number; label: string; onSubmit: (n: number) => void }) {
  const [amount, setAmount] = useState(Math.min(max, Math.max(min, Math.round(max / 2))));
  return (
    <form class="card stack center" onSubmit={(e) => { e.preventDefault(); onSubmit(amount); }}>
      <div class="eyebrow">{label}</div>
      <div class="wager-amount">{money(amount)}</div>
      <input type="range" min={min} max={max} step={max > 200 ? 100 : 1} value={amount} onInput={(e) => setAmount(Number(e.currentTarget.value))} aria-label="Wager" />
      <div class="row">
        <button type="button" onClick={() => setAmount(min)}>Min</button>
        <button type="button" onClick={() => setAmount(max)}>All in ({money(max)})</button>
      </div>
      <button class="primary">Lock wager</button>
    </form>
  );
}

function Buzzer({ view, room }: { view: View; room: Room }) {
  const clue = view.clue!;
  const locked = clue.lockedOutIds.includes(view.me!.id);
  return (
    <button
      class={clue.buzzerOpen && !locked ? 'buzzer live' : 'buzzer'}
      disabled={locked}
      // pointerdown, not click: fires the instant a finger lands.
      onPointerDown={(e) => { e.preventDefault(); navigator.vibrate?.(30); room.send({ type: 'buzz' }); }}
      onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) room.send({ type: 'buzz' }); }}
    >
      {locked ? 'Locked out' : clue.buzzerOpen ? 'BUZZ!' : 'Wait…'}
    </button>
  );
}

function FinalAnswer({ room }: { room: Room }) {
  const [text, setText] = useState('');
  return (
    <form class="card stack" onSubmit={(e) => { e.preventDefault(); room.send({ type: 'finalAnswer', text }); }}>
      <input value={text} onInput={(e) => setText(e.currentTarget.value)} placeholder="Your answer" maxLength={200} aria-label="Your answer" />
      <button class="primary" disabled={!text.trim()}>Lock it in</button>
    </form>
  );
}

function Quizmaster({ view, room }: { view: View; room: Room }) {
  const clue = view.clue;
  const winner = byId(view, clue?.buzzWinnerId);
  if (view.phase === 'final_judging') {
    const rows = view.final!.judging!;
    return (
      <div class="stack">
        <div class="card"><div class="eyebrow">Correct answer</div><h2>{clue?.answer}</h2></div>
        {rows.map((r) => {
          const p = byId(view, r.playerId)!;
          return (
            <div class="card row" key={r.playerId}>
              <Avatar player={p} size={32} />
              <div class="grow"><b>{p.name}</b> · {money(r.wager)}<div>{r.answer || <em>no answer</em>}</div></div>
              <button class={r.correct === true ? 'yes on' : 'yes'} aria-label="Correct" onClick={() => room.send({ type: 'judgeFinal', playerId: r.playerId, correct: true })}>✓</button>
              <button class={r.correct === false ? 'no on' : 'no'} aria-label="Wrong" onClick={() => room.send({ type: 'judgeFinal', playerId: r.playerId, correct: false })}>✕</button>
            </div>
          );
        })}
        <button class="primary big" disabled={rows.some((r) => r.correct === null)} onClick={() => room.send({ type: 'revealFinal' })}>Reveal results</button>
      </div>
    );
  }
  if (!clue) return null;
  return (
    <div class="stack">
      <div class="card"><div class="eyebrow">Answer (only you see this)</div><h2>{clue.answer}</h2></div>
      {view.phase === 'clue' && !clue.buzzerOpen && <button class="primary big" onClick={() => room.send({ type: 'openBuzzers' })}>Open buzzers</button>}
      {view.phase === 'clue' && clue.buzzerOpen && <p class="center muted">Buzzers are live…</p>}
      {view.phase === 'wager' && <p class="center muted">{byId(view, clue.wagerPlayerId)?.name} is wagering…</p>}
      {view.phase === 'judging' && winner && (
        <div class="card center stack">
          <h2>{winner.name}{clue.wager !== null && ` · wagered ${money(clue.wager)}`}</h2>
          <div class="row">
            <button class="yes big grow" onClick={() => room.send({ type: 'judge', correct: true })}>✓ Correct</button>
            <button class="no big grow" onClick={() => room.send({ type: 'judge', correct: false })}>✕ Wrong</button>
          </div>
        </div>
      )}
    </div>
  );
}

function HostBar({ view, room }: { view: View; room: Room }) {
  const [open, setOpen] = useState(false);
  const active = ['clue', 'wager', 'judging'].includes(view.phase);
  return (
    <div class="hostbar">
      {open && (
        <div class="hostpanel card stack">
          {view.players.filter((p) => !p.quizmaster).map((p) => (
            <div class="row" key={p.id}>
              <span class="grow">{p.name} · {money(p.score)}</span>
              <button class="tiny" onClick={() => room.send({ type: 'adjust', playerId: p.id, delta: -100 })}>−100</button>
              <button class="tiny" onClick={() => room.send({ type: 'adjust', playerId: p.id, delta: 100 })}>+100</button>
              {p.id !== view.me!.id && <button class="tiny" onClick={() => confirm(`Remove ${p.name}?`) && room.send({ type: 'kick', playerId: p.id })}>✕</button>}
            </div>
          ))}
          <a class="button" href={`/tv/${view.code}`} target="_blank" rel="noreferrer">📺 Open big screen</a>
          <button onClick={() => confirm('End the game now?') && room.send({ type: 'end' })}>End game</button>
        </div>
      )}
      <button onClick={() => room.send({ type: 'pause' })}>{view.paused ? '▶ Resume' : '⏸ Pause'}</button>
      {active && <button onClick={() => room.send({ type: 'skip' })}>Skip clue</button>}
      {['clue', 'final_wager', 'final_clue'].includes(view.phase) && <button onClick={() => room.send({ type: 'revealNow' })}>Time's up</button>}
      <button aria-expanded={open} onClick={() => setOpen(!open)}>⋯</button>
    </div>
  );
}

export function Play({ view, room }: { view: View; room: Room }) {
  const me = view.me!;
  const revealed = useSuspense(view.result, false);
  const picker = byId(view, view.pickerId);
  const myPick = view.pickerId === me.id;
  const final = view.final;
  const inFinal = !!final?.eligibleIds.includes(me.id);
  const nextButton = (label: string) => <button class="primary big" onClick={() => room.send({ type: 'next' })}>{label}</button>;
  const timer = <TimerBar deadline={view.clue?.deadline ?? null} duration={view.clue?.duration ?? 0} skew={room.skew} paused={view.paused} />;
  const reactions = (
    <div class="react-bar">
      {REACTIONS.map((emoji) => <button key={emoji} onClick={() => room.send({ type: 'react', emoji })}>{emoji}</button>)}
    </div>
  );

  let body;
  switch (view.phase) {
    case 'board':
      body = (
        <>
          <h2 class="center">{myPick ? 'Your pick!' : `${picker?.name ?? 'Someone'} is picking…`}</h2>
          {view.board && <Board board={view.board} onPick={myPick || me.isHost ? (tileId) => room.send({ type: 'pick', tileId }) : undefined} />}
          {me.isHost && !myPick && <p class="center muted">As host you can pick for them.</p>}
          <Scoreboard view={view} />
        </>
      );
      break;
    case 'wager':
    case 'clue':
    case 'judging': {
      const clue = view.clue!;
      const winner = byId(view, clue.buzzWinnerId);
      body = (
        <>
          {view.phase === 'wager' ? (
            <div class="card center"><div class="eyebrow">{clue.category}</div><h2>Daily Double!</h2></div>
          ) : <Clue view={view} />}
          {timer}
          {view.mode === 'story' && <StoryGuess key={clue.tileId} view={view} room={room} />}
          {view.mode === 'classic' && me.quizmaster && <Quizmaster view={view} room={room} />}
          {view.mode === 'classic' && !me.quizmaster && (
            view.phase === 'wager'
              ? clue.wagerPlayerId === me.id
                ? <Wager label="Daily Double wager" min={Math.min(5, clue.wagerMax)} max={clue.wagerMax} onSubmit={(amount) => room.send({ type: 'wager', amount })} />
                : <p class="center muted">{byId(view, clue.wagerPlayerId)?.name} is wagering…</p>
              : view.phase === 'judging'
                ? <h2 class="center">{winner?.id === me.id ? 'You’re up! Answer out loud.' : `${winner?.name} is answering…`}</h2>
                : <Buzzer view={view} room={room} />
          )}
        </>
      );
      break;
    }
    case 'reveal':
      body = (
        <>
          <Reveal view={view} revealed={revealed} />
          {revealed && reactions}
          {revealed && (me.isHost || view.result?.authorId === me.id || myPick) && nextButton(view.result?.authorId === me.id ? 'Done explaining myself' : 'Next')}
        </>
      );
      break;
    case 'round_break':
      body = (
        <>
          <h1 class="center">{view.board && view.board.round + 1 < view.board.totalRounds ? 'Round over!' : 'Final Jeoparty time'}</h1>
          <Scoreboard view={view} />
          {me.isHost ? nextButton('Continue') : <p class="center muted">Waiting for the host…</p>}
        </>
      );
      break;
    case 'final_wager':
      body = (
        <>
          <div class="card center"><div class="eyebrow">Final Jeoparty category</div><h2>{final!.category}</h2></div>
          <TimerBar deadline={view.deadline} duration={view.duration} skew={room.skew} paused={view.paused} />
          {!inFinal ? <p class="center muted">{me.quizmaster ? 'Contestants are wagering…' : 'You need a positive score to play the final. Cheer loudly.'}</p>
            : final!.myWager !== null ? <p class="center">Wagered <b>{money(final!.myWager)}</b>. Waiting for the others…</p>
            : <Wager label="Bet before you see it" min={0} max={final!.wagerMax} onSubmit={(amount) => room.send({ type: 'wager', amount })} />}
        </>
      );
      break;
    case 'final_clue': {
      const clue = view.clue!;
      body = (
        <>
          <Clue view={view} />
          {timer}
          {me.quizmaster && <div class="card"><div class="eyebrow">Answer</div><h2>{clue.answer}</h2></div>}
          {inFinal && view.mode === 'story' && (clue.myPick
            ? <Locked view={view} picked={clue.myPick} done={final!.doneIds.length} total={final!.eligibleIds.length} />
            : <>
                <h2 class="center">Who did this?</h2>
                {clue.isMine && <div class="secret">🤫 It's yours. Play it cool.</div>}
                <Suspects view={view} onPick={(pick) => room.send({ type: 'guess', pick })} />
              </>)}
          {inFinal && view.mode === 'classic' && (final!.doneIds.includes(me.id) ? <p class="center">Answer locked.</p> : <FinalAnswer room={room} />)}
        </>
      );
      break;
    }
    case 'final_judging':
      body = me.quizmaster ? <Quizmaster view={view} room={room} /> : <h2 class="center">The host is judging…</h2>;
      break;
    case 'final_reveal':
      body = (
        <>
          <Reveal view={view} revealed={revealed} />
          {revealed && reactions}
          {revealed && (me.isHost ? nextButton('Crown the winner') : <p class="center muted">Waiting for the host…</p>)}
        </>
      );
      break;
    case 'over':
      body = (
        <>
          <Awards view={view} />
          <Recap view={view} />
          {me.isHost ? <button class="primary big" onClick={() => room.send({ type: 'rematch' })}>Play again</button> : <p class="center muted">Thanks for playing!</p>}
        </>
      );
      break;
  }

  const hidden = revealed ? null : view.result;
  const score = view.players.find((p) => p.id === me.id)!;
  return (
    <>
      <header class="topbar">
        <Avatar player={score} size={36} />
        <b class="grow">{score.name}</b>
        {!me.quizmaster && <strong class="score">{money(score.score - pendingPoints(hidden, me.id))}</strong>}
      </header>
      {view.paused && <div class="secret">⏸ Paused</div>}
      <div class="stack">{body}</div>
      {me.isHost && view.phase !== 'over' && <HostBar view={view} room={room} />}
    </>
  );
}
