import { describe, expect, it } from 'vitest';
import { createKeyedRateLimiter, createRateLimiter } from './rate-limit.js';

describe('rate limiter', () => {
  it('allows a burst and then denies until the window passes', () => {
    let now = 1_000;
    const limiter = createRateLimiter(2, 100, () => now);
    expect(limiter.allow()).toBe(true);
    expect(limiter.allow()).toBe(true);
    expect(limiter.allow()).toBe(false);
    now = 1_101;
    expect(limiter.allow()).toBe(true);
  });
});

describe('keyed rate limiter', () => {
  it('gives each caller its own burst', () => {
    let now = 1_000;
    const limiter = createKeyedRateLimiter(1, 100, () => now);
    expect(limiter.allow('stranger')).toBe(true);
    expect(limiter.allow('stranger')).toBe(false);
    expect(limiter.allow('owner')).toBe(true);
    now = 1_101;
    expect(limiter.allow('stranger')).toBe(true);
  });

  it('remembers a bounded number of callers and drops the quiet ones first', () => {
    let now = 1_000;
    const limiter = createKeyedRateLimiter(1, 100, () => now, 2);
    limiter.allow('a');
    limiter.allow('b');
    limiter.allow('c');
    expect(limiter.size()).toBe(2);
    expect(limiter.allow('b')).toBe(false);
    now = 1_101;
    limiter.allow('d');
    expect(limiter.size()).toBe(1);
  });
});
