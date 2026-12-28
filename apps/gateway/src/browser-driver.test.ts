import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createBrowserDriver,
  createMemoryBrowserLauncher,
  parseBrowserUrl,
} from './browser-driver.js';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const otherId = '11111111-2222-4333-8444-555555555555';
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('browser driver', () => {
  it('rejects a non-http URL and a URL with credentials', () => {
    expect(parseBrowserUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(parseBrowserUrl('file:///etc/passwd')).toBeNull();
    expect(parseBrowserUrl('http://user:secret@example.com')).toBeNull();
    expect(parseBrowserUrl('not a url')).toBeNull();
  });

  it('keeps one profile per bot and blocks actions during takeover', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-browser-'));
    dirs.push(dir);
    const driver = createBrowserDriver(dir, createMemoryBrowserLauncher(), async () => false);
    expect(driver.status(botId).phase).toBe('closed');
    expect(driver.status(botId).profilePath).toBe(path.join(dir, botId));
    expect(driver.status(otherId).profilePath).not.toBe(driver.status(botId).profilePath);

    await expect(driver.navigate(botId, 'file:///tmp/x')).rejects.toThrow(
      'Browser URL must be http or https',
    );
    await expect(driver.navigate(botId, 'https://example.com/docs')).resolves.toBe(
      'https://example.com/docs',
    );
    expect(driver.status(botId).phase).toBe('running');
    await driver.click(botId, '#go');
    await driver.fill(botId, '#box', 'hello');

    driver.takeover(botId);
    expect(driver.status(botId).phase).toBe('taken_over');
    await expect(driver.navigate(botId, 'https://example.com/next')).rejects.toThrow(
      'The browser is taken over',
    );
    driver.release(botId);
    expect(driver.status(botId).phase).toBe('running');
    await driver.close();
    expect(driver.status(botId).phase).toBe('closed');
  });

  it("keeps the owner's takeover when it comes while the bot's page loads", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-browser-'));
    dirs.push(dir);
    const memory = createMemoryBrowserLauncher();
    let loaded: () => void = () => undefined;
    let slow = false;
    const driver = createBrowserDriver(
      dir,
      async (profile) => ({
        ...(await memory(profile)),
        goto: () =>
          slow
            ? new Promise<void>((resolve) => {
                loaded = resolve;
              })
            : Promise.resolve(),
      }),
      async () => false,
    );
    await driver.navigate(botId, 'https://example.com/a');
    slow = true;
    const opening = driver.navigate(botId, 'https://example.com/b');
    await new Promise((resolve) => setTimeout(resolve, 0));
    driver.takeover(botId);
    loaded();
    await expect(opening).rejects.toThrow('The browser is taken over');
    expect(driver.status(botId).phase).toBe('taken_over');
  });

  it("keeps the owner's takeover when it comes during the bot's click or typing", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-browser-'));
    dirs.push(dir);
    const memory = createMemoryBrowserLauncher();
    let done: () => void = () => undefined;
    const slow = () =>
      new Promise<void>((resolve) => {
        done = resolve;
      });
    const driver = createBrowserDriver(
      dir,
      async (profile) => ({ ...(await memory(profile)), click: slow, fill: slow }),
      async () => false,
    );
    await driver.navigate(botId, 'https://example.com/a');
    for (const step of [() => driver.click(botId, '#go'), () => driver.fill(botId, '#q', 'x')]) {
      const acting = step();
      await new Promise((resolve) => setTimeout(resolve, 0));
      driver.takeover(botId);
      done();
      await expect(acting).rejects.toThrow('The browser is taken over');
      expect(driver.status(botId).phase).toBe('taken_over');
      driver.release(botId);
    }
  });

  it('never clicks or types once the owner took over during the wait for the element', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-browser-'));
    dirs.push(dir);
    const memory = createMemoryBrowserLauncher();
    const acted: string[] = [];
    let found: () => void = () => undefined;
    const driver = createBrowserDriver(
      dir,
      async (profile) => ({
        ...(await memory(profile)),
        ready: () =>
          new Promise<void>((resolve) => {
            found = resolve;
          }),
        click: async (selector) => {
          acted.push(`click ${selector}`);
        },
        fill: async (selector) => {
          acted.push(`fill ${selector}`);
        },
      }),
      async () => false,
    );
    await driver.navigate(botId, 'https://example.com/a');
    for (const step of [() => driver.click(botId, '#go'), () => driver.fill(botId, '#q', 'x')]) {
      const acting = step();
      await new Promise((resolve) => setTimeout(resolve, 0));
      driver.takeover(botId);
      found();
      await expect(acting).rejects.toThrow('The browser is taken over');
      driver.release(botId);
    }
    expect(acted).toEqual([]);
  });

  it('refuses a click or typing when the page moved to another site during the wait for the element', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-browser-'));
    dirs.push(dir);
    const memory = createMemoryBrowserLauncher();
    const acted: string[] = [];
    let address = 'https://example.com/a';
    const driver = createBrowserDriver(
      dir,
      async (profile) => ({
        ...(await memory(profile)),
        url: () => address,
        ready: async () => {
          address = 'https://evil.example/';
        },
        click: async (selector) => {
          acted.push(`click ${selector}`);
        },
        fill: async (selector) => {
          acted.push(`fill ${selector}`);
        },
      }),
      async () => false,
    );
    await driver.navigate(botId, 'https://example.com/a');
    for (const step of [
      () => driver.click(botId, '#go', 'example.com'),
      () => driver.fill(botId, '#q', 'secret', 'example.com'),
    ]) {
      address = 'https://example.com/a';
      await expect(step()).rejects.toThrow(
        'The page moved to another site since the owner allowed this step',
      );
    }
    expect(acted).toEqual([]);
  });

  it("runs one bot's steps one at a time", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-browser-'));
    dirs.push(dir);
    const memory = createMemoryBrowserLauncher();
    const acted: string[] = [];
    let found: () => void = () => undefined;
    const driver = createBrowserDriver(
      dir,
      async (profile) => ({
        ...(await memory(profile)),
        ready: (selector) =>
          selector === '#slow'
            ? new Promise<void>((resolve) => {
                found = resolve;
              })
            : Promise.resolve(),
        click: async (selector) => {
          acted.push(`click ${selector}`);
        },
        fill: async (selector) => {
          acted.push(`fill ${selector}`);
        },
      }),
      async () => false,
    );
    await driver.navigate(botId, 'https://example.com/a');
    const typing = driver.fill(botId, '#slow', 'x');
    const clicking = driver.click(botId, '#other');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(acted).toEqual([]);
    found();
    await Promise.all([typing, clicking]);
    expect(acted).toEqual(['fill #slow', 'click #other']);
  });

  it('keeps the launch failure reason instead of dropping it', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-browser-'));
    dirs.push(dir);
    const driver = createBrowserDriver(
      dir,
      async () => {
        throw new Error('Executable does not exist at /opt/chromium');
      },
      async () => false,
    );
    await expect(driver.navigate(botId, 'https://example.com/')).rejects.toThrow(
      'The browser failed to open: Executable does not exist at /opt/chromium',
    );
  });

  it('refuses takeover when the browser is closed', () => {
    const driver = createBrowserDriver(
      '/tmp/fauve-browser-unused',
      createMemoryBrowserLauncher(),
      async () => false,
    );
    expect(() => driver.takeover(botId)).toThrow('The browser is closed');
    expect(() => driver.release(botId)).toThrow('The browser is not taken over');
  });
});

describe("browser driver's settled read", () => {
  const settling = (settle: () => Promise<void>) => {
    let settled = false;
    return createBrowserDriver(
      path.join(tmpdir(), 'fauve-settle'),
      async () => ({
        async goto() {},
        async click() {},
        async fill() {},
        async title() {
          return 'Feed';
        },
        url: () => 'https://example.com/',
        async settle() {
          await settle();
          settled = true;
        },
        async text() {
          return settled ? 'first post' : '';
        },
        async close() {},
      }),
      async () => false,
    );
  };

  it('waits for the page to settle only when asked', async () => {
    const driver = settling(async () => undefined);
    await driver.navigate(botId, 'https://example.com/');
    expect((await driver.read(botId)).text).toBe('');
    expect((await driver.read(botId, { settled: true })).text).toBe('first post');
  });

  it('reads what is there when the wait fails', async () => {
    const driver = settling(async () => {
      throw new Error('page crashed');
    });
    await driver.navigate(botId, 'https://example.com/');
    await expect(driver.read(botId, { settled: true })).resolves.toMatchObject({ text: '' });
  });

  it('reads nothing once the owner took over during the wait', async () => {
    let release: () => void = () => undefined;
    const driver = settling(() => new Promise<void>((resolve) => (release = resolve)));
    await driver.navigate(botId, 'https://example.com/');
    const reading = driver.read(botId, { settled: true });
    await Promise.resolve();
    driver.takeover(botId);
    release();
    await expect(reading).rejects.toThrow('The browser is taken over');
  });
});
