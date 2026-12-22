// Classic Jeoparty: the host is quizmaster, everyone else (or their team) buzzes in.
import { playableBoard } from '../shared/boardDoc.ts';
import type { Action, QuizOutcome, QuizView } from '../shared/types.ts';
import type { Ctx } from './engine.ts';
import type { Player, Quiz, QuizClue, Room } from './room.ts';

export const BUZZ_WINDOW_MS = 250;
export const BUZZ_TIMEOUT_MS = 8000;
export const EARLY_BUZZ_PENALTY_MS = 300;
const WAGER_MS = 30_000;
const FINAL_ANSWER_MS = 30_000;

const find = (room: Room, id: string) => room.players.find((p) => p.id === id);
export const contestants = (room: Room) => room.players.filter((p) => p.id !== room.hostId);
/** Who a score belongs to: the team in a team game, otherwise the player. */
export const sideOf = (room: Room, p: Player) => (room.settings.teams && p.team !== null ? `team${p.team}` : p.id);
const members = (room: Room, side: string) => contestants(room).filter((p) => sideOf(room, p) === side);
const sides = (room: Room) => [...new Set(contestants(room).map((p) => sideOf(room, p)))];
const sideScore = (room: Room, side: string) => members(room, side)[0]?.score ?? 0;
export function addScore(room: Room, side: string, delta: number) {
  for (const p of members(room, side)) p.score += delta;
}

/** Puts anyone without a team on the smallest one. */
export function fillTeams(room: Room) {
  const n = room.settings.teams;
  for (const p of room.players) {
    if (!n || p.id === room.hostId || (p.team !== null && p.team >= n)) p.team = null;
  }
  if (!n) return;
  for (const p of contestants(room)) {
    if (p.team !== null) continue;
    const sizes = Array.from({ length: n }, (_, t) => contestants(room).filter((o) => o.team === t).length);
    p.team = sizes.indexOf(Math.min(...sizes));
  }
}

function setPhase(room: Room, phase: Room['phase'], now: number, ms: number | null = null) {
  room.phase = phase;
  room.deadline = ms === null ? null : now + ms;
  room.duration = ms ?? 0;
  room.paused = false;
  room.pausedLeft = null;
}

function randomSidePicker(room: Room, ctx: Ctx): string | null {
  const online = contestants(room).filter((p) => p.online);
  const pool = online.length ? online : contestants(room);
  return pool[Math.floor(ctx.rng() * pool.length)]?.id ?? null;
}

export function startQuiz(room: Room, ctx: Ctx): string | null {
  if (!contestants(room).length) return 'At least one contestant needs to join.';
  if (room.settings.teams && contestants(room).length < room.settings.teams) return `You need at least ${room.settings.teams} contestants for that many teams.`;
  const board = playableBoard(room.boardDoc);
  if (!board.rounds.length) return 'Finish at least one clue (with its answer) first.';
  fillTeams(room);

  const clues: Quiz['clues'] = {};
  let n = 0;
  const make = (category: string, value: number, text: string, answer: string, double: boolean): QuizClue => {
    const id = `q${++n}`;
    return (clues[id] = { id, category, value, text, answer, double, used: false });
  };
  const rounds = board.rounds.map((r) => ({
    columns: r.categories.map((c) => ({
      title: c.title,
      clueIds: c.clues.map((q) => make(c.title, q.value, q.text, q.answer, q.double && room.settings.doubles).id),
    })),
  }));
  const f = board.final;
  room.quiz = {
    rounds, clues, round: 0, pickerId: randomSidePicker(room, ctx), active: null, outcome: null, last: null,
    final: f ? { clueId: make(f.category, 0, f.text, f.answer, false).id, eligible: [], wagers: {}, answers: {}, judgments: {} } : null,
  };
  setPhase(room, 'q_board', ctx.now);
  return null;
}

const activeClue = (quiz: Quiz) => quiz.clues[quiz.active!.clueId]!;
const topValue = (quiz: Quiz) => Math.max(...quiz.rounds[quiz.round]!.columns.flatMap((c) => c.clueIds.map((id) => quiz.clues[id]!.value)));
export function dailyMax(room: Room, playerId: string) {
  return Math.max(find(room, playerId)?.score ?? 0, topValue(room.quiz!));
}

function openClue(room: Room, clueId: string, ctx: Ctx) {
  const quiz = room.quiz!;
  const clue = quiz.clues[clueId]!;
  quiz.outcome = null;
  quiz.active = {
    clueId, openedAt: ctx.now, buzzes: [], buzzerOpen: false, buzzWindowEnds: null, buzzWinnerId: null,
    lockedOut: [], earlyUntil: {}, wagerPlayerId: null, wager: null, rows: [],
  };
  if (clue.double && quiz.pickerId && find(room, quiz.pickerId)) {
    quiz.active.wagerPlayerId = quiz.pickerId;
    setPhase(room, 'q_wager', ctx.now, WAGER_MS);
  } else {
    // Buzzers stay shut while the quizmaster reads the clue aloud.
    setPhase(room, 'q_clue', ctx.now);
  }
}

function openBuzzers(room: Room, now: number) {
  const a = room.quiz!.active!;
  Object.assign(a, { buzzerOpen: true, openedAt: now, buzzes: [], buzzWindowEnds: null, buzzWinnerId: null });
  setPhase(room, 'q_clue', now, BUZZ_TIMEOUT_MS);
}

function showAnswer(room: Room, ctx: Ctx) {
  const quiz = room.quiz!;
  const clue = activeClue(quiz);
  clue.used = true;
  quiz.outcome = { clueId: clue.id, rows: quiz.active!.rows };
  quiz.last = clue.id;
  quiz.active = null;
  setPhase(room, 'q_reveal', ctx.now);
}

function resolveBuzz(room: Room, ctx: Ctx) {
  const a = room.quiz!.active!;
  const first = Math.min(...a.buzzes.map((b) => b.pressedAt));
  const tied = a.buzzes.filter((b) => b.pressedAt === first);
  a.buzzWinnerId = tied[Math.floor(ctx.rng() * tied.length)]!.playerId;
  a.buzzerOpen = false;
  a.buzzWindowEnds = null;
  const winner = find(room, a.buzzWinnerId);
  if (winner) winner.stats.fastestMs = Math.min(winner.stats.fastestMs ?? Infinity, Math.max(0, first - a.openedAt));
  setPhase(room, 'q_judging', ctx.now);
}

function judge(room: Room, correct: boolean, ctx: Ctx) {
  const quiz = room.quiz!;
  const a = quiz.active!;
  const player = find(room, a.buzzWinnerId!);
  if (!player) return showAnswer(room, ctx);
  const value = a.wager ?? activeClue(quiz).value;
  const delta = correct ? value : -value;
  const side = sideOf(room, player);
  addScore(room, side, delta);
  player.stats.guesses++;
  a.rows.push({ playerId: player.id, correct, delta });
  if (correct) {
    player.stats.correct++;
    player.streak++;
    player.stats.bestStreak = Math.max(player.stats.bestStreak, player.streak);
    quiz.pickerId = player.id;
    return showAnswer(room, ctx);
  }
  player.streak = 0;
  a.lockedOut.push(side);
  const stillIn = contestants(room).some((p) => p.online && !a.lockedOut.includes(sideOf(room, p)));
  if (a.wagerPlayerId || !stillIn) return showAnswer(room, ctx);
  openBuzzers(room, ctx.now);
}

const roundDone = (quiz: Quiz) => quiz.rounds[quiz.round]!.columns.every((c) => c.clueIds.every((id) => quiz.clues[id]!.used));

function backToBoard(room: Room, ctx: Ctx) {
  const quiz = room.quiz!;
  quiz.active = null;
  quiz.outcome = null;
  if (!quiz.pickerId || !find(room, quiz.pickerId)?.online) quiz.pickerId = randomSidePicker(room, ctx);
  if (!roundDone(quiz)) return setPhase(room, 'q_board', ctx.now);
  if (quiz.round + 1 < quiz.rounds.length || quiz.final) return setPhase(room, 'q_break', ctx.now);
  setPhase(room, 'over', ctx.now);
}

function nextRound(room: Room, ctx: Ctx) {
  const quiz = room.quiz!;
  if (quiz.round + 1 < quiz.rounds.length) {
    quiz.round++;
    // Last place picks first, so there is always a way back.
    quiz.pickerId = [...contestants(room)].sort((a, b) => a.score - b.score)[0]?.id ?? null;
    return setPhase(room, 'q_board', ctx.now);
  }
  quiz.final!.eligible = sides(room).filter((s) => sideScore(room, s) > 0);
  if (!quiz.final!.eligible.length) return setPhase(room, 'over', ctx.now);
  setPhase(room, 'q_final_wager', ctx.now, WAGER_MS);
}

function openFinalClue(room: Room, ctx: Ctx) {
  const final = room.quiz!.final!;
  for (const s of final.eligible) final.wagers[s] ??= 0;
  setPhase(room, 'q_final_clue', ctx.now, FINAL_ANSWER_MS);
}

function judgeFinals(room: Room, ctx: Ctx) {
  const final = room.quiz!.final!;
  for (const s of final.eligible) final.answers[s] ??= '';
  setPhase(room, 'q_final_judging', ctx.now);
}

function revealFinal(room: Room, ctx: Ctx) {
  const quiz = room.quiz!;
  const final = quiz.final!;
  const rows: QuizOutcome[] = [];
  for (const side of final.eligible) {
    const correct = !!final.judgments[side];
    const delta = (correct ? 1 : -1) * (final.wagers[side] ?? 0);
    addScore(room, side, delta);
    const who = members(room, side)[0];
    if (who) rows.push({ playerId: who.id, correct, delta, answer: final.answers[side] });
  }
  quiz.clues[final.clueId]!.used = true;
  quiz.outcome = { clueId: final.clueId, rows };
  quiz.last = final.clueId;
  setPhase(room, 'q_final_reveal', ctx.now);
}

export function quizAdvance(room: Room, ctx: Ctx) {
  const final = room.quiz?.final;
  if (!final || room.paused) return;
  const waiting = (done: Record<string, unknown>) =>
    final.eligible.some((s) => !(s in done) && members(room, s).some((p) => p.online));
  if (room.phase === 'q_final_wager' && Object.keys(final.wagers).length && !waiting(final.wagers)) openFinalClue(room, ctx);
  else if (room.phase === 'q_final_clue' && Object.keys(final.answers).length && !waiting(final.answers)) judgeFinals(room, ctx);
}

export const quizWake = (room: Room) => room.quiz?.active?.buzzWindowEnds ?? room.deadline;

export function quizTick(room: Room, ctx: Ctx): boolean {
  const wake = quizWake(room);
  if (room.paused || wake === null || ctx.now < wake) return false;
  const a = room.quiz!.active;
  if (a?.buzzWindowEnds != null) resolveBuzz(room, ctx);
  else if (room.phase === 'q_clue') showAnswer(room, ctx); // nobody buzzed
  else if (room.phase === 'q_wager' && a) {
    a.wager = Math.min(5, dailyMax(room, a.wagerPlayerId!));
    a.buzzWinnerId = a.wagerPlayerId;
    setPhase(room, 'q_judging', ctx.now);
  } else if (room.phase === 'q_final_wager') openFinalClue(room, ctx);
  else if (room.phase === 'q_final_clue') judgeFinals(room, ctx);
  else room.deadline = null;
  return true;
}

export function pauseQuiz(room: Room, ctx: Ctx) {
  if (room.quiz?.active?.buzzWindowEnds != null) resolveBuzz(room, ctx);
}

/** The in-game actions of classic mode. Returns a refusal message, or null. */
export function quizAct(room: Room, playerId: string, action: Action, ctx: Ctx): string | null {
  const quiz = room.quiz!;
  const player = find(room, playerId)!;
  const isHost = playerId === room.hostId;
  const side = sideOf(room, player);

  switch (action.type) {
    case 'pick': {
      if (room.phase !== 'q_board') return null;
      if (!isHost && (!quiz.pickerId || sideOf(room, find(room, quiz.pickerId)!) !== side)) return "It's not your pick.";
      const inRound = quiz.rounds[quiz.round]!.columns.some((c) => c.clueIds.includes(action.tileId));
      if (!inRound || quiz.clues[action.tileId]!.used) return 'That clue is gone.';
      openClue(room, action.tileId, ctx);
      return null;
    }
    case 'wager': {
      const amount = Math.floor(Number(action.amount));
      if (!Number.isFinite(amount)) return 'Enter a number.';
      if (room.phase === 'q_wager' && quiz.active?.wagerPlayerId === playerId) {
        const max = dailyMax(room, playerId);
        quiz.active.wager = Math.max(Math.min(5, max), Math.min(max, amount));
        quiz.active.buzzWinnerId = playerId;
        setPhase(room, 'q_judging', ctx.now);
      } else if (room.phase === 'q_final_wager' && quiz.final?.eligible.includes(side)) {
        if (side in quiz.final.wagers) return 'Wager already locked.';
        quiz.final.wagers[side] = Math.max(0, Math.min(sideScore(room, side), amount));
        quizAdvance(room, ctx);
      }
      return null;
    }
    case 'buzz': {
      const a = quiz.active;
      if (room.phase !== 'q_clue' || !a || isHost) return null;
      if (a.lockedOut.includes(side) || a.buzzes.some((b) => b.playerId === playerId)) return null;
      if (!a.buzzerOpen) {
        a.earlyUntil[playerId] = ctx.now + EARLY_BUZZ_PENALTY_MS;
        return null;
      }
      if (ctx.now < (a.earlyUntil[playerId] ?? 0)) return null;
      const pressedAt = Math.max(a.openedAt, ctx.now - Math.min(ctx.latencyMs ?? 0, 250));
      a.buzzes.push({ playerId, pressedAt });
      a.buzzWindowEnds ??= ctx.now + BUZZ_WINDOW_MS;
      return null;
    }
    case 'openBuzzers':
      if (room.phase === 'q_clue' && quiz.active && !quiz.active.buzzerOpen) openBuzzers(room, ctx.now);
      return null;
    case 'judge':
      if (room.phase === 'q_judging' && quiz.active) judge(room, !!action.correct, ctx);
      return null;
    case 'finalAnswer': {
      if (room.phase !== 'q_final_clue' || !quiz.final?.eligible.includes(side)) return 'Too late!';
      const text = String(action.text ?? '').trim().slice(0, 200);
      if (!text) return 'Write an answer first.';
      quiz.final.answers[side] = text;
      quizAdvance(room, ctx);
      return null;
    }
    case 'judgeFinal':
      if (room.phase === 'q_final_judging' && quiz.final?.eligible.includes(action.side)) quiz.final.judgments[action.side] = !!action.correct;
      return null;
    case 'revealFinal':
      if (room.phase !== 'q_final_judging' || !quiz.final) return null;
      if (!quiz.final.eligible.every((s) => s in quiz.final!.judgments)) return 'Judge every answer first.';
      revealFinal(room, ctx);
      return null;
    case 'revealNow':
      if (room.phase === 'q_clue') showAnswer(room, ctx);
      else if (room.phase === 'q_final_wager') openFinalClue(room, ctx);
      else if (room.phase === 'q_final_clue') judgeFinals(room, ctx);
      return null;
    case 'skip':
      if (!quiz.active || !['q_clue', 'q_wager', 'q_judging'].includes(room.phase)) return null;
      activeClue(quiz).used = true;
      backToBoard(room, ctx);
      return null;
    case 'next': {
      if (room.phase === 'q_reveal') {
        if (!isHost && quiz.pickerId !== playerId) return 'Waiting for the host.';
        backToBoard(room, ctx);
      } else if (!isHost) return 'Only the host can do that.';
      else if (room.phase === 'q_break') nextRound(room, ctx);
      else if (room.phase === 'q_final_reveal') setPhase(room, 'over', ctx.now);
      return null;
    }
    default:
      return null;
  }
}

/** Keeps a game going after someone is removed. Call after they've left room.players. */
export function quizRemove(room: Room, playerId: string, ctx: Ctx) {
  const quiz = room.quiz!;
  if (quiz.pickerId === playerId) quiz.pickerId = contestants(room).find((p) => p.online)?.id ?? null;
  if (quiz.final) {
    const left = new Set(sides(room));
    quiz.final.eligible = quiz.final.eligible.filter((s) => left.has(s));
  }
  const a = quiz.active;
  if (a) {
    a.buzzes = a.buzzes.filter((b) => b.playerId !== playerId);
    if (!a.buzzes.length) a.buzzWindowEnds = null;
    if (a.wagerPlayerId === playerId) return backToBoard(room, ctx);
    if (a.buzzWinnerId === playerId) {
      a.buzzWinnerId = null;
      openBuzzers(room, ctx.now);
    }
  }
  quizAdvance(room, ctx);
}

export function quizView(room: Room, me: Player | null): QuizView | null {
  const quiz = room.quiz;
  if (!quiz) return null;
  const phase = room.phase;
  const isHost = me?.id === room.hostId;
  const a = quiz.active;
  const final = quiz.final;
  const inFinal = phase.startsWith('q_final') && !!final;
  const clueId = inFinal ? final.clueId : (a?.clueId ?? quiz.outcome?.clueId ?? null);
  const clue = clueId ? quiz.clues[clueId]! : null;
  const revealed = phase === 'q_reveal' || phase === 'q_final_reveal';
  // The text stays hidden while anyone is still betting on it.
  const hidden = phase === 'q_wager' || phase === 'q_final_wager';
  const mySide = me && !isHost ? sideOf(room, me) : null;
  const sidePlayers = (side: string) => members(room, side).map((p) => p.id);

  return {
    round: quiz.round,
    rounds: quiz.rounds.length,
    hasFinal: !!final,
    board: phase === 'q_board' ? quiz.rounds[quiz.round]!.columns.map((c) => ({
      title: c.title,
      tiles: c.clueIds.map((id) => ({ id, value: quiz.clues[id]!.value, used: quiz.clues[id]!.used })),
    })) : null,
    pickerId: quiz.pickerId,
    myPick: !!mySide && !!quiz.pickerId && !!find(room, quiz.pickerId) && sideOf(room, find(room, quiz.pickerId)!) === mySide,
    clue: clue && phase !== 'q_board' && phase !== 'q_break' && phase !== 'over' ? {
      id: clue.id,
      category: clue.category,
      value: a?.wager ?? clue.value,
      daily: clue.double,
      text: hidden && !isHost ? '' : clue.text,
      answer: revealed || isHost ? clue.answer : null,
    } : null,
    lastClueId: quiz.last,
    buzzerOpen: a?.buzzerOpen ?? false,
    buzzWinnerId: a?.buzzWinnerId ?? null,
    lockedOut: !!mySide && !!a?.lockedOut.includes(mySide),
    lockedOutIds: (a?.lockedOut ?? []).flatMap(sidePlayers),
    wagerPlayerId: a?.wagerPlayerId ?? null,
    wagerMax: a?.wagerPlayerId ? dailyMax(room, a.wagerPlayerId) : mySide ? sideScore(room, mySide) : 0,
    outcome: revealed ? (quiz.outcome?.rows ?? []) : [],
    final: inFinal ? {
      category: quiz.clues[final.clueId]!.category,
      playing: !!mySide && final.eligible.includes(mySide),
      doneIds: final.eligible.filter((s) => s in (phase === 'q_final_wager' ? final.wagers : final.answers)).flatMap(sidePlayers),
      myWager: mySide ? (final.wagers[mySide] ?? null) : null,
      myAnswer: mySide ? (final.answers[mySide] ?? null) : null,
      judging: isHost && phase === 'q_final_judging' ? final.eligible.map((side) => ({
        side,
        playerId: sidePlayers(side)[0]!,
        answer: final.answers[side] ?? '',
        wager: final.wagers[side] ?? 0,
        correct: final.judgments[side] ?? null,
      })) : null,
    } : null,
  };
}
