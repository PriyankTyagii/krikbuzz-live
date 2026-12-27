// The whole server: API, static web app and sockets, on one port.
//
// Start-up order matters. Migrations run first, then the match rows exist, then every
// feed is filled from Postgres, and only then does the socket listener open. A fan must
// never connect to a feed that has not caught up.
import compression from 'compression';
import express from 'express';
import helmet from 'helmet';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageAt } from '#shared/pages.ts';
import type { Ball, ScriptedBall } from '#shared/types.ts';
import { commentaryFor, writeAhead } from './ai/commentary.ts';
import { writeInningsSummary } from './ai/summary.ts';
import { maybeUser } from './auth.ts';
import { ballsSince, inningsRows, lastSeqOf, rowToScripted } from './balls.ts';
import { bowlBall } from './bowl.ts';
import { ballChannel, chatChannel, inningsChannel, makeBus, overChannel } from './bus.ts';
import { everyTick, followLeader } from './clock.ts';
import { config, instanceName, isProd } from './config.ts';
import { closePools, migrate, one, query } from './db.ts';
import { makeFeed, type Feed } from './feed.ts';
import { ensureGame, loadScript } from './games.ts';
import { isHealthy, watchBalls } from './liveness.ts';
import { askRoutes } from './routes/ask.ts';
import { authRoutes, ensureAdmin } from './routes/auth.ts';
import { chatJustPosted, chatRoutes } from './routes/chat.ts';
import { matchRoutes } from './routes/matches.ts';
import { predictionRoutes } from './routes/predictions.ts';
import { alertWicket, pushRoutes, setUpPush } from './routes/push.ts';
import { reviewRoutes } from './routes/reviews.ts';
import { statusRoutes } from './routes/status.ts';
import { startSockets } from './sockets.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** `demo` never stops. `nets` has no clock: an admin bowls it by hand. */
const MATCHES = [
  { id: 'demo', name: 'Krikbuzz Demo', autoplay: true },
  { id: 'nets', name: 'The Nets', autoplay: false },
] as const;

/** How often each feed asks Postgres whether it missed anything. */
const CATCH_UP_MS = 400;

/** How often chat is pushed, if there is anything new. */
const CHAT_MS = 300;

/** How often the writer tops up the commentary it has ready. */
const WRITER_MS = 15_000;

async function seedMatches(): Promise<void> {
  for (const match of MATCHES) {
    await query('INSERT INTO matches (id, name, autoplay) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING', [
      match.id,
      match.name,
      match.autoplay,
    ]);
    const row = await one<{ game_no: number }>('SELECT game_no FROM matches WHERE id = $1', [match.id]);
    await ensureGame(match.id, row?.game_no ?? 1);
  }
}

async function main(): Promise<void> {
  console.log(`[${instanceName}] starting`);

  if (!config.DATABASE_URL) {
    console.error('No DATABASE_URL. Copy .env.example to .env and fill it in.');
    process.exit(1);
  }

  const applied = await migrate();
  if (applied.length > 0) console.log(`[${instanceName}] migrations applied: ${applied.join(', ')}`);

  await seedMatches();
  await ensureAdmin();
  setUpPush();

  const bus = makeBus();
  const feeds = new Map<string, Feed>();

  // Fill every feed from Postgres BEFORE the server starts listening.
  for (const match of MATCHES) {
    const feed = makeFeed(match.id, {
      since: (after, limit) => ballsSince(match.id, after, limit),
      lastSeq: () => lastSeqOf(match.id),
    });
    await feed.prime();
    feeds.set(match.id, feed);
    console.log(`[${instanceName}] feed ${match.id} primed at ball ${feed.last}`);
  }

  // Every instance hears every ball, from whichever one bowled it.
  for (const match of MATCHES) {
    const feed = feeds.get(match.id)!;

    await bus.subscribe(ballChannel(match.id), (payload) => {
      try {
        const ball = JSON.parse(payload) as Ball;
        feed.hear(ball.seq, ball);
      } catch {
        // A message we cannot read is still a hint that we are behind.
        void feed.catchUp();
      }
    });
    await bus.subscribe(overChannel(match.id), (payload) => feed.broadcast(payload));
    await bus.subscribe(inningsChannel(match.id), (payload) => feed.broadcast(payload));
    await bus.subscribe(chatChannel(match.id), () => {
      pushChat(match.id).catch((err: Error) => console.warn('[chat] push failed:', err.message));
    });
  }

  // The safety net. Redis makes it fast; this makes it correct.
  const catchUpLoop = everyTick(CATCH_UP_MS, async () => {
    for (const match of MATCHES) {
      const feed = feeds.get(match.id)!;
      const top = await lastSeqOf(match.id);
      if (top > feed.last) feed.hear(top);
    }
  });

  // Chat is pushed in batches, not per message, because chat grows with fans squared.
  // Remember what was pushed for a minute, well past the ten seconds each read looks back.
  const pushedChat = new Map<number, number>();

  async function pushChat(matchId: string): Promise<void> {
    const feed = feeds.get(matchId);
    if (!feed || feed.fanCount === 0) return;
    // No await between the filter and the marking, so two pushes at once never repeat one.
    const messages = (await chatJustPosted(matchId)).filter((m) => !pushedChat.has(m.id));
    if (messages.length === 0) return;
    const now = Date.now();
    for (const m of messages) pushedChat.set(m.id, now);
    for (const [id, at] of pushedChat) if (now - at > 60_000) pushedChat.delete(id);
    feed.broadcast(JSON.stringify({ type: 'chat', messages }));
  }

  const chatLoop = everyTick(CHAT_MS, async () => {
    for (const match of MATCHES) await pushChat(match.id);
  });

  const leader = followLeader('demo');

  async function publishLeaderboard(matchId: string, feed: Feed | undefined): Promise<void> {
    const top = await query<{ name: string; points: number }>(
      `SELECT u.name, COALESCE(SUM(p.points), 0)::int AS points
       FROM predictions p JOIN users u ON u.id = p.user_id
       WHERE p.match_id = $1 AND u.kind <> 'test'
       GROUP BY u.name HAVING COUNT(*) FILTER (WHERE p.status = 'scored') > 0
       ORDER BY points DESC LIMIT 10`,
      [matchId],
    );
    const payload = JSON.stringify({ type: 'leaderboard', top });
    feed?.broadcast(payload);
    await bus.publish(overChannel(matchId), payload);
  }

  async function publishInningsSummary(
    matchId: string,
    ended: { gameNo: number; innings: number },
    feed: Feed | undefined,
  ): Promise<void> {
    try {
      const rows = await inningsRows(matchId, ended.gameNo, ended.innings);
      const script = await loadScript(matchId, ended.gameNo);
      const balls: ScriptedBall[] = rows.map(rowToScripted);
      const written = await writeInningsSummary(
        matchId,
        ended.gameNo,
        ended.innings,
        balls,
        rows.map((r) => r.seq),
        ended.innings === 1 ? script.teamA.code : script.teamB.code,
      );
      const payload = JSON.stringify({
        type: 'innings',
        gameNo: ended.gameNo,
        innings: ended.innings,
        ...written,
      });
      feed?.broadcast(payload);
      await bus.publish(inningsChannel(matchId), payload);
    } catch (err) {
      console.warn('[summary] failed:', (err as Error).message);
    }
  }

  /** Bowl one ball and tell everyone. The clock and `simulate` both come through here. */
  async function bowlOne(matchId: string): Promise<boolean> {
    const result = await bowlBall(matchId, ({ script, gameNo, ballIndex, ball }) =>
      commentaryFor(script, ballIndex, ball, matchId, gameNo),
    );
    if (!result) return false;

    const feed = feeds.get(matchId);

    // The instance that bowled adds the ball to its own feed, then announces it.
    feed?.hear(result.ball.seq, result.ball);
    await bus.publish(ballChannel(matchId), JSON.stringify(result.ball));

    for (const event of result.overEvents) {
      const payload = JSON.stringify({ type: 'over', ...event });
      feed?.broadcast(payload);
      await bus.publish(overChannel(matchId), payload);
    }

    if (result.leaderboardMoved) await publishLeaderboard(matchId, feed);

    // Alerts and the AI summary are slow and outside our control, so neither is waited for:
    // the next ball must go out on time whatever they do.
    if (result.ball.wicket) {
      void alertWicket(matchId, {
        title: `Wicket! ${result.ball.score.batting} ${result.ball.score.runs}-${result.ball.score.wickets}`,
        body: `${result.ball.wicket.playerOut} is out, ${result.ball.wicket.kind}, off ${result.ball.bowler}.`,
        url: `/live?match=${matchId}`,
      }).catch((err: Error) => console.warn('[push] wicket alert failed:', err.message));
    }

    if (result.inningsEnded) void publishInningsSummary(matchId, result.inningsEnded, feed);

    return true;
  }

  // The ball clock. Only the leader bowls; every other instance just listens.
  watchBalls();
  const ballClock = everyTick(config.BALL_MS, async () => {
    if (!leader.isLeader) return;
    await bowlOne('demo');
  });

  // The writer keeps lines ready for the overs ahead, but only while a fan is
  // watching: there is no point paying for commentary nobody will read.
  const writerLoop = everyTick(WRITER_MS, async () => {
    if (!leader.isLeader) return;
    const feed = feeds.get('demo');
    if (!feed || feed.fanCount === 0) return;

    const match = await one<{ game_no: number; next_ball: number }>(
      'SELECT game_no, next_ball FROM matches WHERE id = $1',
      ['demo'],
    );
    if (!match) return;

    const script = await loadScript('demo', match.game_no);
    const written = await writeAhead('demo', match.game_no, script, match.next_ball);
    if (written > 0) console.log(`[writer] ${written} lines ready`);
  });

  const app = express();

  app.use(
    helmet({
      contentSecurityPolicy: isProd
        ? {
            directives: {
              'default-src': ["'self'"],
              'connect-src': [
                "'self'",
                'ws:',
                'wss:',
                // Google sign-in, through Firebase.
                'https://identitytoolkit.googleapis.com',
                'https://securetoken.googleapis.com',
              ],
              'script-src': ["'self'", 'https://apis.google.com'],
              'frame-src': config.FIREBASE_AUTH_DOMAIN ? [`https://${config.FIREBASE_AUTH_DOMAIN}`] : ["'none'"],
              'img-src': ["'self'", 'data:'],
              'style-src': ["'self'", "'unsafe-inline'"],
            },
          }
        : false,
      crossOriginEmbedderPolicy: false,
      // The sign-in pop-up has to be able to report back to the page that opened it.
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    }),
  );
  // The script and the ball history shrink to about a quarter, which a phone on 4G feels.
  app.use(compression());
  app.use(express.json({ limit: '16kb' }));
  // Railway sits in front of us, so req.ip must read the forwarded header for rate limits.
  app.set('trust proxy', 1);
  app.use(maybeUser);

  app.get('/api/health', (_req, res) => {
    if (!isHealthy()) {
      res.status(503).json({ error: 'stale', message: 'This instance has seen no new ball for 60 seconds.' });
      return;
    }
    res.json({ status: 'ok' });
  });

  const knownMatch = (id: string): boolean => feeds.has(id);

  app.use('/api/auth', authRoutes);
  app.use(
    '/api/status',
    statusRoutes({
      isLeader: () => leader.isLeader,
      fanCount: () => [...feeds.values()].reduce((sum, f) => sum + f.fanCount, 0),
      busKind: () => bus.kind,
      busConnected: () => bus.connected,
    }),
  );
  app.use('/api/push', pushRoutes);
  app.use('/api/reviews', reviewRoutes);
  app.use('/api/matches', matchRoutes({ bowlOne, knownMatch }));
  app.use('/api/matches', predictionRoutes({ knownMatch }));
  app.use('/api/matches', chatRoutes({ knownMatch, announce: (id) => void bus.publish(chatChannel(id), '1') }));
  app.use('/api/matches', askRoutes({ knownMatch }));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not_found', message: 'No such endpoint.' });
  });

  // The built web app. Anything that is not an API or socket path serves index.html,
  // so the browser's own routes survive a hard refresh.
  // Vite puts a hash in every asset name, so those never change and can be kept for good.
  app.use('/assets', express.static(join(root, 'dist', 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
  app.use(express.static(join(root, 'dist'), { index: false, maxAge: 0 }));
  app.get(/^\/(?!api\/|ws(\?|$)).*/, (req, res) => {
    // The app draws its own "not found" page; the status tells browsers and search engines.
    if (!pageAt(req.path)) res.status(404);
    res.sendFile(join(root, 'dist', 'index.html'), (err) => {
      if (err) res.status(503).type('text/plain').send('Web app not built yet. Run: npm run build');
    });
  });

  // Express 5 hands errors thrown inside async routes to this, which is why
  // no route above needs its own try/catch.
  app.use((err: Error & { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    // Broken JSON or an oversized body is the caller's mistake, not a server error.
    if (err.status && err.status >= 400 && err.status < 500 && !res.headersSent) {
      res.status(err.status).json({ error: 'bad_request', message: 'That request could not be read.' });
      return;
    }
    console.error('[api]', err);
    if (res.headersSent) return;
    res.status(500).json({ error: 'server_error', message: 'Something went wrong on our side.' });
  });

  const server = createServer(app);
  const hub = startSockets(server, feeds);

  server.listen(config.PORT, () => {
    console.log(`[${instanceName}] listening on ${config.PORT}, bus is ${bus.kind}`);
  });

  // Railway sends SIGTERM on every deploy. Stop the clock, release the lock,
  // close the sockets with 1012 and be gone inside five seconds.
  let closing = false;
  async function shutdown(signal: string): Promise<void> {
    if (closing) return;
    closing = true;
    console.log(`[${instanceName}] ${signal}: shutting down`);

    ballClock.stop();
    writerLoop.stop();
    catchUpLoop.stop();
    chatLoop.stop();
    hub.close();
    for (const feed of feeds.values()) feed.stop();

    const closed = Promise.allSettled([leader.stop(), bus.close(), closePools()]);
    server.close();

    await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 4000))]);
    process.exit(0);
  }

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => console.error('[unhandled]', reason));
}

void main().catch((err: Error) => {
  console.error('Failed to start:', err);
  process.exit(1);
});
