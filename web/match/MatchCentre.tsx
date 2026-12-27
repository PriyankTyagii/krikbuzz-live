// The match centre: the scoreboard, five tabs on a phone, three columns on a desk, and the
// Third Umpire screen that any panel can open.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { AccountSheet, type Settings } from '../Account.tsx';
import { savedToken } from '../api.ts';
import { Ask } from '../ask/Ask.tsx';
import { Chat } from '../chat/Chat.tsx';
import { Icon } from '../Icon.tsx';
import { plural } from '../innings.ts';
import { loginLink } from '../login/next.ts';
import { NotFound } from '../NotFound.tsx';
import { Leaderboard, MyPicks, Picker } from '../predict/Predict.tsx';
import { ReviewScreen } from '../umpire/ReviewScreen.tsx';
import { useMatch } from '../useMatch.ts';
import { useWide } from '../useWide.ts';
import { Card } from './Card.tsx';
import { BallFeed, MiniScore, Scoreboard } from './Live.tsx';

const TABS = [
  { id: 'live', label: 'Live' },
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask' },
  { id: 'card', label: 'Scorecard' },
] as const;

type Tab = (typeof TABS)[number]['id'];

const tabInAddress = (): Tab => TABS.find((t) => `#${t.id}` === window.location.hash)?.id ?? 'live';

/** The tab lives in the address, so Back works and a link can open straight on the chat. */
function useTab(): Tab {
  const [tab, setTab] = useState<Tab>(tabInAddress);
  useEffect(() => {
    const onChange = (): void => {
      setTab(tabInAddress());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return tab;
}

export function MatchCentre({ matchId }: { matchId: string }) {
  const tab = useTab();
  const wide = useWide();
  const [accountOpen, setAccountOpen] = useState(false);
  const [settings, setSettings] = useState<Settings>({ readEveryBall: false });
  const { missing, live, now, user, picks, review, openReview, closeReview, readBalls, reviewReconnect } =
    useMatch(matchId);

  // "Announce every ball" turns the quiet live region into a talkative one.
  const spokenBall = useMemo(() => {
    if (!settings.readEveryBall || !live.latest) return '';
    const b = live.latest;
    return `${b.label}. ${b.commentary} ${b.score.runs} for ${b.score.wickets}.`;
  }, [settings.readEveryBall, live.latest]);

  // How many messages arrived from other fans since the chat was last open.
  const newestChat = live.chat.reduce((top, m) => Math.max(top, m.id), 0);
  const [seenChat, setSeenChat] = useState(0);
  const chatOpen = wide || tab === 'chat';
  useEffect(() => {
    if (chatOpen) setSeenChat(newestChat);
  }, [chatOpen, newestChat]);
  const unread = chatOpen ? 0 : live.chat.filter((m) => m.id > seenChat && m.userId !== user?.id).length;

  // A new tab slides in from the side it sits on in the bar.
  const at = TABS.findIndex((t) => t.id === tab);
  const cameFrom = useRef(at);
  const side = at < cameFrom.current ? -1 : at > cameFrom.current ? 1 : 0;
  useEffect(() => {
    cameFrom.current = at;
  }, [at]);
  const [slide, setSlide] = useState(side);
  if (side !== 0 && slide !== side) setSlide(side);

  const show = (id: Tab): boolean => wide || tab === id;
  const offline = live.connection === 'offline' || live.connection === 'unplugged';

  if (missing) return <NotFound what="match" />;

  return (
    <div className={`app app-${tab}`}>
      <header className="topbar">
        <h1 translate="no">
          <a href="/">Krikbuzz Live</a>
        </h1>
        {live.connection === 'live' && live.fans > 0 && (
          <p className="watching">
            <span className="live-dot" aria-hidden="true" />
            {live.fans.toLocaleString()} watching
          </p>
        )}
        <div className="topbar-end">
          {!savedToken() && (
            <a className="topbar-link" href={loginLink()} onClick={(e) => (e.currentTarget.href = loginLink())}>
              Sign in
            </a>
          )}
          <button type="button" className="account-button" aria-label="Account and settings" onClick={() => setAccountOpen(true)}>
            {user && <span>{user.kind === 'guest' ? 'Guest' : user.name}</span>}
            <Icon name="person" />
          </button>
        </div>
      </header>

      {/* What a screen reader is told when "announce every ball" is on. */}
      <p className="visually-hidden" aria-live="polite">
        {spokenBall}
      </p>

      <Scoreboard live={live} now={now} compact={!wide && tab !== 'live'} />
      {!wide && tab === 'live' && <MiniScore live={live} now={now} />}

      <div className="notice-slot" role="status">
        {offline && (
          <p className="notice notice-offline">
            <span>
              {live.connection === 'unplugged'
                ? 'You went offline. The match is still going.'
                : `Connection lost. Trying again${live.retryIn > 0 ? ` in ${live.retryIn}s` : '…'}`}
            </span>
            {live.connection === 'unplugged' && (
              <button type="button" onClick={() => live.setUnplugged(false)}>
                Reconnect
              </button>
            )}
          </p>
        )}
        {!offline && live.caughtUp !== null && (
          <p className="notice">
            <span>Back online. {plural(live.caughtUp, 'missed ball')} added.</span>
            <button type="button" onClick={() => void reviewReconnect()}>
              Check them
            </button>
          </p>
        )}
      </div>

      <main
        className="panels"
        key={wide ? 'all' : tab}
        style={{ '--slide': wide ? 0 : slide } as CSSProperties}
      >
        <div className="column">
          {!wide && tab === 'live' && <Picker picks={picks} live={live} />}
          {show('live') && <BallFeed live={live} />}
        </div>

        <div className="column">
          {show('predict') && (
            <>
              <Picker picks={picks} live={live} explain />
              <MyPicks matchId={matchId} picks={picks.mine} gameNo={live.latest?.gameNo ?? null} onReview={openReview} />
              <Leaderboard matchId={matchId} live={live} userId={user?.id ?? null} />
            </>
          )}
          {show('card') && <Card matchId={matchId} live={live} now={now} />}
        </div>

        <div className="column column-talk">
          {show('chat') && (
            <Chat matchId={matchId} live={live} user={user} onReview={openReview} />
          )}
          {show('ask') && <Ask matchId={matchId} onReview={openReview} readBalls={readBalls} />}
        </div>
      </main>

      <nav
        className="tabs"
        aria-label="Sections"
        style={{ '--at': at } as CSSProperties}
      >
        <span className="tab-bubble" aria-hidden="true" />
        {TABS.map((t) => (
          <a key={t.id} href={`#${t.id}`} aria-current={tab === t.id ? 'page' : undefined}>
            <span className="tab-icon">
              <Icon name={t.id} />
              {t.id === 'chat' && unread > 0 && (
                <span key={unread} className="tab-count" aria-hidden="true">
                  {unread > 9 ? '9+' : unread}
                </span>
              )}
            </span>
            {t.label}
            {t.id === 'chat' && unread > 0 && <span className="visually-hidden">, {plural(unread, 'new message')}</span>}
          </a>
        ))}
      </nav>

      <AccountSheet
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        matchId={matchId}
        user={user}
        settings={settings}
        onSettings={setSettings}
        onGoOffline={() => {
          setAccountOpen(false);
          live.setUnplugged(true);
        }}
      />
      <ReviewScreen review={review?.review ?? null} balls={review?.balls} onClose={closeReview} />
    </div>
  );
}
