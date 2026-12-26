// What a guest is called until they choose a name of their own.
import { randomInt } from 'node:crypto';

const FIRST = ['Lucky', 'Sunny', 'Happy', 'Clever', 'Breezy', 'Mighty', 'Jolly', 'Steady', 'Cheeky', 'Golden', 'Nimble', 'Brave', 'Merry', 'Swift', 'Chirpy', 'Witty'];
const SECOND = ['Yorker', 'Googly', 'Doosra', 'Slip', 'Sweeper', 'Opener', 'Bouncer', 'Keeper', 'Spinner', 'Sixer', 'Bails', 'Umpire', 'Cutter', 'Striker', 'Gully', 'Anchor'];

const pick = (from: readonly string[]): string => from[randomInt(from.length)]!;

/** "Lucky Yorker 27". The number tells two guests with the same nickname apart. */
export const guestName = (): string => `${pick(FIRST)} ${pick(SECOND)} ${randomInt(10, 100)}`;
