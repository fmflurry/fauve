import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { appleAppsServerName, type MacAutomationAccess, type McpServer } from '@fauve/shared';

export function appleAppsServer(): McpServer {
  return {
    name: appleAppsServerName,
    command: process.execPath,
    args: [createRequire(import.meta.url).resolve('mcp-icloud/index.js')],
    askEachTool: true,
  };
}

export const macAutomationApps = [
  { app: 'Mail', bundleId: 'com.apple.mail' },
  { app: 'Calendar', bundleId: 'com.apple.iCal' },
  { app: 'Contacts', bundleId: 'com.apple.AddressBook' },
  { app: 'Reminders', bundleId: 'com.apple.reminders' },
  { app: 'Notes', bundleId: 'com.apple.Notes' },
  { app: 'Messages', bundleId: 'com.apple.MobileSMS' },
  { app: 'Safari', bundleId: 'com.apple.Safari' },
] as const;

export type RunScript = (script: string) => Promise<string | null>;

export function automationScript(bundleId: string): string {
  const app = `application id "${bundleId}"`;
  const quit = [
    'if not wasRunning then',
    '  try',
    `    tell ${app} to quit`,
    '  end try',
    'end if',
  ];
  return [
    `set wasRunning to ${app} is running`,
    'try',
    `  tell ${app} to count windows`,
    'on error errText number errNum',
    ...quit.map((line) => `  ${line}`),
    '  error errText number errNum',
    'end try',
    ...quit,
  ].join('\n');
}

export function oneAtATime<T>(run: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => {
    pending ??= run().finally(() => {
      pending = null;
    });
    return pending;
  };
}

export async function requestMacAutomation(
  run: RunScript = runOsascript,
): Promise<MacAutomationAccess> {
  const apps: MacAutomationAccess['apps'][number][] = [];
  for (const { app, bundleId } of macAutomationApps) {
    const error = await run(automationScript(bundleId));
    const access = error === null ? 'granted' : error.includes('-1743') ? 'denied' : 'failed';
    apps.push({ app, access });
  }
  return { apps };
}

function runOsascript(script: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('osascript', ['-e', script], { timeout: 120_000 }, (error, _stdout, stderr) => {
      resolve(error === null ? null : `${stderr}${error.message}`);
    });
  });
}
