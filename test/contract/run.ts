// Every row in "Required endpoints", run against a live URL.
//
//   npm run test:contract -- https://your-app.up.railway.app
//
// This is the test the judges effectively run, so it checks the exact paths, fields and
// status codes in the contract and nothing else. Accounts use @review.test, so they get
// the kind `test` and stay off the leaderboards.
import { WebSocket } from 'ws';

const base = (process.argv[2] ?? process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const adminEmail = process.env.ADMIN_EMAIL ?? '';
const adminPassword = process.env.ADMIN_PASSWORD ?? '';

let passed = 0;
let failed = 0;
const failures: string[] = [];

async function check(name: string, work: () => Promise<void>): Promise<void> {
  try {
    await work();
    passed += 1;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failed += 1;
    const why = err instanceof Error ? err.message : String(err);
    failures.push(`${name}: ${why}`);
    console.log(`  FAIL ${name}\n       ${why}`);
  }
}

function must(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

type Res<T> = { status: number; body: T; headers: Headers };

async function call<T = Record<string, unknown>>(
  path: string,
  init: RequestInit & { token?: string } = {},
): Promise<Res<T>> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set('content-type', 'application/json');
  if (init.token) headers.set('authorization', `Bearer ${init.token}`);

  const res = await fetch(`${base}${path}`, { ...init, headers });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body: body as T, headers: res.headers };
}

const tag = (): string => Math.random().toString(36).slice(2, 10);

async function main(): Promise<void> {
  console.log(`Contract tests against ${base}\n`);

  // ---- GET /api/health ----
  await check('GET /api/health returns 200 {"status":"ok"}', async () => {
    const res = await call<{ status: string }>('/api/health');
    must(res.status === 200, `status ${res.status}`);
    must(res.body.status === 'ok', `body ${JSON.stringify(res.body)}`);
  });

  // ---- POST /api/auth/signup ----
  const email = `contract-${tag()}@review.test`;
  const password = 'contract-test-password';
  let token = '';

  await check('POST /api/auth/signup returns 201 {token, user}', async () => {
    const res = await call<{ token: string; user: { id: string; email: string } }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name: 'Contract Test' }),
    });
    must(res.status === 201, `status ${res.status}: ${JSON.stringify(res.body)}`);
    must(typeof res.body.token === 'string' && res.body.token.length > 0, 'no token');
    must(res.body.user?.email === email.toLowerCase(), `user.email was ${res.body.user?.email}`);
    token = res.body.token;
  });

  await check('POST /api/auth/signup rejects a short password with 400', async () => {
    const res = await call<{ error: string }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email: `short-${tag()}@review.test`, password: 'abc', name: 'Short' }),
    });
    must(res.status === 400, `status ${res.status}`);
    must(res.body.error === 'bad_request', `error ${res.body.error}`);
  });

  await check('POST /api/auth/signup returns 409 email_taken, whatever the letter case', async () => {
    const res = await call<{ error: string }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email: email.toUpperCase(), password, name: 'Again' }),
    });
    must(res.status === 409, `status ${res.status}`);
    must(res.body.error === 'email_taken', `error ${res.body.error}`);
  });

  await check('POST /api/auth/signup ignores a role sent by the client', async () => {
    const sneaky = `sneaky-${tag()}@review.test`;
    const res = await call<{ user: { role: string } }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email: sneaky, password, name: 'Sneaky', role: 'admin' }),
    });
    must(res.status === 201, `status ${res.status}`);
    must(res.body.user.role === 'fan', `role came back as ${res.body.user.role}`);
  });

  // ---- POST /api/auth/login ----
  await check('POST /api/auth/login returns 200 {token, user}', async () => {
    const res = await call<{ token: string; user: unknown }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    must(res.status === 200, `status ${res.status}`);
    must(typeof res.body.token === 'string', 'no token');
  });

  await check('a wrong password and a wrong email both give 401 wrong_login', async () => {
    const badPassword = await call<{ error: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password: 'not-the-password' }),
    });
    const badEmail = await call<{ error: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: `nobody-${tag()}@review.test`, password }),
    });

    must(badPassword.status === 401, `wrong password gave ${badPassword.status}`);
    must(badEmail.status === 401, `wrong email gave ${badEmail.status}`);
    must(badPassword.body.error === 'wrong_login', `error ${badPassword.body.error}`);
    must(badEmail.body.error === 'wrong_login', `error ${badEmail.body.error}`);
  });

  await check('a wrong email and a wrong password take about the same time', async () => {
    const time = async (body: unknown): Promise<number> => {
      const started = performance.now();
      await call('/api/auth/login', { method: 'POST', body: JSON.stringify(body) });
      return performance.now() - started;
    };

    // Three each, taking the median, so one slow network round trip does not decide it.
    const wrongPassword: number[] = [];
    const wrongEmail: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      wrongPassword.push(await time({ email, password: `nope-${i}` }));
      wrongEmail.push(await time({ email: `ghost-${tag()}@review.test`, password }));
    }

    const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[1]!;
    const a = median(wrongPassword);
    const b = median(wrongEmail);
    const ratio = Math.max(a, b) / Math.min(a, b);

    // Both run a full argon2 hash, so neither should be close to twice the other.
    must(ratio < 2, `wrong password ${a.toFixed(0)}ms vs wrong email ${b.toFixed(0)}ms (${ratio.toFixed(2)}x)`);
  });

  // ---- GET /api/matches ----
  await check('GET /api/matches returns 200 {matches}', async () => {
    const res = await call<{ matches: { id: string }[] }>('/api/matches');
    must(res.status === 200, `status ${res.status}`);
    must(Array.isArray(res.body.matches), 'matches is not an array');
    must(res.body.matches.some((m) => m.id === 'demo'), 'no demo match');
    must(res.body.matches.some((m) => m.id === 'nets'), 'no nets match');
  });

  // ---- GET /api/matches/:id/balls ----
  await check('GET /api/matches/demo/balls returns 200 {balls, latestSeq}', async () => {
    const res = await call<{ balls: { seq: number }[]; latestSeq: number }>('/api/matches/demo/balls?since=0');
    must(res.status === 200, `status ${res.status}`);
    must(Array.isArray(res.body.balls), 'balls is not an array');
    must(typeof res.body.latestSeq === 'number', 'latestSeq is not a number');
    must(res.body.balls.length <= 600, `${res.body.balls.length} balls, more than the 600 cap`);

    for (let i = 1; i < res.body.balls.length; i += 1) {
      must(
        res.body.balls[i]!.seq === res.body.balls[i - 1]!.seq + 1,
        `a gap between ${res.body.balls[i - 1]!.seq} and ${res.body.balls[i]!.seq}`,
      );
    }
  });

  await check('GET /api/matches/nope/balls returns 404', async () => {
    const res = await call('/api/matches/nope/balls');
    must(res.status === 404, `status ${res.status}`);
  });

  // ---- WS /ws ----
  await check('WS /ws sends hello, then live balls', async () => {
    const messages = await listen(`${wsBase()}/ws?matchId=demo`, 2, 8000);
    const hello = messages[0] as { type: string; matchId: string; latestSeq: number; instance: string };
    must(hello.type === 'hello', `first message was ${hello.type}`);
    must(hello.matchId === 'demo', `matchId ${hello.matchId}`);
    must(typeof hello.latestSeq === 'number', 'latestSeq missing');
    must(typeof hello.instance === 'string', 'instance missing');

    const ball = messages[1] as { type: string; seq: number; label: string; score: unknown };
    must(ball.type === 'ball', `second message was ${ball.type}`);
    must(typeof ball.seq === 'number', 'ball.seq missing');
    must(typeof ball.label === 'string', 'ball.label missing');
    must(ball.score !== undefined, 'ball.score missing');
  });

  await check('WS /ws with an unknown match is refused', async () => {
    let refused = false;
    try {
      await listen(`${wsBase()}/ws?matchId=nope`, 1, 5000);
    } catch {
      refused = true;
    }
    must(refused, 'the socket opened for a match that does not exist');
  });

  await check('WS /ws?since= replays missed balls in order', async () => {
    const first = await listen(`${wsBase()}/ws?matchId=demo`, 3, 10_000);
    const seqs = first.filter((m) => (m as { type: string }).type === 'ball').map((m) => (m as { seq: number }).seq);
    must(seqs.length >= 2, 'did not see two balls');

    const from = seqs[0]!;
    const again = await listen(`${wsBase()}/ws?matchId=demo&since=${from}`, 3, 10_000);
    const replayed = again
      .filter((m) => (m as { type: string }).type === 'ball')
      .map((m) => (m as { seq: number }).seq);

    must(replayed[0] === from + 1, `resumed at ${replayed[0]}, expected ${from + 1}`);
    for (let i = 1; i < replayed.length; i += 1) {
      must(replayed[i] === replayed[i - 1]! + 1, `a gap at ${replayed[i]}`);
    }
  });

  // ---- POST /api/matches/:id/predictions ----
  let openOver = { innings: 1, over: 1 };
  await check('GET /api/matches/demo names the open over', async () => {
    const res = await call<{ openOver: { innings: number; over: number; seal: string } }>('/api/matches/demo');
    must(res.status === 200, `status ${res.status}`);
    must(typeof res.body.openOver.over === 'number', 'no open over');
    must(typeof res.body.openOver.seal === 'string', 'the open over has no seal');
    openOver = { innings: res.body.openOver.innings, over: res.body.openOver.over };
  });

  await check('POST predictions with no token returns 401', async () => {
    const res = await call('/api/matches/demo/predictions', {
      method: 'POST',
      body: JSON.stringify({ ...openOver, bucket: '6-10' }),
    });
    must(res.status === 401, `status ${res.status}`);
  });

  await check('POST predictions returns 201 {prediction}, then 409 already_predicted', async () => {
    const first = await call<{ prediction: { bucket: string; seal: string } }>('/api/matches/demo/predictions', {
      method: 'POST',
      token,
      body: JSON.stringify({ ...openOver, bucket: '6-10' }),
    });

    // The over may have locked between the two calls, which is a legitimate 409.
    if (first.status === 201) {
      must(first.body.prediction.bucket === '6-10', 'bucket came back wrong');
      must(typeof first.body.prediction.seal === 'string', 'no seal with the pick');
    } else {
      must(first.status === 409, `status ${first.status}`);
    }

    const second = await call<{ error: string }>('/api/matches/demo/predictions', {
      method: 'POST',
      token,
      body: JSON.stringify({ ...openOver, bucket: '0-5' }),
    });
    must(second.status === 409, `the second pick gave ${second.status}`);
    must(
      ['already_predicted', 'over_locked', 'over_not_open'].includes(second.body.error),
      `error ${second.body.error}`,
    );
  });

  await check('POST predictions rejects a bad bucket with 400', async () => {
    const res = await call<{ error: string }>('/api/matches/demo/predictions', {
      method: 'POST',
      token,
      body: JSON.stringify({ ...openOver, bucket: 'lots' }),
    });
    must(res.status === 400, `status ${res.status}`);
  });

  // ---- GET /api/matches/:id/leaderboard ----
  await check('GET /api/matches/demo/leaderboard returns 200 {leaderboard}', async () => {
    const res = await call<{ leaderboard: unknown[] }>('/api/matches/demo/leaderboard');
    must(res.status === 200, `status ${res.status}`);
    must(Array.isArray(res.body.leaderboard), 'leaderboard is not an array');
  });

  await check('GET leaderboard?scope=game also works', async () => {
    const res = await call<{ leaderboard: unknown[]; scope: string }>('/api/matches/demo/leaderboard?scope=game');
    must(res.status === 200, `status ${res.status}`);
    must(res.body.scope === 'game', `scope ${res.body.scope}`);
  });

  await check('GET /api/matches/nope/leaderboard returns 404', async () => {
    const res = await call('/api/matches/nope/leaderboard');
    must(res.status === 404, `status ${res.status}`);
  });

  // ---- POST /api/matches/:id/chat ----
  await check('POST chat with no token returns 401', async () => {
    const res = await call('/api/matches/nets/chat', { method: 'POST', body: JSON.stringify({ text: 'hello' }) });
    must(res.status === 401, `status ${res.status}`);
  });

  await check('POST chat returns 201 {message}', async () => {
    const res = await call<{ message: { id: number; text: string; status: string } }>('/api/matches/nets/chat', {
      method: 'POST',
      token,
      body: JSON.stringify({ text: 'What a shot that was' }),
    });
    must(res.status === 201, `status ${res.status}: ${JSON.stringify(res.body)}`);
    must(res.body.message.status === 'posted', `status ${res.body.message.status}`);
  });

  await check('POST chat rejects empty and over-long text with 400', async () => {
    const empty = await call('/api/matches/nets/chat', { method: 'POST', token, body: JSON.stringify({ text: '   ' }) });
    must(empty.status === 400, `empty gave ${empty.status}`);

    const long = await call('/api/matches/nets/chat', {
      method: 'POST',
      token,
      body: JSON.stringify({ text: 'x'.repeat(281) }),
    });
    must(long.status === 400, `281 characters gave ${long.status}`);
  });

  await check('POST chat returns 429 slow_down with Retry-After past five in ten seconds', async () => {
    // A fresh fan, so this test does not depend on what ran before it.
    const fresh = await call<{ token: string }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email: `chat-${tag()}@review.test`, password, name: 'Chat Limit' }),
    });
    const mine = fresh.body.token;

    const sent = await Promise.all(
      Array.from({ length: 10 }, (_v, i) =>
        call<{ error: string }>('/api/matches/nets/chat', {
          method: 'POST',
          token: mine,
          body: JSON.stringify({ text: `limit check number ${i}` }),
        }),
      ),
    );

    const accepted = sent.filter((r) => r.status === 201).length;
    const refused = sent.filter((r) => r.status === 429);

    must(accepted === 5, `${accepted} were accepted, expected exactly 5`);
    must(refused.length === 5, `${refused.length} were refused, expected 5`);
    must(refused[0]!.body.error === 'slow_down', `error ${refused[0]!.body.error}`);
    must(refused[0]!.headers.get('retry-after') !== null, 'no Retry-After header');
  });

  // ---- POST /api/matches/:id/ask ----
  await check('POST ask returns 200 {answer, refused, askId, asOf, seqs}', async () => {
    const res = await call<{ answer: string; refused: boolean; askId: string | null; asOf: number; seqs: number[] }>(
      '/api/matches/demo/ask',
      { method: 'POST', body: JSON.stringify({ question: 'What is the score?' }) },
    );
    must(res.status === 200, `status ${res.status}`);
    must(typeof res.body.answer === 'string' && res.body.answer.length > 0, 'no answer');
    must(typeof res.body.refused === 'boolean', 'refused missing');
    must(typeof res.body.asOf === 'number', 'asOf missing');
    must(Array.isArray(res.body.seqs), 'seqs is not an array');
  });

  await check('POST ask refuses a question about a real player', async () => {
    const res = await call<{ answer: string; refused: boolean }>('/api/matches/demo/ask', {
      method: 'POST',
      body: JSON.stringify({ question: 'How many runs did Virat Kohli score?' }),
    });
    must(res.status === 200, `status ${res.status}`);
    must(res.body.refused === true, `it answered instead: "${res.body.answer}"`);
  });

  await check('POST ask refuses a question about another match', async () => {
    const res = await call<{ answer: string; refused: boolean }>('/api/matches/demo/ask', {
      method: 'POST',
      body: JSON.stringify({ question: 'What was the score in the 2011 World Cup final?' }),
    });
    must(res.body.refused === true, `it answered instead: "${res.body.answer}"`);
  });

  await check('a body that is not JSON returns 400', async () => {
    const res = await call<{ error: string }>('/api/auth/login', { method: 'POST', body: '{broken' });
    must(res.status === 400, `status ${res.status}`);
    must(res.body.error === 'bad_request', `error ${res.body.error}`);
  });

  await check('POST ask rejects an empty question with 400', async () => {
    const res = await call('/api/matches/demo/ask', { method: 'POST', body: JSON.stringify({ question: '' }) });
    must(res.status === 400, `status ${res.status}`);
  });

  // ---- POST /api/matches/:id/simulate ----
  await check('POST simulate with no token returns 401', async () => {
    const res = await call('/api/matches/nets/simulate', { method: 'POST', body: JSON.stringify({ balls: 1 }) });
    must(res.status === 401, `status ${res.status}`);
  });

  await check('POST simulate as a fan returns 403', async () => {
    const res = await call<{ error: string }>('/api/matches/nets/simulate', {
      method: 'POST',
      token,
      body: JSON.stringify({ balls: 1 }),
    });
    must(res.status === 403, `status ${res.status}`);
    must(res.body.error === 'not_admin', `error ${res.body.error}`);
  });

  if (adminEmail && adminPassword) {
    await check('POST simulate as the admin returns 200 {bowled, latestSeq}', async () => {
      const login = await call<{ token: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: adminEmail, password: adminPassword }),
      });
      must(login.status === 200, `the admin could not log in (${login.status})`);

      const res = await call<{ bowled: number; latestSeq: number }>('/api/matches/nets/simulate', {
        method: 'POST',
        token: login.body.token,
        body: JSON.stringify({ balls: 2 }),
      });
      must(res.status === 200, `status ${res.status}: ${JSON.stringify(res.body)}`);
      must(typeof res.body.bowled === 'number', 'bowled missing');
      must(typeof res.body.latestSeq === 'number', 'latestSeq missing');
    });

    await check('POST simulate on an unknown match returns 404', async () => {
      const login = await call<{ token: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: adminEmail, password: adminPassword }),
      });
      const res = await call('/api/matches/nope/simulate', {
        method: 'POST',
        token: login.body.token,
        body: JSON.stringify({ balls: 1 }),
      });
      must(res.status === 404, `status ${res.status}`);
    });
  } else {
    console.log('  skip ADMIN_EMAIL and ADMIN_PASSWORD are not set, so the admin rows are skipped');
  }

  // ---- The error shape, everywhere ----
  await check('every error is {"error": "...", "message": "..."}', async () => {
    const res = await call<{ error: string; message: string }>('/api/matches/nope/leaderboard');
    must(typeof res.body.error === 'string', 'no error code');
    must(typeof res.body.message === 'string', 'no message');
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failures.length > 0) {
    console.log('\nFailures:');
    for (const why of failures) console.log(`  - ${why}`);
  }
  process.exit(failed > 0 ? 1 : 0);
}

function wsBase(): string {
  return base.replace(/^http/, 'ws');
}

/**
 * Open a socket and collect `want` hello and ball messages, or give up after `timeoutMs`.
 * Fan counts, chat and over messages share the socket and may arrive between any two balls.
 */
function listen(url: string, want: number, timeoutMs: number): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const seen: unknown[] = [];

    const timer = setTimeout(() => {
      ws.close();
      if (seen.length >= want) resolve(seen);
      else reject(new Error(`only ${seen.length} of ${want} messages in ${timeoutMs}ms`));
    }, timeoutMs);

    ws.on('message', (data: Buffer) => {
      const message = JSON.parse(data.toString()) as { type?: string };
      if (message.type !== 'hello' && message.type !== 'ball') return;
      seen.push(message);
      if (seen.length >= want) {
        clearTimeout(timer);
        ws.close();
        resolve(seen);
      }
    });

    ws.on('error', (err: Error) => {
      clearTimeout(timer);
      reject(err);
    });

    ws.on('unexpected-response', (_req, res) => {
      clearTimeout(timer);
      reject(new Error(`the server answered the upgrade with ${res.statusCode}`));
    });
  });
}

void main().catch((err: Error) => {
  console.error('The contract run itself failed:', err);
  process.exit(1);
});
