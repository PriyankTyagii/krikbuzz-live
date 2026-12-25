// A seed in, a whole game out.
//
// The game is scripted before its first ball. That lets the AI write commentary ahead
// without slowing the feed, and lets every over be sealed before picks open. No endpoint
// ever returns a seed or an unbowled ball.
import { makeRng, pick, weighted, type Rng } from './random.ts';
import {
  BALLS_PER_OVER,
  OVERS_PER_INNINGS,
  inningsEnded,
  isLegalDelivery,
  labelFor,
  requiredRate,
  tally,
} from './rules.ts';
import { TEAMS } from './teams.ts';
import type { ExtraType, GameScript, ScriptedBall, Team, Wicket, WicketKind } from './types.ts';

/** Off the bat, by phase of the innings. These add up to 100 before any adjustment. */
type BatOutcome = 0 | 1 | 2 | 3 | 4 | 6 | 'W';

const POWERPLAY: readonly (readonly [BatOutcome, number])[] = [
  [0, 42], [1, 30], [2, 5], [3, 0.5], [4, 13.5], [6, 4.5], ['W', 4.5],
];
const MIDDLE: readonly (readonly [BatOutcome, number])[] = [
  [0, 33], [1, 43], [2, 6.5], [3, 0.5], [4, 8.5], [6, 4], ['W', 4.5],
];
const DEATH: readonly (readonly [BatOutcome, number])[] = [
  [0, 28], [1, 35], [2, 8], [3, 0.5], [4, 11.5], [6, 8.5], ['W', 8.5],
];

function tableFor(over: number): readonly (readonly [BatOutcome, number])[] {
  if (over <= 6) return POWERPLAY;
  if (over <= 15) return MIDDLE;
  return DEATH;
}

/** The first five bat best, the next two are useful, the rest are bowlers. */
function battingSkill(position: number): number {
  if (position < 5) return 1.08;
  if (position < 7) return 0.95;
  return 0.65;
}

/** A chase pushes a side to hit out, or lets it settle. */
function chaseFactor(rrr: number | null): number {
  if (rrr === null) return 1;
  if (rrr > 11) return 1.35;
  if (rrr > 9) return 1.15;
  if (rrr < 6) return 0.85;
  return 1;
}

/**
 * Skill lifts fours and sixes and makes a wicket less likely; a hard chase lifts all three.
 * Weights are re-scaled on the way out, so they no longer have to add up to 100.
 */
function adjust(
  table: readonly (readonly [BatOutcome, number])[],
  skill: number,
  chase: number,
): (readonly [BatOutcome, number])[] {
  return table.map(([outcome, weight]) => {
    if (outcome === 4 || outcome === 6) return [outcome, weight * skill * chase] as const;
    if (outcome === 'W') return [outcome, (weight / skill) * chase] as const;
    return [outcome, weight] as const;
  });
}

const WICKET_KINDS: readonly (readonly [WicketKind, number])[] = [
  ['caught', 55], ['bowled', 20], ['lbw', 12], ['run out', 8], ['stumped', 4], ['hit wicket', 1],
];

type Delivery = { shot: string; zone: string; length: string; line: string };

/** A shot, a zone, a length and a line that are true of what just happened. */
function describeDelivery(rng: Rng, outcome: BatOutcome, extraType: ExtraType | null): Delivery {
  if (extraType === 'wide') {
    return {
      shot: 'leave',
      zone: pick(rng, ['third man', 'fine leg'] as const),
      length: pick(rng, ['short of a length', 'full'] as const),
      line: pick(rng, ['wide outside off', 'down leg'] as const),
    };
  }
  if (outcome === 6) {
    return {
      shot: pick(rng, ['lofted drive', 'slog', 'pull', 'sweep'] as const),
      zone: pick(rng, ['long on', 'long off', 'deep mid wicket', 'deep cover'] as const),
      length: pick(rng, ['full', 'full toss', 'short of a length'] as const),
      line: pick(rng, ['on the stumps', 'outside off', 'down leg'] as const),
    };
  }
  if (outcome === 4) {
    return {
      shot: pick(rng, ['cover drive', 'square cut', 'pull', 'glance', 'punch off the back foot', 'late cut'] as const),
      zone: pick(rng, ['cover', 'point', 'third man', 'fine leg', 'square leg', 'mid wicket'] as const),
      length: pick(rng, ['good length', 'full', 'short'] as const),
      line: pick(rng, ['outside off', 'fourth stump', 'down leg'] as const),
    };
  }
  if (outcome === 0) {
    return {
      shot: pick(rng, ['defensive push', 'leave', 'mistimed heave', 'inside edge', 'outside edge'] as const),
      zone: pick(rng, ['cover', 'mid off', 'mid on', 'point', 'straight'] as const),
      length: pick(rng, ['good length', 'short of a length', 'yorker'] as const),
      line: pick(rng, ['on the stumps', 'fourth stump', 'outside off'] as const),
    };
  }
  if (outcome === 'W') {
    return {
      shot: pick(rng, ['mistimed heave', 'outside edge', 'lofted drive', 'slog', 'defensive push'] as const),
      zone: pick(rng, ['cover', 'mid off', 'long on', 'backward point', 'short fine leg'] as const),
      length: pick(rng, ['good length', 'full', 'yorker', 'short'] as const),
      line: pick(rng, ['on the stumps', 'fourth stump', 'outside off'] as const),
    };
  }
  return {
    shot: pick(rng, ['flick off the pads', 'straight drive', 'on drive', 'punch off the back foot', 'glance', 'ramp'] as const),
    zone: pick(rng, ['mid wicket', 'mid on', 'cover', 'square leg', 'long off', 'point'] as const),
    length: pick(rng, ['good length', 'full', 'short of a length'] as const),
    line: pick(rng, ['on the stumps', 'outside off', 'fourth stump'] as const),
  };
}

/** Each over goes to the bowler with the fewest overs who did not bowl the last one. Four each. */
function chooseBowler(bowlers: readonly string[], used: Map<string, number>, last: string | null): string {
  const MAX_OVERS = 4;
  let best: string | null = null;
  for (const name of bowlers) {
    const overs = used.get(name) ?? 0;
    if (overs >= MAX_OVERS) continue;
    if (name === last) continue;
    if (best === null || overs < (used.get(best) ?? 0)) best = name;
  }
  // Only reachable if every other bowler is out of overs, which the limits prevent.
  return best ?? bowlers[0]!;
}

type InningsResult = { balls: ScriptedBall[]; runs: number; wickets: number };

function playInnings(
  rng: Rng,
  innings: number,
  batting: Team,
  bowling: Team,
  target: number | null,
): InningsResult {
  const balls: ScriptedBall[] = [];
  const bowlers = bowling.players.slice(5, 11);
  const oversBowled = new Map<string, number>();

  let striker = batting.players[0]!;
  let nonStriker = batting.players[1]!;
  let strikerPos = 0;
  let nonStrikerPos = 1;
  let nextIn = 2;
  let lastBowler: string | null = null;

  for (let over = 1; over <= OVERS_PER_INNINGS; over += 1) {
    if (inningsEnded(tally(balls), target)) break;

    const bowler = chooseBowler(bowlers, oversBowled, lastBowler);
    oversBowled.set(bowler, (oversBowled.get(bowler) ?? 0) + 1);
    lastBowler = bowler;

    let legalInOver = 0;
    while (legalInOver < BALLS_PER_OVER) {
      const so_far = tally(balls);
      if (inningsEnded(so_far, target)) break;

      const need = target === null ? null : target - so_far.runs;
      const ballsLeft = OVERS_PER_INNINGS * BALLS_PER_OVER - so_far.legalBalls;
      const chase = chaseFactor(requiredRate(need, ballsLeft));

      const ball = bowlOne(rng, {
        innings,
        over,
        legalBefore: so_far.legalBalls,
        batter: striker,
        nonStriker,
        bowler,
        skill: battingSkill(strikerPos),
        chase,
        fielders: bowling.players,
      });
      balls.push(ball);

      if (isLegalDelivery(ball.extraType)) legalInOver += 1;

      if (ball.wicket) {
        // The new batter replaces the one who is out, at the striker's end.
        if (nextIn < batting.players.length) {
          striker = batting.players[nextIn]!;
          strikerPos = nextIn;
          nextIn += 1;
        }
      } else if (crossed(ball)) {
        [striker, nonStriker] = [nonStriker, striker];
        [strikerPos, nonStrikerPos] = [nonStrikerPos, strikerPos];
      }
    }

    // Batters swap ends at the end of an over.
    [striker, nonStriker] = [nonStriker, striker];
    [strikerPos, nonStrikerPos] = [nonStrikerPos, strikerPos];
  }

  const final = tally(balls);
  return { balls, runs: final.runs, wickets: final.wickets };
}

function crossed(b: ScriptedBall): boolean {
  const ran = b.extraType === 'bye' || b.extraType === 'legbye' ? b.extras : b.runsBat;
  return ran % 2 === 1;
}

type BallInput = {
  innings: number;
  over: number;
  legalBefore: number;
  batter: string;
  nonStriker: string;
  bowler: string;
  skill: number;
  chase: number;
  fielders: readonly string[];
};

/** One delivery. Extras are rolled first, then the bat. */
function bowlOne(rng: Rng, input: BallInput): ScriptedBall {
  const { label } = labelFor(input.legalBefore);
  const base: Omit<ScriptedBall, 'runsBat' | 'extras' | 'extraType' | 'wicket' | 'shot' | 'zone' | 'length' | 'line'> = {
    innings: input.innings,
    over: input.over,
    label,
    legal: true,
    batter: input.batter,
    nonStriker: input.nonStriker,
    bowler: input.bowler,
  };

  const wideChance = input.over >= 16 ? 5 : 3.5;
  const extra = weighted(rng, [
    ['wide', wideChance],
    ['noball', 0.5],
    ['byes', 1.5],
    ['none', 100 - wideChance - 0.5 - 1.5],
  ] as const);

  if (extra === 'wide') {
    const d = describeDelivery(rng, 0, 'wide');
    return { ...base, legal: false, runsBat: 0, extras: 1, extraType: 'wide', wicket: null, ...d };
  }

  if (extra === 'noball') {
    // The penalty run, plus whatever came off the bat. No wicket off a no-ball.
    const off = weighted(rng, [[0, 40], [1, 30], [2, 8], [4, 15], [6, 7]] as const);
    const d = describeDelivery(rng, off as BatOutcome, null);
    return { ...base, legal: false, runsBat: off, extras: 1, extraType: 'noball', wicket: null, ...d };
  }

  if (extra === 'byes') {
    const kind: ExtraType = rng() < 0.7 ? 'legbye' : 'bye';
    const runs = weighted(rng, [[1, 70], [2, 20], [4, 10]] as const);
    const d = describeDelivery(rng, 1, null);
    return { ...base, runsBat: 0, extras: runs, extraType: kind, wicket: null, ...d };
  }

  const outcome = weighted(rng, adjust(tableFor(input.over), input.skill, input.chase));
  const d = describeDelivery(rng, outcome, null);

  if (outcome === 'W') {
    const kind = weighted(rng, WICKET_KINDS);
    const wicket: Wicket = {
      kind,
      playerOut: input.batter,
      fielder: needsFielder(kind) ? pick(rng, input.fielders) : null,
    };
    return { ...base, runsBat: 0, extras: 0, extraType: null, wicket, ...d };
  }

  return { ...base, runsBat: outcome, extras: 0, extraType: null, wicket: null, ...d };
}

function needsFielder(kind: WicketKind): boolean {
  return kind === 'caught' || kind === 'run out' || kind === 'stumped';
}

function describeResult(a: Team, b: Team, first: number, second: number, wicketsDown: number): string {
  if (second > first) {
    return `${b.code} beat ${a.code} by ${10 - wicketsDown} wickets`;
  }
  if (second === first) return 'Match tied';
  return `${a.code} beat ${b.code} by ${first - second} runs`;
}

/** The whole game: both innings, ball by ball, from one seed. */
export function generateGame(seed: string): GameScript {
  const rng = makeRng(seed);

  const first = Math.floor(rng() * TEAMS.length);
  let second = Math.floor(rng() * (TEAMS.length - 1));
  if (second >= first) second += 1;
  const teamA = TEAMS[first]!;
  const teamB = TEAMS[second]!;

  const one = playInnings(rng, 1, teamA, teamB, null);
  const target = one.runs + 1;
  const two = playInnings(rng, 2, teamB, teamA, target);

  return {
    seed,
    teamA,
    teamB,
    balls: [...one.balls, ...two.balls],
    firstInningsRuns: one.runs,
    target,
    result: describeResult(teamA, teamB, one.runs, two.runs, two.wickets),
  };
}

/** The balls of one innings, for scoring and sealing. */
export function inningsBalls(script: GameScript, innings: number): ScriptedBall[] {
  return script.balls.filter((b) => b.innings === innings);
}

/** The balls of one over, in the order they were bowled. */
export function overBalls(script: GameScript, innings: number, over: number): ScriptedBall[] {
  return script.balls.filter((b) => b.innings === innings && b.over === over);
}
