import { describe, expect, it } from 'vitest';
import { pageAt } from '#shared/pages.ts';

describe('pageAt', () => {
  it('knows every page of the app', () => {
    for (const page of ['/', '/live', '/login', '/review']) expect(pageAt(page)).toBe(page);
  });

  it('forgives a trailing slash', () => {
    expect(pageAt('/live/')).toBe('/live');
  });

  it('has nothing at any other address', () => {
    for (const path of ['/nope', '/live/chat', '/Live2', '/match/demo', '/index.php']) expect(pageAt(path)).toBeNull();
  });
});
