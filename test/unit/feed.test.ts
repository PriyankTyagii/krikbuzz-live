// The M3.2 gate, without needing a database: random reconnects across two feeds
// must show no gap and no repeat.
import { describe, expect, test } from 'vitest';
import { makeFeed, skippedCount, startCursor, OPEN, type BallReader, type FanSocket } from '../../server/feed.ts';
import type { Ball } from '#shared/types.ts';

/** A ball with only the fields the feed touches. */
function ball(seq: number): Ball {
  return {
    type: 'ball',
    matchId: 'demo',
    seq,
    gameNo: 1,
    innings: 1,
    over: 1,
    label: '0.1',
    legal: true,
    batter: 'Ishan Rao',
    nonStriker: 'Aniket Pawar',
    bowler: 'Bhanu Gundu',
    runsBat: 1,
    extras: 0,
    extraType: null,
    runs: 1,
    wicket: null,
    shot: null,
    zone: null,
    length: null,
    line: null,
    commentary: 'Worked away for one.',
    commentarySource: 'bank',
    score: { batting: 'KON', runs: seq, wickets: 0, overs: '0.1', runRate: 6, target: null, need: null },
    ts: 1798190400000 + seq,
  };
}

/** Stands in for Postgres: the one place every feed agrees on. */
function store() {
  const balls: Ball[] = [];
  return {
    balls,
    bowl(): Ball {
      const next = ball(balls.length + 1);
      balls.push(next);
      return next;
    },
    reader(): BallReader {
      return {
        async since(after, limit) {
          return balls.filter((b) => b.seq > after).slice(0, limit);
        },
        async lastSeq() {
          return balls.length;
        },
      };
    },
  };
}

/** A socket that records every message, so a test can look for gaps and repeats. */
function fakeSocket() {
  const sent: Ball[] = [];
  const other: string[] = [];
  const ws: FanSocket & { sent: Ball[]; other: string[]; closedWith: number | null } = {
    readyState: OPEN,
    bufferedAmount: 0,
    sent,
    other,
    closedWith: null,
    send(text: string) {
      const parsed = JSON.parse(text) as { type?: string };
      if (parsed.type === 'ball') sent.push(parsed as Ball);
      else other.push(text);
    },
    close(code?: number) {
      ws.closedWith = code ?? 1000;
      ws.readyState = 3;
    },
  };
  return ws;
}

describe('a fan never sees a gap or a repeat', () => {
  test('a joining fan gets the balls it missed, in order', async () => {
    const db = store();
    const feed = makeFeed('demo', db.reader());
    for (let i = 0; i < 10; i += 1) feed.hear(db.bowl().seq, db.balls[i]);

    const ws = fakeSocket();
    await feed.join(ws, 4);

    expect(ws.sent.map((b) => b.seq)).toEqual([5, 6, 7, 8, 9, 10]);
  });

  test('joining with no cursor means from now, not from the start', async () => {
    const db = store();
    const feed = makeFeed('demo', db.reader());
    for (let i = 0; i < 10; i += 1) feed.hear(db.bowl().seq, db.balls[i]);

    const ws = fakeSocket();
    await feed.join(ws, startCursor(undefined, feed.last));
    expect(ws.sent).toHaveLength(0);

    feed.hear(db.bowl().seq, db.balls[10]);
    expect(ws.sent.map((b) => b.seq)).toEqual([11]);
  });

  test('a cursor past the last ball also means from now', () => {
    expect(startCursor('999999', 10)).toBe(10);
    expect(startCursor('not a number', 10)).toBe(10);
    expect(startCursor('-5', 10)).toBe(10);
    expect(startCursor('', 10)).toBe(10);
    expect(startCursor('4', 10)).toBe(4);
  });

  test('a ball already seen is never sent twice', async () => {
    const db = store();
    const feed = makeFeed('demo', db.reader());
    const first = db.bowl();
    feed.hear(first.seq, first);

    const ws = fakeSocket();
    await feed.join(ws, 0);
    expect(ws.sent.map((b) => b.seq)).toEqual([1]);

    // The same ball heard again, from Redis and from the 400 ms check.
    feed.hear(first.seq, first);
    feed.hear(first.seq, first);
    expect(ws.sent.map((b) => b.seq)).toEqual([1]);
  });

  test('a gap heard from Redis is filled from Postgres', async () => {
    const db = store();
    const feed = makeFeed('demo', db.reader());
    const ws = fakeSocket();
    await feed.join(ws, 0);

    for (let i = 0; i < 5; i += 1) db.bowl();
    // Only the fifth ball is heard. The four below it were missed.
    feed.hear(5, db.balls[4]);
    await feed.catchUp();

    expect(ws.sent.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5]);
  });

  test('the buffer holds the last 600 balls and no more', async () => {
    const db = store();
    const feed = makeFeed('demo', db.reader());
    for (let i = 0; i < 700; i += 1) feed.hear(db.bowl().seq, db.balls[i]);

    expect(feed.recent).toHaveLength(600);
    expect(feed.recent[0]?.seq).toBe(101);
    expect(feed.last).toBe(700);
  });

  test('an old cursor starts at the oldest ball held, so since=0 never floods', async () => {
    const db = store();
    const feed = makeFeed('demo', db.reader());
    for (let i = 0; i < 700; i += 1) feed.hear(db.bowl().seq, db.balls[i]);

    const ws = fakeSocket();
    await feed.join(ws, 0);
    expect(ws.sent).toHaveLength(600);
    expect(ws.sent[0]?.seq).toBe(101);
  });
});

describe('priming from Postgres', () => {
  test('a restarted instance fills its buffer before it listens', async () => {
    const db = store();
    for (let i = 0; i < 50; i += 1) db.bowl();

    const feed = makeFeed('demo', db.reader());
    expect(feed.last).toBe(0);
    await feed.prime();
    expect(feed.last).toBe(50);
    expect(feed.recent).toHaveLength(50);
  });
});

describe('slow clients', () => {
  test('a client with more than 1 MB waiting is dropped', async () => {
    const db = store();
    const feed = makeFeed('demo', db.reader());
    const ws = fakeSocket();
    await feed.join(ws, 0);

    ws.bufferedAmount = 2_000_000;
    feed.hear(db.bowl().seq, db.balls[0]);

    expect(ws.closedWith).toBe(1013);
    expect(feed.fanCount).toBe(0);
  });

  test('one stalled client does not stop the others', async () => {
    const db = store();
    const feed = makeFeed('demo', db.reader());
    const stalled = fakeSocket();
    const fine = fakeSocket();
    await feed.join(stalled, 0);
    await feed.join(fine, 0);

    stalled.bufferedAmount = 2_000_000;
    for (let i = 0; i < 3; i += 1) feed.hear(db.bowl().seq, db.balls[i]);

    expect(stalled.closedWith).toBe(1013);
    expect(fine.sent.map((b) => b.seq)).toEqual([1, 2, 3]);
  });
});

describe('1,000 random reconnects across two instances', () => {
  test('no ball is missed and none is repeated', async () => {
    const db = store();
    const a = makeFeed('demo', db.reader());
    const b = makeFeed('demo', db.reader());
    const feeds = [a, b];

    // What each fan has received, in the order it arrived.
    const received = new Map<number, number[]>();
    const live = new Map<number, { fan: Awaited<ReturnType<typeof a.join>>; feed: typeof a; ws: ReturnType<typeof fakeSocket> }>();
    const FANS = 25;

    let rngState = 12345;
    const rnd = () => {
      rngState = (rngState * 1103515245 + 12345) & 0x7fffffff;
      return rngState / 0x7fffffff;
    };

    for (let id = 0; id < FANS; id += 1) received.set(id, []);

    async function connect(id: number): Promise<void> {
      const seen = received.get(id)!;
      const since = seen.length > 0 ? seen[seen.length - 1]! : 0;
      const feed = feeds[Math.floor(rnd() * feeds.length)]!;
      const ws = fakeSocket();
      const fan = await feed.join(ws, since);
      live.set(id, { fan, feed, ws });
    }

    function harvest(id: number): void {
      const held = live.get(id);
      if (!held) return;
      const seen = received.get(id)!;
      for (const ballSeen of held.ws.sent) seen.push(ballSeen.seq);
      held.ws.sent.length = 0;
    }

    for (let id = 0; id < FANS; id += 1) await connect(id);

    let reconnects = 0;
    while (reconnects < 1000) {
      // Bowl a ball. One feed hears it from Redis; the other has to catch up.
      const next = db.bowl();
      const heardBy = Math.floor(rnd() * feeds.length);
      feeds[heardBy]!.hear(next.seq, next);
      // Redis is down for the other instance a third of the time.
      if (rnd() > 0.33) feeds[1 - heardBy]!.hear(next.seq, next);
      await feeds[1 - heardBy]!.catchUp();
      await a.catchUp();
      await b.catchUp();

      for (let id = 0; id < FANS; id += 1) harvest(id);

      // Drop a few fans and bring them back on either instance.
      for (let id = 0; id < FANS; id += 1) {
        if (rnd() < 0.08) {
          const held = live.get(id);
          if (!held) continue;
          harvest(id);
          held.feed.leave(held.fan);
          held.ws.readyState = 3;
          live.delete(id);
          await connect(id);
          reconnects += 1;
        }
      }
    }

    for (let id = 0; id < FANS; id += 1) harvest(id);

    const complaints: string[] = [];
    for (const [id, seen] of received) {
      for (let i = 1; i < seen.length; i += 1) {
        if (seen[i] === seen[i - 1]) complaints.push(`fan ${id} saw ${seen[i]} twice`);
        else if (seen[i]! !== seen[i - 1]! + 1) {
          complaints.push(`fan ${id} jumped from ${seen[i - 1]} to ${seen[i]}`);
        }
      }
      if (seen.length === 0) complaints.push(`fan ${id} saw nothing`);
    }

    const total = [...received.values()].reduce((sum, s) => sum + s.length, 0);
    console.log(`${reconnects} reconnects, ${total} balls received, ${complaints.length} complaints`);

    expect(complaints.slice(0, 10)).toEqual([]);
    expect(total).toBeGreaterThan(1000);
  }, 120_000);
});

describe('skipped count', () => {
  test('tells a fan how far behind it was', () => {
    expect(skippedCount(93, 100)).toBe(7);
    expect(skippedCount(100, 100)).toBe(0);
    expect(skippedCount(200, 100)).toBe(0);
  });
});
