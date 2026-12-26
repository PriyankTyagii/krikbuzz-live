// The /ws upgrade, the hello message, the heartbeat and the fan count.
//
// A plain WebSocket, not Socket.IO: the contract needs a client the judges can write
// themselves, and Socket.IO speaks its own protocol on top.
import type { Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { instanceName } from './config.ts';
import { skippedCount, startCursor, type Fan, type Feed } from './feed.ts';

/** Ping every 25 seconds, so a dead connection is noticed before a proxy drops it. */
const PING_MS = 25_000;

/** Tell every fan how many are watching, every 5 seconds. */
const FANS_MS = 5_000;

type Live = { ws: WebSocket; fan: Fan; feed: Feed; alive: boolean };

export type SocketHub = {
  readonly fanCount: number;
  /** Fans watching one match, for the writer's "is anyone watching?" question. */
  countFor(matchId: string): number;
  close(): void;
};

export function startSockets(
  server: Server,
  feeds: Map<string, Feed>,
): SocketHub {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 }); // fans only listen; nobody needs to send more
  const live = new Set<Live>();

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    const matchId = url.searchParams.get('matchId') ?? 'demo';
    const feed = feeds.get(matchId);
    if (!feed) {
      // 404 for an unknown match, as the contract says.
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      void join(ws, feed, url.searchParams.get('since'));
    });
  });

  async function join(ws: WebSocket, feed: Feed, sinceRaw: string | null): Promise<void> {
    // The fan may come from an instance that was a moment ahead of this one. Catch up first:
    // clamping `since` to a feed that is behind would send the fan a ball it already has.
    if (Number(sinceRaw) > feed.last) await feed.catchUp();
    const since = startCursor(sinceRaw, feed.last);
    const skipped = skippedCount(since, feed.last);

    ws.send(
      JSON.stringify({
        type: 'hello',
        matchId: feed.matchId,
        latestSeq: feed.last,
        from: since,
        skipped,
        instance: instanceName,
      }),
    );

    const fan = await feed.join(ws, since);
    const held: Live = { ws, fan, feed, alive: true };
    live.add(held);

    ws.on('pong', () => {
      held.alive = true;
    });
    ws.on('close', () => {
      feed.leave(fan);
      live.delete(held);
    });
    ws.on('error', () => {
      feed.leave(fan);
      live.delete(held);
    });
    // Clients do not send us anything, but a judge's client might. Ignore it quietly.
    ws.on('message', () => {});
  }

  const ping = setInterval(() => {
    for (const held of live) {
      if (!held.alive) {
        held.feed.leave(held.fan);
        live.delete(held);
        held.ws.terminate();
        continue;
      }
      held.alive = false;
      held.ws.ping();
    }
  }, PING_MS);
  ping.unref();

  const fansTick = setInterval(() => {
    for (const feed of feeds.values()) {
      feed.broadcast(JSON.stringify({ type: 'fans', count: feed.fanCount }));
    }
  }, FANS_MS);
  fansTick.unref();

  return {
    get fanCount() {
      return live.size;
    },
    countFor(matchId) {
      return feeds.get(matchId)?.fanCount ?? 0;
    },
    close() {
      clearInterval(ping);
      clearInterval(fansTick);
      // 1012 means "service restart", which tells a browser to come back.
      for (const held of live) held.ws.close(1012, 'restarting');
      wss.close();
    },
  };
}
