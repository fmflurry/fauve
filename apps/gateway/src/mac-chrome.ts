import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { BrowserContext } from 'patchright';

const run = promisify(execFile);

// A golem owns one browser process. Looking up Chrome by name could target the owner's browser.
export function chromeAppScript(pid: number): string {
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    throw new Error('Invalid Chrome process id');
  }
  return [
    "ObjC.import('AppKit');",
    `const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${String(pid)});`,
    "const id = app.isNil() ? '' : ObjC.unwrap(app.bundleIdentifier);",
    "const isChrome = ['com.google.Chrome', 'org.chromium.Chromium', 'com.google.chrome.for.testing'].includes(id);",
  ].join(' ');
}

export async function browserProcessId(context: BrowserContext): Promise<number> {
  const browser = context.browser();
  if (browser === null) {
    throw new Error('The browser is no longer available');
  }
  const session = await browser.newBrowserCDPSession();
  try {
    const { processInfo } = await session.send('SystemInfo.getProcessInfo');
    const main = processInfo.find((entry) => entry.type === 'browser');
    if (main === undefined) {
      throw new Error('Chrome did not report its browser process');
    }
    return main.id;
  } finally {
    await session.detach().catch(() => undefined);
  }
}

export async function hideMacChrome(context: BrowserContext): Promise<void> {
  const pid = await browserProcessId(context);
  // AppKit can return false from hide before the application finishes hiding.
  const script = [
    chromeAppScript(pid),
    'if (isChrome && !app.isHidden) {',
    '  app.hide;',
    '  for (let i = 0; i < 10 && !app.isHidden; i++) {',
    '    $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.025));',
    '  }',
    '}',
    'isChrome && app.isHidden;',
  ].join(' ');
  const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], {
    timeout: 2_000,
  });
  if (stdout.trim() !== 'true') {
    throw new Error('macOS could not hide the bot browser');
  }
}
