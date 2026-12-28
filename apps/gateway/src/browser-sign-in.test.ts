import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EchoModelProvider } from './echo-provider.js';
import { emptyMcpBridge } from './mcp-bridge.js';
import { createGatewayServer } from './server.js';
import { openBotStore } from './store.js';
import {
  createBrowserDriver,
  createMemoryBrowserLauncher,
  signInUnavailableMessage,
  signingInMessage,
  type BrowserLauncher,
  type SignInLauncher,
  type SignInWindow,
} from './browser-driver.js';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const dirs: string[] = [];
let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function scratch(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-sign-in-'));
  dirs.push(dir);
  return dir;
}

function fakeSignIn(): {
  readonly launch: SignInLauncher;
  readonly opened: { profile: string; url: string }[];
  readonly closes: () => number;
  quit(): void;
} {
  const opened: { profile: string; url: string }[] = [];
  let closes = 0;
  let quit: () => void = () => undefined;
  return {
    opened,
    closes: () => closes,
    quit: () => quit(),
    launch: async (profile, url): Promise<SignInWindow> => {
      opened.push({ profile, url });
      let exit: () => void = () => undefined;
      const closed = new Promise<void>((resolve) => {
        exit = resolve;
      });
      quit = exit;
      return {
        closed,
        async close() {
          closes += 1;
          exit();
          await closed;
        },
      };
    },
  };
}

async function startGateway(signIn?: SignInLauncher) {
  const dir = await scratch();
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  const browser = createBrowserDriver(
    path.join(dir, 'profiles'),
    createMemoryBrowserLauncher(),
    async () => false,
    signIn,
  );
  const server = createGatewayServer({
    store,
    provider: new EchoModelProvider(),
    corsOrigin: '*',
    ids: () => randomUUID(),
    clock: () => new Date(),
    now: () => new Date(),
    rateLimitMax: 1000,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    sandboxRoot: path.join(dir, 'sandbox'),
    workspaceRoot: path.join(dir, 'workspace'),
    sharedRoot: path.join(dir, 'shared'),
    browser,
    mcp: emptyMcpBridge(),
    approvalTimeoutMs: 5_000,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('gateway test server did not bind a port');
  }
  cleanup = async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
  };
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const created = await fetch(`${baseUrl}/v1/bots`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Browser bot' }),
  });
  const bot = (await created.json()) as { id: string };
  const post = (
    route: string,
    body: unknown = {},
    headers: Record<string, string> = {},
  ): Promise<Response> =>
    fetch(`${baseUrl}/v1/bots/${bot.id}/browser/${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const postAs = (host: string, route: string): Promise<number> =>
    new Promise((resolve, reject) => {
      const sent = request(
        `${baseUrl}/v1/bots/${bot.id}/browser/${route}`,
        { method: 'POST', headers: { host, 'content-type': 'application/json' } },
        (response) => {
          response.resume();
          resolve(response.statusCode ?? 0);
        },
      );
      sent.on('error', reject);
      sent.end('{}');
    });
  return { post, postAs, browser, id: bot.id };
}

function gatedLauncher(): {
  readonly launch: BrowserLauncher;
  readonly launches: () => number;
  readonly closes: () => number;
  finishLaunch(): void;
  finishLoad(): void;
  slowLoads(): void;
} {
  const memory = createMemoryBrowserLauncher();
  let launches = 0;
  let closes = 0;
  let gate: () => void = () => undefined;
  let load: () => void = () => undefined;
  let slow = false;
  let gatedLaunch = true;
  return {
    launches: () => launches,
    closes: () => closes,
    finishLaunch: () => gate(),
    finishLoad: () => load(),
    slowLoads: () => {
      slow = true;
      gatedLaunch = false;
    },
    launch: async (profile) => {
      launches += 1;
      if (gatedLaunch) {
        await new Promise<void>((resolve) => {
          gate = resolve;
        });
      }
      const page = await memory(profile);
      return {
        ...page,
        goto: () =>
          slow
            ? new Promise<void>((resolve) => {
                load = resolve;
              })
            : Promise.resolve(),
        async close() {
          closes += 1;
        },
      };
    },
  };
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('a sign-in that starts while the driven browser is busy', () => {
  it("closes the bot's browser that was still opening, and the bot's step fails", async () => {
    const dir = await scratch();
    const driven = gatedLauncher();
    const driver = createBrowserDriver(dir, driven.launch, async () => false, fakeSignIn().launch);
    const step = driver.navigate(botId, 'https://example.com/');
    await tick();

    const signIn = driver.startSignIn(botId);
    await tick();
    driven.finishLaunch();
    await signIn;

    await expect(step).rejects.toThrow(signingInMessage);
    expect(driven.launches()).toBe(1);
    expect(driven.closes()).toBe(1);
    expect(driver.status(botId).phase).toBe('signing_in');
  });

  it("keeps the sign-in when the owner's open was still launching", async () => {
    const dir = await scratch();
    const driven = gatedLauncher();
    let started: () => void = () => undefined;
    let launching: () => void = () => undefined;
    const launched = new Promise<void>((resolve) => {
      launching = resolve;
    });
    const plain = fakeSignIn();
    const driver = createBrowserDriver(
      dir,
      driven.launch,
      async () => false,
      async (p, u) => {
        launching();
        await new Promise<void>((resolve) => {
          started = resolve;
        });
        return plain.launch(p, u);
      },
    );
    const opening = driver.open(botId);
    await tick();

    const signIn = driver.startSignIn(botId);
    await tick();
    driven.finishLaunch();
    await expect(opening).rejects.toThrow(signingInMessage);
    await launched;
    expect(driver.status(botId).phase).toBe('signing_in');
    await expect(driver.navigate(botId, 'https://example.com/')).rejects.toThrow(signingInMessage);
    await expect(driver.read(botId)).rejects.toThrow(signingInMessage);
    started();
    await signIn;

    expect(driver.status(botId).phase).toBe('signing_in');
    expect(driven.launches()).toBe(1);
  });

  it("never lets a bot's page load that settles afterwards take the phase back", async () => {
    const dir = await scratch();
    const driven = gatedLauncher();
    const driver = createBrowserDriver(dir, driven.launch, async () => false, fakeSignIn().launch);
    const first = driver.navigate(botId, 'https://example.com/');
    await tick();
    driven.finishLaunch();
    await first;
    driven.slowLoads();
    const step = driver.navigate(botId, 'https://example.com/next');
    await tick();

    await driver.startSignIn(botId);
    driven.finishLoad();

    await expect(step).rejects.toThrow(signingInMessage);
    expect(driver.status(botId).phase).toBe('signing_in');
    expect(driver.status(botId).lastUrl).toBeNull();
  });

  it('lets a second press and Done wait for the sign-in still starting', async () => {
    const dir = await scratch();
    let started: () => void = () => undefined;
    const plain = fakeSignIn();
    const driver = createBrowserDriver(
      dir,
      createMemoryBrowserLauncher(),
      async () => false,
      async (p, u) => {
        await new Promise<void>((resolve) => {
          started = resolve;
        });
        return plain.launch(p, u);
      },
    );
    const first = driver.startSignIn(botId);
    await tick();
    const second = driver.startSignIn(botId);
    const done = driver.finishSignIn(botId);
    started();

    await Promise.all([first, second, done]);
    expect(plain.opened).toHaveLength(1);
    expect(plain.closes()).toBe(1);
    expect(driver.status(botId).phase).toBe('closed');
  });
});

describe('sign-in routes', () => {
  it('starts a sign-in, refuses a takeover meanwhile, and gives the profile back on Done', async () => {
    const plain = fakeSignIn();
    const { post, id } = await startGateway(plain.launch);

    expect((await post('sign-in', { url: 'ftp://example.com/' })).status).toBe(400);
    const started = await post('sign-in', { url: 'x.com' });
    expect(started.status).toBe(200);
    expect(await started.json()).toMatchObject({ phase: 'signing_in', lastUrl: null });
    expect(plain.opened.map((each) => each.url)).toEqual(['https://x.com/']);

    const open = await post('open');
    expect(open.status).toBe(409);
    expect(await open.json()).toMatchObject({ error: { code: 'browser_signing_in' } });
    const takeover = await post('takeover');
    expect(takeover.status).toBe(409);
    expect(await takeover.json()).toMatchObject({ error: { code: 'browser_signing_in' } });

    const done = await post('sign-in-done');
    expect(done.status).toBe(200);
    expect(await done.json()).toMatchObject({ botId: id, phase: 'closed' });
    const again = await post('sign-in-done');
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: { code: 'browser_not_signing_in' } });
  });

  it('refuses a page from another origin, and a loopback call to a name that is not the host', async () => {
    const plain = fakeSignIn();
    const { post, postAs } = await startGateway(plain.launch);

    const foreign = await post('sign-in', {}, { origin: 'https://evil.example' });
    expect(foreign.status).toBe(403);
    expect(await foreign.json()).toMatchObject({ error: { code: 'cross_origin_denied' } });
    expect(await postAs('evil.example', 'sign-in')).toBe(403);
    expect(plain.opened).toHaveLength(0);

    expect((await post('sign-in')).status).toBe(200);
    const foreignDone = await post('sign-in-done', {}, { origin: 'https://evil.example' });
    expect(foreignDone.status).toBe(403);
    expect(plain.closes()).toBe(0);
  });

  it('says why when the gateway cannot open a plain Chrome', async () => {
    const { post } = await startGateway();
    const response = await post('sign-in');
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: 'browser_sign_in_unsupported', message: signInUnavailableMessage },
    });
  });

  it('says the browser failed to open when Chrome does not start', async () => {
    const { post } = await startGateway(() =>
      Promise.reject(new Error('The browser failed to open: spawn ENOENT')),
    );
    const response = await post('sign-in');
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: { code: 'browser_failed' } });
  });
});

function countingLauncher(): {
  readonly launch: BrowserLauncher;
  readonly launches: () => number;
  readonly closes: () => number;
} {
  const memory = createMemoryBrowserLauncher();
  let launches = 0;
  let closes = 0;
  return {
    launches: () => launches,
    closes: () => closes,
    launch: async (profile) => {
      launches += 1;
      const page = await memory(profile);
      return {
        ...page,
        async close() {
          closes += 1;
        },
      };
    },
  };
}

describe('signing a golem in with a plain Chrome', () => {
  it("closes the driven browser and opens the golem's own profile at Google's sign-in", async () => {
    const dir = await scratch();
    const driven = countingLauncher();
    const plain = fakeSignIn();
    const driver = createBrowserDriver(dir, driven.launch, async () => false, plain.launch);
    await driver.navigate(botId, 'https://example.com/');

    await driver.startSignIn(botId);

    expect(driven.closes()).toBe(1);
    expect(plain.opened).toEqual([
      { profile: path.join(dir, botId), url: 'https://accounts.google.com/' },
    ]);
    expect(driver.status(botId).phase).toBe('signing_in');
  });

  it('opens the address the owner gave, with https when he typed none', async () => {
    const dir = await scratch();
    const plain = fakeSignIn();
    const driver = createBrowserDriver(
      dir,
      createMemoryBrowserLauncher(),
      async () => false,
      plain.launch,
    );

    await driver.startSignIn(botId, 'x.com/login');

    expect(plain.opened[0]?.url).toBe('https://x.com/login');
  });

  it('refuses a private address before anything closes', async () => {
    const dir = await scratch();
    const driven = countingLauncher();
    const plain = fakeSignIn();
    const driver = createBrowserDriver(
      dir,
      driven.launch,
      async (host) => host === 'intranet.local',
      plain.launch,
    );
    await driver.navigate(botId, 'https://example.com/');

    await expect(driver.startSignIn(botId, 'https://intranet.local/')).rejects.toThrow(
      'Local and private network addresses are blocked',
    );
    expect(driven.closes()).toBe(0);
    expect(plain.opened).toEqual([]);
    expect(driver.status(botId).phase).toBe('running');
  });

  it("refuses the golem's steps and the owner's opens while the profile is out", async () => {
    const dir = await scratch();
    const driven = countingLauncher();
    const driver = createBrowserDriver(dir, driven.launch, async () => false, fakeSignIn().launch);

    await driver.startSignIn(botId);

    await expect(driver.navigate(botId, 'https://example.com/')).rejects.toThrow(signingInMessage);
    await expect(driver.open(botId)).rejects.toThrow(signingInMessage);
    expect(() => driver.takeover(botId)).toThrow(signingInMessage);
    expect(driven.launches()).toBe(0);
    expect(driver.status(botId).phase).toBe('signing_in');
  });

  it('gives the profile back on Done, and the next step opens it in the driven browser', async () => {
    const dir = await scratch();
    const driven = countingLauncher();
    const plain = fakeSignIn();
    const driver = createBrowserDriver(dir, driven.launch, async () => false, plain.launch);
    await driver.startSignIn(botId);

    await driver.finishSignIn(botId);

    expect(plain.closes()).toBe(1);
    expect(driver.status(botId).phase).toBe('closed');
    await driver.navigate(botId, 'https://example.com/');
    expect(driven.launches()).toBe(1);
    expect(driver.status(botId).phase).toBe('running');
  });

  it('gives the profile back when the owner quits the plain Chrome himself', async () => {
    const dir = await scratch();
    const plain = fakeSignIn();
    const driver = createBrowserDriver(
      dir,
      createMemoryBrowserLauncher(),
      async () => false,
      plain.launch,
    );
    await driver.startSignIn(botId);

    plain.quit();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(driver.status(botId).phase).toBe('closed');
    await expect(driver.finishSignIn(botId)).rejects.toThrow('The browser is not signing in');
  });

  it('keeps the browser closed when the plain Chrome fails to start', async () => {
    const dir = await scratch();
    const driver = createBrowserDriver(
      dir,
      createMemoryBrowserLauncher(),
      async () => false,
      () => Promise.reject(new Error('Google Chrome is not installed')),
    );

    await expect(driver.startSignIn(botId)).rejects.toThrow('Google Chrome is not installed');
    expect(driver.status(botId).phase).toBe('closed');
    await expect(driver.navigate(botId, 'https://example.com/')).resolves.toBe(
      'https://example.com/',
    );
  });

  it('says why when the gateway has no plain Chrome to start', async () => {
    const dir = await scratch();
    const driver = createBrowserDriver(dir, createMemoryBrowserLauncher(), async () => false);

    await expect(driver.startSignIn(botId)).rejects.toThrow(signInUnavailableMessage);
    expect(driver.status(botId).phase).toBe('closed');
  });

  it('closes the plain Chrome with the gateway and with a deleted golem', async () => {
    const dir = await scratch();
    const plain = fakeSignIn();
    const driver = createBrowserDriver(
      dir,
      createMemoryBrowserLauncher(),
      async () => false,
      plain.launch,
    );
    const otherId = '11111111-2222-4333-8444-555555555555';
    await driver.startSignIn(botId);
    await driver.startSignIn(otherId);

    await driver.forget(otherId);
    expect(plain.closes()).toBe(1);
    await driver.close();
    expect(plain.closes()).toBe(2);
    expect(driver.status(botId).phase).toBe('closed');
  });
});
