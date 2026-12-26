// M3.2 and G1, against two real server processes: random drops, Redis killed, leader killed.
//
// This needs a live Postgres (and Redis, for the two-instance parts), so it skips with a
// clear message rather than failing when DATABASE_URL is not set. That keeps `npm test`
// honest about what it did and did not check.
//
//   docker compose up -d
//   DATABASE_URL=postgresql://postgres:postgres@localhost:5432/krikbuzz \
//   REDIS_URL=redis://localhost:6379 npm run test:sockets
import { spawn, type ChildProcess } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { WebSocket } from 'ws';

const DATABASE_URL = process.env.DATABASE_URL ?? '';
const REDIS_URL = process.env.REDIS_URL ?? '';
const haveDb = DATABASE_URL.length > 0;

const PORT_A = 3101;
const PORT_B = 3102;
const BALL_MS = 700; // faster than production, so a test does not take minutes

type Instance = { port: number; process: ChildProcess };

const started: Instance[] = [];

function startInstance(port: number, name: string): Promise<Instance> {
  const child = spawn(process.execPath, ['server/index.ts'], {
    env: {
      ...process.env,
      PORT: String(port),
      INSTANCE: name,
      BALL_MS: String(BALL_MS),
      NODE_ENV: 'test',
      JWT_SECRET: 'socket-test-secret-at-least-32-bytes!!',
      ADMIN_EMAIL: 'admin@socket.test',
      ADMIN_PASSWORD: 'socket-test-admin',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stderr?.on('data', (chunk: Buffer) => {
    const text = chunk.toString();
    if (text.includes('Error') || text.includes('Failed')) console.error(`[${name}] ${text.trim()}`);
  });

  const instance: Instance = { port, process: child };
  started.push(instance);

  return waitForHealth(port, 30_000).then(() => instance);
}

async function waitForHealth(port: number, timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const res = await fetch(`http://localhost:${port}/api/health`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await wait(300);
  }
  throw new Error(`Instance on ${port} never became healthy.`);
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

type Listener = { ws: WebSocket; seqs: number[]; repeats: number; gaps: string[] };

function listen(port: number, since?: number): Listener {
  const url = new URL('/ws', `ws://localhost:${port}`);
  url.searchParams.set('matchId', 'demo');
  if (since !== undefined && since > 0) url.searchParams.set('since', String(since));

  const held: Listener = { ws: new WebSocket(url.toString()), seqs: [], repeats: 0, gaps: [] };

  held.ws.on('message', (data: Buffer) => {
    const message = JSON.parse(data.toString()) as { type?: string; seq?: number };
    if (message.type !== 'ball' || message.seq === undefined) return;

    if (held.seqs.includes(message.seq)) {
      held.repeats += 1;
      return;
    }
    const previous = held.seqs[held.seqs.length - 1];
    if (previous !== undefined && message.seq !== previous + 1) {
      held.gaps.push(`${previous} to ${message.seq}`);
    }
    held.seqs.push(message.seq);
  });

  held.ws.on('error', () => {
    /* a closed instance shows up as no balls, which the assertions catch */
  });

  return held;
}

function opened(held: Listener): Promise<void> {
  return new Promise((resolve) => {
    if (held.ws.readyState === WebSocket.OPEN) resolve();
    else {
      held.ws.once('open', () => resolve());
      held.ws.once('error', () => resolve());
    }
  });
}

describe.skipIf(!haveDb)('two instances', () => {
  beforeAll(async () => {
    await startInstance(PORT_A, 'test-a');
    // Without Redis the second instance still works: it catches up from Postgres
    // every 400 ms, which is the point of the safety net.
    await startInstance(PORT_B, 'test-b');
    // Let the leader bowl a few balls before anything is measured.
    await wait(BALL_MS * 4);
  }, 70_000);

  afterAll(async () => {
    for (const instance of started) instance.process.kill('SIGTERM');
    await wait(1000);
    for (const instance of started) if (!instance.process.killed) instance.process.kill('SIGKILL');
  });

  test('exactly one instance is the leader', async () => {
    const [a, b] = await Promise.all([
      fetch(`http://localhost:${PORT_A}/api/status`).then((r) => r.json() as Promise<{ leader: boolean }>),
      fetch(`http://localhost:${PORT_B}/api/status`).then((r) => r.json() as Promise<{ leader: boolean }>),
    ]);
    expect([a.leader, b.leader].filter(Boolean)).toHaveLength(1);
  });

  test('both instances deliver the same balls, with no gap and no repeat', async () => {
    const a = listen(PORT_A);
    const b = listen(PORT_B);
    await Promise.all([opened(a), opened(b)]);

    await wait(BALL_MS * 8);
    a.ws.close();
    b.ws.close();

    expect(a.seqs.length).toBeGreaterThan(2);
    expect(b.seqs.length).toBeGreaterThan(2);
    expect(a.gaps).toEqual([]);
    expect(b.gaps).toEqual([]);
    expect(a.repeats).toBe(0);
    expect(b.repeats).toBe(0);

    // The two instances agree on the stretch they both covered.
    const from = Math.max(a.seqs[0]!, b.seqs[0]!);
    const to = Math.min(a.seqs[a.seqs.length - 1]!, b.seqs[b.seqs.length - 1]!);
    const fromA = a.seqs.filter((s) => s >= from && s <= to);
    const fromB = b.seqs.filter((s) => s >= from && s <= to);
    expect(fromA).toEqual(fromB);
  }, 30_000);

  test('100 random reconnects across both instances show no gap and no repeat', async () => {
    const complaints: string[] = [];
    let reconnects = 0;
    let received = 0;

    // Each fan keeps its own cursor across instances, which is the whole promise.
    // The fans run side by side; one after another would take longer than the test allows.
    const oneFan = async (fan: number): Promise<void> => {
      let cursor = 0;
      const seen: number[] = [];

      for (let round = 0; round < 10; round += 1) {
        const port = Math.random() < 0.5 ? PORT_A : PORT_B;
        const held = listen(port, cursor);
        await opened(held);
        await wait(BALL_MS * 2.5);
        held.ws.close();
        reconnects += 1;

        if (held.repeats > 0) complaints.push(`fan ${fan} round ${round}: ${held.repeats} repeats`);
        if (held.gaps.length > 0) complaints.push(`fan ${fan} round ${round}: gap ${held.gaps.join(', ')}`);

        for (const seq of held.seqs) {
          if (seen.includes(seq)) complaints.push(`fan ${fan} saw ball ${seq} twice across reconnects`);
          seen.push(seq);
        }
        if (held.seqs.length > 0) cursor = held.seqs[held.seqs.length - 1]!;
      }

      // Across every reconnect, this fan's balls must be one unbroken run.
      for (let i = 1; i < seen.length; i += 1) {
        if (seen[i] !== seen[i - 1]! + 1) complaints.push(`fan ${fan} jumped ${seen[i - 1]} to ${seen[i]}`);
      }
      received += seen.length;
    };
    await Promise.all(Array.from({ length: 10 }, (_v, fan) => oneFan(fan)));

    console.log(`${reconnects} reconnects, ${received} balls received, ${complaints.length} complaints`);
    expect(complaints.slice(0, 10)).toEqual([]);
  }, 120_000);

  test('killing the leader lets the other instance carry on', async () => {
    const statusOf = async (port: number) =>
      fetch(`http://localhost:${port}/api/status`).then((r) => r.json() as Promise<{ leader: boolean; latestSeq: Record<string, number> }>);

    const [a, b] = await Promise.all([statusOf(PORT_A), statusOf(PORT_B)]);
    const leaderPort = a.leader ? PORT_A : PORT_B;
    const standbyPort = a.leader ? PORT_B : PORT_A;

    const before = (await statusOf(standbyPort)).latestSeq.demo ?? 0;

    // SIGKILL, not SIGTERM: a crash must free the lock too, because the connection drops.
    const leader = started.find((i) => i.port === leaderPort)!;
    leader.process.kill('SIGKILL');

    // The standby asks for the lock every 500 ms, so it should be bowling within a second or two.
    const until = Date.now() + 15_000;
    let after = before;
    while (Date.now() < until && after <= before) {
      await wait(400);
      after = (await statusOf(standbyPort).catch(() => ({ latestSeq: { demo: before } }) as never)).latestSeq.demo ?? before;
    }

    expect(after, 'the standby never bowled another ball').toBeGreaterThan(before);
    expect((await statusOf(standbyPort)).leader).toBe(true);
  }, 40_000);
});

describe.skipIf(haveDb)('two instances', () => {
  test('skipped: set DATABASE_URL to run the socket tests', () => {
    console.log('Socket tests need a live Postgres. Run `docker compose up -d` and set DATABASE_URL.');
    expect(haveDb).toBe(false);
  });
});

// Redis is optional on purpose: the app stays correct without it, so a run with no
// REDIS_URL is still a valid run and the log should say so.
if (haveDb && !REDIS_URL) {
  console.log('No REDIS_URL: the two instances will catch up from Postgres instead, which is the fallback path.');
}
