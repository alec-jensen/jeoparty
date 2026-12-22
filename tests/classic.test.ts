import { describe, expect, it } from 'vitest';
import { act, addPlayer, removePlayer, tick, type Ctx } from '../src/server/engine.ts';
import { viewFor } from '../src/server/view.ts';
import type { Room } from '../src/server/room.ts';
import { parseBoardText, sampleBoard } from '../src/shared/boardDoc.ts';
import type { Action } from '../src/shared/types.ts';

let clock = 1000;
const ctx = (): Ctx => ({ now: clock, rng: () => 0.3 });
const ok = (room: Room, id: string, action: Action) => expect(act(room, id, action, ctx())).toBeNull();

function make(players = 4, teams: 0 | 2 = 0): Room {
  const room: Room = {
    version: 3, code: 'QUIZZ', hostId: 'p0', createdAt: 0, touchedAt: 0, phase: 'lobby', deadline: null, duration: 0,
    paused: false, pausedLeft: null, settings: { minutes: 40, pace: 'normal', doubles: true, teams },
    categories: [], players: [], stories: [], show: null, mode: 'classic', boardDoc: sampleBoard(), teamNames: ['A', 'B', 'C', 'D'], quiz: null,
  };
  for (let i = 0; i < players; i++) addPlayer(room, `p${i}`, `t${i}`, `P${i}`, () => 0.5).online = true;
  return room;
}
const open = (room: Room) => Object.values(room.quiz!.clues).find((c) => !c.used && !c.double && c.value > 0)!;
const score = (room: Room, id: string) => room.players.find((p) => p.id === id)!.score;
function buzz(room: Room, id: string) {
  ok(room, id, { type: 'buzz' });
  clock += 300;
  tick(room, ctx());
}

/** Plays every clue, then the final. */
function playOut(room: Room) {
  for (let i = 0; room.phase !== 'over'; i++) {
    expect(i).toBeLessThan(200);
    clock += 1000;
    const q = room.quiz!;
    if (room.phase === 'q_board') {
      const id = q.rounds[q.round]!.columns.flatMap((c) => c.clueIds).find((c) => !q.clues[c]!.used)!;
      ok(room, 'p0', { type: 'pick', tileId: id });
    } else if (room.phase === 'q_wager') ok(room, q.active!.wagerPlayerId!, { type: 'wager', amount: 100 });
    else if (room.phase === 'q_clue') {
      ok(room, 'p0', { type: 'openBuzzers' });
      clock += 100;
      buzz(room, 'p1');
    } else if (room.phase === 'q_judging') ok(room, 'p0', { type: 'judge', correct: true });
    else if (room.phase === 'q_final_wager') {
      for (const p of room.players.slice(1)) if (room.phase === 'q_final_wager') ok(room, p.id, { type: 'wager', amount: 100 });
      if (room.phase === 'q_final_wager') ok(room, 'p0', { type: 'revealNow' });
    } else if (room.phase === 'q_final_clue') ok(room, 'p0', { type: 'revealNow' });
    else if (room.phase === 'q_final_judging') {
      for (const e of viewFor(room, 'p0', clock).quiz!.final!.judging!) ok(room, 'p0', { type: 'judgeFinal', side: e.side, correct: true });
      ok(room, 'p0', { type: 'revealFinal' });
    } else ok(room, 'p0', { type: 'next' });
  }
}

describe('classic Jeoparty', () => {
  it('plays through to a winner', () => {
    const room = make();
    ok(room, 'p0', { type: 'start' });
    playOut(room);
    expect(score(room, 'p1')).toBeGreaterThan(score(room, 'p2'));
    expect(score(room, 'p0')).toBe(0);
    expect(viewFor(room, 'p1', clock).awards!.map((a) => a.title)).toContain('The Brain');
  });

  it('keeps answers from contestants until the reveal', () => {
    const room = make();
    ok(room, 'p0', { type: 'start' });
    const clue = open(room);
    ok(room, 'p0', { type: 'pick', tileId: clue.id });
    for (const id of ['p1', null]) expect(JSON.stringify(viewFor(room, id, clock))).not.toContain(clue.answer);
    expect(viewFor(room, 'p0', clock).quiz!.clue!.answer).toBe(clue.answer);
    ok(room, 'p0', { type: 'revealNow' });
    expect(viewFor(room, null, clock).quiz!.clue!.answer).toBe(clue.answer);
  });

  it('penalises early buzzing and locks out a wrong answer', () => {
    const room = make();
    ok(room, 'p0', { type: 'start' });
    ok(room, 'p0', { type: 'pick', tileId: open(room).id });
    ok(room, 'p1', { type: 'buzz' });
    ok(room, 'p0', { type: 'openBuzzers' });
    ok(room, 'p1', { type: 'buzz' });
    expect(room.quiz!.active!.buzzes).toHaveLength(0);
    buzz(room, 'p2');
    expect(room.phase).toBe('q_judging');
    expect(act(room, 'p2', { type: 'judge', correct: true }, ctx())).toBeTruthy();
    ok(room, 'p0', { type: 'judge', correct: false });
    expect(score(room, 'p2')).toBeLessThan(0);
    clock += 500;
    ok(room, 'p2', { type: 'buzz' });
    expect(room.quiz!.active!.buzzes).toHaveLength(0);
  });

  it('shares scores and lockouts across a team', () => {
    const room = make(5, 2);
    ok(room, 'p0', { type: 'start' });
    ok(room, 'p0', { type: 'pick', tileId: open(room).id });
    ok(room, 'p0', { type: 'openBuzzers' });
    clock += 100;
    buzz(room, 'p1');
    ok(room, 'p0', { type: 'judge', correct: true });
    const mates = room.players.filter((p) => p.team === room.players[1]!.team && p.id !== 'p0');
    expect(mates.length).toBeGreaterThan(1);
    expect(new Set(mates.map((p) => p.score)).size).toBe(1);
    ok(room, 'p0', { type: 'next' });
    playOut(room);
  });

  it('survives losing the buzzer winner', () => {
    const room = make();
    ok(room, 'p0', { type: 'start' });
    ok(room, 'p0', { type: 'pick', tileId: open(room).id });
    ok(room, 'p0', { type: 'openBuzzers' });
    clock += 100;
    buzz(room, 'p3');
    removePlayer(room, 'p3', ctx());
    expect(room.phase).toBe('q_clue');
    playOut(room);
  });

  it('refuses an empty board and reads the text form', () => {
    const room = make();
    ok(room, 'p0', { type: 'board', board: { rounds: [], final: { category: '', text: '', answer: '' } } });
    expect(act(room, 'p0', { type: 'start' }, ctx())).toBeTruthy();
    expect(parseBoardText('200 | a | b')).toHaveProperty('error');
    expect(parseBoardText('# A\n*200 | q | a\n===\n# B\n400 | q | a')).toHaveProperty('rounds.1.categories.0.title', 'B');
  });
});
