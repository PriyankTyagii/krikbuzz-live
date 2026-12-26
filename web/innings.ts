// The innings on screen, worked out from the balls this browser holds.
//
// The scorecard is rebuilt on every ball with the same function the server uses, so the
// batters and bowler on the board move with the score instead of once an over.
import { buildScorecard, tally, type Scorecard } from '#shared/rules.ts';
import type { Ball } from '#shared/types.ts';

/** "IND vs PAK", in the same order whoever is batting. */
export const versus = (teams: { a: { code: string }; b: { code: string } }): string => [teams.a.code, teams.b.code].sort().join(' vs ');

export function ballsThisInnings(balls: readonly Ball[]): Ball[] {
  const latest = balls[balls.length - 1];
  if (!latest) return [];
  return balls.filter((b) => b.innings === latest.innings && b.gameNo === latest.gameNo);
}

/** Null until every ball of the innings is here. A half-counted scorecard would be wrong. */
export function liveScorecard(balls: readonly Ball[]): Scorecard | null {
  const latest = balls[balls.length - 1];
  if (!latest) return null;
  const innings = ballsThisInnings(balls);
  const counted = tally(innings);
  const overs = `${Math.floor(counted.legalBalls / 6)}.${counted.legalBalls % 6}`;
  if (counted.runs !== latest.score.runs || overs !== latest.score.overs) return null;
  return buildScorecard(innings);
}

export function ballsLeft(ball: Ball): number {
  const [overs, extra] = ball.score.overs.split('.');
  return Math.max(0, 120 - (Number(overs) * 6 + Number(extra)));
}

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** Buckets are ranges, so they are shown with an en dash. */
export const range = (bucket: string): string => bucket.replace('-', '–');
