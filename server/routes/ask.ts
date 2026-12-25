// "Ask the match", and the raw model answering alone.
import { Router } from 'express';
import { z } from 'zod';
import { isLegalDelivery } from '#shared/rules.ts';
import type { MatchFacts } from '#shared/stats.ts';
import { currentPosition, inningsRows, rowToScripted, type BallRow } from '../balls.ts';
import { one } from '../db.ts';
import { loadScript } from '../games.ts';
import { LIMITS, take, who } from '../limits.ts';
import { answerQuestion, rawAnswer } from '../ai/ask.ts';
import { badRequest, notFound, param, tooMany } from './errors.ts';

const Question = z.object({
  question: z.string().trim().min(2, 'Ask a question first.').max(300),
});

export type AskDeps = { knownMatch(matchId: string): boolean };

/** Everything a stats function may read, gathered from the stored balls. */
async function gatherFacts(
  matchId: string,
): Promise<{ facts: MatchFacts; rows: BallRow[]; players: string[] } | null> {
  const at = await currentPosition(matchId);
  if (!at) return null;

  const script = await loadScript(matchId, at.gameNo).catch(() => null);
  if (!script) return null;

  const rows = await inningsRows(matchId, at.gameNo, at.innings);
  const firstRows = at.innings === 2 ? await inningsRows(matchId, at.gameNo, 1) : rows;

  const lastGame = await one<{ result: string }>(
    `SELECT result FROM games WHERE match_id = $1 AND result IS NOT NULL
     ORDER BY game_no DESC LIMIT 1`,
    [matchId],
  );

  return {
    rows,
    players: [...script.teamA.players, ...script.teamB.players],
    facts: {
      matchId,
      gameNo: at.gameNo,
      innings: at.innings,
      balls: rows.map(rowToScripted),
      firstInningsBalls: firstRows.map(rowToScripted),
      battingCode: at.innings === 1 ? script.teamA.code : script.teamB.code,
      bowlingCode: at.innings === 1 ? script.teamB.code : script.teamA.code,
      target: at.innings === 2 ? script.target : null,
      lastResult: lastGame?.result ?? null,
    },
  };
}

export function askRoutes(deps: AskDeps): Router {
  const routes = Router();

  routes.post('/:id/ask', async (req, res) => {
    const matchId = param(req.params.id);
    if (!deps.knownMatch(matchId)) {
      notFound(res, 'match');
      return;
    }

    const limit = take(`ask:${who(req.user?.id, req.ip)}`, LIMITS.ask.max, LIMITS.ask.windowMs);
    if (!limit.ok) {
      tooMany(res, 'too_many', 'Ten questions a minute. Give it a moment.', limit.retryAfterSeconds);
      return;
    }

    const body = Question.safeParse(req.body);
    if (!body.success) {
      badRequest(res, body.error);
      return;
    }

    const gathered = await gatherFacts(matchId);
    if (!gathered) {
      res.json({
        answer: 'The first ball is on its way. There is nothing to add up yet.',
        refused: true,
        askId: null,
        asOf: 0,
        seqs: [],
      });
      return;
    }

    const { facts, rows, players } = gathered;
    const out = await answerQuestion(body.data.question, facts, players);

    // `used` is an index into the innings; the fan needs real seq numbers to review it.
    const seqs = out.used.map((i) => rows[i]?.seq).filter((s): s is number => s !== undefined);
    const asOf = rows.length > 0 ? rows[rows.length - 1]!.seq : 0;

    // Saved so the answer can be reviewed after the match has moved on.
    const saved = await one<{ id: string }>(
      `INSERT INTO asks (match_id, game_no, as_of_seq, question, intent, slots, answer, value, raw)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, false)
       RETURNING id`,
      [
        matchId,
        facts.gameNo,
        asOf,
        body.data.question,
        out.intent,
        JSON.stringify({ ...out.read, innings: facts.innings, byKeyword: out.byKeyword }),
        out.answer,
        out.value,
      ],
    );

    res.json({
      answer: out.answer,
      refused: out.refused,
      askId: saved?.id ?? null,
      asOf,
      seqs,
    });
  });

  /** The AI adds up the balls alone. The answer is marked unchecked. */
  routes.post('/:id/ask/raw', async (req, res) => {
    const matchId = param(req.params.id);
    if (!deps.knownMatch(matchId)) {
      notFound(res, 'match');
      return;
    }

    const limit = take(`askraw:${who(req.user?.id, req.ip)}`, LIMITS.askRaw.max, LIMITS.askRaw.windowMs);
    if (!limit.ok) {
      tooMany(res, 'too_many', 'Three of these a minute. The checked answer has no such limit.', limit.retryAfterSeconds);
      return;
    }

    const body = Question.safeParse(req.body);
    if (!body.success) {
      badRequest(res, body.error);
      return;
    }

    const gathered = await gatherFacts(matchId);
    if (!gathered) {
      notFound(res, 'innings');
      return;
    }

    const { facts, rows } = gathered;
    const asOf = rows.length > 0 ? rows[rows.length - 1]!.seq : 0;

    const forModel = facts.balls.map((b) => ({
      label: b.label,
      batter: b.batter,
      bowler: b.bowler,
      runsBat: b.runsBat,
      extras: b.extras,
      wicket: b.wicket?.kind ?? null,
    }));

    const out = await rawAnswer(body.data.question, forModel);
    if (!out) {
      res.json({
        answer: 'The model could not be reached, so there is nothing to check.',
        refused: true,
        unchecked: true,
        askId: null,
        asOf,
        seqs: [],
      });
      return;
    }

    const saved = await one<{ id: string }>(
      `INSERT INTO asks (match_id, game_no, as_of_seq, question, intent, slots, answer, value, raw)
       VALUES ($1, $2, $3, $4, 'raw', '{}', $5, $6, true)
       RETURNING id`,
      [matchId, facts.gameNo, asOf, body.data.question, out.answer, out.value],
    );

    res.json({
      answer: out.answer,
      value: out.value,
      refused: false,
      // The fan is told plainly that nobody has checked this yet.
      unchecked: true,
      askId: saved?.id ?? null,
      asOf,
      seqs: [],
    });
  });

  /** The four suggested questions on the Ask screen. */
  routes.get('/:id/ask/suggestions', async (req, res) => {
    const matchId = param(req.params.id);
    const at = await currentPosition(matchId);
    const chasing = at?.innings === 2;

    res.json({
      suggestions: chasing
        ? ['Who is the top scorer?', 'What is the required rate?', 'How many boundaries?', 'Who took the last wicket?']
        : ['Who is the top scorer?', 'What is the run rate?', 'Which was the best over?', 'How many extras?'],
    });
  });

  /** Used by the eval and the self-test: the innings as the browser can add it up too. */
  routes.get('/:id/ask/balls', async (req, res) => {
    const matchId = param(req.params.id);
    const at = await currentPosition(matchId);
    if (!at) {
      notFound(res, 'innings');
      return;
    }
    const rows = await inningsRows(matchId, at.gameNo, at.innings);
    res.json({
      gameNo: at.gameNo,
      innings: at.innings,
      legalBalls: rows.filter((r) => isLegalDelivery(r.extra_type)).length,
      balls: rows.map((r) => ({
        seq: r.seq,
        label: r.label,
        batter: r.batter,
        bowler: r.bowler,
        runsBat: r.runs_bat,
        extras: r.extras,
        extraType: r.extra_type,
        wicket: r.wicket_kind,
      })),
    });
  });

  return routes;
}

/** Re-read a saved ask, for a review. */
export async function savedAsk(askId: string): Promise<{
  id: string;
  match_id: string;
  game_no: number;
  as_of_seq: number;
  question: string;
  intent: string;
  slots: Record<string, unknown>;
  answer: string;
  value: number | null;
  raw: boolean;
} | undefined> {
  return one('SELECT * FROM asks WHERE id = $1', [askId]);
}
