// /api/status: who this instance is, and what it can see.
//
// The load test calls this five times, takes the fastest reply and uses its `serverTime`
// to correct the client's clock, because a ball's delay is measured against its `ts` and
// the two machines never agree exactly.
import { Router } from 'express';
import { instanceName } from '../config.ts';
import { query } from '../db.ts';
import { budgetLeft } from '../ai/llm.ts';
import { lastBallSeenAt } from '../liveness.ts';

export type StatusDeps = {
  isLeader(): boolean;
  fanCount(): number;
  busKind(): string;
  busConnected(): boolean;
};

export function statusRoutes(deps: StatusDeps): Router {
  const routes = Router();

  routes.get('/', async (_req, res) => {
    const matches = await query<{ id: string; last_seq: number; game_no: number }>(
      'SELECT id, last_seq, game_no FROM matches ORDER BY id',
    );

    let ai: Record<string, number> | null = null;
    try {
      ai = await budgetLeft();
    } catch {
      ai = null;
    }

    res.json({
      instance: instanceName,
      leader: deps.isLeader(),
      latestSeq: Object.fromEntries(matches.map((m) => [m.id, m.last_seq])),
      gameNo: Object.fromEntries(matches.map((m) => [m.id, m.game_no])),
      serverTime: Date.now(),
      lastBallSeenAt: lastBallSeenAt(),
      fans: deps.fanCount(),
      bus: { kind: deps.busKind(), connected: deps.busConnected() },
      aiCallsLeftToday: ai,
    });
  });

  return routes;
}
