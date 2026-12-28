import { createServer, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'patchright';
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  launchPlainChrome,
  plainChromeArgs,
  plainChromeCandidates,
  quitScript,
} from './plain-chrome.js';
import { launchChromiumPage } from './playwright-page.js';

describe('the plain Chrome of a sign-in', () => {
  it('starts with no switch that drives it, behind the private proxy', () => {
    const args = plainChromeArgs('/profiles/bot', 'http://127.0.0.1:4000', 'https://x.com/');
    expect(args).toContain('--user-data-dir=/profiles/bot');
    expect(args).toContain('--proxy-server=http://127.0.0.1:4000');
    expect(args).toContain('--proxy-bypass-list=<-loopback>');
    expect(args.slice(-2)).toEqual(['--', 'https://x.com/']);
    expect(args).toContain('--disable-sync');
    expect(args).toContain('--deny-permission-prompts');
    for (const arg of args.filter((each) => each !== '--disable-sync')) {
      expect(arg).not.toMatch(
        /remote-debugging|enable-automation|user-agent|mock-keychain|password-store/,
      );
    }
  });

  it('tries the installed Chrome before the Chromium the gateway installed', () => {
    expect(plainChromeCandidates('darwin', '/Users/me', () => '/cache/chromium')).toEqual([
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Users/me/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/cache/chromium',
    ]);
    expect(
      plainChromeCandidates('linux', '/home/me', () => {
        throw new Error('not installed');
      }),
    ).toEqual(['/opt/google/chrome/chrome']);
  });

  it.skipIf(process.platform !== 'darwin')(
    'sends its quit to a Chrome at that pid, and to no other app',
    () => {
      const run = (pid: number): string =>
        execFileSync('osascript', ['-l', 'JavaScript', '-e', quitScript(pid)])
          .toString()
          .trim();
      expect(run(process.pid)).toBe('skip');
      expect(run(999_999)).toBe('skip');
    },
  );

  it('says so when no Chrome is installed', async () => {
    await expect(
      launchPlainChrome('/tmp/none', 'https://x.com/', { executables: ['/no/such/chrome'] }),
    ).rejects.toThrow('Google Chrome is not installed');
  });

  it("hands the cookie it got to the golem's driven browser", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-plain-chrome-'));
    const site = await cookieSite();
    try {
      // Reopen the test profile with the same browser build, independent of
      // the Chrome version preinstalled on a hosted runner.
      const plain = await launchPlainChrome(dir, `${site.url}login`, {
        executables: [chromium.executablePath()],
        allowPrivate: true,
        // Chromium does not start as root, as in a container, while its sandbox is on.
        extraArgs: ['--headless=new', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])],
      });
      try {
        await expect.poll(() => site.logins, { timeout: 15_000 }).toBe(1);
        // Let Chrome close its last tab and flush the profile. Sending SIGTERM
        // during the last image request can discard the pending cookie write.
        await Promise.race([plain.closed, delay(20_000, undefined, { ref: false })]);
      } finally {
        await plain.close();
      }

      const driven = await launchChromiumPage(dir, { allowPrivate: true, channels: ['chromium'] });
      try {
        await driven.goto(`${site.url}whoami`);
        expect(await driven.text()).toContain('session=signed-in');
      } finally {
        await driven.close();
      }
    } finally {
      await site.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

async function cookieSite(): Promise<{
  readonly url: string;
  readonly logins: number;
  close(): Promise<void>;
}> {
  let logins = 0;
  const server: Server = createServer((req, res) => {
    if (req.url === '/login') {
      res.writeHead(200, {
        'content-type': 'text/html',
        'set-cookie': 'session=signed-in; Max-Age=3600; Path=/',
      });
      res.end('<body onload="window.close()"><p>signed in</p><img src="/signed-in"></body>');
      return;
    }
    // Counted when the cookie comes back: at /login the browser does not have it yet.
    if (req.url === '/signed-in' && req.headers.cookie === 'session=signed-in') {
      logins += 1;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<p>${req.headers.cookie ?? 'no cookie'}</p>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = address !== null && typeof address !== 'string' ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}/`,
    get logins() {
      return logins;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
