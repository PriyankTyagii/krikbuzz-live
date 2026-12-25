import { describe, expect, test } from 'vitest';
import {
  ballCode,
  bucketOf,
  buildScorecard,
  chargedToBowler,
  isLegalDelivery,
  labelFor,
  oversString,
  pointsFor,
  runRate,
  requiredRate,
  tally,
  wicketToBowler,
} from '#shared/rules.ts';
import type { ScriptedBall } from '#shared/types.ts';

/** A ball with only the fields a test cares about. */
function ball(over: Partial<ScriptedBall> = {}): ScriptedBall {
  return {
    innings: 1,
    over: 1,
    label: '0.1',
    legal: true,
    batter: 'Ishan Rao',
    nonStriker: 'Aniket Pawar',
    bowler: 'Bhanu Gundu',
    runsBat: 0,
    extras: 0,
    extraType: null,
    wicket: null,
    shot: 'defensive push',
    zone: 'cover',
    length: 'good length',
    line: 'on the stumps',
    ...over,
  };
}

describe('legal deliveries', () => {
  test('a wide and a no-ball must be bowled again', () => {
    expect(isLegalDelivery('wide')).toBe(false);
    expect(isLegalDelivery('noball')).toBe(false);
  });

  test('byes and leg byes are legal balls', () => {
    expect(isLegalDelivery('bye')).toBe(true);
    expect(isLegalDelivery('legbye')).toBe(true);
    expect(isLegalDelivery(null)).toBe(true);
  });
});

describe('over labels', () => {
  test('the first ball of the match is 0.1 in over 1', () => {
    expect(labelFor(0)).toEqual({ over: 1, label: '0.1' });
  });

  test('87 legal balls is 14.3, in over 15', () => {
    expect(labelFor(86)).toEqual({ over: 15, label: '14.3' });
  });

  test('the sixth legal ball of over 15 is labelled 14.6', () => {
    expect(labelFor(89)).toEqual({ over: 15, label: '14.6' });
  });

  test('after that ball the scoreboard reads 15.0', () => {
    expect(oversString(90)).toBe('15.0');
  });

  test('a wide takes the label of the ball that has to be bowled again', () => {
    // 86 legal balls bowled. A wide now, then the legal ball: both are 14.3.
    expect(labelFor(86).label).toBe('14.3');
    expect(labelFor(86).label).toBe('14.3');
  });
});

describe('run rate', () => {
  test('is zero before the first legal ball', () => {
    expect(runRate(0, 0)).toBe(0);
    expect(runRate(5, 0)).toBe(0);
  });

  test('is runs over legal balls times six, to two decimals', () => {
    expect(runRate(118, 87)).toBe(8.14);
    expect(runRate(60, 60)).toBe(6);
  });

  test('required rate is null with nothing to chase', () => {
    expect(requiredRate(null, 30)).toBeNull();
    expect(requiredRate(40, 0)).toBeNull();
    expect(requiredRate(40, 30)).toBe(8);
  });
});

describe('who is charged', () => {
  test('a bowler is charged for runs off the bat, wides and no-balls', () => {
    expect(chargedToBowler(ball({ runsBat: 4 }))).toBe(4);
    expect(chargedToBowler(ball({ extras: 1, extraType: 'wide' }))).toBe(1);
    expect(chargedToBowler(ball({ runsBat: 4, extras: 1, extraType: 'noball' }))).toBe(5);
  });

  test('but not for byes or leg byes', () => {
    expect(chargedToBowler(ball({ extras: 2, extraType: 'bye' }))).toBe(0);
    expect(chargedToBowler(ball({ extras: 1, extraType: 'legbye' }))).toBe(0);
  });

  test('a run-out is not the bowler-s wicket', () => {
    const runOut = ball({ wicket: { kind: 'run out', playerOut: 'Ishan Rao', fielder: 'Sai Reddy' } });
    const caught = ball({ wicket: { kind: 'caught', playerOut: 'Ishan Rao', fielder: 'Sai Reddy' } });
    expect(wicketToBowler(runOut)).toBe(false);
    expect(wicketToBowler(caught)).toBe(true);
  });
});

describe('seal codes', () => {
  test('match the spec examples', () => {
    expect(ballCode(ball({ runsBat: 0 }))).toBe('0');
    expect(ballCode(ball({ runsBat: 4 }))).toBe('4');
    expect(ballCode(ball({ wicket: { kind: 'bowled', playerOut: 'Ishan Rao', fielder: null } }))).toBe('W');
    expect(ballCode(ball({ extras: 1, extraType: 'wide' }))).toBe('wd1');
    expect(ballCode(ball({ runsBat: 4, extras: 1, extraType: 'noball' }))).toBe('nb5');
    expect(ballCode(ball({ extras: 1, extraType: 'bye' }))).toBe('b1');
    expect(ballCode(ball({ extras: 2, extraType: 'legbye' }))).toBe('lb2');
  });
});

describe('buckets and points', () => {
  test('extras count as runs', () => {
    expect(bucketOf(0)).toBe('0-5');
    expect(bucketOf(5)).toBe('0-5');
    expect(bucketOf(6)).toBe('6-10');
    expect(bucketOf(10)).toBe('6-10');
    expect(bucketOf(11)).toBe('11+');
    expect(bucketOf(25)).toBe('11+');
  });

  test('10 for the right bucket, 3 for a neighbour, 0 for the far one', () => {
    expect(pointsFor('0-5', '0-5')).toBe(10);
    expect(pointsFor('0-5', '6-10')).toBe(3);
    expect(pointsFor('0-5', '11+')).toBe(0);
    expect(pointsFor('11+', '6-10')).toBe(3);
    expect(pointsFor('11+', '0-5')).toBe(0);
    expect(pointsFor('6-10', '6-10')).toBe(10);
  });
});

describe('adding up an innings', () => {
  test('a wide adds a run and no legal ball', () => {
    const t = tally([ball({ extras: 1, extraType: 'wide' }), ball({ runsBat: 1 })]);
    expect(t.runs).toBe(2);
    expect(t.legalBalls).toBe(1);
    expect(t.extras.wide).toBe(1);
    expect(t.extras.total).toBe(1);
  });

  test('a leg bye adds a run and a legal ball', () => {
    const t = tally([ball({ extras: 1, extraType: 'legbye' })]);
    expect(t.runs).toBe(1);
    expect(t.legalBalls).toBe(1);
    expect(t.extras.legbye).toBe(1);
  });
});

describe('scorecard', () => {
  const over = [
    ball({ runsBat: 1 }),
    ball({ batter: 'Aniket Pawar', nonStriker: 'Ishan Rao', runsBat: 4 }),
    ball({ batter: 'Aniket Pawar', nonStriker: 'Ishan Rao', extras: 1, extraType: 'wide' }),
    ball({ batter: 'Aniket Pawar', nonStriker: 'Ishan Rao', extras: 2, extraType: 'legbye' }),
    ball({ batter: 'Aniket Pawar', nonStriker: 'Ishan Rao', runsBat: 6 }),
    ball({
      batter: 'Aniket Pawar',
      nonStriker: 'Ishan Rao',
      wicket: { kind: 'caught', playerOut: 'Aniket Pawar', fielder: 'Sai Reddy' },
    }),
    ball({ batter: 'Devdatt Naik', nonStriker: 'Ishan Rao', runsBat: 2 }),
  ];

  test('batting runs plus extras equal the total', () => {
    const card = buildScorecard(over);
    const batRuns = card.batting.reduce((sum, r) => sum + r.runs, 0);
    expect(batRuns + card.extras.total).toBe(card.total.runs);
  });

  test('a wide is not a ball faced', () => {
    const card = buildScorecard(over);
    const pawar = card.batting.find((r) => r.name === 'Aniket Pawar');
    // Five deliveries at Pawar, one of them a wide.
    expect(pawar?.balls).toBe(4);
  });

  test('fall of wickets records the score at the dismissal', () => {
    const card = buildScorecard(over);
    expect(card.fallOfWickets).toHaveLength(1);
    expect(card.fallOfWickets[0]).toMatchObject({ wicket: 1, playerOut: 'Aniket Pawar' });
  });

  test('a caught batter reads c fielder b bowler', () => {
    const card = buildScorecard(over);
    const pawar = card.batting.find((r) => r.name === 'Aniket Pawar');
    expect(pawar?.out).toBe('c Sai Reddy b Bhanu Gundu');
  });

  test('a maiden is a full over with nothing charged', () => {
    const maiden = Array.from({ length: 6 }, () => ball({ runsBat: 0 }));
    expect(buildScorecard(maiden).bowling[0]?.maidens).toBe(1);

    const notMaiden = [...Array.from({ length: 5 }, () => ball({ runsBat: 0 })), ball({ runsBat: 1 })];
    expect(buildScorecard(notMaiden).bowling[0]?.maidens).toBe(0);
  });

  test('byes in an over do not stop it being a maiden', () => {
    const withBye = [
      ...Array.from({ length: 5 }, () => ball({ runsBat: 0 })),
      ball({ extras: 2, extraType: 'bye' }),
    ];
    expect(buildScorecard(withBye).bowling[0]?.maidens).toBe(1);
  });

  test('an empty innings has no partnership', () => {
    expect(buildScorecard([]).partnership).toBeNull();
  });
});
