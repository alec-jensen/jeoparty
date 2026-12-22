import { describe, expect, it } from 'vitest';
import { act, addPlayer, addStory, presence, tick, type Ctx } from '../src/server/engine.ts';
import { parseBoard, SAMPLE_BOARD } from '../src/server/boardText.ts';
import { selectStories } from '../src/server/board.ts';
import { DEFAULT_CATEGORIES } from '../src/server/app.ts';
import { viewFor } from '../src/server/view.ts';
import type { Room } from '../src/server/room.ts';
import type { Action, Mode } from '../src/shared/types.ts';

let clock = 1_000_000;
let seed = 7;
const rng = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const ctx = (): Ctx => ({ now: clock, rng });

function makeRoom(mode: Mode, names: string[]): Room {
  const room: Room = {
    code: 'ABCDE', mode, hostId: 'p0', createdAt: 0, touchedAt: 0, phase: 'lobby', deadline: null, duration: 0,
    paused: false, pausedLeft: null, settings: { length: 'standard', answerSeconds: 30, doubles: true },
    categories: structuredClone(DEFAULT_CATEGORIES), players: [], stories: [], boardText: SAMPLE_BOARD, game: null,
  };
  names.forEach((name, i) => addPlayer(room, `p${i}`, `t${i}`, name, rng).online = true);
  return room;
}

function withStories(perPlayer = 3, players = 4) {
  const room = makeRoom('story', ['Ana', 'Ben', 'Cam', 'Dee', 'Eli', 'Fox'].slice(0, players));
  let n = 0;
  for (const p of room.players) {
    for (let i = 0; i < perPlayer; i++) {
      addStory(room, p.id, `s${n}`, { categoryId: DEFAULT_CATEGORIES[n % 6]!.id, text: `secret-${n}-by-${p.name}`, photo: null, difficulty: (i % 3) + 1 });
      n++;
    }
  }
  return room;
}

const ok = (room: Room, id: string, action: Action) => expect(act(room, id, action, ctx())).toBeNull();
const firstTile = (room: Room) => room.game!.rounds[room.game!.round]!.columns.flatMap((c) => c.clueIds).find((id) => !room.game!.clues[id]!.used)!;

/** Drives any game to the end, with everyone guessing at random. */
function playOut(room: Room) {
  for (let step = 0; room.phase !== 'over'; step++) {
    if (step > 500) throw new Error(`stuck in ${room.phase}`);
    clock += 1000;
    const g = room.game!;
    if (room.phase === 'board') ok(room, 'p0', { type: 'pick', tileId: firstTile(room) });
    else if (room.phase === 'clue' && room.mode === 'story') {
      for (const p of room.players) {
        if (room.phase !== 'clue') break;
        const others = room.players.filter((o) => o.id !== p.id);
        ok(room, p.id, { type: 'guess', pick: others[Math.floor(rng() * others.length)]!.id, double: rng() < 0.3 });
      }
    } else if (room.phase === 'clue') {
      ok(room, 'p0', { type: 'openBuzzers' });
      clock += 500;
      ok(room, 'p1', { type: 'buzz' });
      clock += 300;
      tick(room, ctx());
    } else if (room.phase === 'wager') ok(room, g.active!.wagerPlayerId!, { type: 'wager', amount: 300 });
    else if (room.phase === 'judging') ok(room, 'p0', { type: 'judge', correct: true });
    else if (room.phase === 'final_wager') for (const id of [...g.final!.eligible]) { if (room.phase === 'final_wager') ok(room, id, { type: 'wager', amount: 500 }); }
    else if (room.phase === 'final_clue') {
      for (const id of [...g.final!.eligible]) {
        if (room.phase !== 'final_clue') break;
        if (room.mode === 'story') ok(room, id, { type: 'guess', pick: room.players.find((p) => p.id !== id)!.id });
        else ok(room, id, { type: 'finalAnswer', text: 'Australia' });
      }
    } else if (room.phase === 'final_judging') {
      for (const id of g.final!.eligible) ok(room, 'p0', { type: 'judgeFinal', playerId: id, correct: true });
      ok(room, 'p0', { type: 'revealFinal' });
    } else ok(room, 'p0', { type: 'next' });
  }
}

describe('story mode', () => {
  it('plays a whole game, using every story once', () => {
    const room = withStories(5, 5);
    ok(room, 'p0', { type: 'start' });
    expect(room.game!.rounds.length).toBe(2);
    playOut(room);
    expect(room.game!.history.length).toBe(25); // 24 on the board, 1 in the final
    expect(new Set(room.game!.history.map((h) => h.clueId)).size).toBe(room.game!.history.length);
  });

  it('never tells anyone who wrote a clue before the reveal', () => {
    const room = withStories();
    ok(room, 'p0', { type: 'start' });
    const board = JSON.stringify(viewFor(room, 'p1', clock).board);
    expect(board).not.toContain('secret-');
    ok(room, 'p0', { type: 'pick', tileId: firstTile(room) });
    const authorId = room.game!.clues[room.game!.active!.clueId]!.authorId!;
    for (const viewer of [...room.players.map((p) => p.id), null]) {
      const view = viewFor(room, viewer, clock);
      expect(view.clue!.isMine).toBe(viewer === authorId);
      expect(view.clue).not.toHaveProperty('authorId');
      expect(view.result).toBeNull();
      expect(view.recap).toBeNull();
      // Only your own stories are ever listed, the host's included.
      expect(view.me?.stories.every((s) => s.authorId === viewer) ?? true).toBe(true);
    }
  });

  it('scores correct guesses, fooled players and speed', () => {
    const room = withStories(1, 4);
    room.settings.doubles = false;
    ok(room, 'p0', { type: 'start' });
    ok(room, 'p0', { type: 'pick', tileId: firstTile(room) });
    const clue = room.game!.clues[room.game!.active!.clueId]!;
    const [fast, fooled, sleeper] = room.players.filter((p) => p.id !== clue.authorId);
    ok(room, fast!.id, { type: 'guess', pick: clue.authorId! });
    ok(room, fooled!.id, { type: 'guess', pick: fast!.id, double: true });
    ok(room, clue.authorId!, { type: 'guess', pick: fast!.id });
    clock += 31_000;
    tick(room, ctx());
    expect(room.phase).toBe('reveal');
    expect(fast!.score).toBe(300); // 200 + full speed bonus
    expect(fooled!.score).toBe(-200);
    expect(sleeper!.score).toBe(0);
    const author = room.players.find((p) => p.id === clue.authorId)!;
    expect(author.score).toBe(100 + 50); // half the voters fooled + frame job
  });

  it('does not stall when people drop out', () => {
    const room = withStories();
    ok(room, 'p0', { type: 'start' });
    ok(room, 'p0', { type: 'pick', tileId: firstTile(room) });
    for (const id of ['p0', 'p1', 'p2']) ok(room, id, { type: 'guess', pick: 'p3' === id ? 'p0' : 'p3' });
    expect(room.phase).toBe('clue');
    presence(room, 'p3', false, ctx());
    expect(room.phase).toBe('reveal');
  });

  it('pausing freezes the clock', () => {
    const room = withStories();
    ok(room, 'p0', { type: 'start' });
    ok(room, 'p0', { type: 'pick', tileId: firstTile(room) });
    clock += 10_000;
    ok(room, 'p0', { type: 'pause' });
    clock += 600_000;
    expect(tick(room, ctx())).toBe(false);
    expect(act(room, 'p1', { type: 'guess', pick: 'p2' }, ctx())).toMatch(/paused/);
    ok(room, 'p0', { type: 'pause' });
    expect(room.deadline! - clock).toBe(20_000);
  });

  it('removing the author mid-clue moves on', () => {
    const room = withStories(3, 5);
    ok(room, 'p0', { type: 'start' });
    let tile = Object.values(room.game!.clues).find((c) => c.authorId !== 'p0' && room.game!.rounds[0]!.columns.some((col) => col.clueIds.includes(c.id)))!;
    ok(room, 'p0', { type: 'pick', tileId: tile.id });
    ok(room, 'p0', { type: 'kick', playerId: tile.authorId! });
    expect(room.phase).toBe('board');
    playOut(room);
  });

  it('keeps host controls to the host and refuses bad input', () => {
    const room = withStories();
    expect(act(room, 'p1', { type: 'start' }, ctx())).toMatch(/host/);
    ok(room, 'p0', { type: 'start' });
    expect(act(room, 'p1', { type: 'end' }, ctx())).toMatch(/host/);
    ok(room, 'p0', { type: 'pick', tileId: firstTile(room) });
    expect(act(room, 'p1', { type: 'guess', pick: 'p1' }, ctx())).not.toBeNull();
    expect(act(room, 'p1', { type: 'guess', pick: 'nobody' }, ctx())).not.toBeNull();
  });

  it('spreads the board across authors', () => {
    const story = (authorId: string, i: number) => ({ id: `${authorId}${i}`, authorId, categoryId: 'food', text: 'x', photo: null, difficulty: 1 as const, played: false });
    const stories = [...Array.from({ length: 12 }, (_, i) => story('loud', i)), story('b', 0), story('b', 1), story('c', 0), story('c', 1)];
    const picked = selectStories(stories, 6, rng);
    expect(picked.filter((s) => s.authorId === 'loud').length).toBe(2);
  });
});

describe('classic mode', () => {
  it('parses boards and explains mistakes', () => {
    const parsed = parseBoard(SAMPLE_BOARD);
    expect('error' in parsed).toBe(false);
    expect(parseBoard('200 | a | b')).toEqual({ error: 'Line 1: start with a "# Category" line' });
    expect(parseBoard('# A\nfree | a | b')).toHaveProperty('error');
  });

  it('plays a whole game', () => {
    const room = makeRoom('classic', ['Host', 'Ben', 'Cam']);
    ok(room, 'p0', { type: 'start' });
    playOut(room);
    expect(room.players[1]!.score).toBeGreaterThan(0);
    expect(room.players[0]!.score).toBe(0);
  });

  it('hides answers from contestants, locks out wrong buzzers, penalizes early ones', () => {
    const room = makeRoom('classic', ['Host', 'Ben', 'Cam']);
    room.settings.doubles = false;
    ok(room, 'p0', { type: 'start' });
    ok(room, 'p0', { type: 'pick', tileId: firstTile(room) });
    expect(viewFor(room, 'p1', clock).clue!.answer).toBeNull();
    expect(viewFor(room, null, clock).clue!.answer).toBeNull();
    expect(viewFor(room, 'p0', clock).clue!.answer).not.toBeNull();

    ok(room, 'p1', { type: 'buzz' }); // too soon
    ok(room, 'p0', { type: 'openBuzzers' });
    clock += 50;
    ok(room, 'p1', { type: 'buzz' });
    expect(room.game!.active!.buzzes).toHaveLength(0);
    ok(room, 'p2', { type: 'buzz' });
    clock += 300;
    tick(room, ctx());
    expect(room.phase).toBe('judging');
    ok(room, 'p0', { type: 'judge', correct: false });
    expect(room.players[2]!.score).toBe(-200);
    expect(room.phase).toBe('clue');
    ok(room, 'p2', { type: 'buzz' });
    expect(room.game!.active!.buzzes).toHaveLength(0);
  });
});

describe('edge cases', () => {
  it('survives losing the final story before the final starts', () => {
    const room = withStories(2, 5);
    ok(room, 'p0', { type: 'start' });
    while (room.phase !== 'round_break') {
      clock += 1000;
      if (room.phase === 'board') ok(room, 'p0', { type: 'pick', tileId: firstTile(room) });
      else if (room.phase === 'clue') ok(room, 'p0', { type: 'revealNow' });
      else ok(room, 'p0', { type: 'next' });
    }
    const author = room.game!.finalClue!.authorId!;
    // The host can't be removed, so only run the removal for anyone else.
    if (author === 'p0') room.game!.finalClue = null;
    else ok(room, 'p0', { type: 'kick', playerId: author });
    ok(room, 'p0', { type: 'next' });
    expect(room.phase).toBe('over');
  });
});
