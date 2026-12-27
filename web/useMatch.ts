// Everything a page about one match needs: the live feed, the fan, their picks and reviews.
// The landing page and the match centre share it, so both show the same real match.
import { useCallback, useEffect, useState } from 'react';
import type { Ball } from '#shared/types.ts';
import { ApiError, calls, keepToken, savedToken, type MatchNow, type Review, type User } from './api.ts';
import { plural } from './innings.ts';
import { usePicks } from './predict/usePicks.ts';
import { useLive } from './useLive.ts';

export function useMatch(matchId: string) {
  const [user, setUser] = useState<User | null>(null);
  const [now, setNow] = useState<MatchNow | null>(null);
  const [review, setReview] = useState<{ review: Review; balls?: Ball[] } | null>(null);
  const [missing, setMissing] = useState(false);
  const live = useLive(matchId);

  useEffect(() => {
    if (!savedToken()) return;
    calls
      .me()
      .then((out) => setUser(out.user))
      .catch((err) => {
        // An expired login is forgotten; a dropped connection is not a reason to sign out.
        if (err instanceof ApiError && err.status === 401) keepToken(null);
      });
  }, []);

  // The snapshot goes stale as the game moves on, so refresh it each over.
  useEffect(() => {
    calls
      .match(matchId)
      .then(setNow)
      .catch((err) => {
        if (err instanceof ApiError && err.status === 404) setMissing(true);
      });
  }, [live.lastOver, matchId]);

  /**
   * Nobody fills in a form to make a pick. The first pick makes a guest account
   * quietly, and signing up later keeps its points.
   */
  const ensureUser = useCallback(async (): Promise<User> => {
    if (user) return user;
    if (savedToken()) {
      const known = await calls.me().catch(() => null);
      if (known) {
        setUser(known.user);
        return known.user;
      }
    }
    const made = await calls.guest();
    keepToken(made.token);
    setUser(made.user);
    return made.user;
  }, [user]);

  const picks = usePicks(matchId, live, now, user, ensureUser);

  // "Caught up" is good news, not a task, so it clears itself.
  const { caughtUp, clearCaughtUp } = live;
  useEffect(() => {
    if (caughtUp === null) return;
    const timer = window.setTimeout(clearCaughtUp, 8000);
    return () => window.clearTimeout(timer);
  }, [caughtUp, clearCaughtUp]);

  const openReview = useCallback((next: Review, balls?: Ball[]) => setReview({ review: next, balls }), []);
  const closeReview = useCallback(() => setReview(null), []);

  /** The balls behind an answer, taken from what this browser already holds. */
  const readBalls = useCallback(
    (seqs: number[]) => {
      const wanted = new Set(seqs);
      return live.balls.filter((b) => wanted.has(b.seq));
    },
    [live.balls],
  );

  /** R2: compare what the socket delivered with the same balls fetched over HTTP. */
  const reviewReconnect = useCallback(async () => {
    const got = live.receivedSeqs;
    const from = got.length > 0 ? got[0]! - 1 : 0;

    let fetched: number[] = [];
    let reachable = true;
    try {
      const out = await calls.balls(matchId, from);
      fetched = out.balls.map((b) => b.seq);
    } catch {
      reachable = false;
    }

    const gaps: number[] = [];
    for (let i = 1; i < got.length; i += 1) {
      if (got[i] !== got[i - 1]! + 1) gaps.push(got[i - 1]!);
    }
    const repeats = got.length - new Set(got).size;

    // Only compare against the stretch both sources cover: the socket may be ahead of HTTP.
    const first = got[0] ?? 0;
    const last = got[got.length - 1] ?? 0;
    const overlap = fetched.filter((s) => s >= first && s <= last);
    const missing = overlap.filter((s) => !got.includes(s));

    const checks = [
      {
        label: `${got.length} balls reached you`,
        ok: got.length > 0,
        detail: got.length > 0 ? 'That is every ball since you opened the match.' : 'No balls yet.',
        seqs: got.slice(-10),
      },
      {
        label: 'They came in the right order',
        ok: gaps.length === 0,
        detail: gaps.length === 0 ? 'No ball was skipped.' : `${plural(gaps.length, 'gap')} in the order.`,
      },
      {
        label: 'None came twice',
        ok: repeats === 0,
        detail: repeats === 0 ? 'You saw each ball once.' : `${plural(repeats, 'ball')} came more than once.`,
      },
      {
        label: 'They match the official record',
        ok: reachable && missing.length === 0,
        detail: !reachable
          ? 'We could not reach the record to compare. Try again.'
          : missing.length === 0
            ? `All ${overlap.length} match.`
            : `${plural(missing.length, 'ball')} never reached you.`,
        seqs: missing.slice(0, 10),
      },
    ];

    openReview({
      kind: 'reconnect',
      claim:
        live.caughtUp !== null
          ? `${plural(live.caughtUp, 'ball')} bowled while you were away. Did you get them all?`
          : 'Did every ball reach you?',
      checks,
      decision: checks.every((c) => c.ok) ? 'stands' : 'overturned',
    });
  }, [live.receivedSeqs, live.caughtUp, matchId, openReview]);

  return { matchId, missing, live, now, user, setUser, ensureUser, picks, review, openReview, closeReview, readBalls, reviewReconnect };
}

export type Match = ReturnType<typeof useMatch>;
