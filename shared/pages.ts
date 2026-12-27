// The addresses the web app answers to. The server uses this list to send a real 404 status
// and the browser uses it to pick the page, so the two can never disagree.
const PAGES = ['/', '/live', '/login', '/review'] as const;

export type Page = (typeof PAGES)[number];

/** The page at this address, or null when there is none. A trailing slash is forgiven. */
export function pageAt(pathname: string): Page | null {
  const path = pathname.replace(/\/+$/, '') || '/';
  return PAGES.find((page) => page === path) ?? null;
}
