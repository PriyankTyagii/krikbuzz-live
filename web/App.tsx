import { useEffect, useState } from 'react';

type Health = 'checking' | 'ok' | 'down';

export function App() {
  const [health, setHealth] = useState<Health>('checking');

  useEffect(() => {
    const stop = new AbortController();
    fetch('/api/health', { signal: stop.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((body: { status?: string }) => setHealth(body.status === 'ok' ? 'ok' : 'down'))
      .catch(() => {
        if (!stop.signal.aborted) setHealth('down');
      });
    return () => stop.abort();
  }, []);

  return (
    <main style={{ maxWidth: 720, margin: '0 auto', padding: 16 }}>
      <h1 style={{ fontVariationSettings: "'wdth' 75, 'wght' 800", margin: '8px 0' }}>
        Krikbuzz Live
      </h1>
      <p className="quiet" style={{ marginTop: 0 }}>
        An always-on cricket match centre where any claim can go to a Third Umpire.
      </p>
      <section className="card" aria-live="polite">
        <strong>Server</strong>{' '}
        {health === 'checking' && <span className="quiet">checking…</span>}
        {health === 'ok' && <span style={{ color: 'var(--grass)' }}>ok</span>}
        {health === 'down' && <span style={{ color: 'var(--wicket)' }}>not reachable</span>}
      </section>
    </main>
  );
}
