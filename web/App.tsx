// The shell: the header with the "Lose network" switch, the five tabs, and the
// Third Umpire screen that any panel can open.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Ball } from '#shared/types.ts';
import { Account, type Settings } from './Account.tsx';
import { calls, savedToken, type MatchNow, type Review, type User } from './api.ts';
import { Ask } from './ask/Ask.tsx';
import { Chat } from './chat/Chat.tsx';
import { Card } from './match/Card.tsx';
import { BallFeed, OverStrip, ScoreBar } from './match/Live.tsx';
import { Predict } from './predict/Predict.tsx';
import { SelfTest } from './review-app/SelfTest.tsx';
import { ReviewScreen } from './umpire/ReviewScreen.tsx';
import { useLive } from './useLive.ts';
import { useWide } from './useWide.ts';

type Tab = 'live' | 'predict' | 'chat' | 'ask' | 'card' | 'account';

const TABS: { id: Tab; label: string }[] = [
  { id: 'live', label: 'Live' },
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask' },
  { id: 'card', label: 'Card' },
];

export function App() {
  // `/review` is its own page, so a judge can open it straight from a phone.
  const onReviewPage = window.location.pathname === '/review';
  const matchId = new URLSearchParams(window.location.search).get('match') ?? 'demo';

  const [tab, setTab] = useState<Tab>('live');
  const [user, setUser] = useState<User | null>(null);
  const [now, setNow] = useState<MatchNow | null>(null);
  const [review, setReview] = useState<{ review: Review; balls?: Ball[] } | null>(null);
  const [settings, setSettings] = useState<Settings>({ readEveryBall: false });

  const live = useLive(matchId);
  const wide = useWide();

  useEffect(() => {
    if (!savedToken()) return;
    calls
      .me()
      .then((out) => setUser(out.user))
      .catch(() => setUser(null));
  }, []);

  useEffect(() => {
    calls
      .match(matchId)
      .then(setNow)
      .catch(() => setNow(null));
  }, [matchId]);

  // The snapshot goes stale as the game moves on, so refresh it each over.
  useEffect(() => {
    if (!live.lastOver) return;
    calls
      .match(matchId)
      .then(setNow)
      .catch(() => {});
  }, [live.lastOver, matchId]);

  const openReview = useCallback((next: Review, balls?: Ball[]) => {
    setReview({ review: next, balls });
  }, []);

  /** The balls behind an answer, taken from what this browser already holds. */
  const readBalls = useCallback(
    (seqs: number[]) => {
      const wanted = new Set(seqs);
      return live.balls.filter((b) => wanted.has(b.seq));
    },
    [live.balls],
  );

  /** R2: compare what the socket delivered with the same balls fetched over HTTP. */
  const reviewReconnect = useCallback(async () => {
    const got = live.receivedSeqs;
    const from = got.length > 0 ? got[0]! - 1 : 0;

    let fetched: number[] = [];
    let reachable = true;
    try {
      const out = await calls.balls(matchId, from);
      fetched = out.balls.map((b) => b.seq);
    } catch {
      reachable = false;
    }

    const gaps: number[] = [];
    for (let i = 1; i < got.length; i += 1) {
      if (got[i] !== got[i - 1]! + 1) gaps.push(got[i - 1]!);
    }
    const repeats = got.length - new Set(got).size;

    // Only compare against the stretch both sources cover: the socket may be ahead of HTTP.
    const first = got[0] ?? 0;
    const last = got[got.length - 1] ?? 0;
    const overlap = fetched.filter((s) => s >= first && s <= last);
    const missing = overlap.filter((s) => !got.includes(s));

    const checks = [
      {
        label: `${got.length} received while you watched`,
        ok: got.length > 0,
        detail: got.length > 0 ? `From ball ${first} to ball ${last}.` : 'No balls yet.',
        seqs: got.slice(-10),
      },
      {
        label: 'In order, with no gap',
        ok: gaps.length === 0,
        detail: gaps.length === 0 ? 'Every ball followed the one before it.' : `A jump after ball ${gaps.join(', ')}.`,
      },
      {
        label: 'No repeats',
        ok: repeats === 0,
        detail: repeats === 0 ? 'No ball arrived twice.' : `${repeats} ball(s) arrived more than once.`,
      },
      {
        label: 'The same balls over HTTP',
        ok: reachable && missing.length === 0,
        detail: !reachable
          ? 'Could not reach the API to compare.'
          : missing.length === 0
            ? `HTTP returned the same ${overlap.length} deliveries the socket did.`
            : `HTTP has ${missing.length} the socket never sent: ${missing.slice(0, 5).join(', ')}.`,
        seqs: missing.slice(0, 10),
      },
    ];

    openReview({
      kind: 'reconnect',
      claim:
        live.caughtUp !== null
          ? `${live.caughtUp} bowled while you were away. ${live.caughtUp} received. In order. No repeats.`
          : `${got.length} balls received. In order. No repeats.`,
      checks,
      decision: checks.every((c) => c.ok) ? 'stands' : 'overturned',
    });
  }, [live.receivedSeqs, live.caughtUp, matchId, openReview]);

  // "Read every ball" turns the quiet live region into a talkative one.
  const spokenBall = useMemo(() => {
    if (!settings.readEveryBall || !live.latest) return '';
    const b = live.latest;
    return `${b.label}. ${b.commentary} ${b.score.runs} for ${b.score.wickets}.`;
  }, [settings.readEveryBall, live.latest]);

  if (onReviewPage) {
    return (
      <div className="shell">
        <header className="topbar">
          <h1 className="brand">Krikbuzz Live</h1>
          <a className="pill" href="/">
            Back to the match
          </a>
        </header>
        <SelfTest matchId={matchId} />
      </div>
    );
  }

  const signedIn = user !== null;
  const showLive = tab === 'live' || wide;
  const showPredict = tab === 'predict' || wide;
  const showChat = tab === 'chat' || wide;
  const showAsk = tab === 'ask' || wide;
  const showCard = tab === 'card' || wide;

  return (
    <div className="shell">
      <header className="topbar">
        <h1 className="brand">Krikbuzz Live</h1>

        <span
          className={`pill ${
            live.connection === 'live'
              ? 'pill-live'
              : live.connection === 'unplugged'
                ? 'pill-unplugged'
                : 'pill-offline'
          }`}
        >
          {live.connection === 'live' && `Live · ${live.fans} watching`}
          {live.connection === 'connecting' && 'Connecting'}
          {live.connection === 'offline' && `Offline · retry ${live.retryIn}s`}
          {live.connection === 'unplugged' && 'Network off'}
        </span>

        {/* M3.4: two taps to lose the network, two to get it back. */}
        <button
          type="button"
          className="pill"
          aria-pressed={live.unplugged}
          onClick={() => live.setUnplugged(!live.unplugged)}
        >
          {live.unplugged ? 'Reconnect' : 'Lose network'}
        </button>

        <a className="pill" href="/review">
          Self-test
        </a>
      </header>

      {/* What a screen reader is told, when "read every ball" is on. */}
      <p className="visually-hidden" aria-live="polite">
        {spokenBall}
      </p>

      {live.caughtUp !== null && (
        <div className="caught-up" role="status">
          <span>
            Caught up: {live.caughtUp} ball{live.caughtUp === 1 ? '' : 's'}
          </span>
          <button type="button" className="link-button" onClick={() => void reviewReconnect()}>
            Review this
          </button>
          <button type="button" className="link-button" onClick={live.clearCaughtUp}>
            Dismiss
          </button>
        </div>
      )}

      <ScoreBar live={live} now={now} />

      {/* On phones one panel at a time; from 1024px three columns. */}
      <div className={wide ? 'columns' : undefined}>
        <div>
          {showLive && (
            <>
              <OverStrip live={live} now={now} />
              <BallFeed live={live} />
            </>
          )}
          {showCard && wide && <Card matchId={matchId} live={live} now={now} />}
        </div>

        <div>
          {showPredict && (
            <Predict
              matchId={matchId}
              live={live}
              now={now}
              signedIn={signedIn}
              onNeedAccount={() => setTab('account')}
              onReview={(r) => openReview(r)}
            />
          )}
        </div>

        <div>
          {showChat && (
            <Chat
              matchId={matchId}
              live={live}
              signedIn={signedIn}
              onNeedAccount={() => setTab('account')}
              onReview={(r) => openReview(r)}
            />
          )}
          {showAsk && <Ask matchId={matchId} onReview={openReview} readBalls={readBalls} />}
        </div>
      </div>

      {showCard && !wide && <Card matchId={matchId} live={live} now={now} />}

      {tab === 'account' && (
        <Account matchId={matchId} user={user} onUser={setUser} settings={settings} onSettings={setSettings} />
      )}

      <nav className="tabs" aria-label="Sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className="tab"
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <p style={{ textAlign: 'center' }}>
        <button type="button" className="link-button" onClick={() => setTab('account')}>
          Account and alerts
        </button>
      </p>

      <ReviewScreen review={review?.review ?? null} balls={review?.balls} onClose={() => setReview(null)} />
    </div>
  );
}
