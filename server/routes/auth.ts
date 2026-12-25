// Sign up, log in, the one-tap demo fan, and who am I.
//
// A wrong email and a wrong password get the same 401 and take the same time, because
// both paths run a full argon2 hash. Roles never come from the request.
import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.ts';
import { one } from '../db.ts';
import {
  checkPassword,
  hashPassword,
  kindForEmail,
  publicUser,
  requireFan,
  signToken,
  type UserRow,
} from '../auth.ts';
import { LIMITS, clear, take } from '../limits.ts';
import { badRequest } from './errors.ts';

const SignUp = z.object({
  email: z.email().max(200),
  password: z.string().min(8, 'Use 8 characters or more.').max(200),
  name: z.string().trim().min(1).max(60),
  // A `role` sent at sign-up is ignored. It is named here so it is clear that is deliberate.
  role: z.unknown().optional(),
});

const LogIn = z.object({
  email: z.string().max(200),
  password: z.string().max(200),
});

export const authRoutes = Router();

authRoutes.post('/signup', async (req, res) => {
  // 200 sign-ups per IP per hour, so 50 at once from one IP all succeed.
  const limit = take(`signup:${req.ip}`, LIMITS.signup.max, LIMITS.signup.windowMs);
  if (!limit.ok) {
    res.set('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({ error: 'too_many', message: 'Too many sign-ups from here. Try again later.' });
    return;
  }

  const body = SignUp.safeParse(req.body);
  if (!body.success) {
    badRequest(res, body.error);
    return;
  }

  // Emails are always stored in lower case, so the same address in a different
  // letter case is the same account.
  const email = body.data.email.toLowerCase().trim();
  const passwordHash = await hashPassword(body.data.password);

  try {
    const user = await one<UserRow>(
      `INSERT INTO users (email, name, password_hash, role, kind)
       VALUES ($1, $2, $3, 'fan', $4)
       RETURNING id, email, name, role, kind`,
      [email, body.data.name.trim(), passwordHash, kindForEmail(email)],
    );
    if (!user) throw new Error('insert returned nothing');

    res.status(201).json({ token: await signToken(user.id), user: publicUser(user) });
  } catch (err) {
    // 23505 is the unique violation on the email column.
    if ((err as { code?: string }).code === '23505') {
      res.status(409).json({ error: 'email_taken', message: 'That email already has an account.' });
      return;
    }
    throw err;
  }
});

authRoutes.post('/login', async (req, res) => {
  const body = LogIn.safeParse(req.body);
  if (!body.success) {
    badRequest(res, body.error);
    return;
  }

  const email = body.data.email.toLowerCase().trim();

  // 10 failed logins per email in 15 minutes.
  const limit = take(`login:${email}`, LIMITS.failedLogin.max, LIMITS.failedLogin.windowMs);
  if (!limit.ok) {
    res.set('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({ error: 'too_many', message: 'Too many attempts. Try again shortly.' });
    return;
  }

  const user = await one<UserRow & { password_hash: string }>(
    'SELECT id, email, name, role, kind, password_hash FROM users WHERE email = $1',
    [email],
  );

  // An unknown email still runs a full hash, so the two failures take the same time.
  const stored = user?.password_hash ?? 'no-such-user';
  const ok = await checkPassword(body.data.password, stored);

  if (!user || !ok) {
    res.status(401).json({ error: 'wrong_login', message: 'That email and password do not match.' });
    return;
  }

  clear(`login:${email}`);
  res.json({ token: await signToken(user.id), user: publicUser(user) });
});

/** One tap, no form. A visitor can make a pick within two taps. */
authRoutes.post('/guest', async (req, res) => {
  const limit = take(`guest:${req.ip}`, LIMITS.signup.max, LIMITS.signup.windowMs);
  if (!limit.ok) {
    res.set('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({ error: 'too_many', message: 'Too many sign-ups from here. Try again later.' });
    return;
  }

  const tag = Math.random().toString(36).slice(2, 8);
  const user = await one<UserRow>(
    `INSERT INTO users (email, name, password_hash, role, kind)
     VALUES ($1, $2, '', 'fan', 'guest')
     RETURNING id, email, name, role, kind`,
    [`guest-${tag}@krikbuzz.guest`, `Fan ${tag.slice(0, 4).toUpperCase()}`],
  );
  if (!user) throw new Error('guest insert returned nothing');

  res.status(201).json({ token: await signToken(user.id), user: publicUser(user) });
});

authRoutes.get('/me', requireFan, (req, res) => {
  res.json({ user: publicUser(req.user!) });
});

/** Create the admin from ADMIN_EMAIL at start-up, and keep its password current. */
export async function ensureAdmin(): Promise<void> {
  const email = config.ADMIN_EMAIL.toLowerCase().trim();
  if (!email || !config.ADMIN_PASSWORD) {
    console.warn('[auth] no ADMIN_EMAIL or ADMIN_PASSWORD set, so there is no admin account');
    return;
  }

  const hash = await hashPassword(config.ADMIN_PASSWORD);
  await one(
    `INSERT INTO users (email, name, password_hash, role, kind)
     VALUES ($1, 'Match Referee', $2, 'admin', 'member')
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'admin'`,
    [email, hash],
  );
  console.log(`[auth] admin is ${email}`);
}
