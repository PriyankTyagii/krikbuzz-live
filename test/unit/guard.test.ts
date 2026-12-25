// The guard is the honest answer to "how do you stop the AI inventing stats?".
// It also has to let real commentary through, so both directions are tested.
import { describe, expect, test } from 'vitest';
import { generateGame } from '#shared/generate.ts';
import type { ScriptedBall } from '#shared/types.ts';
import { bankKeys, bankLine } from '../../server/ai/commentary.ts';
import { checkLine, factsOf, fallbackKey, fillPlaceholders, shortName, situationKey } from '../../server/ai/guard.ts';

function ball(over: Partial<ScriptedBall> = {}): ScriptedBall {
  return {
    innings: 1,
    over: 15,
    label: '14.3',
    legal: true,
    batter: 'Ishan Rao',
    nonStriker: 'Aniket Pawar',
    bowler: 'Bhanu Gundu',
    runsBat: 4,
    extras: 0,
    extraType: null,
    wicket: null,
    shot: 'cover drive',
    zone: 'cover',
    length: 'good length',
    line: 'outside off',
    ...over,
  };
}

describe('the guard throws away invented numbers', () => {
  test('a score that is not on the ball is rejected', () => {
    const facts = factsOf(ball());
    expect(checkLine('Rao brings up his 50 with that four.', facts).ok).toBe(false);
    expect(checkLine('That takes KON to 118 for 3.', facts).ok).toBe(false);
  });

  test('numbers written as words are caught too', () => {
    const facts = factsOf(ball({ runsBat: 0, shot: 'defensive push' }));
    expect(checkLine('Rao pushes it away for a fifty.', facts).ok).toBe(false);
    expect(checkLine('Rao drives that for four.', facts).ok).toBe(false);
    expect(checkLine('That is the maximum from Rao.', facts).ok).toBe(false);
  });

  test('a number that IS on the ball is allowed', () => {
    const facts = factsOf(ball({ runsBat: 4 }));
    expect(checkLine('Rao drives that for four.', facts).ok).toBe(true);
    expect(checkLine('Four runs to Rao.', facts).ok).toBe(true);
  });

  test('the over number and the label parts are allowed', () => {
    const facts = factsOf(ball({ over: 15, label: '14.3' }));
    expect(checkLine('The 3rd ball of the over, driven away.', facts).ok).toBe(true);
  });
});

describe('the guard throws away foreign names', () => {
  test('a real player is rejected', () => {
    const facts = factsOf(ball());
    expect(checkLine('Shades of Kohli about that cover drive from Rao.', facts).ok).toBe(false);
    expect(checkLine('Rao drives like Tendulkar used to.', facts).ok).toBe(false);
  });

  test('a player who is not on this ball is rejected', () => {
    const facts = factsOf(ball());
    expect(checkLine('Rao drives, and Menon fields it.', facts).ok).toBe(false);
  });

  test('the players on the ball are allowed, by surname or in full', () => {
    const facts = factsOf(ball());
    expect(checkLine('Rao drives Gundu through cover.', facts).ok).toBe(true);
    expect(checkLine('Ishan Rao drives Bhanu Gundu through cover.', facts).ok).toBe(true);
  });

  test('a fielder named on the ball is allowed', () => {
    const facts = factsOf(
      ball({ runsBat: 0, wicket: { kind: 'caught', playerOut: 'Ishan Rao', fielder: 'Sai Reddy' } }),
    );
    expect(checkLine('Rao picks out Reddy in the deep.', facts).ok).toBe(true);
  });
});

describe('the guard rejects junk', () => {
  test('an empty or over-long line', () => {
    const facts = factsOf(ball());
    expect(checkLine('', facts).ok).toBe(false);
    expect(checkLine('x'.repeat(200), facts).ok).toBe(false);
  });
});

describe('the bank', () => {
  test('covers every situation the generator can produce', () => {
    const game = generateGame('bank-coverage');
    const keys = new Set(bankKeys());
    const missing = new Set<string>();

    for (const b of game.balls) {
      if (!keys.has(situationKey(b)) && !keys.has(fallbackKey(b))) missing.add(situationKey(b));
    }

    expect([...missing]).toEqual([]);
  });

  test('every bank line passes the guard for the ball it describes', () => {
    const game = generateGame('bank-guard');
    const complaints: string[] = [];

    for (const b of game.balls.slice(0, 400)) {
      const line = bankLine(b);
      const verdict = checkLine(line, factsOf(b));
      if (!verdict.ok) complaints.push(`"${line}" on ${situationKey(b)}: ${verdict.reason}`);
    }

    expect(complaints.slice(0, 10)).toEqual([]);
  });

  /** The M6.1 gate: 300 balls in a row pass the number and name check. */
  test('300 balls in a row all get a line that passes the check', () => {
    // A game averages 238 balls, so 300 in a row spans a game change.
    const balls = [...generateGame('bank-300a').balls, ...generateGame('bank-300b').balls];
    const complaints: string[] = [];
    let checked = 0;

    for (const b of balls) {
      if (checked >= 300) break;
      const line = bankLine(b);
      if (line.length === 0) complaints.push(`no line for ${situationKey(b)}`);
      const verdict = checkLine(line, factsOf(b));
      if (!verdict.ok) complaints.push(`"${line}" on ${situationKey(b)}: ${verdict.reason}`);
      checked += 1;
    }

    expect(complaints.slice(0, 10)).toEqual([]);
    expect(checked).toBe(300);
  });

  test('a line is not repeated while it is still fresh in mind', () => {
    const game = generateGame('bank-variety');
    const dots = game.balls.filter((b) => b.runsBat === 0 && !b.wicket && !b.extraType).slice(0, 20);
    const lines = dots.map(bankLine);
    // Twenty dot balls should not read as the same sentence twenty times.
    expect(new Set(lines).size).toBeGreaterThan(5);
  });
});

describe('placeholders', () => {
  test('become surnames', () => {
    const b = ball({ wicket: { kind: 'caught', playerOut: 'Ishan Rao', fielder: 'Sai Reddy' } });
    expect(fillPlaceholders('{fielder} takes it off {bowler}.', b)).toBe('Reddy takes it off Gundu.');
    expect(shortName('Ishan Rao')).toBe('Rao');
  });
});
