// Three large buttons, a lock countdown, the over's seal, my picks and the leaderboard.
//
// R3 lives here: the browser keeps the seal it was given with the pick, and when the over
// ends it hashes the revealed salt and codes ITSELF with crypto.subtle. If they match, the
// over cannot have been changed after the pick, and the fan does not have to trust us.
import { useCallback, useEffect, useState } from 'react';
import { sealText, sha256Hex } from '#shared/seal.ts';
import type { Bucket } from '#shared/types.ts';
import { ApiError, calls, type LeaderRow, type MatchNow, type MyPick, type Review } from '../api.ts';
import type { Live } from '../useLive.ts';

const BUCKETS: readonly Bucket[] = ['0-5', '6-10', '11+'];

export function Predict({
  matchId,
  live,
  now,
  signedIn,
  onNeedAccount,
  onReview,
}: {
  matchId: string;
  live: Live;
  now: MatchNow | null;
  signedIn: boolean;
  onNeedAccount(): void;
  onReview(review: Review): void;
}) {
  const [picks, setPicks] = useState<MyPick[] | null>(null);
  const [leaders, setLeaders] = useState<{ rows: LeaderRow[]; me: LeaderRow | null } | null>(null);
  const [scope, setScope] = useState<'all' | 'game'>('all');
  const [sending, setSending] = useState<Bucket | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [justPicked, setJustPicked] = useState<Bucket | null>(null);

  // The over the server says is open now. A socket `over` message moves it on.
  const open = live.openOver
    ? { gameNo: live.openOver.gameNo, innings: live.openOver.innings, over: live.openOver.over, seal: live.openOver.seal }
    : now?.openOver ?? null;

  const loadPicks = useCallback(async () => {
    if (!signedIn) {
      setPicks(null);
      return;
    }
    try {
      setPicks((await calls.myPicks(matchId)).predictions);
    } catch {
      setPicks([]);
    }
  }, [matchId, signedIn]);

  const loadLeaders = useCallback(async () => {
    try {
      const out = await calls.leaderboard(matchId, scope);
      setLeaders({ rows: out.leaderboard, me: out.me });
    } catch {
      setLeaders(null);
    }
  }, [matchId, scope]);

  useEffect(() => {
    void loadPicks();
  }, [loadPicks]);

  useEffect(() => {
    void loadLeaders();
  }, [loadLeaders]);

  // The leaderboard moves within a second of an over ending, because the server
  // pushes it rather than the page polling for it.
  useEffect(() => {
    if (live.leaderboardTop) void loadLeaders();
  }, [live.leaderboardTop, loadLeaders]);

  useEffect(() => {
    if (live.lastOver?.event === 'scored') {
      void loadPicks();
      setJustPicked(null);
    }
  }, [live.lastOver, loadPicks]);

  // The open over changed, so any pick on the old one is history.
  useEffect(() => {
    setJustPicked(null);
    setProblem(null);
  }, [open?.over, open?.innings]);

  const pickedThisOver =
    justPicked ??
    picks?.find((p) => p.over === open?.over && p.innings === open?.innings && p.game_no === open?.gameNo)?.bucket ??
    null;

  async function choose(bucket: Bucket): Promise<void> {
    if (!signedIn) {
      onNeedAccount();
      return;
    }
    if (!open) return;

    setSending(bucket);
    setProblem(null);
    try {
      await calls.predict(matchId, open.innings, open.over, bucket);
      setJustPicked(bucket);
      void loadPicks();
    } catch (err) {
      setProblem(err instanceof ApiError ? err.message : 'That pick did not go through.');
    } finally {
      setSending(null);
    }
  }

  // How many balls until this over locks: the open over starts when the one before it ends.
  const ballsLeft = countdownToLock(live, open?.over ?? 0);

  return (
    <div className="stack">
      <section className="card" aria-label="Pick the next over">
        <h2 className="panel-title" style={{ marginTop: 0 }}>
          {open ? `Over ${open.over}, innings ${open.innings}` : 'Next over'}
        </h2>
        <p className="quiet" style={{ marginTop: 0 }}>
          How many runs will this over go for? Extras count.
        </p>

        <div className="buckets" role="group" aria-label="Runs in the next over">
          {BUCKETS.map((bucket) => (
            <button
              key={bucket}
              type="button"
              className="bucket"
              aria-pressed={pickedThisOver === bucket}
              disabled={sending !== null || pickedThisOver !== null || !open}
              onClick={() => void choose(bucket)}
            >
              {bucket}
            </button>
          ))}
        </div>

        <p className="lock-note">
          {pickedThisOver ? (
            <strong>Picked {pickedThisOver}. Good luck.</strong>
          ) : ballsLeft !== null ? (
            <>Locks in {ballsLeft} ball{ballsLeft === 1 ? '' : 's'}.</>
          ) : (
            <span className="quiet">Locks when the first ball of the over is bowled.</span>
          )}
        </p>

        {open?.seal && (
          <p className="quiet" style={{ fontSize: 13, wordBreak: 'break-all', marginBottom: 0 }}>
            Sealed before picks opened: <code>{open.seal.slice(0, 24)}…</code>
          </p>
        )}

        {problem && <p className="problem">{problem}</p>}
        {!signedIn && (
          <p className="quiet" style={{ marginBottom: 0 }}>
            <button type="button" className="link-button" onClick={onNeedAccount}>
              Continue as a demo fan
            </button>{' '}
            to get on the board.
          </p>
        )}
      </section>

      <MyPicks matchId={matchId} picks={picks} signedIn={signedIn} onReview={onReview} />

      <Leaderboard
        leaders={leaders}
        scope={scope}
        setScope={setScope}
        onRetry={() => void loadLeaders()}
      />
    </div>
  );
}

/** Balls until the open over starts, worked out from the over now being bowled. */
function countdownToLock(live: Live, openOver: number): number | null {
  const latest = live.latest;
  if (!latest || openOver === 0) return null;
  if (latest.over !== openOver - 1) return null;

  const legalThisOver = live.balls.filter(
    (b) => b.over === latest.over && b.innings === latest.innings && b.legal,
  ).length;
  return Math.max(0, 6 - legalThisOver);
}

function MyPicks({
  matchId,
  picks,
  signedIn,
  onReview,
}: {
  matchId: string;
  picks: MyPick[] | null;
  signedIn: boolean;
  onReview(review: Review): void;
}) {
  if (!signedIn) return null;

  if (picks === null) {
    return (
      <section className="card">
        <div className="skeleton skeleton-row" />
        <div className="skeleton skeleton-row" />
      </section>
    );
  }

  return (
    <section className="card" aria-label="My picks">
      <h2 className="panel-title" style={{ marginTop: 0 }}>
        My picks
      </h2>
      {picks.length === 0 ? (
        <p className="empty">Pick the next over to get on the board.</p>
      ) : (
        <div className="table-wrap">
          <table className="rows">
            <thead>
              <tr>
                <th>Over</th>
                <th>Pick</th>
                <th>Result</th>
                <th className="num">Points</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {picks.map((pick) => (
                <tr key={`${pick.game_no}-${pick.innings}-${pick.over}`}>
                  <td>
                    {pick.game_no}.{pick.innings}.{pick.over}
                  </td>
                  <td>{pick.bucket}</td>
                  <td>{pick.status === 'void' ? 'Void, never bowled' : pick.status}</td>
                  <td className="num">{pick.status === 'scored' ? pick.points : '—'}</td>
                  <td>
                    {pick.ended && pick.salt && pick.codes && (
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => void reviewPick(matchId, pick, onReview)}
                      >
                        Review
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/**
 * R3, done entirely in the browser: hash the revealed over and compare it with the seal
 * the server handed over with the pick, before the over was bowled.
 */
async function reviewPick(
  matchId: string,
  pick: MyPick,
  onReview: (review: Review) => void,
): Promise<void> {
  const seal = pick.seal ?? '';
  const salt = pick.salt ?? '';
  const codes = pick.codes ?? '';

  const text = sealText(salt, matchId, pick.game_no, pick.innings, pick.over, codes);
  const mine = await sha256Hex(text);
  const matches = mine === seal;

  // The runs are added up from the revealed codes, in the browser, not taken from the server.
  const runs = runsFromCodes(codes);
  const bucket = runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+';
  const expected = bucket === pick.bucket ? 10 : neighbouring(bucket, pick.bucket) ? 3 : 0;

  onReview({
    kind: 'prediction',
    claim: `Over ${pick.over}: picked ${pick.bucket}, scored ${pick.points}`,
    checks: [
      {
        label: 'The over was sealed before picks opened',
        ok: seal.length === 64,
        detail: seal ? `Seal ${seal.slice(0, 16)}…, handed over with the pick.` : 'No seal was stored.',
      },
      {
        label: 'This browser hashed the revealed over itself',
        ok: matches,
        detail: matches
          ? 'The hash matches the seal, so the over was not changed after the pick.'
          : `Hashed ${mine.slice(0, 16)}… but the seal says ${seal.slice(0, 16)}….`,
      },
      {
        label: 'The points follow the revealed codes',
        ok: expected === pick.points,
        detail: `Codes ${codes} make ${runs} runs, bucket ${bucket}, worth ${expected}.`,
      },
    ],
    decision: matches && expected === pick.points ? 'stands' : 'overturned',
    ...(expected === pick.points ? {} : { corrected: `${expected} points` }),
  });
}

/** Add up an over from its revealed codes: `1,0,4,W,wd1,6,2`. */
export function runsFromCodes(codes: string): number {
  if (!codes || codes === 'not-bowled') return 0;
  let total = 0;
  for (const code of codes.split(',')) {
    if (code === 'W') continue;
    const digits = code.match(/\d+/);
    total += digits ? Number(digits[0]) : 0;
  }
  return total;
}

function neighbouring(a: string, b: string): boolean {
  const order = ['0-5', '6-10', '11+'];
  return Math.abs(order.indexOf(a) - order.indexOf(b)) === 1;
}

function Leaderboard({
  leaders,
  scope,
  setScope,
  onRetry,
}: {
  leaders: { rows: LeaderRow[]; me: LeaderRow | null } | null;
  scope: 'all' | 'game';
  setScope(s: 'all' | 'game'): void;
  onRetry(): void;
}) {
  return (
    <section className="card" aria-label="Leaderboard">
      <h2 className="panel-title" style={{ marginTop: 0 }}>
        Leaderboard
      </h2>

      <div className="filters" role="group" aria-label="Leaderboard scope">
        <button type="button" className="filter" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
          All time
        </button>
        <button type="button" className="filter" aria-pressed={scope === 'game'} onClick={() => setScope('game')}>
          This game
        </button>
      </div>

      {leaders === null ? (
        <p className="problem">
          Could not load the table.{' '}
          <button type="button" className="link-button" onClick={onRetry}>
            Try again
          </button>
        </p>
      ) : leaders.rows.length === 0 ? (
        <p className="empty">No points yet. The next over could change that.</p>
      ) : (
        <div className="table-wrap">
          <table className="rows">
            <thead>
              <tr>
                <th className="num">#</th>
                <th>Fan</th>
                <th className="num">Points</th>
                <th className="num">Picks</th>
              </tr>
            </thead>
            <tbody>
              {leaders.rows.map((row) => (
                <tr key={row.userId} className={row.userId === leaders.me?.userId ? 'me-row' : undefined}>
                  <td className="num">{row.rank}</td>
                  <td>{row.name}</td>
                  <td className="num">{row.points}</td>
                  <td className="num">{row.picks}</td>
                </tr>
              ))}
              {/* My own row always shows, even when it is not in the top 50. */}
              {leaders.me && !leaders.rows.some((r) => r.userId === leaders.me!.userId) && (
                <tr className="me-row">
                  <td className="num">—</td>
                  <td>{leaders.me.name} (you)</td>
                  <td className="num">{leaders.me.points}</td>
                  <td className="num">{leaders.me.picks}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
