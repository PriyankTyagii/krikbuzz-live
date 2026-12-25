// The leader lock and the 2.5 second tick.
//
// Only the instance holding a Postgres advisory lock bowls. The lock sits on a
// connection of its own: if the process dies, the connection drops and Postgres frees
// the lock, so the other instance picks it up on its next try. If two ever tried
// anyway, the primary key (match_id, seq) would stop the second.
import pg from 'pg';
import { config, instanceName } from './config.ts';
import { lockKey } from './db.ts';

/** How often a standby instance asks whether the lock has freed up. */
const LEADER_RETRY_MS = 500;

export type Leader = {
  readonly isLeader: boolean;
  stop(): Promise<void>;
};

/**
 * Hold a session-level advisory lock for as long as this process lives.
 * `pg_try_advisory_lock` never waits, so a standby never blocks a connection.
 */
export function followLeader(name: string): Leader {
  const key = lockKey(`krikbuzz:leader:${name}`);
  const client = new pg.Client({
    connectionString: config.DATABASE_URL,
    ssl: config.DATABASE_URL.includes('proxy.rlwy.net') ? { rejectUnauthorized: false } : undefined,
  });

  let leader = false;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;

  async function tryTakeIt(): Promise<void> {
    if (stopped) return;
    try {
      const got = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1) AS locked', [key]);
      const now = got.rows[0]?.locked === true;
      if (now && !leader) console.log(`[${instanceName}] took the ${name} lock: this instance bowls`);
      leader = now;
    } catch (err) {
      // A dropped connection means we are certainly not the leader any more.
      leader = false;
      console.warn(`[${instanceName}] leader check failed:`, (err as Error).message);
    }
  }

  const ready = client
    .connect()
    .then(tryTakeIt)
    .catch((err: Error) => {
      console.warn(`[${instanceName}] leader connection failed:`, err.message);
    });

  void ready.then(() => {
    if (stopped) return;
    // Keep asking, so a standby takes over about half a second after a leader dies.
    timer = setInterval(() => {
      if (!leader) void tryTakeIt();
    }, LEADER_RETRY_MS);
    timer.unref();
  });

  return {
    get isLeader() {
      return leader;
    },
    async stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      leader = false;
      // Release on purpose, so a clean restart does not wait for a TCP timeout.
      await client.query('SELECT pg_advisory_unlock($1)', [key]).catch(() => {});
      await client.end().catch(() => {});
    },
  };
}

export type Ticker = { stop(): void };

/**
 * Run `work` every `everyMs`, but never two at once and never drifting.
 * A tick that takes longer than the gap simply starts the next one late.
 */
export function everyTick(everyMs: number, work: () => Promise<void>): Ticker {
  let stopped = false;
  let running = false;

  const timer = setInterval(() => {
    if (stopped || running) return;
    running = true;
    void work()
      .catch((err: Error) => console.warn('[tick] failed:', err.message))
      .finally(() => {
        running = false;
      });
  }, everyMs);
  timer.unref();

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
