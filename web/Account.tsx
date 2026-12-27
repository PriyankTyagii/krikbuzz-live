// The account sheet: who you are, wicket alerts, and two ways to test the app.
import { useEffect, useRef, useState } from 'react';
import { calls, keepToken, type User } from './api.ts';
import { Icon } from './Icon.tsx';
import { useInstall } from './install.ts';
import { loginLink } from './login/next.ts';

export type Settings = { readEveryBall: boolean };

export function AccountSheet({
  open,
  onClose,
  matchId,
  user,
  settings,
  onSettings,
  onGoOffline,
}: {
  open: boolean;
  onClose(): void;
  matchId: string;
  user: User | null;
  settings: Settings;
  onSettings(next: Settings): void;
  onGoOffline(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  // A native dialog: focus moves in, Esc closes it, and focus goes back to the button.
  useEffect(() => {
    const node = dialog.current;
    if (open && !node?.open) node?.showModal();
    if (!open && node?.open) node.close();
  }, [open]);

  return (
    <dialog
      ref={dialog}
      className="sheet"
      aria-labelledby="account-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialog.current) onClose();
      }}
    >
      {open && (
        <div className="sheet-body">
          <div className="section-head">
            <h2 id="account-title">{user && user.kind !== 'guest' ? user.name : user ? 'Playing as a guest' : 'Your account'}</h2>
            <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
              <Icon name="close" />
            </button>
          </div>

          {user && user.kind !== 'guest' ? (
            <button
              type="button"
              className="button button-plain"
              onClick={() => {
                keepToken(null);
                window.location.assign('/');
              }}
            >
              Sign out
            </button>
          ) : (
            <>
              <p className="quiet">
                {user
                  ? `Others see you as ${user.name}. Create an account and your points come with you.`
                  : 'You can make picks without one. An account lets you chat, and keeps your points on any phone.'}
              </p>
              <a className="button" href={loginLink(user ? 'signup' : 'login')}>
                {user ? 'Save my points' : 'Sign in or create account'}
              </a>
            </>
          )}

          <InstallApp />
          <WicketAlerts matchId={matchId} />

          <label className="toggle">
            <span>
              Announce every ball
              <small>For screen readers. Wickets and boundaries are always announced.</small>
            </span>
            <input
              type="checkbox"
              checked={settings.readEveryBall}
              onChange={(e) => onSettings({ ...settings, readEveryBall: e.target.checked })}
            />
          </label>

          <h3>Try it out</h3>
          <ul className="lines">
            <li>
              <span className="leader-name">
                Lose your signal<small>Come back when you like and see every ball you missed.</small>
              </span>
              <button type="button" className="button button-plain" onClick={onGoOffline}>
                Go offline
              </button>
            </li>
            <li>
              <span className="leader-name">
                Is everything working?<small>A technical check of the whole site, for the curious.</small>
              </span>
              <a className="button button-plain" href="/review">
                Open
              </a>
            </li>
          </ul>
        </div>
      )}
    </dialog>
  );
}

function InstallApp() {
  const { state, install } = useInstall();
  if (state === 'none') return null;
  if (state === 'by-hand') {
    return <p className="quiet">To install Krikbuzz, tap Share, then Add to Home Screen.</p>;
  }
  return (
    <div className="toggle">
      <span>
        Install Krikbuzz
        <small>Opens like an app, and keeps the last scorecard when you are offline.</small>
      </span>
      <button type="button" className="button" onClick={() => void install()}>
        Install
      </button>
    </div>
  );
}

function WicketAlerts({ matchId }: { matchId: string }) {
  const [state, setState] = useState<'checking' | 'off' | 'unavailable' | 'on' | 'needs-install'>('checking');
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
        setProblem('Notifications are blocked. Allow them in your browser settings, then try again.');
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

      await calls.subscribe(matchId, 'every', subscription.toJSON());
      setState('on');
    } catch {
      setProblem('Alerts did not turn on. Try again.');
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

  // Nothing to offer here, so say nothing.
  if (state === 'checking' || state === 'unavailable') return null;

  if (state === 'needs-install') {
    return (
      <p className="quiet">For wicket alerts on iPhone, tap Share, then Add to Home Screen, and open Krikbuzz from there.</p>
    );
  }

  return (
    <div>
      <label className="toggle">
        <span>
          Wicket alerts
          <small>At most one every two minutes.</small>
        </span>
        <input type="checkbox" checked={state === 'on'} onChange={() => void (state === 'on' ? turnOff() : turnOn())} />
      </label>
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
    </div>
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
