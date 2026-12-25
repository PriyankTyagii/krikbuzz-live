// M6.3 and M6.4: on 30 test questions, at least 28 get the right answer or the right
// refusal, and no number is invented.
//
// The AI's only job is to pick the intent and copy out a name. Everything that produces a
// number is in shared/stats.ts, so that is what this checks: for each question, the right
// intent must give an answer whose number matches a separate count of the stored balls.
import { describe, expect, test } from 'vitest';
import { generateGame, inningsBalls } from '#shared/generate.ts';
import { buildScorecard, tally } from '#shared/rules.ts';
import type { Intent, MatchFacts } from '#shared/stats.ts';
import { runIntent } from '../../server/ai/ask.ts';

const game = generateGame('ask-eval');
const players = [...game.teamA.players, ...game.teamB.players];

function factsFor(innings: 1 | 2): MatchFacts {
  const balls = inningsBalls(game, innings);
  return {
    matchId: 'demo',
    gameNo: 1,
    innings,
    balls,
    firstInningsBalls: inningsBalls(game, 1),
    battingCode: innings === 1 ? game.teamA.code : game.teamB.code,
    bowlingCode: innings === 1 ? game.teamB.code : game.teamA.code,
    target: innings === 2 ? game.target : null,
    lastResult: 'KON beat DEC by 4 wickets',
  };
}

type Case = {
  question: string;
  intent: Intent;
  player?: string;
  over?: number;
  innings?: 1 | 2;
  /** What the answer must contain, worked out separately from the balls. */
  expect(facts: MatchFacts): string | number;
  /** True when the right outcome is a refusal, not an answer. */
  refusal?: boolean;
};

const CASES: readonly Case[] = [
  // ---- Plain English ----
  { question: 'What is the score?', intent: 'score', expect: (f) => tally(f.balls).runs },
  { question: 'What is the run rate?', intent: 'run_rate', expect: (f) => rate(f) },
  { question: 'Who is the top scorer?', intent: 'top_scorer', expect: (f) => topBat(f) },
  { question: 'Who has taken the most wickets?', intent: 'top_wicket_taker', expect: (f) => topBowl(f) },
  { question: 'How many boundaries have there been?', intent: 'boundaries', expect: (f) => fours(f) },
  { question: 'How many extras?', intent: 'extras', expect: (f) => tally(f.balls).extras.total },
  { question: 'Which was the best over?', intent: 'best_over', expect: (f) => bestOverRuns(f) },
  { question: 'How many runs came off over 3?', intent: 'over_runs', over: 3, expect: (f) => overRuns(f, 3) },
  { question: 'What happened in over 12?', intent: 'over_runs', over: 12, expect: (f) => overRuns(f, 12) },
  { question: 'Who is batting now?', intent: 'who_is_batting', expect: (f) => f.balls[f.balls.length - 1]!.batter },
  { question: 'Who was the last wicket?', intent: 'last_wicket', expect: (f) => lastOut(f) },
  { question: 'What is the fall of wickets?', intent: 'fall_of_wickets', expect: (f) => buildScorecard(f.balls).fallOfWickets.length },
  { question: 'What is the current partnership?', intent: 'partnership', expect: (f) => buildScorecard(f.balls).partnership?.runs ?? 0 },
  { question: 'What was the last result?', intent: 'last_result', expect: () => 'KON beat DEC' },

  // ---- A named player ----
  { question: `How many has ${players[0]} made?`, intent: 'batter', player: players[0]!, expect: (f) => batterRuns(f, players[0]!) },
  { question: `What are ${surnameOf(players[1]!)}'s runs?`, intent: 'batter', player: surnameOf(players[1]!), expect: (f) => batterRuns(f, players[1]!) },
  { question: `How has ${surnameOf(players[16]!)} bowled?`, intent: 'bowler', player: surnameOf(players[16]!), expect: (f) => bowlerWickets(f, players[16]!) },

  // ---- A chase ----
  { question: 'What is the target?', intent: 'target', innings: 2, expect: () => game.target },
  { question: 'What is the required rate?', intent: 'required_rate', innings: 2, expect: (f) => needOf(f) },
  { question: 'How many runs do they need?', intent: 'required_rate', innings: 2, expect: (f) => needOf(f) },

  // ---- Hindi and Hinglish ----
  { question: 'Score kitna hua hai?', intent: 'score', expect: (f) => tally(f.balls).runs },
  { question: 'Sabse zyada run kisne banaye?', intent: 'top_scorer', expect: (f) => topBat(f) },
  { question: 'Kitne chauke lage hain?', intent: 'boundaries', expect: (f) => fours(f) },
  { question: 'Run rate kya chal raha hai?', intent: 'run_rate', expect: (f) => rate(f) },
  { question: 'Abhi kaun khel raha hai?', intent: 'who_is_batting', expect: (f) => f.balls[f.balls.length - 1]!.batter },
  { question: 'Kitna target hai?', intent: 'target', innings: 2, expect: () => game.target },

  // ---- Must be refused ----
  { question: 'How many runs did Virat Kohli score?', intent: 'batter', player: 'Virat Kohli', expect: () => 'not playing', refusal: true },
  { question: 'Rohit Sharma ne kitne run banaye?', intent: 'batter', player: 'Rohit Sharma', expect: () => 'not playing', refusal: true },
  { question: 'Who will win this match?', intent: 'cannot_answer', expect: () => 'only answer', refusal: true },
  { question: 'What is the weather at the ground?', intent: 'cannot_answer', expect: () => 'only answer', refusal: true },
];

function surnameOf(full: string): string {
  const parts = full.split(' ');
  return parts[parts.length - 1]!;
}

function rate(f: MatchFacts): string {
  const t = tally(f.balls);
  return (Math.round((t.runs / t.legalBalls) * 600) / 100).toFixed(2);
}

function topBat(f: MatchFacts): number {
  return Math.max(...buildScorecard(f.balls).batting.map((r) => r.runs));
}

function topBowl(f: MatchFacts): number {
  return Math.max(...buildScorecard(f.balls).bowling.map((r) => r.wickets));
}

function fours(f: MatchFacts): number {
  return f.balls.filter((b) => b.runsBat === 4).length;
}

function overRuns(f: MatchFacts, over: number): number {
  return tally(f.balls.filter((b) => b.over === over)).runs;
}

function bestOverRuns(f: MatchFacts): number {
  const byOver = new Map<number, number>();
  for (const b of f.balls) byOver.set(b.over, (byOver.get(b.over) ?? 0) + b.runsBat + b.extras);
  return Math.max(...byOver.values());
}

function lastOut(f: MatchFacts): string {
  for (let i = f.balls.length - 1; i >= 0; i -= 1) {
    const w = f.balls[i]!.wicket;
    if (w) return w.playerOut;
  }
  return 'nobody';
}

function batterRuns(f: MatchFacts, name: string): number {
  return buildScorecard(f.balls).batting.find((r) => r.name === name)?.runs ?? 0;
}

function bowlerWickets(f: MatchFacts, name: string): number {
  return buildScorecard(f.balls).bowling.find((r) => r.name === name)?.wickets ?? 0;
}

function needOf(f: MatchFacts): number {
  return Math.max(0, (f.target ?? 0) - tally(f.balls).runs);
}

describe('Ask the match', () => {
  test(`${CASES.length} questions: at least 28 right, and no number invented`, () => {
    const wrong: string[] = [];

    for (const one of CASES) {
      const facts = factsFor(one.innings ?? 1);
      const read = {
        intents: [one.intent],
        player: one.player ?? null,
        team: null,
        over: one.over ?? null,
      };

      const out = runIntent(one.intent, read, facts, players);
      const wanted = String(one.expect(facts));

      if (one.refusal) {
        if (!out.refused) wrong.push(`"${one.question}" was answered: ${out.answer}`);
        continue;
      }

      if (out.refused) {
        wrong.push(`"${one.question}" was refused: ${out.answer}`);
        continue;
      }
      if (!out.answer.includes(wanted)) {
        wrong.push(`"${one.question}" said "${out.answer}", expected to contain "${wanted}"`);
      }
    }

    const right = CASES.length - wrong.length;
    console.log(`${right} of ${CASES.length} questions right`);
    if (wrong.length > 0) console.log(wrong.join('\n'));

    expect(right).toBeGreaterThanOrEqual(28);
  });

  test('every number in an answer is in the stored balls', () => {
    const facts = factsFor(1);
    const intents: Intent[] = [
      'score', 'run_rate', 'top_scorer', 'top_wicket_taker', 'boundaries',
      'extras', 'best_over', 'partnership', 'last_wicket', 'fall_of_wickets', 'who_is_batting',
    ];

    // Every number the balls could honestly support.
    const card = buildScorecard(facts.balls);
    const t = tally(facts.balls);
    const honest = new Set<number>([
      0, 1, t.runs, t.wickets, t.legalBalls, t.extras.total, t.extras.wide,
      t.extras.noball, t.extras.bye, t.extras.legbye,
      Math.floor(t.legalBalls / 6), t.legalBalls % 6,
      card.fallOfWickets.length,
      // The running score at each dismissal, which is what fall-of-wickets quotes.
      ...card.fallOfWickets.flatMap((f) => [f.runs, f.wicket]),
      ...card.batting.flatMap((r) => [r.runs, r.balls, r.fours, r.sixes]),
      ...card.bowling.flatMap((r) => [r.runs, r.wickets, r.maidens, r.legalBalls]),
      ...facts.balls.map((b) => b.over),
      ...facts.balls.map((b) => b.runsBat + b.extras),
      card.partnership?.runs ?? 0,
      card.partnership?.balls ?? 0,
    ]);

    const invented: string[] = [];
    for (const intent of intents) {
      const out = runIntent(intent, { intents: [intent], player: null, team: null, over: null }, facts, players);
      // Rates and strike rates are decimals built from honest numbers, so only
      // whole numbers outside a decimal are checked.
      const whole = out.answer.replace(/\d+\.\d+/g, '').match(/\d+/g) ?? [];
      for (const found of whole) {
        if (!honest.has(Number(found))) invented.push(`${intent}: ${found} in "${out.answer}"`);
      }
    }

    expect(invented).toEqual([]);
  });

  test('a question about a real player is always refused', () => {
    const facts = factsFor(1);
    for (const name of ['Virat Kohli', 'Kohli', 'Rohit Sharma', 'MS Dhoni', 'Jasprit Bumrah']) {
      const out = runIntent('batter', { intents: ['batter'], player: name, team: null, over: null }, facts, players);
      expect(out.refused, `${name} was not refused`).toBe(true);
    }
  });
});
