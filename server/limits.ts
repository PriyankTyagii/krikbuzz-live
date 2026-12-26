// Rate limits that live in memory, per instance.
//
// These guard against a runaway client, not against a determined attacker, so memory is
// the right place: no database round trip on the hot path. The limits that must be exact
// (five chat messages per fan, one pick per over) are enforced in Postgres instead.
type Hit = { count: number; resetAt: number };

const buckets = new Map<string, Hit>();

/** Sweep old entries now and then, so a month of traffic does not grow the map. */
setInterval(() => {
  const now = Date.now();
  for (const [key, hit] of buckets) {
    if (hit.resetAt <= now) buckets.delete(key);
  }
}, 60_000).unref();

export type LimitResult = { ok: boolean; retryAfterSeconds: number };

/** Allow `max` hits per `windowMs` for a key. Returns how long to wait when it refuses. */
export function take(key: string, max: number, windowMs: number): LimitResult {
  const now = Date.now();
  const hit = buckets.get(key);

  if (!hit || hit.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfterSeconds: 0 };
  }

  if (hit.count >= max) {
    return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((hit.resetAt - now) / 1000)) };
  }

  hit.count += 1;
  return { ok: true, retryAfterSeconds: 0 };
}

/** Is this key already at its limit? Looks without counting. */
export function full(key: string, max: number): LimitResult {
  const hit = buckets.get(key);
  const left = hit ? hit.resetAt - Date.now() : 0;
  if (!hit || left <= 0 || hit.count < max) return { ok: true, retryAfterSeconds: 0 };
  return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil(left / 1000)) };
}

/** Forget a key, so a successful login clears the failed-login count. */
export function clear(key: string): void {
  buckets.delete(key);
}

/** The caller's identity for a limit: the signed-in user, or the IP when signed out. */
export function who(userId: string | undefined, ip: string | undefined): string {
  return userId ?? `ip:${ip ?? 'unknown'}`;
}

export const LIMITS = {
  /** 10 failed logins per email in 15 minutes. */
  failedLogin: { max: 10, windowMs: 15 * 60_000 },
  /** 200 sign-ups per IP per hour, so 50 at once from one IP all succeed. */
  signup: { max: 200, windowMs: 60 * 60_000 },
  /** Ask: 10 a minute per person, or per IP when signed out. */
  ask: { max: 10, windowMs: 60_000 },
  /** The raw model answering alone is dearer, so 3 a minute. */
  askRaw: { max: 3, windowMs: 60_000 },
  /** simulate bowls at most 12 extra balls a minute per match. */
  simulate: { max: 12, windowMs: 60_000 },
  /** Chat is counted in Postgres as well; this is the cheap first pass. */
  chat: { max: 5, windowMs: 10_000 },
} as const;
