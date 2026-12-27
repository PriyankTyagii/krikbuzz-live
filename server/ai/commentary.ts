// One line for every ball, and the feed never waits for it.
//
// One call per ball would need 34,560 calls a day, far above any free limit. So the AI
// writes ahead: while at least one fan is watching, the leader keeps lines ready for the
// next eight overs with one call for all eight. When a ball is bowled, its written line is
// used if there is one; otherwise a bank line is used. Either way a ball never waits.
import { z } from 'zod';
import type { GameScript, ScriptedBall } from '#shared/types.ts';
import { query } from '../db.ts';
import { checkLine, factsOf, fallbackKey, fillPlaceholders, shortName, situationKey } from './guard.ts';
import { askModel } from './llm.ts';
import bank from './bank.json' with { type: 'json' };

// bank.json carries a `_comment` key explaining itself, which JSON has no other place for.
// Keep only the entries that are actually lists of lines.
const BANK: Record<string, string[]> = Object.fromEntries(
  Object.entries(bank as Record<string, unknown>).filter(
    (entry): entry is [string, string[]] => Array.isArray(entry[1]),
  ),
);

/** A bank line not seen in the last 30 balls, so the feed does not read as a loop. */
const RECENT_LIMIT = 30;
const recentLines: string[] = [];

export type Commentary = { text: string; source: 'ai' | 'bank' };

function rememberLine(line: string): void {
  recentLines.push(line);
  if (recentLines.length > RECENT_LIMIT) recentLines.shift();
}

/** A bank line for a ball, avoiding anything used in the last 30 balls. */
export function bankLine(ball: ScriptedBall): string {
  const options = BANK[situationKey(ball)] ?? BANK[fallbackKey(ball)] ?? [];
  if (options.length === 0) return `${shortName(ball.bowler)} to ${shortName(ball.batter)}.`;

  const filled = options.map((template) => fillPlaceholders(template, ball));
  const fresh = filled.filter((line) => !recentLines.includes(line));
  const pool = fresh.length > 0 ? fresh : filled;

  // Pick by the ball's own label, so two instances choose the same line for the same ball.
  const index = hash(`${ball.innings}:${ball.label}:${ball.batter}`) % pool.length;
  const line = pool[index]!;
  rememberLine(line);
  return line;
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}

/**
 * The line for a ball about to be stored: the written one if it exists and passes guard,
 * otherwise the bank. Called inside the bowl transaction, so it never waits on the network.
 */
export async function commentaryFor(
  script: GameScript,
  ballIndex: number,
  ball: ScriptedBall,
  matchId: string,
  gameNo: number,
): Promise<Commentary> {
  const written = await query<{ line: string }>(
    'SELECT line FROM ai_lines WHERE match_id = $1 AND game_no = $2 AND ball_index = $3',
    [matchId, gameNo, ballIndex],
  );

  const line = written[0]?.line;
  if (line) {
    // The guard runs again here, not only when the line was written: a line that
    // slipped through earlier must never reach a fan.
    const verdict = checkLine(line, factsOf(ball));
    if (verdict.ok) {
      rememberLine(line);
      return { text: line, source: 'ai' };
    }
    console.warn(`[commentary] rejected a written line: ${verdict.reason}`);
  }

  void script;
  return { text: bankLine(ball), source: 'bank' };
}

const WrittenLines = z.object({
  lines: z.array(z.object({ index: z.number().int(), line: z.string() })),
});

const WRITER_SCHEMA = {
  type: 'object',
  properties: {
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          line: { type: 'string' },
        },
        required: ['index', 'line'],
        additionalProperties: false,
      },
    },
  },
  required: ['lines'],
  additionalProperties: false,
};

const SYSTEM = `You write one line of cricket commentary for each delivery you are given.

Rules you must not break:
- Describe only what the delivery's own facts say. You are never told the score, and you must never guess it.
- Never write a number that is not in that delivery's facts, in digits or in words.
- Never name anyone except the players named in that delivery.
- One sentence or two, under 25 words, in the voice of a TV commentator.
- Plain English. No emoji, no hashtags, no questions to the viewer.

Return JSON: {"lines":[{"index":<the index given>,"line":"<your line>"}]}`;

/** Top up only once fewer than this many overs are ready. */
const LOW_OVERS = 2;

/** True when the overs coming up already have lines, so no call is needed yet. */
export function stillReady(
  upcoming: readonly { index: number; ball: { innings: number; over: number } }[],
  known: ReadonlySet<number>,
): boolean {
  const last = upcoming.at(-1);
  if (!last) return true;
  // The guard drops a line now and then, so one line in the furthest over is proof enough
  // that it was written. Asking again for every dropped line would spend the day's calls.
  return upcoming.some(
    (s) => s.ball.innings === last.ball.innings && s.ball.over === last.ball.over && known.has(s.index),
  );
}

/**
 * Write lines for the next eight overs in one call, and not again until two are left.
 * That is about 40 calls an hour. Only runs while a fan is watching, and may use 60% of
 * the day's Gemini budget.
 */
export async function writeAhead(
  matchId: string,
  gameNo: number,
  script: GameScript,
  fromBallIndex: number,
  overs = 8,
): Promise<number> {
  const slice = ballsForNextOvers(script, fromBallIndex, overs);
  if (slice.length === 0) return 0;

  // Skip any ball that already has a line, so a restart does not pay twice.
  const have = await query<{ ball_index: number }>(
    'SELECT ball_index FROM ai_lines WHERE match_id = $1 AND game_no = $2 AND ball_index = ANY($3::int[])',
    [matchId, gameNo, slice.map((s) => s.index)],
  );
  const known = new Set(have.map((r) => r.ball_index));
  if (stillReady(ballsForNextOvers(script, fromBallIndex, LOW_OVERS), known)) return 0;
  const wanted = slice.filter((s) => !known.has(s.index));
  if (wanted.length === 0) return 0;

  // Ball facts only. No score, and no user names, emails or tokens, ever.
  const user = JSON.stringify(
    wanted.map((s) => ({
      index: s.index,
      batter: shortName(s.ball.batter),
      bowler: shortName(s.ball.bowler),
      fielder: s.ball.wicket?.fielder ? shortName(s.ball.wicket.fielder) : null,
      runsOffBat: s.ball.runsBat,
      extras: s.ball.extras,
      extraType: s.ball.extraType,
      wicket: s.ball.wicket?.kind ?? null,
      shot: s.ball.shot,
      zone: s.ball.zone,
      length: s.ball.length,
      line: s.ball.line,
    })),
  );

  const reply = await askModel({
    purpose: 'commentary',
    system: SYSTEM,
    user,
    schema: WrittenLines,
    jsonSchema: WRITER_SCHEMA,
    timeoutMs: 30_000,
    budgetShare: 0.6,
  });
  if (!reply) return 0;

  let kept = 0;
  for (const written of reply.lines) {
    const match = wanted.find((s) => s.index === written.index);
    if (!match) continue;

    // Every line is checked before it is stored, and again before it is sent.
    const verdict = checkLine(written.line, factsOf(match.ball));
    if (!verdict.ok) continue;

    await query(
      `INSERT INTO ai_lines (match_id, game_no, ball_index, line) VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [matchId, gameNo, written.index, written.line],
    );
    kept += 1;
  }

  return kept;
}

/** The balls of the next `overs` overs, with their index in the script. */
function ballsForNextOvers(
  script: GameScript,
  fromBallIndex: number,
  overs: number,
): { index: number; ball: ScriptedBall }[] {
  const out: { index: number; ball: ScriptedBall }[] = [];
  const seen = new Set<string>();

  for (let i = fromBallIndex; i < script.balls.length; i += 1) {
    const ball = script.balls[i]!;
    const key = `${ball.innings}:${ball.over}`;
    if (!seen.has(key)) {
      if (seen.size >= overs) break;
      seen.add(key);
    }
    out.push({ index: i, ball });
  }

  return out;
}

/** Every situation the bank covers, for the eval that checks none is missing. */
export function bankKeys(): string[] {
  return Object.keys(BANK).filter((k) => !k.startsWith('_'));
}
