// How a ball is scored, how overs are labelled, and how a scorecard is built.
// Everything here is pure: the same balls always give the same numbers, in the
// browser, on the server and in a test. The Third Umpire depends on that.
import type { Bucket, ExtraType, ScriptedBall, Score } from './types.ts';

export const BALLS_PER_OVER = 6;
export const OVERS_PER_INNINGS = 20;
export const WICKETS_PER_INNINGS = 10;

export const BUCKETS: readonly Bucket[] = ['0-5', '6-10', '11+'];

/** A wide and a no-ball have to be bowled again, so they are not legal balls. */
export function isLegalDelivery(extraType: ExtraType | null): boolean {
  return extraType !== 'wide' && extraType !== 'noball';
}

/**
 * The label and the TV over number for a delivery, from the legal balls bowled before it.
 * 86 legal balls already bowled gives over 15, label "14.3".
 * An illegal ball takes the label of the ball that must be bowled again, so one formula serves both.
 */
export function labelFor(legalBefore: number): { over: number; label: string } {
  const completed = Math.floor(legalBefore / BALLS_PER_OVER);
  const inOver = (legalBefore % BALLS_PER_OVER) + 1;
  return { over: completed + 1, label: `${completed}.${inOver}` };
}

/**
 * What the scoreboard shows. After the sixth legal ball of over 15 this reads "15.0",
 * while that ball's own label was "14.6".
 */
export function oversString(legalBalls: number): string {
  return `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Runs per over, to two decimals. Zero before the first legal ball. */
export function runRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return round2((runs / legalBalls) * BALLS_PER_OVER);
}

/** What the chasing side now needs per over. Null when there is nothing to chase. */
export function requiredRate(need: number | null, ballsLeft: number): number | null {
  if (need === null || ballsLeft <= 0) return null;
  return round2((need / ballsLeft) * BALLS_PER_OVER);
}

type ScoredBall = Pick<ScriptedBall, 'runsBat' | 'extras' | 'extraType' | 'wicket'>;

/** The total runs a delivery adds: off the bat plus any extras, including the penalty run. */
export function runsOf(b: Pick<ScriptedBall, 'runsBat' | 'extras'>): number {
  return b.runsBat + b.extras;
}

/** A bowler is charged for runs off the bat, wides and no-balls, but not byes or leg byes. */
export function chargedToBowler(b: Pick<ScriptedBall, 'runsBat' | 'extras' | 'extraType'>): number {
  if (b.extraType === 'bye' || b.extraType === 'legbye') return b.runsBat;
  return b.runsBat + b.extras;
}

/** A run-out is nobody's wicket. Every other dismissal goes to the bowler. */
export function wicketToBowler(b: Pick<ScriptedBall, 'wicket'>): boolean {
  return b.wicket !== null && b.wicket.kind !== 'run out';
}

/** The code that goes inside the over's seal: 0 to 6, W, wd1, nb5, b1, lb2. */
export function ballCode(b: ScoredBall): string {
  if (b.wicket) return 'W';
  if (b.extraType === 'wide') return `wd${b.extras}`;
  if (b.extraType === 'noball') return `nb${b.runsBat + b.extras}`;
  if (b.extraType === 'bye') return `b${b.extras}`;
  if (b.extraType === 'legbye') return `lb${b.extras}`;
  return String(b.runsBat);
}

/** Which bucket an over's total runs falls in. Extras count as runs. */
export function bucketOf(runs: number): Bucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/** 10 for the right bucket, 3 for a neighbouring one, otherwise 0. */
export function pointsFor(pick: Bucket, actual: Bucket): number {
  const gap = Math.abs(BUCKETS.indexOf(pick) - BUCKETS.indexOf(actual));
  if (gap === 0) return 10;
  if (gap === 1) return 3;
  return 0;
}

/** Batters swap ends on odd runs off the bat, or odd byes. The over change is handled separately. */
export function crossedEnds(b: Pick<ScriptedBall, 'runsBat' | 'extras' | 'extraType'>): boolean {
  const ran = b.extraType === 'bye' || b.extraType === 'legbye' ? b.extras : b.runsBat;
  return ran % 2 === 1;
}

export type Extras = { wide: number; noball: number; bye: number; legbye: number; total: number };

export type Tally = {
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: Extras;
};

/** Add up one innings from its balls. This is the only way a score is ever produced. */
export function tally(balls: readonly ScriptedBall[]): Tally {
  const extras: Extras = { wide: 0, noball: 0, bye: 0, legbye: 0, total: 0 };
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;

  for (const b of balls) {
    runs += runsOf(b);
    if (b.wicket) wickets += 1;
    if (isLegalDelivery(b.extraType)) legalBalls += 1;
    if (b.extraType) {
      extras[b.extraType] += b.extras;
      extras.total += b.extras;
    }
  }

  return { runs, wickets, legalBalls, extras };
}

/** The scoreboard after a run of balls from one innings. */
export function scoreFrom(
  balls: readonly ScriptedBall[],
  battingCode: string,
  target: number | null,
): Score {
  const t = tally(balls);
  const need = target === null ? null : Math.max(0, target - t.runs);
  return {
    batting: battingCode,
    runs: t.runs,
    wickets: t.wickets,
    overs: oversString(t.legalBalls),
    runRate: runRate(t.runs, t.legalBalls),
    target,
    need,
  };
}

/** An innings ends after 20 overs, at 10 wickets, or when the target is passed. */
export function inningsEnded(t: Tally, target: number | null): boolean {
  if (t.wickets >= WICKETS_PER_INNINGS) return true;
  if (t.legalBalls >= OVERS_PER_INNINGS * BALLS_PER_OVER) return true;
  if (target !== null && t.runs >= target) return true;
  return false;
}

export type BattingRow = {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: string | null;
};

export type BowlingRow = {
  name: string;
  overs: string;
  legalBalls: number;
  maidens: number;
  runs: number;
  wickets: number;
  economy: number;
};

export type FallOfWicket = {
  wicket: number;
  runs: number;
  overs: string;
  playerOut: string;
};

export type Partnership = { runs: number; balls: number; batters: [string, string] };

export type Scorecard = {
  batting: BattingRow[];
  bowling: BowlingRow[];
  extras: Extras;
  fallOfWickets: FallOfWicket[];
  partnership: Partnership | null;
  total: { runs: number; wickets: number; overs: string; runRate: number };
};

type BowlingWork = BowlingRow & { thisOver: { balls: number; charged: number } };

/**
 * Batting, bowling, extras and fall of wickets for one innings.
 * Batting runs plus extras always equal the total, which is the test for this function.
 */
export function buildScorecard(balls: readonly ScriptedBall[]): Scorecard {
  const bat = new Map<string, BattingRow>();
  const bowl = new Map<string, BowlingWork>();
  const fallOfWickets: FallOfWicket[] = [];

  const t = tally(balls);
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let partnershipRuns = 0;
  let partnershipBalls = 0;
  let striker = '';
  let nonStriker = '';

  for (const b of balls) {
    striker = b.batter;
    nonStriker = b.nonStriker;

    const batter = bat.get(b.batter) ?? emptyBatting(b.batter);
    bat.set(b.batter, batter);
    if (!bat.has(b.nonStriker)) bat.set(b.nonStriker, emptyBatting(b.nonStriker));

    // A wide is not a ball faced. A no-ball is.
    if (b.extraType !== 'wide') batter.balls += 1;
    batter.runs += b.runsBat;
    if (b.runsBat === 4) batter.fours += 1;
    if (b.runsBat === 6) batter.sixes += 1;

    const bowler = bowl.get(b.bowler) ?? emptyBowling(b.bowler);
    bowl.set(b.bowler, bowler);
    bowler.runs += chargedToBowler(b);
    if (wicketToBowler(b)) bowler.wickets += 1;

    const legal = isLegalDelivery(b.extraType);
    if (legal) {
      bowler.legalBalls += 1;
      legalBalls += 1;
      partnershipBalls += 1;
      bowler.thisOver.balls += 1;
    }

    // A maiden is a full over with nothing charged to the bowler.
    bowler.thisOver.charged += chargedToBowler(b);
    if (bowler.thisOver.balls === BALLS_PER_OVER) {
      if (bowler.thisOver.charged === 0) bowler.maidens += 1;
      bowler.thisOver = { balls: 0, charged: 0 };
    }

    runs += runsOf(b);
    partnershipRuns += runsOf(b);

    if (b.wicket) {
      wickets += 1;
      const outRow = bat.get(b.wicket.playerOut) ?? emptyBatting(b.wicket.playerOut);
      bat.set(b.wicket.playerOut, outRow);
      outRow.out = describeWicket(b);
      fallOfWickets.push({
        wicket: wickets,
        runs,
        overs: oversString(legalBalls),
        playerOut: b.wicket.playerOut,
      });
      partnershipRuns = 0;
      partnershipBalls = 0;
    }
  }

  const batting = [...bat.values()].map((r) => ({
    ...r,
    strikeRate: r.balls === 0 ? 0 : round2((r.runs / r.balls) * 100),
  }));

  const bowling = [...bowl.values()].map(({ thisOver: _over, ...r }) => ({
    ...r,
    overs: oversString(r.legalBalls),
    economy: r.legalBalls === 0 ? 0 : round2((r.runs / r.legalBalls) * BALLS_PER_OVER),
  }));

  const partnership: Partnership | null =
    balls.length === 0
      ? null
      : { runs: partnershipRuns, balls: partnershipBalls, batters: [striker, nonStriker] };

  return {
    batting,
    bowling,
    extras: t.extras,
    fallOfWickets,
    partnership,
    total: {
      runs: t.runs,
      wickets: t.wickets,
      overs: oversString(t.legalBalls),
      runRate: runRate(t.runs, t.legalBalls),
    },
  };
}

function emptyBatting(name: string): BattingRow {
  return { name, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, out: null };
}

function emptyBowling(name: string): BowlingWork {
  return {
    name,
    overs: '0.0',
    legalBalls: 0,
    maidens: 0,
    runs: 0,
    wickets: 0,
    economy: 0,
    thisOver: { balls: 0, charged: 0 },
  };
}

function describeWicket(b: ScriptedBall): string {
  const w = b.wicket;
  if (!w) return '';
  if (w.kind === 'run out') return `run out (${w.fielder ?? 'fielder'})`;
  if (w.kind === 'caught') return `c ${w.fielder ?? 'fielder'} b ${b.bowler}`;
  if (w.kind === 'stumped') return `st ${w.fielder ?? 'keeper'} b ${b.bowler}`;
  if (w.kind === 'lbw') return `lbw b ${b.bowler}`;
  if (w.kind === 'hit wicket') return `hit wicket b ${b.bowler}`;
  return `b ${b.bowler}`;
}
