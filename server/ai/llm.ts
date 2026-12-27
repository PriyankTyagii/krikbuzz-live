// One file covers both providers, because Gemini and Groq both take the OpenAI-style
// request. No AI SDKs: a `fetch` and a Zod check is the whole client.
//
// askModel tries Gemini, then Groq. It returns checked JSON or null, and never throws.
// Every AI feature has a non-AI answer ready, so null is an ordinary outcome, not an error.
import type { z } from 'zod';
import { config } from '../config.ts';
import { one, query } from '../db.ts';

export type Provider = 'gemini' | 'groq';

type ProviderConfig = {
  url: string;
  model: string;
  key: string;
  limit: number;
  reasoningEffort: 'minimal' | 'low';
};

function providers(): Record<Provider, ProviderConfig> {
  return {
    gemini: {
      url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      model: 'gemini-3.5-flash-lite',
      key: config.GEMINI_API_KEY,
      limit: config.AI_LIMIT_GEMINI,
      reasoningEffort: 'minimal',
    },
    groq: {
      url: 'https://api.groq.com/openai/v1/chat/completions',
      model: 'openai/gpt-oss-20b',
      key: config.GROQ_API_KEY,
      limit: config.AI_LIMIT_GROQ,
      reasoningEffort: 'low',
    },
  };
}

/** After a 429, rest that provider until Retry-After, or for 60 seconds. */
const restingUntil = new Map<Provider, number>();

function isResting(p: Provider): boolean {
  return (restingUntil.get(p) ?? 0) > Date.now();
}

function rest(p: Provider, retryAfterHeader: string | null): void {
  const seconds = Number(retryAfterHeader);
  const ms = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 60_000;
  restingUntil.set(p, Date.now() + ms);
  console.warn(`[ai] ${p} is resting for ${Math.round(ms / 1000)}s`);
}

/** Calls are counted by US Pacific date, which is when the free tiers reset. */
export function pacificDay(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

async function callsToday(provider: Provider): Promise<number> {
  const row = await one<{ total: number }>(
    'SELECT COALESCE(SUM(calls), 0)::int AS total FROM ai_calls WHERE day = $1 AND provider = $2',
    [pacificDay(), provider],
  );
  return row?.total ?? 0;
}

async function countCall(provider: Provider, purpose: string): Promise<void> {
  await query(
    `INSERT INTO ai_calls (day, provider, purpose, calls) VALUES ($1, $2, $3, 1)
     ON CONFLICT (day, provider, purpose) DO UPDATE SET calls = ai_calls.calls + 1`,
    [pacificDay(), provider, purpose],
  );
}

/** What is left of today's budget, for /api/status. */
export async function budgetLeft(): Promise<Record<Provider, number>> {
  const all = providers();
  const [gemini, groq] = await Promise.all([callsToday('gemini'), callsToday('groq')]);
  return {
    gemini: Math.max(0, all.gemini.limit - gemini),
    groq: Math.max(0, all.groq.limit - groq),
  };
}

export type AskModelOptions<T> = {
  purpose: string;
  system: string;
  user: string;
  schema: z.ZodType<T>;
  /** The JSON schema sent to the provider. Every property required, additionalProperties false. */
  jsonSchema: Record<string, unknown>;
  timeoutMs?: number;
  /** A share of the daily budget this purpose may use, 0 to 1. */
  budgetShare?: number;
};

type Attempt = { format: 'json_schema' | 'json_object' };

/**
 * Try Gemini, then Groq. Returns checked JSON, or null if neither answered usefully.
 * Never throws: the caller always has a non-AI answer ready.
 */
export async function askModel<T>(options: AskModelOptions<T>): Promise<T | null> {
  const all = providers();

  for (const name of ['gemini', 'groq'] as const) {
    const p = all[name];
    if (!p.key) continue;
    if (isResting(name)) continue;

    const used = await callsToday(name);
    const allowed = Math.floor(p.limit * (options.budgetShare ?? 1));
    if (used >= allowed) {
      console.warn(`[ai] ${name} budget spent for ${options.purpose}: ${used}/${allowed}`);
      continue;
    }

    // If a provider rejects the schema, retry once asking only for an object.
    const attempts: Attempt[] = [{ format: 'json_schema' }, { format: 'json_object' }];
    for (const attempt of attempts) {
      // Counted before it is sent: a call that times out still uses up the free allowance.
      await countCall(name, options.purpose);
      const out = await callOnce(name, p, options, attempt);
      if (out.kind === 'ok') return out.value;
      if (out.kind === 'resting') break; // move to the next provider
      if (out.kind === 'failed') break;
      // 'bad_schema' falls through to the json_object attempt
    }
  }

  return null;
}

type CallOutcome<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'bad_schema' }
  | { kind: 'resting' }
  | { kind: 'failed' };

async function callOnce<T>(
  name: Provider,
  p: ProviderConfig,
  options: AskModelOptions<T>,
  attempt: Attempt,
): Promise<CallOutcome<T>> {
  const stop = AbortSignal.timeout(options.timeoutMs ?? 8000);

  const body = {
    model: p.model,
    messages: [
      { role: 'system', content: options.system },
      { role: 'user', content: options.user },
    ],
    reasoning_effort: p.reasoningEffort,
    response_format:
      attempt.format === 'json_schema'
        ? {
            type: 'json_schema',
            json_schema: { name: options.purpose, strict: true, schema: options.jsonSchema },
          }
        : { type: 'json_object' },
  };

  try {
    const res = await fetch(p.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${p.key}` },
      body: JSON.stringify(body),
      signal: stop,
    });

    if (res.status === 429) {
      rest(name, res.headers.get('retry-after'));
      return { kind: 'resting' };
    }

    if (res.status === 400 && attempt.format === 'json_schema') {
      // Most likely the schema was refused. Worth one retry as a plain object.
      return { kind: 'bad_schema' };
    }

    if (!res.ok) {
      console.warn(`[ai] ${name} returned ${res.status} for ${options.purpose}`);
      return { kind: 'failed' };
    }

    const payload = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const text = payload.choices?.[0]?.message?.content;
    if (!text) return { kind: 'failed' };

    const parsed = options.schema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      console.warn(`[ai] ${name} reply failed its schema for ${options.purpose}`);
      return attempt.format === 'json_schema' ? { kind: 'bad_schema' } : { kind: 'failed' };
    }

    return { kind: 'ok', value: parsed.data };
  } catch (err) {
    // A timeout, a dropped connection or unparseable JSON all land here.
    console.warn(`[ai] ${name} call failed for ${options.purpose}:`, (err as Error).message);
    return { kind: 'failed' };
  }
}

/** True when at least one provider could answer right now. */
export function anyProviderUp(): boolean {
  const all = providers();
  return (['gemini', 'groq'] as const).some((n) => all[n].key !== '' && !isResting(n));
}

/** The other provider, for a chat review that must be a second opinion. */
export function otherProvider(first: Provider): Provider {
  return first === 'gemini' ? 'groq' : 'gemini';
}

/** A cached verdict, looked up before any model is called. */
export async function cached<T>(key: string, schema: z.ZodType<T>): Promise<T | null> {
  const row = await one<{ value: unknown }>('SELECT value FROM ai_cache WHERE key = $1', [key]);
  if (!row) return null;
  const parsed = schema.safeParse(row.value);
  return parsed.success ? parsed.data : null;
}

export async function cache(key: string, value: unknown): Promise<void> {
  await query(
    `INSERT INTO ai_cache (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, created_at = now()`,
    [key, JSON.stringify(value)],
  );
}
