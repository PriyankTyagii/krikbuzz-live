// Sign in, create an account, or carry on as a guest. Every way out leads to the match.
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, calls, keepToken, savedToken, type MatchNow, type User } from '../api.ts';
import { googleReady, signInWithGoogle } from '../google.ts';
import { versus } from '../innings.ts';
import { safeNext } from './next.ts';

export function Login({ matchId }: { matchId: string }) {
  const query = new URLSearchParams(window.location.search);
  const next = safeNext(query.get('next'), window.location.origin);

  const [mode, setMode] = useState<'login' | 'signup'>(query.has('new') ? 'signup' : 'login');
  const [guest, setGuest] = useState<User | null>(null);
  const [now, setNow] = useState<MatchNow | null>(null);
  const [google, setGoogle] = useState<'loading' | 'ready' | 'off'>('loading');
  const [showing, setShowing] = useState(false);
  const [busy, setBusy] = useState<'google' | 'email' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // Loaded with this page, because it has to be ready before the tap: a browser blocks a
  // pop-up that opens late.
  useEffect(() => {
    void googleReady().then((ok) => setGoogle(ok ? 'ready' : 'off'));
    calls.match(matchId).then(setNow).catch(() => {});
    if (!savedToken()) return;
    calls
      .me()
      .then(({ user }) => {
        if (user.kind === 'guest') setGuest(user);
        else window.location.replace(next); // already signed in
      })
      .catch(() => {});
  }, [matchId, next]);

  async function enter(how: 'google' | 'email', getIn: () => Promise<{ token: string } | null>): Promise<void> {
    setBusy(how);
    setProblem(null);
    try {
      const out = await getIn();
      if (out) {
        keepToken(out.token);
        window.location.replace(next); // so Back does not land on the form again
        return;
      }
    } catch (err) {
      const known = err instanceof ApiError || how === 'google';
      setProblem(known ? (err as Error).message : 'Could not reach the server. Try again.');
    }
    setBusy(null);
  }

  function withEmail(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (name: string): string => String(form.get(name) ?? '').trim();
    const password = String(form.get('password') ?? '');
    void enter('email', () =>
      mode === 'signup' ? calls.signup(field('email'), password, field('name')) : calls.login(field('email'), password),
    );
  }

  const joining = mode === 'signup';

  return (
    <div className="login">
      <aside className="login-side">
        <a className="brand" href="/" translate="no">
          Krikbuzz Live
        </a>
        {now?.score && (
          <p className="login-score">
            <span className="live-dot" aria-hidden="true" /> {now.teams ? versus(now.teams) : 'Live now'}
            <strong>
              {now.score.batting} {now.score.runs}-{now.score.wickets}
            </strong>
            {now.score.overs} overs
          </p>
        )}
      </aside>

      <main className="login-main">
        <h1>{joining ? 'Create your account' : 'Sign in'}</h1>
        {guest && <p className="quiet">Your guest picks and points will move to your account.</p>}

        {google !== 'off' && (
          <>
            <button
              type="button"
              className="button google"
              disabled={busy !== null || google === 'loading'}
              onClick={() =>
                void enter('google', async () => {
                  const idToken = await signInWithGoogle();
                  return idToken ? calls.google(idToken) : null; // null: the fan closed the window
                })
              }
            >
              <GoogleMark />
              {busy === 'google' ? 'Waiting for Google…' : 'Continue with Google'}
            </button>
            <p className="login-or">or use your email</p>
          </>
        )}

        <form className="form" onSubmit={withEmail}>
          {joining && (
            <label>
              Name
              <input name="name" type="text" autoComplete="name" required maxLength={60} />
            </label>
          )}
          <label>
            Email
            <input name="email" type="email" autoComplete="email" spellCheck={false} required />
          </label>
          <div className="field">
            <label htmlFor="password">{joining ? 'Password, 8 characters or more' : 'Password'}</label>
            <div className="with-button">
              <input
                id="password"
                name="password"
                type={showing ? 'text' : 'password'}
                autoComplete={joining ? 'new-password' : 'current-password'}
                minLength={joining ? 8 : undefined}
                required
              />
              <button type="button" className="link" aria-pressed={showing} aria-label="Show password" onClick={() => setShowing(!showing)}>
                {showing ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>
          {problem && (
            <p className="error" role="alert">
              {problem}
            </p>
          )}
          <button type="submit" className="button" disabled={busy !== null}>
            {busy === 'email' ? 'One moment…' : joining ? 'Create account' : 'Sign in'}
          </button>
        </form>

        <p>
          {joining ? 'Already have an account?' : 'New here?'}{' '}
          <button
            type="button"
            className="link"
            onClick={() => {
              setMode(joining ? 'login' : 'signup');
              setProblem(null);
            }}
          >
            {joining ? 'Sign in' : 'Create an account'}
          </button>
        </p>
        <p>
          <a href={next}>{guest ? 'Carry on as a guest' : 'Watch without an account'}</a>
        </p>
      </main>
    </div>
  );
}

/** Google's own mark, in Google's colours, as its sign-in branding asks. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.700 1.200 9.200 3.600l6.900-6.900C35.900 2.400 30.500 0 24 0 14.600 0 6.500 5.400 2.600 13.200l8 6.200C12.400 13.700 17.700 9.500 24 9.500z" />
      <path fill="#4285F4" d="M47 24.500c0-1.600-.2-3.100-.4-4.500H24v9h12.900c-.6 3-2.300 5.500-4.800 7.200l7.700 6C44.400 38 47 32 47 24.500z" />
      <path fill="#FBBC05" d="M10.500 28.600A14.500 14.500 0 0 1 9.800 24c0-1.600.3-3.100.8-4.600l-8-6.200A24 24 0 0 0 0 24c0 3.900.9 7.500 2.600 10.800l7.900-6.200z" />
      <path fill="#34A853" d="M24 48c6.500 0 11.900-2.100 15.900-5.800l-7.700-6c-2.200 1.500-4.900 2.300-8.200 2.300-6.300 0-11.600-4.200-13.500-9.900l-8 6.200C6.500 42.600 14.600 48 24 48z" />
    </svg>
  );
}
