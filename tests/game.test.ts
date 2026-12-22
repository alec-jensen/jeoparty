import { describe, expect, it } from 'vitest';
import { act, addPlayer, presence, removePlayer, tick, type Ctx } from '../src/server/engine.ts';
import { preview, selectStories } from '../src/server/planner.ts';
import { viewFor } from '../src/server/view.ts';
import type { Room } from '../src/server/room.ts';
import { sampleBoard } from '../src/shared/boardDoc.ts';
import { DEFAULT_CATEGORIES } from '../src/shared/prompts.ts';
import type { Action, Minutes, Story } from '../src/shared/types.ts';

let clock = 1_000_000;
let seed = 7;
const rng = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const ctx = (): Ctx => ({ now: clock, rng });

function makeRoom(players: number, perPlayer: number, minutes: Minutes = 40): Room {
  const room: Room = {
    version: 3, code: 'ABCDE', hostId: 'p0', createdAt: 0, touchedAt: 0, phase: 'lobby', deadline: null, duration: 0,
    paused: false, pausedLeft: null, settings: { minutes, pace: 'normal', doubles: true, teams: 0 },
    mode: 'receipts', boardDoc: sampleBoard(), teamNames: ['A', 'B', 'C', 'D'], quiz: null,
    categories: DEFAULT_CATEGORIES.map(({ id, title }) => ({ id, title })), players: [], stories: [], show: null,
  };
  for (let i = 0; i < players; i++) addPlayer(room, `p${i}`, `t${i}`, `Player${i}`, rng).online = true;
  let n = 0;
  for (const p of room.players) {
    for (let i = 0; i < perPlayer; i++, n++) {
      room.stories.push({ id: `s${n}`, authorId: p.id, categoryId: DEFAULT_CATEGORIES[n % 8]!.id, text: `secret-${n}!`, photo: null, starred: false, played: false });
    }
  }
  return room;
}

const ok = (room: Room, id: string, action: Action) => expect(act(room, id, action, ctx())).toBeNull();

/** One random move by whoever can make one, else let the clock run. */
function step(room: Room) {
  clock += 500;
  const show = room.show!;
  if (room.phase === 'board') {
    const view = viewFor(room, 'p0', clock);
    const tile = view.board!.columns.flatMap((c) => c.tiles).find((t) => !t.used)!;
    ok(room, 'p0', { type: 'pick', tileId: tile.id });
  } else if (room.phase === 'clue') {
    const id = show.current;
    for (const p of room.players) {
      if (room.phase !== 'clue' || show.current !== id) break;
      const others = show.clues[id!]!.suspects.filter((s) => s !== p.id);
      clock += 100;
      ok(room, p.id, { type: 'guess', pick: others[Math.floor(rng() * others.length)]!, allIn: rng() < 0.3 });
    }
  } else if (room.phase === 'match') {
    for (const p of room.players) {
      if (room.phase !== 'match') break;
      const m = viewFor(room, p.id, clock).match!;
      m.stories.forEach((s, i) => {
        const pick = m.suspects[(i + Math.floor(rng() * 4)) % m.suspects.length]!;
        if (pick !== p.id) ok(room, p.id, { type: 'match', storyId: s.id, pick });
      });
      ok(room, p.id, { type: 'matchDone' });
    }
  } else if (room.phase === 'wager') {
    for (const p of room.players) if (room.phase === 'wager') ok(room, p.id, { type: 'wager', amount: 300 });
  } else if (room.phase === 'vote') {
    for (const p of room.players) {
      if (room.phase !== 'vote') break;
      const item = viewFor(room, p.id, clock).vote!.items.find((i) => i.authorId !== p.id)!;
      ok(room, p.id, { type: 'vote', storyId: item.id });
    }
  } else {
    clock = room.deadline!;
    expect(tick(room, ctx())).toBe(true);
  }
}

function playUntil(room: Room, done: () => boolean) {
  for (let i = 0; !done(); i++) {
    if (i > 800) throw new Error(`stuck in ${room.phase}`);
    step(room);
  }
}
const playOut = (room: Room) => playUntil(room, () => room.phase === 'over');

describe('planner', () => {
  it('shares the air time fairly and puts starred stories first', () => {
    const room = makeRoom(20, 10);
    for (const p of room.players) room.stories.filter((s) => s.authorId === p.id)[7]!.starred = true;
    const picked = selectStories(room.stories, 40, rng);
    const per = room.players.map((p) => picked.filter((s: Story) => s.authorId === p.id));
    expect(per.every((list) => list.length === 2)).toBe(true);
    expect(per.every((list) => list.some((s) => s.starred))).toBe(true);
  });

  it('holds back played stories for a rematch', () => {
    const room = makeRoom(4, 6);
    for (const s of room.stories.slice(0, 12)) s.played = true;
    const picked = selectStories(room.stories, 8, rng);
    for (const p of room.players.slice(2)) expect(picked.filter((s) => s.authorId === p.id && !s.played).length).toBeGreaterThan(0);
  });

  it('cuts to fit the chosen length', () => {
    const used = ([20, 40, 60, 90] as Minutes[]).map((m) => preview(makeRoom(20, 8, m))!.used);
    expect(used).toEqual([...used].sort((a, b) => a - b));
    expect(used[0]).toBeLessThan(160);
    expect(preview(makeRoom(3, 1))).toBeNull();
  });
});

describe('a full show', () => {
  for (const [players, per, minutes] of [[3, 2, 20], [5, 4, 40], [20, 6, 40], [20, 10, 90], [8, 1, 60]] as const) {
    it(`finishes with ${players} players, ${per} stories each, ${minutes} minutes`, () => {
      const room = makeRoom(players, per, minutes);
      ok(room, 'p0', { type: 'start' });
      playOut(room);
      const view = viewFor(room, 'p0', clock);
      expect(view.recap!.length).toBeGreaterThan(2);
      expect(view.awards!.length).toBeGreaterThan(0);
      expect(new Set(view.recap!.map((r) => r.text)).size).toBe(view.recap!.length);
      for (const p of room.players) expect(Number.isFinite(p.score)).toBe(true);
    });
  }

  it('finishes on timers alone when nobody does anything', () => {
    const room = makeRoom(20, 3);
    ok(room, 'p0', { type: 'start' });
    for (let i = 0; room.phase !== 'over'; i++) {
      expect(i).toBeLessThan(400);
      expect(room.deadline).not.toBeNull();
      clock = room.deadline!;
      tick(room, ctx());
    }
  });

  it('can be played again', () => {
    const room = makeRoom(4, 8);
    ok(room, 'p0', { type: 'start' });
    playOut(room);
    ok(room, 'p0', { type: 'rematch' });
    expect(room.phase).toBe('lobby');
    ok(room, 'p0', { type: 'start' });
    playOut(room);
  });
});

describe('secrets', () => {
  it('never tells a screen who wrote something before it is revealed', () => {
    const room = makeRoom(6, 5);
    ok(room, 'p0', { type: 'start' });
    let checked = 0;
    for (let i = 0; room.phase !== 'vote' && room.phase !== 'over'; i++) {
      expect(i).toBeLessThan(800);
      for (const id of [null, 'p1']) {
        const view = viewFor(room, id, clock);
        const json = JSON.stringify({ ...view, me: null });
        if (room.phase === 'clue' || room.phase === 'match' || room.phase === 'board' || room.phase === 'wager') {
          expect(json).not.toContain('authorId');
          expect(view.result).toBeNull();
          checked++;
        }
        // Only texts that are on screen (or your own) may be present.
        const onScreen = [...(view.me?.stories ?? []).map((s) => s.text), view.clue?.text, view.result?.text, ...(view.match?.stories ?? []).map((s) => s.text), ...(view.matchReveal?.items ?? []).map((s) => s.text)];
        for (const text of JSON.stringify(view).match(/secret-\d+!/g) ?? []) expect(onScreen).toContain(text);
      }
      step(room);
    }
    expect(checked).toBeGreaterThan(10);
  });
});

describe('people coming and going', () => {
  it('does not wait for someone who disconnected', () => {
    const room = makeRoom(4, 4);
    ok(room, 'p0', { type: 'start' });
    playUntil(room, () => room.phase === 'clue');
    const clue = room.show!.clues[room.show!.current!]!;
    for (const p of room.players.slice(0, 3)) ok(room, p.id, { type: 'guess', pick: clue.suspects.find((s) => s !== p.id)!, allIn: false });
    expect(room.phase).toBe('clue');
    presence(room, 'p3', false, ctx());
    expect(room.phase).not.toBe('clue');
  });

  for (const phase of ['intro', 'board', 'clue', 'reveal', 'match', 'match_reveal', 'wager', 'vote'] as const) {
    it(`survives a kick during ${phase}`, () => {
      const room = makeRoom(7, 6, 60);
      ok(room, 'p0', { type: 'start' });
      playUntil(room, () => room.phase === phase);
      const show = room.show!;
      const onAir = show.current ? show.clues[show.current]!.authorId : (show.pickerId ?? 'p3');
      const victim = onAir === 'p0' ? 'p3' : onAir;
      removePlayer(room, victim, ctx());
      viewFor(room, 'p0', clock);
      playOut(room);
      expect(room.players).toHaveLength(6);
    });
  }
});

describe('rules', () => {
  it('refuses cheating and out-of-turn moves', () => {
    const room = makeRoom(4, 4);
    expect(act(room, 'p1', { type: 'start' }, ctx())).toBeTruthy();
    ok(room, 'p0', { type: 'start' });
    playUntil(room, () => room.phase === 'clue');
    const clue = room.show!.clues[room.show!.current!]!;
    expect(act(room, 'p1', { type: 'guess', pick: 'p1', allIn: false }, ctx())).toBeTruthy();
    ok(room, 'p1', { type: 'guess', pick: clue.suspects.find((s) => s !== 'p1')!, allIn: false });
    expect(act(room, 'p1', { type: 'guess', pick: 'p0', allIn: false }, ctx())).toBeTruthy();
    expect(act(room, 'p1', { type: 'revealNow' }, ctx())).toBeTruthy();
  });

  it('caps stars at three', () => {
    const room = makeRoom(3, 5);
    for (const id of ['s0', 's1', 's2']) ok(room, 'p0', { type: 'star', storyId: id, starred: true });
    expect(act(room, 'p0', { type: 'star', storyId: 's3', starred: true }, ctx())).toBeTruthy();
    expect(act(room, 'p1', { type: 'star', storyId: 's0', starred: false }, ctx())).toBeTruthy();
  });

  it('pauses the clock', () => {
    const room = makeRoom(4, 4);
    ok(room, 'p0', { type: 'start' });
    ok(room, 'p0', { type: 'pause' });
    clock += 600_000;
    expect(tick(room, ctx())).toBe(false);
    ok(room, 'p0', { type: 'pause' });
    expect(room.deadline! - clock).toBeGreaterThan(0);
  });
});
