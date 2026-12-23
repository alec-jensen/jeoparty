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
];

// Confession bait. The funniest confessions are tiny stakes with ridiculous commitment, where the
// teller is the idiot and not the victim. Ask "what", "who" or "how long" about one thing people hide;
// never "have you ever". Short and blunt: if one takes a second read, cut it.
//
// Nobody opens with their worst. Each category goes from easy, to embarrassing, to the ones people sit
// and stare at, and the booth hands them out in that order.
export const PROMPTS: Record<string, [easy: string[], embarrassing: string[], deep: string[]]> = {
  academic: [
    [
      'What\'s the worst excuse you\'ve used to skip class or work?',
      'What have you taken credit for that you didn\'t do?',
      'What word did you say wrong for years?',
      'What did you get caught doing in class?',
    ],
    [
      'What lie got you an extension?',
      'How did you cheat, and how close were you to getting caught?',
      'What did you lie about on a resume or in an interview?',
      'What did you do on purpose to get out of work?',
      'Which professor or boss did you have a crush on?',
      'What\'s the worst thing you\'ve turned in for a grade?',
    ],
    [
      'What did you screw up at work and never tell anyone?',
      'What do you still pretend to understand, and who thinks you\'re the expert?',
      'What are you failing at right now that nobody knows about?',
      'Who did you let take the fall for you?',
      'What did you quit and tell people a different reason for?',
    ],
  ],
  food: [
    [
      'What\'s the most disgusting meal you\'ve happily eaten alone?',
      'What homemade thing of yours was actually store-bought?',
      'What\'s the most you\'ve eaten in one sitting?',
      'What\'s the grossest thing in your kitchen right now?',
    ],
    [
      'What have you eaten out of the trash or off the floor?',
      'What food did you steal, and how did you hide it?',
      'What did someone cook that you secretly threw away?',
      'Where\'s the worst place you\'ve thrown up?',
    ],
    [
      'Who has eaten something you ruined and never told them about?',
      'What do you only eat when nobody\'s watching, and how do you hide the evidence?',
      'What did you do to someone\'s food because you were mad?',
    ],
  ],
  night: [
    [
      'What did you swear you\'d never drink again, and why?',
      'Where have you passed out?',
      'What did you wake up with and not remember getting?',
      'What got you kicked out?',
    ],
    [
      'Who did you drunk text, and what did you say? Word for word.',
      'What did you cry about drunk in front of everyone?',
      'What\'s the worst thing you did drunk that friends still bring up?',
      'What did you have to apologize for the next morning?',
    ],
    [
      'Who did you kiss and regret immediately?',
      'What did you do at a party that you hope everyone forgot?',
      'What do you do alone at night that you\'d deny under oath?',
      'What happened that night that you\'ve told two different versions of?',
      'Whose bed did you wake up in and have to escape from?',
    ],
  ],
  wins: [
    [
      'What\'s the pettiest revenge you\'ve taken?',
      'What grudge are you holding over something stupid?',
      'What do you do just to annoy one specific person?',
      'What compliment have you been living off for years?',
    ],
    [
      'What tiny lie have you kept up for years?',
      'What did you break and let someone else take the blame for?',
      'What did you secretly replace so nobody would notice?',
      'What did you do to avoid paying for something?',
    ],
    [
      'What have you gotten away with that you still feel bad about?',
      'What have you gotten away with that you don\'t feel bad about at all?',
      'Whose success made you secretly furious?',
      'Who have you been quietly competing with, and do they know?',
      'What did you ruin for someone on purpose?',
    ],
  ],
  cringe: [
    [
      'What did you pretend to be into because someone hot was?',
      'Where did you keep "accidentally" running into someone?',
      'Whose old photo did you like by accident?',
      'What lie got you out of a bad date?',
    ],
    [
      'What\'s the worst text you\'ve sent to the wrong person?',
      'How far did you go stalking someone online?',
      'What stupid reason made you dump or ghost someone?',
      'What did you post and delete out of shame?',
      'What did you say about someone who could hear you?',
      'What\'s the worst way you\'ve been rejected?',
    ],
    [
      'What\'s the most pathetic thing you\'ve done for a crush?',
      'What\'s the most desperate text you\'ve ever sent? Quote it.',
      'Which friend\'s sibling, parent or ex have you had a crush on?',
      'What have you used a fake account for?',
      'Who are you still not over, and what\'s the last thing you did about it?',
      'What still makes you cringe out loud in the shower?',
    ],
  ],
  money: [
    [
      'What\'s the dumbest thing you\'ve blown money on?',
      'What\'s the cheapest thing you\'ve ever done?',
      'What did you wear and then return?',
      'What gift did you pretend to love, and where is it now?',
    ],
    [
      'What did you buy to impress someone?',
      'What have you borrowed and are never giving back?',
      'Whose account or password are you still using?',
      'What did you tell your parents the money was for?',
    ],
    [
      'What purchase are you hiding from someone right now?',
      'What do you spend money on that you\'d never admit?',
      'What did you steal?',
      'Who do you owe, and how are you avoiding them?',
    ],
  ],
  firsts: [
    [
      'What did you believe until embarrassingly recently?',
      'What did you learn way too late that everyone else knew?',
      'What did you have to call your parents to come fix?',
      'What did you brag about and then completely fail at?',
    ],
    [
      'What basic life skill are you hiding that you can\'t do?',
      'What childish thing do you still do in secret?',
      'What did you pretend to have done before?',
      'What did you quit after telling everyone about it?',
    ],
    [
      'What are you scared of that you\'d never admit?',
      'What\'s a normal thing you\'ve still never done, and how do you cover for it?',
      'What did you find out about yourself that you wish you hadn\'t?',
    ],
  ],
  chaos: [
    [
      'When did you fart and let someone else take the blame?',
      'When did your clothes fail you in public?',
      'What do you talk to that can\'t talk back?',
      'What\'s the longest you\'ve gone without showering, and why?',
    ],
    [
      'Where were you when you didn\'t make it to the bathroom?',
      'What did you do after clogging someone else\'s toilet?',
      'What have you done to a roommate\'s stuff?',
      'Whose toothbrush, towel or underwear have you used?',
      'What did you ruin at someone else\'s house?',
      'What did you find snooping through someone\'s stuff?',
    ],
    [
      'What do your parents still not know about?',
      'What search would you die if this room saw?',
      'What\'s in your camera roll that you\'d hate to explain?',
      'What did your parents walk in on you doing?',
      'What friend\'s secret did you accidentally spill?',
      'What\'s the most embarrassing reason you\'ve seen a doctor?',
      'What are you lying to someone in this room about?',
      'What\'s the grossest thing you do when nobody\'s home?',
    ],
  ],
};

/** Ways in, for someone staring at an empty box. */
export const OPENERS = ['I never told anyone, but ', 'It started when ', 'To this day, ', 'I told everyone that ', 'The worst part is '];

/**
 * What to ask next about a half-told story. Good confessions are specific, so this looks for what is
 * missing: what was said, who was there, how long it went on, the cover-up, and how it ended.
 */
export const DIGS: { has: RegExp; ask: string[] }[] = [
  { has: /["“”]|\b(said|told|texted|yelled|asked|whispered|wrote|replied|lied)\b/i, ask: ['What did you actually say? Quote yourself.', 'What did you tell people instead?'] },
  { has: /\b(he|she|they|we|mom|dad|parents?|sister|brother|roommate|friend|boss|professor|teacher|ex|date|neighbou?r|landlord|stranger|cousin|coworker|grandma|grandpa|boyfriend|girlfriend|everyone|nobody|someone)\b/i, ask: ['Who was there? No names, just who they are to you.', 'Who would be the worst person to find out?'] },
  { has: /\d|\b(once|twice|every|years?|months?|weeks?|days?|hours?|minutes?|all night|still|always|again)\b/i, ask: ['How long did it go on? How many times?', 'Put a number on it. The number is always the funny part.'] },
  { has: /\b(hid|hide|hiding|lied|lie|pretend(ed)?|blamed|covered|cover|deleted|denied|secretly|act(ed)? like|snuck|threw|replaced|ran|left)\b/i, ask: ['What did you do so nobody would find out?', 'How did you get out of it?'] },
  { has: /\b(now|still|never|since|ended|after|then|turns out|finally|today|afterwards|later)\b/i, ask: ['And then what? What happened right after?', 'Who still doesn’t know?', 'What happens every time you think about it?'] },
];
