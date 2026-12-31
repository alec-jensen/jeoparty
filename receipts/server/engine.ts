// The rules. Every state change goes through act() or tick(); both are
// synchronous and take the clock and randomness as arguments.
//
// Nothing here can stall: every in-game phase carries a deadline unless
// somebody deliberately holds or pauses it.
import {
  ALL_INS, AVATAR_COLORS, BEST_STORY_BONUS, buildUp, CHOICES, MAX_BLANK_CHARS, MAX_STARS, MIN_PLAYERS, MIN_STORIES,
  type Action, type SetStyle, type Result, type ResultRow,
} from '../shared/types.ts';
import { buildShow, shuffle, type Rng } from './planner.ts';
import { ALIENS } from '../shared/aliens.ts';
import type { Act, Clue, Guess, Judged, Player, Room, Show, Stats } from './room.ts';

const PACE = {
  chill: { clue: 45, speed: 18, match: 100, fill: 60, judge: 16 },
  normal: { clue: 30, speed: 12, match: 70, fill: 45, judge: 12 },
  fast: { clue: 20, speed: 9, match: 50, fill: 35, judge: 9 },
} as const;

export const TIMES = {
  intro: 7000,
  pick: 25_000,
  reveal: 18_000,
  /** What was really under the ink, before anybody's guess is judged. */
  truth: 6000,
  /** Whose guess it was, once the room has voted on it. */
  named: 4000,
  rapsheet: 6500,
  matchStep: 6000,
  matchSummary: 9000,
  wager: 30_000,
  finalReveal: 40_000,
  vote: 45_000,
  /** The longest anyone can hold the floor, in case they forget to give it back. */
  hold: 180_000,
};

const LINEUP = { board: 6, speed: 4, final: 8 } as const;
const FINAL_FLOOR = 500;

export interface Ctx {
  now: number;
  rng: Rng;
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
  room.turn = (room.turn ?? 0) + 1;
  room.waiting = false;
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

/**
 * A lineup with the author in it, favouring people who haven't been suspects lately. Whether somebody
 * turned up to play makes no difference: if the missing were left out, seeing one would mean they did it.
 * People with no stories come last, since everyone soon knows it is never them.
 */
function lineup(room: Room, clue: Clue, size: number, ctx: Ctx): string[] {
  const show = room.show!;
  const wrote = new Set(Object.values(show.clues).map((c) => c.authorId));
  const others = shuffle(room.players.filter((p) => p.id !== clue.authorId), ctx.rng)
    .sort((a, b) => Number(wrote.has(b.id)) - Number(wrote.has(a.id)) || (show.accused[a.id] ?? 0) - (show.accused[b.id] ?? 0));
  const ids = [clue.authorId, ...others.slice(0, size - 1).map((p) => p.id)];
  for (const id of ids) show.accused[id] = (show.accused[id] ?? 0) + 1;
  return shuffle(ids, ctx.rng);
}

/**
 * Whose name is on the line. They know too much to be asked: of two suspects, the innocent one can
 * tell it was the other. Everyone can see who they are, so sitting out gives nothing away.
 */
export function onTrial(clue: Clue): string[] {
  if (clue.style === 'versus') return clue.suspects;
  if (clue.style === 'verdict' && clue.accusedId) return [clue.accusedId];
  return [];
}

/** The pick that is right. Usually a person. */
export function answerTo(clue: Clue): string {
  if (clue.style === 'verdict') return clue.accusedId === clue.authorId ? 'guilty' : 'innocent';
  // The room decided who got these: see closeJudge.
  if (clue.style === 'redacted') return 'right';
  return clue.authorId;
}

function choices(clue: Clue): string[] {
  if (clue.style === 'verdict') return ['guilty', 'innocent'];
  return clue.suspects;
}

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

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
  const trial = onTrial(clue);
  const answer = answerTo(clue);
  let wrong = 0;
  let voters = 0;

  for (const player of room.players) {
    if (player.id === clue.authorId || trial.includes(player.id)) continue;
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
    const correct = guess.pick === answer;
    let delta: number;
    if (correct) {
      player.stats.correct++;
      player.streak++;
      player.stats.bestStreak = Math.max(player.stats.bestStreak, player.streak);
      player.stats.fastestMs = Math.min(player.stats.fastestMs ?? Infinity, guess.ms);
      const quick = rules.value * rules.speedBonus * Math.max(0, 1 - guess.ms / rules.duration);
      // In the final, the less of the story you needed, the more your bet pays: up to double.
      const early = 1 + Math.max(0, 1 - guess.ms / rules.duration);
      delta = wager !== null ? round10(wager * early) : round10((rules.value + quick) * (guess.allIn ? 2 : 1)) + (rules.streaks && player.streak >= 3 ? 50 : 0);
    } else {
      wrong++;
      player.streak = 0;
      delta = wager !== null ? -wager : guess.allIn ? -rules.value : 0;
      const accused = find(room, guess.pick === 'guilty' ? (clue.accusedId ?? '') : guess.pick);
      if (accused) accused.stats.blamed++;
    }
    player.score += delta;
    rows.push({ playerId: player.id, pick: guess.pick, correct, allIn: guess.allIn, delta, wager });
  }

  // An innocent person who had the room convinced earns as much as the culprit would.
  const decoy = trial.find((id) => id !== clue.authorId);
  if (decoy && wrong) {
    const pay = round10((rules.value * wrong) / voters);
    const player = find(room, decoy);
    if (player) {
      player.score += pay;
      rows.push({ playerId: decoy, pick: null, correct: false, allIn: false, delta: pay, wager: null });
    }
  }

  let authorDelta = 0;
  let frameBonus = 0;
  if (author) {
    author.stats.faced += voters;
    author.stats.fooled += wrong;
    authorDelta = voters ? round10((rules.value * wrong) / voters) : 0;
    // The author's cover vote pays off if it lands on the room's favourite wrong answer.
    const frame = guesses[author.id]?.pick;
    if (frame && clue.suspects.includes(frame)) {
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
    id: clue.id, style: clue.style ?? 'who', accusedId: clue.accusedId ?? null, blank: clue.blank ?? null, category: clue.category, value: rules.value, text: clue.text, photo: clue.photo,
    authorId: clue.authorId, suspects: clue.suspects, rows, authorDelta, frameBonus,
  };
}

function rulesFor(room: Room, clue: Clue): Rules {
  const kind = currentAct(room.show!)!.kind;
  if (kind === 'speed') return { value: clue.value, speedBonus: 1, duration: PACE[room.settings.pace].speed * 1000, streaks: true };
  if (kind === 'final') return { value: clue.value, speedBonus: 0, duration: PACE[room.settings.pace].clue * 1500, streaks: false };
  return { value: clueValue(clue), speedBonus: clue.style === 'redacted' ? 0 : 0.5, duration: PACE[room.settings.pace].clue * 1000, streaks: true };
}

// ── The running order ──────────────────────────────────────────────────────

function openClue(room: Room, clueId: string, ctx: Ctx) {
  const show = room.show!;
  const clue = show.clues[clueId]!;
  const kind = currentAct(show)!.kind as keyof typeof LINEUP;
  show.current = clueId;
  if (clue.style === 'redacted') {
    (show.fills ??= {})[clueId] = {};
    clue.suspects = [];
    show.openedAt = ctx.now;
    show.guesses[clueId] = {};
    show.result = null;
    return setPhase(room, 'fill', ctx.now, PACE[room.settings.pace].fill * 1000);
  }
  // With hardly anyone here, putting people on trial would leave nobody to judge.
  if ((clue.style === 'versus' || clue.style === 'verdict') && room.players.filter((p) => p.online).length < 4) clue.style = 'who';
  if (clue.style === 'verdict') {
    const others = lineup(room, clue, 2, ctx).filter((id) => id !== clue.authorId);
    clue.accusedId = ctx.rng() < 0.5 ? clue.authorId : (others[0] ?? clue.authorId);
    clue.suspects = [clue.accusedId];
  } else clue.suspects = lineup(room, clue, clue.style === 'versus' ? 2 : LINEUP[kind], ctx);
  show.openedAt = ctx.now;
  show.guesses[clueId] = {};
  show.result = null;
  setPhase(room, 'clue', ctx.now, answerMs(room));
}

/** Everyone's guesses are in: out comes the truth, then each guess in turn for the room to judge. */
function startJudge(room: Room, ctx: Ctx) {
  const show = room.show!;
  const clue = show.clues[show.current!]!;
  const items: Judged[] = [];
  for (const [id, { text }] of Object.entries(show.fills?.[clue.id] ?? {})) {
    // Theirs was only for cover.
    if (id === clue.authorId) continue;
    const same = items.find((i) => plain(i.text) === plain(text));
    if (same) same.byIds.push(id); else items.push({ text, byIds: [id], right: null, yes: 0, no: 0 });
  }
  show.judge = { stage: 'truth', index: 0, items: shuffle(items, ctx.rng), votes: {} };
  setPhase(room, 'judge', ctx.now, TIMES.truth);
}

function stepJudge(room: Room, ctx: Ctx) {
  const show = room.show!;
  const judge = show.judge!;
  if (judge.stage === 'vote') {
    const item = judge.items[judge.index]!;
    const votes = Object.values(judge.votes);
    item.yes = votes.filter(Boolean).length;
    item.no = votes.length - item.yes;
    // A tie goes to whoever guessed. With no votes at all, only the exact words will do.
    item.right = votes.length ? item.yes >= item.no : plain(item.text) === plain(show.clues[show.current!]!.blank ?? '');
    judge.stage = 'named';
    return setPhase(room, 'judge', ctx.now, TIMES.named);
  }
  if (judge.stage === 'named') judge.index++;
  // Everyone behind a guess may have been removed since.
  while (judge.items[judge.index] && !judge.items[judge.index]!.byIds.length) judge.index++;
  if (!judge.items[judge.index]) return closeJudge(room, ctx);
  judge.stage = 'vote';
  judge.votes = {};
  setPhase(room, 'judge', ctx.now, PACE[room.settings.pace].judge * 1000);
}

/** Turns what the room decided into answers, scored like any other. */
function closeJudge(room: Room, ctx: Ctx) {
  const show = room.show!;
  const id = show.current!;
  for (const item of show.judge!.items) {
    for (const by of item.byIds) show.guesses[id]![by] = { pick: item.right ? 'right' : 'wrong', allIn: false, ms: show.fills![id]![by]!.ms };
  }
  show.judge = null;
  closeClue(room, ctx);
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

export const matchSet = (show: Show) => {
  const act = currentAct(show) as Extract<Act, { kind: 'match' }>;
  return act.sets[act.index]!.filter((id) => !show.clues[id]!.dropped);
};

export const setStyle = (show: Show): SetStyle => {
  const act = currentAct(show) as Extract<Act, { kind: 'match' }>;
  return act.styles?.[act.index] ?? 'match';
};
export const setTarget = (show: Show) => (currentAct(show) as Extract<Act, { kind: 'match' }>).targets?.[(currentAct(show) as Extract<Act, { kind: 'match' }>).index] ?? null;

/** The stories to pick in a set that asks for stories. */
export function culprits(show: Show): string[] {
  const set = matchSet(show);
  const by = (id: string) => show.clues[id]!.authorId;
  if (setStyle(show) === 'rapsheet') return set.filter((id) => by(id) === setTarget(show));
  if (setStyle(show) === 'twice') return set.filter((id) => set.some((o) => o !== id && by(o) === by(id)));
  return [];
}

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
  show.chosen = {};
  show.swept = [];
  const set = matchSet(show);
  if (set.length < 2) return startMatch(room, ctx, index + 1);
  // Whoever it was about may have been removed, which leaves nothing to find.
  if (setStyle(show) !== 'match' && culprits(show).length < CHOICES[setStyle(show)]) act.styles![index] = 'match';
  const authors = shuffle([...new Set(set.map((id) => show.clues[id]!.authorId))], ctx.rng);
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
      if (pick && show.clues[id]!.authorId !== playerId) show.guesses[id]![playerId] = { pick, allIn: false, ms: 0 };
    }
  }
  show.step = 0;
  // The ones people were looking for come out last.
  const last = culprits(show);
  show.order = [...matchSet(show).filter((id) => !last.includes(id)), ...last];
  setPhase(room, 'match_reveal', ctx.now, TIMES.matchStep / 2);
}

function stepMatch(room: Room, ctx: Ctx) {
  const show = room.show!;
  const act = currentAct(show) as Extract<Act, { kind: 'match' }>;
  const set = matchSet(show);
  const order = (show.order ?? set).filter((id) => set.includes(id));
  const style = setStyle(show);
  if (show.step >= set.length) return startMatch(room, ctx, act.index + 1);

  const before = new Map(room.players.map((p) => [p.id, p.score]));
  const clue = show.clues[order[show.step]!]!;
  if (style === 'match') settle(room, clue, { value: 200, speedBonus: 0, duration: 1, streaks: false });
  else {
    clue.used = true;
    const story = room.stories.find((s) => s.id === clue.storyId);
    if (story) story.played = true;
    const wanted = culprits(show);
    const votes = Object.values(show.chosen ?? {});
    const asked = wanted.includes(clue.id);
    show.history.push({ clueId: clue.id, correct: asked ? votes.filter((v) => v.includes(clue.id)).length : 0, guesses: asked ? votes.length : 0 });
  }
  show.step++;
  if (show.step === set.length) {
    // A clean sweep of every story you could have got wrong.
    for (const p of room.players) {
      const guessable = set.filter((id) => show.clues[id]!.authorId !== p.id);
      if (style === 'match' && guessable.length >= 2 && guessable.every((id) => show.guesses[id]?.[p.id]?.pick === show.clues[id]!.authorId)) {
        p.score += 200;
        (show.swept ??= []).push(p.id);
      }
    }
    if (style !== 'match') scoreChoices(room, style);
  }
  for (const p of room.players) show.gains[p.id] = (show.gains[p.id] ?? 0) + p.score - (before.get(p.id) ?? p.score);
  setPhase(room, 'match_reveal', ctx.now, show.step === set.length ? TIMES.matchSummary : TIMES.matchStep);
}

/** Pays out the sets where you look for stories: all of them right, or nothing. */
function scoreChoices(room: Room, style: SetStyle) {
  const show = room.show!;
  const wanted = culprits(show);
  const author = find(room, show.clues[wanted[0] ?? '']?.authorId ?? '');
  if (!author) return;
  const value = style === 'twice' ? 600 : 400;
  let wrong = 0;
  let voters = 0;
  for (const p of room.players) {
    const chosen = show.chosen?.[p.id];
    if (!chosen || p === author) continue;
    voters++;
    p.stats.guesses++;
    if (wanted.every((id) => chosen.includes(id))) {
      p.score += value;
      p.stats.correct++;
      (show.swept ??= []).push(p.id);
    } else wrong++;
  }
  author.stats.faced += voters;
  author.stats.fooled += wrong;
  if (voters) author.score += round10((value * wrong) / voters);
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
  // The usual drum roll is part of the usual time; a longer build-up gets its own.
  const extra = buildUp(show.result).total - buildUp({ rows: [] }).total;
  setPhase(room, 'reveal', ctx.now, (act.kind === 'final' ? TIMES.finalReveal : TIMES.reveal) + extra);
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
    case 'fill': return startJudge(room, ctx);
    case 'judge': return stepJudge(room, ctx);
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

/** Whose guess is up. They don't get a say in it. */
export const judged = (show: Show): string[] => show.judge?.items[show.judge.index]?.byIds ?? [];

/** Move on early once nobody who is connected still has something to do. */
function advanceIfReady(room: Room, ctx: Ctx) {
  const show = room.show;
  if (!show || room.paused) return;
  const done: Record<string, unknown> | null =
    room.phase === 'clue' ? (show.guesses[show.current!] ?? {})
    : room.phase === 'fill' ? (show.fills?.[show.current!] ?? {})
    : room.phase === 'judge' && show.judge!.stage === 'vote' ? show.judge!.votes
    : room.phase === 'match' ? show.matchDone
    : room.phase === 'wager' ? show.wagers
    : room.phase === 'vote' ? show.votes
    : null;
  if (!done || !Object.keys(done).length) return;
  // Someone who wrote the whole shortlist has nothing to vote for.
  const stuck = (p: Player) => room.phase === 'vote' && show.shortlist.every((id) => show.clues[id]!.authorId === p.id);
  const trial = room.phase === 'clue' ? onTrial(show.clues[show.current!]!) : room.phase === 'match' && setTarget(show) ? [setTarget(show)] : room.phase === 'judge' ? judged(show) : [];
  if (room.players.every((p) => !p.online || p.id in done || stuck(p) || trial.includes(p.id))) expire(room, ctx);
}

const inShow = (room: Room) => !!room.show && room.phase !== 'lobby' && room.phase !== 'over';
/** A storyteller has stopped the clock to talk. */
const held = (room: Room) => room.deadline !== null && room.duration === 0;

function stopClock(room: Room, now: number) {
  room.paused = true;
  room.pausedLeft = room.deadline === null ? null : Math.max(0, room.deadline - now);
  room.deadline = null;
}

function startClock(room: Room, ctx: Ctx, atLeast = 0) {
  const left = Math.max(room.pausedLeft ?? 0, Math.min(room.duration, atLeast));
  room.paused = room.waiting = false;
  room.pausedLeft = null;
  room.deadline = ctx.now + left;
  // Shift the start too, so pausing doesn't eat the speed bonus.
  if (room.phase === 'clue' || room.phase === 'fill') room.show!.openedAt = ctx.now - (room.duration - left);
  // Someone may have left while it was stopped.
  if (room.phase === 'board' && !find(room, room.show!.pickerId ?? '')?.online) return toBoard(room, ctx);
  advanceIfReady(room, ctx);
}

/** Time people get to find their place again after everyone was cut off. */
const CATCH_UP = 15_000;

/** Stops the clock when there is nobody left to play, until somebody is back. */
export function waitForPlayers(room: Room, now: number) {
  if (!inShow(room) || room.paused) return;
  stopClock(room, now);
  room.waiting = true;
}

/** Done only counts with something on file. */
export const isDone = (room: Room, player: Player) => !!player.done && room.stories.some((s) => s.authorId === player.id);

export const nextWake = (room: Room): number | null => (room.paused ? null : room.deadline);

export function tick(room: Room, ctx: Ctx): boolean {
  if (!room.show || room.paused || room.deadline === null || ctx.now < room.deadline) return false;
  expire(room, ctx);
  return true;
}

// ── Lobby helpers ──────────────────────────────────────────────────────────

export function addPlayer(room: Room, id: string, token: string, name: string, rng: Rng): Player {
  const faces = new Set(room.players.map((p) => p.face));
  const color = room.players.length % AVATAR_COLORS.length;
  let face = Math.floor(rng() * ALIENS.length);
  while (faces.has(face)) face = (face + 1) % ALIENS.length;
  const player: Player = { id, token, name, color, face, score: 0, online: false, allIns: ALL_INS, streak: 0, stats: emptyStats() };
  room.players.push(player);
  return player;
}

export function removePlayer(room: Room, playerId: string, ctx: Ctx) {
  room.players = room.players.filter((p) => p.id !== playerId);
  room.stories = room.stories.filter((s) => s.authorId !== playerId);
  const show = room.show;
  if (!show) return;

  for (const clue of Object.values(show.clues)) {
    if (clue.authorId === playerId) clue.dropped = true;
    clue.suspects = clue.suspects.filter((id) => id !== playerId);
  }
  for (const guesses of Object.values(show.guesses)) delete guesses[playerId];
  for (const fills of Object.values(show.fills ?? {})) delete fills[playerId];
  if (show.judge) {
    delete show.judge.votes[playerId];
    for (const item of show.judge.items) item.byIds = item.byIds.filter((id) => id !== playerId);
  }
  delete show.chosen?.[playerId];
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
    if (['clue', 'fill', 'judge'].includes(room.phase) && currentAct(show)!.kind !== 'speed') afterReveal(room, ctx);
    else expire(room, ctx);
  } else if (room.phase === 'judge' && show.judge!.stage === 'vote' && !judged(show).length) {
    // Nobody left to judge.
    show.judge!.stage = 'named';
    expire(room, ctx);
  } else if (room.phase === 'clue' && current && (current.accusedId === playerId || (current.style === 'versus' && current.suspects.length < 2))) {
    // The person on trial has gone, and with them the question.
    current.used = true;
    if (currentAct(show)!.kind === 'speed') expire(room, ctx);
    else afterReveal(room, ctx);
  } else if (room.phase === 'board' && !show.pickerId) toBoard(room, ctx);
  advanceIfReady(room, ctx);
}

// ── Actions ────────────────────────────────────────────────────────────────

const HOST_ONLY = new Set<Action['type']>(['open', 'start', 'settings', 'categories', 'kick', 'revealNow', 'skip', 'skipRound', 'pause', 'adjust', 'end', 'rematch']);

/** Apply a player's action. Returns a message for the player if it was refused. */
export function act(room: Room, playerId: string, action: Action, ctx: Ctx): string | null {
  const player = find(room, playerId);
  if (!player) return 'You are not in this game.';
  const isHost = playerId === room.hostId;
  if (HOST_ONLY.has(action.type) && !isHost) return 'Only the host can do that.';
  if (room.paused && !['pause', 'end', 'kick', 'adjust', 'star'].includes(action.type)) return 'The game is paused.';
  const show = room.show;

  switch (action.type) {
    case 'open': {
      if (room.phase !== 'lobby') return 'Already started.';
      room.open = !!action.open;
      return null;
    }
    case 'start': {
      if (room.phase !== 'lobby') return 'Already started.';
      if (!room.open) return 'Open the lobby first.';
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
    case 'profile': {
      const color = Math.floor(Number(action.color));
      const face = Math.floor(Number(action.face));
      if (!AVATAR_COLORS[color] || !ALIENS[face]) return 'Unknown avatar.';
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
    case 'done': {
      if (action.done && !room.stories.some((s) => s.authorId === playerId)) return 'Add a story first.';
      player.done = !!action.done;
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
      if (onTrial(clue).includes(playerId)) return "You're the one on trial.";
      if (action.pick === playerId || !choices(clue).includes(action.pick)) return 'Pick one of the choices.';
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
      if (setStyle(show) !== 'match') return null;
      const set = matchSet(show);
      if (!set.includes(action.storyId) || !show.clues[action.storyId]!.suspects.includes(action.pick)) return 'Not in this lineup.';
      // Yours is already accounted for: with four people for four stories, using one up on it would leave you short.
      if (action.pick === playerId || show.clues[action.storyId]!.authorId === playerId) return 'You know that one.';
      const picks = (show.matchPicks[playerId] ??= {});
      // Each person can only be pinned to one story.
      for (const [id, pick] of Object.entries(picks)) if (pick === action.pick) delete picks[id];
      picks[action.storyId] = action.pick;
      return null;
    }
    case 'choose': {
      if (room.phase !== 'match' || !show || show.matchDone[playerId]) return 'Too late!';
      const want = CHOICES[setStyle(show)];
      if (!want || playerId === setTarget(show)) return null;
      const ids = Array.isArray(action.storyIds) ? [...new Set(action.storyIds)] : [];
      if (ids.length !== want || !ids.every((id) => matchSet(show).includes(id))) return want === 2 ? 'Pick two.' : 'Pick one.';
      (show.chosen ??= {})[playerId] = ids;
      show.matchDone[playerId] = true;
      advanceIfReady(room, ctx);
      return null;
    }
    case 'fill': {
      if (room.phase !== 'fill' || !show) return 'Too late!';
      const fills = show.fills![show.current!]!;
      if (fills[playerId]) return 'Yours is in already.';
      const text = [...String(action.text ?? '').replace(/\s+/g, ' ').trim()].slice(0, MAX_BLANK_CHARS).join('');
      if (!plain(text)) return 'Write something.';
      fills[playerId] = { text, ms: Math.max(0, ctx.now - show.openedAt) };
      advanceIfReady(room, ctx);
      return null;
    }
    case 'judge': {
      if (room.phase !== 'judge' || show?.judge?.stage !== 'vote') return 'Too late!';
      if (judged(show).includes(playerId)) return "That one's yours.";
      show.judge.votes[playerId] = action.right === true;
      advanceIfReady(room, ctx);
      return null;
    }
    case 'matchDone': {
      if (room.phase !== 'match' || !show || setStyle(show) !== 'match') return null;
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
      room.deadline = ctx.now + TIMES.hold;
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
      if (show && ['board', 'fill', 'judge', 'clue', 'match', 'wager', 'vote'].includes(room.phase)) expire(room, ctx);
      return null;
    }
    case 'skip': {
      if (!show || !['clue', 'fill', 'judge'].includes(room.phase)) return null;
      show.clues[show.current!]!.used = true;
      const kind = currentAct(show)!;
      if (kind.kind === 'speed') nextSpeed(room, ctx, kind.index + 1);
      else afterReveal(room, ctx);
      return null;
    }
    case 'skipRound': {
      if (inShow(room) && room.phase !== 'vote') nextAct(room, ctx);
      return null;
    }
    case 'pause': {
      if (!show || room.phase === 'over') return null;
      if (room.paused) startClock(room, ctx);
      else stopClock(room, ctx.now);
      return null;
    }
    case 'adjust': {
      const target = find(room, action.playerId);
      const delta = Math.floor(Number(action.delta));
      if (target && Number.isFinite(delta)) target.score += delta;
      return null;
    }
    case 'end': {
      if (room.phase !== 'lobby' && room.phase !== 'over') finish(room, ctx);
      return null;
    }
    case 'rematch': {
      if (room.phase !== 'over') return null;
      room.show = null;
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
  if (online) {
    if (room.waiting) startClock(room, ctx, CATCH_UP);
    return;
  }
  if (!inShow(room) || room.paused) return;
  if (!room.players.some((p) => p.online)) return waitForPlayers(room, ctx.now);
  if (room.phase === 'board' && room.show!.pickerId === playerId) return toBoard(room, ctx);
  // They were holding the floor, so nobody else can give it back.
  if (held(room) && (room.show!.result?.authorId ?? playerId) === playerId) room.deadline = Math.min(room.deadline!, ctx.now + 5000);
  advanceIfReady(room, ctx);
}
