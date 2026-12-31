import type { Category } from './types.ts';

export const DEFAULT_CATEGORIES: (Category & { emoji: string })[] = [
  { id: 'academic', title: 'Academic Crimes', emoji: '📚' },
  { id: 'food', title: 'Food Incidents', emoji: '🍜' },
  { id: 'night', title: 'After Dark', emoji: '🌙' },
  { id: 'wins', title: 'Big Wins', emoji: '🏆' },
  { id: 'cringe', title: 'Down Bad', emoji: '🫠' },
  { id: 'money', title: 'Money Moves', emoji: '💸' },
  { id: 'firsts', title: 'First Times', emoji: '✨' },
  { id: 'chaos', title: 'Pure Chaos', emoji: '🌀' },
  // For stories nobody asked for.
  { id: 'wild', title: 'Wild Card', emoji: '🃏' },
];

// Confession bait, for adults who drink, lie, steal and hold grudges. Few about hookups. Every prompt has to:
//   1. Ask one thing. Never two questions in one: the booth asks for the rest afterwards (see DIGS).
//   2. Have an answer from nearly everyone. Ask for the worst, pettiest or drunkest of something: "What did
//      you lose on a night out?" is dead for anyone who never lost anything.
//   3. Make the teller the butt of the joke, and not give away a friend.
//   4. Be funny, not sad.
// Short and blunt: if one takes a second read, cut it. Never "have you ever". Not polite, either.
// Nothing sexual about "first times": those are often stories about being a kid.
//
// Nobody opens with their worst. Each category goes from easy, to embarrassing, to the ones people sit
// and stare at, and the booth hands them out in that order.
export const PROMPTS: Record<string, [easy: string[], embarrassing: string[], deep: string[]]> = {
  academic: [
    [
      'What\'s the dumbest excuse you\'ve used to get out of class or work?',
      'How did you cheat?',
      'What lie is on your resume?',
      'What have you done drunk or high at work or in class?',
    ],
    [
      'What\'s the most inappropriate thing you\'ve done on the clock?',
      'What\'s the laziest thing you\'ve ever turned in?',
      'What do you actually do when you\'re supposed to be working?',
    ],
    [
      'What would get you fired if they found out?',
      'What have you stolen from work?',
      'What did you let someone else get blamed for?',
      'What\'s the most trouble you\'ve ever been in?',
    ],
  ],
  food: [
    [
      'What\'s the most disgusting thing you\'ve eaten and loved?',
      'What\'s the nastiest thing in your kitchen right now?',
      'What\'s the saddest meal you\'ve ever eaten?',
      'What\'s the most you\'ve ever eaten in one sitting?',
    ],
    [
      'What food gave you the worst shits of your life?',
      'Where\'s the worst place you\'ve thrown up?',
    ],
    [
      'What\'s the lowest you\'ve sunk for free food?',
    ],
  ],
  night: [
    [
      'What\'s the drunkest thing you\'ve ever done?',
      'What\'s the worst place you\'ve ever fallen asleep?',
      'What\'s the worst idea you\'ve ever had at 3am?',
    ],
    [
      'What\'s the worst drunk text you\'ve sent?',
      'Where have you peed that wasn\'t a toilet?',
      'What\'s the most money you\'ve blown in one night?',
    ],
    [
      'What\'s the closest you\'ve come to getting arrested?',
      'What happened at a party that everyone swore to never talk about?',
      'What night out can your parents never hear about?',
      'What\'s the closest you\'ve come to dying doing something stupid?',
    ],
  ],
  wins: [
    [
      'What\'s the pettiest revenge you\'ve ever taken?',
      'What grudge are you never letting go of?',
      'What do you do just to piss off one specific person?',
      'What\'s the best lie you\'ve ever told?',
    ],
    [
      'What lie have you kept going for way too long?',
      'What\'s the dumbest thing you\'ve won?',
    ],
    [
      'What\'s the most fucked up thing you\'ve gotten away with?',
      'What\'s the shadiest thing you\'ve done to win?',
      'What\'s the most toxic thing you\'ve ever done?',
      'What\'s the worst thing you\'ve done that you don\'t regret at all?',
    ],
  ],
  cringe: [
    [
      'What\'s the worst person you\'ve ever been into?',
      'What\'s the hardest you\'ve ever fumbled someone?',
      'What\'s the most delusional you\'ve ever been about a crush?',
    ],
    [
      'What\'s the worst way you\'ve ever been rejected?',
      'What\'s the most down bad you\'ve ever been?',
      'What\'s the deepest you\'ve ever stalked someone online?',
    ],
    [
      'What\'s the lowest you\'ve ever sunk for a crush?',
      'What\'s the biggest lie you\'ve told to get with someone?',
      'What\'s the longest you\'ve ever let someone string you along?',
    ],
  ],
  money: [
    [
      'What\'s the brokest you\'ve ever been?',
      'What\'s the cheapest shit you\'ve ever pulled?',
    ],
    [
      'What\'s the lowest you\'ve sunk for money?',
      'What\'s the dumbest scam you\'ve ever fallen for?',
    ],
    [
      'What\'s the sketchiest way you\'ve made money?',
    ],
  ],
  firsts: [
    [
      'What\'s the most basic thing you still can\'t do?',
      'What\'s the worst you\'ve ever failed at something?',
    ],
    [
      'What\'s your least proud first?',
      'What did you do for the first time way too late?',
    ],
    [
      'What\'s the biggest thing you\'ve lied about having done?',
    ],
  ],
  chaos: [
    [
      'What\'s the longest you\'ve gone without showering?',
      'What\'s the worst time you\'ve ever farted?',
    ],
    [
      'What\'s the worst scandal that happened this semester?',
      'What\'s the worst place you\'ve ever shit yourself?',
      'What\'s the worst thing you\'ve done in someone else\'s bathroom?',
    ],
    [
      'What\'s the worst thing in your camera roll?',
      'What\'s the weirdest thing you do when you\'re home alone?',
    ],
  ],
};

/**
 * Prompts that feed one part of the show. People writing aren't told which: they'd write for the round
 * and not for the story.
 *   photo  a picture, for the Evidence questions
 *   blank  any question from above, but the writer has to black out part of the answer, for the Redacted
 *          ones. No prompts of its own
 *   quick  a headline, short enough to read at speed, for the Speed Trial. The prompt isn't shown with the
 *          story, so the answer has to make sense alone
 *   last   the big one, for the Verdict
 */
export type PromptStyle = 'photo' | 'blank' | 'quick' | 'last';
export const STYLED: Record<Exclude<PromptStyle, 'blank'>, { categoryId: string; prompt: string }[]> = {
  photo: [
    { categoryId: 'money', prompt: 'Show us the dumbest thing you own.' },
    { categoryId: 'chaos', prompt: 'Show us your screen time.' },
    { categoryId: 'chaos', prompt: 'Show us the worst photo in your camera roll.' },
  ],
  quick: [
    { categoryId: 'night', prompt: 'Write the news headline for your worst night out.' },
    { categoryId: 'cringe', prompt: 'Write the news headline for your love life.' },
    { categoryId: 'academic', prompt: 'Write the news headline for your worst day at work or school.' },
    { categoryId: 'money', prompt: 'Write the news headline for your worst money decision.' },
    { categoryId: 'wins', prompt: 'Write the news headline for the worst thing you\'ve gotten away with.' },
    { categoryId: 'chaos', prompt: 'Write the news headline for your most embarrassing moment.' },
  ],
  last: [
    { categoryId: 'chaos', prompt: 'What\'s the worst thing you\'ve done that nobody here knows about?' },
    { categoryId: 'chaos', prompt: 'What are you taking to the grave?' },
  ],
};

/** Ways in, for someone staring at an empty box. */
export const OPENERS = ['I never told anyone, but ', 'It started when ', 'To this day, ', 'I told everyone that ', 'The worst part is '];

/**
 * What to ask next about a half-told story. Good confessions are specific, so this looks for what is
 * missing: what was said, who was there, how long it went on, the cover-up, and how it ended.
 */
export const DIGS: { has: RegExp; ask: string[] }[] = [
  { has: /["“”]|\b(said|told|texted|yelled|asked|whispered|wrote|replied|lied)\b/i, ask: ['What did you actually say?', 'What did you tell people instead?'] },
  { has: /\b(he|she|they|we|mom|dad|parents?|sister|brother|roommate|friend|boss|professor|teacher|ex|date|neighbou?r|landlord|stranger|cousin|coworker|grandma|grandpa|boyfriend|girlfriend|everyone|nobody|someone)\b/i, ask: ['Who else was there? No names.', 'Who would be the worst person to find out?'] },
  { has: /\d|\b(once|twice|every|years?|months?|weeks?|days?|hours?|minutes?|all night|still|always|again)\b/i, ask: ['How long did it go on?', 'How many times has it happened?'] },
  { has: /\b(hid|hide|hiding|lied|lie|pretend(ed)?|blamed|covered|cover|deleted|denied|secretly|act(ed)? like|snuck|threw|replaced|ran|left)\b/i, ask: ['What did you do so nobody would find out?', 'How did you get out of it?'] },
  { has: /\b(now|still|never|since|ended|after|then|turns out|finally|today|afterwards|later)\b/i, ask: ['What happened right after?', 'Who still doesn’t know?', 'What happens every time you think about it?'] },
];
