// A player who always knows whose turn it is, for tests and playtests. It guesses at random.
import { CHOICES, type Action, type ClueView, type View } from './types.ts';

/** Everything this player could pick on a question. Empty when it isn't theirs to answer. */
export function options(clue: ClueView, me: string): string[] {
  if (clue.onTrialIds.includes(me)) return [];
  if (clue.style === 'verdict') return ['guilty', 'innocent'];
  return clue.suspects.filter((id) => id !== me);
}

/** What a bot does with this view: a list of actions, empty when it has nothing to do. */
export function moves(view: View, rng: () => number = Math.random): Action[] {
  if (!view.me || view.paused) return [];
  const me = view.me.id;
  const any = <T,>(list: readonly T[]) => list[Math.floor(rng() * list.length)]!;
  const shuffled = <T,>(list: readonly T[]) => list.map((v) => [rng(), v] as const).sort((a, b) => a[0] - b[0]).map(([, v]) => v);
  switch (view.phase) {
    case 'board': {
      const tiles = view.board!.columns.flatMap((c) => c.tiles).filter((t) => !t.used);
      return view.pickerId === me && tiles.length ? [{ type: 'pick', tileId: any(tiles).id }] : [];
    }
    case 'fill':
      return view.fill!.doneIds.includes(me) ? [] : [{ type: 'fill', text: `${any(['a haunted', 'my', 'the wrong', 'a stolen'])} ${any(['kazoo', 'canoe', 'lasagna', 'goose', 'trombone', 'futon'])}` }];
    case 'judge':
      return view.judge!.stage !== 'vote' || view.judge!.isMine || view.judge!.myVote !== null ? [] : [{ type: 'judge', right: rng() < 0.4 }];
    case 'clue': {
      const choices = options(view.clue!, me);
      return view.clue!.myPick || !choices.length ? [] : [{ type: 'guess', pick: any(choices), allIn: rng() < 0.25 }];
    }
    case 'match': {
      const match = view.match!;
      if (match.doneIds.includes(me) || match.targetId === me) return [];
      const want = CHOICES[match.style];
      if (want) return [{ type: 'choose', storyIds: shuffled(match.stories).slice(0, want).map((s) => s.id) }];
      const people = shuffled(match.suspects.filter((id) => id !== me));
      const stories = match.stories.filter((s) => !s.mine);
      return [...stories.slice(0, people.length).map((s, i): Action => ({ type: 'match', storyId: s.id, pick: people[i]! })), { type: 'matchDone' }];
    }
    case 'wager':
      return view.wager!.mine !== null ? [] : [{ type: 'wager', amount: Math.floor(rng() * view.wager!.max) }];
    case 'vote': {
      const items = view.vote!.items.filter((i) => i.authorId !== me);
      return view.vote!.myVote || !items.length ? [] : [{ type: 'vote', storyId: any(items).id }];
    }
    default:
      return [];
  }
}
