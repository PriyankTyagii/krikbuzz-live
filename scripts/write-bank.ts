// Draft commentary lines for the bank.
//
//   npm run bank            # print a draft for every situation
//   npm run bank -- four:pull
//
// This writes NOTHING to bank.json on purpose. The spec says to read every line yourself
// before committing it, and a script that edited the file would quietly skip that step.
// Copy the lines you are happy with into server/ai/bank.json by hand.
import { z } from 'zod';
import { WICKET_KINDS } from '#shared/situations.ts';
import { askModel } from '../server/ai/llm.ts';

const Lines = z.object({ lines: z.array(z.string()).min(4).max(10) });

const SCHEMA = {
  type: 'object',
  properties: { lines: { type: 'array', items: { type: 'string' }, minItems: 4, maxItems: 10 } },
  required: ['lines'],
  additionalProperties: false,
};

const SYSTEM = `You write lines of cricket commentary for a template bank.

Rules:
- Use {batter}, {bowler} and {fielder} as placeholders. They are replaced with surnames.
- Never write any other name, and never write a number in digits or in words, EXCEPT the
  runs that the situation itself names (a "four" line may say four).
- Never mention the score, the over, the total or a milestone. You do not know them.
- One sentence, or two short ones. Under 20 words. The voice of a TV commentator.
- No emoji, no hashtags, no questions to the viewer.

Return JSON: {"lines":["...","..."]}`;

/** Every situation key the bank is expected to cover. */
function situations(): string[] {
  const keys: string[] = [];

  for (const shot of ['defensive push', 'leave', 'mistimed heave', 'inside edge', 'outside edge']) {
    keys.push(`dot:${shot}`);
  }
  for (const shot of ['cover drive', 'square cut', 'pull', 'glance', 'punch off the back foot', 'late cut']) {
    keys.push(`four:${shot}`);
  }
  for (const shot of ['lofted drive', 'slog', 'pull', 'sweep']) {
    keys.push(`six:${shot}`);
  }
  keys.push('runs:1', 'runs:2', 'runs:3');
  for (const kind of WICKET_KINDS) keys.push(`wicket:${kind}`);
  keys.push('wide', 'noball', 'byes');

  return keys;
}

function describe(key: string): string {
  const [what, how] = key.split(':');
  if (what === 'dot') return `a dot ball, no run, played with a ${how}`;
  if (what === 'four') return `four runs, hit with a ${how}`;
  if (what === 'six') return `six runs, hit with a ${how}`;
  if (what === 'runs') return `${how} run${how === '1' ? '' : 's'} off the bat, run between the wickets`;
  if (what === 'wicket') return `a wicket, the batter out ${how}`;
  if (key === 'wide') return 'a wide, called by the umpire, to be bowled again';
  if (key === 'noball') return 'a no-ball, the bowler over the line, to be bowled again';
  if (key === 'byes') return 'byes or leg byes, runs the batter did not hit';
  return key;
}

async function main(): Promise<void> {
  const only = process.argv[2];
  const keys = only ? situations().filter((k) => k === only || k.startsWith(only)) : situations();

  if (keys.length === 0) {
    console.error(`No situation matches "${only}". Try one of:\n${situations().join('\n')}`);
    process.exit(1);
  }

  console.log(`Drafting ${keys.length} situation(s). Read every line before you keep it.\n`);

  const drafted: Record<string, string[]> = {};

  for (const key of keys) {
    const reply = await askModel({
      purpose: 'bank',
      system: SYSTEM,
      user: `Write eight lines for: ${describe(key)}.`,
      schema: Lines,
      jsonSchema: SCHEMA,
      timeoutMs: 20_000,
    });

    if (!reply) {
      console.log(`  ${key}: no reply (no key set, or the provider is resting)`);
      continue;
    }

    drafted[key] = reply.lines;
    console.log(`  ${key}: ${reply.lines.length} lines`);
  }

  if (Object.keys(drafted).length === 0) {
    console.log('\nNothing was drafted. Set GEMINI_API_KEY or GROQ_API_KEY in .env.');
    process.exit(1);
  }

  console.log('\n--- Read these, then paste the ones you keep into server/ai/bank.json ---\n');
  console.log(JSON.stringify(drafted, null, 2));
  console.log('\nNothing was written to bank.json. That is deliberate.');
  process.exit(0);
}

void main().catch((err: Error) => {
  console.error('Drafting failed:', err);
  process.exit(1);
});
