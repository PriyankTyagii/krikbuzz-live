// Fan chat: the limit, the moderation, and the one review per innings.
//
// The limit has to be exact. Counting in the application let up to ten messages through
// when a fan sent ten at once; taking an advisory lock on the user inside the transaction
// makes it exactly five, every time. Moderation happens OUTSIDE that transaction, so a
// 2.5 second AI call never holds the lock open.
import { Router } from 'express';
import { z } from 'zod';
import { requireAccount } from '../auth.ts';
import { currentPosition } from '../balls.ts';
import { one, query, transaction } from '../db.ts';
import { moderate } from '../ai/moderate.ts';
import { badRequest, notFound, param, tooMany } from './errors.ts';

const Message = z.object({
  text: z.string().trim().min(1, 'Say something first.').max(280, 'Keep it under 280 characters.'),
});

export type ChatDeps = {
  knownMatch(matchId: string): boolean;
  /** Tell every instance a message was posted, so it reaches other phones. */
  announce(matchId: string): void;
};

export function chatRoutes(deps: ChatDeps): Router {
  const routes = Router();

  routes.post('/:id/chat', requireAccount, async (req, res) => {
    const matchId = param(req.params.id);
    if (!deps.knownMatch(matchId)) {
      notFound(res, 'match');
      return;
    }

    const body = Message.safeParse(req.body);
    if (!body.success) {
      badRequest(res, body.error);
      return;
    }

    const at = await currentPosition(matchId);
    const gameNo = at?.gameNo ?? 1;
    const innings = at?.innings ?? 1;

    // The limit is counted BEFORE moderation, so a blocked message still uses one up.
    const stored = await transaction(async (sql) => {
      await sql.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [req.user!.id]);

      const recent = await sql.query<{ sent: number }>(
        `SELECT COUNT(*)::int AS sent FROM chat_messages
         WHERE user_id = $1 AND created_at > clock_timestamp() - interval '10 seconds'`,
        [req.user!.id],
      );
      if ((recent.rows[0]?.sent ?? 0) >= 5) return null;

      const row = await sql.query<{ id: number; created_at: Date }>(
        `INSERT INTO chat_messages (match_id, game_no, innings, user_id, text, status)
         VALUES ($1, $2, $3, $4, $5, 'checking')
         RETURNING id, created_at`,
        [matchId, gameNo, innings, req.user!.id, body.data.text],
      );
      return row.rows[0] ?? null;
    });

    if (!stored) {
      tooMany(res, 'slow_down', 'Five messages every ten seconds. Give it a moment.', 10);
      return;
    }

    // Decided outside the transaction. The row is already stored as `checking`.
    const verdict = await moderate(body.data.text);

    await query(
      `UPDATE chat_messages SET status = $2, reason = $3, checked_by = $4,
         posted_at = CASE WHEN $2 = 'posted' THEN clock_timestamp() END
       WHERE id = $1`,
      [stored.id, verdict.blocked ? 'blocked' : 'posted', verdict.blocked ? verdict.reason : null, verdict.checkedBy],
    );

    if (verdict.blocked) {
      // Nobody else sees it. The fan can ask for one review per innings.
      res.status(422).json({
        error: 'blocked',
        message: `Blocked: ${verdict.reason}. You can ask for a second look.`,
        messageId: stored.id,
        reviewsLeft: await reviewsLeft(matchId, req.user!.id, gameNo, innings),
      });
      return;
    }

    deps.announce(matchId);

    res.status(201).json({
      message: {
        id: stored.id,
        matchId,
        userId: req.user!.id,
        name: req.user!.name,
        text: body.data.text,
        status: 'posted',
        createdAt: stored.created_at.toISOString(),
      },
    });
  });

  /** 50 older messages, for scrolling back. */
  routes.get('/:id/chat', async (req, res) => {
    const matchId = param(req.params.id);
    if (!deps.knownMatch(matchId)) {
      notFound(res, 'match');
      return;
    }

    const before = Number(req.query.before);
    const rows = await query<{ id: number; user_id: string; name: string; text: string; created_at: Date }>(
      `SELECT c.id, c.user_id, u.name, c.text, c.created_at
       FROM chat_messages c JOIN users u ON u.id = c.user_id
       WHERE c.match_id = $1 AND c.status = 'posted'
         AND ($2::bigint IS NULL OR c.id < $2)
       ORDER BY c.id DESC
       LIMIT 50`,
      [matchId, Number.isInteger(before) && before > 0 ? before : null],
    );

    res.json({
      messages: rows
        .map((r) => ({
          id: r.id,
          userId: r.user_id,
          name: r.name,
          text: r.text,
          status: 'posted' as const,
          createdAt: r.created_at.toISOString(),
        }))
        .reverse(),
    });
  });

  return routes;
}

/** One failed review per innings. A review that overturns the block does not count. */
export async function reviewsLeft(
  matchId: string,
  userId: string,
  gameNo: number,
  innings: number,
): Promise<number> {
  const row = await one<{ used: number }>(
    `SELECT COUNT(*)::int AS used FROM chat_messages
     WHERE match_id = $1 AND user_id = $2 AND game_no = $3 AND innings = $4 AND review = 'stands'`,
    [matchId, userId, gameNo, innings],
  );
  return Math.max(0, 1 - (row?.used ?? 0));
}

/**
 * Messages that became visible in the last few seconds, for the 300 ms chat push.
 * Not "since an id": moderation can finish out of order, so a slow message would have a
 * lower id than one already sent and would never reach the other phones.
 */
export async function chatJustPosted(matchId: string): Promise<
  { id: number; userId: string; name: string; text: string; createdAt: string }[]
> {
  const rows = await query<{ id: number; user_id: string; name: string; text: string; created_at: Date }>(
    `SELECT c.id, c.user_id, u.name, c.text, c.created_at
     FROM chat_messages c JOIN users u ON u.id = c.user_id
     WHERE c.match_id = $1 AND c.status = 'posted'
       AND c.posted_at > clock_timestamp() - interval '10 seconds'
     ORDER BY c.posted_at ASC`,
    [matchId],
  );
  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    name: r.name,
    text: r.text,
    createdAt: r.created_at.toISOString(),
  }));
}
