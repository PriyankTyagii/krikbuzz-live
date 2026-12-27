// The AI may reword an innings, but every figure must stay true and stay with its player.
import { describe, expect, it } from 'vitest';
import { checkSummary } from '../../server/ai/guard.ts';
import { figuresOf } from '../../server/ai/summary.ts';

const bat = 'Hamza Gilani made 66 from 50 balls with 5 fours and 4 sixes.';
const bowl = 'Harsh Salvi took 2 for 25 from 3.0 overs.';
const facts = {
  plain: `PAK finished on 169 for 8 from 20.0 overs. ${bat} ${bowl} Over 5 was the biggest of the innings, going for 16.`,
  names: ['Hamza Gilani', 'Saad Mirza', 'Harsh Salvi'],
  total: '169 for 8',
  figures: figuresOf([bat, bowl].map((text) => ({ kind: 'x', text, seqs: [] }))),
};
const good =
  'PAK finished on 169 for 8, with Hamza Gilani hitting a brilliant 66 from 50 balls, including 5 fours and 4 sixes. ' +
  'Harsh Salvi was the pick of the bowlers with 2 for 25 from 3.0 overs, though over 5 still went for 16.';

describe('the innings summary guard', () => {
  it('reads the figures from the facts', () => {
    expect(facts.figures).toEqual([
      { name: 'Hamza Gilani', figure: '66 from 50' },
      { name: 'Harsh Salvi', figure: '2 for 25' },
    ]);
  });

  it('accepts a full-length summary that keeps to the facts', () => {
    expect(good.length).toBeGreaterThan(180);
    expect(checkSummary(good, facts)).toEqual({ ok: true, reason: 'ok' });
  });

  it.each([
    ['an invented number', good.replace('5 fours', '7 fours')],
    ['an invented number in words', good.replace('a brilliant', 'a brilliant ninety,')],
    ['a real number given to the wrong player', good.replace('Hamza Gilani', 'Saad Mirza')],
    ['swapped figures', good.replace('66 from 50', 'X').replace('2 for 25', '66 from 50').replace('X', '2 for 25')],
    ['a player who is not in the match', good.replace('with Hamza', 'with Kohli watching Hamza')],
    ['a missing final score', good.replace('169 for 8', 'a big total')],
  ])('refuses %s', (_what, text) => {
    expect(checkSummary(text, facts).ok).toBe(false);
  });
});
