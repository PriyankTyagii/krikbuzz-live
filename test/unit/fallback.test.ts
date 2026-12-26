// What Ask and moderation do with no AI at all. A refusal is always better than a wrong number.
import { describe, expect, test } from 'vitest';
import { TEAMS } from '#shared/teams.ts';
import { readByKeyword } from '../../server/ai/ask.ts';
import { byWordList, cleanUp } from '../../server/ai/moderate.ts';

const players = [...TEAMS[3]!.players, ...TEAMS[1]!.players];
const read = (q: string) => readByKeyword(q, players);

describe('Ask without an AI', () => {
  test.each([
    'How many runs did Virat Kohli score?',
    'how many runs did kohli score',
    'What was the score in the 2011 World Cup final?',
    'What is the football score?',
    'Who will win?',
    'Will ARA win this match?',
    'What is the weather?',
  ])('refuses "%s"', (q) => {
    expect(read(q).intents).toEqual(['cannot_answer']);
  });

  test.each([
    ['Who is the top scorer?', 'top_scorer'],
    ['Who scored the most runs?', 'top_scorer'],
    ['Who has the most wickets?', 'top_wicket_taker'],
    ["What's the score?", 'score'],
    ['How many wickets have fallen?', 'score'],
    ['What is the run rate?', 'run_rate'],
    ['What is the required rate?', 'required_rate'],
    ['Which was the best over?', 'best_over'],
    ['How many boundaries?', 'boundaries'],
    ['How many extras?', 'extras'],
    ['Who took the last wicket?', 'last_wicket'],
    ['sabse zyada run kisne maare?', 'top_scorer'],
  ])('reads "%s" as %s', (q, intent) => {
    expect(read(q).intents).toEqual([intent]);
  });

  test('a player in this match is about that player, not the team score', () => {
    expect(read('How many runs did Rathore score?')).toMatchObject({ intents: ['batter'], player: 'Digvijay Rathore' });
    expect(read('How many wickets has Ganesh Sastry taken?')).toMatchObject({ intents: ['bowler'], player: 'Ganesh Sastry' });
  });

  test('a numbered over is about that over', () => {
    expect(read('How many runs in over 5?')).toMatchObject({ intents: ['over_runs'], over: 5 });
  });
});

describe('moderation without an AI', () => {
  test.each(['you are an idiot', 'you are such a pathetic idiot', 'go die', 'I will kill you', 'तू चूतिया है', 'tu chutiya hai'])(
    'blocks "%s"',
    (text) => expect(byWordList(text).blocked).toBe(true),
  );

  test.each(['killed it', 'murdered that ball', 'you are watching a great match', 'he will kill this chase', 'क्या शॉट है', 'what a pathetic over'])(
    'allows "%s"',
    (text) => expect(byWordList(text).blocked).toBe(false),
  );

  test('different Hindi words do not share a cached verdict', () => {
    expect(cleanUp('कुत्ता')).not.toBe(cleanUp('कुत्ते'));
  });
});
