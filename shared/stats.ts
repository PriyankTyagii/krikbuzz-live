// One function per question that "Ask the match" can answer.
//
// The AI picks which of these to call and who it is about. It never sees a score and
// never writes a number: code adds up the stored balls and fills the sentence. That is
// why a made-up statistic cannot come out of Ask.
import {
  BALLS_PER_OVER,
  OVERS_PER_INNINGS,
  buildScorecard,
  isLegalDelivery,
  oversString,
  requiredRate,
  runRate,
  tally,
  wicketToBowler,
} from './rules.ts';
import type { ScriptedBall } from './types.ts';

export const INTENTS = [
  'score', 'run_rate', 'required_rate', 'target', 'top_scorer', 'top_wicket_taker',
  'batter', 'bowler', 'partnership', 'last_wicket', 'fall_of_wickets', 'over_runs',
  'best_over', 'boundaries', 'extras', 'who_is_batting', 'last_result', 'cannot_answer',
] as const;

export type Intent = (typeof INTENTS)[number];

/** Everything a stats function may read. Nothing here came from the AI. */
export type MatchFacts = {
  matchId: string;
  gameNo: number;
  innings: number;
  /** The balls of the current innings, in order. */
  balls: readonly ScriptedBall[];
  /** The balls of the first innings, for a chase. */
  firstInningsBalls: readonly ScriptedBall[];
  battingCode: string;
  bowlingCode: string;
  target: number | null;
  lastResult: string | null;
};

/** What a stats function gives back. `seqs` names the balls behind the number. */
export type StatAnswer = {
  answer: string;
  value: number | null;
  /** Indexes into `facts.balls`; the server turns these into real `seq` numbers. */
  used: number[];
  refused: boolean;
};

function said(answer: string, value: number | null = null, used: number[] = []): StatAnswer {
  return { answer, value, used, refused: false };
}

function refuse(answer: string): StatAnswer {
  return { answer, value: null, used: [], refused: true };
}

/** "1 six", "2 sixes". */
export const count = (n: number, what: 'four' | 'six'): string =>
  `${n} ${n === 1 ? what : what === 'six' ? 'sixes' : 'fours'}`;

const everyBall = (facts: MatchFacts): number[] => facts.balls.map((_b, i) => i);

export function score(facts: MatchFacts): StatAnswer {
  const t = tally(facts.balls);
  const where = `after ${oversString(t.legalBalls)} overs`;
  return said(
    `${facts.battingCode} are ${t.runs} for ${t.wickets} ${where}.`,
    t.runs,
    everyBall(facts),
  );
}

export function currentRunRate(facts: MatchFacts): StatAnswer {
  const t = tally(facts.balls);
  if (t.legalBalls === 0) return said(`${facts.battingCode} have not faced a ball yet.`, 0);
  const rate = runRate(t.runs, t.legalBalls);
  return said(`The run rate is ${rate.toFixed(2)}.`, rate, everyBall(facts));
}

export function chaseRate(facts: MatchFacts): StatAnswer {
  if (facts.target === null) return refuse('Nobody is chasing yet. This is the first innings.');
  const t = tally(facts.balls);
  const need = Math.max(0, facts.target - t.runs);
  const ballsLeft = OVERS_PER_INNINGS * BALLS_PER_OVER - t.legalBalls;
  const rate = requiredRate(need, ballsLeft);
  if (rate === null || need === 0) {
    return said(`${facts.battingCode} have already passed the target.`, 0, everyBall(facts));
  }
  return said(
    `${facts.battingCode} need ${need} from ${ballsLeft} balls, a required rate of ${rate.toFixed(2)}.`,
    rate,
    everyBall(facts),
  );
}

export function target(facts: MatchFacts): StatAnswer {
  if (facts.target === null) return refuse('There is no target yet. The first innings is still on.');
  const t = tally(facts.balls);
  const need = Math.max(0, facts.target - t.runs);
  return said(`The target is ${facts.target}. ${facts.battingCode} need ${need} more.`, facts.target);
}

/** If players tie for top scorer, name them all. */
export function topScorer(facts: MatchFacts): StatAnswer {
  const card = buildScorecard(facts.balls);
  const scored = card.batting.filter((r) => r.balls > 0);
  if (scored.length === 0) return said('Nobody has faced a ball yet.', 0);

  const best = Math.max(...scored.map((r) => r.runs));
  const names = scored.filter((r) => r.runs === best).map((r) => r.name);
  const used = facts.balls
    .map((b, i) => (names.includes(b.batter) ? i : -1))
    .filter((i) => i >= 0);

  if (names.length === 1) return said(`${names[0]} is the top scorer with ${best}.`, best, used);
  return said(`${joinNames(names)} share the top score with ${best} each.`, best, used);
}

export function topWicketTaker(facts: MatchFacts): StatAnswer {
  const card = buildScorecard(facts.balls);
  const withWickets = card.bowling.filter((r) => r.wickets > 0);
  if (withWickets.length === 0) return said('No bowler has taken a wicket yet.', 0);

  const best = Math.max(...withWickets.map((r) => r.wickets));
  const names = withWickets.filter((r) => r.wickets === best).map((r) => r.name);
  const used = facts.balls
    .map((b, i) => (names.includes(b.bowler) && wicketToBowler(b) ? i : -1))
    .filter((i) => i >= 0);

  if (names.length === 1) {
    const row = withWickets.find((r) => r.name === names[0])!;
    return said(`${names[0]} has ${best} for ${row.runs}.`, best, used);
  }
  return said(`${joinNames(names)} have ${best} wickets each.`, best, used);
}

export function batter(facts: MatchFacts, name: string): StatAnswer {
  const card = buildScorecard(facts.balls);
  const row = card.batting.find((r) => r.name === name);
  if (!row) return refuse(`${name} has not batted in this innings.`);

  const used = facts.balls.map((b, i) => (b.batter === name ? i : -1)).filter((i) => i >= 0);
  const out = row.out ? `, out ${row.out}` : ', not out';
  return said(
    `${name} has ${row.runs} from ${row.balls} balls with ${count(row.fours, 'four')} and ${count(row.sixes, 'six')}${out}.`,
    row.runs,
    used,
  );
}

export function bowler(facts: MatchFacts, name: string): StatAnswer {
  const card = buildScorecard(facts.balls);
  const row = card.bowling.find((r) => r.name === name);
  if (!row) return refuse(`${name} has not bowled in this innings.`);

  const used = facts.balls.map((b, i) => (b.bowler === name ? i : -1)).filter((i) => i >= 0);
  return said(
    `${name} has ${row.wickets} for ${row.runs} from ${row.overs} overs, economy ${row.economy.toFixed(2)}.`,
    row.wickets,
    used,
  );
}

export function partnership(facts: MatchFacts): StatAnswer {
  const card = buildScorecard(facts.balls);
  const p = card.partnership;
  if (!p) return said('No partnership yet. The innings has not started.', 0);
  return said(
    `${p.batters[0]} and ${p.batters[1]} have put on ${p.runs} from ${p.balls} balls.`,
    p.runs,
  );
}

export function lastWicket(facts: MatchFacts): StatAnswer {
  for (let i = facts.balls.length - 1; i >= 0; i -= 1) {
    const b = facts.balls[i]!;
    if (!b.wicket) continue;
    const card = buildScorecard(facts.balls.slice(0, i + 1));
    const fall = card.fallOfWickets[card.fallOfWickets.length - 1]!;
    return said(
      `${b.wicket.playerOut} was the last to go, ${describeOut(b)} at ${fall.runs} for ${fall.wicket} in over ${b.label}.`,
      fall.runs,
      [i],
    );
  }
  return said('No wicket has fallen in this innings.', 0);
}

export function fallOfWickets(facts: MatchFacts): StatAnswer {
  const card = buildScorecard(facts.balls);
  if (card.fallOfWickets.length === 0) return said('No wicket has fallen in this innings.', 0);
  const text = card.fallOfWickets
    .map((f) => `${f.runs}-${f.wicket} (${f.playerOut}, ${f.overs})`)
    .join(', ');
  return said(`Fall of wickets: ${text}.`, card.fallOfWickets.length);
}

export function overRuns(facts: MatchFacts, over: number): StatAnswer {
  const balls = facts.balls.filter((b) => b.over === over);
  if (balls.length === 0) return refuse(`Over ${over} has not been bowled in this innings.`);
  const t = tally(balls);
  const used = facts.balls.map((b, i) => (b.over === over ? i : -1)).filter((i) => i >= 0);
  return said(
    `Over ${over} went for ${t.runs}${t.wickets > 0 ? ` with ${t.wickets} wicket${t.wickets > 1 ? 's' : ''}` : ''}.`,
    t.runs,
    used,
  );
}

export function bestOver(facts: MatchFacts): StatAnswer {
  const byOver = new Map<number, number>();
  for (const b of facts.balls) {
    byOver.set(b.over, (byOver.get(b.over) ?? 0) + b.runsBat + b.extras);
  }
  if (byOver.size === 0) return said('No over has been bowled yet.', 0);

  let bestNo = 0;
  let bestRuns = -1;
  for (const [over, runs] of byOver) {
    if (runs > bestRuns) {
      bestRuns = runs;
      bestNo = over;
    }
  }
  const used = facts.balls.map((b, i) => (b.over === bestNo ? i : -1)).filter((i) => i >= 0);
  return said(`The best over was over ${bestNo}, which went for ${bestRuns}.`, bestRuns, used);
}

export function boundaries(facts: MatchFacts): StatAnswer {
  let fours = 0;
  let sixes = 0;
  const used: number[] = [];
  facts.balls.forEach((b, i) => {
    if (b.runsBat === 4) {
      fours += 1;
      used.push(i);
    }
    if (b.runsBat === 6) {
      sixes += 1;
      used.push(i);
    }
  });
  return said(`${facts.battingCode} have hit ${count(fours, 'four')} and ${count(sixes, 'six')}.`, fours + sixes, used);
}

export function extras(facts: MatchFacts): StatAnswer {
  const e = tally(facts.balls).extras;
  const used = facts.balls.map((b, i) => (b.extraType ? i : -1)).filter((i) => i >= 0);
  return said(
    `${e.total} extras: ${e.wide} wides, ${e.noball} no-balls, ${e.bye} byes and ${e.legbye} leg byes.`,
    e.total,
    used,
  );
}

export function whoIsBatting(facts: MatchFacts): StatAnswer {
  const last = facts.balls[facts.balls.length - 1];
  if (!last) return said(`${facts.battingCode} are about to start.`, null);
  const card = buildScorecard(facts.balls);
  const rowFor = (name: string) => card.batting.find((r) => r.name === name);
  const striker = rowFor(last.batter);
  const other = rowFor(last.nonStriker);
  return said(
    `${last.batter} (${striker?.runs ?? 0}) and ${last.nonStriker} (${other?.runs ?? 0}) are at the crease, with ${last.bowler} bowling.`,
    null,
    [facts.balls.length - 1],
  );
}

export function lastResult(facts: MatchFacts): StatAnswer {
  if (!facts.lastResult) return said('No game has finished yet on this match.', null);
  return said(`The last game ended: ${facts.lastResult}.`, null);
}

export function cannotAnswer(): StatAnswer {
  return refuse('I can only answer from the balls bowled in this match.');
}

function describeOut(b: ScriptedBall): string {
  const w = b.wicket;
  if (!w) return '';
  if (w.kind === 'run out') return `run out by ${w.fielder ?? 'a fielder'}`;
  if (w.kind === 'caught') return `caught by ${w.fielder ?? 'a fielder'} off ${b.bowler}`;
  if (w.kind === 'stumped') return `stumped off ${b.bowler}`;
  return `${w.kind} by ${b.bowler}`;
}

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Match a name the AI read out of the question to one of the 22 players:
 * full name, then surname, then a slip of up to two letters. Ambiguity is a refusal.
 */
export function matchPlayer(said_: string, players: readonly string[]): string | null {
  const needle = said_.trim().toLowerCase();
  if (needle.length < 2) return null;

  const exact = players.find((p) => p.toLowerCase() === needle);
  if (exact) return exact;

  const bySurname = players.filter((p) => surname(p) === needle);
  if (bySurname.length === 1) return bySurname[0]!;
  if (bySurname.length > 1) return null;

  const byFirst = players.filter((p) => p.toLowerCase().split(' ')[0] === needle);
  if (byFirst.length === 1) return byFirst[0]!;

  // A slip of up to two letters, against the surname. The nearest name wins;
  // a genuine tie is a refusal, because guessing between two players is worse than asking again.
  const scored = players
    .map((p) => ({ player: p, gap: editDistance(surname(p), needle) }))
    .filter((r) => r.gap <= 2);
  if (scored.length === 0) return null;

  const nearest = Math.min(...scored.map((r) => r.gap));
  const winners = scored.filter((r) => r.gap === nearest);
  return winners.length === 1 ? winners[0]!.player : null;
}

function surname(player: string): string {
  const parts = player.toLowerCase().split(' ');
  return parts[parts.length - 1]!;
}

/** Levenshtein distance, stopped early once it is past the limit we care about. */
export function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 99;
  let prev = Array.from({ length: b.length + 1 }, (_v, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + cost);
    }
    prev = row;
  }
  return prev[b.length]!;
}

/** Legal balls in the innings so far, for the ball count in an answer. */
export function legalBallsIn(balls: readonly ScriptedBall[]): number {
  return balls.filter((b) => isLegalDelivery(b.extraType)).length;
}
