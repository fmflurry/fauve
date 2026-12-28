export type RateLimiter = {
  allow(): boolean;
};

export type KeyedRateLimiter = {
  allow(key: string): boolean;
  size(): number;
};

export function createRateLimiter(
  max: number,
  windowMs: number,
  now: () => number = Date.now,
): RateLimiter {
  let hits: readonly number[] = [];
  return {
    allow() {
      const time = now();
      const recent = hits.filter((hit) => time - hit < windowMs);
      if (recent.length >= max) {
        hits = recent;
        return false;
      }
      hits = [...recent, time];
      return true;
    },
  };
}

export function createKeyedRateLimiter(
  max: number,
  windowMs: number,
  now: () => number = Date.now,
  maxKeys = 1_000,
): KeyedRateLimiter {
  const callers = new Map<string, { readonly limiter: RateLimiter; seenAt: number }>();
  const makeRoom = (time: number): void => {
    for (const [key, caller] of callers) {
      if (time - caller.seenAt >= windowMs) {
        callers.delete(key);
      }
    }
    const oldest = callers.keys().next();
    if (callers.size >= maxKeys && oldest.done !== true) {
      callers.delete(oldest.value);
    }
  };
  return {
    allow(key) {
      const time = now();
      const known = callers.get(key);
      if (known === undefined && callers.size >= maxKeys) {
        makeRoom(time);
      }
      const caller = known ?? { limiter: createRateLimiter(max, windowMs, now), seenAt: time };
      caller.seenAt = time;
      callers.delete(key);
      callers.set(key, caller);
      return caller.limiter.allow();
    },
    size: () => callers.size,
  };
}
