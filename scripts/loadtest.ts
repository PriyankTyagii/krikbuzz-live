// M3.1: 50 clients on the live link get every ball within one second.
//
//   npm run load -- https://your-app.up.railway.app --fans 50 --drop 10
//
// A ball's delay is its arrival time minus its own `ts`. The two machines' clocks never
// agree exactly, so /api/status is called five times, the fastest reply is taken, and its
// `serverTime` corrects this client's clock before anything is measured.
import { WebSocket } from 'ws';

type Options = { url: string; fans: number; drop: number; seconds: number };

function readOptions(): Options {
  const args = process.argv.slice(2);
  const url = (args.find((a) => a.startsWith('http')) ?? 'http://localhost:3000').replace(/\/$/, '');

  const valueOf = (flag: string, fallback: number): number => {
    const at = args.indexOf(flag);
    if (at === -1) return fallback;
    const value = Number(args[at + 1]);
    return Number.isFinite(value) ? value : fallback;
  };

  return {
    url,
    fans: valueOf('--fans', 50),
    drop: valueOf('--drop', 10),
    seconds: valueOf('--seconds', 45),
  };
}

/** Five calls, keep the fastest, assume the reply took half the round trip. */
async function clockOffset(url: string): Promise<number> {
  let best = Number.POSITIVE_INFINITY;
  let offset = 0;

  for (let i = 0; i < 5; i += 1) {
    const sent = Date.now();
    const res = await fetch(`${url}/api/status`);
    const back = Date.now();
    if (!res.ok) continue;

    const body = (await res.json()) as { serverTime: number };
    const round = back - sent;
    if (round < best) {
      best = round;
      offset = sent + round / 2 - body.serverTime;
    }
  }

  if (!Number.isFinite(best)) throw new Error('Could not reach /api/status to correct the clock.');
  console.log(`Clock offset ${offset.toFixed(0)} ms, from a ${best.toFixed(0)} ms round trip.`);
  return offset;
}

type Fan = {
  id: number;
  ws: WebSocket;
  delays: number[];
  seqs: number[];
  gaps: string[];
  repeats: number;
};

function openFan(id: number, url: string, offset: number, since?: number): Fan {
  const where = new URL('/ws', url.replace(/^http/, 'ws'));
  where.searchParams.set('matchId', 'demo');
  if (since !== undefined && since > 0) where.searchParams.set('since', String(since));

  const fan: Fan = { id, ws: new WebSocket(where.toString()), delays: [], seqs: [], gaps: [], repeats: 0 };

  fan.ws.on('message', (data: Buffer) => {
    const message = JSON.parse(data.toString()) as { type?: string; seq?: number; ts?: number };
    if (message.type !== 'ball' || message.seq === undefined || message.ts === undefined) return;

    if (fan.seqs.includes(message.seq)) {
      fan.repeats += 1;
      return;
    }
    const previous = fan.seqs[fan.seqs.length - 1];
    if (previous !== undefined && message.seq !== previous + 1) {
      fan.gaps.push(`${previous} to ${message.seq}`);
    }

    fan.seqs.push(message.seq);
    fan.delays.push(Date.now() - offset - message.ts);
  });

  fan.ws.on('error', () => {
    /* a dropped fan reconnects below; a hard failure shows up as zero balls */
  });

  return fan;
}

function opened(fan: Fan): Promise<void> {
  return new Promise((resolve) => {
    if (fan.ws.readyState === WebSocket.OPEN) resolve();
    else {
      fan.ws.once('open', () => resolve());
      fan.ws.once('error', () => resolve());
    }
  });
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}

async function main(): Promise<void> {
  const options = readOptions();
  console.log(`Load test: ${options.fans} fans on ${options.url}, dropping ${options.drop} of them.\n`);

  const offset = await clockOffset(options.url);

  // Open every fan BEFORE timing starts, or the last one to connect looks slow.
  const fans: Fan[] = [];
  for (let i = 0; i < options.fans; i += 1) fans.push(openFan(i, options.url, offset));
  await Promise.all(fans.map(opened));
  console.log(`${fans.filter((f) => f.ws.readyState === WebSocket.OPEN).length} sockets open. Watching...\n`);

  const half = Math.floor(options.seconds / 2);
  await wait(half * 1000);

  // Drop some of them, let them miss balls, and bring them back.
  const dropped = fans.slice(0, options.drop);
  const resumeFrom = new Map<number, number>();
  for (const fan of dropped) {
    resumeFrom.set(fan.id, fan.seqs[fan.seqs.length - 1] ?? 0);
    fan.ws.close();
  }
  if (dropped.length > 0) {
    console.log(`Dropped ${dropped.length} fans. Waiting for them to miss some balls...`);
    await wait(8000);
  }

  const returned: Fan[] = [];
  for (const fan of dropped) {
    const back = openFan(fan.id, options.url, offset, resumeFrom.get(fan.id));
    returned.push(back);
  }
  await Promise.all(returned.map(opened));

  await wait(Math.max(5, options.seconds - half - 8) * 1000);

  for (const fan of [...fans, ...returned]) fan.ws.close();
  await wait(300);

  // ---- What happened ----
  const kept = fans.slice(options.drop);
  const allDelays = kept.flatMap((f) => f.delays);
  const ballCounts = kept.map((f) => f.seqs.length);

  console.log('\n--- Steady fans ---');
  console.log(`Fans:            ${kept.length}`);
  console.log(`Balls received:  ${Math.min(...ballCounts)} to ${Math.max(...ballCounts)} each`);
  console.log(`Delay p50:       ${percentile(allDelays, 50).toFixed(0)} ms`);
  console.log(`Delay p99:       ${percentile(allDelays, 99).toFixed(0)} ms`);
  console.log(`Delay worst:     ${Math.max(...allDelays, 0).toFixed(0)} ms`);

  const gaps = kept.flatMap((f) => f.gaps);
  const repeats = kept.reduce((sum, f) => sum + f.repeats, 0);
  console.log(`Gaps:            ${gaps.length}${gaps.length > 0 ? ` (${gaps.slice(0, 3).join(', ')})` : ''}`);
  console.log(`Repeats:         ${repeats}`);

  if (returned.length > 0) {
    console.log('\n--- Fans that dropped and came back ---');
    let replayGaps = 0;
    let replayRepeats = 0;
    let missedMost = 0;

    for (const fan of returned) {
      const from = resumeFrom.get(fan.id) ?? 0;
      const replayed = fan.seqs.filter((s) => s > from);
      replayGaps += fan.gaps.length;
      replayRepeats += fan.repeats;
      missedMost = Math.max(missedMost, replayed.length);

      if (replayed.length > 0 && replayed[0] !== from + 1) {
        console.log(`  fan ${fan.id} resumed at ${replayed[0]}, expected ${from + 1}`);
        replayGaps += 1;
      }
    }

    console.log(`Returned:        ${returned.length}`);
    console.log(`Most replayed:   ${missedMost} balls`);
    console.log(`Gaps:            ${replayGaps}`);
    console.log(`Repeats:         ${replayRepeats}`);
  }

  // ---- The verdict ----
  const worst = Math.max(...allDelays, 0);
  const problems: string[] = [];
  if (allDelays.length === 0) problems.push('no balls arrived at all');
  if (worst > 1000) problems.push(`the slowest ball took ${worst.toFixed(0)} ms, over the 1 second mark`);
  if (gaps.length > 0) problems.push(`${gaps.length} gaps`);
  if (repeats > 0) problems.push(`${repeats} repeats`);
  if (ballCounts.length === 0 || Math.min(...ballCounts) === 0) problems.push('at least one fan received nothing');
  if (returned.some((f) => f.seqs.length === 0)) problems.push('a returning fan received nothing');
  if (returned.some((f) => f.gaps.length > 0 || f.repeats > 0 || (f.seqs.length > 0 && f.seqs[0] !== (resumeFrom.get(f.id) ?? 0) + 1))) {
    problems.push('a returning fan had a gap or a repeat');
  }

  console.log('');
  if (problems.length === 0) {
    console.log(`PASS: every ball reached every fan within ${worst.toFixed(0)} ms.`);
    process.exit(0);
  }
  console.log(`FAIL: ${problems.join('; ')}.`);
  process.exit(1);
}

void main().catch((err: Error) => {
  console.error('The load test itself failed:', err);
  process.exit(1);
});
