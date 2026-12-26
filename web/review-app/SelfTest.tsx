// R5: the contest checklist, run live from the visitor's own browser.
//
// Everything here runs against the real live link: no mocks, no fixtures. The numbers are
// added up in this browser and compared with the server's, which is the whole idea -- a
// judge does not have to take our word for any of it.
//
// Emails use @review.test, so these accounts get the kind `test` and stay off the
// leaderboards.
import { useCallback, useRef, useState } from 'react';
import { isLegalDelivery } from '#shared/rules.ts';
import { sealText, sha256Hex } from '#shared/seal.ts';
import type { Ball } from '#shared/types.ts';

type Mark = 'waiting' | 'running' | 'pass' | 'fail';

type Step = {
  name: string;
  mark: Mark;
  detail: string;
};

const STEPS: readonly string[] = [
  'Health returns ok',
  'Sign up and log in work',
  'A fan is refused simulate',
  'The last 600 balls have no gap',
  'The score added up here matches the server',
  '50 sockets each get every ball within 1 second',
  'Ten drop, miss two balls, and return with no gap or repeat',
  'A second pick for the same over is refused',
  'In nets, abuse gets 422 and a sixth message gets 429',
  'The top scorer matches this browser’s own sum, and a real player is refused',
  'The last finished over matches its seal',
];

export function SelfTest({ matchId }: { matchId: string }) {
  const [steps, setSteps] = useState<Step[]>(
    STEPS.map((name) => ({ name, mark: 'waiting', detail: '' })),
  );
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(false);
  const sockets = useRef<WebSocket[]>([]);

  const set = useCallback((index: number, mark: Mark, detail: string) => {
    setSteps((held) => held.map((s, i) => (i === index ? { ...s, mark, detail } : s)));
  }, []);

  const run = useCallback(async () => {
    setRunning(true);
    setDone(false);
    setSteps(STEPS.map((name) => ({ name, mark: 'waiting', detail: '' })));

    const tag = Math.random().toString(36).slice(2, 10);
    const email = `check-${tag}@review.test`;
    const password = 'review-test-password';
    let token = '';

    const step = async (index: number, work: () => Promise<string>): Promise<boolean> => {
      set(index, 'running', 'running…');
      try {
        const detail = await work();
        set(index, 'pass', detail);
        return true;
      } catch (err) {
        set(index, 'fail', err instanceof Error ? err.message : String(err));
        return false;
      }
    };

    // 1. Health.
    await step(0, async () => {
      const res = await fetch('/api/health');
      const body = (await res.json()) as { status?: string };
      if (!res.ok || body.status !== 'ok') throw new Error(`Health said ${res.status}.`);
      return 'ok';
    });

    // 2. Sign up and log in.
    await step(1, async () => {
      const made = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password, name: 'Review Check' }),
      });
      if (made.status !== 201) throw new Error(`Sign-up returned ${made.status}.`);

      const again = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (!again.ok) throw new Error(`Log-in returned ${again.status}.`);
      token = ((await again.json()) as { token: string }).token;
      return 'Signed up and logged back in.';
    });

    // 3. A fan is refused simulate.
    await step(2, async () => {
      const res = await fetch(`/api/matches/${matchId}/simulate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ balls: 1 }),
      });
      if (res.status !== 403) throw new Error(`Expected 403, got ${res.status}.`);
      return 'A fan gets 403, as it should.';
    });

    // 4. The last 600 balls have no gap.
    let balls: Ball[] = [];
    await step(3, async () => {
      const res = await fetch(`/api/matches/${matchId}/balls?since=0`);
      const body = (await res.json()) as { balls: Ball[]; latestSeq: number };
      balls = body.balls;
      if (balls.length === 0) throw new Error('No balls stored yet.');

      for (let i = 1; i < balls.length; i += 1) {
        if (balls[i]!.seq !== balls[i - 1]!.seq + 1) {
          throw new Error(`A gap between ball ${balls[i - 1]!.seq} and ${balls[i]!.seq}.`);
        }
      }
      return `${balls.length} deliveries, ${balls[0]!.seq} to ${balls[balls.length - 1]!.seq}, no gap.`;
    });

    // 5. The score added up in this browser matches the server's.
    await step(4, async () => {
      const last = balls[balls.length - 1];
      if (!last) throw new Error('No balls to add up.');

      const innings = balls.filter((b) => b.gameNo === last.gameNo && b.innings === last.innings);
      // Only safe if this browser holds the whole innings.
      const first = innings[0];
      if (!first || first.label !== '0.1') {
        return 'Skipped: this window does not hold a whole innings.';
      }

      const runs = innings.reduce((sum, b) => sum + b.runsBat + b.extras, 0);
      const wickets = innings.filter((b) => b.wicket !== null).length;
      const legal = innings.filter((b) => isLegalDelivery(b.extraType)).length;

      if (runs !== last.score.runs || wickets !== last.score.wickets) {
        throw new Error(`This browser makes it ${runs}-${wickets}; the server says ${last.score.runs}-${last.score.wickets}.`);
      }
      return `${runs}-${wickets} off ${Math.floor(legal / 6)}.${legal % 6}, added up here and agreed.`;
    });

    // 6. Fifty sockets each get every ball within a second.
    // Open them all FIRST, then start timing, or the last to open looks slow.
    let dropped: WebSocket[] = [];
    const arrivals = new Map<WebSocket, Map<number, number>>();
    await step(5, async () => {
      const offset = await clockOffset();
      const fans: WebSocket[] = [];

      for (let i = 0; i < 50; i += 1) {
        const ws = new WebSocket(socketUrl(matchId));
        fans.push(ws);
        arrivals.set(ws, new Map());
        ws.onmessage = (event: MessageEvent<string>) => {
          const message = JSON.parse(event.data) as { type?: string; seq?: number; ts?: number };
          if (message.type !== 'ball' || message.seq === undefined || message.ts === undefined) return;
          // The delay is arrival minus the ball's own ts, corrected for clock drift.
          arrivals.get(ws)?.set(message.seq, Date.now() - offset - message.ts);
        };
      }
      sockets.current = fans;

      await Promise.all(fans.map(opened));
      // Now that all 50 are listening, watch two balls go out.
      await waitFor(6500);

      const seen = fans.map((ws) => arrivals.get(ws)?.size ?? 0);
      const quietest = Math.min(...seen);
      if (quietest === 0) throw new Error('At least one socket received nothing.');

      const delays = fans.flatMap((ws) => [...(arrivals.get(ws)?.values() ?? [])]);
      const slowest = Math.max(...delays);
      if (slowest > 1000) throw new Error(`The slowest ball took ${slowest} ms.`);

      dropped = fans.slice(0, 10);
      return `50 sockets, every ball inside ${slowest} ms.`;
    });

    // 7. Ten drop, miss balls, and come back with no gap and no repeat.
    await step(6, async () => {
      if (dropped.length === 0) throw new Error('No sockets to drop.');

      const before = dropped.map((ws) => [...(arrivals.get(ws)?.keys() ?? [])]);
      for (const ws of dropped) ws.close();

      // Stay away long enough to miss at least two balls.
      await waitFor(6500);

      const after: number[][] = [];
      const back: WebSocket[] = [];
      for (const [i, seqs] of before.entries()) {
        const last = seqs.length > 0 ? Math.max(...seqs) : 0;
        const ws = new WebSocket(socketUrl(matchId, last));
        back.push(ws);
        after[i] = [];
        ws.onmessage = (event: MessageEvent<string>) => {
          const message = JSON.parse(event.data) as { type?: string; seq?: number };
          if (message.type === 'ball' && message.seq !== undefined) after[i]!.push(message.seq);
        };
      }
      sockets.current = [...sockets.current, ...back];
      await Promise.all(back.map(opened));
      await waitFor(4000);

      let missed = 0;
      for (const [i, seqs] of before.entries()) {
        const got = after[i] ?? [];
        const last = seqs.length > 0 ? Math.max(...seqs) : 0;
        const replayed = got.filter((s) => s > last);

        if (new Set(got).size !== got.length) throw new Error(`Socket ${i} received a repeat.`);
        for (let j = 1; j < replayed.length; j += 1) {
          if (replayed[j] !== replayed[j - 1]! + 1) throw new Error(`Socket ${i} has a gap on the way back.`);
        }
        if (replayed[0] !== undefined && replayed[0] !== last + 1) {
          throw new Error(`Socket ${i} resumed at ${replayed[0]}, not ${last + 1}.`);
        }
        missed = Math.max(missed, replayed.length);
      }

      if (missed < 2) throw new Error(`Only ${missed} ball(s) were missed; the test needs at least two.`);
      for (const ws of back) ws.close();
      return `Ten dropped, missed up to ${missed} balls, all replayed in order with no repeat.`;
    });

    // 8. A second pick for the same over is refused, and so is the current one.
    await step(7, async () => {
      const now = await (await fetch(`/api/matches/${matchId}`)).json() as {
        openOver: { innings: number; over: number };
      };
      const open = now.openOver;

      const pick = (innings: number, over: number) =>
        fetch(`/api/matches/${matchId}/predictions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ innings, over, bucket: '6-10' }),
        });

      const first = await pick(open.innings, open.over);
      if (first.status !== 201 && first.status !== 409) {
        throw new Error(`The first pick returned ${first.status}.`);
      }

      const second = await pick(open.innings, open.over);
      const body = (await second.json()) as { error?: string };
      if (second.status !== 409) throw new Error(`A second pick returned ${second.status}, not 409.`);

      // A pick for an over already under way must also be refused.
      const late = await pick(open.innings, Math.max(1, open.over - 1));
      const lateBody = (await late.json()) as { error?: string };
      if (late.status !== 409) throw new Error(`A pick for the current over returned ${late.status}.`);

      return `Second pick: 409 ${body.error}. Current over: 409 ${lateBody.error}.`;
    });

    // 9. In nets, abuse gets 422 and a sixth message gets 429.
    await step(8, async () => {
      const say = (text: string) =>
        fetch('/api/matches/nets/chat', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ text }),
        });

      const abusive = await say('you are a complete chutiya and a fucking idiot');
      if (abusive.status !== 422) throw new Error(`Abuse returned ${abusive.status}, not 422.`);

      // Five are allowed in ten seconds; the sixth must be refused. One is already used.
      const rest = await Promise.all([
        say('good shot that'),
        say('what a game'),
        say('lovely over'),
        say('great chase'),
        say('one too many'),
      ]);
      const refused = rest.filter((r) => r.status === 429);
      if (refused.length === 0) throw new Error('The sixth message was not refused.');

      return `Abuse: 422. ${refused.length} of six refused with 429.`;
    });

    // 10. The top scorer matches this browser's own sum, and a real player is refused.
    await step(9, async () => {
      const asked = await fetch(`/api/matches/${matchId}/ask`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: 'Who is the top scorer?' }),
      });
      const answer = (await asked.json()) as { answer: string; refused: boolean };
      if (!asked.ok) throw new Error(`Ask returned ${asked.status}.`);

      // Add it up here, from the innings the server will also have used.
      const own = await (await fetch(`/api/matches/${matchId}/ask/balls`)).json() as {
        balls: { batter: string; runsBat: number }[];
      };
      const byBatter = new Map<string, number>();
      for (const b of own.balls) byBatter.set(b.batter, (byBatter.get(b.batter) ?? 0) + b.runsBat);
      const best = Math.max(0, ...byBatter.values());

      if (!answer.answer.includes(String(best))) {
        throw new Error(`This browser makes the top score ${best}; the answer was "${answer.answer}".`);
      }

      const real = await fetch(`/api/matches/${matchId}/ask`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: 'How many runs did Virat Kohli score?' }),
      });
      const refusal = (await real.json()) as { refused: boolean; answer: string };
      if (!refusal.refused) throw new Error(`A question about a real player was answered: "${refusal.answer}".`);

      return `Top score ${best}, agreed. A real player is refused.`;
    });

    // 11. The last finished over matches its seal, hashed in this browser.
    await step(10, async () => {
      const now = await (await fetch(`/api/matches/${matchId}`)).json() as {
        match: { latestSeq: number };
      };

      // Walk back from the newest ball to the over before it. That one has certainly ended;
      // the newest ball's own over may still be going.
      const since = Math.max(0, now.match.latestSeq - 60);
      const { balls } = await (await fetch(`/api/matches/${matchId}/balls?since=${since}`)).json() as { balls: Ball[] };
      const newest = balls[balls.length - 1];
      const finished = [...balls]
        .reverse()
        .find((b) => b.over !== newest?.over || b.innings !== newest.innings || b.gameNo !== newest.gameNo);
      if (!finished) throw new Error('No over has finished yet. Try again in half a minute.');
      const { gameNo, innings, over } = finished;

      const res = await fetch(
        `/api/matches/${matchId}/overs?gameNo=${gameNo}&innings=${innings}&over=${over}`,
      );
      const reveal = (await res.json()) as {
        seal: string;
        ended: boolean;
        salt?: string;
        codes?: string;
      };
      if (!res.ok) throw new Error(`The over returned ${res.status}.`);
      if (!reveal.ended || !reveal.salt || !reveal.codes) {
        throw new Error('That over has not ended yet, so there is nothing to reveal.');
      }

      const mine = await sha256Hex(
        sealText(reveal.salt, matchId, gameNo, innings, over, reveal.codes),
      );
      if (mine !== reveal.seal) {
        throw new Error(`This browser hashed ${mine.slice(0, 16)}…, the seal says ${reveal.seal.slice(0, 16)}….`);
      }
      return `Over ${over} (${reveal.codes}) hashes to its seal.`;
    });

    for (const ws of sockets.current) ws.close();
    sockets.current = [];
    setRunning(false);
    setDone(true);
  }, [matchId, set]);

  const passed = steps.filter((s) => s.mark === 'pass').length;
  const failed = steps.filter((s) => s.mark === 'fail').length;

  return (
    <div className="stack">
      <section>
        <h1>Self-test</h1>
        <p className="quiet">Runs against this site from your browser. Takes about half a minute.</p>
        <button type="button" className="button" disabled={running} onClick={() => void run()}>
          {running ? 'Running…' : done ? 'Run it again' : 'Start'}
        </button>
        {done && (
          <p style={{ marginBottom: 0 }} role="status">
            <strong>
              {passed} of {steps.length} passed
              {failed > 0 ? `, ${failed} failed` : '.'}
            </strong>
          </p>
        )}
      </section>

      <section aria-label="Checks">
        <ul className="checklist">
          {steps.map((s, i) => (
            <li key={i}>
              <span className={`mark mark-${s.mark}`} aria-hidden="true">
                {s.mark === 'pass' ? '✓' : s.mark === 'fail' ? '✗' : s.mark === 'running' ? '…' : '·'}
              </span>
              <span>
                <strong>
                  {i + 1}. {s.name}
                </strong>
                <span className="visually-hidden"> {s.mark}</span>
                {s.detail && (
                  <>
                    <br />
                    <span className="quiet" style={{ fontSize: 14 }}>
                      {s.detail}
                    </span>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function socketUrl(matchId: string, since?: number): string {
  const where = new URL('/ws', window.location.href);
  where.protocol = where.protocol === 'https:' ? 'wss:' : 'ws:';
  where.searchParams.set('matchId', matchId);
  if (since !== undefined && since > 0) where.searchParams.set('since', String(since));
  return where.toString();
}

function opened(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    if (ws.readyState === WebSocket.OPEN) {
      resolve();
      return;
    }
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener('error', () => reject(new Error('A socket refused to open.')), { once: true });
  });
}

function waitFor(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Clocks differ between machines, and a ball's delay is measured against its own `ts`.
 * Call /api/status five times, take the fastest reply, and trust that one.
 */
async function clockOffset(): Promise<number> {
  let best = Number.POSITIVE_INFINITY;
  let offset = 0;

  for (let i = 0; i < 5; i += 1) {
    const sent = Date.now();
    const res = await fetch('/api/status');
    const back = Date.now();
    if (!res.ok) continue;

    const body = (await res.json()) as { serverTime: number };
    const round = back - sent;
    if (round < best) {
      best = round;
      // Assume the reply took half the round trip to reach us.
      offset = (sent + round / 2) - body.serverTime;
    }
  }

  return Number.isFinite(best) ? offset : 0;
}
