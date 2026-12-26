// Password hashing, login tokens, and the two guards that read a role from the database.
//
// Roles live on the server. A `role` sent at sign-up is ignored, and the admin comes only
// from ADMIN_EMAIL. Admin routes read the role from the database, not from the token, so
// an old token cannot carry a role that has since been taken away.
import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { SignJWT, jwtVerify } from 'jose';
import { config } from './config.ts';
import { one } from './db.ts';

export type UserRow = {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
  kind: 'member' | 'guest' | 'test';
};

export type PublicUser = { id: string; email: string; name: string; role: string; kind: string };

export function publicUser(row: UserRow): PublicUser {
  return { id: row.id, email: row.email, name: row.name, role: row.role, kind: row.kind };
}

// The settings the spec tested: 19 MiB and two passes, which took 0.6 s for 50 at once
// against 3.5 s for scrypt. The async form means hashing never blocks the ball feed.
const ARGON2 = { parallelism: 1, tagLength: 32, memory: 19456, passes: 2 } as const;

function argon2Async(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2('argon2id', { message: password, nonce: salt, ...ARGON2 }, (err, tag) => {
      if (err) reject(err);
      else resolve(tag);
    });
  });
}

/** Stored as `argon2id$<salt hex>$<tag hex>`, so the salt travels with the hash. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const tag = await argon2Async(password, salt);
  return `argon2id$${salt.toString('hex')}$${tag.toString('hex')}`;
}

/**
 * Always does the same work, whether or not the stored hash parses, so a wrong email
 * and a wrong password take the same time. That is what M1.2 checks.
 */
export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  const saltHex = parts.length === 3 ? parts[1]! : randomBytes(16).toString('hex');
  const tagHex = parts.length === 3 ? parts[2]! : randomBytes(32).toString('hex');

  const tag = await argon2Async(password, Buffer.from(saltHex, 'hex'));
  const want = Buffer.from(tagHex, 'hex');
  if (tag.length !== want.length) return false;
  return timingSafeEqual(tag, want);
}

const secret = new TextEncoder().encode(config.JWT_SECRET);
const TOKEN_DAYS = '7d';

export async function signToken(userId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(TOKEN_DAYS)
    .sign(secret);
}

export async function readToken(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] });
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}

/** Express carries the signed-in user here. */
declare module 'express-serve-static-core' {
  interface Request {
    user?: UserRow;
  }
}

function bearer(req: Request): string | null {
  const header = req.header('authorization');
  if (!header?.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

/** Reads the user if a token is present, but lets the request through either way. */
export async function maybeUser(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const token = bearer(req);
  if (token) {
    const userId = await readToken(token);
    if (userId) {
      // The role comes from the database on every request, never from the token.
      req.user = await one<UserRow>(
        'SELECT id, email, name, role, kind FROM users WHERE id = $1',
        [userId],
      );
    }
  }
  next();
}

/** Predicting needs a fan, and a guest will do. Watching needs nobody. */
export function requireFan(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'not_signed_in', message: 'Sign in to do that.' });
    return;
  }
  next();
}

/** Chat needs a real account, so there is somebody behind every message. */
export function requireAccount(req: Request, res: Response, next: NextFunction): void {
  if (!req.user || req.user.kind === 'guest') {
    res.status(req.user ? 403 : 401).json({ error: 'not_signed_in', message: 'Sign in to chat.' });
    return;
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'not_signed_in', message: 'This needs the admin login.' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'not_admin', message: 'Only an admin can bowl by hand.' });
    return;
  }
  next();
}

/** Emails ending in @review.test get the kind `test` and stay off the leaderboards. */
export function kindForEmail(email: string): 'member' | 'test' {
  return email.toLowerCase().endsWith('@review.test') ? 'test' : 'member';
}
