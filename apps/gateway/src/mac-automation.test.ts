import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  appleAppsServer,
  automationScript,
  macAutomationApps,
  oneAtATime,
  requestMacAutomation,
} from './mac-automation.js';

describe('appleAppsServer', () => {
  it('runs the locked mcp-icloud install with this node, never npx', () => {
    const server = appleAppsServer();
    expect(server).toMatchObject({
      name: 'apple-apps',
      command: process.execPath,
      askEachTool: true,
    });
    const entry = 'args' in server ? server.args[0] : undefined;
    expect(entry).toMatch(/mcp-icloud@2\.1\.3\/node_modules\/mcp-icloud\/index\.js$/);
    expect(existsSync(entry ?? '')).toBe(true);
  });

  it('turns an HTML mail into text with the parser the lockfile gives mcp-icloud', async () => {
    const fromIcloud = createRequire(createRequire(import.meta.url).resolve('mcp-icloud/index.js'));
    const { simpleParser } = fromIcloud('mailparser') as {
      simpleParser(mail: string): Promise<{ text?: string }>;
    };
    const mail = await simpleParser(
      [
        'From: a@example.com',
        'MIME-Version: 1.0',
        'Content-Type: text/html; charset=utf-8',
        '',
        '<style>p { color: red }</style><h1>Trip</h1>',
        '<p>Fish &amp; chips, 3&nbsp;&euro;<br><a href="https://example.com/?a=1&amp;b=2">Menu</a></p>',
        '<ul><li>one<li>two</ul>',
      ].join('\r\n'),
    );
    expect(mail.text).toBe(
      'TRIP\n\nFish & chips, 3\u00a0€\nMenu [https://example.com/?a=1&b=2]\n\n * one\n * two',
    );
  });
});

describe('oneAtATime', () => {
  it('gives a request made while one runs the same answer, then runs again', async () => {
    let runs = 0;
    let finish = (): void => undefined;
    const ask = oneAtATime(
      () =>
        new Promise<number>((resolve) => {
          runs += 1;
          finish = () => resolve(runs);
        }),
    );
    const first = ask();
    const second = ask();
    finish();
    expect(await first).toBe(1);
    expect(await second).toBe(1);
    const third = ask();
    finish();
    expect(await third).toBe(2);
  });
});

describe('requestMacAutomation', () => {
  it('asks each app in turn and reads a refusal from -1743', async () => {
    const scripts: string[] = [];
    const access = await requestMacAutomation(async (script) => {
      scripts.push(script);
      if (script.includes('com.apple.MobileSMS')) {
        return 'execution error: Not authorized to send Apple events to Messages. (-1743)';
      }
      return script.includes('com.apple.Safari') ? 'timed out' : null;
    });
    expect(scripts).toEqual(macAutomationApps.map((entry) => automationScript(entry.bundleId)));
    expect(access.apps.find((entry) => entry.app === 'Calendar')?.access).toBe('granted');
    expect(access.apps.find((entry) => entry.app === 'Messages')?.access).toBe('denied');
    expect(access.apps.find((entry) => entry.app === 'Safari')?.access).toBe('failed');
  });

  it('quits only an app the request opened', () => {
    const script = automationScript('com.apple.Notes');
    expect(script).toContain('set wasRunning to application id "com.apple.Notes" is running');
    expect(script).toMatch(/if not wasRunning then[\s\S]*quit/);
  });
});
