// The Live screen: sticky score bar, this-over strip, ball feed.
// It opens straight on `demo` with no login wall.
import { useMemo, useState } from 'react';
import type { Ball } from '#shared/types.ts';
import { BallToken, FeedRow } from '../BallToken.tsx';
import type { Live } from '../useLive.ts';
import type { MatchNow } from '../api.ts';

export function ScoreBar({ live, now }: { live: Live; now: MatchNow | null }) {
  const ball = live.latest;

  // Prefer the live ball; fall back to the snapshot the page loaded with.
  const score = ball?.score ?? (now ? { ...now.score } : null);
  const stale = !ball && live.connection !== 'live';

  if (!score) {
    return (
      <section className="scorebar" aria-label="Score">
        <div className="skeleton skeleton-score" />
        <p className="quiet" style={{ margin: '8px 0 0' }}>
          The first ball is on its way.
        </p>
      </section>
    );
  }

  const overs = 'overs' in score ? score.overs : '0.0';

  return (
    <section className="scorebar" aria-label="Score">
      <strong className="score-figure">
        {score.runs}-{score.wickets}
      </strong>
      <div className="score-meta">
        <span>
          <strong>{score.batting}</strong> &middot; {overs} overs
        </span>
        <span>Run rate {score.runRate.toFixed(2)}</span>
        {ball && <span>Game {ball.gameNo}</span>}
      </div>

      {score.target !== null && score.need !== null && (
        <p className="chase">
          Need {score.need} to win{ball ? ` from ${120 - legalFrom(ball)} balls` : ''}
          {ball && 120 - legalFrom(ball) > 0
            ? ` · required ${((score.need / (120 - legalFrom(ball))) * 6).toFixed(2)}`
            : ''}
        </p>
      )}

      {stale && (
        <p className="quiet" style={{ margin: '8px 0 0', fontSize: 14 }}>
          Offline. Score as of {overs}.
        </p>
      )}
    </section>
  );
}

function legalFrom(ball: Ball): number {
  const [overs, balls] = ball.score.overs.split('.');
  return Number(overs) * 6 + Number(balls);
}

export function OverStrip({ live, now }: { live: Live; now: MatchNow | null }) {
  const thisOver = useMemo(() => {
    if (live.balls.length === 0) return now?.thisOver.balls ?? [];
    const current = live.balls[live.balls.length - 1]!;
    return live.balls.filter((b) => b.over === current.over && b.innings === current.innings);
  }, [live.balls, now]);

  const overNumber =
    live.balls.length > 0 ? live.balls[live.balls.length - 1]!.over : (now?.thisOver.over ?? 1);

  return (
    <section aria-label="This over">
      <div className="over-strip">
        <span className="quiet" style={{ fontSize: 14, marginRight: 4 }}>
          Over {overNumber}
        </span>
        {thisOver.length === 0 && <span className="quiet">yet to start</span>}
        {thisOver.map((b, i) => (
          <BallToken key={i} ball={b} big />
        ))}
      </div>
    </section>
  );
}

type Filter = 'all' | 'wickets' | 'boundaries';

export function BallFeed({ live }: { live: Live }) {
  const [filter, setFilter] = useState<Filter>('all');

  // Filters keep working while balls arrive, because filtering happens on render
  // rather than by throwing balls away as they come in.
  const shown = useMemo(() => {
    const newestFirst = [...live.balls].reverse();
    if (filter === 'wickets') return newestFirst.filter((b) => b.wicket !== null);
    if (filter === 'boundaries') return newestFirst.filter((b) => b.runsBat === 4 || b.runsBat === 6);
    return newestFirst;
  }, [live.balls, filter]);

  return (
    <section aria-label="Ball by ball">
      <div className="filters" role="group" aria-label="Filter the feed">
        {(['all', 'wickets', 'boundaries'] as const).map((name) => (
          <button
            key={name}
            type="button"
            className="filter"
            aria-pressed={filter === name}
            onClick={() => setFilter(name)}
          >
            {name === 'all' ? 'All' : name === 'wickets' ? 'Wickets' : 'Boundaries'}
          </button>
        ))}
      </div>

      {/* A polite live region announces wickets, boundaries and the end of each over. */}
      <p className="visually-hidden" aria-live="polite">
        {live.latest && announce(live.latest)}
      </p>

      {live.balls.length === 0 && live.connection === 'connecting' && (
        <>
          <div className="skeleton skeleton-row" />
          <div className="skeleton skeleton-row" />
          <div className="skeleton skeleton-row" />
        </>
      )}

      {live.balls.length === 0 && live.connection === 'live' && (
        <p className="empty">The first ball is on its way.</p>
      )}

      {live.balls.length === 0 && (live.connection === 'offline' || live.connection === 'unplugged') && (
        <p className="problem">
          {live.connection === 'unplugged'
            ? 'Network off. Turn it back on to fill in the missed balls.'
            : `Lost the connection. Trying again in ${live.retryIn} s.`}
        </p>
      )}

      {shown.length === 0 && live.balls.length > 0 && (
        <p className="empty">
          No {filter} yet. The feed is still running.
        </p>
      )}

      <ul className="feed">
        {shown.map((ball) => (
          <FeedRow key={ball.seq} ball={ball} />
        ))}
      </ul>
    </section>
  );
}

/** Only the things worth interrupting a screen reader for. */
function announce(ball: Ball): string {
  if (ball.wicket) {
    return `Wicket. ${ball.wicket.playerOut} is out, ${ball.wicket.kind}. ${ball.score.batting} ${ball.score.runs} for ${ball.score.wickets}.`;
  }
  if (ball.runsBat === 6) return `Six. ${ball.score.runs} for ${ball.score.wickets}.`;
  if (ball.runsBat === 4) return `Four. ${ball.score.runs} for ${ball.score.wickets}.`;
  if (ball.score.overs.endsWith('.0')) return `End of the over. ${ball.score.runs} for ${ball.score.wickets}.`;
  return '';
}
