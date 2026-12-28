import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  createBrowserDriver,
  createMemoryBrowserLauncher,
  type BrowserDriver,
} from './browser-driver.js';
import { createMemoryComputerDriver, type ComputerDriver, type PointerAction } from './computer.js';
import {
  isDeviceBrowserAction,
  isPointerAction,
  parseDoCommand,
  type DoCommand,
} from './do-command.js';
import { writeSandboxFile } from './sandbox.js';

export async function performLocalCommand(input: {
  root: string;
  deviceId: string;
  botId: string;
  content: string;
  computer?: ComputerDriver;
  browser?: BrowserDriver;
}): Promise<{ result: string; screenshot: Buffer | null }> {
  const computer = input.computer ?? createMemoryComputerDriver();
  const browser =
    input.browser ??
    createBrowserDriver(path.join(input.root, 'profiles'), createMemoryBrowserLauncher());
  const command = parseDoCommand(input.content);
  if (command.kind === 'write_file') {
    const wrote = writeSandboxFile(input.root, input.deviceId, command.path, command.text);
    return {
      result: wrote.ok ? `Wrote ${command.path} on this device.` : wrote.message,
      screenshot: null,
    };
  }
  if (command.kind === 'plain') {
    const note = path.join(input.root, input.deviceId, 'local.txt');
    mkdirSync(path.dirname(note), { recursive: true });
    writeFileSync(note, input.content, 'utf8');
    return { result: `Ran locally: ${input.content}`, screenshot: null };
  }
  if (command.kind === 'invalid') {
    return { result: command.message, screenshot: null };
  }
  if (isPointerAction(command.kind)) {
    return runPointer(computer, command);
  }
  if (isDeviceBrowserAction(command.kind)) {
    return runDeviceBrowser(computer, browser, input.botId, command);
  }
  return { result: `Ran locally: ${command.argsSummary}`, screenshot: null };
}

export async function runDeviceNodeOnce(options: {
  baseUrl: string;
  token: string;
  deviceId: string;
  root: string;
  fetchImpl?: typeof fetch;
  computer?: ComputerDriver;
  browser?: BrowserDriver;
}): Promise<number> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = options.baseUrl.replace(/\/+$/, '');
  const headers = {
    authorization: `Bearer ${options.token}`,
    'content-type': 'application/json',
  };
  const beat = await fetchImpl(`${base}/v1/devices/${options.deviceId}/heartbeat`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  if (!beat.ok) {
    throw new Error('Device heartbeat failed');
  }
  const listed = await fetchImpl(`${base}/v1/devices/${options.deviceId}/commands`, { headers });
  if (!listed.ok) {
    throw new Error('Device commands failed');
  }
  const payload: unknown = await listed.json();
  if (!isRecord(payload) || !Array.isArray(payload['commands'])) {
    throw new Error('Device commands failed');
  }
  let ran = 0;
  for (const item of payload['commands']) {
    const command = readCommand(item);
    const outcome = await performLocalCommand({
      root: options.root,
      deviceId: options.deviceId,
      botId: command.botId,
      content: command.content,
      computer: options.computer,
      browser: options.browser,
    });
    const body: { result: string; screenshotPng?: string } = { result: outcome.result };
    if (outcome.screenshot) {
      body.screenshotPng = outcome.screenshot.toString('base64');
    }
    const done = await fetchImpl(`${base}/v1/devices/${options.deviceId}/commands/${command.id}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    if (!done.ok) {
      throw new Error('Device command failed');
    }
    ran += 1;
  }
  return ran;
}

async function runPointer(
  computer: ComputerDriver,
  command: Exclude<DoCommand, { kind: 'plain' | 'invalid' }>,
): Promise<{ result: string; screenshot: Buffer | null }> {
  const action = pointerAction(command);
  if (!action) {
    return { result: 'Computer use runs on the device node', screenshot: null };
  }
  try {
    const screenshot = await computer.perform(action);
    return { result: pointerResult(command), screenshot };
  } catch (error) {
    return { result: errorMessage(error), screenshot: await capture(computer) };
  }
}

async function runDeviceBrowser(
  computer: ComputerDriver,
  browser: BrowserDriver,
  botId: string,
  command: Exclude<DoCommand, { kind: 'plain' | 'invalid' }>,
): Promise<{ result: string; screenshot: Buffer | null }> {
  if (botId.length === 0) {
    return { result: 'This device is not registered', screenshot: null };
  }
  let result: string;
  try {
    if (command.kind === 'browser_navigate') {
      const url = await browser.navigate(botId, command.url);
      result = `Opened ${url} on this device.`;
    } else if (command.kind === 'browser_click') {
      await browser.click(botId, command.selector);
      result = `Clicked ${command.selector} on this device.`;
    } else if (command.kind === 'browser_type') {
      await browser.fill(botId, command.selector, command.text);
      result = `Typed into ${command.selector} on this device.`;
    } else {
      result = 'Computer use runs on the device node';
    }
  } catch (error) {
    result = errorMessage(error);
  }
  return { result, screenshot: await capture(computer) };
}

async function capture(computer: ComputerDriver): Promise<Buffer | null> {
  try {
    return await computer.perform({ kind: 'screenshot' });
  } catch {
    return null;
  }
}

function pointerAction(
  command: Exclude<DoCommand, { kind: 'plain' | 'invalid' }>,
): PointerAction | null {
  if (command.kind === 'screenshot') {
    return { kind: 'screenshot' };
  }
  if (command.kind === 'mouse_move') {
    return { kind: 'mouse_move', x: command.x, y: command.y };
  }
  if (command.kind === 'mouse_click') {
    return { kind: 'mouse_click', x: command.x, y: command.y, button: command.button };
  }
  if (command.kind === 'key_press') {
    return { kind: 'key_press', key: command.key };
  }
  if (command.kind === 'key_type') {
    return { kind: 'key_type', text: command.text };
  }
  return null;
}

function pointerResult(command: Exclude<DoCommand, { kind: 'plain' | 'invalid' }>): string {
  if (command.kind === 'screenshot') {
    return 'Screenshot captured.';
  }
  if (command.kind === 'mouse_move') {
    return `Moved the pointer to ${command.x},${command.y}.`;
  }
  if (command.kind === 'mouse_click') {
    return `Clicked ${command.button} at ${command.x},${command.y}.`;
  }
  if (command.kind === 'key_press') {
    return `Pressed ${command.key}.`;
  }
  if (command.kind === 'key_type') {
    return `Typed ${command.text.length} characters.`;
  }
  return 'Computer use runs on the device node';
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.length > 0
    ? error.message
    : 'The computer driver is unavailable';
}

function readCommand(value: unknown): { id: string; content: string; botId: string } {
  if (!isRecord(value) || typeof value['id'] !== 'string' || typeof value['content'] !== 'string') {
    throw new Error('Device commands failed');
  }
  return {
    id: value['id'],
    content: value['content'],
    botId: typeof value['botId'] === 'string' ? value['botId'] : '',
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
