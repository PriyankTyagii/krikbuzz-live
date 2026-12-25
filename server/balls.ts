// Reading balls back out of Postgres, and turning a row into the Ball the socket sends.
//
// One mapping, used by the feed, the /balls endpoint and every review, so there is no
// second opinion about what a stored ball means.
import { runRate } from '#shared/rules.ts';
import type { Ball, ExtraType, ScriptedBall, WicketKind } from '#shared/types.ts';
import { query, type Sql } from './db.ts';

export type BallRow = {
  match_id: string;
  seq: number;
  game_no: number;
  innings: number;
  over: number;
  label: string;
  legal: boolean;
  batter: string;
  non_striker: string;
  bowler: string;
  runs_bat: number;
  extras: number;
  extra_type: ExtraType | null;
  runs: number;
  wicket_kind: WicketKind | null;
  player_out: string | null;
  fielder: string | null;
  shot: string | null;
  zone: string | null;
  length: string | null;
  line: string | null;
  total_runs: number;
  total_wickets: number;
  total_legal: number;
  target: number | null;
  commentary: string;
  commentary_source: 'ai' | 'bank';
  bowled_at: Date;
  batting_code: string | null;
};

const COLUMNS = `
  b.match_id, b.seq, b.game_no, b.innings, b.over, b.label, b.legal,
  b.batter, b.non_striker, b.bowler, b.runs_bat, b.extras, b.extra_type, b.runs,
  b.wicket_kind, b.player_out, b.fielder, b.shot, b.zone, b.length, b.line,
  b.total_runs, b.total_wickets, b.total_legal, b.target,
  b.commentary, b.commentary_source, b.bowled_at,
  CASE WHEN b.innings = 1 THEN g.team_a ELSE g.team_b END AS batting_code
`;

const FROM = 'FROM balls b JOIN games g ON g.match_id = b.match_id AND g.game_no = b.game_no';

export function rowToBall(r: BallRow): Ball {
  return {
    type: 'ball',
    matchId: r.match_id,
    seq: r.seq,
    gameNo: r.game_no,
    innings: r.innings,
    over: r.over,
    label: r.label,
    legal: r.legal,
    batter: r.batter,
    nonStriker: r.non_striker,
    bowler: r.bowler,
    runsBat: r.runs_bat,
    extras: r.extras,
    extraType: r.extra_type,
    runs: r.runs,
    wicket: r.wicket_kind
      ? { kind: r.wicket_kind, playerOut: r.player_out ?? '', fielder: r.fielder }
      : null,
    shot: r.shot,
    zone: r.zone,
    length: r.length,
    line: r.line,
    commentary: r.commentary,
    commentarySource: r.commentary_source,
    score: {
      batting: r.batting_code ?? '',
      runs: r.total_runs,
      wickets: r.total_wickets,
      overs: `${Math.floor(r.total_legal / 6)}.${r.total_legal % 6}`,
      runRate: runRate(r.total_runs, r.total_legal),
      target: r.target,
      need: r.target === null ? null : Math.max(0, r.target - r.total_runs),
    },
    ts: r.bowled_at.getTime(),
  };
}

/** A stored ball read back as the shape shared/rules.ts adds up. */
export function rowToScripted(r: BallRow): ScriptedBall {
  return {
    innings: r.innings,
    over: r.over,
    label: r.label,
    legal: r.legal,
    batter: r.batter,
    nonStriker: r.non_striker,
    bowler: r.bowler,
    runsBat: r.runs_bat,
    extras: r.extras,
    extraType: r.extra_type,
    wicket: r.wicket_kind
      ? { kind: r.wicket_kind, playerOut: r.player_out ?? '', fielder: r.fielder }
      : null,
    shot: r.shot,
    zone: r.zone,
    length: r.length,
    line: r.line,
  };
}

/** Balls after `since`, oldest first. The limit is what stops `since=0` returning a million rows. */
export async function ballsSince(matchId: string, since: number, limit: number, sql?: Sql): Promise<Ball[]> {
  const rows = await query<BallRow>(
    `SELECT ${COLUMNS} ${FROM}
     WHERE b.match_id = $1 AND b.seq > $2
     ORDER BY b.seq ASC
     LIMIT $3`,
    [matchId, since, limit],
    sql,
  );
  return rows.map(rowToBall);
}

/**
 * The newest `limit` balls, oldest first.
 * Used to prime a feed, where we want the END of the match, not the start.
 */
export async function newestBalls(matchId: string, limit: number, sql?: Sql): Promise<Ball[]> {
  const rows = await query<BallRow>(
    `SELECT * FROM (
       SELECT ${COLUMNS} ${FROM}
       WHERE b.match_id = $1
       ORDER BY b.seq DESC
       LIMIT $2
     ) newest ORDER BY seq ASC`,
    [matchId, limit],
    sql,
  );
  return rows.map(rowToBall);
}

export async function lastSeqOf(matchId: string, sql?: Sql): Promise<number> {
  const rows = await query<{ last_seq: number }>(
    'SELECT last_seq FROM matches WHERE id = $1',
    [matchId],
    sql,
  );
  return rows[0]?.last_seq ?? 0;
}

/** Every ball of one innings of one game, oldest first. */
export async function inningsRows(
  matchId: string,
  gameNo: number,
  innings: number,
  upToSeq?: number,
  sql?: Sql,
): Promise<BallRow[]> {
  return query<BallRow>(
    `SELECT ${COLUMNS} ${FROM}
     WHERE b.match_id = $1 AND b.game_no = $2 AND b.innings = $3
       AND ($4::bigint IS NULL OR b.seq <= $4)
     ORDER BY b.seq ASC`,
    [matchId, gameNo, innings, upToSeq ?? null],
    sql,
  );
}

/** Every ball of one over, oldest first. */
export async function overRows(
  matchId: string,
  gameNo: number,
  innings: number,
  over: number,
  sql?: Sql,
): Promise<BallRow[]> {
  return query<BallRow>(
    `SELECT ${COLUMNS} ${FROM}
     WHERE b.match_id = $1 AND b.game_no = $2 AND b.innings = $3 AND b.over = $4
     ORDER BY b.seq ASC`,
    [matchId, gameNo, innings, over],
    sql,
  );
}

/** Where the match is now: the newest ball tells us the game and the innings. */
export async function currentPosition(
  matchId: string,
  sql?: Sql,
): Promise<{ gameNo: number; innings: number; seq: number } | null> {
  const rows = await query<{ game_no: number; innings: number; seq: number }>(
    'SELECT game_no, innings, seq FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1',
    [matchId],
    sql,
  );
  const row = rows[0];
  return row ? { gameNo: row.game_no, innings: row.innings, seq: row.seq } : null;
}
