import { describe, expect, it } from 'vitest';
import { defaultTimeoutSeconds, defaultUrl, parseArgs } from './args.js';

const home = '/home/me';
const tokenFile = '/home/me/.config/fauve/local-api-token';

describe('parseArgs', () => {
  it('defaults to the local API on 127.0.0.1:4939, not the HTTPS port 4938', () => {
    expect(defaultUrl).toBe('http://127.0.0.1:4939');
    expect(new URL(defaultUrl).port).not.toBe('4938');
  });

  it('parses run with its golem and task and the defaults', () => {
    expect(parseArgs(['run', 'Nimbus', 'Check the build'], {}, home)).toEqual({
      ok: true,
      command: {
        kind: 'run',
        golem: 'Nimbus',
        task: 'Check the build',
        wait: false,
        timeoutSeconds: defaultTimeoutSeconds,
        url: defaultUrl,
        tokenFile,
        json: false,
      },
    });
  });

  it('takes --wait, --json, --timeout, --url, and --token-file, before or after the words', () => {
    const parsed = parseArgs(
      [
        '--wait',
        'run',
        'Nimbus',
        '--json',
        'task',
        '--timeout=90',
        '--url',
        'http://localhost:5000/',
        '--token-file',
        '~/t',
      ],
      {},
      home,
    );
    expect(parsed).toEqual({
      ok: true,
      command: {
        kind: 'run',
        golem: 'Nimbus',
        task: 'task',
        wait: true,
        timeoutSeconds: 90,
        url: 'http://localhost:5000',
        tokenFile: '/home/me/t',
        json: true,
      },
    });
  });

  it('reads the URL and token file from the environment', () => {
    const parsed = parseArgs(['golems'], {
      FAUVE_LOCAL_API_URL: 'http://127.0.0.1:4999',
      FAUVE_LOCAL_API_TOKEN_FILE: '/tmp/token',
    });
    expect(parsed).toEqual({
      ok: true,
      command: {
        kind: 'golems',
        url: 'http://127.0.0.1:4999',
        tokenFile: '/tmp/token',
        json: false,
      },
    });
  });

  it('keeps a task that starts with dashes after --', () => {
    const parsed = parseArgs(['run', 'Nimbus', '--', '--not-a-flag'], {}, home);
    expect(parsed.ok && parsed.command.kind === 'run' && parsed.command.task).toBe('--not-a-flag');
  });

  it('parses follow, help, and version', () => {
    expect(parseArgs(['follow', 'abc'], {}, home)).toMatchObject({
      ok: true,
      command: { kind: 'follow', runId: 'abc' },
    });
    expect(parseArgs([], {}, home)).toEqual({ ok: true, command: { kind: 'help' } });
    expect(parseArgs(['help'], {}, home)).toEqual({ ok: true, command: { kind: 'help' } });
    expect(parseArgs(['--help'], {}, home)).toEqual({ ok: true, command: { kind: 'help' } });
    expect(parseArgs(['--version'], {}, home)).toEqual({ ok: true, command: { kind: 'version' } });
    expect(parseArgs(['version'], {}, home)).toEqual({ ok: true, command: { kind: 'version' } });
  });

  it('refuses what it cannot read', () => {
    for (const argv of [
      ['run'],
      ['run', 'Nimbus'],
      ['run', 'Nimbus', '  '],
      ['run', 'Nimbus', 'a', 'b'],
      ['run', 'Nimbus', 'a', '--timeout', '5'],
      ['run', 'Nimbus', 'a', '--wait', '--timeout', '0'],
      ['run', 'Nimbus', 'a', '--wait', '--timeout'],
      ['run', 'Nimbus', 'a', '--url', 'https://example.com'],
      ['run', 'Nimbus', 'a', '--url'],
      ['run', 'Nimbus', 'a', '--token-file='],
      ['run', 'Nimbus', 'a', '--force'],
      ['follow'],
      ['follow', 'a', 'b'],
      ['golems', 'extra'],
      ['delete', 'Nimbus'],
    ]) {
      expect(parseArgs(argv, {}, home).ok, argv.join(' ')).toBe(false);
    }
  });
});

describe('parseArgs watch (ADR 0223)', () => {
  it('reads a branch or a PR number, with the golem, session, and note', () => {
    expect(
      parseArgs(
        [
          'watch',
          'claude/task-eopxgq',
          '--golem',
          'Fauve Dev',
          '--session',
          'session_01',
          '--note',
          'PR watcher',
        ],
        {},
        home,
      ),
    ).toEqual({
      ok: true,
      command: {
        kind: 'watch',
        branch: 'claude/task-eopxgq',
        pr: null,
        golem: 'Fauve Dev',
        session: 'session_01',
        note: 'PR watcher',
        url: defaultUrl,
        tokenFile,
        json: false,
      },
    });
    const byNumber = parseArgs(['watch', '#323'], {}, home);
    expect(byNumber.ok && byNumber.command.kind === 'watch' && byNumber.command.pr).toBe(323);
    expect(parseArgs(['watches', '--json'], {}, home)).toMatchObject({
      ok: true,
      command: { kind: 'watches', json: true },
    });
  });

  it('refuses watch with no target, two targets, or an empty flag', () => {
    expect(parseArgs(['watch'], {}, home).ok).toBe(false);
    expect(parseArgs(['watch', 'a', 'b'], {}, home).ok).toBe(false);
    expect(parseArgs(['watch', 'a', '--golem', ' '], {}, home).ok).toBe(false);
    expect(parseArgs(['watches', 'x'], {}, home).ok).toBe(false);
  });
});
