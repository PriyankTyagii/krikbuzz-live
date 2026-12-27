// A wrong address, or a link to a match that does not exist. Either way the real match is one tap away.
import { useEffect, useState } from 'react';
import { calls, type MatchNow } from './api.ts';
import { versus } from './innings.ts';

export function NotFound({ what = 'page' }: { what?: 'page' | 'match' }) {
  const [now, setNow] = useState<MatchNow | null>(null);

  useEffect(() => {
    const before = document.title;
    document.title = `${what === 'match' ? 'Match' : 'Page'} not found | Krikbuzz Live`;
    calls.match('demo').then(setNow).catch(() => {});
    return () => {
      document.title = before;
    };
  }, [what]);

  return (
    <div className="lost">
      <header>
        <a className="brand" href="/" translate="no">
          Krikbuzz Live
        </a>
      </header>

      <main>
        <p className="lost-plates" aria-hidden="true">
          <span>4</span>
          <span>
            <i className="lost-ball" />
          </span>
          <span>4</span>
        </p>
        <h1>{what === 'match' ? 'We can’t find that match' : 'That one’s out of the ground'}</h1>
        <p className="lost-why">
          {what === 'match'
            ? 'The link may be old or mistyped. There is a match on right now, though.'
            : 'There is no page at this address. The link may be old or mistyped.'}
        </p>

        {now?.score && (
          <p className="lost-score">
            <span className="live-dot" aria-hidden="true" /> {now.teams ? versus(now.teams) : 'Live now'}
            <strong>
              {now.score.batting} {now.score.runs}-{now.score.wickets}
            </strong>
            {now.score.overs} overs
          </p>
        )}

        <div className="lost-ways">
          <a className="button button-chalk" href="/live">
            Watch the live match
          </a>
          <a className="button button-ghost" href="/">
            Go to the home page
          </a>
        </div>
      </main>
    </div>
  );
}
