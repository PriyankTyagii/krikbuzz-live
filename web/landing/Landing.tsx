// The landing page: one cricket ground in 3D, and four things worth knowing on the way round it.
// Visitors can bat an over right there. The score on it is the real match, being played now.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Ball } from '#shared/types.ts';
import { calls, savedToken, type User } from '../api.ts';
import { Icon } from '../Icon.tsx';
import { ballsLeft, plural, versus } from '../innings.ts';
import { DemoNote } from '../DemoNote.tsx';
import { loginLink } from '../login/next.ts';
import { useLive } from '../useLive.ts';
import type { Scene, Shot } from './scene.ts';
import { createSound, soundWanted } from './sound.ts';

const BALLS = 6;
const BEST = 'krikbuzz-best-over';

const readBest = (): number => {
  try {
    return Number(localStorage.getItem(BEST)) || 0;
  } catch {
    return 0;
  }
};

export function Landing({ matchId }: { matchId: string }) {
  const live = useLive(matchId);
  const [user, setUser] = useState<User | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<Scene | null>(null);
  const sections = useRef<HTMLElement>(null);
  const [ready, setReady] = useState(false);
  const [paused, setPaused] = useState(false);
  const [batting, setBatting] = useState(false);
  const [shots, setShots] = useState<Shot[]>([]);
  const [sound] = useState(createSound);
  const onShot = useRef<(shot: Shot) => void>(() => {});

  useEffect(() => {
    if (!savedToken()) return;
    calls
      .me()
      .then((out) => setUser(out.user))
      .catch(() => {});
  }, []);

  // The words are readable straight away. The 3D is a separate download that fades in behind
  // them, and a browser without WebGL simply keeps the plain dark ground.
  useEffect(() => {
    let gone = false;
    void Promise.all([import('./scene.ts'), document.fonts.ready])
      .then(([{ createScene }]) => {
        if (gone || !canvas.current) return;
        scene.current = createScene(
          canvas.current,
          { onShot: (shot) => onShot.current(shot), onReady: () => setReady(true), onNoise: (noise) => sound.play(noise) },
          window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        );
        follow();
      })
      .catch((err: Error) => console.warn('[landing] no 3D here:', err.message));

    /** Which scene is on screen, as a number the camera can move between. */
    function follow(): void {
      const parts = [...(sections.current?.children ?? [])] as HTMLElement[];
      const y = window.scrollY;
      let at = 0;
      parts.forEach((part, i) => {
        const next = parts[i + 1];
        const from = part.offsetTop + part.offsetHeight - window.innerHeight;
        const to = next ? next.offsetTop + next.offsetHeight - window.innerHeight : from;
        if (next && y >= from) at = i + Math.min(1, (y - from) / Math.max(1, to - from));
      });
      scene.current?.setStage(at);
    }
    window.addEventListener('scroll', follow, { passive: true });
    window.addEventListener('resize', follow);
    return () => {
      gone = true;
      window.removeEventListener('scroll', follow);
      window.removeEventListener('resize', follow);
      sound.stop();
      scene.current?.dispose();
      scene.current = null;
    };
  }, [sound]);

  onShot.current = (shot) => {
    if (batting) setShots((held) => (held.length < BALLS ? [...held, shot] : held));
  };

  const start = useCallback(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    setShots([]);
    setPaused(false);
    setBatting(true);
    scene.current?.setStage(0);
    scene.current?.setPlaying(true);
    sound.start();
  }, [sound]);

  const stop = useCallback(() => {
    setBatting(false);
    scene.current?.setPlaying(false);
    sound.stop();
  }, [sound]);

  // Who is playing changes only when a new match starts.
  const [teams, setTeams] = useState('');
  const gameNo = live.latest?.gameNo;
  useEffect(() => {
    calls
      .match(matchId)
      .then(({ teams: sides }) => sides && setTeams(versus(sides)))
      .catch(() => {});
  }, [matchId, gameNo]);

  return (
    <div className="landing">
      <canvas ref={canvas} className="landing-ground" data-ready={ready} aria-hidden="true" />

      <div inert={batting} style={batting ? { visibility: 'hidden' } : undefined}>
        <header className="landing-bar">
          <a className="brand" href="/" translate="no">
            Krikbuzz Live
          </a>
          {user && user.kind !== 'guest' ? (
            <a className="topbar-link" href="/live">
              {user.name}
            </a>
          ) : (
            <a className="topbar-link" href={loginLink()}>
              Sign in
            </a>
          )}
        </header>

        <main ref={sections}>
          <section className="scene scene-first">
            <h1>Be there for every ball.</h1>
            {live.latest && <LiveScore ball={live.latest} teams={teams} />}
            <div className="scene-actions">
              <a className="button button-chalk" href="/live">
                Watch the match
              </a>
              {ready && (
                <button type="button" className="button button-ghost" onClick={start}>
                  Bat an over
                </button>
              )}
            </div>
          </section>

          <section className="scene">
            <h2>The moment it’s bowled.</h2>
            <p>Score, shot and commentary reach every fan in under a second.</p>
          </section>

          <section className="scene">
            <h2>Call the next over.</h2>
            <p>Pick the runs before the first ball. Ten points for the right range, three for the one beside it.</p>
            <a href="/live#predict">Make your pick</a>
          </section>

          <section className="scene">
            <h2>Lose signal, not the match.</h2>
            <p>Go through a tunnel and come back. Every ball you missed is there, in order.</p>
          </section>

          <section className="scene scene-last">
            <h2>Your seat is ready.</h2>
            <p>Join the chat, make your calls, and ask about the match in English, Hindi or Hinglish.</p>
            <div className="scene-actions">
              <a className="button button-chalk" href="/live">
                Watch the match
              </a>
              {(!user || user.kind === 'guest') && (
                <a className="button button-ghost" href={loginLink('signup')}>
                  Create account
                </a>
              )}
            </div>
          </section>
        </main>

        {ready && (
          <button
            type="button"
            className="landing-pause"
            aria-label={paused ? 'Play animation' : 'Pause animation'}
            onClick={() => {
              scene.current?.setPaused(!paused);
              setPaused(!paused);
            }}
          >
            <Icon name={paused ? 'play' : 'pause'} />
          </button>
        )}
      </div>

      {batting && <Over shots={shots} onSwing={() => scene.current?.swing()} onAgain={start} onStop={stop} onSound={sound.setOn} />}
    </div>
  );
}

/** The match being played now, big enough to read from across the room. */
function LiveScore({ ball, teams }: { ball: Ball; teams: string }) {
  const { batting, runs, wickets, overs, target, need } = ball.score;
  const left = ballsLeft(ball);
  return (
    <div className="live-score-box">
      <a className="live-score" href="/live">
        <span className="live-score-top">
          <span className="live-tag">Live</span>
          <strong>{teams || batting}</strong>
        </span>
        <span className="live-score-main">
          <span className="live-score-team">{batting}</span>
          <strong key={`${runs}-${wickets}`}>
            {runs}-{wickets}
          </strong>
          <span className="live-score-overs">{overs} overs</span>
        </span>
        <span className="live-score-line">
          {target !== null && need !== null && need > 0 && left > 0
            ? `Need ${plural(need, 'run')} from ${plural(left, 'ball')}`
            : target === null
              ? 'First innings'
              : 'Match finished. The next one is about to start.'}
        </span>
      </a>
      <DemoNote />
    </div>
  );
}

function wordFor(shot: Shot): { word: string; note: string; tone: string } {
  if (shot.out) {
    const note = { none: 'You left it', early: 'Too early', late: 'Too late', good: '' }[shot.timing];
    return { word: 'Bowled!', note, tone: 'bat-out' };
  }
  if (shot.runs === 6) return { word: 'Six!', note: `${shot.metres} metres`, tone: 'bat-six' };
  if (shot.runs === 4) return { word: 'Four!', note: 'Nearly perfect', tone: '' };
  return { word: String(shot.runs), note: 'Mistimed, but safe', tone: '' };
}

/** Six balls. A tap, a click or the space bar swings. */
function Over({
  shots,
  onSwing,
  onAgain,
  onStop,
  onSound,
}: {
  shots: Shot[];
  onSwing(): void;
  onAgain(): void;
  onStop(): void;
  onSound(on: boolean): void;
}) {
  const [loud, setLoud] = useState(soundWanted);
  const [last, setLast] = useState<{ shot: Shot; n: number } | null>(null);
  const [done, setDone] = useState(false);
  const [best, setBest] = useState(readBest);
  const pad = useRef<HTMLDivElement>(null);
  const runs = shots.reduce((sum, s) => sum + s.runs, 0);
  const sixes = shots.filter((s) => s.runs === 6).length;

  useEffect(() => {
    pad.current?.focus();
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = before;
    };
  }, []);

  useEffect(() => {
    const shot = shots.at(-1);
    if (!shot) {
      setLast(null);
      setDone(false);
      return;
    }
    setLast({ shot, n: shots.length });
    if (shot.runs >= 4) navigator.vibrate?.(shot.runs === 6 ? [30, 40, 60] : 30);
    const clear = window.setTimeout(() => setLast(null), 1500);
    const end = shots.length >= BALLS ? window.setTimeout(() => setDone(true), 1900) : undefined;
    return () => {
      window.clearTimeout(clear);
      window.clearTimeout(end);
    };
  }, [shots]);

  useEffect(() => {
    if (!done || runs <= best) return;
    try {
      localStorage.setItem(BEST, String(runs));
    } catch {
      /* private browsing: the best score just is not kept */
    }
    setBest(runs);
  }, [done, runs, best]);

  useEffect(() => {
    function key(event: KeyboardEvent): void {
      if (event.key === 'Escape') onStop();
      if (event.key === ' ' && !done && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        if (!event.repeat) onSwing();
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [done, onStop, onSwing]);

  const said = last && wordFor(last.shot);

  return (
    <div ref={pad} className="bat" tabIndex={-1} role="group" aria-label="Bat an over" onPointerDown={() => !done && onSwing()}>
      {!done && (
        <div className="bat-top">
          <div>
            <strong className="bat-runs">
              {runs} {runs === 1 ? 'run' : 'runs'}
            </strong>
            <div className="bat-over" role="img" aria-label={`${shots.length} of ${BALLS} balls faced`}>
              {Array.from({ length: BALLS }, (_, i) => {
                const s = shots[i];
                const tone = s?.out ? ' token-wicket' : s?.runs === 6 ? ' token-six' : s?.runs === 4 ? ' token-four' : '';
                return (
                  <span key={i} className={`token${tone}`}>
                    {s ? (s.out ? 'W' : s.runs) : ''}
                  </span>
                );
              })}
            </div>
          </div>
          <div className="scene-actions" onPointerDown={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="button button-ghost button-icon"
              aria-label="Sound"
              aria-pressed={loud}
              onClick={() => {
                onSound(!loud);
                setLoud(!loud);
              }}
            >
              <Icon name={loud ? 'sound' : 'muted'} />
            </button>
            <button type="button" className="button button-ghost" onClick={onStop}>
              Stop
            </button>
          </div>
        </div>
      )}

      {said && last && !done && (
        <p key={last.n} className={`bat-shout ${said.tone}`} role="status">
          {said.word}
          <small>{said.note}</small>
        </p>
      )}
      {!done && shots.length === 0 && <p className="bat-hint">Tap or press space as the ball reaches your bat</p>}

      {done && (
        <div className="bat-end">
          <h2>
            {runs} off {BALLS} balls
          </h2>
          <p>
            {sixes > 0 && `${sixes} ${sixes === 1 ? 'six' : 'sixes'}. `}
            {runs >= best ? 'Your best over yet.' : `Your best is ${best}.`}
          </p>
          <div className="scene-actions">
            <button type="button" className="button button-chalk" autoFocus onClick={onAgain}>
              Bat again
            </button>
            <a className="button button-ghost" href="/live">
              Watch the real match
            </a>
          </div>
          <button type="button" className="link" style={{ color: 'inherit' }} onClick={onStop}>
            Close
          </button>
        </div>
      )}
    </div>
  );
}
