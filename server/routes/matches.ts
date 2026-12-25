// The match list, the score, the ball history, the scorecard, the sealed overs and simulate.
import { Router } from 'express';
import { z } from 'zod';
import { buildScorecard, tally } from '#shared/rules.ts';
import { NOT_BOWLED } from '#shared/seal.ts';
import { requireAdmin } from '../auth.ts';
import {
  ballsSince,
  currentPosition,
  inningsRows,
  lastSeqOf,
  overRows,
  rowToScripted,
} from '../balls.ts';
import { one, query } from '../db.ts';
import { RECENT_LIMIT } from '../feed.ts';
import { loadScript } from '../games.ts';
import { LIMITS, take } from '../limits.ts';
import { badRequest, notFound, param, tooMany } from './errors.ts';

export type MatchesDeps = {
  /** Bowl one ball on this match, used by simulate. Returns false if nothing was bowled. */
  bowlOne(matchId: string): Promise<boolean>;
  knownMatch(matchId: string): boolean;
};

export function matchRoutes(deps: MatchesDeps): Router {
  const routes = Router();

  routes.get('/', async (_req, res) => {
    const matches = await query<{
      id: string;
      name: string;
      autoplay: boolean;
      last_seq: number;
      game_no: number;
    }>('SELECT id, name, autoplay, last_seq, game_no FROM matches ORDER BY id');

    res.json({
      matches: matches.map((m) => ({
        id: m.id,
        name: m.name,
        autoplay: m.autoplay,
        latestSeq: m.last_seq,
        gameNo: m.game_no,
      })),
    });
  });

  /** Score, this over, the next over with its seal, and the last five results. */
  routes.get('/:id', async (req, res) => {
    const matchId = param(req.params.id);
    const match = await one<{
      id: string;
      name: string;
      last_seq: number;
      game_no: number;
      open_game: number;
      open_innings: number;
      open_over: number;
    }>('SELECT id, name, last_seq, game_no, open_game, open_innings, open_over FROM matches WHERE id = $1', [matchId]);

    if (!match) {
      notFound(res, 'match');
      return;
    }

    const at = await currentPosition(matchId);
    const script = await loadScript(matchId, match.game_no).catch(() => null);

    const innings = at?.innings ?? 1;
    const rows = at ? await inningsRows(matchId, at.gameNo, innings) : [];
    const balls = rows.map(rowToScripted);
    const counted = tally(balls);

    const thisOver = balls.length > 0 ? balls[balls.length - 1]!.over : 1;
    const overBalls = balls.filter((b) => b.over === thisOver);

    // The seal for the over fans may predict now. The salt and codes stay hidden.
    const nextOver = await one<{ seal: string; ended: boolean }>(
      'SELECT seal, ended FROM overs WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND over = $4',
      [matchId, match.open_game, match.open_innings, match.open_over],
    );

    const results = await query<{ game_no: number; result: string }>(
      `SELECT game_no, result FROM games
       WHERE match_id = $1 AND result IS NOT NULL
       ORDER BY game_no DESC LIMIT 5`,
      [matchId],
    );

    const target = innings === 2 && script ? script.target : null;

    res.json({
      match: { id: match.id, name: match.name, gameNo: match.game_no, latestSeq: match.last_seq },
      teams: script ? { a: script.teamA, b: script.teamB } : null,
      score: {
        batting: script ? (innings === 1 ? script.teamA.code : script.teamB.code) : '',
        innings,
        runs: counted.runs,
        wickets: counted.wickets,
        overs: `${Math.floor(counted.legalBalls / 6)}.${counted.legalBalls % 6}`,
        runRate: counted.legalBalls === 0 ? 0 : Math.round((counted.runs / counted.legalBalls) * 600) / 100,
        target,
        need: target === null ? null : Math.max(0, target - counted.runs),
        ballsLeft: 120 - counted.legalBalls,
      },
      thisOver: {
        over: thisOver,
        balls: overBalls.map((b) => ({
          label: b.label,
          runsBat: b.runsBat,
          extras: b.extras,
          extraType: b.extraType,
          wicket: b.wicket,
        })),
      },
      openOver: {
        gameNo: match.open_game,
        innings: match.open_innings,
        over: match.open_over,
        seal: nextOver?.seal ?? null,
      },
      lastResults: results,
    });
  });

  /** Every ball after `since`, from the last 600. An older number starts at the oldest held. */
  routes.get('/:id/balls', async (req, res) => {
    const matchId = param(req.params.id);
    if (!deps.knownMatch(matchId)) {
      notFound(res, 'match');
      return;
    }

    const latestSeq = await lastSeqOf(matchId);
    const asked = Number(req.query.since);
    const since = Number.isInteger(asked) && asked >= 0 ? asked : 0;

    // `since=0` must not return a million rows, so never start further back than 600.
    const floor = Math.max(since, latestSeq - RECENT_LIMIT);
    const balls = await ballsSince(matchId, floor, RECENT_LIMIT);

    res.json({ balls, latestSeq });
  });

  routes.get('/:id/scorecard', async (req, res) => {
    const matchId = param(req.params.id);
    const at = await currentPosition(matchId);
    if (!at) {
      if (!deps.knownMatch(matchId)) notFound(res, 'match');
      else res.json({ innings: [], gameNo: 1 });
      return;
    }

    const script = await loadScript(matchId, at.gameNo).catch(() => null);
    const cards = [];

    for (let innings = 1; innings <= at.innings; innings += 1) {
      const rows = await inningsRows(matchId, at.gameNo, innings);
      if (rows.length === 0) continue;
      // `buildScorecard` returns `batting` and `bowling` as rows, so the team codes
      // need their own names or the spread would overwrite them.
      cards.push({
        innings,
        battingTeam: script ? (innings === 1 ? script.teamA.code : script.teamB.code) : '',
        bowlingTeam: script ? (innings === 1 ? script.teamB.code : script.teamA.code) : '',
        ...buildScorecard(rows.map(rowToScripted)),
      });
    }

    const summaries = await query<{ innings: number; summary: string; highlights: unknown; source: string }>(
      'SELECT innings, summary, highlights, source FROM innings_summaries WHERE match_id = $1 AND game_no = $2',
      [matchId, at.gameNo],
    );

    res.json({ gameNo: at.gameNo, innings: cards, summaries });
  });

  /** The seal. Once the over has ended, also salt, codes, runs and bucket. */
  routes.get('/:id/overs', async (req, res) => {
    const matchId = param(req.params.id);
    const asked = z
      .object({
        gameNo: z.coerce.number().int().positive().optional(),
        innings: z.coerce.number().int().min(1).max(2),
        over: z.coerce.number().int().min(1).max(20),
      })
      .safeParse(req.query);

    if (!asked.success) {
      badRequest(res, asked.error);
      return;
    }

    const match = await one<{ game_no: number }>('SELECT game_no FROM matches WHERE id = $1', [matchId]);
    if (!match) {
      notFound(res, 'match');
      return;
    }

    const gameNo = asked.data.gameNo ?? match.game_no;
    const row = await one<{ seal: string; salt: string; codes: string; ended: boolean }>(
      'SELECT seal, salt, codes, ended FROM overs WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND over = $4',
      [matchId, gameNo, asked.data.innings, asked.data.over],
    );

    if (!row) {
      notFound(res, 'over');
      return;
    }

    // Before the over ends, only the seal. Revealing the salt early would give the game away.
    if (!row.ended) {
      res.json({
        gameNo,
        innings: asked.data.innings,
        over: asked.data.over,
        seal: row.seal,
        ended: false,
      });
      return;
    }

    const rows = await overRows(matchId, gameNo, asked.data.innings, asked.data.over);
    const counted = tally(rows.map(rowToScripted));

    res.json({
      gameNo,
      innings: asked.data.innings,
      over: asked.data.over,
      seal: row.seal,
      ended: true,
      salt: row.salt,
      codes: row.codes,
      runs: row.codes === NOT_BOWLED ? null : counted.runs,
      bucket: row.codes === NOT_BOWLED ? null : bucketFor(counted.runs),
      bowled: row.codes !== NOT_BOWLED,
    });
  });

  /** An admin bowls by hand. Works on any instance, because it calls the same transaction. */
  routes.post('/:id/simulate', requireAdmin, async (req, res) => {
    const matchId = param(req.params.id);
    if (!deps.knownMatch(matchId)) {
      notFound(res, 'match');
      return;
    }

    const asked = z.object({ balls: z.coerce.number().int().min(1).max(6).default(1) }).safeParse(req.body ?? {});
    if (!asked.success) {
      badRequest(res, asked.error);
      return;
    }

    // At most 12 extra balls a minute per match, so publishing the admin login does no harm.
    let bowled = 0;
    for (let i = 0; i < asked.data.balls; i += 1) {
      const limit = take(`simulate:${matchId}`, LIMITS.simulate.max, LIMITS.simulate.windowMs);
      if (!limit.ok) {
        if (bowled === 0) {
          tooMany(res, 'too_many', 'This match has had its 12 extra balls this minute.', limit.retryAfterSeconds);
          return;
        }
        break;
      }
      if (await deps.bowlOne(matchId)) bowled += 1;
    }

    res.json({ bowled, latestSeq: await lastSeqOf(matchId) });
  });

  return routes;
}

function bucketFor(runs: number): string {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}
