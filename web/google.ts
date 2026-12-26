// "Continue with Google", through Firebase Authentication.
//
// Firebase only proves who the fan is. The server checks that proof and hands back our own
// token, so the rest of the app has one kind of login. Only the auth package is loaded, and
// only on the sign-in page.
import { calls } from './api.ts';

/** The failures a fan, or whoever set the site up, can do something about. */
const PROBLEMS: Record<string, string> = {
  'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups for this site and try again.',
  'auth/unauthorized-domain': 'Google sign-in is not switched on for this web address yet. Use your email for now.',
  'auth/network-request-failed': 'Could not reach Google. Check your connection and try again.',
};

type Ready = { signIn(): Promise<string | null> };
let ready: Promise<Ready | null> | undefined;

async function load(): Promise<Ready | null> {
  const { firebase } = await calls.providers();
  if (!firebase) return null;

  const [{ initializeApp }, auth] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
  const client = auth.initializeAuth(initializeApp(firebase), {
    persistence: auth.inMemoryPersistence, // our token is the session, not Firebase's
    popupRedirectResolver: auth.browserPopupRedirectResolver,
  });
  client.useDeviceLanguage();

  return {
    async signIn() {
      try {
        const done = await auth.signInWithPopup(client, new auth.GoogleAuthProvider());
        return await done.user.getIdToken();
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return null;
        console.warn('[google]', code ?? err);
        throw new Error(PROBLEMS[code ?? ''] ?? 'Google sign-in did not work. Try again, or use your email.');
      }
    },
  };
}

/** True when the server is set up for Google and the library has loaded. */
export async function googleReady(): Promise<boolean> {
  ready ??= load().catch(() => null);
  const got = await ready;
  if (!got) ready = undefined; // a failed load may work on the next try
  return got !== null;
}

/** The Google ID token for our server, or null if the fan closed the pop-up. */
export async function signInWithGoogle(): Promise<string | null> {
  const got = await ready;
  if (!got) throw new Error('Google sign-in is not ready');
  return got.signIn();
}
