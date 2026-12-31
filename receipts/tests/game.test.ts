import { describe, expect, it } from 'vitest';
import { TIMES, act, addPlayer, presence, removePlayer, tick, type Ctx } from '../server/engine.ts';
import { buildShow, preview, selectStories } from '../server/planner.ts';
import { viewFor } from '../server/view.ts';
import { moves } from '../shared/bot.ts';
import type { Room } from '../server/room.ts';
import { buildUp } from '../shared/types.ts';
import { DEFAULT_CATEGORIES } from '../shared/prompts.ts';
import type { Action, Minutes, Story } from '../shared/types.ts';

let clock = 1_000_000;
let seed = 7;
const rng = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const ctx = (): Ctx => ({ now: clock, rng });

function makeRoom(players: number, perPlayer: number, minutes: Minutes = 40): Room {
  const room: Room = {
    version: 3, code: 'ABCDE', hostId: 'p0', createdAt: 0, touchedAt: 0, phase: 'lobby', deadline: null, duration: 0,
    open: true, paused: false, pausedLeft: null, settings: { minutes, pace: 'normal', doubles: true },
    categories: DEFAULT_CATEGORIES.map(({ id, title }) => ({ id, title })), players: [], stories: [], show: null,
  };
  for (let i = 0; i < players; i++) addPlayer(room, `p${i}`, `t${i}`, `Player${i}`, rng).online = true;
  let n = 0;
  for (const p of room.players) {
    for (let i = 0; i < perPlayer; i++, n++) {
      room.stories.push({ id: `s${n}`, authorId: p.id, categoryId: DEFAULT_CATEGORIES[n % 8]!.id, text: `I did secret-${n}! once`, photo: n % 5 ? null : 'pic', blank: n % 3 ? null : `secret-${n}!`, starred: false, played: false });
    }
  }
  return room;
}

/** Turns the question on screen into an ordinary one, for tests about something else. */
function plainClue(room: Room) {
  const clue = room.show!.clues[room.show!.current!]!;
  if (clue.style !== 'who') {
    const act = room.show!.acts[room.show!.act]!;
    if (act.kind !== 'board') throw new Error('expected the board');
    Object.assign(clue, { style: 'who', suspects: room.players.map((p) => p.id).slice(0, 6), options: undefined });
    if (!clue.suspects.includes(clue.authorId)) clue.suspects[0] = clue.authorId;
  }
  return clue;
}

const ok = (room: Room, id: string, action: Action) => expect(act(room, id, action, ctx())).toBeNull();

/** One round of moves by whoever can make one, else let the clock run. */
function step(room: Room) {
  clock += 500;
  const { turn } = room;
  let moved = false;
  for (const p of [...room.players]) {
    if (room.turn !== turn) return;
    for (const move of moves(viewFor(room, p.id, clock), rng)) {
      clock += 20;
      ok(room, p.id, move);
      moved = true;
    }
  }
  if (moved || room.turn !== turn) return;
  clock = room.deadline!;
  expect(tick(room, ctx())).toBe(true);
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

  it('puts quick stories in the speed round, and photos and blacked-out words on the board', () => {
    const room = makeRoom(8, 6);
    room.stories.forEach((s, i) => Object.assign(s, { text: i % 3 ? `A much longer story than the others, number ${i}, that takes a while to read.` : `Short ${i}.`, photo: i % 6 === 1 ? 'pic' : null, blank: i % 6 === 2 ? 'longer' : null }));
    const acts = buildShow(room, rng);
    const speed = acts.acts.find((a) => a.kind === 'speed')!;
    for (const id of (speed as { clueIds: string[] }).clueIds) expect(acts.clues[id]).toMatchObject({ photo: null, blank: null });
    const lengths = (speed as { clueIds: string[] }).clueIds.map((id) => acts.clues[id]!.text.length);
    expect(Math.min(...lengths)).toBeLessThan(12);
  });

  it('says how many stories each show length takes', () => {
    const room = makeRoom(5, 5, 40);
    const { total, used, fills } = preview(room)!;
    expect(used).toBe(total);
    expect(fills[40]).toBeGreaterThan(total);
    expect(fills[20]).toBeLessThan(total);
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
        const onScreen = [...(view.me?.stories ?? []).map((s) => s.text), view.clue?.text, view.judge?.text, view.result?.text, ...(view.match?.stories ?? []).map((s) => s.text), ...(view.matchReveal?.items ?? []).map((s) => s.text)];
        for (const text of JSON.stringify(view).match(/secret-\d+!/g) ?? []) expect(onScreen.some((t) => t?.includes(text)), `${room.phase} leaked ${text}`).toBe(true);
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
    const clue = plainClue(room);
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

describe('question styles', () => {
  /** Plays shows until this turns up. */
  const find = (is: (room: Room) => boolean) => {
    for (let i = 0; i < 40; i++) {
      const room = makeRoom(6, 8, 60);
      ok(room, 'p0', { type: 'start' });
      for (let n = 0; room.phase !== 'over' && n < 800; n++) {
        if (is(room)) return room;
        step(room);
      }
    }
    throw new Error('never came up');
  };
  const clueOf = (room: Room) => room.show!.clues[room.show!.current ?? '']!;
  const at = (style: string, phase: Room['phase'] = 'clue') => (room: Room) => room.phase === phase && clueOf(room)?.style === style;
  const close = (room: Room) => { clock = room.deadline!; tick(room, ctx()); return room.show!.result!; };

  it('lets the room judge each guess at a blank, and only then says whose it was', () => {
    const room = find(at('redacted', 'fill'));
    const clue = clueOf(room);
    const [a, b, c] = room.players.filter((p) => p.id !== clue.authorId);
    // Everywhere it comes up, or one would give the other away.
    clue.text = `${clue.text} Yes, ${clue.blank}.`;
    expect(viewFor(room, a!.id, clock).fill!.text).not.toContain(clue.blank!);
    ok(room, a!.id, { type: 'fill', text: 'A goose' });
    ok(room, b!.id, { type: 'fill', text: 'a goose!' });
    ok(room, c!.id, { type: 'fill', text: 'a swan' });
    ok(room, clue.authorId, { type: 'fill', text: 'cover' });
    const next = () => { clock = room.deadline!; tick(room, ctx()); };
    if (room.phase === 'fill') next();
    const seen = () => viewFor(room, null, clock).judge!;
    expect(seen()).toMatchObject({ stage: 'truth', blank: clue.blank, guess: null, of: 2 });
    const before = a!.score;
    for (let i = 0; i < 2; i++) {
      next();
      const goose = /goose/i.test(seen().guess!);
      const writers = goose ? [a!.id, b!.id] : [c!.id];
      expect(seen()).toMatchObject({ stage: 'vote', byIds: [], right: null });
      expect(act(room, writers[0]!, { type: 'judge', right: true }, ctx())).toMatch(/yours/);
      const voters = room.players.filter((p) => p.online && !writers.includes(p.id));
      expect(seen().voters).toBe(voters.length);
      for (const p of voters) ok(room, p.id, { type: 'judge', right: goose });
      expect(seen()).toMatchObject({ stage: 'named', right: goose });
      expect([...seen().byIds].sort()).toEqual([...writers].sort());
    }
    next();
    expect(room.phase).toBe('reveal');
    const { rows, value } = room.show!.result!;
    expect(rows.filter((r) => r.correct).map((r) => r.playerId).sort()).toEqual([a!.id, b!.id].sort());
    expect(a!.score - before).toBeGreaterThanOrEqual(value);
  });

  it('gets through a blank nobody guesses', () => {
    const room = find(at('redacted', 'fill'));
    clock = room.deadline!; tick(room, ctx());
    expect(room.phase).toBe('judge');
    expect(close(room).rows.some((r) => r.correct)).toBe(false);
  });

  it('puts people on trial without asking them', () => {
    for (const style of ['verdict', 'versus']) {
      const room = find(at(style));
      const view = viewFor(room, null, clock).clue!;
      expect(view.onTrialIds).toHaveLength(style === 'versus' ? 2 : 1);
      expect(act(room, view.onTrialIds[0]!, { type: 'guess', pick: style === 'versus' ? view.onTrialIds[1]! : 'innocent' }, ctx())).toMatch(/on trial/);
      const turn = room.turn;
      for (const p of room.players) for (const move of moves(viewFor(room, p.id, clock), rng)) if (room.turn === turn) ok(room, p.id, move);
      expect(room.turn, 'waited for the people on trial').not.toBe(turn);
    }
  });

  it('keeps the words back when there is only the photo to go on', () => {
    const room = find(at('evidence'));
    expect(viewFor(room, null, clock).clue).toMatchObject({ text: '', photo: 'pic' });
    expect(close(room).text).toContain('secret');
  });

  it('pays the final more the sooner you lock in', () => {
    const room = find((r) => r.phase === 'wager');
    room.players.forEach((p) => { p.score = 1000; ok(room, p.id, { type: 'wager', amount: 1000 }); });
    const { authorId } = clueOf(room);
    const [quick, slow] = room.players.filter((p) => p.id !== authorId);
    ok(room, quick!.id, { type: 'guess', pick: authorId });
    clock = room.deadline! - 1;
    ok(room, slow!.id, { type: 'guess', pick: authorId });
    const { rows } = close(room);
    expect(rows.find((r) => r.playerId === quick!.id)!.delta).toBe(2000);
    expect(rows.find((r) => r.playerId === slow!.id)!.delta).toBe(1000);
  });

  it('never leaves you a name short in the Pin-Up because one story is yours', () => {
    const room = find((r) => r.phase === 'match' && viewFor(r, null, clock).match!.style === 'match');
    const mine = viewFor(room, null, clock).match!.suspects[0]!;
    const match = viewFor(room, mine, clock).match!;
    const own = match.stories.find((s) => s.mine)!;
    expect(act(room, mine, { type: 'match', storyId: own.id, pick: match.suspects[1]! }, ctx())).toBeTruthy();
    for (const s of match.stories.filter((o) => !o.mine)) ok(room, mine, { type: 'match', storyId: s.id, pick: room.show!.clues[s.id]!.authorId });
    expect(Object.keys(viewFor(room, mine, clock).match!.myPicks)).toHaveLength(3);
    const player = room.players.find((p) => p.id === mine)!;
    const before = player.score;
    while (room.phase === 'match' || (room.phase === 'match_reveal' && viewFor(room, null, clock).matchReveal!.step < 4)) { clock = room.deadline!; tick(room, ctx()); }
    expect(player.score - before).toBeGreaterThanOrEqual(800);
    expect(viewFor(room, null, clock).matchReveal!.sweptIds).toContain(mine);
  });

  it('asks for whole sets in the other Pin-Ups', () => {
    for (const [style, count] of [['rapsheet', 1], ['twice', 2]] as const) {
      const room = find((r) => r.phase === 'match' && viewFor(r, null, clock).match!.style === style);
      const { stories, targetId } = viewFor(room, null, clock).match!;
      const by = (id: string) => room.show!.clues[id]!.authorId;
      const right = stories.map((s) => s.id).filter((id) => (targetId ? by(id) === targetId : stories.some((o) => o.id !== id && by(o.id) === by(id))));
      expect(right).toHaveLength(count);
      const player = room.players.find((p) => p.id !== by(right[0]!))!;
      expect(act(room, player.id, { type: 'choose', storyIds: [] }, ctx())).toBeTruthy();
      ok(room, player.id, { type: 'choose', storyIds: right });
      const before = player.score;
      while (room.phase === 'match' || viewFor(room, null, clock).matchReveal!.step < 4) { clock = room.deadline!; tick(room, ctx()); }
      expect(player.score - before).toBe(count === 2 ? 600 : 400);
    }
  });

  it('leaves room on the clock for double downs', () => {
    const room = find((r) => at('who')(r) && r.show!.acts[r.show!.act]!.kind === 'board');
    const clue = clueOf(room);
    for (const p of room.players) { p.allIns = 3; if (p.id !== clue.authorId) ok(room, p.id, { type: 'guess', pick: clue.suspects.find((s) => s !== p.id)!, allIn: true }); }
    if (room.phase === 'clue') close(room);
    expect(buildUp(room.show!.result!).doubled).toHaveLength(5);
    expect(room.duration).toBeGreaterThan(TIMES.reveal + 8000);
  });

  it('lets the host jump to the next round', () => {
    const room = makeRoom(6, 8, 60);
    ok(room, 'p0', { type: 'start' });
    expect(act(room, 'p1', { type: 'skipRound' }, ctx())).toBeTruthy();
    const acts = room.show!.acts.length;
    for (let i = 1; i < acts; i++) {
      playUntil(room, () => room.phase !== 'intro');
      ok(room, 'p0', { type: 'skipRound' });
      expect(room).toMatchObject({ phase: 'intro', show: { act: i } });
    }
    playOut(room);
  });
});

describe('somebody who sent stories but never turned up', () => {
  it('has their stories played, and is a suspect as often as anyone else', () => {
    const suspected = { here: 0, away: 0 };
    let theirs = 0;
    for (let i = 0; i < 25; i++) {
      const room = makeRoom(12, 5, 60);
      const away = new Set(['p3', 'p7']);
      for (const p of room.players) if (away.has(p.id)) p.online = false;
      ok(room, 'p0', { type: 'start' });
      for (let n = 0; room.phase !== 'over' && n < 800; n++) {
        const clue = room.phase === 'clue' ? room.show!.clues[room.show!.current!] : undefined;
        if (clue && (clue.style === 'who' || clue.style === 'evidence') && !room.show!.guesses[clue.id]?.p0) {
          // Only counts lineups where they are innocent: that is what must not give them away.
          for (const id of clue.suspects) if (id !== clue.authorId) suspected[away.has(id) ? 'away' : 'here']++;
          expect(clue.suspects).toContain(clue.authorId);
          if (away.has(clue.authorId)) theirs++;
        }
        const before = room.turn;
        for (const p of room.players) if (p.online && room.turn === before) for (const move of moves(viewFor(room, p.id, clock), rng)) if (room.turn === before) act(room, p.id, move, ctx());
        if (room.turn === before) { clock = room.deadline!; tick(room, ctx()); }
      }
    }
    expect(theirs).toBeGreaterThan(20);
    expect(suspected.away / 2 / (suspected.here / 10)).toBeGreaterThan(0.8);
  });
});

describe('nobody there', () => {
  const show = (phase: Room['phase']) => {
    const room = makeRoom(4, 6);
    ok(room, 'p0', { type: 'start' });
    playUntil(room, () => room.phase === phase);
    return room;
  };

  it('waits when everyone is cut off, and gives them time when they are back', () => {
    const room = show('clue');
    const { current } = room.show!;
    clock = room.deadline! - 1000;
    for (const p of room.players) presence(room, p.id, false, ctx());
    expect(room).toMatchObject({ paused: true, waiting: true, phase: 'clue' });
    clock += 3_600_000;
    tick(room, ctx());
    expect(room.show!.current).toBe(current);
    presence(room, 'p2', true, ctx());
    expect(room.paused).toBe(false);
    expect(room.deadline! - clock).toBeGreaterThan(10_000);
  });

  it('does not undo a pause somebody asked for', () => {
    const room = show('clue');
    ok(room, 'p0', { type: 'pause' });
    for (const p of room.players) presence(room, p.id, false, ctx());
    presence(room, 'p1', true, ctx());
    expect(room.paused).toBe(true);
  });

  it('hands the pick to someone who is there', () => {
    const room = show('board');
    const gone = room.show!.pickerId!;
    presence(room, gone, false, ctx());
    expect(room.phase).toBe('board');
    expect(room.show!.pickerId).not.toBe(gone);
  });

  it('takes the floor back from someone who left, or never stops talking', () => {
    const room = show('reveal');
    const author = room.show!.result!.authorId;
    ok(room, author, { type: 'hold' });
    expect(room.deadline! - clock).toBeGreaterThan(60_000);
    presence(room, author, false, ctx());
    expect(room.deadline! - clock).toBeLessThanOrEqual(5000);
  });
});

describe('rules', () => {
  it('refuses cheating and out-of-turn moves', () => {
    const room = makeRoom(4, 4);
    expect(act(room, 'p1', { type: 'start' }, ctx())).toBeTruthy();
    ok(room, 'p0', { type: 'start' });
    playUntil(room, () => room.phase === 'clue');
    const clue = plainClue(room);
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
