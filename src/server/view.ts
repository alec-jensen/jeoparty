// What each person is allowed to see. This file is the secrecy boundary:
// authorship and other people's stories never leave the server early.
import type { ActKind, ActView, Award, RecapItem, View } from '../shared/types.ts';
import { quizView } from './classic.ts';
import { bestStory, clueValue, currentAct, finalMax } from './engine.ts';
import { preview } from './planner.ts';
import type { Player, Room, Show } from './room.ts';

const ACTS: Record<ActKind, { title: string; blurb: string }> = {
  board: { title: 'The Board', blurb: 'Pick a tile. Accuse someone from the lineup. Faster is richer.' },
  speed: { title: 'Speed Trial', blurb: 'Rapid fire. Gut instinct only. Answers come out at the end.' },
  match: { title: 'The Pin-Up', blurb: 'Four confessions, four culprits. Pin each one on the right person.' },
  final: { title: 'The Verdict', blurb: 'Bet first. Then see the last confession.' },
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

  const classic = room.mode === 'classic';
  give(classic ? '🧠' : '🕵️', classic ? 'The Brain' : 'The Detective', classic ? 'Most right answers' : 'Saw right through everyone', (p) => p.stats.correct || null, (p) => `${p.stats.correct} correct`);
  give('🎭', 'Master of Disguise', 'Nobody suspected a thing', (p) => (p.stats.fooled ? p.stats.fooled / p.stats.faced : null), (p) => `fooled ${pct(p.stats.fooled, p.stats.faced)}`);
  give('📖', 'Open Book', 'Could not be more obvious', (p) => (p.stats.faced && p.stats.fooled / p.stats.faced < slickest ? 1 - p.stats.fooled / p.stats.faced : null), (p) => `caught ${pct(p.stats.faced - p.stats.fooled, p.stats.faced)}`);
  give('🚨', 'Usual Suspect', 'Blamed for things they never did', (p) => p.stats.blamed || null, (p) => `wrongly accused ×${p.stats.blamed}`);
  give('⚡', 'Quick Draw', classic ? 'Fastest on the buzzer' : 'Fastest correct accusation', (p) => (p.stats.fastestMs === null ? null : -p.stats.fastestMs), (p) => `${(p.stats.fastestMs! / 1000).toFixed(1)}s`);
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

export function viewFor(room: Room, viewerId: string | null, now: number): View {
  const me = room.players.find((p) => p.id === viewerId) ?? null;
  const show = room.show;
  const phase = room.phase;
  const act = show ? currentAct(show) : undefined;

  const view: View = {
    serverNow: now,
    code: room.code,
    mode: room.mode,
    teamNames: room.teamNames,
    editor: phase === 'lobby' && me?.id === room.hostId ? room.boardDoc : null,
    quiz: quizView(room, me),
    phase,
    paused: room.paused,
    deadline: room.deadline,
    duration: room.duration,
    settings: room.settings,
    categories: room.categories,
    players: room.players.map((p) => ({
      id: p.id, name: p.name, color: p.color, face: p.face, score: p.score, streak: p.streak, online: p.online,
      isHost: p.id === room.hostId,
      team: p.team,
      storyCount: room.stories.filter((s) => s.authorId === p.id).length,
    })),
    me: me ? { id: me.id, isHost: me.id === room.hostId, allIns: me.allIns, stories: room.stories.filter((s) => s.authorId === me.id) } : null,
    storyTotal: room.stories.length,
    plan: phase === 'lobby' ? preview(room) : null,
    act: null, board: null, pickerId: show?.pickerId ?? null, clue: null, result: null, rapsheet: null,
    match: null, matchReveal: null, wager: null, vote: null, awards: null, recap: null, bestStory: null,
  };
  if (!show) {
    if (room.quiz && phase === 'over') view.awards = awards(room);
    return view;
  }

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

  if (phase === 'clue' && show.current) {
    const c = show.clues[show.current]!;
    const guesses = show.guesses[c.id] ?? {};
    const mine = me ? guesses[me.id] : undefined;
    view.clue = {
      id: c.id, category: c.category, value: act?.kind === 'board' ? clueValue(c) : c.value, special: c.special,
      text: c.text, photo: c.photo, suspects: c.suspects,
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
        stories: set.map((id) => {
          const c = show.clues[id]!;
          return { id, category: c.category, text: c.text, photo: c.photo, mine: !!me && c.authorId === me.id };
        }),
        suspects, myPicks: picks, doneIds: Object.keys(show.matchDone),
      };
    } else {
      view.matchReveal = {
        items: set.map((id, i) => {
          const c = show.clues[id]!;
          const open = i < show.step;
          return {
            id, text: c.text, photo: c.photo, authorId: open ? c.authorId : null,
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
