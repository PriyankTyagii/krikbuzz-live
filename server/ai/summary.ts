// G2: an innings summary with three highlights.
//
// Code picks the facts, the AI only words them. If no AI answers, the facts are written
// out plainly, which is why this still appears within ten seconds either way.
import { z } from 'zod';
import { buildScorecard, tally } from '#shared/rules.ts';
import { count } from '#shared/stats.ts';
import type { ScriptedBall } from '#shared/types.ts';
import { query } from '../db.ts';
import { checkSummary, type Figure } from './guard.ts';
import { askModel } from './llm.ts';

export type Highlight = { kind: string; text: string; seqs: number[] };

/** Code picks the three facts worth telling. The AI never chooses these. */
export function pickHighlights(
  balls: readonly ScriptedBall[],
  seqs: readonly number[],
): Highlight[] {
  const card = buildScorecard(balls);
  const out: Highlight[] = [];

  const topBat = [...card.batting].sort((a, b) => b.runs - a.runs)[0];
  if (topBat && topBat.runs > 0) {
    const theirs = balls
      .map((b, i) => (b.batter === topBat.name ? seqs[i] : undefined))
      .filter((s): s is number => s !== undefined);
    out.push({
      kind: 'top_scorer',
      text: `${topBat.name} made ${topBat.runs} from ${topBat.balls} balls with ${count(topBat.fours, 'four')} and ${count(topBat.sixes, 'six')}.`,
      seqs: theirs,
    });
  }

  const topBowl = [...card.bowling].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  if (topBowl && topBowl.wickets > 0) {
    out.push({
      kind: 'top_bowler',
      text: `${topBowl.name} took ${topBowl.wickets} for ${topBowl.runs} from ${topBowl.overs} overs.`,
      seqs: [],
    });
  }

  // The biggest over of the innings.
  const byOver = new Map<number, { runs: number; seqs: number[] }>();
  balls.forEach((b, i) => {
    const held = byOver.get(b.over) ?? { runs: 0, seqs: [] };
    held.runs += b.runsBat + b.extras;
    const seq = seqs[i];
    if (seq !== undefined) held.seqs.push(seq);
    byOver.set(b.over, held);
  });

  let bigOver = 0;
  let bigRuns = -1;
  for (const [over, held] of byOver) {
    if (held.runs > bigRuns) {
      bigRuns = held.runs;
      bigOver = over;
    }
  }
  if (bigOver > 0) {
    out.push({
      kind: 'best_over',
      text: `Over ${bigOver} was the biggest of the innings, going for ${bigRuns}.`,
      seqs: byOver.get(bigOver)?.seqs ?? [],
    });
  }

  return out.slice(0, 3);
}

/** "Aniket Pawar made 73 from 52 balls" gives { name: 'Aniket Pawar', figure: '73 from 52' }. */
export function figuresOf(highlights: readonly Highlight[]): Figure[] {
  return highlights.flatMap((h) => {
    const found = h.text.match(/^(.+?) (?:made|took) (\d+ (?:from|for) \d+)/);
    return found ? [{ name: found[1]!, figure: found[2]! }] : [];
  });
}

const Worded = z.object({ summary: z.string() });
const WORDED_SCHEMA = {
  type: 'object',
  properties: { summary: { type: 'string' } },
  required: ['summary'],
  additionalProperties: false,
};

/** Write and store the summary for an innings that has just ended. */
export async function writeInningsSummary(
  matchId: string,
  gameNo: number,
  innings: number,
  balls: readonly ScriptedBall[],
  seqs: readonly number[],
  battingCode: string,
): Promise<{ summary: string; highlights: Highlight[]; source: 'ai' | 'facts' }> {
  const highlights = pickHighlights(balls, seqs);
  const counted = tally(balls);

  const plain = `${battingCode} finished on ${counted.runs} for ${counted.wickets} from ${Math.floor(
    counted.legalBalls / 6,
  )}.${counted.legalBalls % 6} overs. ${highlights.map((h) => h.text).join(' ')}`;

  // The AI is given the finished sentences and asked only to join them up.
  const reply = await askModel({
    purpose: 'summary',
    system:
      'You are given facts about a completed cricket innings, already written as sentences. ' +
      'Rewrite them as two or three flowing sentences of a TV wrap-up. You must not add any ' +
      'number or name that is not in the facts, and you must not leave out the final score. ' +
      'Copy figures such as "73 from 52 balls", "2 for 25" and "169 for 8" exactly, in digits, ' +
      'and put each player\'s name before their figures. Stay under 60 words. ' +
      'Return JSON: {"summary":"..."}',
    user: plain,
    schema: Worded,
    jsonSchema: WORDED_SCHEMA,
    timeoutMs: 8000,
  });

  let summary = plain;
  let source: 'ai' | 'facts' = 'facts';

  // Checked against the same facts, so a reworded summary cannot smuggle a number in.
  const names = [...new Set(balls.flatMap((b) => [b.batter, b.nonStriker, b.bowler]))];
  const total = `${counted.runs} for ${counted.wickets}`;
  if (reply) {
    const verdict = checkSummary(reply.summary, { plain, names, total, figures: figuresOf(highlights) });
    if (verdict.ok) {
      summary = reply.summary.trim();
      source = 'ai';
    } else {
      console.warn('[summary] kept the plain facts:', verdict.reason);
    }
  }

  await query(
    `INSERT INTO innings_summaries (match_id, game_no, innings, summary, highlights, source)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (match_id, game_no, innings) DO UPDATE
       SET summary = EXCLUDED.summary, highlights = EXCLUDED.highlights, source = EXCLUDED.source`,
    [matchId, gameNo, innings, summary, JSON.stringify(highlights), source],
  );

  return { summary, highlights, source };
}
