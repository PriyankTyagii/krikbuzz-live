// Redis publish and subscribe, or an in-memory stand-in for one instance.
//
// Redis makes the feed fast. Postgres makes it correct. Killing Redis loses no ball,
// because every feed also asks Postgres for anything it missed every 400 ms.
import { createClient, type RedisClientType } from 'redis';
import { config } from './config.ts';

export type BusMessage = { channel: string; payload: string };
export type BusHandler = (payload: string) => void;

export type Bus = {
  publish(channel: string, payload: string): Promise<void>;
  subscribe(channel: string, handler: BusHandler): Promise<void>;
  /** True when Redis is connected. The app is correct either way. */
  readonly connected: boolean;
  readonly kind: 'redis' | 'memory';
  close(): Promise<void>;
};

/** One process, no Redis: hand the message straight to the local subscribers. */
function memoryBus(): Bus {
  const handlers = new Map<string, Set<BusHandler>>();

  return {
    kind: 'memory',
    get connected() {
      return true;
    },
    async publish(channel, payload) {
      for (const handler of handlers.get(channel) ?? []) {
        // Keep publish asynchronous, so it behaves like the Redis one.
        queueMicrotask(() => handler(payload));
      }
    },
    async subscribe(channel, handler) {
      const set = handlers.get(channel) ?? new Set();
      set.add(handler);
      handlers.set(channel, set);
    },
    async close() {
      handlers.clear();
    },
  };
}

/**
 * Redis needs two connections: one to publish, one to subscribe.
 * Neither ever rejects on a dropped connection — a lost message is caught by the
 * 400 ms Postgres check, so the feed must not crash over one.
 */
function redisBus(url: string): Bus {
  const pub: RedisClientType = createClient({ url });
  const sub: RedisClientType = pub.duplicate();
  const pending = new Map<string, BusHandler>();
  let up = false;

  for (const client of [pub, sub]) {
    client.on('error', (err: Error) => {
      up = false;
      console.warn('[bus] redis error:', err.message);
    });
    client.on('ready', () => {
      up = true;
    });
  }

  // Re-subscribe after a reconnect, or the second instance goes quiet for good.
  sub.on('ready', () => {
    for (const [channel, handler] of pending) {
      void sub.subscribe(channel, handler).catch(() => {});
    }
  });

  const ready = Promise.all([pub.connect(), sub.connect()]).catch((err: Error) => {
    console.warn('[bus] redis unavailable, falling back to Postgres catch-up:', err.message);
  });

  return {
    kind: 'redis',
    get connected() {
      return up;
    },
    async publish(channel, payload) {
      await ready;
      await pub.publish(channel, payload).catch(() => {});
    },
    async subscribe(channel, handler) {
      pending.set(channel, handler);
      await ready;
      await sub.subscribe(channel, handler).catch(() => {});
    },
    async close() {
      await Promise.allSettled([pub.quit(), sub.quit()]);
    },
  };
}

export function makeBus(): Bus {
  return config.REDIS_URL ? redisBus(config.REDIS_URL) : memoryBus();
}

export const ballChannel = (matchId: string): string => `balls:${matchId}`;
export const overChannel = (matchId: string): string => `overs:${matchId}`;
export const chatChannel = (matchId: string): string => `chat:${matchId}`;
export const inningsChannel = (matchId: string): string => `innings:${matchId}`;
