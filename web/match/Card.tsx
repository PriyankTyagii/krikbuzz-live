// The full scorecard, the innings summaries and the last five results.
//
// B2: the last scorecard and its time are kept in localStorage, so the installed app
// opens offline showing what it last knew.
import { useCallback, useEffect, useState } from 'react';
import { calls, type MatchNow, type Scorecard } from '../api.ts';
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

  if (problem) {
    return (
      <p className="problem">
        Could not load the scorecard.{' '}
        <button type="button" className="link-button" onClick={() => void load()}>
          Try again
        </button>
      </p>
    );
  }

  if (!card) {
    return (
      <section className="card">
        <div className="skeleton skeleton-row" />
        <div className="skeleton skeleton-row" />
        <div className="skeleton skeleton-row" />
      </section>
    );
  }

  return (
    <div className="stack">
      {savedAt && (
        <p className="problem">
          Offline. Scorecard as of {new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })},{' '}
          {minutesAgo(savedAt)} minutes ago.
        </p>
      )}

      {card.innings.length === 0 && <p className="empty">The first ball is on its way.</p>}

      {card.innings.map((innings) => {
        const summary = card.summaries.find((s) => s.innings === innings.innings);
        return (
          <section className="card" key={innings.innings} aria-label={`Innings ${innings.innings}`}>
            <h2 className="panel-title" style={{ marginTop: 0 }}>
              {innings.battingTeam} &middot; {innings.total.runs}-{innings.total.wickets} ({innings.total.overs})
            </h2>

            {summary && (
              <p style={{ marginTop: 0 }}>
                {summary.summary}{' '}
                <span className="quiet" style={{ fontSize: 13 }}>
                  ({summary.source === 'ai' ? 'worded by AI, numbers from the balls' : 'from the balls'})
                </span>
              </p>
            )}

            <div className="table-wrap">
              <table className="rows">
                <caption className="visually-hidden">Batting</caption>
                <thead>
                  <tr>
                    <th>Batter</th>
                    <th />
                    <th className="num">R</th>
                    <th className="num">B</th>
                    <th className="num">4s</th>
                    <th className="num">6s</th>
                    <th className="num">SR</th>
                  </tr>
                </thead>
                <tbody>
                  {innings.batting.map((row) => (
                    <tr key={row.name}>
                      <td>{row.name}</td>
                      <td className="quiet" style={{ fontSize: 13 }}>
                        {row.out ?? 'not out'}
                      </td>
                      <td className="num">{row.runs}</td>
                      <td className="num">{row.balls}</td>
                      <td className="num">{row.fours}</td>
                      <td className="num">{row.sixes}</td>
                      <td className="num">{row.strikeRate.toFixed(1)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td colSpan={2}>
                      <strong>Extras</strong>
                    </td>
                    <td className="num">
                      <strong>{innings.extras.total}</strong>
                    </td>
                    <td colSpan={4} className="quiet" style={{ fontSize: 13 }}>
                      {innings.extras.wide} wd, {innings.extras.noball} nb, {innings.extras.bye} b,{' '}
                      {innings.extras.legbye} lb
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="table-wrap" style={{ marginTop: 14 }}>
              <table className="rows">
                <caption className="visually-hidden">Bowling</caption>
                <thead>
                  <tr>
                    <th>Bowler</th>
                    <th className="num">O</th>
                    <th className="num">M</th>
                    <th className="num">R</th>
                    <th className="num">W</th>
                    <th className="num">Econ</th>
                  </tr>
                </thead>
                <tbody>
                  {innings.bowling.map((row) => (
                    <tr key={row.name}>
                      <td>{row.name}</td>
                      <td className="num">{row.overs}</td>
                      <td className="num">{row.maidens}</td>
                      <td className="num">{row.runs}</td>
                      <td className="num">{row.wickets}</td>
                      <td className="num">{row.economy.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {innings.fallOfWickets.length > 0 && (
              <p className="quiet" style={{ fontSize: 14, marginBottom: 0 }}>
                <strong>Fall of wickets:</strong>{' '}
                {innings.fallOfWickets.map((f) => `${f.runs}-${f.wicket} (${f.playerOut}, ${f.overs})`).join(', ')}
              </p>
            )}

            {innings.partnership && (
              <p className="quiet" style={{ fontSize: 14, margin: '4px 0 0' }}>
                <strong>Partnership:</strong> {innings.partnership.runs} from {innings.partnership.balls} balls,{' '}
                {innings.partnership.batters[0]} and {innings.partnership.batters[1]}
              </p>
            )}
          </section>
        );
      })}

      {now && now.lastResults.length > 0 && (
        <section className="card" aria-label="Last five results">
          <h2 className="panel-title" style={{ marginTop: 0 }}>
            Last five games
          </h2>
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            {now.lastResults.map((r) => (
              <li key={r.game_no}>
                Game {r.game_no}: {r.result}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function minutesAgo(at: number): number {
  return Math.max(1, Math.round((Date.now() - at) / 60000));
}
