// The last 600 balls, one cursor per fan, and catch-up from Postgres.
//
// This file is the answer to "how does a reconnecting fan get missed balls?".
// Two rules do all the work:
//   1. A fan is only ever sent a ball above its own cursor, so nothing repeats.
//   2. Joining replays the buffer and adds the fan to the live list in one step
//      with no await between them, so no ball can slip in during the join.
import type { Ball } from '#shared/types.ts';
import { sawBall } from './liveness.ts';

/** The last 600 balls is two full games, about 25 minutes. */
export const RECENT_LIMIT = 600;

/** Drop a client with more than 1 MB waiting. It reconnects and catches up. */
export const SLOW_CLIENT_BYTES = 1_000_000;

/** Only what the feed needs of a socket, so tests can pass a fake. */
export type FanSocket = {
  readyState: number;
  bufferedAmount: number;
  send(text: string): void;
  close(code?: number, reason?: string): void;
};

export const OPEN = 1;

export type Fan = {
  ws: FanSocket;
  /** The last ball this fan was sent. */
  cursor: number;
  dropped?: boolean;
};

/** How a feed reads what it missed. Injected, so the logic is testable without Postgres. */
export type BallReader = {
  /** Balls with seq greater than `after`, in order, at most `limit` of them. */
  since(after: number, limit: number): Promise<Ball[]>;
  /** The highest seq this match has stored. */
  lastSeq(): Promise<number>;
};

export type Feed = {
  readonly matchId: string;
  readonly last: number;
  readonly recent: readonly Ball[];
  readonly fanCount: number;
  /** Fill the buffer from Postgres before the server starts listening. */
  prime(): Promise<void>;
  /** A ball heard from Redis, or found by the 400 ms check. */
  hear(seq: number, ball?: Ball): void;
  /** Add a fan and replay what it is missing, in one step. */
  join(ws: FanSocket, since: number): Promise<Fan>;
  leave(fan: Fan): void;
  /** Send a non-ball message (over, chat, leaderboard) to every fan. */
  broadcast(text: string): void;
  /** Ask Postgres for anything missed. Only one runs at a time. */
  catchUp(): Promise<void>;
  stop(): void;
};

export function makeFeed(matchId: string, reader: BallReader): Feed {
  const recent: Ball[] = [];
  /** The same balls, ready to send. When a thousand fans reconnect at once, nothing is encoded again. */
  const encoded: string[] = [];
  const fans = new Set<Fan>();
  let last = 0;
  let catching = false;
  let running: Promise<void> = Promise.resolve();
  let heardWhileCatching = false;
  let stopped = false;

  /** A fan is only ever sent a ball above its own cursor. This is the no-repeat rule. */
  function send(fan: Fan, ball: Ball, text: string): void {
    if (ball.seq <= fan.cursor) return;
    if (fan.ws.readyState !== OPEN) return;

    // One stalled client must never slow the others down.
    if (fan.ws.bufferedAmount > SLOW_CLIENT_BYTES) {
      fan.dropped = true;
      fans.delete(fan);
      fan.ws.close(1013, 'too slow');
      return;
    }

    fan.cursor = ball.seq;
    fan.ws.send(text);
  }

  /** Only ever called with last + 1. */
  function append(ball: Ball): void {
    const text = JSON.stringify(ball); // once, not once per fan
    recent.push(ball);
    encoded.push(text);
    if (recent.length > RECENT_LIMIT) {
      recent.shift();
      encoded.shift();
    }
    last = ball.seq;
    sawBall();

    for (const fan of fans) send(fan, ball, text);
  }

  /** Resolves once the feed has read up to now, even if a read was already under way. */
  function catchUp(): Promise<void> {
    if (stopped) return Promise.resolve();
    if (catching) heardWhileCatching = true;
    else {
      catching = true;
      running = readMissing();
    }
    return running;
  }

  async function readMissing(): Promise<void> {
    try {
      do {
        heardWhileCatching = false;
        const missing = await reader.since(last, RECENT_LIMIT);
        for (const ball of missing) {
          // A concurrent append may have moved `last` on; appending twice would repeat a ball.
          if (ball.seq === last + 1) append(ball);
          else if (ball.seq > last + 1) {
            // A real gap below this ball. Jumping it would break the in-order promise,
            // so take the next read from where we actually are.
            heardWhileCatching = true;
            break;
          }
        }
      } while (heardWhileCatching && !stopped);
    } catch (err) {
      console.warn(`[feed ${matchId}] catch-up failed:`, (err as Error).message);
    } finally {
      catching = false;
    }
  }

  return {
    matchId,

    get last() {
      return last;
    },
    get recent() {
      return recent;
    },
    get fanCount() {
      return fans.size;
    },

    async prime() {
      const top = await reader.lastSeq();
      const from = Math.max(0, top - RECENT_LIMIT);
      const balls = await reader.since(from, RECENT_LIMIT);
      recent.length = 0;
      encoded.length = 0;
      for (const ball of balls) {
        recent.push(ball);
        encoded.push(JSON.stringify(ball));
      }
      last = recent.length > 0 ? recent[recent.length - 1]!.seq : 0;
    },

    hear(seq, ball) {
      if (stopped) return;
      if (seq <= last) return; // already have it
      if (ball && seq === last + 1 && !catching) append(ball);
      else void catchUp(); // a gap: read the missing balls from Postgres
    },

    async join(ws, since) {
      // The fan may have left an instance that was a moment ahead of this one.
      // Without this step the prototype sent repeated balls.
      if (since > last) await catchUp();

      // No await below this line, so no ball can slip in between the replay and the join.
      const fan: Fan = { ws, cursor: since };
      recent.forEach((ball, i) => send(fan, ball, encoded[i]!));
      fans.add(fan);
      return fan;
    },

    leave(fan) {
      fans.delete(fan);
    },

    broadcast(text) {
      for (const fan of fans) {
        if (fan.ws.readyState !== OPEN) continue;
        if (fan.ws.bufferedAmount > SLOW_CLIENT_BYTES) {
          fans.delete(fan);
          fan.ws.close(1013, 'too slow');
          continue;
        }
        fan.ws.send(text);
      }
    },

    catchUp,

    stop() {
      stopped = true;
      fans.clear();
    },
  };
}

/**
 * How many balls a joining fan was behind by.
 * `hello` reports this as `skipped`, which is what the reconnect review checks.
 */
export function skippedCount(since: number, last: number): number {
  if (since >= last) return 0;
  return last - since;
}

/**
 * A missing or invalid `since` means "from now". So does a number higher than any ball stored.
 * Returning `last` rather than throwing is deliberate: a judge's client with no `since` must work.
 */
export function startCursor(raw: string | undefined | null, last: number): number {
  if (raw === undefined || raw === null || raw === '') return last;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) return last;
  if (n > last) return last;
  return n;
}
