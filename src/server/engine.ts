// The rules. Every state change goes through act() or tick(); both are
// synchronous and take the clock and randomness as arguments.
import { AVATAR_COLORS, AVATAR_FACES, type Action, type Difficulty, type ResultRow } from '../shared/types.ts';
import { buildClassicGame, buildStoryGame, type Rng } from './board.ts';
import type { Active, Clue, Game, Player, Room } from './room.ts';

export const BUZZ_WINDOW_MS = 250;
export const BUZZ_TIMEOUT_MS = 8000;
export const EARLY_BUZZ_PENALTY_MS = 300;
const WAGER_MS = 30_000;
const FINAL_ANSWER_MS = 45_000;
const CHIPS = 2;

export interface Ctx {
  now: number;
  rng: Rng;
  /** Measured one-way network latency of the acting player. */
  latencyMs?: number;
}

export const emptyStats = () => ({ correct: 0, guesses: 0, fooled: 0, faced: 0, blamed: 0, fastestMs: null });

const round10 = (n: number) => Math.round(n / 10) * 10;
const find = (room: Room, id: string) => room.players.find((p) => p.id === id);

export function contestants(room: Room): Player[] {
  return room.mode === 'classic' ? room.players.filter((p) => p.id !== room.hostId) : room.players;
}

function setClock(room: Room, ms: number | null, now: number) {
  room.deadline = ms === null ? null : now + ms;
  room.duration = ms ?? 0;
  room.paused = false;
  room.pausedLeft = null;
}

function setPhase(room: Room, phase: Room['phase'], now: number, ms: number | null = null) {
  room.phase = phase;
  setClock(room, ms, now);
}

function newActive(clueId: string, now: number): Active {
  return {
    clueId, openedAt: now, guesses: {}, buzzes: [], buzzerOpen: false, buzzWindowEnds: null,
    buzzWinnerId: null, lockedOut: [], earlyUntil: {}, wagerPlayerId: null, wager: null, rows: [],
  };
}

function activeClue(game: Game): Clue {
  return game.clues[game.active!.clueId]!;
}

export function clueValue(clue: Clue): number {
  return clue.special && clue.authorId ? clue.value * 2 : clue.value;
}

export function dailyMax(room: Room, playerId: string): number {
  const player = find(room, playerId);
  const top = Math.max(0, ...Object.values(room.game!.clues).map((c) => c.value));
  return Math.max(player?.score ?? 0, top);
}

export function finalMax(room: Room, playerId: string): number {
  const score = find(room, playerId)?.score ?? 0;
  // In story mode anyone can bet 1000, so nobody is ever out of it.
  return room.mode === 'story' ? Math.max(score, 1000) : Math.max(score, 0);
}

// ── Opening and closing clues ──────────────────────────────────────────────

function openClue(room: Room, clueId: string, ctx: Ctx) {
  const game = room.game!;
  const clue = game.clues[clueId]!;
  game.active = newActive(clueId, ctx.now);
  game.result = null;
  if (room.mode === 'story') {
    setPhase(room, 'clue', ctx.now, room.settings.answerSeconds * 1000);
  } else if (clue.special && game.pickerId && find(room, game.pickerId)) {
    game.active.wagerPlayerId = game.pickerId;
    setPhase(room, 'wager', ctx.now, WAGER_MS);
  } else {
    // Buzzers stay shut while the quizmaster reads the clue aloud.
    setPhase(room, 'clue', ctx.now);
  }
}

function openBuzzers(room: Room, now: number) {
  const a = room.game!.active!;
  a.buzzerOpen = true;
  a.openedAt = now;
  a.buzzes = [];
  a.buzzWindowEnds = null;
  a.buzzWinnerId = null;
  a.earlyUntil = a.earlyUntil ?? {};
  setPhase(room, 'clue', now, BUZZ_TIMEOUT_MS);
}

function showResult(room: Room, ctx: Ctx, extra: { authorDelta?: number; frameBonus?: number } = {}) {
  const game = room.game!;
  const clue = activeClue(game);
  clue.used = true;
  const rows = game.active!.rows;
  game.history.push({ clueId: clue.id, correct: rows.filter((r) => r.correct).length, guesses: rows.filter((r) => r.pick !== null || r.answerText !== null || room.mode === 'classic').length });
  game.result = {
    tileId: clue.id,
    category: clue.category,
    value: clueValue(clue),
    text: clue.text,
    photo: clue.photo,
    authorId: clue.authorId,
    answer: clue.answer,
    rows,
    authorDelta: extra.authorDelta ?? 0,
    frameBonus: extra.frameBonus ?? 0,
  };
  game.active = null;
  setPhase(room, 'reveal', ctx.now);
}

function resolveStoryClue(room: Room, ctx: Ctx) {
  const game = room.game!;
  const a = game.active!;
  const clue = activeClue(game);
  const value = clueValue(clue);
  const author = find(room, clue.authorId!);
  const duration = room.settings.answerSeconds * 1000;
  const rows: ResultRow[] = [];
  let wrong = 0;
  let voters = 0;
  let best: { id: string; ms: number } | null = null;

  for (const player of room.players) {
    if (player.id === clue.authorId) continue;
    const guess = a.guesses[player.id];
    if (!guess) {
      player.streak = 0;
      rows.push({ playerId: player.id, pick: null, correct: false, doubled: false, delta: 0, wager: null, answerText: null });
      continue;
    }
    voters++;
    const correct = guess.pick === clue.authorId;
    const elapsed = Math.max(0, guess.at - a.openedAt);
    player.stats.guesses++;
    if (guess.double) player.chips--;
    let delta = 0;
    if (correct) {
      player.streak++;
      player.stats.correct++;
      player.stats.fastestMs = Math.min(player.stats.fastestMs ?? Infinity, elapsed);
      const speed = value * 0.5 * Math.max(0, 1 - elapsed / duration);
      delta = round10((value + speed) * (guess.double ? 2 : 1)) + (player.streak >= 3 ? 100 : 0);
      if (!best || elapsed < best.ms) best = { id: player.id, ms: elapsed };
    } else {
      wrong++;
      player.streak = 0;
      delta = guess.double ? -value : 0;
      const accused = find(room, guess.pick);
      if (accused) accused.stats.blamed++;
    }
    player.score += delta;
    rows.push({ playerId: player.id, pick: guess.pick, correct, doubled: guess.double, delta, wager: null, answerText: null });
  }

  let authorDelta = 0;
  let frameBonus = 0;
  if (author) {
    author.stats.faced += voters;
    author.stats.fooled += wrong;
    authorDelta = voters ? round10((value * wrong) / voters) : 0;
    // The author's cover vote pays off if it lands on the room's favorite wrong answer.
    const frame = a.guesses[author.id]?.pick;
    if (frame && frame !== author.id) {
      const tally = (id: string) => rows.filter((r) => r.pick === id).length;
      const top = Math.max(0, ...room.players.filter((p) => p.id !== author.id).map((p) => tally(p.id)));
      if (top > 0 && tally(frame) === top) frameBonus = round10(value * 0.25);
    }
    author.score += authorDelta + frameBonus;
  }

  a.rows = rows;
  game.pickerId = best?.id ?? author?.id ?? game.pickerId;
  const story = room.stories.find((s) => s.id === clue.storyId);
  if (story) story.played = true;
  showResult(room, ctx, { authorDelta, frameBonus });
}

// ── Classic mode ───────────────────────────────────────────────────────────

function resolveBuzz(room: Room, ctx: Ctx) {
  const a = room.game!.active!;
  const first = Math.min(...a.buzzes.map((b) => b.pressedAt));
  const tied = a.buzzes.filter((b) => b.pressedAt === first);
  a.buzzWinnerId = tied[Math.floor(ctx.rng() * tied.length)]!.playerId;
  a.buzzerOpen = false;
  a.buzzWindowEnds = null;
  const winner = find(room, a.buzzWinnerId);
  if (winner) {
    const ms = Math.max(0, first - a.openedAt);
    winner.stats.fastestMs = Math.min(winner.stats.fastestMs ?? Infinity, ms);
  }
  setPhase(room, 'judging', ctx.now);
}

function judge(room: Room, correct: boolean, ctx: Ctx) {
  const game = room.game!;
  const a = game.active!;
  const player = find(room, a.buzzWinnerId!);
  const value = a.wager ?? activeClue(game).value;
  if (!player) return showResult(room, ctx);
  const delta = correct ? value : -value;
  player.score += delta;
  player.stats.guesses++;
  a.rows.push({ playerId: player.id, pick: null, correct, doubled: a.wager !== null, delta, wager: a.wager, answerText: null });
  if (correct) {
    player.stats.correct++;
    game.pickerId = player.id;
    return showResult(room, ctx);
  }
  a.lockedOut.push(player.id);
  const stillIn = contestants(room).some((p) => p.online && !a.lockedOut.includes(p.id));
  if (a.wagerPlayerId || !stillIn) return showResult(room, ctx);
  openBuzzers(room, ctx.now);
}

// ── Board flow ─────────────────────────────────────────────────────────────

function roundDone(game: Game) {
  return game.rounds[game.round]!.columns.every((c) => c.clueIds.every((id) => game.clues[id]!.used));
}

function backToBoard(room: Room, ctx: Ctx) {
  const game = room.game!;
  game.active = null;
  game.result = null;
  if (!game.pickerId || !find(room, game.pickerId)?.online) {
    const pool = contestants(room).filter((p) => p.online);
    game.pickerId = pool[Math.floor(ctx.rng() * pool.length)]?.id ?? contestants(room)[0]?.id ?? null;
  }
  if (!roundDone(game)) return setPhase(room, 'board', ctx.now);
  if (game.round + 1 < game.rounds.length || game.finalClue) return setPhase(room, 'round_break', ctx.now);
  finish(room, ctx.now);
}

function nextRound(room: Room, ctx: Ctx) {
  const game = room.game!;
  if (game.round + 1 < game.rounds.length) {
    game.round++;
    // Last place picks first, so there is always a way back.
    game.pickerId = [...contestants(room)].sort((a, b) => a.score - b.score)[0]?.id ?? null;
    return setPhase(room, 'board', ctx.now);
  }
  startFinal(room, ctx);
}

function startFinal(room: Room, ctx: Ctx) {
  const game = room.game!;
  const clue = game.finalClue;
  // Its author may have been removed since the board was built.
  if (!clue) return finish(room, ctx.now);
  const eligible = contestants(room)
    .filter((p) => room.mode === 'story' || p.score > 0)
    .map((p) => p.id);
  if (!eligible.length) return finish(room, ctx.now);
  game.final = { clue, eligible, wagers: {}, guesses: {}, answers: {}, judgments: {} };
  setPhase(room, 'final_wager', ctx.now, WAGER_MS);
}

function finalClueOpen(room: Room, ctx: Ctx) {
  const final = room.game!.final!;
  for (const id of final.eligible) final.wagers[id] ??= 0;
  setPhase(room, 'final_clue', ctx.now, FINAL_ANSWER_MS);
}

function resolveFinal(room: Room, ctx: Ctx) {
  const game = room.game!;
  const final = game.final!;
  const clue = final.clue;
  const rows: ResultRow[] = [];
  let wrong = 0;
  let voters = 0;

  for (const id of final.eligible) {
    const player = find(room, id);
    if (!player || id === clue.authorId) continue;
    const wager = final.wagers[id] ?? 0;
    const pick = final.guesses[id] ?? null;
    const answerText = final.answers[id] ?? null;
    const correct = room.mode === 'story' ? pick === clue.authorId : final.judgments[id] === true;
    if (pick !== null || room.mode === 'classic') player.stats.guesses++;
    if (correct) player.stats.correct++;
    if (pick !== null) {
      voters++;
      if (!correct) {
        wrong++;
        const accused = find(room, pick);
        if (accused) accused.stats.blamed++;
      }
    }
    const delta = correct ? wager : -wager;
    player.score += delta;
    rows.push({ playerId: id, pick, correct, doubled: false, delta, wager, answerText });
  }

  let authorDelta = 0;
  const author = clue.authorId ? find(room, clue.authorId) : undefined;
  if (author) {
    author.stats.faced += voters;
    author.stats.fooled += wrong;
    authorDelta = voters ? round10((clue.value * wrong) / voters) : 0;
    author.score += authorDelta;
  }
  const story = room.stories.find((s) => s.id === clue.storyId);
  if (story) story.played = true;
  clue.used = true;
  game.clues[clue.id] = clue;
  game.history.push({ clueId: clue.id, correct: rows.filter((r) => r.correct).length, guesses: rows.length });
  game.result = {
    tileId: clue.id, category: clue.category, value: clue.value, text: clue.text, photo: clue.photo,
    authorId: clue.authorId, answer: clue.answer, rows, authorDelta, frameBonus: 0,
  };
  setPhase(room, 'final_reveal', ctx.now);
}

function finish(room: Room, now: number) {
  if (room.game) room.game.active = null;
  setPhase(room, 'over', now);
}

// ── "Has everyone acted?" ──────────────────────────────────────────────────

/** Advance early once nobody who is connected still has something to do. */
function advanceIfReady(room: Room, ctx: Ctx) {
  const game = room.game;
  if (!game || room.paused) return;
  const waiting = (ids: string[], done: Record<string, unknown>) =>
    ids.some((id) => !(id in done) && find(room, id)?.online);
  const anyDone = (done: Record<string, unknown>) => Object.keys(done).length > 0;

  if (room.phase === 'clue' && room.mode === 'story' && game.active) {
    const done = game.active.guesses;
    if (anyDone(done) && !waiting(room.players.map((p) => p.id), done)) resolveStoryClue(room, ctx);
  } else if (room.phase === 'final_wager' && game.final) {
    const done = game.final.wagers;
    if (anyDone(done) && !waiting(game.final.eligible, done)) finalClueOpen(room, ctx);
  } else if (room.phase === 'final_clue' && game.final) {
    const done = room.mode === 'story' ? game.final.guesses : game.final.answers;
    if (anyDone(done) && !waiting(game.final.eligible, done)) closeFinalClue(room, ctx);
  }
}

function closeFinalClue(room: Room, ctx: Ctx) {
  if (room.mode === 'story') return resolveFinal(room, ctx);
  const final = room.game!.final!;
  for (const id of final.eligible) final.answers[id] ??= '';
  setPhase(room, 'final_judging', ctx.now);
}

// ── Timers ─────────────────────────────────────────────────────────────────

/** The next moment tick() has something to do, if any. */
export function nextWake(room: Room): number | null {
  if (room.paused) return null;
  const window = room.game?.active?.buzzWindowEnds ?? null;
  if (window !== null) return window;
  return room.deadline;
}

export function tick(room: Room, ctx: Ctx): boolean {
  const wake = nextWake(room);
  if (wake === null || ctx.now < wake || !room.game) return false;
  const a = room.game.active;

  if (a?.buzzWindowEnds != null) resolveBuzz(room, ctx);
  else if (room.phase === 'clue' && room.mode === 'story') resolveStoryClue(room, ctx);
  else if (room.phase === 'clue') showResult(room, ctx); // nobody buzzed
  else if (room.phase === 'wager' && a) {
    a.wager = Math.min(5, dailyMax(room, a.wagerPlayerId!));
    a.buzzWinnerId = a.wagerPlayerId;
    setPhase(room, 'judging', ctx.now);
  } else if (room.phase === 'final_wager') finalClueOpen(room, ctx);
  else if (room.phase === 'final_clue') closeFinalClue(room, ctx);
  else room.deadline = null;
  return true;
}

// ── Lobby helpers ──────────────────────────────────────────────────────────

export function addPlayer(room: Room, id: string, token: string, name: string, rng: Rng): Player {
  const used = new Set(room.players.map((p) => `${p.color}:${p.face}`));
  let color = room.players.length % AVATAR_COLORS.length;
  let face = Math.floor(rng() * AVATAR_FACES.length);
  for (let i = 0; used.has(`${color}:${face}`) && i < AVATAR_FACES.length; i++) face = (face + 1) % AVATAR_FACES.length;
  const player: Player = { id, token, name, color, face, score: 0, online: false, chips: CHIPS, streak: 0, stats: emptyStats() };
  room.players.push(player);
  return player;
}

export function removePlayer(room: Room, playerId: string, ctx: Ctx) {
  room.players = room.players.filter((p) => p.id !== playerId);
  room.stories = room.stories.filter((s) => s.authorId !== playerId);
  const game = room.game;
  if (!game) return;
  for (const clue of Object.values(game.clues)) if (clue.authorId === playerId) clue.used = true;
  if (game.finalClue?.authorId === playerId) game.finalClue = null;
  if (game.pickerId === playerId) game.pickerId = contestants(room).find((p) => p.online)?.id ?? null;
  if (game.final) {
    game.final.eligible = game.final.eligible.filter((id) => id !== playerId);
    delete game.final.wagers[playerId];
    delete game.final.guesses[playerId];
    delete game.final.answers[playerId];
    delete game.final.judgments[playerId];
    // Their story can't be guessed any more.
    if (game.final.clue.authorId === playerId && room.phase.startsWith('final_') && room.phase !== 'final_reveal') return finish(room, ctx.now);
  }
  if (game.active) {
    delete game.active.guesses[playerId];
    game.active.buzzes = game.active.buzzes.filter((b) => b.playerId !== playerId);
    if (!game.active.buzzes.length) game.active.buzzWindowEnds = null;
    const gone = activeClue(game).authorId === playerId || game.active.wagerPlayerId === playerId;
    if (gone) return backToBoard(room, ctx);
    if (game.active.buzzWinnerId === playerId) {
      game.active.buzzWinnerId = null;
      openBuzzers(room, ctx.now);
    }
  }
  if (room.phase === 'board' && roundDone(game)) backToBoard(room, ctx);
  advanceIfReady(room, ctx);
}

export function addStory(
  room: Room,
  playerId: string,
  id: string,
  input: { categoryId: string; text: string; photo: string | null; difficulty: number },
): string | null {
  if (room.mode !== 'story') return 'This game does not take stories.';
  if (!room.categories.some((c) => c.id === input.categoryId)) return 'Pick a category.';
  const difficulty = ([1, 2, 3].includes(input.difficulty) ? input.difficulty : 2) as Difficulty;
  room.stories.push({ id, authorId: playerId, categoryId: input.categoryId, text: input.text, photo: input.photo, difficulty, played: false });
  return null;
}

// ── Actions ────────────────────────────────────────────────────────────────

const HOST_ONLY = new Set<Action['type']>([
  'start', 'settings', 'categories', 'boardText', 'kick', 'openBuzzers', 'judge', 'judgeFinal',
  'revealFinal', 'revealNow', 'skip', 'pause', 'adjust', 'end', 'rematch',
]);

/** Apply a player's action. Returns a message for the player if it was refused. */
export function act(room: Room, playerId: string, action: Action, ctx: Ctx): string | null {
  const player = find(room, playerId);
  if (!player) return 'You are not in this game.';
  const isHost = playerId === room.hostId;
  if (HOST_ONLY.has(action.type) && !isHost) return 'Only the host can do that.';
  if (room.paused && !['pause', 'end', 'kick', 'adjust', 'profile'].includes(action.type)) return 'The game is paused.';

  const game = room.game;
  const competes = contestants(room).includes(player);

  switch (action.type) {
    case 'start': {
      if (room.phase !== 'lobby') return 'Already started.';
      const built = room.mode === 'story' ? buildStoryGame(room, ctx.rng) : buildClassicGame(room);
      if ('error' in built) return built.error;
      for (const p of room.players) Object.assign(p, { score: 0, streak: 0, chips: CHIPS, stats: emptyStats() });
      const pool = contestants(room).filter((p) => p.online);
      built.pickerId = (pool[Math.floor(ctx.rng() * pool.length)] ?? contestants(room)[0]!).id;
      room.game = built;
      setPhase(room, 'board', ctx.now);
      return null;
    }
    case 'settings': {
      if (room.phase !== 'lobby') return 'Settings are locked once the game starts.';
      const s = action.settings ?? {};
      if (s.length && ['quick', 'standard', 'full'].includes(s.length)) room.settings.length = s.length;
      if (s.answerSeconds !== undefined && [20, 30, 45, 60].includes(s.answerSeconds)) room.settings.answerSeconds = s.answerSeconds;
      if (typeof s.doubles === 'boolean') room.settings.doubles = s.doubles;
      return null;
    }
    case 'categories': {
      if (room.phase !== 'lobby') return 'Categories are locked once the game starts.';
      if (!Array.isArray(action.categories)) return 'Bad category list.';
      const next = action.categories
        .slice(0, 10)
        .map((c, i) => {
          const old = room.categories.find((o) => o.id === c.id);
          return {
            id: old?.id ?? `cat${ctx.now.toString(36)}${i}`,
            title: String(c.title ?? '').trim().slice(0, 40),
            prompt: String(c.prompt ?? old?.prompt ?? '').slice(0, 120),
          };
        })
        .filter((c) => c.title);
      if (!next.length) return 'Keep at least one category.';
      room.categories = next;
      for (const s of room.stories) if (!next.some((c) => c.id === s.categoryId)) s.categoryId = next[0]!.id;
      return null;
    }
    case 'boardText': {
      if (room.phase !== 'lobby') return 'The board is locked once the game starts.';
      room.boardText = String(action.text ?? '').slice(0, 30_000);
      return null; // the editor shows mistakes as you type; 'start' rejects them
    }
    case 'profile': {
      const color = Math.floor(Number(action.color));
      const face = Math.floor(Number(action.face));
      if (!AVATAR_COLORS[color] || !AVATAR_FACES[face]) return 'Unknown avatar.';
      if (room.phase !== 'lobby') return 'Avatars are locked during the game.';
      if (room.players.some((p) => p.id !== playerId && p.color === color && p.face === face)) return 'Someone already has that look.';
      player.color = color;
      player.face = face;
      return null;
    }
    case 'kick': {
      if (action.playerId === room.hostId) return "You can't remove yourself.";
      removePlayer(room, action.playerId, ctx);
      return null;
    }
    case 'pick': {
      if (room.phase !== 'board' || !game) return null;
      if (!isHost && game.pickerId !== playerId) return "It's not your pick.";
      const inRound = game.rounds[game.round]!.columns.some((c) => c.clueIds.includes(action.tileId));
      if (!inRound || game.clues[action.tileId]!.used) return 'That clue is gone.';
      openClue(room, action.tileId, ctx);
      return null;
    }
    case 'guess': {
      if (room.mode !== 'story' || !game) return null;
      const target = find(room, action.pick);
      if (!target || action.pick === playerId) return 'Pick someone else.';
      if (room.phase === 'clue' && game.active) {
        if (game.active.guesses[playerId]) return 'You already locked in.';
        const mine = activeClue(game).authorId === playerId;
        const double = !mine && !!action.double && player.chips > 0;
        game.active.guesses[playerId] = { pick: action.pick, double, at: ctx.now };
      } else if (room.phase === 'final_clue' && game.final?.eligible.includes(playerId)) {
        if (game.final.guesses[playerId]) return 'You already locked in.';
        game.final.guesses[playerId] = action.pick;
      } else return 'Too late!';
      advanceIfReady(room, ctx);
      return null;
    }
    case 'wager': {
      if (!game) return null;
      const amount = Math.floor(Number(action.amount));
      if (!Number.isFinite(amount)) return 'Enter a number.';
      if (room.phase === 'wager' && game.active?.wagerPlayerId === playerId) {
        const max = dailyMax(room, playerId);
        game.active.wager = Math.max(Math.min(5, max), Math.min(max, amount));
        game.active.buzzWinnerId = playerId;
        setPhase(room, 'judging', ctx.now);
      } else if (room.phase === 'final_wager' && game.final?.eligible.includes(playerId)) {
        if (playerId in game.final.wagers) return 'Wager already locked.';
        game.final.wagers[playerId] = Math.max(0, Math.min(finalMax(room, playerId), amount));
        advanceIfReady(room, ctx);
      }
      return null;
    }
    case 'buzz': {
      const a = game?.active;
      if (room.mode !== 'classic' || room.phase !== 'clue' || !a || !competes) return null;
      if (a.lockedOut.includes(playerId) || a.buzzes.some((b) => b.playerId === playerId)) return null;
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
    case 'openBuzzers': {
      if (room.mode === 'classic' && room.phase === 'clue' && game?.active && !game.active.buzzerOpen) openBuzzers(room, ctx.now);
      return null;
    }
    case 'judge': {
      if (room.phase !== 'judging' || !game?.active) return null;
      judge(room, !!action.correct, ctx);
      return null;
    }
    case 'finalAnswer': {
      if (room.mode !== 'classic' || room.phase !== 'final_clue' || !game?.final?.eligible.includes(playerId)) return 'Too late!';
      const text = String(action.text ?? '').trim().slice(0, 200);
      if (!text) return 'Write an answer first.';
      game.final.answers[playerId] = text;
      advanceIfReady(room, ctx);
      return null;
    }
    case 'judgeFinal': {
      if (room.phase !== 'final_judging' || !game?.final?.eligible.includes(action.playerId)) return null;
      game.final.judgments[action.playerId] = !!action.correct;
      return null;
    }
    case 'revealFinal': {
      if (room.phase !== 'final_judging' || !game?.final) return null;
      if (!game.final.eligible.every((id) => id in game.final!.judgments)) return 'Judge every answer first.';
      resolveFinal(room, ctx);
      return null;
    }
    case 'revealNow': {
      if (!game) return null;
      if (room.phase === 'clue' && room.mode === 'story') resolveStoryClue(room, ctx);
      else if (room.phase === 'clue') showResult(room, ctx);
      else if (room.phase === 'final_wager') finalClueOpen(room, ctx);
      else if (room.phase === 'final_clue') closeFinalClue(room, ctx);
      return null;
    }
    case 'skip': {
      if (!game?.active || !['clue', 'wager', 'judging'].includes(room.phase)) return null;
      activeClue(game).used = true;
      backToBoard(room, ctx);
      return null;
    }
    case 'next': {
      if (!game) return null;
      if (room.phase === 'reveal') {
        // Whoever's story it was, or whoever picks next, can move things along.
        if (!isHost && game.result?.authorId !== playerId && game.pickerId !== playerId) return 'Waiting for the host.';
        backToBoard(room, ctx);
      } else if (!isHost) return 'Only the host can do that.';
      else if (room.phase === 'round_break') nextRound(room, ctx);
      else if (room.phase === 'final_reveal') finish(room, ctx.now);
      return null;
    }
    case 'pause': {
      if (!game || room.phase === 'over' || room.phase === 'lobby') return null;
      if (room.paused) {
        room.paused = false;
        if (room.pausedLeft !== null) room.deadline = ctx.now + room.pausedLeft;
        // Shift the start too, so pausing doesn't eat the speed bonus.
        if (game.active && room.pausedLeft !== null) game.active.openedAt = ctx.now - (room.duration - room.pausedLeft);
        room.pausedLeft = null;
      } else {
        if (game.active?.buzzWindowEnds != null) resolveBuzz(room, ctx);
        room.paused = true;
        room.pausedLeft = room.deadline === null ? null : Math.max(0, room.deadline - ctx.now);
        room.deadline = null;
      }
      return null;
    }
    case 'adjust': {
      const target = find(room, action.playerId);
      const delta = Math.floor(Number(action.delta));
      if (target && Number.isFinite(delta)) target.score += delta;
      return null;
    }
    case 'end': {
      if (room.phase !== 'lobby' && room.phase !== 'over') finish(room, ctx.now);
      return null;
    }
    case 'rematch': {
      if (room.phase !== 'over') return null;
      room.game = null;
      for (const p of room.players) p.score = 0;
      setPhase(room, 'lobby', ctx.now);
      return null;
    }
    default:
      return 'Unknown action.';
  }
}

/** Called when someone connects or disconnects. */
export function presence(room: Room, playerId: string, online: boolean, ctx: Ctx) {
  const player = find(room, playerId);
  if (!player) return;
  player.online = online;
  // A dropped player must never leave the others stuck.
  if (!online) advanceIfReady(room, ctx);
}
