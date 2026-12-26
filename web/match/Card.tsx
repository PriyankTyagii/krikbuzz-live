// The full scorecard, the innings summaries and the last five results.
//
// B2: the last scorecard and its time are kept in localStorage, so the installed app
// opens offline showing what it last knew.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { calls, type MatchNow, type Scorecard } from '../api.ts';
import { liveScorecard, plural } from '../innings.ts';
import type { Live } from '../useLive.ts';

const OFFLINE_KEY = 'krikbuzz.scorecard';

type Saved = { at: number; card: Scorecard };

function keep(card: Scorecard): void {
  try {
    localStorage.setItem(OFFLINE_KEY, JSON.stringify({ at: Date.now(), card } satisfies Saved));
  } catch {
    /* storage can be refused; the live page still works */
  }
}

function lastKnown(): Saved | null {
  try {
    const raw = localStorage.getItem(OFFLINE_KEY);
    return raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    return null;
  }
}

export function Card({ matchId, live, now }: { matchId: string; live: Live; now: MatchNow | null }) {
  const [card, setCard] = useState<Scorecard | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [problem, setProblem] = useState(false);

  const load = useCallback(async () => {
    try {
      const out = await calls.scorecard(matchId);
      setCard(out);
      setSavedAt(null);
      setProblem(false);
      keep(out);
    } catch {
      // Offline: show the last scorecard we stored, and say how old it is.
      const held = lastKnown();
      if (held) {
        setCard(held.card);
        setSavedAt(held.at);
      } else {
        setProblem(true);
      }
    }
  }, [matchId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Refresh at the end of each over rather than on every ball.
  useEffect(() => {
    if (live.lastOver?.event === 'scored') void load();
  }, [live.lastOver, load]);

  // The server's copy is one over old at most. The innings being played is redrawn every ball.
  const current = useMemo(() => liveScorecard(live.balls), [live.balls]);
  const [chosen, setChosen] = useState<number | null>(null);

  if (problem) {
    return (
      <p className="section error">
        The scorecard did not load.{' '}
        <button type="button" className="link" onClick={() => void load()}>
          Try again
        </button>
      </p>
    );
  }

  const newest = card?.innings[card.innings.length - 1];
  const shown = card?.innings.find((i) => i.innings === chosen) ?? newest;
  if (!card || !shown) {
    return (
      <section className="section" aria-label="Scorecard" aria-busy="true">
        <div className="skeleton" />
        <div className="skeleton" />
        <div className="skeleton" />
      </section>
    );
  }

  const isCurrent = live.latest?.gameNo === card.gameNo && live.latest.innings === shown.innings;
  const innings = isCurrent && current ? { ...shown, ...current } : shown;
  const summary = card.summaries.find((s) => s.innings === innings.innings);
  const nameOf = (code: string): string =>
    [now?.teams?.a, now?.teams?.b].find((t) => t?.code === code)?.name ?? code;

  return (
    <section className="section" aria-labelledby="card-title">
      {savedAt && (
        <p className="error">You are offline. This scorecard is from {plural(minutesAgo(savedAt), 'minute')} ago.</p>
      )}

      {card.innings.length > 1 && (
        <div className="switch switch-wide" role="group" aria-label="Innings">
          {card.innings.map((i) => (
            <button key={i.innings} type="button" aria-pressed={i.innings === innings.innings} onClick={() => setChosen(i.innings)}>
              {i.battingTeam}
            </button>
          ))}
        </div>
      )}

      <div className="section-head">
        <h2 id="card-title">{nameOf(innings.battingTeam)}</h2>
        <p className="card-total">
          <strong>
            {innings.total.runs}-{innings.total.wickets}
          </strong>{' '}
          ({innings.total.overs})
        </p>
      </div>

      {summary && (
        <div className="summary">
          {summary.source === 'ai' && <p>{summary.summary}</p>}
          <ul>
            {summary.highlights.map((h) => (
              <li key={h.kind}>{h.text}</li>
            ))}
          </ul>
        </div>
      )}

      <table className="rows">
        <caption className="visually-hidden">Batting</caption>
        <thead>
          <tr>
            <th scope="col">Batter</th>
            <th scope="col">R</th>
            <th scope="col">B</th>
            <th scope="col">4s</th>
            <th scope="col">6s</th>
            <th scope="col">SR</th>
          </tr>
        </thead>
        <tbody>
          {innings.batting.map((row) => (
            <tr key={row.name} className={row.out === null ? 'batting' : undefined}>
              <th scope="row">
                {row.name}
                <small>{row.out ?? 'not out'}</small>
              </th>
              <td>
                <strong>{row.runs}</strong>
              </td>
              <td>{row.balls}</td>
              <td>{row.fours}</td>
              <td>{row.sixes}</td>
              <td>{row.strikeRate.toFixed(0)}</td>
            </tr>
          ))}
          <tr>
            <th scope="row">
              Extras
              <small>
                {extrasText(innings.extras)}
              </small>
            </th>
            <td>
              <strong>{innings.extras.total}</strong>
            </td>
            <td colSpan={4} />
          </tr>
        </tbody>
      </table>

      <table className="rows">
        <caption className="visually-hidden">Bowling</caption>
        <thead>
          <tr>
            <th scope="col">Bowler</th>
            <th scope="col">O</th>
            <th scope="col">M</th>
            <th scope="col">R</th>
            <th scope="col">W</th>
            <th scope="col">Econ</th>
          </tr>
        </thead>
        <tbody>
          {innings.bowling.map((row) => (
            <tr key={row.name}>
              <th scope="row">{row.name}</th>
              <td>{row.overs}</td>
              <td>{row.maidens}</td>
              <td>{row.runs}</td>
              <td>
                <strong>{row.wickets}</strong>
              </td>
              <td>{row.economy.toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {innings.fallOfWickets.length > 0 && (
        <>
          <h3>Fall of wickets</h3>
          <ul className="lines">
            {innings.fallOfWickets.map((f) => (
              <li key={f.wicket}>
                <strong>
                  {f.runs}-{f.wicket}
                </strong>
                <span className="leader-name">{f.playerOut}</span>
                <span className="quiet">{f.overs}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {now && now.lastResults.length > 0 && (
        <>
          <h3>Earlier matches</h3>
          <ul className="lines">
            {now.lastResults.map((r) => (
              <li key={r.game_no}>
                <span className="leader-name">{r.result}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function extrasText(e: { wide: number; noball: number; bye: number; legbye: number }): string {
  const parts: [number, string][] = [[e.wide, 'wide'], [e.noball, 'no-ball'], [e.bye, 'bye'], [e.legbye, 'leg bye']];
  return parts.filter(([n]) => n > 0).map(([n, what]) => plural(n, what)).join(', ');
}

function minutesAgo(at: number): number {
  return Math.max(1, Math.round((Date.now() - at) / 60000));
}
