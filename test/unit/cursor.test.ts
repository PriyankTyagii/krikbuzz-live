// A fan that reconnects to an instance slightly behind the one it left must not get a repeat.
import { expect, test } from 'vitest';
import type { Ball } from '#shared/types.ts';
import { makeFeed } from '../../server/feed.ts';

const ball = (seq: number) => ({ type: 'ball', seq }) as Ball;

test('catchUp waits for a read that is already under way', async () => {
  let stored = [1, 2];
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let slow = false;

  const feed = makeFeed('demo', {
    since: async (after) => {
      const found = stored.filter((s) => s > after).map(ball);
      if (slow) await gate;
      return found;
    },
    lastSeq: async () => stored.length,
  });
  await feed.prime();

  slow = true;
  const first = feed.catchUp(); // reads nothing new, and is held up
  stored = [1, 2, 3];
  const second = feed.catchUp(); // a fan arrives who already has ball 3
  release();
  await second;

  expect(feed.last).toBe(3);
  await first;
  feed.stop();
});
