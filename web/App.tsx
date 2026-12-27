// Four pages and a 404, no router library: landing, sign-in, the match centre and the self-test.
import { pageAt } from '#shared/pages.ts';
import { Landing } from './landing/Landing.tsx';
import { Login } from './login/Login.tsx';
import { MatchCentre } from './match/MatchCentre.tsx';
import { NotFound } from './NotFound.tsx';
import { SelfTest } from './review-app/SelfTest.tsx';

export function App() {
  const { pathname, search } = window.location;
  const page = pageAt(pathname);
  const matchId = new URLSearchParams(search).get('match') ?? 'demo';

  if (page === '/review') {
    return (
      <main className="review-page">
        <a href="/live">Back to the match</a>
        <SelfTest matchId={matchId} />
      </main>
    );
  }
  if (page === '/') return <Landing matchId={matchId} />;
  if (page === '/login') return <Login matchId={matchId} />;
  if (page === '/live') return <MatchCentre matchId={matchId} />;
  return <NotFound />;
}
