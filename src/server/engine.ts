// The rules. Every state change goes through act() or tick(); both are
// synchronous and take the clock and randomness as arguments.
//
// Nothing here can stall: every in-game phase carries a deadline unless
// somebody deliberately holds or pauses it.
import {
  ALL_INS, AVATAR_COLORS, AVATAR_FACES, BEST_STORY_BONUS, MAX_STARS, MIN_PLAYERS, MIN_STORIES,
  type Action, type Result, type ResultRow,
} from '../shared/types.ts';
import { cleanBoard } from '../shared/boardDoc.ts';
import { addScore, fillTeams, pauseQuiz, quizAct, quizAdvance, quizRemove, quizTick, quizWake, sideOf, startQuiz } from './classic.ts';
import { buildShow, shuffle, type Rng } from './planner.ts';
import type { Act, Clue, Guess, Player, Room, Show, Stats } from './room.ts';

const PACE = {
  chill: { clue: 45, speed: 18, match: 100 },
  normal: { clue: 30, speed: 12, match: 70 },
  fast: { clue: 20, speed: 9, match: 50 },
} as const;

export const TIMES = {
  intro: 7000,
  pick: 25_000,
  reveal: 18_000,
  rapsheet: 6500,
  matchStep: 6000,
  matchSummary: 9000,
  wager: 30_000,
  finalReveal: 40_000,
  vote: 45_000,
};

const LINEUP = { board: 6, speed: 4, final: 8 } as const;
const FINAL_FLOOR = 500;

export interface Ctx {
  now: number;
  rng: Rng;
  /** Measured one-way network latency of the acting player. */
  latencyMs?: number;
}

export const emptyStats = (): Stats => ({ correct: 0, guesses: 0, fooled: 0, faced: 0, blamed: 0, fastestMs: null, bestStreak: 0 });

const round10 = (n: number) => Math.round(n / 10) * 10;
const find = (room: Room, id: string) => room.players.find((p) => p.id === id);
export const currentAct = (show: Show): Act | undefined => show.acts[show.act];

export function clueValue(clue: Clue): number {
  return clue.special ? clue.value * 2 : clue.value;
}

export function finalMax(room: Room, playerId: string): number {
  // Anyone can bet the floor, so nobody is ever out of it.
  return Math.max(find(room, playerId)?.score ?? 0, FINAL_FLOOR);
}

function setPhase(room: Room, phase: Room['phase'], now: number, ms: number | null = null) {
  room.phase = phase;
  room.deadline = ms === null ? null : now + ms;
  room.duration = ms ?? 0;
  room.paused = false;
  room.pausedLeft = null;
}

function answerMs(room: Room): number {
  const show = room.show!;
  const kind = currentAct(show)!.kind;
  const pace = PACE[room.settings.pace];
  return (kind === 'speed' ? pace.speed : kind === 'final' ? pace.clue * 1.5 : pace.clue) * 1000;
}

/** A lineup with the author in it, favouring people who haven't been suspects lately. */
function lineup(room: Room, clue: Clue, size: number, ctx: Ctx): string[] {
  const show = room.show!;
  const others = shuffle(room.players.filter((p) => p.id !== clue.authorId), ctx.rng)
    .sort((a, b) => Number(b.online) - Number(a.online) || (show.accused[a.id] ?? 0) - (show.accused[b.id] ?? 0));
  const ids = [clue.authorId, ...others.slice(0, size - 1).map((p) => p.id)];
  for (const id of ids) show.accused[id] = (show.accused[id] ?? 0) + 1;
  return shuffle(ids, ctx.rng);
}

// ── Scoring ────────────────────────────────────────────────────────────────

interface Rules {
  value: number;
  /** Extra share of the value for an instant answer. */
  speedBonus: number;
  duration: number;
  streaks: boolean;
}

/** Unmasks one story: pays guessers and the author, and records what happened. */
function settle(room: Room, clue: Clue, rules: Rules): Result {
  const show = room.show!;
  const guesses = show.guesses[clue.id] ?? {};
  const author = find(room, clue.authorId);
  const rows: ResultRow[] = [];
  let wrong = 0;
  let voters = 0;

  for (const player of room.players) {
    if (player.id === clue.authorId) continue;
    const guess: Guess | undefined = guesses[player.id];
    const wager = currentAct(show)?.kind === 'final' ? (show.wagers[player.id] ?? 0) : null;
    if (!guess) {
      player.streak = 0;
      const delta = wager ? -wager : 0;
      player.score += delta;
      rows.push({ playerId: player.id, pick: null, correct: false, allIn: false, delta, wager });
      continue;
    }
    voters++;
    player.stats.guesses++;
    const correct = guess.pick === clue.authorId;
    let delta: number;
    if (correct) {
      player.stats.correct++;
      player.streak++;
      player.stats.bestStreak = Math.max(player.stats.bestStreak, player.streak);
      player.stats.fastestMs = Math.min(player.stats.fastestMs ?? Infinity, guess.ms);
      const quick = rules.value * rules.speedBonus * Math.max(0, 1 - guess.ms / rules.duration);
      delta = wager ?? round10((rules.value + quick) * (guess.allIn ? 2 : 1)) + (rules.streaks && player.streak >= 3 ? 50 : 0);
    } else {
      wrong++;
      player.streak = 0;
      delta = wager !== null ? -wager : guess.allIn ? -rules.value : 0;
      const accused = find(room, guess.pick);
      if (accused) accused.stats.blamed++;
    }
    player.score += delta;
    rows.push({ playerId: player.id, pick: guess.pick, correct, allIn: guess.allIn, delta, wager });
  }

  let authorDelta = 0;
  let frameBonus = 0;
  if (author) {
    author.stats.faced += voters;
    author.stats.fooled += wrong;
    authorDelta = voters ? round10((rules.value * wrong) / voters) : 0;
    // The author's cover vote pays off if it lands on the room's favourite wrong answer.
    const frame = guesses[author.id]?.pick;
    if (frame) {
      const tally = (id: string) => rows.filter((r) => r.pick === id).length;
      const top = Math.max(0, ...clue.suspects.filter((id) => id !== author.id).map(tally));
      if (top > 0 && tally(frame) === top) frameBonus = round10(rules.value * 0.25);
    }
    author.score += authorDelta + frameBonus;
  }

  clue.used = true;
  const story = room.stories.find((s) => s.id === clue.storyId);
  if (story) story.played = true;
  show.history.push({ clueId: clue.id, correct: rows.filter((r) => r.correct).length, guesses: voters });

  return {
    id: clue.id, category: clue.category, value: rules.value, text: clue.text, photo: clue.photo,
    authorId: clue.authorId, suspects: clue.suspects, rows, authorDelta, frameBonus,
  };
}

function rulesFor(room: Room, clue: Clue): Rules {
  const kind = currentAct(room.show!)!.kind;
  if (kind === 'speed') return { value: clue.value, speedBonus: 1, duration: PACE[room.settings.pace].speed * 1000, streaks: true };
  if (kind === 'final') return { value: clue.value, speedBonus: 0, duration: 1, streaks: false };
  return { value: clueValue(clue), speedBonus: 0.5, duration: PACE[room.settings.pace].clue * 1000, streaks: true };
}

// ── The running order ──────────────────────────────────────────────────────

function openClue(room: Room, clueId: string, ctx: Ctx) {
  const show = room.show!;
  const clue = show.clues[clueId]!;
  const kind = currentAct(show)!.kind as keyof typeof LINEUP;
  clue.suspects = lineup(room, clue, LINEUP[kind], ctx);
  show.current = clueId;
  show.openedAt = ctx.now;
  show.guesses[clueId] = {};
  show.result = null;
  setPhase(room, 'clue', ctx.now, answerMs(room));
}

function startAct(room: Room, index: number, ctx: Ctx) {
  const show = room.show!;
  show.act = index;
  show.current = null;
  show.result = null;
  if (index >= show.acts.length) return startVote(room, ctx);
  setPhase(room, 'intro', ctx.now, TIMES.intro);
}

const nextAct = (room: Room, ctx: Ctx) => startAct(room, room.show!.act + 1, ctx);

function beginAct(room: Room, ctx: Ctx) {
  const show = room.show!;
  const act = currentAct(show)!;
  if (act.kind === 'board') return toBoard(room, ctx);
  if (act.kind === 'speed') return nextSpeed(room, ctx, 0);
  if (act.kind === 'match') return startMatch(room, ctx, 0);
  if (show.clues[act.clueId]!.dropped) return nextAct(room, ctx);
  show.wagers = {};
  setPhase(room, 'wager', ctx.now, TIMES.wager);
}

const playable = (show: Show, id: string) => !show.clues[id]!.used && !show.clues[id]!.dropped;

function toBoard(room: Room, ctx: Ctx) {
  const show = room.show!;
  const act = currentAct(show) as Extract<Act, { kind: 'board' }>;
  show.current = null;
  show.result = null;
  if (!act.columns.some((c) => c.clueIds.some((id) => playable(show, id)))) return nextAct(room, ctx);
  if (!show.pickerId || !find(room, show.pickerId)?.online) {
    const pool = room.players.filter((p) => p.online);
    show.pickerId = (pool[Math.floor(ctx.rng() * pool.length)] ?? room.players[0])?.id ?? null;
  }
  setPhase(room, 'board', ctx.now, TIMES.pick);
}

function nextSpeed(room: Room, ctx: Ctx, from: number) {
  const show = room.show!;
  const act = currentAct(show) as Extract<Act, { kind: 'speed' }>;
  let i = from;
  while (i < act.clueIds.length && !playable(show, act.clueIds[i]!)) i++;
  act.index = i;
  if (i < act.clueIds.length) return openClue(room, act.clueIds[i]!, ctx);
  show.step = 0;
  unmaskNext(room, ctx);
}

/** Walks the speed round's answers one at a time, paying out as each is shown. */
function unmaskNext(room: Room, ctx: Ctx) {
  const show = room.show!;
  const act = currentAct(show) as Extract<Act, { kind: 'speed' }>;
  const id = act.clueIds.slice(show.step).find((c) => !show.clues[c]!.dropped && !show.clues[c]!.used);
  if (!id) return nextAct(room, ctx);
  show.step = act.clueIds.indexOf(id) + 1;
  show.current = id;
  show.result = settle(room, show.clues[id]!, rulesFor(room, show.clues[id]!));
  setPhase(room, 'rapsheet', ctx.now, TIMES.rapsheet);
}

const matchSet = (show: Show) => {
  const act = currentAct(show) as Extract<Act, { kind: 'match' }>;
  return act.sets[act.index]!.filter((id) => !show.clues[id]!.dropped);
};

function startMatch(room: Room, ctx: Ctx, index: number) {
  const show = room.show!;
  const act = currentAct(show) as Extract<Act, { kind: 'match' }>;
  if (index >= act.sets.length) return nextAct(room, ctx);
  act.index = index;
  show.matchPicks = {};
  show.matchDone = {};
  show.gains = {};
  show.step = 0;
  show.result = null;
  const set = matchSet(show);
  if (set.length < 2) return startMatch(room, ctx, index + 1);
  const authors = shuffle(set.map((id) => show.clues[id]!.authorId), ctx.rng);
  for (const id of set) show.clues[id]!.suspects = authors;
  show.openedAt = ctx.now;
  setPhase(room, 'match', ctx.now, PACE[room.settings.pace].match * 1000);
}

function closeMatch(room: Room, ctx: Ctx) {
  const show = room.show!;
  for (const id of matchSet(show)) {
    show.guesses[id] = {};
    for (const [playerId, picks] of Object.entries(show.matchPicks)) {
      const pick = picks[id];
      if (pick) show.guesses[id]![playerId] = { pick, allIn: false, ms: 0 };
    }
  }
  show.step = 0;
  setPhase(room, 'match_reveal', ctx.now, TIMES.matchStep / 2);
}

function stepMatch(room: Room, ctx: Ctx) {
  const show = room.show!;
  const act = currentAct(show) as Extract<Act, { kind: 'match' }>;
  const set = matchSet(show);
  if (show.step >= set.length) return startMatch(room, ctx, act.index + 1);

  const before = new Map(room.players.map((p) => [p.id, p.score]));
  settle(room, show.clues[set[show.step]!]!, { value: 200, speedBonus: 0, duration: 1, streaks: false });
  show.step++;
  if (show.step === set.length) {
    // A clean sweep of every story you could have got wrong.
    for (const p of room.players) {
      const guessable = set.filter((id) => show.clues[id]!.authorId !== p.id);
      if (guessable.length >= 2 && guessable.every((id) => show.guesses[id]?.[p.id]?.pick === show.clues[id]!.authorId)) p.score += 200;
    }
  }
  for (const p of room.players) show.gains[p.id] = (show.gains[p.id] ?? 0) + p.score - (before.get(p.id) ?? p.score);
  setPhase(room, 'match_reveal', ctx.now, show.step === set.length ? TIMES.matchSummary : TIMES.matchStep);
}

/** Time's up (or everyone's in) on the current question. */
function closeClue(room: Room, ctx: Ctx) {
  const show = room.show!;
  const act = currentAct(show)!;
  if (act.kind === 'speed') return nextSpeed(room, ctx, act.index + 1);
  const clue = show.clues[show.current!]!;
  show.result = settle(room, clue, rulesFor(room, clue));
  if (act.kind === 'board') {
    // Fastest correct guess picks next; a perfect disguise earns the pick too.
    const right = show.result.rows.filter((r) => r.correct)
      .sort((a, b) => show.guesses[clue.id]![a.playerId]!.ms - show.guesses[clue.id]![b.playerId]!.ms);
    show.pickerId = right[0]?.playerId ?? clue.authorId;
  }
  setPhase(room, 'reveal', ctx.now, act.kind === 'final' ? TIMES.finalReveal : TIMES.reveal);
}

function afterReveal(room: Room, ctx: Ctx) {
  const act = currentAct(room.show!)!;
  if (act.kind === 'board') return toBoard(room, ctx);
  return nextAct(room, ctx);
}

function startVote(room: Room, ctx: Ctx) {
  const show = room.show!;
  const played = show.history.filter((h) => !show.clues[h.clueId]!.dropped);
  if (played.length < 2) return finish(room, ctx);
  // The most memorable: the final, then ones with photos, then the hardest to call.
  const memorable = (h: (typeof played)[number]) =>
    (show.clues[h.clueId]!.photo ? 1 : 0) + (h.guesses ? 1 - h.correct / h.guesses : 0) + ctx.rng() * 0.5;
  show.shortlist = shuffle(
    played.map((h) => ({ id: h.clueId, score: memorable(h) })).sort((a, b) => b.score - a.score).slice(0, 8).map((x) => x.id),
    ctx.rng,
  );
  show.votes = {};
  show.current = null;
  show.result = null;
  setPhase(room, 'vote', ctx.now, TIMES.vote);
}

export function bestStory(show: Show): string | null {
  const tally = new Map<string, number>();
  for (const id of Object.values(show.votes)) tally.set(id, (tally.get(id) ?? 0) + 1);
  return show.shortlist.filter((id) => tally.has(id)).sort((a, b) => tally.get(b)! - tally.get(a)!)[0] ?? null;
}

function closeVote(room: Room, ctx: Ctx) {
  const show = room.show!;
  const best = bestStory(show);
  if (best) {
    const author = find(room, show.clues[best]!.authorId);
    if (author) author.score += BEST_STORY_BONUS;
  }
  finish(room, ctx);
}

function finish(room: Room, ctx: Ctx) {
  if (room.show) room.show.current = null;
  setPhase(room, 'over', ctx.now);
}

/** What happens when the clock runs out, or the host hurries things along. */
function expire(room: Room, ctx: Ctx) {
  const show = room.show!;
  switch (room.phase) {
    case 'intro': return beginAct(room, ctx);
    case 'board': {
      const act = currentAct(show) as Extract<Act, { kind: 'board' }>;
      const open = act.columns.flatMap((c) => c.clueIds).filter((id) => playable(show, id));
      return open.length ? openClue(room, open[Math.floor(ctx.rng() * open.length)]!, ctx) : nextAct(room, ctx);
    }
    case 'clue': return closeClue(room, ctx);
    case 'reveal': return afterReveal(room, ctx);
    case 'rapsheet': return unmaskNext(room, ctx);
    case 'match': return closeMatch(room, ctx);
    case 'match_reveal': return stepMatch(room, ctx);
    case 'wager': {
      const act = currentAct(show) as Extract<Act, { kind: 'final' }>;
      return openClue(room, act.clueId, ctx);
    }
    case 'vote': return closeVote(room, ctx);
    default: room.deadline = null;
  }
}

/** Move on early once nobody who is connected still has something to do. */
function advanceIfReady(room: Room, ctx: Ctx) {
  if (room.quiz) return quizAdvance(room, ctx);
  const show = room.show;
  if (!show || room.paused) return;
  const done: Record<string, unknown> | null =
    room.phase === 'clue' ? (show.guesses[show.current!] ?? {})
    : room.phase === 'match' ? show.matchDone
    : room.phase === 'wager' ? show.wagers
    : room.phase === 'vote' ? show.votes
    : null;
  if (!done || !Object.keys(done).length) return;
  if (room.players.every((p) => !p.online || p.id in done)) expire(room, ctx);
}

export const nextWake = (room: Room): number | null => (room.paused ? null : room.quiz ? quizWake(room) : room.deadline);

export function tick(room: Room, ctx: Ctx): boolean {
  if (room.quiz) return quizTick(room, ctx);
  if (!room.show || room.paused || room.deadline === null || ctx.now < room.deadline) return false;
  expire(room, ctx);
  return true;
}

// ── Lobby helpers ──────────────────────────────────────────────────────────

export function addPlayer(room: Room, id: string, token: string, name: string, rng: Rng): Player {
  const faces = new Set(room.players.map((p) => p.face));
  const color = room.players.length % AVATAR_COLORS.length;
  let face = Math.floor(rng() * AVATAR_FACES.length);
  while (faces.has(face)) face = (face + 1) % AVATAR_FACES.length;
  const player: Player = { id, token, name, color, face, score: 0, online: false, team: null, allIns: ALL_INS, streak: 0, stats: emptyStats() };
  room.players.push(player);
  if (room.mode === 'classic' && room.settings.teams && room.players.length > 1) {
    fillTeams(room);
    // Latecomers share whatever their team already has.
    player.score = room.players.find((p) => p !== player && p.team === player.team)?.score ?? 0;
  }
  return player;
}

export function removePlayer(room: Room, playerId: string, ctx: Ctx) {
  room.players = room.players.filter((p) => p.id !== playerId);
  room.stories = room.stories.filter((s) => s.authorId !== playerId);
  if (room.quiz) return quizRemove(room, playerId, ctx);
  const show = room.show;
  if (!show) return;

  for (const clue of Object.values(show.clues)) {
    if (clue.authorId === playerId) clue.dropped = true;
    clue.suspects = clue.suspects.filter((id) => id !== playerId);
  }
  for (const guesses of Object.values(show.guesses)) delete guesses[playerId];
  delete show.matchPicks[playerId];
  delete show.matchDone[playerId];
  delete show.wagers[playerId];
  delete show.votes[playerId];
  show.shortlist = show.shortlist.filter((id) => !show.clues[id]!.dropped);
  for (const [voter, id] of Object.entries(show.votes)) if (show.clues[id]!.dropped) delete show.votes[voter];
  if (show.pickerId === playerId) show.pickerId = null;
  if (show.result?.authorId === playerId) show.result = null;

  const current = show.current ? show.clues[show.current] : undefined;
  if (current?.dropped) {
    if (room.phase === 'clue' && currentAct(show)!.kind !== 'speed') afterReveal(room, ctx);
    else expire(room, ctx);
  } else if (room.phase === 'board' && !show.pickerId) toBoard(room, ctx);
  advanceIfReady(room, ctx);
}

// ── Actions ────────────────────────────────────────────────────────────────

const HOST_ONLY = new Set<Action['type']>([
  'start', 'settings', 'categories', 'kick', 'revealNow', 'skip', 'pause', 'adjust', 'end', 'rematch',
  'mode', 'board', 'setTeam', 'teamName', 'openBuzzers', 'judge', 'judgeFinal', 'revealFinal',
]);
/** Handled by classic mode while one of its games is running. */
const QUIZ_ACTIONS = new Set<Action['type']>([
  'pick', 'wager', 'buzz', 'openBuzzers', 'judge', 'finalAnswer', 'judgeFinal', 'revealFinal', 'revealNow', 'skip', 'next',
]);

/** Apply a player's action. Returns a message for the player if it was refused. */
export function act(room: Room, playerId: string, action: Action, ctx: Ctx): string | null {
  const player = find(room, playerId);
  if (!player) return 'You are not in this game.';
  const isHost = playerId === room.hostId;
  if (HOST_ONLY.has(action.type) && !isHost) return 'Only the host can do that.';
  if (room.paused && !['pause', 'end', 'kick', 'adjust', 'star'].includes(action.type)) return 'The game is paused.';
  const show = room.show;
  if (room.quiz && QUIZ_ACTIONS.has(action.type)) return quizAct(room, playerId, action, ctx);

  switch (action.type) {
    case 'start': {
      if (room.phase !== 'lobby') return 'Already started.';
      if (room.mode === 'classic') {
        for (const p of room.players) Object.assign(p, { score: 0, streak: 0, stats: emptyStats() });
        return startQuiz(room, ctx);
      }
      if (room.players.length < MIN_PLAYERS) return `You need at least ${MIN_PLAYERS} players.`;
      if (room.stories.length < MIN_STORIES) return `You need at least ${MIN_STORIES} stories.`;
      if (new Set(room.stories.map((s) => s.authorId)).size < 2) return 'Stories from at least two people, please.';
      for (const p of room.players) Object.assign(p, { score: 0, streak: 0, allIns: ALL_INS, stats: emptyStats() });
      room.show = buildShow(room, ctx.rng);
      startAct(room, 0, ctx);
      return null;
    }
    case 'settings': {
      if (room.phase !== 'lobby') return 'Settings are locked once the show starts.';
      const s = action.settings ?? {};
      if (s.minutes !== undefined && [20, 40, 60, 90].includes(s.minutes)) room.settings.minutes = s.minutes;
      if (s.pace && ['chill', 'normal', 'fast'].includes(s.pace)) room.settings.pace = s.pace;
      if (typeof s.doubles === 'boolean') room.settings.doubles = s.doubles;
      if (s.teams !== undefined && [0, 2, 3, 4].includes(s.teams)) {
        room.settings.teams = s.teams;
        fillTeams(room);
      }
      return null;
    }
    case 'categories': {
      if (room.phase !== 'lobby') return 'Categories are locked once the show starts.';
      if (!Array.isArray(action.categories)) return 'Bad category list.';
      const next = action.categories
        .slice(0, 12)
        .map((c, i) => ({
          id: room.categories.find((o) => o.id === c?.id)?.id ?? `cat${ctx.now.toString(36)}${i}`,
          title: String(c?.title ?? '').trim().slice(0, 32),
        }))
        .filter((c) => c.title);
      if (!next.length) return 'Keep at least one category.';
      room.categories = next;
      for (const s of room.stories) if (!next.some((c) => c.id === s.categoryId)) s.categoryId = next[0]!.id;
      return null;
    }
    case 'mode': {
      if (room.phase !== 'lobby') return 'The mode is locked once the game starts.';
      if (action.mode !== 'classic' && action.mode !== 'receipts') return 'Unknown mode.';
      room.mode = action.mode;
      if (room.mode === 'classic') fillTeams(room);
      return null;
    }
    case 'board': {
      if (room.phase !== 'lobby') return 'The board is locked once the game starts.';
      room.boardDoc = cleanBoard(action.board);
      return null;
    }
    case 'setTeam': {
      const target = find(room, action.playerId);
      if (room.phase !== 'lobby' || !target || target.id === room.hostId) return null;
      if (action.team >= 0 && action.team < room.settings.teams) target.team = Math.floor(action.team);
      return null;
    }
    case 'teamName': {
      const name = String(action.name ?? '').trim().slice(0, 24);
      if (name && [0, 1, 2, 3].includes(action.team)) room.teamNames[action.team] = name;
      return null;
    }
    case 'profile': {
      const color = Math.floor(Number(action.color));
      const face = Math.floor(Number(action.face));
      if (!AVATAR_COLORS[color] || !AVATAR_FACES[face]) return 'Unknown avatar.';
      if (room.phase !== 'lobby') return 'Avatars are locked during the show.';
      if (room.players.some((p) => p.id !== playerId && p.face === face)) return 'Someone already is that one.';
      player.color = color;
      player.face = face;
      return null;
    }
    case 'star': {
      const story = room.stories.find((s) => s.id === action.storyId && s.authorId === playerId);
      if (!story) return 'Story not found.';
      if (action.starred && room.stories.filter((s) => s.authorId === playerId && s.starred && s !== story).length >= MAX_STARS) {
        return `You only get ${MAX_STARS} stars.`;
      }
      story.starred = !!action.starred;
      return null;
    }
    case 'kick': {
      if (action.playerId === room.hostId) return "You can't remove yourself.";
      removePlayer(room, action.playerId, ctx);
      return null;
    }
    case 'pick': {
      if (room.phase !== 'board' || !show) return null;
      if (!isHost && show.pickerId !== playerId) return "It's not your pick.";
      const board = currentAct(show) as Extract<Act, { kind: 'board' }>;
      if (!board.columns.some((c) => c.clueIds.includes(action.tileId)) || !playable(show, action.tileId)) return 'That one is gone.';
      openClue(room, action.tileId, ctx);
      return null;
    }
    case 'guess': {
      if (room.phase !== 'clue' || !show) return 'Too late!';
      const clue = show.clues[show.current!]!;
      if (action.pick === playerId || !clue.suspects.includes(action.pick)) return 'Pick someone from the lineup.';
      const guesses = show.guesses[clue.id]!;
      if (guesses[playerId]) return 'You already locked in.';
      // Authors can toggle it as cover, but it costs them nothing.
      const allIn = !!action.allIn && player.allIns > 0 && playerId !== clue.authorId && currentAct(show)!.kind === 'board';
      if (allIn) player.allIns--;
      guesses[playerId] = { pick: action.pick, allIn, ms: Math.max(0, ctx.now - show.openedAt) };
      advanceIfReady(room, ctx);
      return null;
    }
    case 'match': {
      if (room.phase !== 'match' || !show || show.matchDone[playerId]) return 'Too late!';
      const set = matchSet(show);
      if (!set.includes(action.storyId) || !show.clues[action.storyId]!.suspects.includes(action.pick)) return 'Not in this lineup.';
      const picks = (show.matchPicks[playerId] ??= {});
      // Each person can only be pinned to one story.
      for (const [id, pick] of Object.entries(picks)) if (pick === action.pick) delete picks[id];
      picks[action.storyId] = action.pick;
      return null;
    }
    case 'matchDone': {
      if (room.phase !== 'match' || !show) return null;
      show.matchDone[playerId] = true;
      advanceIfReady(room, ctx);
      return null;
    }
    case 'wager': {
      if (room.phase !== 'wager' || !show) return null;
      const amount = Math.floor(Number(action.amount));
      if (!Number.isFinite(amount)) return 'Enter a number.';
      if (playerId in show.wagers) return 'Wager already locked.';
      show.wagers[playerId] = Math.max(0, Math.min(finalMax(room, playerId), amount));
      advanceIfReady(room, ctx);
      return null;
    }
    case 'vote': {
      if (room.phase !== 'vote' || !show?.shortlist.includes(action.storyId)) return null;
      if (show.clues[action.storyId]!.authorId === playerId) return "Voting for yourself? Bold. No.";
      show.votes[playerId] = action.storyId;
      advanceIfReady(room, ctx);
      return null;
    }
    case 'hold': {
      // Stop the clock so somebody can tell the story behind it.
      if (!show || !['reveal', 'rapsheet', 'match_reveal'].includes(room.phase)) return null;
      if (!isHost && show.result?.authorId !== playerId) return null;
      room.deadline = null;
      room.duration = 0;
      return null;
    }
    case 'next': {
      if (!show) return null;
      const reveals = ['reveal', 'rapsheet', 'match_reveal'].includes(room.phase);
      if (!isHost && !(reveals && show.result?.authorId === playerId)) return 'Waiting for the host.';
      if (reveals || room.phase === 'intro') expire(room, ctx);
      return null;
    }
    case 'revealNow': {
      if (show && ['board', 'clue', 'match', 'wager', 'vote'].includes(room.phase)) expire(room, ctx);
      return null;
    }
    case 'skip': {
      if (room.phase !== 'clue' || !show) return null;
      show.clues[show.current!]!.used = true;
      const kind = currentAct(show)!;
      if (kind.kind === 'speed') nextSpeed(room, ctx, kind.index + 1);
      else afterReveal(room, ctx);
      return null;
    }
    case 'pause': {
      if ((!show && !room.quiz) || room.phase === 'over') return null;
      if (room.paused) {
        room.paused = false;
        if (room.pausedLeft !== null) {
          room.deadline = ctx.now + room.pausedLeft;
          // Shift the start too, so pausing doesn't eat the speed bonus.
          if (room.phase === 'clue' && show) show.openedAt = ctx.now - (room.duration - room.pausedLeft);
          if (room.quiz?.active) room.quiz.active.openedAt = ctx.now - (room.duration - room.pausedLeft);
        }
        room.pausedLeft = null;
      } else {
        pauseQuiz(room, ctx);
        room.paused = true;
        room.pausedLeft = room.deadline === null ? null : Math.max(0, room.deadline - ctx.now);
        room.deadline = null;
      }
      return null;
    }
    case 'adjust': {
      const target = find(room, action.playerId);
      const delta = Math.floor(Number(action.delta));
      if (target && Number.isFinite(delta)) {
        if (room.quiz) addScore(room, sideOf(room, target), delta);
        else target.score += delta;
      }
      return null;
    }
    case 'end': {
      if (room.phase !== 'lobby' && room.phase !== 'over') finish(room, ctx);
      return null;
    }
    case 'rematch': {
      if (room.phase !== 'over') return null;
      room.show = null;
      room.quiz = null;
      for (const p of room.players) p.score = 0;
      setPhase(room, 'lobby', ctx.now);
      return null;
    }
    default:
      return 'Unknown action.';
  }
}

export function presence(room: Room, playerId: string, online: boolean, ctx: Ctx) {
  const player = find(room, playerId);
  if (!player) return;
  player.online = online;
  if (!online) advanceIfReady(room, ctx);
}
