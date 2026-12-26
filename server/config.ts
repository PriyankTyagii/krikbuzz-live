// Every environment variable the server reads, parsed once at start-up.
import { z } from 'zod';

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATABASE_URL: z.string().default(''),
  REDIS_URL: z.string().default(''),
  JWT_SECRET: z.string().min(32).default('dev-only-secret-change-me-32-bytes-min'),
  ADMIN_EMAIL: z.string().default('admin@krikbuzz.test'),
  ADMIN_PASSWORD: z.string().default('bowl-it-fast-123'),
  GEMINI_API_KEY: z.string().default(''),
  GROQ_API_KEY: z.string().default(''),
  AI_LIMIT_GEMINI: z.coerce.number().int().nonnegative().default(450),
  AI_LIMIT_GROQ: z.coerce.number().int().nonnegative().default(90),
  VAPID_PUBLIC_KEY: z.string().default(''),
  VAPID_PRIVATE_KEY: z.string().default(''),
  VAPID_SUBJECT: z.string().default(''),
  FIREBASE_API_KEY: z.string().default(''),
  FIREBASE_AUTH_DOMAIN: z.string().default(''),
  FIREBASE_PROJECT_ID: z.string().default(''),
  FIREBASE_APP_ID: z.string().default(''),
  BALL_MS: z.coerce.number().int().positive().default(2500),
  INSTANCE: z.string().default(''),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Bad environment:', z.treeifyError(parsed.error));
  process.exit(1);
}

export const config = parsed.data;

// The defaults above are in a public repo. In production anyone could sign a token with them.
if (config.NODE_ENV === 'production') {
  if (!process.env.JWT_SECRET) {
    console.error('JWT_SECRET must be set in production.');
    process.exit(1);
  }
  // No password set means no admin account, never the default one.
  if (!process.env.ADMIN_PASSWORD) config.ADMIN_PASSWORD = '';
}

// A name for this process, so /api/status and the hello message can tell instances apart.
export const instanceName =
  config.INSTANCE || process.env.RAILWAY_REPLICA_ID?.slice(0, 8) || `local-${process.pid}`;

export const isProd = config.NODE_ENV === 'production';
