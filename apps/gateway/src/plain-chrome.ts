import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { chromium } from 'patchright';
import type { SignInWindow } from './browser-driver.js';
import { chromeAppScript } from './mac-chrome.js';
import { startPrivateProxy } from './private-proxy.js';

export type PlainChromeOptions = {
  readonly allowPrivate?: boolean;
  readonly executables?: readonly string[];
  readonly extraArgs?: readonly string[];
};

const exitGraceMs = 10_000;

export function plainChromeCandidates(
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
  bundled: () => string = () => chromium.executablePath(),
): string[] {
  const chrome =
    platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          path.join(home, 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
        ]
      : platform === 'linux'
        ? ['/opt/google/chrome/chrome']
        : [];
  let chromiumPath: string[] = [];
  try {
    chromiumPath = [bundled()];
  } catch {
    // No bundled Chromium: only an installed Chrome can sign in.
  }
  return [...chrome, ...chromiumPath];
}

export function plainChromeArgs(profilePath: string, proxyUrl: string, url: string): string[] {
  return [
    `--user-data-dir=${profilePath}`,
    `--proxy-server=${proxyUrl}`,
    '--proxy-bypass-list=<-loopback>',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--disable-sync',
    '--deny-permission-prompts',
    '--no-first-run',
    '--no-default-browser-check',
    '--',
    url,
  ];
}

export async function launchPlainChrome(
  profilePath: string,
  url: string,
  options: PlainChromeOptions = {},
): Promise<SignInWindow> {
  const executable = (options.executables ?? plainChromeCandidates()).find((candidate) =>
    existsSync(candidate),
  );
  if (executable === undefined) {
    throw new Error(
      'The browser failed to open: Google Chrome is not installed on the gateway host, and no Chromium was installed for it',
    );
  }
  const proxy = await startPrivateProxy(
    options.allowPrivate === true ? { isPrivate: () => false } : {},
  );
  let child: ChildProcess;
  try {
    child = spawn(
      executable,
      [...(options.extraArgs ?? []), ...plainChromeArgs(profilePath, proxy.url, url)],
      { stdio: 'ignore' },
    );
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
  } catch (error) {
    await proxy.close();
    process.stderr.write(
      `fauve: the sign-in browser did not start: ${error instanceof Error ? error.message : 'unknown'}\n`,
    );
    throw new Error('The browser failed to open: Chrome did not start', { cause: error });
  }
  let exited = false;
  const closed = new Promise<void>((resolve) => {
    child.once('exit', () => {
      exited = true;
      resolve();
    });
  }).then(() => proxy.close());
  return {
    closed,
    async close() {
      if (!exited) {
        quit(child, () => exited);
        const timer = setTimeout(() => child.kill('SIGKILL'), exitGraceMs);
        try {
          await closed;
        } finally {
          clearTimeout(timer);
        }
      }
      await closed;
    },
  };
}

function quit(child: ChildProcess, exited: () => boolean): void {
  const pid = child.pid;
  if (process.platform !== 'darwin' || pid === undefined) {
    child.kill('SIGTERM');
    return;
  }
  execFile('osascript', ['-l', 'JavaScript', '-e', quitScript(pid)], (error, stdout) => {
    if (!exited() && (error !== null || String(stdout).trim() !== 'quit')) {
      child.kill('SIGTERM');
    }
  });
}

export function quitScript(pid: number): string {
  return `${chromeAppScript(pid)} isChrome && app.terminate ? 'quit' : 'skip';`;
}
