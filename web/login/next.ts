// Where to go after signing in. The page that sent the fan here is where they go back to.

/** Only a path on this site: a link must never be able to send a fan somewhere else. */
export function safeNext(raw: string | null, origin: string): string {
  if (!raw) return '/live';
  try {
    const url = new URL(raw, origin);
    if (url.origin !== origin || url.pathname === '/login') return '/live';
    return url.pathname + url.search + url.hash;
  } catch {
    return '/live';
  }
}

export function loginLink(mode: 'login' | 'signup' = 'login'): string {
  const { pathname, search, hash } = window.location;
  const from = pathname === '/' ? '/live' : pathname + search + hash;
  return `/login?${mode === 'signup' ? 'new=1&' : ''}next=${encodeURIComponent(from)}`;
}
