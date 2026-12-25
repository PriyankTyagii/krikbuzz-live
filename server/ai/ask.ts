// "Ask the match": the model picks WHICH statistic to look up, and code does the maths.
//
// The model sees the question and the 22 player names. It never sees a score, so it has
// no number to repeat and none to invent. It returns an intent and maybe a name; one
// function in shared/stats.ts works out the answer from the stored balls and fills a
// sentence. Code writes every number in every answer.
import { z } from 'zod';
import { INTENTS, matchPlayer, type Intent, type MatchFacts, type StatAnswer } from '#shared/stats.ts';
import * as stats from '#shared/stats.ts';
import { anyProviderUp, askModel } from './llm.ts';

const Read = z.object({
  intents: z.array(z.enum(INTENTS)).min(1).max(2),
  player: z.union([z.string(), z.null()]),
  team: z.union([z.string(), z.null()]),
  over: z.union([z.number().int(), z.null()]),
});

export type QuestionRead = z.infer<typeof Read>;

const READ_SCHEMA = {
  type: 'object',
  properties: {
    intents: {
      type: 'array',
      items: { type: 'string', enum: [...INTENTS] },
      minItems: 1,
      maxItems: 2,
    },
    player: { type: ['string', 'null'] },
    team: { type: ['string', 'null'] },
    over: { type: ['integer', 'null'] },
  },
  required: ['intents', 'player', 'team', 'over'],
  additionalProperties: false,
};

function systemPrompt(players: readonly string[]): string {
  return `You read a cricket fan's question and decide which statistic would answer it.

You do NOT answer the question. You do not know any score, and you must never guess one.
You only choose from this list of intents:
${INTENTS.join(', ')}

The only players in this match are:
${players.join(', ')}

Rules:
- The question may be in English, Hindi or Hinglish. Read all three.
- If the question names a player, copy that name into "player" exactly as the fan wrote it.
  Do not correct it and do not map it to the list yourself.
- If the question is about a player who is NOT in the list above, still copy the name. Code
  will decide that it is not in this match.
- Use "cannot_answer" for anything the stored balls cannot answer: real players, other
  matches, opinions, the weather, who will win, or anything off the cricket.
- Return at most two intents, most relevant first.

Return JSON: {"intents":["..."],"player":null,"team":null,"over":null}`;
}

/** Questions that must be answerable with no AI at all, matched on keywords. */
const KEYWORDS: readonly (readonly [RegExp, Intent])[] = [
  [/\b(top|highest|most runs|best) ?(scorer|batter|batsman)|sabse zyada run/i, 'top_scorer'],
  [/\b(most|top|best) ?wicket|wicket ?taker|sabse zyada wicket/i, 'top_wicket_taker'],
  [/\brequired (run )?rate|need per over|kitna chahiye|asking rate/i, 'required_rate'],
  [/\brun rate|runrate|scoring rate/i, 'run_rate'],
  [/\btarget|chase|chasing|kitna target/i, 'target'],
  [/\bpartnership|saajhedari/i, 'partnership'],
  [/\blast wicket|who got out|kaun out/i, 'last_wicket'],
  [/\bfall of wickets|all wickets/i, 'fall_of_wickets'],
  [/\bbest over|biggest over/i, 'best_over'],
  [/\bboundar|fours? and sixes?|chauke|chhakke/i, 'boundaries'],
  [/\bextras?|wides?|no.?balls?/i, 'extras'],
  [/\bwho is batting|at the crease|kaun khel/i, 'who_is_batting'],
  [/\blast result|previous game|pichla match/i, 'last_result'],
  [/\bscore|kitna hua|what.s the score/i, 'score'],
];

function readByKeyword(question: string): QuestionRead {
  for (const [pattern, intent] of KEYWORDS) {
    if (pattern.test(question)) return { intents: [intent], player: null, team: null, over: null };
  }
  const over = question.match(/\bover\s*(\d{1,2})\b/i);
  if (over) return { intents: ['over_runs'], player: null, team: null, over: Number(over[1]) };
  return { intents: ['cannot_answer'], player: null, team: null, over: null };
}

export type AskOutcome = StatAnswer & {
  intent: Intent;
  read: QuestionRead;
  /** True when no model was involved, so the answer came from keywords. */
  byKeyword: boolean;
};

/**
 * Answer a question from the stored balls.
 * With no AI available, keywords cover the common questions; anything else says Ask is resting.
 */
export async function answerQuestion(question: string, facts: MatchFacts, players: readonly string[]): Promise<AskOutcome> {
  let byKeyword = false;
  let read: QuestionRead | null = null;

  if (anyProviderUp()) {
    read = await askModel({
      purpose: 'ask',
      system: systemPrompt(players),
      user: question,
      schema: Read,
      jsonSchema: READ_SCHEMA,
      timeoutMs: 6000,
    });
  }

  if (!read) {
    read = readByKeyword(question);
    byKeyword = true;
    if (read.intents[0] === 'cannot_answer' && !anyProviderUp()) {
      return {
        ...stats.cannotAnswer(),
        answer: 'Ask is resting. The scorecard has the numbers.',
        intent: 'cannot_answer',
        read,
        byKeyword,
      };
    }
  }

  const intent = read.intents[0]!;
  const answer = runIntent(intent, read, facts, players);
  return { ...answer, intent, read, byKeyword };
}

/** One switch, one call into shared/stats.ts. Nothing here writes a number. */
export function runIntent(
  intent: Intent,
  read: QuestionRead,
  facts: MatchFacts,
  players: readonly string[],
): StatAnswer {
  switch (intent) {
    case 'score':
      return stats.score(facts);
    case 'run_rate':
      return stats.currentRunRate(facts);
    case 'required_rate':
      return stats.chaseRate(facts);
    case 'target':
      return stats.target(facts);
    case 'top_scorer':
      return stats.topScorer(facts);
    case 'top_wicket_taker':
      return stats.topWicketTaker(facts);
    case 'partnership':
      return stats.partnership(facts);
    case 'last_wicket':
      return stats.lastWicket(facts);
    case 'fall_of_wickets':
      return stats.fallOfWickets(facts);
    case 'best_over':
      return stats.bestOver(facts);
    case 'boundaries':
      return stats.boundaries(facts);
    case 'extras':
      return stats.extras(facts);
    case 'who_is_batting':
      return stats.whoIsBatting(facts);
    case 'last_result':
      return stats.lastResult(facts);

    case 'batter':
    case 'bowler': {
      // The name has to belong to one of the 22, or the question is refused.
      // This is also how "How many runs did Virat Kohli score?" gets refused.
      const named = read.player ? matchPlayer(read.player, players) : null;
      if (!named) {
        return {
          answer: read.player
            ? `${read.player} is not playing in this match. I can only answer about these 22 players.`
            : 'Which player did you mean?',
          value: null,
          used: [],
          refused: true,
        };
      }
      return intent === 'batter' ? stats.batter(facts, named) : stats.bowler(facts, named);
    }

    case 'over_runs': {
      if (read.over === null) return stats.cannotAnswer();
      return stats.overRuns(facts, read.over);
    }

    case 'cannot_answer':
      return stats.cannotAnswer();
  }
}

const RawAnswer = z.object({ answer: z.string(), value: z.union([z.number(), z.null()]) });

const RAW_SCHEMA = {
  type: 'object',
  properties: { answer: { type: 'string' }, value: { type: ['number', 'null'] } },
  required: ['answer', 'value'],
  additionalProperties: false,
};

/**
 * "Let the AI add it up": the model is handed the balls and does the arithmetic itself.
 * The answer is marked unchecked, and the Third Umpire checks it afterwards. It is
 * often right and sometimes wrong, and showing that honestly is the whole point.
 */
export async function rawAnswer(
  question: string,
  balls: readonly { label: string; batter: string; bowler: string; runsBat: number; extras: number; wicket: string | null }[],
): Promise<{ answer: string; value: number | null } | null> {
  return askModel({
    purpose: 'ask_raw',
    system:
      'You are given every delivery of a cricket innings as JSON. Answer the fan\'s question by ' +
      'working it out from those deliveries yourself. Give a short sentence and, if the answer is a ' +
      'number, repeat it in "value". Do not say you cannot count.',
    user: `Question: ${question}\n\nDeliveries:\n${JSON.stringify(balls)}`,
    schema: RawAnswer,
    jsonSchema: RAW_SCHEMA,
    timeoutMs: 12_000,
  });
}
