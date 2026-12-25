// Health is about one question: is this instance still seeing balls?
// Railway restarts an instance whose health path keeps failing, so this is the self-repair switch.
import { config } from './config.ts';

const STALE_MS = 60_000;

let lastBallAt = Date.now(); // counted from start-up, per the spec
let watchingBalls = false; // turned on once a ball feed exists (Phase 2)

/** Called when the feed starts, so staleness begins to count against us. */
export function watchBalls(): void {
  watchingBalls = true;
  lastBallAt = Date.now();
}

/** Called by the feed for every ball this instance appends, from its clock or from another's. */
export function sawBall(): void {
  lastBallAt = Date.now();
}

export function lastBallSeenAt(): number {
  return lastBallAt;
}

export function isHealthy(): boolean {
  if (!watchingBalls) return true; // nothing to go stale yet
  if (config.NODE_ENV === 'test') return true;
  return Date.now() - lastBallAt < STALE_MS;
}
