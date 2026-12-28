import { describe, expect, it } from 'vitest';
import { anyPageOrigins, anyPageOriginsFor, grantAnyPages } from './host-permissions';

describe('the any-page hosts', () => {
  it('are the http and https pages on Chrome, the build tests run as', () => {
    expect(anyPageOriginsFor('chrome')).toEqual(['http://*/*', 'https://*/*']);
    expect(anyPageOrigins).toEqual(anyPageOriginsFor('chrome'));
  });

  it('are <all_urls> on Firefox, which its captureVisibleTab needs', () => {
    expect(anyPageOriginsFor('firefox')).toEqual(['<all_urls>']);
  });

  it('asks only for the ones not held yet', async () => {
    const asked: string[][] = [];
    const held = new Set(['https://*/*']);
    const grant = await grantAnyPages({
      contains: async ({ origins }) => origins.every((origin) => held.has(origin)),
      request: async ({ origins }) => {
        asked.push(origins);
        return true;
      },
      remove: async () => true,
    });
    expect(asked).toEqual([['http://*/*']]);
    expect(grant).toEqual({ granted: true, added: ['http://*/*'] });
  });
});
