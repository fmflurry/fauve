import { writeFile } from 'node:fs/promises';
import { computerNamedKeys, parseComputerAction, type ComputerAction } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { samplePng } from './computer.js';
import { createComputerHub } from './computers.js';
import {
  createMacHostDriver,
  HostComputerError,
  hostComputerScript,
  hostRegistration,
  planHostInput,
  runHostCommand,
  startHostComputer,
  type HostComputerDriver,
  type HostExec,
  type HostStatus,
} from './host-computer.js';

const screen = { width: 2560, height: 1440 };

function action(value: unknown): ComputerAction {
  const parsed = parseComputerAction(value);
  if (!parsed.success) {
    throw new Error('bad test action');
  }
  return parsed.data;
}

describe('planHostInput', () => {
  it('lets go of every modifier and both mouse buttons, pressing nothing (ADR 0255)', () => {
    const steps = planHostInput(action({ kind: 'release' }), screen);
    expect(steps.filter((step) => step.e === 'keyup').map((step) => step.code)).toEqual([
      55, 54, 56, 60, 58, 61, 59, 62,
    ]);
    expect(steps.filter((step) => step.e === 'mouseup')).toEqual([
      { e: 'mouseup', type: 2, button: 0 },
      { e: 'mouseup', type: 4, button: 1 },
    ]);
    expect(steps.every((step) => step.e === 'keyup' || step.e === 'mouseup')).toBe(true);
  });

  it('maps a double click in screenshot pixels to screen points, with click counts', () => {
    expect(planHostInput(action({ kind: 'click', x: 640, y: 400, double: true }), screen)).toEqual([
      { e: 'mouse', type: 5, x: 1280, y: 800, button: 0, clicks: 0 },
      { e: 'mouse', type: 1, x: 1280, y: 800, button: 0, clicks: 1 },
      { e: 'mouse', type: 2, x: 1280, y: 800, button: 0, clicks: 1 },
      { e: 'mouse', type: 1, x: 1280, y: 800, button: 0, clicks: 2 },
      { e: 'mouse', type: 2, x: 1280, y: 800, button: 0, clicks: 2 },
    ]);
  });

  it('right-clicks with the right button and keeps a point on the screen', () => {
    const small = { width: 1024, height: 768 };
    expect(
      planHostInput(action({ kind: 'click', x: 5000, y: 5000, button: 'right' }), small),
    ).toEqual([
      { e: 'mouse', type: 5, x: 1023, y: 767, button: 0, clicks: 0 },
      { e: 'mouse', type: 3, x: 1023, y: 767, button: 1, clicks: 1 },
      { e: 'mouse', type: 4, x: 1023, y: 767, button: 1, clicks: 1 },
    ]);
  });

  it('presses Return and Tab for line breaks and tabs in typed text', () => {
    expect(planHostInput(action({ kind: 'type', text: 'ab\ncd\te' }), screen)).toEqual([
      { e: 'text', text: 'ab' },
      { e: 'key', code: 36, flags: 0 },
      { e: 'text', text: 'cd' },
      { e: 'key', code: 48, flags: 0 },
      { e: 'text', text: 'e' },
    ]);
  });

  it('types long text in chunks that never split a character', () => {
    const text = `${'a'.repeat(15)}\u{1F600}`;
    expect(planHostInput(action({ kind: 'type', text }), screen)).toEqual([
      { e: 'text', text: 'a'.repeat(15) },
      { e: 'text', text: '\u{1F600}' },
    ]);
  });

  it('presses a key with its modifiers as macOS flags', () => {
    expect(
      planHostInput(action({ kind: 'key', key: 'c', modifiers: ['cmd', 'shift'] }), screen),
    ).toEqual([{ e: 'key', code: 8, flags: 0x0010_0000 | 0x0002_0000 }]);
    expect(planHostInput(action({ kind: 'key', key: 'PageDown' }), screen)).toEqual([
      { e: 'key', code: 121, flags: 0 },
    ]);
  });

  it('moves to a scroll point, then scrolls the other way round as macOS counts lines', () => {
    expect(planHostInput(action({ kind: 'scroll', x: 10, y: 20, dx: 2, dy: 3 }), screen)).toEqual([
      { e: 'mouse', type: 5, x: 20, y: 40, button: 0, clicks: 0 },
      { e: 'scroll', dx: -2, dy: -3 },
    ]);
  });

  it('knows every named key and every single key by its macOS code', () => {
    const named: Record<string, number> = {
      Return: 36, Tab: 48, space: 49, BackSpace: 51, Escape: 53, Delete: 117, Home: 115,
      PageUp: 116, End: 119, PageDown: 121, Left: 123, Right: 124, Down: 125, Up: 126,
    }; // prettier-ignore
    expect(Object.keys(named).sort()).toEqual([...computerNamedKeys].sort());
    const single: Record<string, number> = {
      a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14,
      r: 15, y: 16, t: 17, '1': 18, '2': 19, '3': 20, '4': 21, '6': 22, '5': 23, '=': 24,
      '9': 25, '7': 26, '-': 27, '8': 28, '0': 29, ']': 30, o: 31, u: 32, '[': 33, i: 34,
      p: 35, l: 37, j: 38, "'": 39, k: 40, ';': 41, '\\': 42, ',': 43, '/': 44, n: 45,
      m: 46, '.': 47, '`': 50,
    }; // prettier-ignore
    for (const [key, code] of Object.entries({ ...named, ...single })) {
      expect(planHostInput(action({ kind: 'key', key }), screen)).toEqual([
        { e: 'key', code, flags: 0 },
      ]);
    }
  });

  it('plans nothing for a screenshot', () => {
    expect(planHostInput(action({ kind: 'screenshot' }), screen)).toEqual([]);
  });
});

describe('hostRegistration', () => {
  const status: HostStatus = {
    screenRecording: true,
    accessibility: false,
    screen: { width: 1280, height: 720 },
  };

  it('names the server so it differs from a Fauve app on the same Mac', () => {
    expect(hostRegistration('Mac mini', status)).toEqual({
      name: 'Mac mini (server)',
      platform: 'darwin',
      supported: true,
      enabled: true,
      permissions: { screenRecording: true, accessibility: false },
      screen: { width: 1280, height: 720 },
    });
  });

  it('drops hidden characters and keeps the name within 60 characters', () => {
    const name = hostRegistration(`Mac\u200B ${'m'.repeat(80)}`, status).name;
    expect(name).not.toContain('\u200B');
    expect(name.length).toBeLessThanOrEqual(60);
    expect(name.endsWith(' (server)')).toBe(true);
    expect(hostRegistration('  ', status).name).toBe('Server');
    const emoji = hostRegistration(`${'m'.repeat(50)}\u{1F600}x`, status).name;
    expect(emoji).toBe(`${'m'.repeat(50)}\u{1F600} (server)`);
    const split = hostRegistration(`${'m'.repeat(50)}x\u{1F600}`, status).name;
    expect(split).toBe(`${'m'.repeat(50)}x (server)`);
  });
});

describe('startHostComputer', () => {
  const running: { stop(): void }[] = [];
  afterEach(() => {
    for (const host of running.splice(0)) {
      host.stop();
    }
  });

  function fakeDriver(perform: HostComputerDriver['perform']): HostComputerDriver {
    return {
      status: async () => ({
        screenRecording: true,
        accessibility: true,
        screen: { width: 1280, height: 720 },
      }),
      perform,
    };
  }

  async function started(driver: HostComputerDriver) {
    const hub = createComputerHub();
    const host = startHostComputer({ hub, driver, name: 'Mac mini', pollMs: 50 });
    running.push(host);
    for (let tries = 0; tries < 50 && hub.list().length === 0; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return { hub, host };
  }

  it('lists the server as an online computer the owner can control', async () => {
    const { hub, host } = await started(fakeDriver(async () => samplePng));
    expect(hub.list()).toEqual([
      expect.objectContaining({
        id: host.id,
        name: 'Mac mini (server)',
        online: true,
        enabled: true,
        supported: true,
        permissions: { screenRecording: true, accessibility: true },
      }),
    ]);
  });

  it('runs an action on the server and answers with its sentence and screenshot', async () => {
    const done: ComputerAction[] = [];
    const { hub, host } = await started(
      fakeDriver(async (action) => {
        done.push(action);
        return samplePng;
      }),
    );
    const outcome = await hub.run(host.id, action({ kind: 'click', x: 1, y: 2, double: true }));
    expect(outcome).toEqual({
      kind: 'done',
      ok: true,
      message: 'Double-clicked at 1,2.',
      screenshot: samplePng,
    });
    expect(done).toEqual([action({ kind: 'click', x: 1, y: 2, double: true })]);
  });

  it('answers a failed action with the driver sentence and no screenshot', async () => {
    const { hub, host } = await started(
      fakeDriver(async () => {
        throw new HostComputerError('Fauve asked macOS for Accessibility on the server.');
      }),
    );
    expect(await hub.run(host.id, action({ kind: 'move', x: 1, y: 1 }))).toEqual({
      kind: 'done',
      ok: false,
      message: 'Fauve asked macOS for Accessibility on the server.',
      screenshot: null,
    });
  });

  it('hides any other error, which could carry a server path', async () => {
    const { hub, host } = await started(
      fakeDriver(async () => {
        throw new Error("ENOENT: no such file, open '/var/folders/xy/T/fauve-host-shot-1'");
      }),
    );
    expect(await hub.run(host.id, action({ kind: 'screenshot' }))).toEqual({
      kind: 'done',
      ok: false,
      message: 'The action failed on the server.',
      screenshot: null,
    });
  });

  it('refuses a screenshot over 4 MB', async () => {
    const huge = Buffer.concat([samplePng, Buffer.alloc(4_000_000)]);
    const { hub, host } = await started(fakeDriver(async () => huge));
    expect(await hub.run(host.id, action({ kind: 'screenshot' }))).toEqual(
      expect.objectContaining({ kind: 'done', ok: false, screenshot: null }),
    );
  });

  it('never registers once stopped while it reads the status', async () => {
    const hub = createComputerHub();
    let release: () => void = () => undefined;
    const driver: HostComputerDriver = {
      status: () =>
        new Promise((resolve) => {
          release = () => resolve({ screenRecording: true, accessibility: true, screen: null });
        }),
      perform: async () => samplePng,
    };
    const host = startHostComputer({ hub, driver, name: 'Mac mini', pollMs: 50 });
    host.stop();
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(hub.list()).toEqual([]);
  });

  it('refuses a screenshot that is not a PNG', async () => {
    const { hub, host } = await started(fakeDriver(async () => Buffer.from('not a png')));
    expect(await hub.run(host.id, action({ kind: 'screenshot' }))).toEqual(
      expect.objectContaining({ kind: 'done', ok: false, screenshot: null }),
    );
  });

  it('leaves the list when stopped', async () => {
    const { hub, host } = await started(fakeDriver(async () => samplePng));
    host.stop();
    expect(hub.list()).toEqual([]);
  });
});

describe('createMacHostDriver', () => {
  type Call = { file: string; args: readonly string[]; stdin?: string };

  function fakeExec(answers: { status: object; ask?: string }): { exec: HostExec; calls: Call[] } {
    const calls: Call[] = [];
    const exec: HostExec = async (file, args, stdin) => {
      calls.push(stdin === undefined ? { file, args } : { file, args, stdin });
      if (file === '/usr/bin/osascript') {
        const mode = args[4];
        if (mode === 'status') {
          return { code: 0, stdout: JSON.stringify(answers.status), stderr: '' };
        }
        return { code: 0, stdout: answers.ask ?? 'false', stderr: '' };
      }
      if (file === '/usr/sbin/screencapture') {
        await writeFile(String(args.at(-1)), samplePng);
      }
      return { code: 0, stdout: '', stderr: '' };
    };
    return { exec, calls };
  }

  const allowed = { screenRecording: true, accessibility: true, width: 2560, height: 1440 };

  it('never sends an intermediate input without native screen checks', async () => {
    const { exec, calls } = fakeExec({ status: allowed });
    const driver = createMacHostDriver({ exec });
    await expect(driver.perform({ kind: 'type', text: 'hello' }, 'none')).rejects.toThrow(
      'individual',
    );
    expect(calls).toHaveLength(0);
  });

  it('releases modifiers without screen recording, a settle wait or a screenshot', async () => {
    const { exec, calls } = fakeExec({ status: { ...allowed, screenRecording: false } });
    const driver = createMacHostDriver({ exec, settleMs: 60_000 });
    expect(await driver.perform({ kind: 'release' })).toBeNull();
    expect(calls.map((call) => call.args[4])).toEqual(['status', 'input']);
  });

  it('refreshes idle metadata without probing again before every busy poll', async () => {
    const hub = createComputerHub();
    let checks = 0;
    const host = startHostComputer({
      hub,
      name: 'Test',
      driver: {
        async status() {
          checks++;
          return { ...allowed, screen: null };
        },
        async perform() {
          return samplePng;
        },
      },
    });
    try {
      await new Promise((resolve) => setImmediate(resolve));
      for (let i = 0; i < 4; i++)
        expect(await hub.run(host.id, { kind: 'screenshot' })).toMatchObject({
          kind: 'done',
          ok: true,
        });
      expect(checks).toBe(1);
    } finally {
      host.stop();
    }
  });

  it('reads the permissions and the screen in screenshot pixels', async () => {
    const { exec } = fakeExec({ status: allowed });
    expect(await createMacHostDriver({ exec }).status()).toEqual({
      screenRecording: true,
      accessibility: true,
      screen: { width: 1280, height: 720 },
    });
  });

  it('posts the planned events, then takes and scales the screenshot', async () => {
    const { exec, calls } = fakeExec({ status: allowed });
    const png = await createMacHostDriver({ exec, settleMs: 0 }).perform(
      action({ kind: 'key', key: 'Return' }),
    );
    expect(png).toEqual(samplePng);
    const input = calls.find((call) => call.args[4] === 'input');
    expect(input?.args).toEqual(['-l', 'JavaScript', '-e', hostComputerScript, 'input']);
    expect(JSON.parse(String(input?.stdin))).toEqual([{ e: 'key', code: 36, flags: 0 }]);
    const shot = calls.find((call) => call.file === '/usr/sbin/screencapture');
    expect(shot?.args.slice(0, 4)).toEqual(['-x', '-m', '-t', 'png']);
    const scale = calls.find((call) => call.file === '/usr/bin/sips');
    expect(scale?.args.slice(0, 2)).toEqual(['--resampleWidth', '1280']);
  });

  it('asks macOS for Screen Recording and refuses the action until it is allowed', async () => {
    const { exec, calls } = fakeExec({ status: { ...allowed, screenRecording: false } });
    await expect(
      createMacHostDriver({ exec, settleMs: 0 }).perform(action({ kind: 'screenshot' })),
    ).rejects.toThrow(/Screen Recording/);
    expect(calls.some((call) => call.args[4] === 'ask-screen-recording')).toBe(true);
    expect(calls.some((call) => call.file === '/usr/sbin/screencapture')).toBe(false);
  });

  it('asks for Accessibility before any pointer or key action, but not for a screenshot', async () => {
    const { exec, calls } = fakeExec({ status: { ...allowed, accessibility: false } });
    const driver = createMacHostDriver({ exec, settleMs: 0 });
    await expect(driver.perform(action({ kind: 'move', x: 1, y: 1 }))).rejects.toThrow(
      /Accessibility/,
    );
    expect(calls.some((call) => call.args[4] === 'input')).toBe(false);
    expect(await driver.perform(action({ kind: 'screenshot' }))).toEqual(samplePng);
  });

  it('asks macOS and opens the System Settings pane at most once per run', async () => {
    const { exec, calls } = fakeExec({ status: { ...allowed, accessibility: false } });
    const driver = createMacHostDriver({ exec, settleMs: 0 });
    await expect(driver.perform(action({ kind: 'move', x: 1, y: 1 }))).rejects.toThrow();
    await expect(driver.perform(action({ kind: 'move', x: 1, y: 1 }))).rejects.toThrow(
      /^The server does not allow Accessibility yet\. Allow/,
    );
    expect(calls.filter((call) => call.args[4] === 'ask-accessibility')).toHaveLength(1);
    expect(calls.filter((call) => call.file === '/usr/bin/open')).toEqual([
      {
        file: '/usr/bin/open',
        args: ['x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'],
      },
    ]);
  });

  it('fails with a sentence when the screenshot cannot be taken', async () => {
    const exec: HostExec = async (file, args) =>
      file === '/usr/bin/osascript' && args[4] === 'status'
        ? { code: 0, stdout: JSON.stringify(allowed), stderr: '' }
        : { code: 1, stdout: '', stderr: 'no display' };
    await expect(
      createMacHostDriver({ exec, settleMs: 0 }).perform(action({ kind: 'screenshot' })),
    ).rejects.toThrow('Could not take a screenshot on the server.');
  });
});

describe('runHostCommand', () => {
  it('answers with the exit code, the output, and what it was given on stdin', async () => {
    expect(await runHostCommand('/bin/cat', [], 'hello')).toEqual({
      code: 0,
      stdout: 'hello',
      stderr: '',
    });
    expect((await runHostCommand('/usr/bin/false', [])).code).toBe(1);
    expect((await runHostCommand('/no/such/program', [])).code).toBe(1);
  });
});

describe.runIf(process.platform === 'darwin')('hostComputerScript on macOS', () => {
  it('builds the events each step plans', async () => {
    const steps = [
      ...planHostInput(action({ kind: 'click', x: 10, y: 10, double: true }), screen),
      ...planHostInput(action({ kind: 'key', key: 'c', modifiers: ['cmd', 'shift'] }), screen),
      ...planHostInput(action({ kind: 'type', text: 'h\u00e9\u{1F642}' }), screen),
      ...planHostInput(action({ kind: 'scroll', x: 1, y: 1, dx: 2, dy: 3 }), screen),
    ];
    const result = await runHostCommand(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', hostComputerScript, 'check'],
      JSON.stringify(steps),
    );
    expect(result.code).toBe(0);
    const any = expect.any(Number);
    expect(JSON.parse(result.stdout)).toEqual([
      [[5, 0, 0, 0, '']],
      [[1, 1, 0, 0, '']],
      [[2, 1, 0, 0, '']],
      [[1, 2, 0, 0, '']],
      [[2, 2, 0, 0, '']],
      [
        [10, 0, 0, 0x12_0000, expect.any(String)],
        [11, 0, 0, 0, expect.any(String)],
      ],
      [
        [10, 0, 0, any, 'h\u00e9\u{1F642}'],
        [11, 0, 0, any, 'h\u00e9\u{1F642}'],
      ],
      [[5, 0, 0, 0, '']],
      [[22, 0, -3, any, '']],
    ]);
  });
});
