import { describe, expect, it } from 'vitest';
import { OpenCodeRestartWatch } from './opencode-restart.js';
import type { OpenCodeService } from './opencode-service.js';
import type { CleanupResult } from './opencode-sessions.js';

const first: OpenCodeService = {
  id: 'svc_1',
  pid: 1171,
  url: 'http://127.0.0.1:49374',
  password: 'secret',
};
const restarted: OpenCodeService = {
  ...first,
  id: 'svc_2',
  pid: 2246,
  url: 'http://127.0.0.1:49375',
};

const nothing: CleanupResult = { active: 0, interrupted: 0, kept: 0, skipped: 0, failed: 0 };
const cleaned: CleanupResult = { active: 2, interrupted: 1, kept: 1, skipped: 0, failed: 0 };

function watch(
  services: (OpenCodeService | null)[],
  answers: (CleanupResult | Error)[] = [],
  logs: string[] = [],
  options: { settleMs?: number; now?: () => number } = {},
): OpenCodeRestartWatch {
  let reads = 0;
  let cleans = 0;
  return new OpenCodeRestartWatch({
    read: async () => services[Math.min(reads++, services.length - 1)] ?? null,
    clean: async () => {
      const answer = answers[Math.min(cleans++, answers.length - 1)] ?? nothing;
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    },
    log: (line) => logs.push(line),
    settleMs: options.settleMs ?? 0,
    ...(options.now === undefined ? {} : { now: options.now }),
  });
}

describe('OpenCode restart watch', () => {
  it('does nothing when no service file exists', async () => {
    const logs: string[] = [];
    expect(await watch([null], [], logs).check()).toBe('absent');
    expect(logs).toEqual([]);
  });

  it('clears once at start, then leaves the same service alone', async () => {
    const logs: string[] = [];
    const reporter = watch([first, first], [nothing], logs);

    expect(await reporter.check()).toBe('cleaned');
    expect(await reporter.check()).toBe('unchanged');
    expect(logs).toEqual(['opencode: at start, no resumed session to interrupt']);
  });

  it('clears again when the service comes back with another process', async () => {
    const logs: string[] = [];
    const reporter = watch([first, first, restarted], [nothing, cleaned], logs);

    expect(await reporter.check()).toBe('cleaned');
    expect(await reporter.check()).toBe('unchanged');
    expect(await reporter.check()).toBe('cleaned');
    expect(logs[1]).toBe(
      'opencode: after a restart, interrupted 1 resumed session(s); kept 1 held by a running turn',
    );
  });

  it('keeps clearing for a minute, so a drain that starts late is caught', async () => {
    let now = 0;
    const logs: string[] = [];
    const reporter = watch([first], [nothing, cleaned, nothing], logs, {
      settleMs: 60_000,
      now: () => now,
    });

    expect(await reporter.check()).toBe('cleaned');
    expect(logs).toEqual([]);
    now = 5_000;
    expect(await reporter.check()).toBe('cleaned');
    now = 60_000;
    expect(await reporter.check()).toBe('cleaned');
    expect(logs).toEqual([
      'opencode: at start, interrupted 1 resumed session(s); kept 1 held by a running turn',
    ]);
    expect(await reporter.check()).toBe('unchanged');
  });

  it('retries a failed check, logging once, until the service answers', async () => {
    const logs: string[] = [];
    const reporter = watch(
      [first, first, first],
      [new Error('OpenCode answered 503'), cleaned],
      logs,
    );

    expect(await reporter.check()).toBe('failed');
    expect(await reporter.check()).toBe('cleaned');
    expect(logs.filter((line) => line.includes('could not clear'))).toHaveLength(1);
    expect(logs.at(-1)).toContain('interrupted 1');
  });

  it('waits for a service that appears later, then clears it', async () => {
    const reporter = watch([null, first], [cleaned]);
    expect(await reporter.check()).toBe('absent');
    expect(await reporter.check()).toBe('cleaned');
  });
});
