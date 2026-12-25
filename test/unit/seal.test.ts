import { describe, expect, test } from 'vitest';
import { generateGame, overBalls } from '#shared/generate.ts';
import { checkSeal, codesFor, newSalt, sealOver, sealText, sha256Hex, NOT_BOWLED } from '#shared/seal.ts';

describe('the sealed text', () => {
  test('is salt|matchId|gameNo|innings|over|codes', () => {
    expect(sealText('a1b2c3', 'demo', 22, 1, 15, '1,0,4,W,wd1,6,2')).toBe(
      'a1b2c3|demo|22|1|15|1,0,4,W,wd1,6,2',
    );
  });

  test('is SHA-256 in hex, 64 characters', () => {
    // A known value, so a change to the hash function is caught.
    return sha256Hex('abc').then((hex) => {
      expect(hex).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
      expect(hex).toHaveLength(64);
    });
  });
});

describe('a salt', () => {
  test('is 16 random bytes in hex', () => {
    const salt = newSalt();
    expect(salt).toMatch(/^[0-9a-f]{32}$/);
    expect(newSalt()).not.toBe(salt);
  });
});

describe('checking a seal', () => {
  test('the browser can confirm an over it was given before the over', async () => {
    const game = generateGame('seal-check');
    const balls = overBalls(game, 1, 4);
    const salt = newSalt();
    const codes = codesFor(balls);

    const seal = await sealOver(salt, 'demo', 1, 1, 4, codes);
    expect(await checkSeal(seal, salt, 'demo', 1, 1, 4, codes)).toBe(true);
  });

  test('changing one ball shows Overturned', async () => {
    const game = generateGame('seal-check');
    const balls = overBalls(game, 1, 4);
    const salt = newSalt();
    const codes = codesFor(balls);
    const seal = await sealOver(salt, 'demo', 1, 1, 4, codes);

    const tampered = codes.split(',');
    tampered[0] = tampered[0] === '6' ? '0' : '6';
    expect(await checkSeal(seal, salt, 'demo', 1, 1, 4, tampered.join(','))).toBe(false);
  });

  test('the wrong salt, over or match does not match either', async () => {
    const salt = newSalt();
    const codes = '1,0,4,W,wd1,6,2';
    const seal = await sealOver(salt, 'demo', 22, 1, 15, codes);

    expect(await checkSeal(seal, newSalt(), 'demo', 22, 1, 15, codes)).toBe(false);
    expect(await checkSeal(seal, salt, 'nets', 22, 1, 15, codes)).toBe(false);
    expect(await checkSeal(seal, salt, 'demo', 22, 1, 16, codes)).toBe(false);
    expect(await checkSeal(seal, salt, 'demo', 22, 2, 15, codes)).toBe(false);
  });

  test('an over that is never bowled still gets a seal', async () => {
    const salt = newSalt();
    const seal = await sealOver(salt, 'demo', 22, 2, 19, NOT_BOWLED);
    expect(seal).toMatch(/^[0-9a-f]{64}$/);
    expect(await checkSeal(seal, salt, 'demo', 22, 2, 19, NOT_BOWLED)).toBe(true);
  });
});

describe('over codes', () => {
  test('read in the order the balls were bowled', () => {
    const game = generateGame('codes-order');
    const balls = overBalls(game, 1, 1);
    const codes = codesFor(balls).split(',');
    expect(codes).toHaveLength(balls.length);
    expect(codes.every((c) => /^(\d|W|wd\d|nb\d|b\d|lb\d)$/.test(c))).toBe(true);
  });
});
