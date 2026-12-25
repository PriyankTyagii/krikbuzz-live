// The whole server: API, static web app and (from Phase 2) sockets, on one port.
import express from 'express';
import helmet from 'helmet';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, instanceName, isProd } from './config.ts';
import { isHealthy } from './liveness.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const app = express();

app.use(
  helmet({
    // The web app loads only its own files, so a tight policy costs nothing.
    contentSecurityPolicy: isProd
      ? { directives: { 'default-src': ["'self'"], 'connect-src': ["'self'", 'ws:', 'wss:'] } }
      : false,
    crossOriginEmbedderPolicy: false,
  }),
);
app.use(express.json({ limit: '16kb' }));

app.get('/api/health', (_req, res) => {
  if (!isHealthy()) {
    res.status(503).json({ error: 'stale', message: 'This instance has seen no new ball for 60 seconds.' });
    return;
  }
  res.json({ status: 'ok' });
});

// The built web app. Anything that is not an API or socket path serves index.html,
// so the browser's own routes work on a hard refresh.
app.use(express.static(join(root, 'dist'), { index: false, maxAge: isProd ? '1h' : 0 }));
app.get(/^\/(?!api\/|ws(\?|$)).*/, (_req, res) => {
  res.sendFile(join(root, 'dist', 'index.html'), (err) => {
    if (err) res.status(503).type('text/plain').send('Web app not built yet. Run: npm run build');
  });
});

app.use((_req, res) => {
  res.status(404).json({ error: 'not_found', message: 'No such endpoint.' });
});

const server = createServer(app);

server.listen(config.PORT, () => {
  console.log(`[${instanceName}] listening on ${config.PORT}`);
});

// Railway sends SIGTERM on every deploy. Shut down inside five seconds so no ball is half-written.
let closing = false;
function shutdown(signal: string): void {
  if (closing) return;
  closing = true;
  console.log(`[${instanceName}] ${signal}: shutting down`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
