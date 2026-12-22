// Classic Jeoparty: the board editor, the phones (contestant and quizmaster) and the big screen.
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  emptyCategory, emptyClue, MAX_CATEGORIES, MAX_CLUES, MAX_ROUNDS, parseBoardText, playableBoard, sampleBoard,
  type BoardDoc,
} from '../shared/boardDoc.ts';
import type { View } from '../shared/types.ts';
import type { Room } from './lib.ts';
import { sfx, type Track } from './sound.ts';
import type { Rect, Scene3D } from './stage.tsx';
import { Avatar, byId, Leaderboard, pts, ranked, signed, TeamScores, Timer } from './ui.tsx';

// ── Lobby ──────────────────────────────────────────────────────────────────

const SHELF = 'jp:boards';
type Shelf = Record<string, BoardDoc>;
const readShelf = (): Shelf => { try { return JSON.parse(localStorage.getItem(SHELF) ?? '{}'); } catch { return {}; } };
const writeShelf = (shelf: Shelf) => { try { localStorage.setItem(SHELF, JSON.stringify(shelf)); } catch {} };

export function BoardEditor({ view, room }: { view: View; room: Room }) {
  const [doc, setDoc] = useState<BoardDoc>(view.editor ?? sampleBoard());
  const [round, setRound] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [paste, setPaste] = useState('');
  const [error, setError] = useState('');
  const [shelf, setShelf] = useState(readShelf);
  const [name, setName] = useState('');
  const latest = useRef(doc);
  latest.current = doc;

  // Save shortly after typing stops.
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => { room.send({ type: 'board', board: latest.current }); setDirty(false); }, 500);
    return () => clearTimeout(t);
  }, [doc, dirty]);

  const change = (edit: (next: BoardDoc) => void) => {
    const next = structuredClone(doc);
    edit(next);
    setDoc(next);
    setDirty(true);
  };
  const load = (board: BoardDoc) => { setDoc(structuredClone(board)); setRound(0); setDirty(true); setError(''); };
  const current = Math.min(round, doc.rounds.length - 1);
  const categories = doc.rounds[current]!.categories;
  const ready = playableBoard(doc).rounds.reduce((n, r) => n + r.categories.reduce((m, c) => m + c.clues.length, 0), 0);

  return (
    <section class="panel stack editor">
      <h3>🧱 Your board <small class="muted">{ready} clues ready · {dirty ? 'saving…' : 'saved'}</small></h3>
      <div class="segmented">
        {doc.rounds.map((_, i) => (
          <button key={i} class={i === current ? 'on' : ''} onClick={() => setRound(i)}>{i ? 'Double Jeoparty' : 'Round 1'}</button>
        ))}
        {doc.rounds.length < MAX_ROUNDS && (
          <button onClick={() => { change((d) => d.rounds.push({ categories: [emptyCategory(1)] })); setRound(1); }}>+ Round 2</button>
        )}
      </div>

      {categories.map((category, c) => (
        <details class="category" key={`${current}-${c}`}>
          <summary>{category.title || `Category ${c + 1}`} <small class="muted">{category.clues.filter((q) => q.text && q.answer).length}/{category.clues.length}</small></summary>
          <div class="stack">
            <input value={category.title} maxLength={40} placeholder="Category name" aria-label="Category name" onInput={(e) => change((d) => { d.rounds[current]!.categories[c]!.title = e.currentTarget.value; })} />
            {category.clues.map((clue, i) => {
              const set = (patch: Partial<typeof clue>) => change((d) => Object.assign(d.rounds[current]!.categories[c]!.clues[i]!, patch));
              return (
                <div class="clue-row" key={i}>
                  <input class="value" type="number" min={1} value={clue.value} aria-label="Value" onChange={(e) => set({ value: Number(e.currentTarget.value) })} />
                  <button type="button" class={clue.double ? 'tiny dd on' : 'tiny dd'} aria-pressed={clue.double} onClick={() => set({ double: !clue.double })}>Daily Double</button>
                  <button type="button" class="tiny" aria-label="Remove clue" onClick={() => change((d) => d.rounds[current]!.categories[c]!.clues.splice(i, 1))}>✕</button>
                  <textarea rows={2} value={clue.text} maxLength={300} placeholder="Clue" aria-label="Clue" onInput={(e) => set({ text: e.currentTarget.value })} />
                  <input class="answer" value={clue.answer} maxLength={120} placeholder="Answer" aria-label="Answer" onInput={(e) => set({ answer: e.currentTarget.value })} />
                </div>
              );
            })}
            <div class="row">
              {category.clues.length < MAX_CLUES && (
                <button type="button" onClick={() => change((d) => d.rounds[current]!.categories[c]!.clues.push(emptyClue((category.clues.at(-1)?.value ?? 0) + 200 * (current + 1))))}>+ Clue</button>
              )}
              <button type="button" onClick={() => confirm('Delete this category?') && change((d) => {
                d.rounds[current]!.categories.splice(c, 1);
                if (!d.rounds[current]!.categories.length && d.rounds.length > 1) d.rounds.splice(current, 1);
              })}>Delete category</button>
            </div>
          </div>
        </details>
      ))}
      {categories.length < MAX_CATEGORIES && <button onClick={() => change((d) => d.rounds[current]!.categories.push(emptyCategory(current)))}>+ Category</button>}

      <details class="category">
        <summary>Final Jeoparty <small class="muted">{doc.final.text && doc.final.answer ? 'ready' : 'optional'}</small></summary>
        <div class="stack">
          <input value={doc.final.category} maxLength={40} placeholder="Final category" aria-label="Final category" onInput={(e) => change((d) => { d.final.category = e.currentTarget.value; })} />
          <textarea rows={2} value={doc.final.text} maxLength={300} placeholder="Final clue" aria-label="Final clue" onInput={(e) => change((d) => { d.final.text = e.currentTarget.value; })} />
          <input value={doc.final.answer} maxLength={120} placeholder="Final answer" aria-label="Final answer" onInput={(e) => change((d) => { d.final.answer = e.currentTarget.value; })} />
        </div>
      </details>

      <details class="category">
        <summary>Saved boards and import</summary>
        <div class="stack">
          <form class="row" onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            const next = { ...shelf, [name.trim()]: doc };
            writeShelf(next); setShelf(next); setName('');
          }}>
            <input value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="Name this board" maxLength={30} />
            <button>Save on this device</button>
          </form>
          {Object.keys(shelf).map((key) => (
            <div class="row" key={key}>
              <span class="grow">{key}</span>
              <button class="tiny" onClick={() => confirm(`Replace the current board with “${key}”?`) && load(shelf[key]!)}>Load</button>
              <button class="tiny" aria-label={`Delete ${key}`} onClick={() => { const next = { ...shelf }; delete next[key]; writeShelf(next); setShelf(next); }}>✕</button>
            </div>
          ))}
          <textarea rows={5} value={paste} onInput={(e) => setPaste(e.currentTarget.value)} placeholder={'# Category\n200 | clue | answer\n*400 | daily double | answer'} aria-label="Board as text" />
          <div class="row">
            <button onClick={() => { const got = parseBoardText(paste); if ('error' in got) setError(got.error); else { load(got); setPaste(''); } }}>Import text</button>
            <button onClick={() => confirm('Replace the current board with the sample?') && load(sampleBoard())}>Sample</button>
            <button onClick={() => confirm('Clear the whole board?') && load({ rounds: [{ categories: [emptyCategory(0)] }], final: { category: '', text: '', answer: '' } })}>Clear</button>
          </div>
          {error && <div class="error">{error}</div>}
        </div>
      </details>
    </section>
  );
}

export function TeamSetup({ view, room }: { view: View; room: Room }) {
  const n = view.settings.teams;
  const contestants = view.players.filter((p) => !p.isHost);
  return (
    <section class="panel stack">
      <h3>👥 Teams</h3>
      <div class="segmented">
        {([0, 2, 3, 4] as const).map((t) => (
          <button key={t} class={n === t ? 'on' : ''} onClick={() => room.send({ type: 'settings', settings: { teams: t } })}>{t ? `${t} teams` : 'Solo'}</button>
        ))}
      </div>
      {Array.from({ length: n }, (_, t) => (
        <div class={`team team-${t}`} key={t}>
          <input value={view.teamNames[t]} maxLength={24} aria-label={`Team ${t + 1} name`} onChange={(e) => room.send({ type: 'teamName', team: t, name: e.currentTarget.value })} />
          <div class="chips">
            {contestants.filter((p) => p.team === t).map((p) => (
              <button class="chip" key={p.id} title="Move to the next team" onClick={() => room.send({ type: 'setTeam', playerId: p.id, team: (t + 1) % n })}>
                <Avatar player={p} size={20} /> {p.name} ⇄
              </button>
            ))}
          </div>
        </div>
      ))}
      {n > 0 && <p class="muted">Tap a name to move them. Teammates share a score, and one wrong buzz locks the whole team out of that clue.</p>}
    </section>
  );
}

// ── Shared pieces ──────────────────────────────────────────────────────────

export function classicScene(view: View, rect?: Rect | null): Scene3D {
  const quiz = view.quiz!;
  const last = quiz.round > 0;
  switch (view.phase) {
    case 'over': return { kind: 'podium', mood: 'win', players: ranked(view).slice(0, 3) };
    case 'q_board':
      return rect && quiz.board ? { kind: 'board', mood: last ? 'match' : 'board', columns: quiz.board, rect } : { kind: 'ambient', mood: 'board' };
    case 'q_wager': return { kind: 'title', mood: 'reveal', title: 'DAILY DOUBLE', y: 4.2, size: 0.22 };
    case 'q_break': return { kind: 'title', mood: 'match', title: quiz.round + 1 < quiz.rounds ? 'DOUBLE TIME' : 'FINAL ROUND', y: 2.6, size: 0.26 };
    case 'q_final_wager': return { kind: 'title', mood: 'tense', title: 'FINAL JEOPARTY', y: 4.2, size: 0.2 };
    case 'q_judging': {
      const p = byId(view, quiz.buzzWinnerId);
      return p ? { kind: 'hero', mood: 'reveal', player: { name: p.name, color: p.color, face: p.face } } : { kind: 'ambient', mood: 'reveal' };
    }
    case 'q_reveal': case 'q_final_reveal': return { kind: 'ambient', mood: 'reveal', picked: quiz.clue?.id };
    case 'q_final_clue': case 'q_final_judging': return { kind: 'ambient', mood: 'tense' };
    default: return { kind: 'ambient', mood: quiz.buzzerOpen ? 'speed' : 'board', picked: quiz.clue?.id };
  }
}

export function classicTrack(view: View): Track {
  if (view.paused) return null;
  switch (view.phase) {
    case 'q_board': return 'house';
    case 'q_final_wager': return 'think';
    case 'q_final_clue': return 'verdict';
    default: return null;
  }
}

function ClueScreen({ view }: { view: View }) {
  const clue = view.quiz!.clue!;
  return (
    <article class="clue-screen tilt" key={clue.id}>
      <header><span>{clue.category}</span><span>{clue.value ? pts(clue.value) : 'Final'}</span></header>
      <p>{clue.text || '…'}</p>
      {clue.answer && <div class={view.phase === 'q_reveal' || view.phase === 'q_final_reveal' ? 'answer shown' : 'answer'}>{clue.answer}</div>}
    </article>
  );
}

function Outcome({ view }: { view: View }) {
  const rows = view.quiz!.outcome;
  if (!rows.length) return view.phase === 'q_reveal' ? <p class="center muted">Nobody got it.</p> : null;
  return (
    <ul class="scorers">
      {rows.map((r, i) => {
        const p = byId(view, r.playerId);
        const team = p?.team != null && view.settings.teams ? view.teamNames[p.team] : null;
        return p ? (
          <li key={`${r.playerId}${i}`} style={{ '--i': i }} class={r.delta < 0 ? 'neg' : ''}>
            <Avatar player={p} size={22} /> {team ?? p.name}{r.answer !== undefined && <em>“{r.answer || '…'}”</em>} <b>{signed(r.delta)}</b>
          </li>
        ) : null;
      })}
    </ul>
  );
}

export function Scores({ view, limit, compact }: { view: View; limit?: number; compact?: boolean }) {
  return view.settings.teams && view.quiz
    ? <TeamScores view={view} />
    : <Leaderboard view={view} limit={limit} focus={view.me?.id} compact={compact} />;
}

function Tiles({ view, onPick }: { view: View; onPick?: (id: string) => void }) {
  const board = view.quiz!.board!;
  return (
    <div class="tiles" style={{ gridTemplateColumns: `repeat(${board.length}, minmax(0, 1fr))` }}>
      {board.map((col, x) => (
        <div class="column" key={x}>
          <div class="column-title">{col.title}</div>
          {col.tiles.map((t, y) => (
            <button key={t.id} class={t.used ? 'tile used' : 'tile'} style={{ '--i': x + y }} disabled={t.used || !onPick} aria-label={`${col.title} for ${t.value}${t.used ? ', played' : ''}`} onClick={() => onPick?.(t.id)}>
              {t.used ? '' : t.value}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

// ── Phones ─────────────────────────────────────────────────────────────────

function WagerForm({ max, min, onBet }: { max: number; min: number; onBet: (n: number) => void }) {
  const [amount, setAmount] = useState(Math.round(max / 2));
  return (
    <form class="panel stack center" onSubmit={(e) => { e.preventDefault(); sfx.coins(); onBet(amount); }}>
      <div class="wager-amount">{pts(amount)}</div>
      <input type="range" min={min} max={max} step={max - min > 100 ? 100 : 1} value={amount} onInput={(e) => { setAmount(Number(e.currentTarget.value)); sfx.tick(); }} aria-label="Wager" />
      <input type="number" min={min} max={max} value={amount} onInput={(e) => setAmount(Math.max(0, Math.min(max, Number(e.currentTarget.value))))} aria-label="Wager amount" />
      <div class="row">
        <button type="button" onClick={() => { sfx.coins(); setAmount(max); }}>💰 Everything</button>
        <button class="cta">Lock it in</button>
      </div>
    </form>
  );
}

export function ClassicPlay({ view, room }: { view: View; room: Room }) {
  const quiz = view.quiz!;
  const me = view.me!;
  const host = me.isHost;
  const [answer, setAnswer] = useState('');
  const picker = byId(view, quiz.pickerId);
  const winner = byId(view, quiz.buzzWinnerId);
  const next = () => room.send({ type: 'next' });

  switch (view.phase) {
    case 'q_board':
      return (
        <>
          <h2 class="center">{quiz.myPick ? '👉 Your pick' : `${picker?.name ?? 'Someone'} picks`}</h2>
          {quiz.board && <Tiles view={view} onPick={quiz.myPick || host ? (tileId) => room.send({ type: 'pick', tileId }) : undefined} />}
          <Scores view={view} limit={5} />
        </>
      );

    case 'q_wager': {
      const who = byId(view, quiz.wagerPlayerId);
      return (
        <>
          <div class="act-card"><div class="eyebrow">{quiz.clue!.category}</div><h1>Daily Double</h1></div>
          <Timer view={view} skew={room.skew} />
          {quiz.wagerPlayerId === me.id
            ? <WagerForm max={quiz.wagerMax} min={Math.min(5, quiz.wagerMax)} onBet={(amount) => room.send({ type: 'wager', amount })} />
            : <p class="center">{who?.name} is deciding what to risk…</p>}
          {host && <ClueScreen view={view} />}
        </>
      );
    }

    case 'q_clue': {
      const canBuzz = !host && !quiz.lockedOut;
      return (
        <>
          <ClueScreen view={view} />
          <Timer view={view} skew={room.skew} />
          {host ? (
            quiz.buzzerOpen
              ? <p class="center">Buzzers are open…</p>
              : <button class="cta huge" onClick={() => room.send({ type: 'openBuzzers' })}>🔓 Done reading: open buzzers</button>
          ) : (
            <button
              class={`buzzer${quiz.buzzerOpen ? ' live' : ''}`}
              disabled={!canBuzz}
              // pointerdown, not click: every millisecond counts.
              onPointerDown={(e) => { e.preventDefault(); navigator.vibrate?.(40); sfx.lock(); room.send({ type: 'buzz' }); }}
              onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && room.send({ type: 'buzz' })}
            >
              {quiz.lockedOut ? 'Locked out' : quiz.buzzerOpen ? 'BUZZ!' : 'Wait for it…'}
            </button>
          )}
        </>
      );
    }

    case 'q_judging':
      return (
        <>
          <div class="culprit">
            {winner && <div class="halo"><Avatar player={winner} size={100} /></div>}
            <div class="culprit-name">{winner?.id === me.id ? 'You!' : winner?.name}</div>
            <p>{winner?.id === me.id ? 'Say your answer out loud.' : 'is answering…'}</p>
          </div>
          <ClueScreen view={view} />
          {host && (
            <div class="row judge">
              <button class="yes grow" onClick={() => { sfx.correct(); room.send({ type: 'judge', correct: true }); }}>✓ Correct</button>
              <button class="no grow" onClick={() => { sfx.wrong(); room.send({ type: 'judge', correct: false }); }}>✕ Wrong</button>
            </div>
          )}
        </>
      );

    case 'q_reveal':
    case 'q_final_reveal':
      return (
        <>
          <ClueScreen view={view} />
          <Outcome view={view} />
          {(host || (view.phase === 'q_reveal' && quiz.pickerId === me.id)) && <button class="cta" onClick={next}>{view.phase === 'q_final_reveal' ? 'Crown the winner' : 'Back to the board'}</button>}
          <Scores view={view} limit={5} />
        </>
      );

    case 'q_break':
      return (
        <>
          <div class="act-card"><div class="eyebrow">Round complete</div><h1>{quiz.round + 1 < quiz.rounds ? 'Double Jeoparty' : 'Final Jeoparty'}</h1></div>
          <Scores view={view} />
          {host && <button class="cta huge" onClick={next}>Continue</button>}
        </>
      );

    case 'q_final_wager':
    case 'q_final_clue':
    case 'q_final_judging': {
      const final = quiz.final!;
      return (
        <>
          <div class="panel center stack"><div class="eyebrow">Final Jeoparty</div><h1>{final.category}</h1></div>
          <Timer view={view} skew={room.skew} />
          {(host || view.phase !== 'q_final_wager') && <ClueScreen view={view} />}
          {view.phase === 'q_final_wager' && (
            final.playing && final.myWager === null ? <WagerForm max={quiz.wagerMax} min={0} onBet={(amount) => room.send({ type: 'wager', amount })} />
            : <p class="center">{final.myWager !== null ? `You bet ${pts(final.myWager)}.` : host ? 'Bets are coming in…' : 'You sit this one out. Only positive scores play.'}</p>
          )}
          {view.phase === 'q_final_clue' && final.playing && (
            <form class="panel stack" onSubmit={(e) => { e.preventDefault(); sfx.lock(); room.send({ type: 'finalAnswer', text: answer }); }}>
              <input value={answer} onInput={(e) => setAnswer(e.currentTarget.value)} placeholder="Your answer" maxLength={200} aria-label="Your answer" />
              <button class="cta">{final.myAnswer === null ? 'Submit' : 'Change answer'}</button>
              {final.myAnswer !== null && <p class="muted">Locked in: {final.myAnswer}</p>}
            </form>
          )}
          {view.phase === 'q_final_judging' && !host && <p class="center">The quizmaster is judging…</p>}
          {final.judging && (
            <div class="panel stack">
              {final.judging.map((entry) => {
                const p = byId(view, entry.playerId);
                return (
                  <div class="row" key={entry.side}>
                    {p && <Avatar player={p} size={28} />}
                    <span class="grow"><b>{p?.team != null && view.settings.teams ? view.teamNames[p.team] : p?.name}</b>: {entry.answer || <em class="muted">no answer</em>} <small class="muted">({pts(entry.wager)})</small></span>
                    <button class={entry.correct === true ? 'tiny yes' : 'tiny'} aria-label="Correct" onClick={() => room.send({ type: 'judgeFinal', side: entry.side, correct: true })}>✓</button>
                    <button class={entry.correct === false ? 'tiny no' : 'tiny'} aria-label="Wrong" onClick={() => room.send({ type: 'judgeFinal', side: entry.side, correct: false })}>✕</button>
                  </div>
                );
              })}
              <button class="cta" disabled={final.judging.some((e) => e.correct === null)} onClick={() => room.send({ type: 'revealFinal' })}>Reveal the results</button>
            </div>
          )}
        </>
      );
    }
    default:
      return null;
  }
}

// ── Big screen ─────────────────────────────────────────────────────────────

export function ClassicScreen({ view, skew, onRect, BoardSlot }: {
  view: View;
  skew: number;
  onRect: (rect: Rect) => void;
  BoardSlot: (props: { columns: NonNullable<View['quiz']>['board'] & {}; onRect: (rect: Rect) => void }) => preact.JSX.Element;
}) {
  const quiz = view.quiz!;
  const picker = byId(view, quiz.pickerId);
  const winner = byId(view, quiz.buzzWinnerId);
  switch (view.phase) {
    case 'q_board':
      return (
        <>
          <div class="picking">
            {picker && <Avatar player={picker} size="6vmin" />}
            <h2>{picker?.name} picks{quiz.rounds > 1 && quiz.round > 0 ? ' · Double Jeoparty' : ''}</h2>
          </div>
          {quiz.board && <BoardSlot columns={quiz.board} onRect={onRect} />}
        </>
      );
    case 'q_wager':
      return (
        <div class="tv-intro">
          <h1 class="fallback-title">Daily Double</h1>
          <div class="act-card"><div class="eyebrow">{quiz.clue!.category}</div><p>{byId(view, quiz.wagerPlayerId)?.name} is deciding what to risk…</p></div>
          <Timer view={view} skew={skew} />
        </div>
      );
    case 'q_clue':
      return (
        <div class="tv-clue classic">
          <ClueScreen view={view} />
          <div class={quiz.buzzerOpen ? 'lamp live' : 'lamp'}>{quiz.buzzerOpen ? 'BUZZ IN!' : 'Listen…'}</div>
          <Timer view={view} skew={skew} />
          {quiz.lockedOutIds.length > 0 && <p class="center muted">Locked out: {quiz.lockedOutIds.map((id) => byId(view, id)?.name).join(', ')}</p>}
        </div>
      );
    case 'q_judging':
      return (
        <div class="tv-intro">
          <ClueScreen view={view} />
          <div class="act-card"><h1>{winner?.team != null && view.settings.teams ? `${view.teamNames[winner.team]}: ` : ''}{winner?.name}</h1></div>
        </div>
      );
    case 'q_reveal':
    case 'q_final_reveal':
      return (
        <div class="tv-clue classic">
          <ClueScreen view={view} />
          <Outcome view={view} />
        </div>
      );
    case 'q_break':
      return (
        <div class="tv-intro">
          <h1 class="fallback-title">{quiz.round + 1 < quiz.rounds ? 'Double Jeoparty' : 'Final Jeoparty'}</h1>
          <div class="act-card"><div class="eyebrow">Round complete</div></div>
        </div>
      );
    case 'q_final_wager':
    case 'q_final_clue':
    case 'q_final_judging':
      return (
        <div class="tv-clue classic">
          {view.phase === 'q_final_wager' ? (
            <>
              <h1 class="fallback-title">Final Jeoparty</h1>
              <div class="act-card"><div class="eyebrow">The category is</div><h1>{quiz.final!.category}</h1></div>
            </>
          ) : <ClueScreen view={view} />}
          <Timer view={view} skew={skew} />
          <div class="ready">
            {view.players.filter((p) => !p.isHost).map((p) => (
              <div key={p.id} class={quiz.final!.doneIds.includes(p.id) ? 'in' : ''}><Avatar player={p} size="clamp(28px, 4.6vmin, 72px)" /><span>{p.name}</span></div>
            ))}
          </div>
        </div>
      );
    default:
      return null;
  }
}
