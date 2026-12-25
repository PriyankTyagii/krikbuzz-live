// The transaction that bowls one ball.
//
// `simulate` calls this same function, so bowling by hand works on any instance.
// Everything inside happens or nothing does, which is why the score can never
// disagree with the stored balls.
import { BUCKETS, OVERS_PER_INNINGS, bucketOf, isLegalDelivery, pointsFor, runRate } from '#shared/rules.ts';
import type { Ball, Bucket, GameScript, ScriptedBall, Score } from '#shared/types.ts';
import { clockPool, one, transaction, type Sql } from './db.ts';
import { ensureGame, forgetScript, loadScript } from './games.ts';

export type MatchRow = {
  id: string;
  name: string;
  autoplay: boolean;
  last_seq: number;
  game_no: number;
  next_ball: number;
  open_game: number;
  open_innings: number;
  open_over: number;
};

/** What changed, so the caller knows what to publish. */
export type OverEvent = {
  event: 'opened' | 'locked' | 'scored' | 'void';
  gameNo: number;
  innings: number;
  over: number;
  seal: string;
  runs?: number;
  bucket?: Bucket;
  salt?: string;
  codes?: string;
};

export type BowlResult = {
  ball: Ball;
  overEvents: OverEvent[];
  /** True when an over was scored, so the leaderboard moved. */
  leaderboardMoved: boolean;
  /** Set when this ball ended an innings, so a summary can be written. */
  inningsEnded: { gameNo: number; innings: number } | null;
  gameEnded: { gameNo: number; result: string } | null;
};

type Totals = { total_runs: number; total_wickets: number; total_legal: number };

/**
 * Bowl the next ball of a match.
 * Returns null only if the match row is missing, which cannot happen after start-up.
 */
export type CommentaryWriter = (input: {
  script: GameScript;
  gameNo: number;
  ballIndex: number;
  ball: ScriptedBall;
}) => Promise<{ text: string; source: 'ai' | 'bank' }>;

export async function bowlBall(
  matchId: string,
  commentaryFor: CommentaryWriter,
): Promise<BowlResult | null> {
  return transaction(async (sql) => {
    // 1. Lock the match row. Everything below reads a settled match.
    const match = await one<MatchRow>('SELECT * FROM matches WHERE id = $1 FOR UPDATE', [matchId], sql);
    if (!match) return null;

    let script = await loadScript(matchId, match.game_no, sql);
    let gameNo = match.game_no;
    let ballIndex = match.next_ball;
    let gameEnded: BowlResult['gameEnded'] = null;

    // The game has run out of balls: close it and start the next one.
    if (ballIndex >= script.balls.length) {
      await sql.query(
        'UPDATE games SET result = $3, ended_at = now() WHERE match_id = $1 AND game_no = $2 AND ended_at IS NULL',
        [matchId, gameNo, script.result],
      );
      gameEnded = { gameNo, result: script.result };
      forgetScript(matchId, gameNo);

      gameNo += 1;
      ballIndex = 0;
      script = await ensureGame(matchId, gameNo, sql);
    }

    const scripted = script.balls[ballIndex]!;
    const next = script.balls[ballIndex + 1];

    const startsOver = ballIndex === 0 || script.balls[ballIndex - 1]!.over !== scripted.over
      || script.balls[ballIndex - 1]!.innings !== scripted.innings;
    const endsOver = !next || next.over !== scripted.over || next.innings !== scripted.innings;
    const endsInnings = !next || next.innings !== scripted.innings;
    const endsGame = !next;

    const overEvents: OverEvent[] = [];

    // 2. A ball that starts an over closes picks on it and opens the next one.
    let openGame = match.open_game;
    let openInnings = match.open_innings;
    let openOver = match.open_over;

    if (startsOver) {
      const nextOpen = overAfter(gameNo, scripted.innings, scripted.over, endsInnings);
      openGame = nextOpen.gameNo;
      openInnings = nextOpen.innings;
      openOver = nextOpen.over;

      overEvents.push(await overEvent(sql, 'locked', matchId, gameNo, scripted.innings, scripted.over));
      overEvents.push(await overEvent(sql, 'opened', matchId, openGame, openInnings, openOver));
    }

    // 3. Insert the ball with seq = last_seq + 1. The primary key stops a second leader.
    const prev = await one<Totals>(
      `SELECT total_runs, total_wickets, total_legal FROM balls
       WHERE match_id = $1 AND game_no = $2 AND innings = $3
       ORDER BY seq DESC LIMIT 1`,
      [matchId, gameNo, scripted.innings],
      sql,
    );

    const legal = isLegalDelivery(scripted.extraType);
    const totals: Totals = {
      total_runs: (prev?.total_runs ?? 0) + scripted.runsBat + scripted.extras,
      total_wickets: (prev?.total_wickets ?? 0) + (scripted.wicket ? 1 : 0),
      total_legal: (prev?.total_legal ?? 0) + (legal ? 1 : 0),
    };

    const target = scripted.innings === 2 ? script.target : null;
    const seq = match.last_seq + 1;
    const commentary = await commentaryFor({ script, gameNo, ballIndex, ball: scripted });

    await sql.query(
      `INSERT INTO balls (
         match_id, seq, game_no, innings, over, label, legal,
         batter, non_striker, bowler, runs_bat, extras, extra_type,
         wicket_kind, player_out, fielder, shot, zone, length, line,
         total_runs, total_wickets, total_legal, target, commentary, commentary_source
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7,
         $8, $9, $10, $11, $12, $13,
         $14, $15, $16, $17, $18, $19, $20,
         $21, $22, $23, $24, $25, $26
       )`,
      [
        matchId, seq, gameNo, scripted.innings, scripted.over, scripted.label, legal,
        scripted.batter, scripted.nonStriker, scripted.bowler, scripted.runsBat, scripted.extras, scripted.extraType,
        scripted.wicket?.kind ?? null, scripted.wicket?.playerOut ?? null, scripted.wicket?.fielder ?? null,
        scripted.shot, scripted.zone, scripted.length, scripted.line,
        totals.total_runs, totals.total_wickets, totals.total_legal, target, commentary.text, commentary.source,
      ],
    );

    // 4. A ball that ends an over scores its picks, in the same transaction that stored it.
    let leaderboardMoved = false;
    if (endsOver) {
      const scored = await scoreOver(sql, matchId, gameNo, scripted.innings, scripted.over);
      overEvents.push(scored.event);
      leaderboardMoved = scored.picks > 0;
    }

    // 5. An innings that ended early voids the picks on overs that will never be bowled.
    if (endsInnings && scripted.over < OVERS_PER_INNINGS) {
      const voided = await voidUnbowledOvers(sql, matchId, gameNo, scripted.innings, scripted.over);
      overEvents.push(...voided);
    }

    // 6. Move the match on, then commit. Publishing happens after the commit, outside here.
    await sql.query(
      `UPDATE matches
       SET last_seq = $2, game_no = $3, next_ball = $4,
           open_game = $5, open_innings = $6, open_over = $7
       WHERE id = $1`,
      [matchId, seq, gameNo, ballIndex + 1, openGame, openInnings, openOver],
    );

    // The next game is scripted and sealed while this one is still on,
    // so its first over can be predicted the moment this game ends.
    if (endsGame) await ensureGame(matchId, gameNo + 1, sql);

    const ball: Ball = {
      type: 'ball',
      matchId,
      seq,
      gameNo,
      innings: scripted.innings,
      over: scripted.over,
      label: scripted.label,
      legal,
      batter: scripted.batter,
      nonStriker: scripted.nonStriker,
      bowler: scripted.bowler,
      runsBat: scripted.runsBat,
      extras: scripted.extras,
      extraType: scripted.extraType,
      runs: scripted.runsBat + scripted.extras,
      wicket: scripted.wicket,
      shot: scripted.shot,
      zone: scripted.zone,
      length: scripted.length,
      line: scripted.line,
      commentary: commentary.text,
      commentarySource: commentary.source,
      score: scoreOf(scripted, totals, script, target),
      ts: Date.now(),
    };

    return {
      ball,
      overEvents,
      leaderboardMoved,
      inningsEnded: endsInnings ? { gameNo, innings: scripted.innings } : null,
      gameEnded,
    };
  }, clockPool);
}

/** The scoreboard that rides along with the ball. */
function scoreOf(scripted: ScriptedBall, totals: Totals, script: GameScript, target: number | null): Score {
  const battingCode = scripted.innings === 1 ? script.teamA.code : script.teamB.code;
  return {
    batting: battingCode,
    runs: totals.total_runs,
    wickets: totals.total_wickets,
    overs: `${Math.floor(totals.total_legal / 6)}.${totals.total_legal % 6}`,
    runRate: runRate(totals.total_runs, totals.total_legal),
    target,
    need: target === null ? null : Math.max(0, target - totals.total_runs),
  };
}

/**
 * After over N of innings I, the over fans may predict.
 * Over 20 of innings 1 is followed by innings 2 over 1; over 20 of innings 2 by the next game.
 * During an over that will end a chase we still offer the next over, because
 * hiding it would leak the result.
 */
export function overAfter(
  gameNo: number,
  innings: number,
  over: number,
  endsInnings: boolean,
): { gameNo: number; innings: number; over: number } {
  if (over < OVERS_PER_INNINGS && !endsInnings) return { gameNo, innings, over: over + 1 };
  if (innings === 1) return { gameNo, innings: 2, over: 1 };
  return { gameNo: gameNo + 1, innings: 1, over: 1 };
}

/** Score every open pick on an over, from the balls that were actually stored. */
async function scoreOver(
  sql: Sql,
  matchId: string,
  gameNo: number,
  innings: number,
  over: number,
): Promise<{ event: OverEvent; picks: number }> {
  const totals = await one<{ runs: number }>(
    `SELECT COALESCE(SUM(runs), 0)::int AS runs FROM balls
     WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND over = $4`,
    [matchId, gameNo, innings, over],
    sql,
  );
  const runs = totals?.runs ?? 0;
  const actual = bucketOf(runs);

  // Points for each of the three buckets, worked out in code and passed in.
  const [low, mid, high] = BUCKETS.map((b) => pointsFor(b, actual));

  const picks = await sql.query(
    `UPDATE predictions
     SET status = 'scored',
         points = CASE bucket WHEN '0-5' THEN $5::smallint WHEN '6-10' THEN $6::smallint ELSE $7::smallint END
     WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND over = $4 AND status = 'open'`,
    [matchId, gameNo, innings, over, low, mid, high],
  );

  await sql.query(
    `UPDATE overs SET ended = true
     WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND over = $4`,
    [matchId, gameNo, innings, over],
  );

  const revealed = await one<{ seal: string; salt: string; codes: string }>(
    'SELECT seal, salt, codes FROM overs WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND over = $4',
    [matchId, gameNo, innings, over],
    sql,
  );

  return {
    picks: picks.rowCount ?? 0,
    event: {
      event: 'scored',
      gameNo,
      innings,
      over,
      seal: revealed?.seal ?? '',
      runs,
      bucket: actual,
      // Salt and codes are revealed only now that the over has ended.
      salt: revealed?.salt,
      codes: revealed?.codes,
    },
  };
}

/** Picks for overs that will never be bowled are void, not scored. */
async function voidUnbowledOvers(
  sql: Sql,
  matchId: string,
  gameNo: number,
  innings: number,
  lastOverBowled: number,
): Promise<OverEvent[]> {
  await sql.query(
    `UPDATE predictions SET status = 'void', points = 0
     WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND over > $4 AND status = 'open'`,
    [matchId, gameNo, innings, lastOverBowled],
  );

  const rows = await sql.query<{ over: number; seal: string; salt: string; codes: string }>(
    `UPDATE overs SET ended = true
     WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND over > $4 AND ended = false
     RETURNING over, seal, salt, codes`,
    [matchId, gameNo, innings, lastOverBowled],
  );

  return rows.rows.map((r) => ({
    event: 'void' as const,
    gameNo,
    innings,
    over: r.over,
    seal: r.seal,
    salt: r.salt,
    codes: r.codes,
  }));
}

async function overEvent(
  sql: Sql,
  event: OverEvent['event'],
  matchId: string,
  gameNo: number,
  innings: number,
  over: number,
): Promise<OverEvent> {
  const row = await one<{ seal: string }>(
    'SELECT seal FROM overs WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND over = $4',
    [matchId, gameNo, innings, over],
    sql,
  );
  return { event, gameNo, innings, over, seal: row?.seal ?? '' };
}
