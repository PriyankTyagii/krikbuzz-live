// The fan's picks, held once and shared by the Live and Predict tabs.
import { useCallback, useEffect, useState } from 'react';
import type { Bucket } from '#shared/types.ts';
import { ApiError, calls, type MatchNow, type MyPick, type User } from '../api.ts';
import type { Live } from '../useLive.ts';

export type OpenOver = { gameNo: number; innings: number; over: number };

export type Picks = {
  open: OpenOver | null;
  mine: MyPick[];
  /** What the fan picked for the over that is open now. */
  picked: Bucket | null;
  sending: Bucket | null;
  problem: string | null;
  choose(bucket: Bucket): Promise<void>;
};

const same = (p: MyPick, o: OpenOver): boolean =>
  p.game_no === o.gameNo && p.innings === o.innings && p.over === o.over;

export function usePicks(
  matchId: string,
  live: Live,
  now: MatchNow | null,
  user: User | null,
  ensureUser: () => Promise<User>,
): Picks {
  const [mine, setMine] = useState<MyPick[]>([]);
  const [sending, setSending] = useState<Bucket | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // A socket message moves the open over on; until the first one, use what the page loaded.
  const open: OpenOver | null = live.openOver ?? now?.openOver ?? null;
  const userId = user?.id ?? null;

  const load = useCallback(async () => {
    try {
      setMine((await calls.myPicks(matchId)).predictions);
    } catch {
      /* keep what we have; the next over tries again */
    }
  }, [matchId]);

  useEffect(() => {
    if (userId) void load();
    else setMine([]);
  }, [userId, load]);

  useEffect(() => {
    if (userId && (live.lastOver?.event === 'scored' || live.lastOver?.event === 'void')) void load();
  }, [live.lastOver, userId, load]);

  useEffect(() => setProblem(null), [open?.gameNo, open?.innings, open?.over]);

  async function choose(bucket: Bucket): Promise<void> {
    if (!open || sending) return;
    setSending(bucket);
    setProblem(null);
    try {
      await ensureUser();
      await calls.predict(matchId, open.innings, open.over, bucket);
      await load();
    } catch (err) {
      setProblem(err instanceof ApiError ? err.message : 'Your pick was not saved. Check your connection and tap again.');
    } finally {
      setSending(null);
    }
  }

  const picked = (open && mine.find((p) => same(p, open))?.bucket) ?? null;
  return { open, mine, picked, sending, problem, choose };
}
