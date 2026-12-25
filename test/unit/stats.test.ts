import { describe, expect, test } from 'vitest';
import { generateGame, inningsBalls } from '#shared/generate.ts';
import { buildScorecard, tally } from '#shared/rules.ts';
import {
  batter,
  bestOver,
  boundaries,
  bowler,
  chaseRate,
  editDistance,
  extras,
  fallOfWickets,
  lastWicket,
  matchPlayer,
  overRuns,
  score,
  topScorer,
  topWicketTaker,
  whoIsBatting,
  type MatchFacts,
} from '#shared/stats.ts';

const game = generateGame('stats-fixture');

function facts(innings: 1 | 2 = 1): MatchFacts {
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
    lastResult: null,
  };
}

/** No answer may contain a number that is not in the stored balls. */
describe('every number comes from the balls', () => {
  test('the score matches a separate tally', () => {
    const f = facts();
    const t = tally(f.balls);
    const out = score(f);
    expect(out.value).toBe(t.runs);
    expect(out.answer).toContain(`${t.runs} for ${t.wickets}`);
  });

  test('the top scorer matches the scorecard', () => {
    const f = facts();
    const card = buildScorecard(f.balls);
    const best = Math.max(...card.batting.map((r) => r.runs));
    expect(topScorer(f).value).toBe(best);
  });

  test('the top wicket taker matches the scorecard', () => {
    const f = facts();
    const card = buildScorecard(f.balls);
    const best = Math.max(...card.bowling.map((r) => r.wickets));
    expect(topWicketTaker(f).value).toBe(best);
  });

  test('boundaries match a separate count', () => {
    const f = facts();
    const fours = f.balls.filter((b) => b.runsBat === 4).length;
    const sixes = f.balls.filter((b) => b.runsBat === 6).length;
    const out = boundaries(f);
    expect(out.answer).toContain(`${fours} fours and ${sixes} sixes`);
    expect(out.value).toBe(fours + sixes);
  });

  test('extras match the tally', () => {
    const f = facts();
    expect(extras(f).value).toBe(tally(f.balls).extras.total);
  });

  test('an over total matches its own balls', () => {
    const f = facts();
    const out = overRuns(f, 3);
    const direct = tally(f.balls.filter((b) => b.over === 3)).runs;
    expect(out.value).toBe(direct);
  });

  test('the best over is the highest-scoring one', () => {
    const f = facts();
    const byOver = new Map<number, number>();
    for (const b of f.balls) byOver.set(b.over, (byOver.get(b.over) ?? 0) + b.runsBat + b.extras);
    expect(bestOver(f).value).toBe(Math.max(...byOver.values()));
  });
});

describe('refusals', () => {
  test('the required rate is refused in the first innings', () => {
    expect(chaseRate(facts(1)).refused).toBe(true);
  });

  test('it is answered in a chase', () => {
    const out = chaseRate(facts(2));
    expect(out.refused).toBe(false);
  });

  test('a batter who has not batted is refused', () => {
    expect(batter(facts(), 'Nobody At All').refused).toBe(true);
  });

  test('a bowler who has not bowled is refused', () => {
    expect(bowler(facts(), 'Nobody At All').refused).toBe(true);
  });

  test('an over not yet bowled is refused', () => {
    expect(overRuns(facts(), 99).refused).toBe(true);
  });
});

describe('answers name the balls behind them', () => {
  test('the top scorer answer lists the balls that batter faced', () => {
    const f = facts();
    const out = topScorer(f);
    expect(out.used.length).toBeGreaterThan(0);
    expect(out.used.every((i) => i >= 0 && i < f.balls.length)).toBe(true);
  });

  test('the last wicket points at one ball', () => {
    const out = lastWicket(facts());
    expect(out.used).toHaveLength(1);
  });
});

describe('reading other answers', () => {
  test('fall of wickets lists every dismissal', () => {
    const f = facts();
    const card = buildScorecard(f.balls);
    const out = fallOfWickets(f);
    expect(out.value).toBe(card.fallOfWickets.length);
  });

  test('who is batting names the two at the crease and the bowler', () => {
    const f = facts();
    const last = f.balls[f.balls.length - 1]!;
    const out = whoIsBatting(f);
    expect(out.answer).toContain(last.batter);
    expect(out.answer).toContain(last.nonStriker);
    expect(out.answer).toContain(last.bowler);
  });
});

describe('matching a name to a player', () => {
  const players = [...game.teamA.players, ...game.teamB.players];

  test('a full name matches', () => {
    expect(matchPlayer(players[0]!, players)).toBe(players[0]);
  });

  test('a surname matches', () => {
    const surname = players[0]!.split(' ')[1]!;
    expect(matchPlayer(surname, players)).toBe(players[0]);
  });

  test('the case does not matter', () => {
    expect(matchPlayer(players[0]!.toUpperCase(), players)).toBe(players[0]);
  });

  test('a slip of one letter still matches, because the nearest name wins', () => {
    // "Rax" is one letter from Rao and two from Rane, so Rao takes it.
    expect(matchPlayer('Rax', ['Ishan Rao', 'Nilesh Rane', 'Sai Reddy'])).toBe('Ishan Rao');
    expect(matchPlayer('Reddi', ['Ishan Rao', 'Nilesh Rane', 'Sai Reddy'])).toBe('Sai Reddy');
  });

  test('a real tie between two players is refused', () => {
    // "Rane" and "Rani" are both one letter from "Ranx". Guessing would be worse than asking again.
    expect(matchPlayer('Ranx', ['Nilesh Rane', 'Kiran Rani'])).toBeNull();
  });

  test('a real player is no match, which is how Ask refuses one', () => {
    expect(matchPlayer('Virat Kohli', players)).toBeNull();
    expect(matchPlayer('Kohli', players)).toBeNull();
    expect(matchPlayer('Rohit Sharma', players)).toBeNull();
  });

  test('something far from every name is no match', () => {
    expect(matchPlayer('zzzzzzzzzz', players)).toBeNull();
    expect(matchPlayer('a', players)).toBeNull();
  });

  test('edit distance gives up past two letters', () => {
    expect(editDistance('rao', 'rao')).toBe(0);
    expect(editDistance('rao', 'rai')).toBe(1);
    expect(editDistance('rao', 'reddy')).toBeGreaterThan(2);
  });
});
