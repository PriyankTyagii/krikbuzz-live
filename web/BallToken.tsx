// Every ball is a round token with its code inside. The same token appears in the feed,
// the over strip and the review screen, so a fan learns it once.
//
// Colour is never the only signal: the code itself is always written in the token.
import type { Ball } from '#shared/types.ts';

export type TokenBall = {
  runsBat: number;
  extras: number;
  extraType: string | null;
  wicket: { kind: string } | null;
};

export function codeOf(ball: TokenBall): string {
  if (ball.wicket) return 'W';
  if (ball.extraType === 'wide') return 'wd';
  if (ball.extraType === 'noball') return 'nb';
  if (ball.extraType === 'bye') return 'b';
  if (ball.extraType === 'legbye') return 'lb';
  return String(ball.runsBat);
}

function toneOf(ball: TokenBall): string {
  if (ball.wicket) return 'wicket';
  if (ball.runsBat === 6) return 'six';
  if (ball.runsBat === 4) return 'four';
  if (ball.extraType) return 'extra';
  if (ball.runsBat === 0) return 'dot';
  return 'runs';
}

/** What a screen reader says instead of "4". */
export function spokenOf(ball: TokenBall): string {
  if (ball.wicket) return `Wicket, ${ball.wicket.kind}`;
  if (ball.extraType === 'wide') return 'Wide';
  if (ball.extraType === 'noball') return 'No ball';
  if (ball.extraType === 'bye') return `${ball.extras} bye${ball.extras === 1 ? '' : 's'}`;
  if (ball.extraType === 'legbye') return `${ball.extras} leg bye${ball.extras === 1 ? '' : 's'}`;
  if (ball.runsBat === 0) return 'Dot ball';
  if (ball.runsBat === 4) return 'Four';
  if (ball.runsBat === 6) return 'Six';
  return `${ball.runsBat} run${ball.runsBat === 1 ? '' : 's'}`;
}

export function BallToken({ ball }: { ball: TokenBall }) {
  return (
    <span
      className={`token token-${toneOf(ball)}`}
      role="img"
      aria-label={spokenOf(ball)}
    >
      {codeOf(ball)}
    </span>
  );
}

/** One ball in the feed, with a line above it when it finished an over. */
export function FeedRow({ ball, overRuns, missed = false }: { ball: Ball; overRuns: number | null; missed?: boolean }) {
  const big = ball.wicket !== null || ball.runsBat === 4 || ball.runsBat === 6;
  return (
    <>
      {overRuns !== null && (
        <li className="over-end">
          <strong>End of over {ball.over}</strong>
          <span>
            {overRuns} {overRuns === 1 ? 'run' : 'runs'}
          </span>
          <span className="over-end-score">
            {ball.score.batting} {ball.score.runs}-{ball.score.wickets}
          </span>
        </li>
      )}
      <li className={`feed-row${big ? ` feed-row-big feed-row-${toneOf(ball)}` : ''}${missed ? ' feed-row-missed' : ''}`}>
        <span className="feed-label">{ball.label}</span>
        <BallToken ball={ball} />
        <div className="feed-text">
          <p className="feed-line">{ball.commentary}</p>
          <p className="feed-who">
            {surname(ball.bowler)} to {surname(ball.batter)}
            {missed && <strong> (bowled while you were away)</strong>}
          </p>
        </div>
      </li>
    </>
  );
}

export function surname(full: string): string {
  const parts = full.split(' ');
  return parts[parts.length - 1] ?? full;
}
