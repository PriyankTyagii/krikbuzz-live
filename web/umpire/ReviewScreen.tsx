// The Third Umpire screen. One component draws all five kinds of review.
//
// The screen goes dark, the claim appears in quotes, the checks arrive one at a time
// 450 ms apart, and then the decision fills the width. Built as a native <dialog>, so
// focus moves in, Esc closes it, and focus returns to the button that opened it.
// With reduced motion, everything appears at once.
import { useEffect, useRef, useState } from 'react';
import type { Ball } from '#shared/types.ts';
import type { Review } from '../api.ts';
import { BallToken, surname } from '../BallToken.tsx';

const STEP_MS = 450;

const WORDS: Record<Review['decision'], string> = {
  stands: 'STANDS',
  overturned: 'OVERTURNED',
  'umpires-call': "UMPIRE'S CALL",
};

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function ReviewScreen({
  review,
  balls,
  onClose,
}: {
  review: Review | null;
  /** The deliveries behind the decision, for "See the balls". */
  balls?: Ball[];
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [shown, setShown] = useState(0);
  const [showBalls, setShowBalls] = useState(false);

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;

    if (review && !node.open) {
      node.showModal();
      setShowBalls(false);
      // With reduced motion the checks are not revealed one at a time.
      setShown(prefersReducedMotion() ? review.checks.length : 0);
    }
    if (!review && node.open) node.close();
  }, [review]);

  useEffect(() => {
    if (!review || prefersReducedMotion()) return;
    if (shown >= review.checks.length) return;

    const timer = window.setTimeout(() => setShown((n) => n + 1), STEP_MS);
    return () => window.clearTimeout(timer);
  }, [review, shown]);

  if (!review) return <dialog ref={dialog} className="screen" aria-label="Third Umpire" />;

  const settled = shown >= review.checks.length;

  return (
    <dialog
      ref={dialog}
      className="screen"
      aria-label="Third Umpire decision"
      onClose={onClose}
      onCancel={onClose}
    >
      <div className="screen-inner">
        <p className="screen-kicker">Third Umpire</p>
        <blockquote className="screen-claim">&ldquo;{review.claim}&rdquo;</blockquote>

        <ol className="screen-checks">
          {review.checks.slice(0, shown).map((check, i) => (
            <li key={i} className={check.ok ? 'check check-ok' : 'check check-no'}>
              <span className="check-mark" aria-hidden="true">
                {check.ok ? '✓' : '✗'}
              </span>
              <span>
                <strong>{check.label}</strong>
                <br />
                <span className="screen-detail">{check.detail}</span>
              </span>
            </li>
          ))}
        </ol>

        <div className="screen-decision" aria-live="polite">
          {settled ? (
            <>
              <p className={`verdict verdict-${review.decision}`}>{WORDS[review.decision]}</p>
              {review.corrected && (
                <p className="corrected">
                  <span className="quiet-light">The right answer is</span>
                  <br />
                  <strong>{review.corrected}</strong>
                </p>
              )}
            </>
          ) : (
            <p className="verdict verdict-pending">Decision pending</p>
          )}
        </div>

        {settled && balls && balls.length > 0 && (
          <>
            <button type="button" className="link-button" onClick={() => setShowBalls((v) => !v)}>
              {showBalls ? 'Hide the balls' : `See the balls (${balls.length})`}
            </button>
            {showBalls && (
              <ul className="screen-balls">
                {balls.map((ball) => (
                  <li key={ball.seq}>
                    <BallToken ball={ball} />
                    <span className="screen-detail">
                      {ball.label} &middot; {surname(ball.bowler)} to {surname(ball.batter)} &middot;{' '}
                      {ball.runs} run{ball.runs === 1 ? '' : 's'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        <button type="button" className="screen-close" onClick={onClose} autoFocus>
          Close
        </button>
      </div>
    </dialog>
  );
}
