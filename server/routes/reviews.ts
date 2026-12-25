// The Third Umpire.
//
// A review of an answer must NOT call shared/stats.ts. The whole point is that two
// separate ways of adding up agree: stats.ts counted it in TypeScript when the answer was
// given, and this file counts it again in SQL. If they disagree, the answer is Overturned
// and the fan is shown the right number.
import { Router } from 'express';
import { z } from 'zod';
import type { Decision } from '#shared/types.ts';
import { requireFan } from '../auth.ts';
import { one, query } from '../db.ts';
import { reviewBlocked } from '../ai/moderate.ts';
import { reviewsLeft } from './chat.ts';
import { badRequest, notFound } from './errors.ts';

export type Check = { label: string; ok: boolean; detail: string; seqs?: number[] };

export type Review = {
  kind: 'answer' | 'reconnect' | 'prediction' | 'chat' | 'app';
  claim: string;
  checks: Check[];
  decision: Decision;
  corrected?: string;
};

const Asked = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('answer'), askId: z.uuid() }),
  z.object({ kind: z.literal('chat'), messageId: z.coerce.number().int().positive() }),
]);

export const reviewRoutes = Router();

reviewRoutes.post('/', async (req, res) => {
  const body = Asked.safeParse(req.body);
  if (!body.success) {
    badRequest(res, body.error);
    return;
  }

  if (body.data.kind === 'answer') {
    const review = await reviewAnswer(body.data.askId);
    if (!review) {
      notFound(res, 'answer');
      return;
    }
    res.json({ review });
    return;
  }

  // A chat review needs to be the fan's own message.
  requireFan(req, res, async () => {
    const review = await reviewChat(body.data.kind === 'chat' ? body.data.messageId : 0, req.user!.id);
    if (!review) {
      notFound(res, 'message');
      return;
    }
    res.json({ review });
  });
});

type AskRow = {
  id: string;
  match_id: string;
  game_no: number;
  as_of_seq: number;
  question: string;
  intent: string;
  slots: { player?: string | null; over?: number | null; innings?: number };
  answer: string;
  value: number | null;
  raw: boolean;
};

/**
 * R1: add the answer up again, in SQL, using only balls up to the moment of the answer.
 * Every query below is grouped and summed by Postgres, not by shared/stats.ts.
 */
async function reviewAnswer(askId: string): Promise<Review | null> {
  const ask = await one<AskRow>('SELECT * FROM asks WHERE id = $1', [askId]);
  if (!ask) return null;

  const innings = ask.slots.innings ?? 1;
  const scope = [ask.match_id, ask.game_no, innings, ask.as_of_seq] as const;

  const checks: Check[] = [];

  // Check one: the answer was given against balls that are still there, unchanged.
  const counted = await one<{ balls: number; runs: number; wickets: number; legal: number }>(
    `SELECT COUNT(*)::int AS balls,
            COALESCE(SUM(runs), 0)::int AS runs,
            COUNT(*) FILTER (WHERE wicket_kind IS NOT NULL)::int AS wickets,
            COUNT(*) FILTER (WHERE legal)::int AS legal
     FROM balls
     WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND seq <= $4`,
    [...scope],
  );

  checks.push({
    label: 'The balls behind this answer are still stored',
    ok: (counted?.balls ?? 0) > 0,
    detail: `${counted?.balls ?? 0} deliveries up to ball ${ask.as_of_seq}, ${counted?.runs ?? 0} runs for ${counted?.wickets ?? 0}.`,
  });

  // Check two: the number itself, worked out again by Postgres.
  const recount = await recountInSql(ask, scope);
  checks.push(recount.check);

  const decision: Decision = checks.every((c) => c.ok) ? 'stands' : 'overturned';

  return {
    kind: 'answer',
    claim: ask.answer,
    checks,
    decision,
    ...(decision === 'overturned' && recount.corrected ? { corrected: recount.corrected } : {}),
  };
}

type Scope = readonly [string, number, number, number];

/** One SQL sum per intent. Deliberately not a call into shared/stats.ts. */
async function recountInSql(
  ask: AskRow,
  scope: Scope,
): Promise<{ check: Check; corrected?: string }> {
  const claimed = ask.value;

  switch (ask.intent) {
    case 'score': {
      const row = await one<{ runs: number; seqs: number[] }>(
        `SELECT COALESCE(SUM(runs), 0)::int AS runs, ARRAY_AGG(seq ORDER BY seq) AS seqs
         FROM balls WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND seq <= $4`,
        [...scope],
      );
      return compare('The total, added up again in SQL', claimed, row?.runs ?? 0, row?.seqs ?? [], 'runs');
    }

    case 'top_scorer': {
      const rows = await query<{ batter: string; runs: number }>(
        `SELECT batter, SUM(runs_bat)::int AS runs
         FROM balls WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND seq <= $4
         GROUP BY batter ORDER BY runs DESC`,
        [...scope],
      );
      const best = rows[0]?.runs ?? 0;
      const names = rows.filter((r) => r.runs === best).map((r) => r.batter);
      const seqs = await seqsForBatters(scope, names);
      return compare(
        'The top score, added up again in SQL',
        claimed,
        best,
        seqs,
        `runs, by ${names.join(' and ')}`,
      );
    }

    case 'top_wicket_taker': {
      const rows = await query<{ bowler: string; wickets: number }>(
        `SELECT bowler, COUNT(*)::int AS wickets
         FROM balls
         WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND seq <= $4
           AND wicket_kind IS NOT NULL AND wicket_kind <> 'run out'
         GROUP BY bowler ORDER BY wickets DESC`,
        [...scope],
      );
      const best = rows[0]?.wickets ?? 0;
      return compare('The wickets, counted again in SQL', claimed, best, [], 'wickets');
    }

    case 'boundaries': {
      const row = await one<{ total: number; seqs: number[] }>(
        `SELECT COUNT(*)::int AS total, ARRAY_AGG(seq ORDER BY seq) AS seqs
         FROM balls
         WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND seq <= $4
           AND runs_bat IN (4, 6)`,
        [...scope],
      );
      return compare('The boundaries, counted again in SQL', claimed, row?.total ?? 0, row?.seqs ?? [], 'boundaries');
    }

    case 'extras': {
      const row = await one<{ total: number }>(
        `SELECT COALESCE(SUM(extras), 0)::int AS total
         FROM balls WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND seq <= $4`,
        [...scope],
      );
      return compare('The extras, added up again in SQL', claimed, row?.total ?? 0, [], 'extras');
    }

    case 'over_runs': {
      const over = ask.slots.over;
      if (over === null || over === undefined) break;
      const row = await one<{ runs: number; seqs: number[] }>(
        `SELECT COALESCE(SUM(runs), 0)::int AS runs, ARRAY_AGG(seq ORDER BY seq) AS seqs
         FROM balls
         WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND seq <= $4 AND over = $5`,
        [...scope, over],
      );
      return compare(`Over ${over}, added up again in SQL`, claimed, row?.runs ?? 0, row?.seqs ?? [], 'runs');
    }

    case 'best_over': {
      const row = await one<{ over: number; runs: number }>(
        `SELECT over, SUM(runs)::int AS runs
         FROM balls WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND seq <= $4
         GROUP BY over ORDER BY runs DESC, over ASC LIMIT 1`,
        [...scope],
      );
      return compare('The best over, found again in SQL', claimed, row?.runs ?? 0, [], `runs, in over ${row?.over ?? 0}`);
    }

    case 'batter': {
      const name = ask.slots.player;
      if (!name) break;
      const row = await one<{ runs: number; seqs: number[] }>(
        `SELECT COALESCE(SUM(runs_bat), 0)::int AS runs, ARRAY_AGG(seq ORDER BY seq) AS seqs
         FROM balls
         WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND seq <= $4 AND batter ILIKE $5`,
        [...scope, `%${lastWord(name)}%`],
      );
      return compare('Their runs, added up again in SQL', claimed, row?.runs ?? 0, row?.seqs ?? [], 'runs');
    }

    default:
      break;
  }

  // An intent with nothing numeric to re-add. The balls check above still applies.
  return {
    check: {
      label: 'Nothing numeric to add up again',
      ok: true,
      detail: 'This answer names players or states, which the balls check above already covers.',
    },
  };
}

function compare(
  label: string,
  claimed: number | null,
  found: number,
  seqs: number[],
  unit: string,
): { check: Check; corrected?: string } {
  if (claimed === null) {
    return {
      check: { label, ok: true, detail: `SQL makes it ${found} ${unit}. The answer named no number to check.`, seqs },
    };
  }

  const ok = Number(claimed) === found;
  return {
    check: {
      label,
      ok,
      detail: ok
        ? `SQL agrees: ${found} ${unit}.`
        : `The answer said ${claimed}. SQL makes it ${found} ${unit}.`,
      seqs,
    },
    ...(ok ? {} : { corrected: `${found} ${unit}` }),
  };
}

async function seqsForBatters(scope: Scope, names: readonly string[]): Promise<number[]> {
  if (names.length === 0) return [];
  const rows = await query<{ seq: number }>(
    `SELECT seq FROM balls
     WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND seq <= $4 AND batter = ANY($5::text[])
     ORDER BY seq`,
    [...scope, names],
  );
  return rows.map((r) => r.seq);
}

function lastWord(name: string): string {
  const parts = name.trim().split(' ');
  return parts[parts.length - 1] ?? name;
}

/**
 * R4: a blocked message gets a second look from the other provider, with cricket context.
 * Overturned posts it. Stands uses up the one review for that innings.
 * No AI available is Umpire's call: still blocked, review kept.
 */
async function reviewChat(messageId: number, userId: string): Promise<Review | null> {
  const message = await one<{
    id: number;
    match_id: string;
    game_no: number;
    innings: number;
    text: string;
    status: string;
    reason: string | null;
    checked_by: string | null;
    review: string | null;
  }>('SELECT * FROM chat_messages WHERE id = $1 AND user_id = $2', [messageId, userId]);

  if (!message) return null;

  if (message.status !== 'blocked') {
    return {
      kind: 'chat',
      claim: message.text,
      checks: [{ label: 'This message was not blocked', ok: true, detail: 'There is nothing to review.' }],
      decision: 'stands',
    };
  }

  if (message.review) {
    return {
      kind: 'chat',
      claim: message.text,
      checks: [
        { label: 'Already reviewed', ok: true, detail: `This message was already reviewed: ${message.review}.` },
      ],
      decision: message.review === 'overturned' ? 'overturned' : 'stands',
    };
  }

  const left = await reviewsLeft(message.match_id, userId, message.game_no, message.innings);
  if (left <= 0) {
    return {
      kind: 'chat',
      claim: message.text,
      checks: [
        {
          label: 'Reviews left this innings',
          ok: false,
          detail: 'You have used your review for this innings. You get another one next innings.',
        },
      ],
      decision: 'stands',
    };
  }

  const second = await reviewBlocked(message.text, message.checked_by ?? 'the word list');

  const checks: Check[] = [
    {
      label: 'The first call',
      ok: false,
      detail: `Blocked by ${message.checked_by ?? 'the word list'}: ${message.reason ?? 'abusive language'}.`,
    },
    {
      label: 'A second look, with cricket in mind',
      ok: second.decision === 'overturned',
      detail: second.detail,
    },
  ];

  if (second.decision === 'overturned') {
    await query("UPDATE chat_messages SET status = 'posted', review = 'overturned' WHERE id = $1", [messageId]);
  } else if (second.decision === 'stands') {
    // Only a failed review is counted against the fan.
    await query("UPDATE chat_messages SET review = 'stands' WHERE id = $1", [messageId]);
  }

  return {
    kind: 'chat',
    claim: message.text,
    checks,
    decision: second.decision,
    ...(second.decision === 'overturned' ? { corrected: 'Posted to the room.' } : {}),
  };
}
