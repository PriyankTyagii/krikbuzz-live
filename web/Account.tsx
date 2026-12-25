// Sign up, log in, the one-tap demo fan, wicket alerts and "read every ball".
import { useEffect, useState } from 'react';
import { ApiError, calls, keepToken, type User } from './api.ts';

export type Settings = { readEveryBall: boolean };

export function Account({
  matchId,
  user,
  onUser,
  settings,
  onSettings,
}: {
  matchId: string;
  user: User | null;
  onUser(user: User | null): void;
  settings: Settings;
  onSettings(next: Settings): void;
}) {
  const [mode, setMode] = useState<'login' | 'signup'>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function submit(): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      const out =
        mode === 'signup'
          ? await calls.signup(email.trim(), password, name.trim() || 'Fan')
          : await calls.login(email.trim(), password);
      keepToken(out.token);
      onUser(out.user);
      setPassword('');
    } catch (err) {
      setProblem(err instanceof ApiError ? err.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function demoFan(): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      const out = await calls.guest();
      keepToken(out.token);
      onUser(out.user);
    } catch (err) {
      setProblem(err instanceof ApiError ? err.message : 'Could not make a demo account.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <section className="card" aria-label="Account">
        <h2 className="panel-title" style={{ marginTop: 0 }}>
          Account
        </h2>

        {user ? (
          <>
            <p style={{ marginTop: 0 }}>
              Signed in as <strong>{user.name}</strong>
              {user.kind === 'guest' && <span className="quiet"> (demo fan)</span>}
              {user.role === 'admin' && <span className="quiet"> (admin)</span>}
            </p>
            <button
              type="button"
              className="button button-quiet"
              onClick={() => {
                keepToken(null);
                onUser(null);
              }}
            >
              Sign out
            </button>
          </>
        ) : (
          <>
            {/* One tap, no form. A visitor can make a pick within two taps. */}
            <button type="button" className="button" disabled={busy} onClick={() => void demoFan()}>
              Continue as a demo fan
            </button>
            <p className="quiet" style={{ fontSize: 14 }}>
              No form, no email. You can pick and chat straight away.
            </p>

            <div className="filters" role="group" aria-label="Sign up or log in">
              <button type="button" className="filter" aria-pressed={mode === 'signup'} onClick={() => setMode('signup')}>
                Sign up
              </button>
              <button type="button" className="filter" aria-pressed={mode === 'login'} onClick={() => setMode('login')}>
                Log in
              </button>
            </div>

            <div className="stack">
              {mode === 'signup' && (
                <div>
                  <label htmlFor="name">Name</label>
                  <input id="name" type="text" value={name} autoComplete="name" onChange={(e) => setName(e.target.value)} />
                </div>
              )}
              <div>
                <label htmlFor="email">Email</label>
                <input
                  id="email"
                  type="email"
                  value={email}
                  autoComplete="email"
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="password">Password</label>
                <input
                  id="password"
                  type="password"
                  value={password}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !busy) void submit();
                  }}
                />
                {mode === 'signup' && (
                  <p className="quiet" style={{ fontSize: 13, margin: '4px 0 0' }}>
                    Eight characters or more.
                  </p>
                )}
              </div>
              <button type="button" className="button" disabled={busy} onClick={() => void submit()}>
                {mode === 'signup' ? 'Sign up' : 'Log in'}
              </button>
            </div>
          </>
        )}

        {problem && <p className="problem">{problem}</p>}
      </section>

      <WicketAlerts matchId={matchId} />

      <section className="card" aria-label="Reading">
        <h2 className="panel-title" style={{ marginTop: 0 }}>
          Reading
        </h2>
        <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          <input
            type="checkbox"
            checked={settings.readEveryBall}
            onChange={(e) => onSettings({ ...settings, readEveryBall: e.target.checked })}
            style={{ width: 'auto', marginTop: 4 }}
          />
          <span>
            <strong>Read every ball</strong>
            <br />
            <span className="quiet" style={{ fontSize: 14 }}>
              A screen reader announces every delivery, not only wickets, boundaries and the end of an over.
            </span>
          </span>
        </label>
      </section>
    </div>
  );
}

function WicketAlerts({ matchId }: { matchId: string }) {
  const [state, setState] = useState<'checking' | 'off' | 'unavailable' | 'on' | 'needs-install'>('checking');
  const [mode, setMode] = useState<'next' | 'every'>('next');
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    async function look(): Promise<void> {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        // On iPhone, Push only works once the app is on the Home Screen.
        const iOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
        const installed = window.matchMedia('(display-mode: standalone)').matches;
        setState(iOS && !installed ? 'needs-install' : 'unavailable');
        return;
      }

      const key = await calls.pushKey().catch(() => null);
      if (!key?.enabled) {
        setState('unavailable');
        return;
      }

      const reg = await navigator.serviceWorker.getRegistration();
      const existing = await reg?.pushManager.getSubscription();
      setState(existing ? 'on' : 'off');
    }
    void look();
  }, []);

  async function turnOn(): Promise<void> {
    setProblem(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setProblem('Your browser refused notifications.');
        return;
      }

      const key = await calls.pushKey();
      if (!key.key) throw new Error('no key');

      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;

      const subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(key.key),
      });

      await calls.subscribe(matchId, mode, subscription.toJSON());
      setState('on');
    } catch {
      setProblem('Could not turn alerts on.');
    }
  }

  async function turnOff(): Promise<void> {
    const reg = await navigator.serviceWorker.getRegistration();
    const existing = await reg?.pushManager.getSubscription();
    if (existing) {
      await calls.unsubscribe(existing.endpoint).catch(() => {});
      await existing.unsubscribe().catch(() => {});
    }
    setState('off');
  }

  return (
    <section className="card" aria-label="Wicket alerts">
      <h2 className="panel-title" style={{ marginTop: 0 }}>
        Wicket alerts
      </h2>

      {state === 'checking' && <div className="skeleton skeleton-row" />}

      {state === 'needs-install' && (
        <p className="quiet" style={{ marginTop: 0 }}>
          On iPhone, add Krikbuzz to your Home Screen first (Share, then Add to Home Screen), then come back here.
        </p>
      )}

      {state === 'unavailable' && (
        <p className="quiet" style={{ marginTop: 0 }}>
          This browser cannot do wicket alerts.
        </p>
      )}

      {state === 'off' && (
        <>
          <div className="filters" role="group" aria-label="How often">
            <button type="button" className="filter" aria-pressed={mode === 'next'} onClick={() => setMode('next')}>
              Next wicket
            </button>
            <button type="button" className="filter" aria-pressed={mode === 'every'} onClick={() => setMode('every')}>
              Every wicket
            </button>
          </div>
          <button type="button" className="button" onClick={() => void turnOn()}>
            Turn on alerts
          </button>
          <p className="quiet" style={{ fontSize: 13, marginBottom: 0 }}>
            At most one every two minutes.
          </p>
        </>
      )}

      {state === 'on' && (
        <>
          <p style={{ marginTop: 0 }}>Alerts are on.</p>
          <button type="button" className="button button-quiet" onClick={() => void turnOff()}>
            Turn them off
          </button>
        </>
      )}

      {problem && <p className="problem">{problem}</p>}
    </section>
  );
}

/**
 * A VAPID key arrives base64url; PushManager wants bytes.
 * The buffer is allocated explicitly so its type is a plain ArrayBuffer, which is what
 * `applicationServerKey` accepts.
 */
function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
  const standard = padded.replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(standard);

  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
