// Four pages, no router library: landing, sign-in, the match centre and the self-test.
import { Landing } from './landing/Landing.tsx';
import { Login } from './login/Login.tsx';
import { MatchCentre } from './match/MatchCentre.tsx';
import { SelfTest } from './review-app/SelfTest.tsx';

export function App() {
  const { pathname, search } = window.location;
  const matchId = new URLSearchParams(search).get('match') ?? 'demo';

  if (pathname === '/review') {
    return (
      <main className="review-page">
        <a href="/live">Back to the match</a>
        <SelfTest matchId={matchId} />
      </main>
    );
  }
  if (pathname === '/') return <Landing matchId={matchId} />;
  if (pathname === '/login') return <Login matchId={matchId} />;
  return <MatchCentre matchId={matchId} />;
}
