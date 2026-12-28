import { describe, expect, it, vi } from 'vitest';
import { parentPid, pidAlive, watchParent } from './parent-watch.js';

describe('parent watch (ADR 0252)', () => {
  it('reads only a plain pid', () => {
    expect(parentPid({ FAUVE_PARENT_PID: '4242' })).toBe(4242);
    expect(parentPid({ FAUVE_PARENT_PID: ' 4242 ' })).toBe(4242);
    expect(parentPid({})).toBeNull();
    expect(parentPid({ FAUVE_PARENT_PID: '1' })).toBeNull();
    expect(parentPid({ FAUVE_PARENT_PID: '-5' })).toBeNull();
    expect(parentPid({ FAUVE_PARENT_PID: '42; rm' })).toBeNull();
  });

  it('does nothing for a gateway no app started', () => {
    expect(watchParent({})).toBeNull();
  });

  it('exits once the app is gone, and only then', () => {
    vi.useFakeTimers();
    try {
      let running = true;
      const exit = vi.fn();
      const lines: string[] = [];
      watchParent(
        { FAUVE_PARENT_PID: '4242' },
        { alive: () => running, exit, everyMs: 100, log: (line) => lines.push(line) },
      );
      vi.advanceTimersByTime(1000);
      expect(exit).not.toHaveBeenCalled();
      running = false;
      vi.advanceTimersByTime(100);
      expect(exit).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1000);
      expect(exit).toHaveBeenCalledTimes(1);
      expect(lines).toEqual(['the app that started this gateway (pid 4242) is gone; exiting']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sees this process alive and a free pid gone', () => {
    expect(pidAlive(process.pid)).toBe(true);
    expect(pidAlive(2 ** 30)).toBe(false);
  });
});
