// The host's voice, in writing: one dry line at a time, picked to fit what just happened.
import type { View } from '../shared/types.ts';
import { vary } from './vary.ts';

const LINES = {
  clue: ['One of these people is lying to your face.', 'Somebody in this room just stopped breathing.', 'Look around. Who’s suddenly fascinated by the floor?', 'You eat with these people.', 'Someone thought this would stay secret.', 'Statistically, it’s the quiet one.', 'Remember: you chose these friends.'],
  evidence: ['There’s photographic evidence. Of course there is.', 'Somebody took this. On purpose.', 'Exhibit A. There should not be an exhibit A.'],
  redacted: ['Four of these are lies. One is much worse.', 'The truth is up there. Good luck telling.', 'We had to black it out. You’ll see why.'],
  verdict: ['Don’t look at us. Look at them.', 'Innocent until the room gets bored.', 'Study that face. That’s a practiced face.'],
  versus: ['One of them did it. The other is loving this.', 'Two suspects. One conscience.', 'They both look guilty. One has a reason.'],
  slow: ['Take your time. Actually, don’t.', 'Every word costs you.', 'How sure are you? How sure, really?'],
  bluff: ['Lie well. Your friends are counting on you not to.', 'Make it believable. Look who you’re dealing with.', 'Now everyone’s a liar.'],
  answers: ['The room has made up its mind.', 'Bold accusations. Let’s see.', 'These friendships were nice while they lasted.', 'Interesting. Very interesting.', 'Nobody is going to be normal about this.'],
  nobody: ['Nobody. Not one of you.', 'You all looked right at them.', 'A flawless crime.', 'They’ve been waiting all night for this.', 'Terrifying, honestly.'],
  everyone: ['Unanimous. That’s who you are to them.', 'Not one person hesitated.', 'You have a reputation, and it’s this.', 'Everybody knew. Everybody.'],
  some: ['Some of you know them too well.', 'And now it’s on the record.', 'You’ll never un-know that.', 'Explain yourself. Slowly.', 'We’d like to hear more. We’d like to hear less.'],
  won: ['Fortune favours the unhinged.', 'They put it all on the line, and the line held.', 'Confidence. Occasionally it’s earned.'],
  lost: ['Oh, that hurt to watch.', 'Doubled down. Fell straight through.', 'All that confidence. Gone.', 'A moment of silence for those points.'],
  leader: ['We have a new leader.', 'And just like that, there’s a new name on top.', 'The throne changes hands.'],
  board: ['Choose carefully. Or don’t. It’s bad either way.', 'Pick one. They’re all somebody’s worst day.', 'Behind every number, a regret.', 'Go on. Ruin someone’s evening.'],
  match: ['Four secrets. No survivors.', 'Everybody here is guilty of something.', 'Sort these people out.'],
  wager: ['How well do you know these people? Put a number on it.', 'This is where evenings turn.', 'Nobody has to know you were scared. Except us. We’ll show everyone.'],
  vote: ['Now decide which of these haunts you most.', 'One of these is getting told at a wedding.'],
} as const;
type Moment = keyof typeof LINES;

const said = new Map<string, string>();
/** A line for this moment. The same one for as long as the moment lasts. */
export function line(moment: Moment, key: string): string {
  let text = said.get(key);
  if (!text) said.set(key, (text = LINES[moment][vary(`line ${moment}`, LINES[moment].length)]!));
  return text;
}

/** What there is to say about an answer. `before` is who was winning. */
export function verdictLine(view: View, before: string | null): string {
  const r = view.result!;
  const voters = r.rows.filter((row) => row.pick);
  const right = voters.filter((row) => row.correct).length;
  const doubled = voters.filter((row) => row.allIn);
  const leader = [...view.players].sort((a, b) => b.score - a.score)[0];
  const moment: Moment = doubled.length ? (doubled.some((row) => row.correct) ? 'won' : 'lost')
    : before && leader && leader.id !== before && leader.score > 0 ? 'leader'
    : voters.length > 1 && !right ? 'nobody' : voters.length > 1 && right === voters.length ? 'everyone' : 'some';
  return line(moment, `answer ${r.id}`);
}
