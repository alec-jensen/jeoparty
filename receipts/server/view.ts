// What each person is allowed to see. This file is the secrecy boundary:
// authorship and other people's stories never leave the server early.
import { REDACTED } from '../shared/types.ts';
import type { ActKind, ActView, Award, RecapItem, View } from '../shared/types.ts';
import { bestStory, clueValue, currentAct, finalMax, isDone, onTrial, setStyle, setTarget } from './engine.ts';
import { preview } from './planner.ts';
import type { Player, Room, Show } from './room.ts';

const ACTS: Record<ActKind, { title: string; blurb: string }> = {
  board: { title: 'The Board', blurb: 'Pick a tile. You never know what it will ask. Faster is richer.' },
  speed: { title: 'Speed Trial', blurb: 'Rapid fire. Gut instinct only. If your name comes up, keep a straight face.' },
  match: { title: 'The Pin-Up', blurb: 'Four confessions at a time. Work out who belongs to what.' },
  final: { title: 'The Verdict', blurb: 'Bet first. The last confession comes out a few words at a time, and nerve pays.' },
};

export function awards(room: Room): Award[] {
  const out: Award[] = [];
  const pct = (a: number, b: number) => `${Math.round((100 * a) / b)}%`;
  const taken = new Set<string>();
  const give = (icon: string, title: string, blurb: string, score: (p: Player) => number | null, stat: (p: Player) => string) => {
    const ranked = room.players
      .map((p) => ({ p, v: score(p) }))
      .filter((x): x is { p: Player; v: number } => x.v !== null)
      // Spread the trophies around: between equals, someone without one wins.
      .sort((a, b) => b.v - a.v || Number(taken.has(a.p.id)) - Number(taken.has(b.p.id)));
    const winner = ranked[0]?.p;
    if (!winner) return;
    taken.add(winner.id);
    out.push({ icon, title, blurb, playerId: winner.id, stat: stat(winner) });
  };
  const slickest = Math.max(0, ...room.players.map((p) => (p.stats.faced ? p.stats.fooled / p.stats.faced : 0)));

  give('🕵️', 'The Detective', 'Saw right through everyone', (p) => p.stats.correct || null, (p) => `${p.stats.correct} correct`);
  give('🎭', 'Master of Disguise', 'Nobody suspected a thing', (p) => (p.stats.fooled ? p.stats.fooled / p.stats.faced : null), (p) => `fooled ${pct(p.stats.fooled, p.stats.faced)}`);
  give('📖', 'Open Book', 'Could not be more obvious', (p) => (p.stats.faced && p.stats.fooled / p.stats.faced < slickest ? 1 - p.stats.fooled / p.stats.faced : null), (p) => `caught ${pct(p.stats.faced - p.stats.fooled, p.stats.faced)}`);
  give('🚨', 'Usual Suspect', 'Blamed for things they never did', (p) => p.stats.blamed || null, (p) => `wrongly accused ×${p.stats.blamed}`);
  give('⚡', 'Quick Draw', 'Fastest correct accusation', (p) => (p.stats.fastestMs === null ? null : -p.stats.fastestMs), (p) => `${(p.stats.fastestMs! / 1000).toFixed(1)}s`);
  give('🔥', 'Hot Streak', 'Could not miss', (p) => (p.stats.bestStreak >= 3 ? p.stats.bestStreak : null), (p) => `${p.stats.bestStreak} in a row`);
  return out;
}

function recapItem(show: Show, h: Show['history'][number]): RecapItem {
  const c = show.clues[h.clueId]!;
  return {
    id: c.id, category: c.category, text: c.text, photo: c.photo, authorId: c.authorId,
    correct: h.correct, guesses: h.guesses, votes: Object.values(show.votes).filter((v) => v === c.id).length,
  };
}

export function viewFor(room: Room, viewerId: string | null, now: number, claimed = false, canRun = false): View {
  const me = room.players.find((p) => p.id === viewerId) ?? null;
  const show = room.show;
  const phase = room.phase;
  const act = show ? currentAct(show) : undefined;

  const view: View = {
    serverNow: now,
    code: room.code,
    phase,
    turn: room.turn ?? 0,
    open: !!room.open || phase !== 'lobby',
    paused: room.paused,
    waiting: !!room.waiting,
    deadline: room.deadline,
    duration: room.duration,
    settings: room.settings,
    categories: room.categories,
    players: room.players.map((p) => ({
      id: p.id, name: p.name, color: p.color, face: p.face, score: p.score, streak: p.streak, online: p.online,
      isHost: p.id === room.hostId,
      storyCount: room.stories.filter((s) => s.authorId === p.id).length,
      done: isDone(room, p),
    })),
    canRun,
    me: me ? { id: me.id, isHost: me.id === room.hostId, allIns: me.allIns, claimed, stories: claimed ? [] : room.stories.filter((s) => s.authorId === me.id) } : null,
    storyTotal: room.stories.length,
    plan: phase === 'lobby' ? preview(room) : null,
    act: null, board: null, pickerId: show?.pickerId ?? null, fill: null, judge: null, clue: null, result: null, rapsheet: null,
    match: null, matchReveal: null, wager: null, vote: null, awards: null, recap: null, bestStory: null,
  };
  if (!show) return view;

  if (act && phase !== 'over' && phase !== 'vote') {
    view.act = { kind: act.kind, number: show.act + 1, of: show.acts.length, ...ACTS[act.kind] } satisfies ActView;
  }

  if (phase === 'board' && act?.kind === 'board') {
    view.board = {
      columns: act.columns.map((col) => ({
        title: col.title,
        tiles: col.clueIds.map((id) => ({ id, value: show.clues[id]!.value, used: show.clues[id]!.used || show.clues[id]!.dropped })),
      })),
    };
  }

  const redact = (c: { text: string; blank?: string | null }) => (c.blank ? c.text.split(c.blank).join(REDACTED) : c.text);

  if (phase === 'fill' && show.current) {
    const c = show.clues[show.current]!;
    const fills = show.fills?.[c.id] ?? {};
    view.fill = {
      id: c.id, category: c.category, value: clueValue(c), special: c.special, text: redact(c), photo: c.photo,
      mine: me ? (fills[me.id]?.text ?? null) : null, isMine: !!me && c.authorId === me.id, doneIds: Object.keys(fills),
    };
  }

  if (phase === 'judge' && show.current && show.judge) {
    const c = show.clues[show.current]!;
    const { stage, index, items, votes } = show.judge;
    const item = stage === 'truth' ? undefined : items[index];
    const named = stage === 'named';
    view.judge = {
      id: c.id, category: c.category, value: clueValue(c), special: c.special, text: c.text, photo: c.photo, blank: c.blank ?? '',
      stage, number: index + 1, of: items.length, guess: item?.text ?? null,
      byIds: named ? (item?.byIds ?? []) : [], right: named ? (item?.right ?? null) : null, yes: named ? (item?.yes ?? 0) : 0, no: named ? (item?.no ?? 0) : 0,
      votes: Object.keys(votes).length, voters: room.players.filter((p) => (p.online || p.id in votes) && !item?.byIds.includes(p.id)).length,
      myVote: me ? (votes[me.id] ?? null) : null, isMine: !!me && !!item?.byIds.includes(me.id),
    };
  }

  if (phase === 'clue' && show.current) {
    const c = show.clues[show.current]!;
    const guesses = show.guesses[c.id] ?? {};
    const mine = me ? guesses[me.id] : undefined;
    view.clue = {
      id: c.id, category: c.category, value: act?.kind === 'board' ? clueValue(c) : c.value, special: c.special,
      style: c.style ?? 'who', accusedId: c.accusedId ?? null, onTrialIds: onTrial(c),
      // With only the photo to go on, the words stay on the server until the answer.
      text: c.style === 'evidence' ? '' : c.text, photo: c.photo, suspects: c.suspects,
      number: act?.kind === 'speed' ? act.index + 1 : 0, of: act?.kind === 'speed' ? act.clueIds.length : 0,
      answeredIds: Object.keys(guesses), myPick: mine?.pick ?? null, myAllIn: mine?.allIn ?? false,
      isMine: !!me && c.authorId === me.id,
    };
  }

  if (phase === 'reveal' || phase === 'rapsheet') {
    view.result = show.result;
    if (phase === 'rapsheet' && act?.kind === 'speed') view.rapsheet = { number: show.step, of: act.clueIds.length };
  }

  if ((phase === 'match' || phase === 'match_reveal') && act?.kind === 'match') {
    const set = act.sets[act.index]!.filter((id) => !show.clues[id]!.dropped);
    const suspects = set.length ? show.clues[set[0]!]!.suspects : [];
    const picks = me ? (show.matchPicks[me.id] ?? {}) : {};
    if (phase === 'match') {
      view.match = {
        style: setStyle(show), targetId: setTarget(show), myChoice: (me && show.chosen?.[me.id]) ?? [],
        stories: set.map((id) => {
          const c = show.clues[id]!;
          return { id, category: c.category, text: c.text, photo: c.photo, mine: !!me && c.authorId === me.id };
        }),
        suspects, myPicks: picks, doneIds: Object.keys(show.matchDone),
      };
    } else {
      const opened = new Set((show.order ?? set).slice(0, show.step));
      view.matchReveal = {
        style: setStyle(show), targetId: setTarget(show), myChoice: (me && show.chosen?.[me.id]) ?? [],
        sweptIds: show.step === set.length ? (show.swept ?? []) : [],
        items: set.map((id) => {
          const c = show.clues[id]!;
          const open = opened.has(id);
          return {
            id, text: c.text, photo: c.photo, open, authorId: open ? c.authorId : null,
            correctIds: open ? Object.entries(show.guesses[id] ?? {}).filter(([p, g]) => p !== c.authorId && g.pick === c.authorId).map(([p]) => p) : [],
            myPick: picks[id] ?? null,
          };
        }),
        suspects, step: show.step, gains: show.gains,
      };
    }
  }

  if (phase === 'wager' && act?.kind === 'final') {
    view.wager = {
      category: show.clues[act.clueId]!.category,
      max: me ? finalMax(room, me.id) : 0,
      mine: me ? (show.wagers[me.id] ?? null) : null,
      doneIds: Object.keys(show.wagers),
    };
  }

  if (phase === 'vote') {
    view.vote = {
      items: show.shortlist.map((id) => {
        const c = show.clues[id]!;
        return { id, text: c.text, photo: c.photo, authorId: c.authorId };
      }),
      myVote: me ? (show.votes[me.id] ?? null) : null,
      doneIds: Object.keys(show.votes),
    };
  }

  if (phase === 'over') {
    const items = show.history.filter((h) => !show.clues[h.clueId]!.dropped).map((h) => recapItem(show, h));
    view.recap = items;
    view.awards = awards(room);
    const best = bestStory(show);
    view.bestStory = items.find((i) => i.id === best) ?? null;
  }
  return view;
}
