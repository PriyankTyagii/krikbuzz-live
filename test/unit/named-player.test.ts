// A name the model read must decide the answer, even when it picked the wrong statistic.
import { describe, expect, it } from 'vitest';
import { intentFor, type QuestionRead } from '../../server/ai/ask.ts';

const players = ['Aniket Pawar', 'Zain Durrani'];
const read = (intent: QuestionRead['intents'][number], player: string | null): QuestionRead => ({
  intents: [intent],
  player,
  team: null,
  over: null,
});

describe('a named player beats a match-wide statistic', () => {
  it('sends a real player to the player check, which refuses anyone not in the match', () => {
    for (const intent of ['top_scorer', 'score', 'boundaries', 'run_rate'] as const) {
      expect(intentFor(read(intent, 'Virat Kohli'), players)).toBe('batter');
    }
    expect(intentFor(read('top_wicket_taker', 'Jasprit Bumrah'), players)).toBe('bowler');
  });

  it('answers about a player who is in the match', () => {
    expect(intentFor(read('top_scorer', 'Pawar'), players)).toBe('batter');
    expect(intentFor(read('partnership', 'Pawar'), players)).toBe('partnership');
  });

  it('leaves questions with no player alone, and is not confused by a team name', () => {
    expect(intentFor(read('top_scorer', null), players)).toBe('top_scorer');
    expect(intentFor(read('score', 'India'), players)).toBe('score');
    expect(intentFor(read('cannot_answer', 'Virat Kohli'), players)).toBe('cannot_answer');
  });
});
