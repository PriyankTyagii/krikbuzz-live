import { describe, expect, it } from 'vitest';
import { judge } from '../../web/landing/scene.ts';
import { safeNext } from '../../web/login/next.ts';

describe('batting an over', () => {
  it('pays for timing, early or late alike', () => {
    expect(judge(0).runs).toBe(6);
    expect(judge(-0.1)).toEqual(judge(0.1));
    expect(judge(0.1).runs).toBe(4);
    expect(judge(0.3)).toEqual({ runs: 0, hit: false });
  });
});

describe('where sign-in sends you', () => {
  const home = 'https://krik.example';
  it('goes back to the page you came from', () => {
    expect(safeNext('/live?match=demo#chat', home)).toBe('/live?match=demo#chat');
    expect(safeNext(null, home)).toBe('/live');
    expect(safeNext('/login?next=/login', home)).toBe('/live');
  });
  it('never leaves this site', () => {
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)']) {
      expect(safeNext(bad, home)).toBe('/live');
    }
  });
});
