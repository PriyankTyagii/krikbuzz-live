// Pick the next over, see how the last one went, and climb the table.
import { useCallback, useEffect, useState } from 'react';
import { sealText, sha256Hex } from '#shared/seal.ts';
import type { Bucket } from '#shared/types.ts';
import { calls, type LeaderRow, type MyPick, type Review } from '../api.ts';
import { plural, range } from '../innings.ts';
import { SeeMore } from '../SeeMore.tsx';
import type { Live } from '../useLive.ts';
import type { Picks } from './usePicks.ts';

const BUCKETS: readonly Bucket[] = ['0-5', '6-10', '11+'];

export function Picker({ picks, live, explain = false }: { picks: Picks; live: Live; explain?: boolean }) {
  const { open, picked, sending, problem } = picks;
  const latest = live.latest;

  let question = 'How many runs next over?';
  if (open && latest) {
    if (open.gameNo !== latest.gameNo) question = 'Next match: how many runs in the first over?';
    else if (open.innings !== latest.innings) question = 'Second innings: how many runs in the first over?';
    else question = `How many runs in over ${open.over}?`;
  }

  const left = open && latest && open.innings === latest.innings && open.gameNo === latest.gameNo ? legalLeft(live) : null;

  return (
    <section className="section picker" aria-labelledby={explain ? 'pick-tab' : 'pick-live'}>
      <div className="picker-head">
        <h2 id={explain ? 'pick-tab' : 'pick-live'}>{question}</h2>
        {left !== null && !picked && <p>{left === 0 ? 'Closing now' : `${plural(left, 'ball')} left`}</p>}
      </div>

      <div className="buckets" role="group" aria-label={question}>
        {BUCKETS.map((bucket) => (
          <button
            key={bucket}
            type="button"
            aria-pressed={(picked ?? sending) === bucket}
            disabled={!open || picked !== null || sending !== null}
            onClick={() => {
              navigator.vibrate?.(12); // a small tap back, on phones that have one
              void picks.choose(bucket);
            }}
          >
            {range(bucket)}
          </button>
        ))}
      </div>

      <p className="picker-note" role="status">
        {problem ? <span className="error">{problem}</span> : <Progress picks={picks} live={live} />}
      </p>
      {explain && (
        <p className="quiet">10 points for the right range, 3 if you are one range off. Wides and no-balls count.</p>
      )}
    </section>
  );
}

/** The one line that matters now: this over's pick as it unfolds, or how the last one did. */
function Progress({ picks, live }: { picks: Picks; live: Live }) {
  const latest = live.latest;
  if (!latest) return null;

  const running = picks.mine.find(
    (p) => p.status === 'open' && p.game_no === latest.gameNo && p.innings === latest.innings && p.over === latest.over,
  );
  if (running) {
    const runs = live.balls
      .filter((b) => b.gameNo === latest.gameNo && b.innings === latest.innings && b.over === latest.over)
      .reduce((sum, b) => sum + b.runs, 0);
    return (
      <>
        This over you said <strong>{range(running.bucket)}</strong>. {plural(runs, 'run')} so far.
      </>
    );
  }

  const ended = live.lastOver?.event === 'scored' ? live.lastOver : null;
  const settled =
    ended &&
    picks.mine.find(
      (p) => p.status === 'scored' && p.game_no === ended.gameNo && p.innings === ended.innings && p.over === ended.over,
    );
  if (ended && settled) {
    return (
      <>
        Over {ended.over} went for {ended.runs}.{' '}
        <strong>{settled.points > 0 ? `You got ${plural(settled.points, 'point')}.` : 'No points this time.'}</strong>
      </>
    );
  }

  if (picks.picked) return <>Your pick is in.</>;
  return null;
}

/** Legal balls until the over being bowled now ends, which is when picks close. */
function legalLeft(live: Live): number {
  const latest = live.latest!;
  const bowled = live.balls.filter(
    (b) => b.over === latest.over && b.innings === latest.innings && b.gameNo === latest.gameNo && b.legal,
  ).length;
  return Math.max(0, 6 - bowled);
}

export function MyPicks({
  matchId,
  picks,
  gameNo,
  onReview,
}: {
  matchId: string;
  picks: MyPick[];
  gameNo: number | null;
  onReview(review: Review): void;
}) {
  const [limit, setLimit] = useState(3);
  if (picks.length === 0) return null;

  return (
    <section className="section" aria-labelledby="my-picks">
      <h2 id="my-picks">Your picks</h2>
      <ul className="lines">
        {picks.slice(0, limit).map((pick) => (
          <li key={`${pick.game_no}-${pick.innings}-${pick.over}`}>
            <span>
              Over {pick.over}
              {pick.game_no !== gameNo && <small> in match {pick.game_no}</small>}
            </span>
            <span className="lines-mid">{range(pick.bucket)}</span>
            {pick.ended && pick.salt && pick.codes ? (
              <button type="button" className="link" onClick={() => void reviewPick(matchId, pick, onReview)}>
                Was it fair?
              </button>
            ) : (
              <span />
            )}
            <strong className={pick.points === 10 ? 'points points-full' : 'points'}>
              {pick.status === 'scored' ? `+${pick.points}` : pick.status === 'void' ? 'Not bowled' : 'Waiting'}
            </strong>
          </li>
        ))}
      </ul>
      <SeeMore total={picks.length} shown={limit} page={3} onChange={setLimit} />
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
    claim: `Over ${pick.over}: you picked ${range(pick.bucket)} and got ${plural(pick.points ?? 0, 'point')}.`,
    checks: [
      {
        label: 'The over was locked in before you picked',
        ok: seal.length === 64,
        detail: seal ? 'You were given a sealed copy with your pick.' : 'No sealed copy was kept.',
      },
      {
        label: 'Nobody changed it afterwards',
        ok: matches,
        detail: matches
          ? 'Your sealed copy matches the over that was bowled.'
          : 'Your sealed copy does not match the over that was bowled.',
      },
      {
        label: 'Your points are right',
        ok: expected === pick.points,
        detail: `The over went for ${plural(runs, 'run')}, so a pick of ${range(pick.bucket)} earns ${plural(expected, 'point')}.`,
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

export function Leaderboard({ matchId, live, userId }: { matchId: string; live: Live; userId: string | null }) {
  const [scope, setScope] = useState<'all' | 'game'>('game');
  const [table, setTable] = useState<{ rows: LeaderRow[]; me: LeaderRow | null } | null>(null);
  const [failed, setFailed] = useState(false);
  const [limit, setLimit] = useState(5);

  const load = useCallback(async () => {
    try {
      const out = await calls.leaderboard(matchId, scope);
      setTable({ rows: out.leaderboard, me: out.me });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [matchId, scope]);

  // The server pushes a message when an over is scored, so the table never polls.
  useEffect(() => {
    void load();
  }, [load, live.leaderboardTop, userId]);

  const outside = table?.me && table.rows.length > 0 && !table.rows.slice(0, limit).some((r) => r.userId === table.me!.userId) ? table.me : null;

  return (
    <section className="section" aria-labelledby="leaders">
      <div className="section-head">
        <h2 id="leaders">Leaderboard</h2>
        <div className="switch" role="group" aria-label="Leaderboard for">
          <button type="button" aria-pressed={scope === 'game'} onClick={() => setScope('game')}>
            This match
          </button>
          <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
            All time
          </button>
        </div>
      </div>

      {failed && !table && (
        <p className="error">
          The leaderboard did not load.{' '}
          <button type="button" className="link" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {table?.rows.length === 0 && <p className="empty">No points yet. Pick an over to go first.</p>}

      <ol className="lines leaders">
        {[...(table?.rows.slice(0, limit) ?? []), ...(outside ? [outside] : [])].map((row) => (
          <li key={row.userId} className={row.userId === userId ? 'mine' : undefined}>
            <span className={row.rank && row.rank <= 3 && row.points > 0 ? `rank rank-${row.rank}` : 'rank'}>{row.rank ?? ''}</span>
            <span className="leader-name">{row.userId === userId ? 'You' : row.name}</span>
            <strong className="points">{row.points}</strong>
          </li>
        ))}
      </ol>
      <SeeMore total={table?.rows.length ?? 0} shown={limit} page={5} onChange={setLimit} />
    </section>
  );
}
