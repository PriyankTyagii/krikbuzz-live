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

export function BallToken({ ball, big = false }: { ball: TokenBall; big?: boolean }) {
  return (
    <span
      className={`token token-${toneOf(ball)}${big ? ' token-big' : ''}`}
      role="img"
      aria-label={spokenOf(ball)}
    >
      {codeOf(ball)}
    </span>
  );
}

/** One line in the ball feed. */
export function FeedRow({ ball }: { ball: Ball }) {
  return (
    <li className="feed-row">
      <BallToken ball={ball} />
      <div className="feed-text">
        <div className="feed-head">
          <span className="feed-label">{ball.label}</span>
          <span className="quiet">
            {surname(ball.bowler)} to {surname(ball.batter)}
          </span>
          <span className="feed-score">
            {ball.score.runs}-{ball.score.wickets}
          </span>
        </div>
        <p className="feed-line">{ball.commentary}</p>
      </div>
    </li>
  );
}

export function surname(full: string): string {
  const parts = full.split(' ');
  return parts[parts.length - 1] ?? full;
}
