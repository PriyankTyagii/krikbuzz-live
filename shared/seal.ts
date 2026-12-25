// The exact text that gets hashed, and the hash itself.
//
// A fan picks a bucket for an over before it is bowled. The server hands back a seal
// with the pick. When the over ends it reveals the salt and the codes, and the browser
// hashes them again with `crypto.subtle.digest`. If the seal still matches, the over
// cannot have been changed after the pick. The fan does not have to trust the server.
import { ballCode } from './rules.ts';
import type { ScriptedBall } from './types.ts';

/** Marks an over in the 40 that the game never reached, so a missing seal gives nothing away. */
export const NOT_BOWLED = 'not-bowled';

/**
 * `salt|matchId|gameNo|innings|over|codes`
 * for example `a1b2c3|demo|22|1|15|1,0,4,W,wd1,6,2`.
 */
export function sealText(
  salt: string,
  matchId: string,
  gameNo: number,
  innings: number,
  over: number,
  codes: string,
): string {
  return [salt, matchId, gameNo, innings, over, codes].join('|');
}

/** The codes for one over, in the order they were bowled. */
export function codesFor(balls: readonly ScriptedBall[]): string {
  return balls.map(ballCode).join(',');
}

/** SHA-256 in hex. Works the same in Node and in the browser, which is the point. */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The seal that is published before picks open. */
export async function sealOver(
  salt: string,
  matchId: string,
  gameNo: number,
  innings: number,
  over: number,
  codes: string,
): Promise<string> {
  return sha256Hex(sealText(salt, matchId, gameNo, innings, over, codes));
}

/** 16 random bytes in hex. Without a salt anyone could guess an over by trying combinations. */
export function newSalt(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** What the browser does on the review screen: hash the revealed over and compare. */
export async function checkSeal(
  seal: string,
  salt: string,
  matchId: string,
  gameNo: number,
  innings: number,
  over: number,
  codes: string,
): Promise<boolean> {
  return (await sealOver(salt, matchId, gameNo, innings, over, codes)) === seal;
}
