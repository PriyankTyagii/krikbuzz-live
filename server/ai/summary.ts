// G2: an innings summary with three highlights.
//
// Code picks the facts, the AI only words them. If no AI answers, the facts are written
// out plainly, which is why this still appears within ten seconds either way.
import { z } from 'zod';
import { buildScorecard, tally } from '#shared/rules.ts';
import { count } from '#shared/stats.ts';
import type { ScriptedBall } from '#shared/types.ts';
import { query } from '../db.ts';
import { checkLine } from './guard.ts';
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
      'Return JSON: {"summary":"..."}',
    user: plain,
    schema: Worded,
    jsonSchema: WORDED_SCHEMA,
    timeoutMs: 8000,
  });

  // Checked against the same facts, so a reworded summary cannot smuggle a number in.
  const names = [...new Set(balls.flatMap((b) => [b.batter, b.nonStriker, b.bowler]))];
  const allowed = {
    runs: counted.runs,
    runsBat: counted.runs,
    extras: counted.extras.total,
    over: Math.floor(counted.legalBalls / 6),
    label: `${Math.floor(counted.legalBalls / 6)}.${counted.legalBalls % 6}`,
    names,
  };

  let summary = plain;
  let source: 'ai' | 'facts' = 'facts';

  if (reply) {
    // The guard is strict about numbers, so a summary is only accepted when every number
    // in it also appears in the plain version.
    const numbersInPlain = new Set((plain.match(/\d+/g) ?? []).map(Number));
    const numbersInReply = (reply.summary.match(/\d+/g) ?? []).map(Number);
    const noInvention = numbersInReply.every((n) => numbersInPlain.has(n));
    const namesOk = checkLine(reply.summary.replace(/\d+/g, '1'), { ...allowed, runs: 1, runsBat: 1, extras: 1 }).ok;

    if (noInvention && namesOk && reply.summary.length > 40) {
      summary = reply.summary;
      source = 'ai';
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
