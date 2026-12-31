import { BASE } from './base.ts';
// The in-game phone screen. It shows everything needed to play, so a TV is optional, and it always
// fits the screen it is on: what doesn't shrink is dealt out one card at a time. Nothing scrolls.
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { haptic } from '../../src/scripts/haptics.ts';
import { ALIENS, alienPicture } from '../shared/aliens.ts';
import { BEST_STORY_BONUS, CHOICES, FINALE, MAX_BLANK_CHARS, REACTIONS, type View } from '../shared/types.ts';
import { useCountdown, type Room } from './lib.ts';
import { sfx, useCues, useTicks } from './sound.ts';
import { stage, useScene, type Scene3D } from './stage.tsx';
import {
  answerLine, Avatar, AwardCards, byId, DoubledDown, Leaderboard, Pager, pts, ranked, Receipt, RecapList, Restored, signed, SlowText,
  atRest, taking, Timer, Toggles, useImpact, useReveal,
} from './ui.tsx';

/** The parts of a phone screen: what you read, which shrinks to fit, and what you tap, which stays put. */
function Card({ fit, children, foot }: { fit: string; children: ComponentChildren; foot?: ComponentChildren }) {
  const read = useRef<HTMLDivElement>(null);
  const tap = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = read.current!;
    const body = el.parentElement!;
    const settle = () => atRest(body, () => {
      const size = { read: 1, tap: 1 };
      const apply = () => {
        el.style.setProperty('--fit', size.read.toFixed(2));
        tap.current?.style.setProperty('--tap', size.tap.toFixed(2));
      };
      apply();
      // First the story gets a little smaller, then the buttons, and only then does the story get really small.
      while (el.scrollHeight > el.clientHeight + 1 || body.scrollHeight > body.clientHeight + 1) {
        if (size.read > 0.72) size.read -= 0.04;
        else if (size.tap > 0.66) size.tap -= 0.04;
        else if (size.read > 0.3) size.read -= 0.04;
        else if (size.tap > 0.5) size.tap -= 0.04;
        else break;
        apply();
      }
    });
    settle();
    el.addEventListener('load', settle, true);
    addEventListener('resize', settle);
    void document.fonts?.ready.then(settle);
    // Notes come and go above the buttons.
    const watch = new ResizeObserver(settle);
    watch.observe(body);
    if (tap.current) for (const child of tap.current.children) watch.observe(child);
    return () => {
      watch.disconnect();
      el.removeEventListener('load', settle, true);
      removeEventListener('resize', settle);
    };
  }, [fit]);
  return (
    <>
      <div class="play-read" ref={read}>{children}</div>
      {foot && <div class="play-tap" ref={tap}>{foot}</div>}
    </>
  );
}

/** A story as it appears on a question, whatever the style. */
function Question({ view, room }: { view: View; room: Room }) {
  const clue = view.clue!;
  return (
    <Receipt
      category={clue.number ? `${clue.category} · ${clue.number}/${clue.of}` : clue.category}
      value={clue.special ? `⚡ ${pts(clue.value)}` : pts(clue.value)}
      text={clue.style === 'slow' ? <SlowText view={view} skew={room.skew} text={clue.text} /> : clue.text}
      photo={clue.photo}
    />
  );
}

export function heading(view: View): string {
  const clue = view.clue!;
  const accused = byId(view, clue.accusedId)?.name ?? 'they';
  switch (clue.style) {
    case 'evidence': return clue.photo ? 'Whose is this?' : 'Who did this?';
    case 'verdict': return `Did ${accused} do it?`;
    case 'versus': return 'Which one did it?';
    default: return 'Who did this?';
  }
}

function Guessing({ view, room }: { view: View; room: Room }) {
  const [double, setDouble] = useState(false);
  const clue = view.clue!;
  const me = view.me!;
  const send = (pick: string) => { sfx.lock(); room.send({ type: 'guess', pick, allIn: double }); };
  const picked = clue.myPick;
  const trial = clue.onTrialIds.includes(me.id);
  const accused = byId(view, clue.accusedId);

  let answers: ComponentChildren;
  if (trial) {
    answers = <div class="on-trial"><Avatar player={byId(view, me.id)!} size="calc(84px * var(--tap, 1))" /><h2>You're on trial.</h2><p>Look innocent. Everyone else is deciding{clue.isMine ? '' : ', and it pays if you fool them'}.</p></div>;
  } else if (clue.style === 'verdict') {
    answers = (
      <div class="two">
        {(['guilty', 'innocent'] as const).map((k) => <button key={k} class={`big ${k}${picked === k ? ' picked' : ''}`} disabled={!!picked} onClick={() => send(k)}>{k === 'guilty' ? '🔨 Guilty' : '😇 Innocent'}</button>)}
      </div>
    );
  } else {
    answers = (
      <div class={`lineup n${clue.suspects.length}`}>
        {clue.suspects.map((id, i) => {
          const p = byId(view, id);
          return p && (
            <button key={id} class={`suspect${picked === id ? ' picked' : ''}`} style={{ '--i': i }} disabled={id === me.id || !!picked} onClick={() => send(id)}>
              <Avatar player={p} size={`calc(${clue.suspects.length > 6 ? 40 : 52}px * var(--tap, 1))`} />
              <span>{id === me.id ? 'You' : p.name}</span>
            </button>
          );
        })}
      </div>
    );
  }
  const canDouble = view.act?.kind === 'board' && me.allIns > 0 && !picked && !trial && !clue.isMine;
  return (
    <Card fit={`${clue.id}${!!picked}`} foot={
      <>
        {clue.isMine && !trial && <div class="banner pink">🤫 This one's yours. {clue.style === 'verdict' ? 'Pick anything, to blend in.' : 'Frame somebody.'}</div>}
        {canDouble && (
          <button class={double ? 'allin on' : 'allin'} aria-pressed={double} onClick={() => { sfx.coins(); setDouble(!double); }}>
            💰 Double down <small>×2 if right, −{pts(clue.value)} if wrong · {me.allIns} left</small>
          </button>
        )}
        {!trial && <h2 class="center">{picked ? `Locked. ${clue.answeredIds.length}/${taking(view, clue.answeredIds) - clue.onTrialIds.filter((id) => byId(view, id)?.online).length} in` : heading(view)}</h2>}
        {accused && !trial && <div class="accused"><Avatar player={accused} size="calc(64px * var(--tap, 1))" /><b>{accused.name}</b></div>}
        {answers}
      </>
    }>
      <Question view={view} room={room} />
    </Card>
  );
}

function Filling({ view, room }: { view: View; room: Room }) {
  const [text, setText] = useState('');
  const fill = view.fill!;
  return (
    <Card fit={`${fill.id}${!!fill.mine}`} foot={fill.mine ? (
      <div class="panel center"><h2>“{fill.mine}”</h2><p class="muted">Locked in. {fill.doneIds.length}/{taking(view, fill.doneIds)} in.</p></div>
    ) : (
      <form class="stack" onSubmit={(e) => { e.preventDefault(); if (!text.trim()) return; sfx.lock(); room.send({ type: 'fill', text }); }}>
        <p class="center">{fill.isMine ? '🤫 This one’s yours. Type anything, so nobody can tell. It won’t be shown.' : 'What’s under the ink? The room decides if you got it.'}</p>
        <input value={text} onInput={(e) => setText(e.currentTarget.value)} maxLength={MAX_BLANK_CHARS} placeholder="Your guess" aria-label="Your guess" autoComplete="off" enterKeyHint="send" />
        <button class="cta" disabled={!text.trim()}>Lock it in</button>
      </form>
    )}>
      <Receipt category={fill.category} value={fill.special ? `⚡ ${pts(fill.value)}` : pts(fill.value)} text={fill.text} photo={fill.photo} />
    </Card>
  );
}

/** Is this guess close enough? Nobody is told whose it is until the vote is over. */
function Judging({ view, room }: { view: View; room: Room }) {
  const judge = view.judge!;
  if (judge.stage === 'truth') return <div class="on-trial"><p>It really was</p><h1>“{judge.blank}”</h1><p class="muted">{judge.of ? 'Now let’s see what everyone said.' : 'And nobody had a guess.'}</p></div>;
  if (judge.stage === 'named') {
    const names = judge.byIds.map((id) => byId(view, id)?.name).filter(Boolean).join(' & ');
    return <div class="on-trial"><div class={judge.right ? 'banner lime' : 'banner pink'}>{judge.right ? '✓ The room says yes' : '✕ The room says no'}</div><h1>“{judge.guess}”</h1><h2>{judge.isMine ? 'That was you' : names}</h2></div>;
  }
  const vote = (right: boolean) => { sfx.lock(); room.send({ type: 'judge', right }); };
  return (
    <Card fit={`${judge.number}${judge.myVote}`} foot={judge.isMine ? (
      <div class="on-trial"><h2>This one’s yours.</h2><p>Say nothing. They’re voting.</p></div>
    ) : (
      <>
        <h2 class="center">{judge.myVote === null ? 'Did they get it?' : `${judge.votes}/${judge.voters} votes in`}</h2>
        <div class="two">
          <button class={`big innocent${judge.myVote === true ? ' picked' : ''}`} onClick={() => vote(true)}>✓ Got it</button>
          <button class={`big guilty${judge.myVote === false ? ' picked' : ''}`} onClick={() => vote(false)}>✕ Nope</button>
        </div>
      </>
    )}>
      <div class="outcome">
        <p class="muted">Guess {judge.number} of {judge.of}</p>
        <h1 class="judged-guess">“{judge.guess}”</h1>
        <p>It really was <mark>{judge.blank}</mark></p>
      </div>
    </Card>
  );
}

export const SET_TITLES = {
  match: () => 'Pin each story on the right person',
  rapsheet: (name: string) => `Which one is ${name}’s?`,
  twice: () => 'Two are by the same person. Which two?',
};

function PinUp({ view, room }: { view: View; room: Room }) {
  const match = view.match!;
  const me = view.me!.id;
  const [at, setAt] = useState(0);
  const [chosen, setChosen] = useState<string[]>([]);
  const want = CHOICES[match.style];
  const target = byId(view, match.targetId);
  // Your own story isn't a question, so it isn't here: you'd only run out of people to pin.
  const stories = want ? match.stories : match.stories.filter((s) => !s.mine);
  const count = `${match.doneIds.length}/${taking(view, match.doneIds) - (target?.online && !match.doneIds.includes(target.id) ? 1 : 0)} finished`;

  if (match.targetId === me) return <div class="on-trial"><Avatar player={target!} size={110} /><h2>They're looking for yours.</h2><p>One of the four is your story. Keep a straight face.</p><p class="muted">{count}</p></div>;
  if (match.doneIds.includes(me)) return <div class="on-trial"><h1>Pinned.</h1><p class="muted">{count}</p></div>;

  const placed = stories.filter((s) => match.myPicks[s.id]).length;
  const pin = (storyId: string, pick: string) => {
    sfx.select();
    room.send({ type: 'match', storyId, pick });
    // On to the next one still to do.
    const next = stories.findIndex((s, i) => i !== at && s.id !== storyId && !match.myPicks[s.id]);
    if (next >= 0 && !match.myPicks[storyId]) setTimeout(() => setAt(next), 260);
  };
  const toggle = (id: string) => {
    sfx.select();
    setChosen((all) => (all.includes(id) ? all.filter((c) => c !== id) : [...all, id].slice(-want)));
  };
  return (
    <>
      <h2 class="center">{SET_TITLES[match.style](target?.name ?? 'theirs')}</h2>
      <Pager at={at} onTurn={setAt} pages={stories.map((s, i) => (
        <Receipt key={s.id} category={s.category} value={`${i + 1} of ${stories.length}`} text={s.text} photo={s.photo}>
          {s.mine && <div class="banner pink">🤫 This one’s yours.</div>}
        </Receipt>
      ))} />
      <div class="play-tap">
        {want ? (
          <>
            <button class={chosen.includes(stories[at]!.id) ? 'big picked' : 'big'} aria-pressed={chosen.includes(stories[at]!.id)} onClick={() => toggle(stories[at]!.id)}>{chosen.includes(stories[at]!.id) ? '✓ Picked' : 'Pick this one'}</button>
            <button class="cta" disabled={chosen.length !== want} onClick={() => { sfx.lock(); room.send({ type: 'choose', storyIds: chosen }); }}>Lock in {chosen.length} of {want}</button>
          </>
        ) : (
          <>
            <div class="pins">
              {match.suspects.filter((id) => id !== me).map((id) => {
                const p = byId(view, id);
                const on = match.myPicks[stories[at]!.id] === id;
                const elsewhere = !on && Object.values(match.myPicks).includes(id);
                return p && (
                  <button key={id} class={on ? 'pin on' : elsewhere ? 'pin used' : 'pin'} aria-pressed={on} onClick={() => pin(stories[at]!.id, id)}>
                    <Avatar player={p} size={48} />
                    <span>{p.name}</span>
                  </button>
                );
              })}
            </div>
            <button class="cta" disabled={!placed} onClick={() => { sfx.lock(); room.send({ type: 'matchDone' }); }}>Lock in {placed} of {stories.length}</button>
          </>
        )}
      </div>
    </>
  );
}

/** On the big screen: all four at once. */
export function PinReveal({ view }: { view: View }) {
  const reveal = view.matchReveal!;
  useEffect(() => {
    if (!reveal.step) return;
    sfx.stamp();
    stage.shake();
    if (reveal.step === reveal.items.length) stage.burst('confetti');
    if (reveal.sweptIds.length) sfx.perfect();
  }, [reveal.step]);
  return <div class="pin-reveal">{reveal.items.map((item) => <Pinned key={item.id} view={view} item={item} />)}</div>;
}

/** The same on a phone: one story at a time, following along as they are unsealed. */
function PinResult({ view }: { view: View }) {
  const reveal = view.matchReveal!;
  const [at, setAt] = useState(0);
  const me = view.me!.id;
  const open = reveal.items.map((i) => i.open);
  const opened = open.join();
  useEffect(() => {
    if (!reveal.step) return;
    sfx.stamp();
    if (reveal.sweptIds.includes(me)) sfx.perfect();
  }, [reveal.step]);
  const [seen, setSeen] = useState('');
  useEffect(() => {
    const before = seen ? seen.split(',') : [];
    const fresh = open.findIndex((o, i) => o && before[i] !== 'true');
    if (fresh >= 0) setAt(fresh);
    setSeen(opened);
  }, [opened]);
  const gain = reveal.gains[me] ?? 0;
  const done = reveal.step === reveal.items.length;
  return (
    <>
      <h2 class="center">{!reveal.step ? 'Unsealing…' : reveal.sweptIds.includes(me) ? `🎉 Perfect! ${signed(gain)}` : reveal.style !== 'match' && !done ? 'And the ones left are…' : `You made ${signed(gain)}`}</h2>
      <Pager at={at} onTurn={setAt} pages={reveal.items.map((item) => <Pinned key={item.id} view={view} item={item} />)} />
    </>
  );
}

function Pinned({ view, item }: { view: View; item: NonNullable<View['matchReveal']>['items'][number] }) {
  const reveal = view.matchReveal!;
  const author = byId(view, item.authorId);
  const picked = reveal.style === 'match' ? !!item.myPick : reveal.myChoice.includes(item.id);
  const wanted = reveal.style === 'rapsheet' ? item.authorId === reveal.targetId : reveal.items.some((o) => o.id !== item.id && o.authorId && o.authorId === item.authorId);
  const right = reveal.style === 'match' ? item.myPick === item.authorId : wanted;
  return (
    <Receipt category={author ? 'Solved' : 'Sealed'} text={item.text} photo={item.photo} stamp={author ? author.name : undefined}>
      {author && (
        <footer>
          <Avatar player={author} size={34} />
          <span>{reveal.style === 'match' ? (item.correctIds.length ? `${item.correctIds.length} got it` : 'Fooled everyone') : wanted ? 'This was it' : ''}</span>
          {view.me && picked && author.id !== view.me.id && <b class={right ? 'good' : 'neg'}>{right ? '✓ you' : '✕ you'}</b>}
        </footer>
      )}
    </Receipt>
  );
}

function Wager({ view, room }: { view: View; room: Room }) {
  const wager = view.wager!;
  const [amount, setAmount] = useState(Math.round(wager.max / 2));
  return (
    <Card fit={`wager${wager.mine !== null}`} foot={wager.mine !== null ? (
      <p class="center">You bet <b>{pts(wager.mine)}</b>. {wager.doneIds.length}/{taking(view, wager.doneIds)} in.</p>
    ) : (
      <form class="panel stack center" onSubmit={(e) => { e.preventDefault(); sfx.coins(); room.send({ type: 'wager', amount }); }}>
        <div class="wager-amount">{pts(amount)}</div>
        <input type="range" min={0} max={wager.max} step={10} value={amount} onInput={(e) => { setAmount(Number(e.currentTarget.value)); sfx.tick(); haptic('tick'); }} aria-label="Wager" />
        <div class="row">
          <button type="button" onClick={() => setAmount(0)}>Chicken (0)</button>
          <button type="button" onClick={() => { sfx.coins(); setAmount(wager.max); }}>💰 Everything</button>
        </div>
        <button class="cta">Lock my bet</button>
      </form>
    )}>
      <div class="panel center stack">
        <div class="eyebrow">The last confession is filed under</div>
        <h1>{wager.category}</h1>
        <p class="muted">It comes out a few words at a time. Lock in early and your bet pays up to double.</p>
      </div>
    </Card>
  );
}

/** On the big screen: every story up for the vote. */
export function VoteCards({ view }: { view: View }) {
  const vote = view.vote!;
  return (
    <div class="vote-grid">
      {vote.items.map((item, i) => {
        const author = byId(view, item.authorId);
        return (
          <button key={item.id} class={`vote-card tilt${vote.myVote === item.id ? ' on' : ''}`} style={{ '--i': i }} disabled>
            <p>{item.text}</p>
            {item.photo && <img src={`${BASE}/uploads/${item.photo}`} alt="" />}
            <span>{author && <Avatar player={author} size={24} />} {author?.name}{vote.myVote === item.id && ' · ♥ your pick'}</span>
          </button>
        );
      })}
    </div>
  );
}

function Voting({ view, room }: { view: View; room: Room }) {
  const vote = view.vote!;
  const [at, setAt] = useState(0);
  const item = vote.items[Math.min(at, vote.items.length - 1)]!;
  const mine = item.authorId === view.me!.id;
  const on = vote.myVote === item.id;
  return (
    <>
      <h2 class="center">Story of the night <small class="muted">+{BEST_STORY_BONUS}</small></h2>
      <Pager at={at} onTurn={setAt} pages={vote.items.map((v) => {
        const author = byId(view, v.authorId);
        return <Receipt key={v.id} category={author?.name ?? ''} text={v.text} photo={v.photo}>{author && <footer><Avatar player={author} size={34} /><b>{author.name}</b></footer>}</Receipt>;
      })} />
      <div class="play-tap">
        <button class={on ? 'cta big picked' : 'cta big'} disabled={mine} onClick={() => { sfx.coins(); room.send({ type: 'vote', storyId: item.id }); }}>{mine ? 'This one’s yours' : on ? '♥ Your pick' : '♥ Vote for this one'}</button>
      </div>
    </>
  );
}

/** What just happened, from where you're sitting. */
function Verdict({ view, room }: { view: View; room: Room }) {
  const result = view.result!;
  const me = view.me!;
  const reveal = useReveal(view, room.skew);
  const shown = reveal.stage === 'shown';
  useImpact(result, shown, false);
  const row = result.rows.find((r) => r.playerId === me.id);
  const author = byId(view, result.authorId)!;
  // Being unmasked beats your own guess.
  useEffect(() => {
    if (!shown) return;
    if (result.authorId === me.id) haptic('exposed');
    else if (!row?.pick) return;
    else if (row.correct) sfx.correct();
    else sfx.wrong();
  }, [shown]);
  const holding = view.duration === 0;
  const mine = result.authorId === me.id;
  const word = !row ? null : !row.pick ? (row.delta > 0 ? `😈 They fell for it ${signed(row.delta)}` : null) : row.correct ? `✓ Nailed it ${signed(row.delta)}` : `✕ Wrong one ${row.delta ? signed(row.delta) : ''}`;
  return (
    <Card fit={`${result.id}${reveal.stage}${reveal.doubled.length}`} foot={shown && (
      <>
        {mine && (
          <div class="row center">
            {!holding && <button onClick={() => room.send({ type: 'hold' })}>✋ Hold the floor</button>}
            <button class="cta" onClick={() => room.send({ type: 'next' })}>Done explaining</button>
          </div>
        )}
        <Reacts room={room} />
      </>
    )}>
      {view.rapsheet && <div class="eyebrow center">Rap sheet {view.rapsheet.number} of {view.rapsheet.of}</div>}
      {reveal.stage === 'answers' && <div class="on-trial"><h1>Eyes on the big screen</h1><p>The room has spoken…</p></div>}
      <DoubledDown view={view} reveal={reveal} />
      {shown && (
        <div class="outcome">
          {word && <div class={row!.correct || row!.delta > 0 ? 'banner lime' : 'banner pink'}>{word}{row!.allIn && ' 💰'}</div>}
          {answerLine(view, result) && <h2>{answerLine(view, result)}</h2>}
          <Avatar player={author} size="calc(150px * var(--fit, 1))" />
          <div class="culprit-name">{mine ? 'It was you' : author.name}</div>
          {mine && <h2>Your turn. Explain yourself.</h2>}
          {mine && result.authorDelta + result.frameBonus > 0 && <span class="pill lime">{signed(result.authorDelta + result.frameBonus)} for {result.style === 'redacted' ? 'stumping' : 'fooling'} people</span>}
          <p class="quote"><Restored result={result} /></p>
        </div>
      )}
    </Card>
  );
}

function Reacts({ room }: { room: Room }) {
  return (
    <div class="react-bar">
      {REACTIONS.map((emoji) => <button key={emoji} aria-label={`React ${emoji}`} onClick={() => room.send({ type: 'react', emoji })}>{emoji}</button>)}
    </div>
  );
}

const inBatches = <T,>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Nobody finds out from their phone who won. `live`: they were there when it ended. */
function Results({ view, room, live }: { view: View; room: Room; live: boolean }) {
  const [at, setAt] = useState(0);
  const [told, setTold] = useState(!live);
  useEffect(() => {
    if (told) return;
    const t = setTimeout(() => setTold(true), FINALE.winner);
    return () => clearTimeout(t);
  }, []);
  const me = view.me!;
  const all = ranked(view);
  const winner = all[0]!;
  const rank = all.findIndex((p) => p.id === me.id) + 1;
  const self = byId(view, me.id)!;
  if (!told) return <div class="on-trial"><h1>It’s over.</h1><p>Eyes on the big screen…</p></div>;
  const pages = [
    <div class="outcome">
      <div class="eyebrow">You finished #{rank}</div>
      <Avatar player={winner} size="calc(150px * var(--fit, 1))" />
      <h1>{winner.id === me.id ? 'You win!' : `${winner.name} wins!`}</h1>
      <p class="muted">You played as {ALIENS[self.face]?.name}, with {pts(self.score)}.</p>
    </div>,
    ...inBatches(all, 10).map((list, i) => <Leaderboard view={view} players={list} from={i * 10} focus={me.id} />),
    ...(view.bestStory ? [<><h2 class="center">♥ Story of the night</h2><RecapList view={view} items={[view.bestStory]} /></>] : []),
    ...inBatches(view.awards!, 4).map((list) => <AwardCards view={view} awards={list} />),
    ...view.recap!.map((item) => <RecapList view={view} items={[item]} />),
  ];
  return (
    <>
      <Pager pages={pages} at={at} onTurn={setAt} />
      <div class="play-tap">
        {me.isHost ? <button class="cta" onClick={() => room.send({ type: 'rematch' })}>Run it back</button> : null}
        <Reacts room={room} />
      </div>
    </>
  );
}

function sceneFor(view: View): Scene3D {
  if (view.phase === 'over') return { kind: 'podium', mood: 'win', players: ranked(view).slice(0, 3) };
  const mood = view.phase === 'reveal' || view.phase === 'rapsheet' || view.phase === 'match_reveal' ? 'reveal'
    : view.phase === 'wager' || view.act?.kind === 'final' ? 'tense'
    : view.act?.kind === 'speed' ? 'speed' : view.act?.kind === 'match' ? 'match' : 'board';
  return { kind: 'ambient', mood };
}

export function Play({ view, room }: { view: View; room: Room }) {
  const me = view.me!;
  const self = byId(view, me.id)!;
  const { result } = view;
  const { stage: at } = useReveal(view, room.skew);
  const live = useRef(false);
  if (view.phase !== 'over') live.current = true;
  useCues(view, false);
  useScene(sceneFor(view));
  const left = useCountdown(view.deadline, room.skew);
  const answering = view.phase === 'clue' && !view.clue!.myPick && !view.clue!.onTrialIds.includes(me.id);
  useTicks(left, answering, true);

  // Don't let the header give the answer away during the drumroll.
  const row = result?.rows.find((r) => r.playerId === me.id);
  const pending = result && at !== 'shown' ? (row?.delta ?? 0) + (result.authorId === me.id ? result.authorDelta + result.frameBonus : 0) : 0;
  const rank = ranked(view).findIndex((p) => p.id === me.id) + 1;
  const picker = byId(view, view.pickerId);
  const myPick = view.pickerId === me.id;

  let body: ComponentChildren;
  switch (view.phase) {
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
          <div class="picker">{picker && <img src={alienPicture(picker.face, picker.color)} alt="" />}<h2>{myPick ? 'Your pick!' : `${picker?.name ?? 'Someone'} is picking…`}</h2></div>
          <div class={myPick ? 'tiles mine' : 'tiles'} style={{ gridTemplateColumns: `repeat(${view.board!.columns.length}, minmax(0, 1fr))` }}>
            {view.board!.columns.map((col, x) => (
              <div class="column" key={x}>
                <div class="column-title">{col.title}</div>
                {col.tiles.map((t, y) => (
                  <button
                    key={t.id}
                    class={t.used ? 'tile used' : 'tile'}
                    style={{ '--i': x + y }}
                    disabled={t.used || !myPick}
                    aria-label={`${col.title} for ${t.value}${t.used ? ', played' : ''}`}
                    onClick={() => room.send({ type: 'pick', tileId: t.id })}
                  >
                    {t.used ? '' : t.value}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </>
      );
      break;
    case 'fill': body = <Filling key={view.fill!.id} view={view} room={room} />; break;
    case 'judge': body = <Judging key={`${view.judge!.number}${view.judge!.stage}`} view={view} room={room} />; break;
    case 'clue': body = <Guessing key={view.clue!.id} view={view} room={room} />; break;
    case 'reveal':
    case 'rapsheet': body = result ? <Verdict key={result.id} view={view} room={room} /> : <p class="center muted">Next one coming…</p>; break;
    case 'match': body = <PinUp key={view.turn} view={view} room={room} />; break;
    case 'match_reveal': body = <><PinResult view={view} /><div class="play-tap"><Reacts room={room} /></div></>; break;
    case 'wager': body = <Wager view={view} room={room} />; break;
    case 'vote': body = <Voting view={view} room={room} />; break;
    case 'over': body = <Results view={view} room={room} live={live.current} />; break;
  }

  const timed = ['board', 'fill', 'clue', 'match', 'wager', 'vote'].includes(view.phase) || view.judge?.stage === 'vote';
  return (
    <div class="play">
      <header class="topbar">
        <Avatar player={self} size={42} />
        <div class="grow">
          <b>{self.name}</b>
          <small>#{rank} of {view.players.length}{self.streak >= 3 && ` · 🔥 ${self.streak}`}</small>
        </div>
        <strong class="score" key={self.score - pending}>{pts(self.score - pending)}</strong>
        {me.isHost && <a class="button icon" href={`${BASE}/tv/${view.code}`} target="_blank" rel="noreferrer" aria-label="Open the big screen" title="Open the big screen">📺</a>}
        <Toggles />
      </header>
      {view.paused ? <div class="banner">⏸ Paused</div> : timed && <Timer view={view} skew={room.skew} />}
      <div class={`play-body on-${view.phase}`} key={view.phase}>{body}</div>
    </div>
  );
}
