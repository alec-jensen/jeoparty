// Who the players are: one alien each. This only says what each one is made of; client/alien3d.ts
// sculpts them, and scripts/aliens.mjs renders the pictures phones use from the same models.

export type Body = 'blob' | 'grey' | 'pear' | 'ball' | 'squid' | 'slug' | 'twins' | 'mushroom' | 'star' | 'grub' | 'ghost' | 'lizard' | 'cube' | 'bird' | 'cactus';
export type Top = 'antennae' | 'horns' | 'ears' | 'crest' | 'spikes' | 'curls' | 'bulbs' | 'none';
export type Mouth = 'smile' | 'fangs' | 'grin' | 'ooh' | 'smirk' | 'none';
export type Skin = 'spots' | 'stripes' | 'belly' | 'fade' | 'freckles';

export interface Alien {
  name: string;
  body: Body;
  top: Top;
  eyes: number;
  mouth: Mouth;
  skin: Skin;
}

const alien = (name: string, body: Body, top: Top, eyes: number, mouth: Mouth, skin: Skin): Alien => ({ name, body, top, eyes, mouth, skin });

export const ALIENS: readonly Alien[] = [
  alien('Gloop', 'blob', 'antennae', 2, 'grin', 'belly'),
  alien('Orbo', 'ball', 'horns', 1, 'smile', 'spots'),
  alien('Zorp', 'grey', 'none', 2, 'smirk', 'fade'),
  alien('Squib', 'squid', 'none', 2, 'ooh', 'spots'),
  alien('Fangus', 'mushroom', 'none', 2, 'fangs', 'spots'),
  alien('Dribble', 'slug', 'bulbs', 2, 'smile', 'stripes'),
  alien('Bipp & Bopp', 'twins', 'antennae', 2, 'smile', 'belly'),
  alien('Twinkle', 'star', 'none', 2, 'grin', 'freckles'),
  alien('Wrigley', 'grub', 'antennae', 3, 'ooh', 'stripes'),
  alien('Booloo', 'ghost', 'ears', 2, 'ooh', 'fade'),
  alien('Rex-9', 'lizard', 'spikes', 2, 'fangs', 'belly'),
  alien('Jellby', 'cube', 'bulbs', 3, 'smile', 'freckles'),
  alien('Quark', 'bird', 'crest', 2, 'none', 'belly'),
  alien('Prickle', 'cactus', 'spikes', 2, 'smile', 'spots'),
  alien('Pearl', 'pear', 'curls', 1, 'grin', 'fade'),
  alien('Munch', 'blob', 'horns', 4, 'fangs', 'spots'),
  alien('Blinky', 'ball', 'antennae', 5, 'grin', 'freckles'),
  alien('Overlord', 'grey', 'crest', 3, 'ooh', 'stripes'),
  alien('Inkwell', 'squid', 'horns', 1, 'fangs', 'fade'),
  alien('Capsize', 'mushroom', 'bulbs', 3, 'smirk', 'freckles'),
  alien('Goober', 'slug', 'curls', 3, 'grin', 'spots'),
  alien('Echo', 'twins', 'horns', 1, 'fangs', 'spots'),
  alien('Nova', 'star', 'antennae', 1, 'smile', 'fade'),
  alien('Nibbles', 'grub', 'horns', 2, 'fangs', 'spots'),
  alien('Wisp', 'ghost', 'antennae', 1, 'smile', 'spots'),
  alien('Scales', 'lizard', 'crest', 1, 'grin', 'stripes'),
  alien('Cuboid', 'cube', 'horns', 2, 'grin', 'belly'),
  alien('Squawk', 'bird', 'antennae', 3, 'none', 'spots'),
  alien('Needles', 'cactus', 'bulbs', 1, 'ooh', 'freckles'),
  alien('Plumb', 'pear', 'ears', 2, 'smirk', 'belly'),
];

/** The picture of an alien in a player's colour. */
export const alienPicture = (face: number, color: number) => `/aliens/${face}-${color}.webp`;
