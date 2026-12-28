import { describe, expect, it, vi } from 'vitest';
import {
  createOffice365SignIn,
  lastJson,
  lastLine,
  office365Args,
  office365Server,
  parseDeviceCode,
  type DeviceCode,
  type LoginRun,
  type Office365SignInStore,
  type StoredOffice365SignIn,
} from './office365.js';

const code: DeviceCode = {
  verificationUrl: 'https://login.microsoft.com/device',
  userCode: 'GUF8SQ3N7',
};

function fakeStore(): Office365SignInStore & { rows: Map<string, StoredOffice365SignIn> } {
  const rows = new Map<string, StoredOffice365SignIn>();
  return {
    rows,
    readConnectorSignIn: (id) => rows.get(id) ?? null,
    writeConnectorSignIn: (id, value) => {
      rows.set(id, value);
    },
    clearConnectorSignIn: (id) => {
      rows.delete(id);
    },
  };
}

function fakeLogin(): {
  startLogin: (onCode: (value: DeviceCode) => void) => LoginRun;
  announce: () => void;
  finish: (outcome: { ok: boolean; message: string | null }) => Promise<void>;
  stopped: () => boolean;
} {
  const callbacks: ((value: DeviceCode) => void)[] = [];
  let resolveDone: (outcome: { ok: boolean; message: string | null }) => void = () => undefined;
  let stopped = false;
  const done = new Promise<{ ok: boolean; message: string | null }>((resolve) => {
    resolveDone = resolve;
  });
  return {
    startLogin: (onCode) => {
      callbacks.push(onCode);
      return {
        done,
        stop: () => {
          stopped = true;
          resolveDone({ ok: false, message: 'stopped' });
        },
      };
    },
    announce: () => {
      for (const callback of callbacks) {
        callback(code);
      }
    },
    finish: async (outcome) => {
      resolveDone(outcome);
      await done;
      await Promise.resolve();
    },
    stopped: () => stopped,
  };
}

const clock = (): Date => new Date('2026-11-16T10:00:00.000Z');

describe('office365Server', () => {
  it('runs the pinned server with discovery and no sign-in tools, asking before each tool', () => {
    const server = office365Server();
    expect(server.name).toBe('office365');
    expect(server.command).toBe(process.execPath);
    expect(server.askEachTool).toBe(true);
    expect(server.args).toHaveLength(1 + office365Args.length);
    expect(server.args?.[0]).toMatch(
      /@softeria\/ms-365-mcp-server\/dist\/index\.js$|ms-365-mcp-server\/dist\/index\.js$/,
    );
    expect(office365Args).toEqual([
      '--discovery',
      '--enabled-tools',
      '^(?!login$|logout$|select-account$|remove-account$)',
    ]);
  });
});

describe('parseDeviceCode', () => {
  it('reads the line Microsoft Authentication Library prints', () => {
    expect(
      parseDeviceCode(
        'To sign in, use a web browser to open the page https://login.microsoft.com/device and enter the code GUF8SQ3N7 to authenticate.',
      ),
    ).toEqual({ verificationUrl: 'https://login.microsoft.com/device', userCode: 'GUF8SQ3N7' });
  });

  it('answers null until that line appears', () => {
    expect(parseDeviceCode('info: Requesting device code...')).toBeNull();
    expect(parseDeviceCode('open the page https://login.microsoft.com/device')).toBeNull();
  });

  it('refuses an address outside the Microsoft sign-in hosts', () => {
    expect(
      parseDeviceCode('open the page http://evil.example/device and enter the code AB12CD'),
    ).toBeNull();
    expect(
      parseDeviceCode('open the page javascript:alert(1) and enter the code AB12CD'),
    ).toBeNull();
    expect(
      parseDeviceCode(
        'open the page https://login.microsoftonline.com/common/oauth2/deviceauth and enter the code AB12CD',
      ),
    ).toEqual({
      verificationUrl: 'https://login.microsoftonline.com/common/oauth2/deviceauth',
      userCode: 'AB12CD',
    });
  });
});

describe('lastJson and lastLine', () => {
  it('takes the last JSON answer, after the log lines that surround it', () => {
    expect(
      lastJson(
        [
          'info: Testing login...',
          '{"success":false,"message":"no token"}',
          'info: Token retrieved successfully',
          '{"success":true,"userData":{"userPrincipalName":"camille@contoso.com"}}',
        ].join('\n'),
      ),
    ).toMatchObject({ success: true, userData: { userPrincipalName: 'camille@contoso.com' } });
    expect(lastJson('info: nothing to parse')).toBeNull();
    expect(lastJson('{not json}')).toBeNull();
  });

  it('keeps the last printable line of a failed process', () => {
    expect(lastLine('info: starting\nAADSTS70008: the code expired.')).toBe(
      'AADSTS70008: the code expired.',
    );
    expect(lastLine('')).toBe('The sign-in failed.');
  });

  it('never keeps the line that carries the device code', () => {
    const instruction =
      'To sign in, use a web browser to open the page https://login.microsoft.com/device and enter the code GUF8SQ3N7 to authenticate.';
    expect(lastLine(instruction)).toBe('The sign-in failed.');
    expect(lastLine(`${instruction}\nAADSTS70008: the code expired.`)).toBe(
      'AADSTS70008: the code expired.',
    );
  });
});

describe('createOffice365SignIn', () => {
  it('reports an unknown state until someone checks', () => {
    const signIn = createOffice365SignIn({ store: fakeStore(), clock });
    expect(signIn.state()).toEqual({
      state: 'unknown',
      account: null,
      verificationUrl: null,
      userCode: null,
      message: null,
      checkedAt: null,
    });
  });

  it('shows the device code, and a second start joins the one already waiting', async () => {
    const login = fakeLogin();
    const startLogin = vi.fn(login.startLogin);
    const signIn = createOffice365SignIn({ store: fakeStore(), clock, startLogin });
    const started = signIn.start();
    login.announce();
    await expect(started).resolves.toMatchObject({
      state: 'pending',
      verificationUrl: code.verificationUrl,
      userCode: code.userCode,
    });
    login.announce();
    await expect(signIn.start()).resolves.toMatchObject({ state: 'pending' });
    expect(startLogin).toHaveBeenCalledTimes(1);
  });

  it('records the account when the login finishes and the check says signed in', async () => {
    const store = fakeStore();
    const login = fakeLogin();
    const verifyLogin = vi.fn(async () => ({
      signedIn: true,
      account: 'camille@contoso.com',
      message: null,
    }));
    const signIn = createOffice365SignIn({
      store,
      clock,
      startLogin: login.startLogin,
      verifyLogin,
    });
    const started = signIn.start();
    login.announce();
    await started;
    await login.finish({ ok: true, message: null });
    await vi.waitFor(() => {
      expect(signIn.state()).toMatchObject({
        state: 'signed-in',
        account: 'camille@contoso.com',
        checkedAt: '2026-11-16T10:00:00.000Z',
      });
    });
    expect(verifyLogin).toHaveBeenCalledTimes(1);
  });

  it('keeps the login sentence when the process fails', async () => {
    const store = fakeStore();
    const login = fakeLogin();
    const signIn = createOffice365SignIn({ store, clock, startLogin: login.startLogin });
    const started = signIn.start();
    login.announce();
    await started;
    await login.finish({ ok: false, message: 'AADSTS70008: the code expired.' });
    await vi.waitFor(() => {
      expect(signIn.state()).toMatchObject({
        state: 'failed',
        message: 'AADSTS70008: the code expired.',
      });
    });
  });

  it('stops the process and says so when no device code appears', async () => {
    vi.useFakeTimers();
    try {
      const login = fakeLogin();
      const signIn = createOffice365SignIn({
        store: fakeStore(),
        clock,
        startLogin: login.startLogin,
        codeWaitMs: 1_000,
      });
      const started = signIn.start();
      await vi.advanceTimersByTimeAsync(1_500);
      await started;
      expect(login.stopped()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('joins a start still spawning instead of raising a second device code', async () => {
    const login = fakeLogin();
    const startLogin = vi.fn(login.startLogin);
    const signIn = createOffice365SignIn({ store: fakeStore(), clock, startLogin });
    const first = signIn.start();
    const second = signIn.start();
    login.announce();
    await expect(first).resolves.toMatchObject({ state: 'pending' });
    await expect(second).resolves.toMatchObject({ state: 'pending' });
    expect(startLogin).toHaveBeenCalledTimes(1);
  });

  it('records a check that did not answer as failed, not signed-out', async () => {
    const signIn = createOffice365SignIn({
      store: fakeStore(),
      clock,
      verifyLogin: async () => ({
        signedIn: false,
        account: null,
        message: 'Microsoft did not answer the sign-in check in time.',
        failed: true,
      }),
    });
    await expect(signIn.verify()).resolves.toMatchObject({
      state: 'failed',
      message: 'Microsoft did not answer the sign-in check in time.',
    });
  });

  it('answers the pending state without spawning a second check while a login waits', async () => {
    const login = fakeLogin();
    const verifyLogin = vi.fn(async () => ({ signedIn: true, account: null, message: null }));
    const signIn = createOffice365SignIn({
      store: fakeStore(),
      clock,
      startLogin: login.startLogin,
      verifyLogin,
    });
    const started = signIn.start();
    login.announce();
    await started;
    await expect(signIn.verify()).resolves.toMatchObject({ state: 'pending' });
    expect(verifyLogin).not.toHaveBeenCalled();
  });

  it('records a signed-out check with its own sentence', async () => {
    const signIn = createOffice365SignIn({
      store: fakeStore(),
      clock,
      verifyLogin: async () => ({
        signedIn: false,
        account: null,
        message: 'Login failed: No valid token found',
      }),
    });
    await expect(signIn.verify()).resolves.toMatchObject({
      state: 'signed-out',
      message: 'Login failed: No valid token found',
    });
  });

  it('stops a waiting login, logs out, and forgets the account', async () => {
    const store = fakeStore();
    store.rows.set('office365', {
      state: 'signed-in',
      account: 'old@contoso.com',
      message: null,
      checkedAt: '2026-11-15T10:00:00.000Z',
    });
    const login = fakeLogin();
    const logOut = vi.fn(async () => undefined);
    const signIn = createOffice365SignIn({ store, clock, startLogin: login.startLogin, logOut });
    const started = signIn.start();
    login.announce();
    await started;
    await expect(signIn.signOut()).resolves.toMatchObject({
      state: 'signed-out',
      account: null,
      checkedAt: '2026-11-16T10:00:00.000Z',
    });
    expect(logOut).toHaveBeenCalledTimes(1);
    expect(login.stopped()).toBe(true);
    await login.finish({ ok: true, message: null });
    expect(signIn.state()).toMatchObject({ state: 'signed-out', account: null });
  });

  it('drops a check answer that a sign-out overtook', async () => {
    let answer: (value: {
      signedIn: boolean;
      account: string | null;
      message: string | null;
    }) => void = () => undefined;
    const signIn = createOffice365SignIn({
      store: fakeStore(),
      clock,
      verifyLogin: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
      logOut: async () => undefined,
    });
    const checking = signIn.verify();
    await signIn.signOut();
    answer({ signedIn: true, account: 'camille@contoso.com', message: null });
    await checking;
    expect(signIn.state()).toMatchObject({ state: 'signed-out', account: null });
  });

  it('stops a login process that has not shown its code yet', async () => {
    const login = fakeLogin();
    const signIn = createOffice365SignIn({
      store: fakeStore(),
      clock,
      startLogin: login.startLogin,
      logOut: async () => undefined,
    });
    const started = signIn.start();
    await signIn.signOut();
    expect(login.stopped()).toBe(true);
    await expect(started).resolves.toMatchObject({ state: 'signed-out' });
  });

  it('reports a sign-out that did not work as failed, never as signed out', async () => {
    const store = fakeStore();
    store.rows.set('office365', {
      state: 'signed-in',
      account: 'camille@contoso.com',
      message: null,
      checkedAt: '2026-11-15T10:00:00.000Z',
    });
    const signIn = createOffice365SignIn({
      store,
      clock,
      logOut: async () => {
        throw new Error('the logout timed out');
      },
    });
    const answer = await signIn.signOut();
    expect(answer).toMatchObject({ state: 'failed', account: null });
    expect(answer.message).toContain('did not work');
    expect(answer.message?.length).toBeLessThanOrEqual(300);
    expect(store.rows.get('office365')?.state).toBe('failed');
  });
});
