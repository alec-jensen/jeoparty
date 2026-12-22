// What each person is allowed to see. This file is the secrecy boundary:
// authorship, other people's stories and answers never leave the server early.
import type { Award, ClueView, View } from '../shared/types.ts';
import { clueValue, contestants, dailyMax, finalMax } from './engine.ts';
import type { Room } from './room.ts';

export function awards(room: Room): Award[] {
  const out: Award[] = [];
  const players = contestants(room);
  const give = (title: string, blurb: string, score: (p: (typeof players)[number]) => number | null, stat: (p: (typeof players)[number]) => string) => {
    const ranked = players
      .map((p) => ({ p, v: score(p) }))
      .filter((x): x is { p: (typeof players)[number]; v: number } => x.v !== null)
      .sort((a, b) => b.v - a.v);
    if (ranked[0]) out.push({ title, blurb, playerId: ranked[0].p.id, stat: stat(ranked[0].p) });
  };
  const pct = (a: number, b: number) => `${Math.round((100 * a) / b)}%`;

  give('The Detective', 'Saw right through everyone', (p) => p.stats.correct || null, (p) => `${p.stats.correct} correct`);
  if (room.mode === 'story') {
    give('Master of Disguise', 'Nobody suspected a thing', (p) => (p.stats.fooled ? p.stats.fooled / p.stats.faced : null), (p) => `fooled ${pct(p.stats.fooled, p.stats.faced)}`);
    const slickest = Math.max(0, ...players.map((p) => (p.stats.faced ? p.stats.fooled / p.stats.faced : 0)));
    // Only someone genuinely easier to read than the Master of Disguise.
    give('Open Book', 'Could not be more obvious', (p) => (p.stats.faced && p.stats.fooled / p.stats.faced < slickest ? 1 - p.stats.fooled / p.stats.faced : null), (p) => `caught ${pct(p.stats.faced - p.stats.fooled, p.stats.faced)}`);
    give('Usual Suspect', 'Blamed for things they never did', (p) => p.stats.blamed || null, (p) => `wrongly accused ×${p.stats.blamed}`);
  }
  give('Quick Draw', 'Fastest fingers in the room', (p) => (p.stats.fastestMs === null ? null : -p.stats.fastestMs), (p) => `${(p.stats.fastestMs! / 1000).toFixed(2)}s`);
  return out;
}

export function viewFor(room: Room, viewerId: string | null, now: number): View {
  const me = room.players.find((p) => p.id === viewerId) ?? null;
  const isHost = me?.id === room.hostId;
  const quizmaster = room.mode === 'classic' && isHost;
  const game = room.game;
  const phase = room.phase;

  let clue: ClueView | null = null;
  if (game?.active && ['wager', 'clue', 'judging'].includes(phase)) {
    const a = game.active;
    const c = game.clues[a.clueId]!;
    const hidden = phase === 'wager';
    const mine = me ? a.guesses[me.id] : undefined;
    clue = {
      tileId: c.id,
      category: c.category,
      value: clueValue(c),
      special: c.special,
      text: hidden ? '' : c.text,
      photo: hidden ? null : c.photo,
      deadline: room.deadline,
      duration: room.duration,
      answeredIds: Object.keys(a.guesses),
      myPick: mine?.pick ?? null,
      myDouble: mine?.double ?? false,
      isMine: !!me && c.authorId === me.id,
      buzzerOpen: a.buzzerOpen,
      buzzWinnerId: a.buzzWinnerId,
      lockedOutIds: a.lockedOut,
      wagerPlayerId: a.wagerPlayerId,
      wager: a.wager,
      wagerMax: a.wagerPlayerId ? dailyMax(room, a.wagerPlayerId) : 0,
      answer: quizmaster ? c.answer : null,
    };
  }

  let final: View['final'] = null;
  if (game?.final && phase.startsWith('final_')) {
    const f = game.final;
    const done = phase === 'final_wager' ? f.wagers : room.mode === 'story' ? f.guesses : f.answers;
    final = {
      category: f.clue.category,
      eligibleIds: f.eligible,
      doneIds: Object.keys(done),
      myWager: me ? (f.wagers[me.id] ?? null) : null,
      wagerMax: me ? finalMax(room, me.id) : 0,
      judging:
        quizmaster && phase === 'final_judging'
          ? f.eligible.map((id) => ({ playerId: id, answer: f.answers[id] ?? '', wager: f.wagers[id] ?? 0, correct: f.judgments[id] ?? null }))
          : null,
    };
    if (phase === 'final_clue' || phase === 'final_judging') {
      clue = {
        tileId: f.clue.id, category: f.clue.category, value: f.clue.value, special: false,
        text: f.clue.text, photo: f.clue.photo, deadline: room.deadline, duration: room.duration,
        answeredIds: Object.keys(done), myPick: me ? (f.guesses[me.id] ?? null) : null, myDouble: false,
        isMine: !!me && f.clue.authorId === me.id, buzzerOpen: false, buzzWinnerId: null, lockedOutIds: [],
        wagerPlayerId: null, wager: null, wagerMax: 0, answer: quizmaster ? f.clue.answer : null,
      };
    }
  }

  const round = game?.rounds[game.round];
  return {
    serverNow: now,
    code: room.code,
    mode: room.mode,
    phase,
    paused: room.paused,
    deadline: room.deadline,
    duration: room.duration,
    settings: room.settings,
    categories: room.categories,
    players: room.players.map((p) => ({
      id: p.id, name: p.name, color: p.color, face: p.face, score: p.score, online: p.online,
      isHost: p.id === room.hostId,
      quizmaster: room.mode === 'classic' && p.id === room.hostId,
      storyCount: room.stories.filter((s) => s.authorId === p.id).length,
    })),
    me: me
      ? { id: me.id, isHost, quizmaster, chips: me.chips, stories: room.stories.filter((s) => s.authorId === me.id) }
      : null,
    boardText: quizmaster ? room.boardText : null,
    storyTotal: room.stories.length,
    board:
      game && round
        ? {
            round: game.round,
            totalRounds: game.rounds.length,
            columns: round.columns.map((col) => ({
              title: col.title,
              tiles: col.clueIds.map((id) => ({ id, value: game.clues[id]!.value, used: game.clues[id]!.used })),
            })),
          }
        : null,
    pickerId: game?.pickerId ?? null,
    clue,
    result: game && (phase === 'reveal' || phase === 'final_reveal') ? game.result : null,
    final,
    awards: phase === 'over' && game ? awards(room) : null,
    recap:
      phase === 'over' && game
        ? game.history.map((h) => {
            const c = game.clues[h.clueId]!;
            return { category: c.category, text: c.text, photo: c.photo, authorId: c.authorId, answer: c.answer, correct: h.correct, guesses: h.guesses };
          })
        : null,
  };
}
