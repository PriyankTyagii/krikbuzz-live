// The guard that stops the AI inventing a statistic.
//
// A commentary line may only contain numbers that are in that ball's facts, and may only
// name the batter, the non-striker, the bowler or the fielder. Anything else is thrown
// away and a bank line is used instead. This is the cheapest honest answer to
// "how do you stop the AI making things up?".
import type { ScriptedBall } from '#shared/types.ts';

/** Numbers written as words, which a model reaches for more often than digits. */
const NUMBER_WORDS: Record<string, number> = {
  zero: 0, nought: 0, duck: 0,
  one: 1, single: 1,
  two: 2, double: 2, brace: 2, couple: 2,
  three: 3, triple: 3,
  four: 4, boundary: 4,
  five: 5,
  six: 6, maximum: 6,
  seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80,
  ninety: 90, hundred: 100, century: 100,
};

/**
 * Words that read as a number but say nothing countable, so they are always allowed.
 * "boundary" and "maximum" are listed above because a line claiming a boundary on a dot
 * ball is wrong even though no digit appears.
 */
const ALWAYS_FINE = new Set(['first', 'second', 'third', 'no', 'none', 'nothing']);

export type BallFacts = {
  runs: number;
  runsBat: number;
  extras: number;
  over: number;
  label: string;
  names: string[];
};

/** Only what the AI is allowed to know about one ball. No score, ever. */
export function factsOf(ball: ScriptedBall): BallFacts {
  const names = [ball.batter, ball.nonStriker, ball.bowler];
  if (ball.wicket?.fielder) names.push(ball.wicket.fielder);
  if (ball.wicket?.playerOut) names.push(ball.wicket.playerOut);

  return {
    runs: ball.runsBat + ball.extras,
    runsBat: ball.runsBat,
    extras: ball.extras,
    over: ball.over,
    label: ball.label,
    names,
  };
}

/** Every number this ball may legitimately mention. */
function allowedNumbers(facts: BallFacts): Set<number> {
  const ok = new Set<number>([facts.runs, facts.runsBat, facts.extras, facts.over]);
  // The label, as both parts: "14.3" allows 14 and 3.
  for (const part of facts.label.split('.')) {
    const n = Number(part);
    if (Number.isFinite(n)) ok.add(n);
  }
  // A line may always say "one" about a single delivery, and zero is never a claim.
  ok.add(0);
  ok.add(1);
  return ok;
}

/** Every name this ball may mention: first names and surnames, both. */
function allowedNames(facts: BallFacts): Set<string> {
  const ok = new Set<string>();
  for (const full of facts.names) {
    ok.add(full.toLowerCase());
    for (const part of full.toLowerCase().split(' ')) ok.add(part);
  }
  return ok;
}

export type GuardResult = { ok: boolean; reason: string };

export type Figure = { name: string; figure: string };

export type SummaryFacts = {
  /** The same facts as plain sentences, written by code. */
  plain: string;
  names: string[];
  /** The final score, such as "169 for 8". */
  total: string;
  figures: Figure[];
};

/**
 * Check a reworded innings summary. Every number must be in the plain version, the final
 * score must be there, and each player's figures must be copied exactly and follow that
 * player's name, so a real number can never be given to the wrong person.
 */
export function checkSummary(text: string, facts: SummaryFacts): GuardResult {
  if (text.trim().length < 40) return { ok: false, reason: 'too short' };
  if (text.length > 500) return { ok: false, reason: 'too long' };

  const numbers = new Set([0, 1, ...(facts.plain.match(/\d+/g) ?? []).map(Number)]);
  for (const digits of text.match(/\d+/g) ?? []) {
    if (!numbers.has(Number(digits))) return { ok: false, reason: `number ${digits} is not in the facts` };
  }
  for (const word of text.toLowerCase().match(/[a-z']+/g) ?? []) {
    const value = ALWAYS_FINE.has(word) ? undefined : NUMBER_WORDS[word];
    if (value !== undefined && !numbers.has(value)) return { ok: false, reason: `"${word}" is not in the facts` };
  }

  const known = new Set(facts.names.flatMap((n) => n.toLowerCase().split(' ')));
  for (const word of text.match(/(?<![.!?]\s)(?<!^)\b[A-Z][a-z]{2,}\b/g) ?? []) {
    if (!known.has(word.toLowerCase())) return { ok: false, reason: `"${word}" is not a name in this innings` };
  }

  if (!text.includes(facts.total)) return { ok: false, reason: 'the final score is missing' };

  const surnames = facts.names.map((n) => n.split(' ').at(-1)!);
  for (const { name, figure } of facts.figures) {
    const at = text.indexOf(figure);
    if (at === -1) return { ok: false, reason: `"${figure}" is missing or changed` };
    // The nearest player named before the figures is the one they are given to.
    const before = text.slice(0, at);
    const nearest = surnames.reduce((a, b) => (before.lastIndexOf(b) > before.lastIndexOf(a) ? b : a), surnames[0]!);
    const surname = name.split(' ').at(-1)!;
    if (!before.includes(surname) || nearest !== surname) {
      return { ok: false, reason: `"${figure}" is not given to ${name}` };
    }
  }

  return { ok: true, reason: 'ok' };
}

/**
 * Check one line against one ball's facts.
 * A capitalised word that is not a known name is treated as a name, which catches
 * a model naming a real player or a team that is not playing.
 */
export function checkLine(line: string, facts: BallFacts): GuardResult {
  if (line.trim().length === 0) return { ok: false, reason: 'empty' };
  if (line.length > 180) return { ok: false, reason: 'too long' };

  const numbers = allowedNumbers(facts);
  const names = allowedNames(facts);

  // Digits.
  for (const match of line.matchAll(/\d+/g)) {
    const n = Number(match[0]);
    if (!numbers.has(n)) return { ok: false, reason: `number ${n} is not in this ball` };
  }

  const words = line.toLowerCase().match(/[a-z']+/g) ?? [];

  // Numbers written as words.
  for (const word of words) {
    if (ALWAYS_FINE.has(word)) continue;
    const value = NUMBER_WORDS[word];
    if (value !== undefined && !numbers.has(value)) {
      return { ok: false, reason: `"${word}" is not in this ball` };
    }
  }

  // A capitalised word mid-sentence that is not an allowed name.
  const capitalised = line.match(/(?<![.!?]\s)(?<!^)\b[A-Z][a-z]{2,}\b/g) ?? [];
  for (const word of capitalised) {
    if (!names.has(word.toLowerCase())) {
      return { ok: false, reason: `"${word}" is not a name on this ball` };
    }
  }

  return { ok: true, reason: 'ok' };
}

/** Fill {batter}, {bowler} and {fielder} in a bank line. */
export function fillPlaceholders(template: string, ball: ScriptedBall): string {
  return template
    .replaceAll('{batter}', shortName(ball.batter))
    .replaceAll('{nonStriker}', shortName(ball.nonStriker))
    .replaceAll('{bowler}', shortName(ball.bowler))
    .replaceAll('{fielder}', shortName(ball.wicket?.fielder ?? ball.bowler))
    .replaceAll('{playerOut}', shortName(ball.wicket?.playerOut ?? ball.batter));
}

/** Commentators use surnames. */
export function shortName(full: string): string {
  const parts = full.split(' ');
  return parts[parts.length - 1] ?? full;
}

/**
 * The key into the bank for a ball: what happened, and how.
 * For example `four:cover drive` or `wicket:caught`.
 */
export function situationKey(ball: ScriptedBall): string {
  if (ball.wicket) return `wicket:${ball.wicket.kind}`;
  if (ball.extraType === 'wide') return 'wide';
  if (ball.extraType === 'noball') return 'noball';
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') return 'byes';
  if (ball.runsBat === 6) return `six:${ball.shot ?? 'slog'}`;
  if (ball.runsBat === 4) return `four:${ball.shot ?? 'cover drive'}`;
  if (ball.runsBat === 0) return `dot:${ball.shot ?? 'defensive push'}`;
  return `runs:${ball.runsBat}`;
}

/** The broader key, used when the exact situation has no lines. */
export function fallbackKey(ball: ScriptedBall): string {
  if (ball.wicket) return 'wicket:caught';
  if (ball.extraType === 'wide') return 'wide';
  if (ball.extraType === 'noball') return 'noball';
  if (ball.extraType) return 'byes';
  if (ball.runsBat === 6) return 'six:slog';
  if (ball.runsBat === 4) return 'four:cover drive';
  if (ball.runsBat === 0) return 'dot:defensive push';
  return `runs:${ball.runsBat}`;
}
