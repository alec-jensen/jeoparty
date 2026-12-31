// Game night going wrong: random shows where people drop, return, join late, mash buttons and send junk,
// and the server restarts, all at random moments. Whatever happens, the show has to reach the end.
import { describe, expect, it } from 'vitest';
import { act, addPlayer, presence, removePlayer, tick, type Ctx } from '../server/engine.ts';
import { viewFor } from '../server/view.ts';
import { moves } from '../shared/bot.ts';
import type { Room } from '../server/room.ts';
import { DEFAULT_CATEGORIES } from '../shared/prompts.ts';
import type { Minutes, Pace } from '../shared/types.ts';

const JUNK = [null, undefined, '', 'nope', -1, 1e99, NaN, {}, [], '__proto__', 'constructor', true];
const TYPES = ['open', 'start', 'settings', 'categories', 'profile', 'star', 'done', 'kick', 'pick', 'guess', 'match', 'matchDone', 'choose', 'fill', 'judge', 'skipRound', 'wager', 'vote', 'hold', 'next', 'revealNow', 'skip', 'pause', 'adjust', 'rematch', 'bogus'];

function night(seed: number) {
  let n = (seed * 7919 + 13) % 2147483647;
  const rng = () => ((n = (n * 48271) % 2147483647) / 2147483647);
  const any = <T,>(list: readonly T[]) => list[Math.floor(rng() * list.length)]!;
  const chance = (p: number) => rng() < p;
  let clock = 1_000_000;
  const ctx = (): Ctx => ({ now: clock, rng });

  let room: Room = {
    version: 3, code: 'ABCDE', hostId: 'p0', createdAt: 0, touchedAt: 0, phase: 'lobby', deadline: null, duration: 0,
    open: true, paused: false, pausedLeft: null, settings: { minutes: any([20, 40, 60, 90] as Minutes[]), pace: any(['chill', 'normal', 'fast'] as Pace[]), doubles: chance(0.5) },
    categories: DEFAULT_CATEGORIES.map(({ id, title }) => ({ id, title })), players: [], stories: [], show: null,
  };
  const size = 3 + Math.floor(rng() * 14);
  let made = 0;
  const join = () => { const p = addPlayer(room, `p${made}`, `t${made}`, `Player${made}`, rng); made++; presence(room, p.id, true, ctx()); };
  for (let i = 0; i < size; i++) join();
  room.players.forEach((p, i) => {
    // At least two people wrote something; the rest may not have bothered.
    for (let k = i < 2 ? 3 : Math.floor(rng() * 7); k > 0; k--) {
      room.stories.push({ id: `s${room.stories.length}`, authorId: p.id, categoryId: any(DEFAULT_CATEGORIES).id, text: `secret-${room.stories.length}!`, photo: chance(0.3) ? 'pic' : null, blank: chance(0.4) ? 'secret' : null, starred: chance(0.2), played: false });
    }
  });
  expect(act(room, 'p0', { type: 'start' }, ctx())).toBeNull();

  const seen = new Set<string>();
  const check = () => {
    seen.add(room.phase);
    if (room.phase !== 'lobby' && room.phase !== 'over' && !room.paused && room.deadline === null) throw new Error(`no clock in ${room.phase}`);
    if (!room.players.every((p) => Number.isFinite(p.score))) throw new Error('broken score');
    for (const id of [any([null, ...room.players.map((p) => p.id)])]) {
      const view = viewFor(room, id, clock);
      if (['fill', 'judge', 'clue', 'match', 'board', 'wager'].includes(room.phase) && JSON.stringify({ ...view, me: null }).includes('authorId')) throw new Error('told a secret');
      if (view.judge?.stage === 'vote' && view.judge.byIds.length) throw new Error('named a guess too soon');
    }
  };

  const event = () => {
    const p = any(room.players);
    const roll = rng();
    if (roll < 0.12) presence(room, p.id, !p.online, ctx());
    else if (roll < 0.13) for (const q of room.players) presence(room, q.id, false, ctx());
    else if (roll < 0.15) for (const q of room.players) presence(room, q.id, true, ctx());
    else if (roll < 0.16 && room.players.length < 20) join();
    else if (roll < 0.165 && p.id !== 'p0' && room.players.length > 3) removePlayer(room, p.id, ctx());
    else if (roll < 0.18) room = JSON.parse(JSON.stringify(room)) as Room;
    else if (roll < 0.2) act(room, 'p0', { type: 'pause' }, ctx());
    else if (roll < 0.23) act(room, p.id, { type: 'hold' }, ctx());
    else if (roll < 0.4) act(room, p.id, { type: any(TYPES.filter((t) => t !== 'rematch' && t !== 'skipRound')), pick: any(JUNK), storyId: any(JUNK), tileId: any(JUNK), amount: any(JUNK), playerId: any(JUNK), delta: 1, settings: any(JUNK), categories: any(JUNK) } as never, ctx());
    else {
      const list = moves(viewFor(room, p.id, clock), rng);
      for (const move of list) act(room, p.id, move, ctx());
      if (!list.length && chance(0.3)) act(room, p.id, { type: 'next' }, ctx());
      if (chance(0.003)) act(room, 'p0', { type: 'skipRound' }, ctx());
    }
  };

  for (let i = 0; room.phase !== 'over'; i++) {
    if (i > 6000) throw new Error(`stuck in ${room.phase}`);
    clock += Math.floor(rng() * 4000);
    event();
    check();
    // Whoever paused it, or walked out on it, comes back sooner or later.
    if (room.paused && chance(0.1)) {
      presence(room, any(room.players).id, true, ctx());
      if (room.paused) act(room, 'p0', { type: 'pause' }, ctx());
    }
    tick(room, ctx());
    check();
  }
  const over = viewFor(room, 'p0', clock);
  expect(over.recap).not.toBeNull();
  return seen;
}

describe('a chaotic night', () => {
  it('always reaches the end', () => {
    const seen = new Set<string>();
    const runs = Number(process.env.NIGHTS ?? 150);
    for (let seed = 1; seed <= runs; seed++) {
      try {
        for (const phase of night(seed)) seen.add(phase);
      } catch (err) {
        (err as Error).message = `night ${seed}: ${(err as Error).message}`;
        throw err;
      }
    }
    expect([...seen].sort()).toEqual(['board', 'clue', 'fill', 'intro', 'judge', 'match', 'match_reveal', 'over', 'rapsheet', 'reveal', 'vote', 'wager']);
  }, 60_000);
});
