// Closed lists, so every ball has something true for the commentary to describe.
// The AI may only name things from here plus the three player names on the ball.

export const SHOTS = [
  'cover drive', 'straight drive', 'on drive', 'square cut', 'late cut',
  'pull', 'hook', 'sweep', 'reverse sweep', 'flick off the pads',
  'defensive push', 'leave', 'inside edge', 'outside edge', 'lofted drive',
  'slog', 'ramp', 'glance', 'punch off the back foot', 'mistimed heave',
] as const;

export const ZONES = [
  'cover', 'point', 'third man', 'fine leg', 'square leg',
  'mid wicket', 'long on', 'long off', 'mid on', 'mid off',
  'deep cover', 'deep mid wicket', 'backward point', 'short fine leg', 'straight',
] as const;

export const LENGTHS = [
  'full toss', 'yorker', 'full', 'good length', 'short of a length', 'short',
] as const;

export const LINES = [
  'outside off', 'fourth stump', 'on the stumps', 'down leg', 'wide outside off',
] as const;

export const WICKET_KINDS = [
  'bowled', 'caught', 'lbw', 'run out', 'stumped', 'hit wicket',
] as const;

export type Shot = (typeof SHOTS)[number];
export type Zone = (typeof ZONES)[number];
export type Length = (typeof LENGTHS)[number];
export type Line = (typeof LINES)[number];
