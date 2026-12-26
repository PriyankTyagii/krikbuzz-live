// The Third Umpire screen. One component draws all five kinds of review.
//
// The claim appears, the checks arrive one at a time 280 ms apart, and then the verdict is
// given in plain words. Built as a native <dialog>, so
// focus moves in, Esc closes it, and focus returns to the button that opened it.
// With reduced motion, everything appears at once.
import { useEffect, useRef, useState } from 'react';
import type { Ball } from '#shared/types.ts';
import type { Review } from '../api.ts';
import { BallToken, surname } from '../BallToken.tsx';

const STEP_MS = 280;

/** The verdict in words anyone would use, for what was being checked. */
const WORDS: Record<Review['kind'], Record<Review['decision'], string>> = {
  answer: { stands: 'Correct', overturned: 'Not right', 'umpires-call': 'Too close to call' },
  prediction: { stands: 'Fair and square', overturned: 'Not right', 'umpires-call': 'Too close to call' },
  reconnect: { stands: 'You got them all', overturned: 'Something is missing', 'umpires-call': 'Not sure yet' },
  chat: { stands: 'Still blocked', overturned: 'Message posted', 'umpires-call': 'Still blocked for now' },
  app: { stands: 'All working', overturned: 'Something is wrong', 'umpires-call': 'Not sure yet' },
};

const TITLES: Record<Review['kind'], string> = {
  answer: 'Is this answer right?',
  prediction: 'Was this pick scored fairly?',
  reconnect: 'Did you miss anything?',
  chat: 'A second look at your message',
  app: 'Is everything working?',
};

/** For a blocked message, "stands" is bad news for the fan reading it. */
const good = (review: Review): boolean => (review.kind === 'chat' ? review.decision === 'overturned' : review.decision === 'stands');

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

  if (!review) return <dialog ref={dialog} className="screen" aria-label="Double-check" />;

  const settled = shown >= review.checks.length;

  return (
    <dialog
      ref={dialog}
      className="screen"
      aria-labelledby="screen-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialog.current) onClose();
      }}
      onCancel={onClose}
    >
      <div className="screen-inner">
        <h2 id="screen-title" className="screen-title">
          {TITLES[review.kind]}
        </h2>
        <blockquote className="screen-claim">{review.claim}</blockquote>

        <div className="screen-decision" aria-live="polite">
          {settled ? (
            <>
              <p className={`verdict ${good(review) ? 'verdict-good' : 'verdict-bad'}`}>
                {WORDS[review.kind][review.decision]}
              </p>
              {review.corrected && (
                <p className="corrected">
                  {review.kind !== 'chat' && <span className="quiet-light">The right answer is </span>}
                  <strong>{review.corrected}</strong>
                </p>
              )}
            </>
          ) : (
            <p className="verdict verdict-pending">Checking…</p>
          )}
        </div>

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

        {settled && balls && balls.length > 0 && (
          <>
            <button type="button" className="link-button" onClick={() => setShowBalls((v) => !v)}>
              {showBalls ? 'Hide the balls' : `See the ${balls.length} balls we counted`}
            </button>
            {showBalls && (
              <ul className="screen-balls">
                {balls.map((ball) => (
                  <li key={ball.seq}>
                    <BallToken ball={ball} />
                    <span className="screen-detail">
                      {ball.label} {surname(ball.bowler)} to {surname(ball.batter)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        <button type="button" className="screen-close" onClick={onClose}>
          Close
        </button>
      </div>
    </dialog>
  );
}
