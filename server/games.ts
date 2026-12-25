// Scripts and seals for a game, created before its first ball is bowled.
//
// The whole game comes from one seed, so we know at creation time exactly which of the
// 40 overs will be bowled. The ones that never will are sealed as `not-bowled`, so a
// missing seal gives nothing away.
import { generateGame, overBalls } from '#shared/generate.ts';
import { OVERS_PER_INNINGS } from '#shared/rules.ts';
import { codesFor, newSalt, sealOver, NOT_BOWLED } from '#shared/seal.ts';
import type { GameScript } from '#shared/types.ts';
import { one, query, type Sql } from './db.ts';

/** Regenerating a game per ball would be wasteful, so each is kept once it is read. */
const scripts = new Map<string, GameScript>();

const key = (matchId: string, gameNo: number): string => `${matchId}:${gameNo}`;

export function scriptFromSeed(seed: string): GameScript {
  return generateGame(seed);
}

/** A seed that is unique to this match and game, and the same on every instance. */
export function seedFor(matchId: string, gameNo: number): string {
  return `${matchId}-game-${gameNo}`;
}

/** The script for a game, from its stored seed. */
export async function loadScript(matchId: string, gameNo: number, sql?: Sql): Promise<GameScript> {
  const cached = scripts.get(key(matchId, gameNo));
  if (cached) return cached;

  const row = await one<{ seed: string }>(
    'SELECT seed FROM games WHERE match_id = $1 AND game_no = $2',
    [matchId, gameNo],
    sql,
  );
  if (!row) throw new Error(`No game ${gameNo} on match ${matchId}`);

  const script = generateGame(row.seed);
  scripts.set(key(matchId, gameNo), script);
  return script;
}

/** Forget a game we will not look at again, so a month of play does not grow the map. */
export function forgetScript(matchId: string, gameNo: number): void {
  scripts.delete(key(matchId, gameNo));
}

/**
 * Create a game and seal all 40 of its overs, if it does not exist yet.
 * Safe to call from either instance: the insert does nothing on a conflict.
 */
export async function ensureGame(matchId: string, gameNo: number, sql?: Sql): Promise<GameScript> {
  const seed = seedFor(matchId, gameNo);
  const script = generateGame(seed);

  await query(
    `INSERT INTO games (match_id, game_no, seed, team_a, team_b)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT DO NOTHING`,
    [matchId, gameNo, seed, script.teamA.code, script.teamB.code],
    sql,
  );

  // 40 overs: two innings of 20. An over the game never reaches is sealed as `not-bowled`.
  for (let innings = 1; innings <= 2; innings += 1) {
    for (let over = 1; over <= OVERS_PER_INNINGS; over += 1) {
      const balls = overBalls(script, innings, over);
      const codes = balls.length > 0 ? codesFor(balls) : NOT_BOWLED;
      const salt = newSalt();
      const seal = await sealOver(salt, matchId, gameNo, innings, over, codes);

      await query(
        `INSERT INTO overs (match_id, game_no, innings, over, seal, salt, codes)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT DO NOTHING`,
        [matchId, gameNo, innings, over, seal, salt, codes],
        sql,
      );
    }
  }

  scripts.set(key(matchId, gameNo), script);
  return script;
}
