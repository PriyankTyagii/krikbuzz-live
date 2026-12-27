// "Ask the match": the model picks WHICH statistic to look up, and code does the maths.
//
// The model sees the question and the 22 player names. It never sees a score, so it has
// no number to repeat and none to invent. It returns an intent and maybe a name; one
// function in shared/stats.ts works out the answer from the stored balls and fills a
// sentence. Code writes every number in every answer.
import { z } from 'zod';
import { INTENTS, matchPlayer, type Intent, type MatchFacts, type StatAnswer } from '#shared/stats.ts';
import * as stats from '#shared/stats.ts';
import { TEAMS } from '#shared/teams.ts';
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
- A question about one named player is "batter" (runs, balls, boundaries) or "bowler" (wickets,
  economy). Never use "top_scorer" or "top_wicket_taker" when a player is named.
- Use "cannot_answer" for anything the stored balls cannot answer: real players, other
  matches, opinions, the weather, who will win, or anything off the cricket.
- Return at most two intents, most relevant first.

Return JSON: {"intents":["..."],"player":null,"team":null,"over":null}`;
}

/** Questions that must be answerable with no AI at all, matched on keywords. */
const KEYWORDS: readonly (readonly [RegExp, Intent])[] = [
  [/\b(top|highest|best) ?(scorer|batter|batsman)|\bmost runs|sabse zyada run/i, 'top_scorer'],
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
  [/\bscore\b|kitna hua|how many (wickets|runs)|kitne (wicket|run)/i, 'score'],
];

/**
 * Every word the keyword reader understands. A question with any other word in it is
 * refused, because that word may be a real player, a past match or another sport, and
 * answering it with this match's score would be inventing a statistic.
 */
const KNOWN_WORDS = new Set(
  (
    'a an and any are at be been by can come could did do does for from game get give go going gone got had has have ' +
    'he her him his how i in innings is it its last latest long many match me more most much my need needed now of off ' +
    'on or our out over overs per please previous she show so far still tell than that the their them there these they ' +
    'this those to today up us was we were what whats when which who whos why will with you current currently live next ' +
    'one two both each total average all ball balls bat bats batted batsman batsmen batter batters batting best big ' +
    'biggest boundaries boundary bowl bowled bowler bowlers bowling bye byes chase chased chasing crease cricket ' +
    'dismissed economy ended extra extras face faced fall fallen fell figures first four fours high higher highest hit ' +
    'made no noball noballs not partnership rate rates required asking result run runrate runs score scored scorer ' +
    'scorers scores scoring scorecard second single singles six sixes striker non target take taken taker took top ' +
    'wicket wickets wide wides win won winning lost left remaining went ' +
    'abhi aur bata batao chahiye chakka chakke chauka chauke chhakka chhakke gaya gaye gira gire hai hain ho hua hue ' +
    'ka kab kaun ki kisne kitna kitne kitni ko khel khela liya liye maare mein ne pichla raha rahe rahi run saajhedari ' +
    'sabse se tak wala zyada'
  ).split(' '),
);

for (const team of TEAMS) {
  for (const word of `${team.code} ${team.name}`.toLowerCase().split(' ')) KNOWN_WORDS.add(word);
}

const wordsOf = (text: string): string[] =>
  text.toLowerCase().replace(/['\u2019]/g, '').match(/[\p{L}\p{M}]+|\d+/gu) ?? [];

/** Predictions are not statistics, even when every word is familiar. */
const FUTURE = /\bwho (will|is going to|can) win\b|\bwill\b.*\bwin\b|\bkaun jeet/i;

/** True when the question is only about things the stored balls could hold. */
function understood(question: string, players: readonly string[]): boolean {
  if (FUTURE.test(question)) return false;
  const names = new Set(players.flatMap((p) => p.toLowerCase().split(' ')));
  return wordsOf(question).every(
    (w) => KNOWN_WORDS.has(w) || names.has(w) || (/^\d+$/.test(w) && Number(w) <= 20),
  );
}

export function readByKeyword(question: string, players: readonly string[] = []): QuestionRead {
  const none: QuestionRead = { intents: ['cannot_answer'], player: null, team: null, over: null };
  if (!understood(question, players)) return none;

  // A named player beats every keyword: "how many runs did Rathore score" is about Rathore.
  const asked = new Set(wordsOf(question));
  const named = players.filter((p) => p.toLowerCase().split(' ').some((part) => asked.has(part)));
  if (named.length > 0) {
    const full = named.filter((p) => p.toLowerCase().split(' ').every((part) => asked.has(part)));
    const player = full.length === 1 ? full[0]! : named.length === 1 ? named[0]! : null;
    const bowling = /\b(wickets?|bowl\w*|economy|figures|concede\w*)\b/i.test(question);
    return { intents: [bowling ? 'bowler' : 'batter'], player, team: null, over: null };
  }

  // A numbered over beats the general keywords too.
  const numbered = question.match(/\bover\s*(\d{1,2})\b/i);
  if (numbered) return { intents: ['over_runs'], player: null, team: null, over: Number(numbered[1]) };

  for (const [pattern, intent] of KEYWORDS) {
    if (pattern.test(question)) return { intents: [intent], player: null, team: null, over: null };
  }
  return none;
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
    read = readByKeyword(question, players);
    byKeyword = true;
    // Only say "resting" when an AI might have helped. Anything out of scope gets the plain refusal.
    if (read.intents[0] === 'cannot_answer' && !anyProviderUp() && understood(question, players)) {
      return {
        ...stats.cannotAnswer(),
        answer: 'I can’t answer that right now. The scorecard has all the numbers.',
        intent: 'cannot_answer',
        read,
        byKeyword,
      };
    }
  }

  const intent = intentFor(read, players);
  const answer = runIntent(intent, read, facts, players);
  return { ...answer, intent, read, byKeyword };
}

/**
 * The model sometimes copies a name but picks a match-wide statistic, such as "top_scorer"
 * for "how many runs did Virat Kohli score?". The name decides: it goes to a player intent,
 * where anyone outside the 22 is refused. This is code, so no wording can talk its way past.
 */
export function intentFor(read: QuestionRead, players: readonly string[]): Intent {
  const intent = read.intents[0]!;
  const name = read.player?.trim().toLowerCase();
  if (!name || intent === 'batter' || intent === 'bowler' || intent === 'cannot_answer') return intent;
  if (TEAMS.some((t) => t.name.toLowerCase() === name || t.code.toLowerCase() === name)) return intent;

  if (intent === 'top_wicket_taker') return 'bowler';
  if (intent === 'top_scorer' || !matchPlayer(name, players)) return 'batter';
  return intent;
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
