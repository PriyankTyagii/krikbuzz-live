// A ball must never wait for a Redis that has stopped answering.
import { describe, expect, it } from 'vitest';
import { atMost } from '../../server/bus.ts';

describe('the wait for Redis', () => {
  it('gives up on a publish that never answers', async () => {
    const started = Date.now();
    await atMost(new Promise(() => {}), 40);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('returns at once when Redis answers, and swallows a failure', async () => {
    const started = Date.now();
    await atMost(Promise.resolve('ok'), 5000);
    await atMost(Promise.reject(new Error('connection lost')), 5000);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
