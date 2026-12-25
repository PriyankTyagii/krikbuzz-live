// Wicket alerts by Web Push.
import { Router } from 'express';
import { z } from 'zod';
// web-push 4 is pure ESM with named exports and no default, though @types/web-push 3
// still declares one. Importing the names is both correct at runtime and clearer.
import { sendNotification, setVapidDetails } from 'web-push';
import { config } from '../config.ts';
import { query } from '../db.ts';
import { badRequest } from './errors.ts';

let ready = false;

export function setUpPush(): boolean {
  if (!config.VAPID_PUBLIC_KEY || !config.VAPID_PRIVATE_KEY || !config.VAPID_SUBJECT) {
    console.warn('[push] no VAPID keys, so wicket alerts are off');
    return false;
  }
  setVapidDetails(config.VAPID_SUBJECT, config.VAPID_PUBLIC_KEY, config.VAPID_PRIVATE_KEY);
  ready = true;
  return true;
}

const Subscribe = z.object({
  matchId: z.string().min(1).max(40),
  mode: z.enum(['next', 'every']).default('next'),
  subscription: z.object({
    endpoint: z.url(),
    keys: z.object({ p256dh: z.string().min(1), auth: z.string().min(1) }),
  }),
});

export const pushRoutes = Router();

pushRoutes.get('/key', (_req, res) => {
  res.json({ key: config.VAPID_PUBLIC_KEY || null, enabled: ready });
});

pushRoutes.post('/subscribe', async (req, res) => {
  const body = Subscribe.safeParse(req.body);
  if (!body.success) {
    badRequest(res, body.error);
    return;
  }

  await query(
    `INSERT INTO push_subscriptions (endpoint, match_id, user_id, keys, mode)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (endpoint) DO UPDATE SET mode = EXCLUDED.mode, match_id = EXCLUDED.match_id`,
    [
      body.data.subscription.endpoint,
      body.data.matchId,
      req.user?.id ?? null,
      JSON.stringify(body.data.subscription.keys),
      body.data.mode,
    ],
  );

  res.status(201).json({ subscribed: true, mode: body.data.mode });
});

pushRoutes.delete('/subscribe', async (req, res) => {
  const endpoint = z.object({ endpoint: z.string().min(1) }).safeParse(req.body);
  if (!endpoint.success) {
    badRequest(res, endpoint.error);
    return;
  }
  await query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint.data.endpoint]);
  res.status(204).end();
});

type SubRow = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  mode: 'next' | 'every';
};

/**
 * Tell subscribers about a wicket. At most one every two minutes per device, and a
 * "next wicket" subscription is used up once it has fired.
 */
export async function alertWicket(
  matchId: string,
  body: { title: string; body: string; url: string },
): Promise<number> {
  if (!ready) return 0;

  const subs = await query<SubRow>(
    `SELECT endpoint, keys, mode FROM push_subscriptions
     WHERE match_id = $1
       AND (last_sent_at IS NULL OR last_sent_at < now() - interval '2 minutes')`,
    [matchId],
  );

  let sent = 0;
  const payload = JSON.stringify(body);

  for (const sub of subs) {
    try {
      await sendNotification(
        { endpoint: sub.endpoint, keys: sub.keys },
        payload,
        { TTL: 120 },
      );
      sent += 1;

      if (sub.mode === 'next') {
        await query('DELETE FROM push_subscriptions WHERE endpoint = $1', [sub.endpoint]);
      } else {
        await query('UPDATE push_subscriptions SET last_sent_at = now() WHERE endpoint = $1', [sub.endpoint]);
      }
    } catch (err) {
      // 404 and 410 mean the browser threw the subscription away.
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await query('DELETE FROM push_subscriptions WHERE endpoint = $1', [sub.endpoint]);
      } else {
        console.warn('[push] send failed:', (err as Error).message);
      }
    }
  }

  return sent;
}
