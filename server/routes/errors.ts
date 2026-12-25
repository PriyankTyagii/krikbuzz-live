// Every error is {"error": "code", "message": "plain words"}.
import type { Response } from 'express';
import type { z } from 'zod';

/** The first thing Zod complained about, in words a fan could read. */
export function badRequest(res: Response, error: z.ZodError): void {
  const first = error.issues[0];
  const where = first?.path.join('.');
  const message = first
    ? `${first.message}${where ? ` (${where})` : ''}`
    : 'That request was not in the right shape.';
  res.status(400).json({ error: 'bad_request', message });
}

export function notFound(res: Response, what: string): void {
  res.status(404).json({ error: 'not_found', message: `No such ${what}.` });
}

export function tooMany(res: Response, code: string, message: string, retryAfterSeconds: number): void {
  res.set('Retry-After', String(retryAfterSeconds));
  res.status(429).json({ error: code, message });
}

/** Express 5 types a path parameter as `string | string[]`. Routes only ever want the one. */
export function param(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}
