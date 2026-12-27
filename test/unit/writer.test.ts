// The writer must not spend a call while lines are still ready.
import { describe, expect, it } from 'vitest';
import { stillReady } from '../../server/ai/commentary.ts';

const ball = (index: number, over: number, innings = 1) => ({ index, ball: { innings, over } });
const nextTwoOvers = [ball(10, 3), ball(11, 3), ball(12, 4), ball(13, 4)];

describe('when the writer tops up', () => {
  it('waits while the furthest of the next two overs has a line', () => {
    expect(stillReady(nextTwoOvers, new Set([10, 11, 12, 13]))).toBe(true);
  });

  it('does not ask again because the guard dropped a line', () => {
    expect(stillReady(nextTwoOvers, new Set([10, 13]))).toBe(true);
  });

  it('writes when only the current over is covered, or nothing is', () => {
    expect(stillReady(nextTwoOvers, new Set([10, 11]))).toBe(false);
    expect(stillReady(nextTwoOvers, new Set())).toBe(false);
  });

  it('tells the same over number in two innings apart, and rests at the end of a game', () => {
    expect(stillReady([ball(1, 1, 1), ball(2, 1, 2)], new Set([1]))).toBe(false);
    expect(stillReady([], new Set())).toBe(true);
  });
});
