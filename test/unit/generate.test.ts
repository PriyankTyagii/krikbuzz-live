// The Phase 1 gate: 5,000 games must break no rule.
import { describe, expect, test } from 'vitest';
import { generateGame, inningsBalls, overBalls } from '#shared/generate.ts';
import {
  BALLS_PER_OVER,
  OVERS_PER_INNINGS,
  bucketOf,
  buildScorecard,
  isLegalDelivery,
  labelFor,
  tally,
} from '#shared/rules.ts';
import type { GameScript, ScriptedBall } from '#shared/types.ts';

const GAMES = 5000;

/** Every rule that must hold for one innings. Returns the complaints, so a failure names itself. */
function checkInnings(balls: readonly ScriptedBall[], target: number | null): string[] {
  const bad: string[] = [];
  const t = tally(balls);

  if (t.legalBalls > OVERS_PER_INNINGS * BALLS_PER_OVER) {
    bad.push(`${t.legalBalls} legal balls, more than 20 overs`);
  }
  if (t.wickets > 10) bad.push(`${t.wickets} wickets`);

  // The innings must stop as soon as it is over, not one ball later.
  if (target !== null) {
    let runs = 0;
    for (let i = 0; i < balls.length; i += 1) {
      runs += balls[i]!.runsBat + balls[i]!.extras;
      if (runs >= target && i !== balls.length - 1) {
        bad.push(`chase passed the target at ball ${i} of ${balls.length}`);
        break;
      }
    }
  }

  let legal = 0;
  let overNow = 0;
  let legalThisOver = 0;
  const oversPerBowler = new Map<string, number>();
  let lastBowler: string | null = null;

  for (const b of balls) {
    const expected = labelFor(legal);
    if (b.label !== expected.label) bad.push(`label ${b.label}, expected ${expected.label}`);
    if (b.over !== expected.over) bad.push(`over ${b.over}, expected ${expected.over}`);
    if (b.legal !== isLegalDelivery(b.extraType)) bad.push(`legal flag wrong on ${b.label}`);
    if (b.batter === b.nonStriker) bad.push(`${b.batter} is at both ends on ${b.label}`);

    if (b.over !== overNow) {
      if (overNow !== 0 && legalThisOver !== BALLS_PER_OVER && legal < OVERS_PER_INNINGS * BALLS_PER_OVER) {
        // A short over is only allowed if the innings ended inside it.
        bad.push(`over ${overNow} had ${legalThisOver} legal balls`);
      }
      overNow = b.over;
      legalThisOver = 0;
      if (b.bowler === lastBowler) bad.push(`${b.bowler} bowled two overs in a row`);
      lastBowler = b.bowler;
      oversPerBowler.set(b.bowler, (oversPerBowler.get(b.bowler) ?? 0) + 1);
    }

    if (isLegalDelivery(b.extraType)) {
      legal += 1;
      legalThisOver += 1;
    }

    if (b.extraType === 'wide' && b.runsBat !== 0) bad.push('runs off the bat on a wide');
    if (b.extraType === 'bye' && b.runsBat !== 0) bad.push('runs off the bat on a bye');
    if (b.wicket && b.wicket.playerOut === '') bad.push('a wicket with nobody out');
    if (b.runsBat < 0 || b.runsBat > 6 || b.runsBat === 5) bad.push(`${b.runsBat} off the bat`);
  }

  for (const [name, overs] of oversPerBowler) {
    if (overs > 4) bad.push(`${name} bowled ${overs} overs`);
  }
  if (oversPerBowler.size > 6) bad.push(`${oversPerBowler.size} bowlers used`);

  // Batting runs plus extras always equal the total.
  const card = buildScorecard(balls);
  const batRuns = card.batting.reduce((sum, r) => sum + r.runs, 0);
  if (batRuns + card.extras.total !== card.total.runs) {
    bad.push(`batting ${batRuns} + extras ${card.extras.total} != total ${card.total.runs}`);
  }

  return bad;
}

function checkGame(game: GameScript): string[] {
  const one = inningsBalls(game, 1);
  const two = inningsBalls(game, 2);
  const bad = [
    ...checkInnings(one, null).map((m) => `innings 1: ${m}`),
    ...checkInnings(two, game.target).map((m) => `innings 2: ${m}`),
  ];

  if (one.length === 0) bad.push('innings 1 had no balls');
  if (game.target !== tally(one).runs + 1) bad.push('target does not follow the first innings');
  if (game.teamA.code === game.teamB.code) bad.push('a team is playing itself');

  return bad;
}

describe('the game script', () => {
  test('one seed always gives the same game', () => {
    const a = generateGame('demo-game-7');
    const b = generateGame('demo-game-7');
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));

    const other = generateGame('demo-game-8');
    expect(JSON.stringify(other)).not.toBe(JSON.stringify(a));
  });

  test('an over holds six legal balls plus its extras', () => {
    const game = generateGame('over-shape');
    const balls = overBalls(game, 1, 3);
    const legal = balls.filter((b) => isLegalDelivery(b.extraType)).length;
    expect(legal).toBe(BALLS_PER_OVER);
    expect(balls.every((b) => b.over === 3 && b.innings === 1)).toBe(true);
  });

  test(`${GAMES} games break no rule`, () => {
    const complaints: string[] = [];
    let firstInningsTotal = 0;
    let chasesWon = 0;
    let ties = 0;
    let ballTotal = 0;
    const buckets = { '0-5': 0, '6-10': 0, '11+': 0 };

    for (let i = 0; i < GAMES; i += 1) {
      const game = generateGame(`gate-${i}`);
      const bad = checkGame(game);
      if (bad.length > 0 && complaints.length < 10) complaints.push(`gate-${i}: ${bad.join('; ')}`);

      firstInningsTotal += game.firstInningsRuns;
      ballTotal += game.balls.length;
      const chased = tally(inningsBalls(game, 2)).runs;
      if (chased >= game.target) chasesWon += 1;
      if (chased === game.firstInningsRuns) ties += 1;

      for (let innings = 1; innings <= 2; innings += 1) {
        for (let over = 1; over <= OVERS_PER_INNINGS; over += 1) {
          const balls = overBalls(game, innings, over);
          if (balls.length === 0) continue;
          buckets[bucketOf(tally(balls).runs)] += 1;
        }
      }
    }

    const totalOvers = buckets['0-5'] + buckets['6-10'] + buckets['11+'];
    const shape = {
      firstInnings: Math.round(firstInningsTotal / GAMES),
      chasesWonPct: Math.round((chasesWon / GAMES) * 100),
      balls: Math.round(ballTotal / GAMES),
      ties,
      buckets: {
        '0-5': Math.round((buckets['0-5'] / totalOvers) * 100),
        '6-10': Math.round((buckets['6-10'] / totalOvers) * 100),
        '11+': Math.round((buckets['11+'] / totalOvers) * 100),
      },
    };
    console.log('5,000 games:', JSON.stringify(shape));

    expect(complaints).toEqual([]);

    // The shape the spec expects, with room for a different random generator.
    expect(shape.firstInnings).toBeGreaterThan(120);
    expect(shape.firstInnings).toBeLessThan(200);
    expect(shape.chasesWonPct).toBeGreaterThan(35);
    expect(shape.chasesWonPct).toBeLessThan(70);
    expect(shape.balls).toBeGreaterThan(190);
    expect(shape.balls).toBeLessThan(270);
    expect(shape.buckets['11+']).toBeGreaterThan(10);
    expect(shape.buckets['0-5']).toBeGreaterThan(15);
  }, 120_000);
});
