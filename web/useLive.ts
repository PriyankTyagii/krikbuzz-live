// The browser half of the realtime promise.
//
// The socket carries its own cursor, because Railway spreads traffic at random with no
// sticky sessions: a reconnect can land on either instance, so the fan has to say where
// it got to. Three rules keep it honest:
//   1. A `seq` we already have is ignored, however it arrives.
//   2. A gap means something was missed, so reconnect from the last ball we really have.
//   3. Reconnect after 0.5, 1, 2, 4 then 8 seconds, each with jitter, so 50 fans coming
//      back from one restart do not arrive together.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Ball } from '#shared/types.ts';
import { calls, type ChatMessage } from './api.ts';

const BACKOFF_MS = [500, 1000, 2000, 4000, 8000] as const;

/** How many balls to hold. Two innings, so the live scorecard always has all of this one. */
const KEEP = 300;

/** How many older balls a fresh visitor starts with: always at least one whole innings. */
const SEED = 150;

export type OverMessage = {
  type: 'over';
  event: 'opened' | 'locked' | 'scored' | 'void';
  gameNo: number;
  innings: number;
  over: number;
  seal: string;
  runs?: number;
  bucket?: string;
  salt?: string;
  codes?: string;
};

export type InningsMessage = {
  type: 'innings';
  gameNo: number;
  innings: number;
  summary: string;
  highlights: { kind: string; text: string; seqs: number[] }[];
  source: string;
};

export type Hello = {
  type: 'hello';
  matchId: string;
  latestSeq: number;
  from: number;
  skipped: number;
  instance: string;
};

export type Connection = 'connecting' | 'live' | 'offline' | 'unplugged';

export type Live = {
  connection: Connection;
  balls: Ball[];
  latest: Ball | null;
  /** Set after a reconnect that filled a gap, so the UI can say "Caught up: 7 balls". */
  caughtUp: number | null;
  clearCaughtUp(): void;
  lastOver: OverMessage | null;
  openOver: OverMessage | null;
  leaderboardTop: { name: string; points: number }[] | null;
  chat: ChatMessage[];
  innings: InningsMessage | null;
  fans: number;
  instance: string | null;
  /** Seconds until the next attempt, for the "Trying again in 4 s" message. */
  retryIn: number;
  /** The "Lose network" switch in the header. */
  unplugged: boolean;
  setUnplugged(value: boolean): void;
  /** Every seq this browser has received, in order. The reconnect review reads this. */
  receivedSeqs: number[];
};

export function useLive(matchId: string): Live {
  const [connection, setConnection] = useState<Connection>('connecting');
  const [balls, setBalls] = useState<Ball[]>([]);
  const [caughtUp, setCaughtUp] = useState<number | null>(null);
  const [lastOver, setLastOver] = useState<OverMessage | null>(null);
  const [openOver, setOpenOver] = useState<OverMessage | null>(null);
  const [leaderboardTop, setLeaderboardTop] = useState<{ name: string; points: number }[] | null>(null);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [innings, setInnings] = useState<InningsMessage | null>(null);
  const [fans, setFans] = useState(0);
  const [instance, setInstance] = useState<string | null>(null);
  const [retryIn, setRetryIn] = useState(0);
  const [unplugged, setUnplugged] = useState(false);

  // Refs, not state: the socket handlers must read the current value without
  // re-subscribing, and a cursor that lags by a render would replay balls.
  const cursor = useRef(0);
  const seen = useRef<Set<number>>(new Set());
  const order = useRef<number[]>([]);
  const attempt = useRef(0);
  const socket = useRef<WebSocket | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const countdown = useRef<number | undefined>(undefined);
  const unpluggedRef = useRef(false);

  const take = useCallback((ball: Ball) => {
    // Rule 1: a ball we already have is ignored, however it reached us.
    if (seen.current.has(ball.seq)) return;
    seen.current.add(ball.seq);
    order.current.push(ball.seq);
    if (ball.seq > cursor.current) cursor.current = ball.seq;

    setBalls((held) => {
      const next = [...held, ball].sort((a, b) => a.seq - b.seq);
      return next.length > KEEP ? next.slice(next.length - KEEP) : next;
    });
  }, []);

  /**
   * Older balls for a fresh visitor, over HTTP. They fill the screen only: `seen` and
   * `order` record what the socket delivered, which is what the reconnect review checks.
   */
  const seed = useCallback(
    async (latestSeq: number) => {
      const from = Math.max(0, latestSeq - SEED);
      const out = await calls.balls(matchId, from);
      setBalls((held) => {
        const have = new Set(held.map((b) => b.seq));
        const older = out.balls.filter((b) => b.seq <= latestSeq && !have.has(b.seq));
        return [...older, ...held].sort((a, b) => a.seq - b.seq).slice(-KEEP);
      });
    },
    [matchId],
  );

  const connect = useCallback(() => {
    if (unpluggedRef.current) return;

    window.clearTimeout(timer.current);
    window.clearInterval(countdown.current);
    setRetryIn(0);

    const where = new URL('/ws', window.location.href);
    where.protocol = where.protocol === 'https:' ? 'wss:' : 'ws:';
    where.searchParams.set('matchId', matchId);
    // Only send `since` once we actually have a ball; a fresh tab means "from now".
    if (cursor.current > 0) where.searchParams.set('since', String(cursor.current));

    setConnection(balls.length > 0 ? 'connecting' : 'connecting');
    const ws = new WebSocket(where);
    socket.current = ws;

    ws.onopen = () => {
      attempt.current = 0;
      setConnection('live');
    };

    ws.onmessage = (event: MessageEvent<string>) => {
      let message: { type?: string };
      try {
        message = JSON.parse(event.data) as { type?: string };
      } catch {
        return;
      }

      switch (message.type) {
        case 'hello': {
          const hello = message as Hello;
          setInstance(hello.instance);
          // What the fan missed while away, which is what the reconnect review checks.
          if (hello.skipped > 0) setCaughtUp(hello.skipped);
          if (cursor.current === 0 && hello.latestSeq > 0) {
            // Remember where we came in, so a drop before the first ball still catches up.
            cursor.current = hello.latestSeq;
            void seed(hello.latestSeq).catch(() => {});
          }
          break;
        }
        case 'ball':
          take(message as Ball);
          break;
        case 'over': {
          const over = message as OverMessage;
          if (over.event === 'opened') setOpenOver(over);
          else setLastOver(over);
          break;
        }
        case 'leaderboard':
          setLeaderboardTop((message as { top: { name: string; points: number }[] }).top);
          break;
        case 'chat':
          setChat((held) => {
            const incoming = (message as { messages: ChatMessage[] }).messages;
            const known = new Set(held.map((m) => m.id));
            const fresh = incoming.filter((m) => !known.has(m.id));
            const next = [...held, ...fresh];
            return next.length > 200 ? next.slice(next.length - 200) : next;
          });
          break;
        case 'innings':
          setInnings(message as InningsMessage);
          break;
        case 'fans':
          setFans((message as { count: number }).count);
          break;
        default:
          break;
      }
    };

    const retry = (): void => {
      socket.current = null;
      if (unpluggedRef.current) {
        setConnection('unplugged');
        return;
      }
      setConnection('offline');

      // Rule 3: 0.5, 1, 2, 4, then 8 seconds, each with jitter.
      const step = BACKOFF_MS[Math.min(attempt.current, BACKOFF_MS.length - 1)]!;
      attempt.current += 1;
      const wait = step + Math.floor(Math.random() * step * 0.3);

      setRetryIn(Math.ceil(wait / 1000));
      countdown.current = window.setInterval(() => {
        setRetryIn((left) => (left > 1 ? left - 1 : 0));
      }, 1000);

      timer.current = window.setTimeout(connect, wait);
    };

    ws.onclose = retry;
    ws.onerror = () => ws.close();
    // `balls.length` is only read for the first connection state, so it is not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchId, take, seed]);

  useEffect(() => {
    connect();
    return () => {
      window.clearTimeout(timer.current);
      window.clearInterval(countdown.current);
      const ws = socket.current;
      socket.current = null;
      if (ws) {
        ws.onclose = null; // do not schedule a retry for a socket we are closing on purpose
        ws.close();
      }
    };
  }, [connect]);

  // Rule 2: a gap in what we hold means something was missed, so go back and get it.
  useEffect(() => {
    if (balls.length < 2) return;
    const newest = balls[balls.length - 1]!.seq;
    const before = balls[balls.length - 2]!.seq;
    if (newest === before + 1) return;

    // Reconnecting from the last ball BELOW the gap makes the server replay the hole.
    cursor.current = before;
    const ws = socket.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.close();
  }, [balls]);

  const pull = useCallback((value: boolean) => {
    unpluggedRef.current = value;
    setUnplugged(value);

    if (value) {
      window.clearTimeout(timer.current);
      window.clearInterval(countdown.current);
      const ws = socket.current;
      socket.current = null;
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
      setConnection('unplugged');
      return;
    }

    attempt.current = 0;
    connect();
  }, [connect]);

  const clearCaughtUp = useCallback(() => setCaughtUp(null), []);

  const latest = balls.length > 0 ? balls[balls.length - 1]! : null;
  const receivedSeqs = useMemo(() => [...order.current], [balls]);

  return {
    connection,
    balls,
    latest,
    caughtUp,
    clearCaughtUp,
    lastOver,
    openOver,
    leaderboardTop,
    chat,
    innings,
    fans,
    instance,
    retryIn,
    unplugged,
    setUnplugged: pull,
    receivedSeqs,
  };
}
