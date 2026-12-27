// The scoreboard and the ball-by-ball feed.
//
// The board is a hand-operated ground scoreboard: painted green, with number plates that
// turn over when the score changes. It is the one loud thing in the app.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { Ball } from '#shared/types.ts';
import type { MatchNow } from '../api.ts';
import { BallToken, FeedRow, surname } from '../BallToken.tsx';
import { DemoNote } from '../DemoNote.tsx';
import { ballsLeft, liveScorecard, plural, versus } from '../innings.ts';
import { SeeMore } from '../SeeMore.tsx';
import type { Live } from '../useLive.ts';

/** Changing a digit changes its key, so only the plates that moved turn over. */
function Plates({ value }: { value: number }) {
  const digits = String(value).split('');
  return (
    <span className="plates">
      {digits.map((d, i) => (
        <span className="plate" key={`${digits.length - i}-${d}`}>
          {d}
        </span>
      ))}
    </span>
  );
}

function teamName(code: string, now: MatchNow | null): string {
  const teams = now?.teams;
  if (teams?.a.code === code) return teams.a.name;
  if (teams?.b.code === code) return teams.b.name;
  return code;
}

function situation(ball: Ball, name: string): string {
  const { target, need, wickets } = ball.score;
  if (target === null || need === null) return 'First innings';
  if (need === 0) return `${name} won by ${plural(10 - wickets, 'wicket')}`;
  const left = ballsLeft(ball);
  if (left === 0 || wickets === 10) return need === 1 ? 'Match tied' : `${name} lost by ${plural(need - 1, 'run')}`;
  return `Need ${plural(need, 'run')} from ${plural(left, 'ball')}`;
}

/** The word a crowd would shout, shown until the next ball. */
function shout(ball: Ball): string | null {
  if (ball.wicket) return 'Wicket!';
  if (ball.runsBat === 6) return 'Six!';
  if (ball.runsBat === 4) return 'Four!';
  return null;
}

export function Scoreboard({ live, now, compact }: { live: Live; now: MatchNow | null; compact: boolean }) {
  const ball = live.latest;
  const score = ball?.score ?? now?.score ?? null;
  const card = useMemo(() => (compact ? null : liveScorecard(live.balls)), [live.balls, compact]);

  if (!score) {
    return (
      <section className={compact ? 'board board-compact' : 'board'} aria-label="Score" aria-busy="true">
        <p className="board-team">Loading the score…</p>
      </section>
    );
  }

  const name = teamName(score.batting, now);
  const line = ball ? situation(ball, name) : '';

  if (compact) {
    return (
      <section className="board board-compact" aria-label="Score">
        <p className="compact-score">
          <span>{score.batting}</span> <strong>{score.runs}-{score.wickets}</strong> <span>({score.overs})</span>
        </p>
        <p className="compact-line">{line}</p>
      </section>
    );
  }

  const thisOver = ball
    ? live.balls.filter((b) => b.over === ball.over && b.innings === ball.innings && b.gameNo === ball.gameNo)
    : (now?.thisOver.balls ?? []);
  const word = ball ? shout(ball) : null;
  const atCrease = card?.batting.filter((r) => r.out === null).slice(-2) ?? [];
  const bowling = ball ? card?.bowling.find((r) => r.name === ball.bowler) : undefined;
  const required =
    ball && score.need && ballsLeft(ball) > 0 ? ((score.need / ballsLeft(ball)) * 6).toFixed(2) : null;

  return (
    <section className="board" aria-label="Score">
      {word && ball && (
        <span
          key={ball.seq}
          className={`moment moment-${ball.wicket ? 'wicket' : ball.runsBat === 6 ? 'six' : 'four'}`}
          aria-hidden="true"
        />
      )}
      <p className="board-team">
        <span className="live-tag">Live</span>
        <strong>{now?.teams ? versus(now.teams) : name}</strong>
        <span>{name} batting</span>
        <DemoNote />
      </p>
      <div className="board-main">
        <p className="board-score">
          <span className="visually-hidden">
            {score.runs} for {score.wickets}
          </span>
          <span aria-hidden="true" className="board-figures">
            <Plates value={score.runs} />
            <Plates value={score.wickets} />
          </span>
        </p>
        <dl className="board-side">
          <div>
            <dt>Overs</dt>
            <dd>{score.overs}</dd>
          </div>
          <div>
            <dt>Run rate</dt>
            <dd>{score.runRate.toFixed(2)}</dd>
          </div>
          {required && (
            <div>
              <dt>Needs an over</dt>
              <dd>{required}</dd>
            </div>
          )}
        </dl>
      </div>
      <p className="board-line">{line}</p>

      <div className="crease">
        {atCrease.map((r) => (
          <p key={r.name}>
            <span>{surname(r.name)}</span>
            <strong>{r.runs}</strong> <small>({r.balls})</small>
          </p>
        ))}
        {bowling && (
          <p className="crease-bowler">
            <span>{surname(bowling.name)}</span>
            <strong>
              {bowling.wickets}-{bowling.runs}
            </strong>{' '}
            <small>({bowling.overs})</small>
          </p>
        )}
      </div>

      <div className="this-over" aria-label={`Over ${ball?.over ?? now?.thisOver.over ?? 1}`} role="group">
        {thisOver.map((b, i) => (
          <BallToken key={`${ball?.innings}-${ball?.over}-${i}`} ball={b} />
        ))}
        {word && ball && (
          <strong key={ball.seq} className={`shout${ball.wicket ? ' shout-wicket' : ''}`} aria-hidden="true">
            {word}
          </strong>
        )}
      </div>
    </section>
  );
}

/** On a phone the score stays in sight once the board has scrolled away. */
export function MiniScore({ live, now }: { live: Live; now: MatchNow | null }) {
  const mark = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);

  useEffect(() => {
    const node = mark.current;
    if (!node) return;
    const watcher = new IntersectionObserver(([seen]) => {
      if (seen) setAway(!seen.isIntersecting && seen.boundingClientRect.top < 0);
    });
    watcher.observe(node);
    return () => watcher.disconnect();
  }, []);

  const ball = live.latest;
  return (
    <>
      <div ref={mark} aria-hidden="true" />
      {/* The board above says all of this to a screen reader already. */}
      {ball && (
        <button
          type="button"
          className={`mini-score${away ? ' mini-score-shown' : ''}`}
          aria-hidden="true"
          tabIndex={-1}
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
        >
          <span className="compact-score">
            {ball.score.batting}{' '}
            <strong key={`${ball.score.runs}-${ball.score.wickets}`}>
              {ball.score.runs}-{ball.score.wickets}
            </strong>{' '}
            ({ball.score.overs})
          </span>
          <span className="compact-line">{situation(ball, teamName(ball.score.batting, now))}</span>
          <BallToken key={ball.seq} ball={ball} />
        </button>
      )}
    </>
  );
}

const FILTERS = { all: 'All', wickets: 'Wickets', boundaries: 'Fours and sixes' } as const;
type Filter = keyof typeof FILTERS;

/** About two overs. Older balls are one tap away, so the page never runs on. */
const PAGE = 12;

export function BallFeed({ live }: { live: Live }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [limit, setLimit] = useState(PAGE);
  const list = useRef<HTMLUListElement>(null);
  const before = useRef(PAGE);

  // On a desk the feed scrolls in its own column, so move on to the balls just asked for.
  useEffect(() => {
    const first = limit > before.current ? list.current?.querySelectorAll<HTMLElement>('.feed-row')[before.current] : undefined;
    const node = list.current;
    if (node && node.scrollHeight > node.clientHeight) {
      node.scrollTop = first ? node.scrollTop + first.getBoundingClientRect().top - node.getBoundingClientRect().top : 0;
    }
    before.current = limit;
  }, [limit]);

  const newestFirst = useMemo(() => {
    const all = [...live.balls].reverse();
    if (filter === 'wickets') return all.filter((b) => b.wicket);
    if (filter === 'boundaries') return all.filter((b) => b.runsBat === 4 || b.runsBat === 6);
    return all;
  }, [live.balls, filter]);

  const shown = newestFirst.slice(0, limit);

  return (
    <section className="section" aria-label="Ball by ball">
      <div className="switch" role="group" aria-label="Show">
        {(Object.keys(FILTERS) as Filter[]).map((name) => (
          <button key={name} type="button" aria-pressed={filter === name} onClick={() => {
              setFilter(name);
              setLimit(PAGE);
            }}
          >
            {FILTERS[name]}
          </button>
        ))}
      </div>

      {/* Wickets, boundaries and the end of each over are announced to screen readers. */}
      <p className="visually-hidden" aria-live="polite">
        {live.latest && announce(live.latest)}
      </p>

      {live.balls.length === 0 && (
        <div aria-hidden="true">
          <div className="skeleton" />
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
      )}
      {live.balls.length > 0 && shown.length === 0 && (
        <p className="empty">{filter === 'wickets' ? 'No wickets yet.' : 'No boundaries yet.'}</p>
      )}

      <ul className="feed" ref={list}>
        {shown.map((ball, i) => {
          const older = shown[i + 1];
          const endsOver =
            filter === 'all' && ball.score.overs.endsWith('.0') && ball.legal && older !== undefined;
          const newer = shown[i - 1];
          const changed = newer !== undefined && (newer.innings !== ball.innings || newer.gameNo !== ball.gameNo);
          return (
            <Fragment key={ball.seq}>
              {changed && (
                <li className="innings-break">
                  {newer.gameNo !== ball.gameNo ? 'Previous match' : 'First innings'}, {ball.score.batting}
                </li>
              )}
              <FeedRow ball={ball} overRuns={endsOver ? runsInOver(live.balls, ball) : null} />
            </Fragment>
          );
        })}
      </ul>

      <SeeMore total={newestFirst.length} shown={limit} page={PAGE} onChange={setLimit} />
    </section>
  );
}

function runsInOver(balls: readonly Ball[], last: Ball): number {
  return balls
    .filter((b) => b.over === last.over && b.innings === last.innings && b.gameNo === last.gameNo)
    .reduce((sum, b) => sum + b.runs, 0);
}

/** Only the things worth interrupting a screen reader for. */
function announce(ball: Ball): string {
  const score = `${ball.score.runs} for ${ball.score.wickets}.`;
  if (ball.wicket) return `Wicket. ${ball.wicket.playerOut} is out, ${ball.wicket.kind}. ${score}`;
  if (ball.runsBat === 6) return `Six. ${score}`;
  if (ball.runsBat === 4) return `Four. ${score}`;
  if (ball.legal && ball.score.overs.endsWith('.0')) return `End of the over. ${score}`;
  return '';
}
