// Two pools, the migration runner, and the transaction helper.
//
// The clock gets a pool of its own, so a rush of picks or chat can never starve the
// one connection that bowls a ball.
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config } from './config.ts';

const here = dirname(fileURLToPath(import.meta.url));

// Postgres returns bigint as a string by default, because it does not fit a JS number.
// Our `seq` is a bigint and will never get near 2^53, so reading it as a number is safe.
pg.types.setTypeParser(20, (v) => Number(v));
// numeric, for the `value` column on asks.
pg.types.setTypeParser(1700, (v) => Number(v));

function poolFor(max: number): pg.Pool {
  const made = new pg.Pool({
    connectionString: config.DATABASE_URL,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    // Railway's public proxy needs TLS; its private network does not offer it.
    ssl: config.DATABASE_URL.includes('proxy.rlwy.net') ? { rejectUnauthorized: false } : undefined,
  });
  // An idle connection can drop when the database restarts. The pool replaces it on the next
  // query, but with no listener here Node would treat it as a crash.
  made.on('error', (err) => console.warn('[db] idle connection dropped:', err.message));
  return made;
}

/** Everything that serves a request. */
export const pool = poolFor(10);

/** Only the ball clock uses this, so bowling never queues behind a fan. */
export const clockPool = poolFor(2);

export type Sql = pg.Pool | pg.PoolClient;

/** A plain query. */
export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  values: readonly unknown[] = [],
  on: Sql = pool,
): Promise<T[]> {
  const result = await on.query<T>(text, values as unknown[]);
  return result.rows;
}

/** The first row, or undefined. */
export async function one<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  values: readonly unknown[] = [],
  on: Sql = pool,
): Promise<T | undefined> {
  const rows = await query<T>(text, values, on);
  return rows[0];
}

/**
 * Run a function inside one transaction. The client is released whatever happens,
 * which is the whole reason this helper exists.
 */
export async function transaction<T>(
  work: (sql: pg.PoolClient) => Promise<T>,
  from: pg.Pool = pool,
): Promise<T> {
  const client = await from.connect();
  try {
    await client.query('BEGIN');
    const out = await work(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** A Postgres advisory lock key from a name, so the lock reads as what it guards. */
export function lockKey(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i += 1) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // Keep it inside a signed 32-bit integer, which is what pg_advisory_lock takes.
  return h | 0;
}

const MIGRATION_LOCK = lockKey('krikbuzz:migrations');

/**
 * Run any migration this database has not seen, inside an advisory lock,
 * so two instances starting at once cannot both run them.
 */
export async function migrate(): Promise<string[]> {
  const applied: string[] = [];
  const client = await pool.connect();

  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS migrations (
        name       text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const dir = join(here, 'migrations');
    const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();

    for (const file of files) {
      const seen = await client.query('SELECT 1 FROM migrations WHERE name = $1', [file]);
      if (seen.rowCount) continue;

      const sql = await readFile(join(dir, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        applied.push(file);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${String(err)}`);
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]).catch(() => {});
    client.release();
  }

  return applied;
}

export async function closePools(): Promise<void> {
  await Promise.allSettled([pool.end(), clockPool.end()]);
}
