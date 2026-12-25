// Picks and the leaderboard.
//
// The pick is one statement. Checking the open over and then inserting would let a pick
// in after the over had started -- the prototype leaked 140 late picks that way out of
// 24,407. `FOR SHARE OF m` makes a pick and the over's first ball queue for the same
// match row, so one of them always comes first.
import { Router } from 'express';
import { z } from 'zod';
import { requireFan } from '../auth.ts';
import { one, query } from '../db.ts';
import { badRequest, notFound, param } from './errors.ts';

const Pick = z.object({
  innings: z.coerce.number().int().min(1).max(2),
  over: z.coerce.number().int().min(1).max(20),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

export type PredictionDeps = { knownMatch(matchId: string): boolean };

export function predictionRoutes(deps: PredictionDeps): Router {
  const routes = Router();

  routes.post('/:id/predictions', requireFan, async (req, res) => {
    const matchId = param(req.params.id);
    if (!deps.knownMatch(matchId)) {
      notFound(res, 'match');
      return;
    }

    const body = Pick.safeParse(req.body);
    if (!body.success) {
      badRequest(res, body.error);
      return;
    }

    // Check and insert in one statement. No row back means the over was not open.
    const stored = await one<{ game_no: number; innings: number; over: number; bucket: string; seal: string }>(
      `INSERT INTO predictions (match_id, game_no, innings, over, user_id, bucket)
       SELECT m.id, m.open_game, m.open_innings, m.open_over, $4, $5
       FROM matches m
       WHERE m.id = $1 AND m.open_innings = $2 AND m.open_over = $3
       FOR SHARE OF m
       ON CONFLICT DO NOTHING
       RETURNING game_no, innings, over, bucket,
         (SELECT seal FROM overs o
          WHERE o.match_id = $1 AND o.game_no = predictions.game_no
            AND o.innings = predictions.innings AND o.over = predictions.over) AS seal`,
      [matchId, body.data.innings, body.data.over, req.user!.id, body.data.bucket],
    );

    if (stored) {
      // The seal comes back with the pick, and the browser keeps it. That is what R3 checks.
      res.status(201).json({
        prediction: {
          matchId,
          gameNo: stored.game_no,
          innings: stored.innings,
          over: stored.over,
          bucket: stored.bucket,
          status: 'open',
          points: 0,
          seal: stored.seal,
        },
      });
      return;
    }

    // Read the open over again to say WHY, which is the difference between
    // "you already picked" and "that over has started".
    const open = await one<{ open_innings: number; open_over: number }>(
      'SELECT open_innings, open_over FROM matches WHERE id = $1',
      [matchId],
    );
    if (!open) {
      notFound(res, 'match');
      return;
    }

    const asked = { innings: body.data.innings, over: body.data.over };
    const openNow = { innings: open.open_innings, over: open.open_over };

    if (asked.innings === openNow.innings && asked.over === openNow.over) {
      res.status(409).json({ error: 'already_predicted', message: 'You have already picked this over.' });
      return;
    }

    if (
      asked.innings < openNow.innings ||
      (asked.innings === openNow.innings && asked.over < openNow.over)
    ) {
      res.status(409).json({ error: 'over_locked', message: 'That over has started. Here is the next one.' });
      return;
    }

    res.status(409).json({ error: 'over_not_open', message: 'That over is not open for picks yet.' });
  });

  /** My last 20 picks, each with its result. */
  routes.get('/:id/predictions/me', requireFan, async (req, res) => {
    const rows = await query<{
      game_no: number;
      innings: number;
      over: number;
      bucket: string;
      status: string;
      points: number;
      seal: string | null;
      ended: boolean | null;
      salt: string | null;
      codes: string | null;
    }>(
      `SELECT p.game_no, p.innings, p.over, p.bucket, p.status, p.points,
              o.seal, o.ended,
              CASE WHEN o.ended THEN o.salt END AS salt,
              CASE WHEN o.ended THEN o.codes END AS codes
       FROM predictions p
       LEFT JOIN overs o
         ON o.match_id = p.match_id AND o.game_no = p.game_no
        AND o.innings = p.innings AND o.over = p.over
       WHERE p.match_id = $1 AND p.user_id = $2
       ORDER BY p.game_no DESC, p.innings DESC, p.over DESC
       LIMIT 20`,
      [param(req.params.id), req.user!.id],
    );

    res.json({ predictions: rows });
  });

  /** All time by default, or just this game. Test accounts are left out. */
  routes.get('/:id/leaderboard', async (req, res) => {
    const matchId = param(req.params.id);
    if (!deps.knownMatch(matchId)) {
      notFound(res, 'match');
      return;
    }

    const scope = req.query.scope === 'game' ? 'game' : 'all';
    const match = await one<{ game_no: number }>('SELECT game_no FROM matches WHERE id = $1', [matchId]);

    const rows = await query<{ user_id: string; name: string; points: number; picks: number }>(
      `SELECT p.user_id, u.name,
              COALESCE(SUM(p.points), 0)::int AS points,
              COUNT(*) FILTER (WHERE p.status = 'scored')::int AS picks
       FROM predictions p
       JOIN users u ON u.id = p.user_id
       WHERE p.match_id = $1
         AND u.kind <> 'test'
         AND ($2::int IS NULL OR p.game_no = $2)
       GROUP BY p.user_id, u.name
       HAVING COUNT(*) FILTER (WHERE p.status = 'scored') > 0
       ORDER BY points DESC, picks ASC, u.name ASC
       LIMIT 50`,
      [matchId, scope === 'game' ? (match?.game_no ?? null) : null],
    );

    const leaderboard = rows.map((r, i) => ({
      rank: i + 1,
      userId: r.user_id,
      name: r.name,
      points: r.points,
      picks: r.picks,
    }));

    // My own row always shows, even when it is not in the top 50.
    let me = null;
    if (req.user) {
      const mine = leaderboard.find((r) => r.userId === req.user!.id);
      me = mine ?? (await myRow(matchId, req.user.id, scope === 'game' ? (match?.game_no ?? null) : null));
    }

    res.json({ leaderboard, scope, me });
  });

  return routes;
}

async function myRow(
  matchId: string,
  userId: string,
  gameNo: number | null,
): Promise<{ rank: number | null; userId: string; name: string; points: number; picks: number } | null> {
  const row = await one<{ name: string; points: number; picks: number }>(
    `SELECT u.name, COALESCE(SUM(p.points), 0)::int AS points,
            COUNT(*) FILTER (WHERE p.status = 'scored')::int AS picks
     FROM predictions p JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1 AND p.user_id = $2 AND ($3::int IS NULL OR p.game_no = $3)
     GROUP BY u.name`,
    [matchId, userId, gameNo],
  );
  if (!row) return null;
  return { rank: null, userId, name: row.name, points: row.points, picks: row.picks };
}
