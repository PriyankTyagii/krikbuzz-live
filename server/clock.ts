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

/** How often the leader proves that the connection holding its lock still works. */
const LEADER_ALIVE_MS = 3_000;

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
  let client: pg.Client | undefined;
  let leader = false;
  let stopped = false;
  let checkedAt = 0;

  /** The lock lives on the connection, so losing one always means losing the other. */
  function drop(gone: pg.Client | undefined): void {
    if (!gone || gone !== client) return;
    client = undefined;
    leader = false;
    void gone.end().catch(() => {});
  }

  async function connect(): Promise<pg.Client> {
    const fresh = new pg.Client({
      connectionString: config.DATABASE_URL,
      connectionTimeoutMillis: 10_000,
      query_timeout: 5_000,
      keepAlive: true,
      ssl: config.DATABASE_URL.includes('proxy.rlwy.net') ? { rejectUnauthorized: false } : undefined,
    });
    // Without a listener, a database restart would crash the whole process.
    fresh.on('error', (err) => {
      console.warn(`[${instanceName}] leader connection dropped:`, err.message);
      drop(fresh);
    });
    fresh.on('end', () => drop(fresh));
    client = fresh;
    await fresh.connect();
    return fresh;
  }

  async function check(): Promise<void> {
    try {
      const on = client ?? (await connect());
      if (leader) {
        // Already bowling: just prove the connection holding the lock is alive.
        if (Date.now() - checkedAt < LEADER_ALIVE_MS) return;
        await on.query('SELECT 1');
        checkedAt = Date.now();
        return;
      }
      const got = await on.query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1) AS locked', [key]);
      const now = got.rows[0]?.locked === true;
      if (now && !leader) console.log(`[${instanceName}] took the ${name} lock: this instance bowls`);
      // The connection may have dropped while we waited for the answer.
      leader = now && client === on && !stopped;
      checkedAt = Date.now();
    } catch (err) {
      console.warn(`[${instanceName}] leader check failed:`, (err as Error).message);
      drop(client);
    }
  }

  // Keep asking, so a standby takes over about half a second after a leader dies.
  const ticker = everyTick(LEADER_RETRY_MS, check);

  return {
    get isLeader() {
      return leader;
    },
    async stop() {
      stopped = true;
      ticker.stop();
      leader = false;
      // Release on purpose, so a clean restart does not wait for a TCP timeout.
      const held = client;
      await held?.query('SELECT pg_advisory_unlock($1)', [key]).catch(() => {});
      drop(held);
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
