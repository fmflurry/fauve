import { runHostCommand, type HostExec } from './host-command.js';
export {
  runHostCommand,
  macComputerName,
  type HostExec,
  type HostExecResult,
} from './host-command.js';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  computerScreenshotMaxWidth,
  type ComputerAction,
  type ComputerCommand,
  type ComputerRegistration,
} from '@fauve/shared';
import { maxScreenshotBytes } from './computer.js';
import type { ComputerAnswer, ComputerHub } from './computers.js';
import { computerTiming } from './computer-timing.js';
import { hostDeviceId } from './store.js';

export type HostStatus = {
  readonly screenRecording: boolean;
  readonly accessibility: boolean;
  readonly screen: { readonly width: number; readonly height: number } | null;
};

export type HostComputerDriver = {
  status(): Promise<HostStatus>;
  perform(
    action: ComputerAction,
    capture?: ComputerCommand['capture'],
    pending?: () => boolean,
    expectedScreen?: ComputerCommand['expectedScreen'],
    sequence?: ComputerCommand['sequence'],
  ): Promise<Buffer | null>;
  close?(): void;
};

export type HostInputStep =
  | {
      readonly e: 'mouse';
      readonly type: number;
      readonly x: number;
      readonly y: number;
      readonly button: number;
      readonly clicks: number;
    }
  | { readonly e: 'key'; readonly code: number; readonly flags: number }
  | { readonly e: 'text'; readonly text: string }
  | { readonly e: 'scroll'; readonly dx: number; readonly dy: number }
  | { readonly e: 'keyup'; readonly code: number }
  | { readonly e: 'mouseup'; readonly type: number; readonly button: number };

const mouseMoved = 5;
const leftDown = 1;
const leftUp = 2;
const rightDown = 3;
const rightUp = 4;
const returnKey = 36;
const tabKey = 48;
const textChunkUnits = 16;

const modifierFlags = {
  shift: 0x0002_0000,
  ctrl: 0x0004_0000,
  alt: 0x0008_0000,
  cmd: 0x0010_0000,
} as const;

const namedKeyCodes: Readonly<Record<string, number>> = {
  Return: 36,
  Tab: 48,
  space: 49,
  BackSpace: 51,
  Escape: 53,
  Delete: 117,
  Home: 115,
  PageUp: 116,
  End: 119,
  PageDown: 121,
  Left: 123,
  Right: 124,
  Down: 125,
  Up: 126,
};

const modifierKeyCodes = [55, 54, 56, 60, 58, 61, 59, 62] as const;

const characterKeyCodes: Readonly<Record<string, number>> = {
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14, r: 15,
  y: 16, t: 17, '1': 18, '2': 19, '3': 20, '4': 21, '6': 22, '5': 23, '=': 24, '9': 25, '7': 26,
  '-': 27, '8': 28, '0': 29, ']': 30, o: 31, u: 32, '[': 33, i: 34, p: 35, l: 37, j: 38, "'": 39,
  k: 40, ';': 41, '\\': 42, ',': 43, '/': 44, n: 45, m: 46, '.': 47, '`': 50,
}; // prettier-ignore

function screenshotWidth(pointsWidth: number): number {
  return Math.max(1, Math.round(Math.min(pointsWidth, computerScreenshotMaxWidth)));
}

function screenPoint(
  x: number,
  y: number,
  points: { readonly width: number; readonly height: number } | null,
): { x: number; y: number } {
  // The live helper scales video pixels to display points itself.
  if (!points) return { x, y };
  const scale = points.width / screenshotWidth(points.width);
  const clamp = (value: number, size: number): number =>
    Math.min(Math.max(value * scale, 0), Math.max(size - 1, 0));
  return { x: clamp(x, points.width), y: clamp(y, points.height) };
}

function textChunks(text: string, max: number): string[] {
  const chunks: string[] = [];
  let current = '';
  for (const character of text) {
    if (current.length + character.length > max && current.length > 0) {
      chunks.push(current);
      current = '';
    }
    current += character;
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

function mouse(type: number, at: { x: number; y: number }, button: number, clicks: number) {
  return { e: 'mouse', type, x: at.x, y: at.y, button, clicks } as const;
}

export function planHostInput(
  action: ComputerAction,
  points: { readonly width: number; readonly height: number } | null,
): HostInputStep[] {
  switch (action.kind) {
    case 'screenshot':
      return [];
    case 'move':
      return [mouse(mouseMoved, screenPoint(action.x, action.y, points), 0, 0)];
    case 'click': {
      const at = screenPoint(action.x, action.y, points);
      const [down, up, button] =
        action.button === 'right' ? [rightDown, rightUp, 1] : [leftDown, leftUp, 0];
      const steps: HostInputStep[] = [mouse(mouseMoved, at, 0, 0)];
      for (let click = 1; click <= (action.double ? 2 : 1); click += 1) {
        steps.push(mouse(down, at, button, click), mouse(up, at, button, click));
      }
      return steps;
    }
    case 'type': {
      const steps: HostInputStep[] = [];
      for (const part of action.text.split(/([\n\t])/)) {
        if (part === '\n' || part === '\t') {
          steps.push({ e: 'key', code: part === '\n' ? returnKey : tabKey, flags: 0 });
        } else {
          steps.push(
            ...textChunks(part, textChunkUnits).map((text) => ({ e: 'text', text }) as const),
          );
        }
      }
      return steps;
    }
    case 'key': {
      const code = namedKeyCodes[action.key] ?? characterKeyCodes[action.key];
      if (code === undefined) {
        throw new Error('Unknown key');
      }
      const flags = action.modifiers.reduce((all, modifier) => all | modifierFlags[modifier], 0);
      return [{ e: 'key', code, flags }];
    }
    case 'scroll':
      return [
        mouse(mouseMoved, screenPoint(action.x, action.y, points), 0, 0),
        { e: 'scroll', dx: -action.dx, dy: -action.dy },
      ];
    case 'release':
      return [
        ...modifierKeyCodes.map((code) => ({ e: 'keyup', code }) as const),
        { e: 'mouseup', type: leftUp, button: 0 },
        { e: 'mouseup', type: rightUp, button: 1 },
      ];
  }
}

export function hostRegistration(computerName: string, status: HostStatus): ComputerRegistration {
  const suffix = ' (server)';
  const cleaned = computerName.replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}]/gu, '').trim();
  const base = Array.from(cleaned)
    .slice(0, 60 - suffix.length)
    .join('')
    .trim();
  return {
    name: base.length > 0 ? `${base}${suffix}` : 'Server',
    platform: 'darwin',
    supported: true,
    enabled: true,
    permissions: { screenRecording: status.screenRecording, accessibility: status.accessibility },
    screen: status.screen,
  };
}

export const hostComputerScript = `
ObjC.import('CoreGraphics');
ObjC.import('ApplicationServices');
ObjC.bindFunction('CGPreflightScreenCaptureAccess', ['bool', []]);
ObjC.bindFunction('CGRequestScreenCaptureAccess', ['bool', []]);
ObjC.bindFunction('CGEventKeyboardSetUnicodeString', ['void', ['void*', 'unsigned long', 'void*']]);
ObjC.bindFunction('CGEventKeyboardGetUnicodeString', ['void', ['void*', 'unsigned long', 'void*', 'void*']]);
function readSteps() {
  var data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  return JSON.parse($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js);
}
function made(events) {
  return events.filter(function (event) {
    return Boolean(event);
  });
}
// The text a key event carries, as the receiving app reads it.
function carried(event) {
  var units = $.NSMutableData.dataWithLength(2 * 32);
  var count = $.NSMutableData.dataWithLength(8);
  $.CGEventKeyboardGetUnicodeString(event, 32, count.mutableBytes, units.mutableBytes);
  var text = $.NSString.alloc.initWithDataEncoding(units, $.NSUTF16LittleEndianStringEncoding).js;
  return text.replace(/\\u0000+$/, '');
}
function build(step) {
  if (step.e === 'mouse') {
    var event = $.CGEventCreateMouseEvent($(), step.type, $.CGPointMake(step.x, step.y), step.button);
    if (event) {
      $.CGEventSetFlags(event, 0);
      if (step.clicks > 0) $.CGEventSetIntegerValueField(event, 1, step.clicks);
    }
    return { events: made([event]), pause: 0.03 };
  }
  if (step.e === 'key') {
    return {
      events: made([true, false].map(function (down) {
        var key = $.CGEventCreateKeyboardEvent($(), step.code, down);
        if (key) {
          $.CGEventSetFlags(key, down ? step.flags : 0);
        }
        return key;
      })),
      pause: 0.03
    };
  }
  if (step.e === 'text') {
    var text = $.NSString.alloc.initWithString(step.text);
    var units = text.dataUsingEncoding($.NSUTF16LittleEndianStringEncoding);
    return {
      events: made([true, false].map(function (down) {
        var key = $.CGEventCreateKeyboardEvent($(), 0, down);
        if (key) {
          $.CGEventKeyboardSetUnicodeString(key, text.length, units.bytes);
        }
        return key;
      })),
      pause: 0.02
    };
  }
  if (step.e === 'keyup') {
    return { events: made([$.CGEventCreateKeyboardEvent($(), step.code, false)]), pause: 0 };
  }
  if (step.e === 'mouseup') {
    var at = $.CGEventGetLocation($.CGEventCreate($()));
    return { events: made([$.CGEventCreateMouseEvent($(), step.type, at, step.button)]), pause: 0 };
  }
  if (step.e === 'scroll') {
    return { events: made([$.CGEventCreateScrollWheelEvent2($(), 1, 2, step.dy, step.dx, 0)]), pause: 0 };
  }
  throw new Error('Unknown step');
}
function run(argv) {
  var mode = argv[0];
  if (mode === 'status') {
    var bounds = $.CGDisplayBounds($.CGMainDisplayID());
    return JSON.stringify({
      screenRecording: $.CGPreflightScreenCaptureAccess(),
      accessibility: $.AXIsProcessTrusted(),
      width: bounds.size.width,
      height: bounds.size.height
    });
  }
  if (mode === 'ask-screen-recording') {
    return String($.CGRequestScreenCaptureAccess());
  }
  if (mode === 'ask-accessibility') {
    var options = $.NSDictionary.dictionaryWithObjectForKey($.NSNumber.numberWithBool(true), $('AXTrustedCheckOptionPrompt'));
    return String($.AXIsProcessTrustedWithOptions(options));
  }
  if (mode === 'check') {
    // Each event's type, click count, scroll lines, flags, and a key event's text, read back;
    // nothing is posted.
    return JSON.stringify(readSteps().map(function (step) {
      return build(step).events.map(function (event) {
        var type = $.CGEventGetType(event);
        var text = type === 10 || type === 11 ? carried(event) : '';
        return [type, Number($.CGEventGetIntegerValueField(event, 1)), Number($.CGEventGetIntegerValueField(event, 11)), Number($.CGEventGetFlags(event)), text];
      });
    }));
  }
  if (mode !== 'input') {
    throw new Error('Unknown mode');
  }
  readSteps().map(function (step) {
    var built = build(step);
    if (built.events.length !== (step.e === 'key' || step.e === 'text' ? 2 : 1)) {
      throw new Error('Could not construct input');
    }
    return built;
  }).forEach(function (built) {
    built.events.forEach(function (event) {
      $.CGEventPost(0, event);
    });
    if (built.pause > 0) {
      delay(built.pause);
    }
  });
  return 'ok';
}
`;

const osascript = '/usr/bin/osascript';
const panes = {
  screenRecording: 'Privacy_ScreenCapture',
  accessibility: 'Privacy_Accessibility',
} as const;

export class HostComputerError extends Error {}

export function createMacHostDriver(
  options: { exec?: HostExec; settleMs?: number } = {},
): HostComputerDriver {
  const exec = options.exec ?? runHostCommand;
  const settleMs = options.settleMs ?? 400;
  const asked = new Set<keyof typeof panes>();
  let paneOpened = false;

  const script = (mode: string, stdin?: string) =>
    exec(osascript, ['-l', 'JavaScript', '-e', hostComputerScript, mode], stdin);

  const readStatus = async (): Promise<
    HostStatus & { points: { width: number; height: number } | null }
  > => {
    const result = await script('status');
    const parsed: unknown = result.code === 0 ? JSON.parse(result.stdout) : null;
    const value = (parsed ?? {}) as Record<string, unknown>;
    const width = Number(value.width);
    const height = Number(value.height);
    const points = width > 0 && height > 0 ? { width, height } : null;
    const shot = points === null ? 0 : screenshotWidth(points.width);
    return {
      screenRecording: value.screenRecording === true,
      accessibility: value.accessibility === true,
      screen:
        points === null
          ? null
          : { width: shot, height: Math.round((points.height * shot) / points.width) },
      points,
    };
  };

  const ask = async (kind: keyof typeof panes): Promise<boolean> => {
    if (asked.has(kind)) {
      return false;
    }
    asked.add(kind);
    const mode = kind === 'screenRecording' ? 'ask-screen-recording' : 'ask-accessibility';
    const answer = await script(mode);
    if (answer.stdout.trim() !== 'true' && !paneOpened) {
      paneOpened = true;
      await exec('/usr/bin/open', [
        `x-apple.systempreferences:com.apple.preference.security?${panes[kind]}`,
      ]);
    }
    return true;
  };

  const screenshot = async (pointsWidth: number): Promise<Buffer> => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-host-shot-'));
    const file = path.join(dir, 'screen.png');
    try {
      const shot = await exec('/usr/sbin/screencapture', ['-x', '-m', '-t', 'png', file]);
      if (shot.code !== 0) {
        throw new HostComputerError('Could not take a screenshot on the server.');
      }
      const width = String(screenshotWidth(pointsWidth));
      const scaled = await exec('/usr/bin/sips', ['--resampleWidth', width, file, '--out', file]);
      if (scaled.code !== 0) {
        throw new HostComputerError('Could not scale the screenshot on the server.');
      }
      return await readFile(file);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };

  return {
    async status() {
      const status = await readStatus();
      return {
        screenRecording: status.screenRecording,
        accessibility: status.accessibility,
        screen: status.screen,
      };
    },

    async perform(action, capture, pending = () => true) {
      if (capture === 'none' && action.kind !== 'release')
        throw new HostComputerError('Native screen checks unavailable. Use individual actions.');
      if (typeof capture === 'object')
        throw new HostComputerError(
          'Regional capture requires native screenshots on macOS 14 or newer.',
        );
      const start = performance.now();
      const status = await readStatus();
      computerTiming(action.kind, 'status', start);
      if (!pending()) throw new HostComputerError('Action cancelled.');
      if (action.kind !== 'release' && !status.screenRecording) {
        const lead = (await ask('screenRecording'))
          ? 'Fauve asked macOS for Screen Recording on the server.'
          : 'The server does not allow Screen Recording yet.';
        throw new HostComputerError(
          `${lead} Allow the app that runs the gateway in System Settings › Privacy & Security › Screen Recording, restart the gateway, then try again.`,
        );
      }
      if (action.kind !== 'screenshot' && !status.accessibility) {
        const lead = (await ask('accessibility'))
          ? 'Fauve asked macOS for Accessibility on the server.'
          : 'The server does not allow Accessibility yet.';
        throw new HostComputerError(
          `${lead} Allow the app that runs the gateway in System Settings › Privacy & Security › Accessibility, then try again.`,
        );
      }
      const points = status.points ?? { width: computerScreenshotMaxWidth, height: 800 };
      const steps = planHostInput(action, points);
      if (steps.length > 0) {
        const posting = performance.now();
        const posted = await script('input', JSON.stringify(steps));
        computerTiming(action.kind, 'input', posting);
        if (posted.code !== 0) {
          throw new HostComputerError('The action failed on the server.');
        }
        if (action.kind === 'release') return null;
        await new Promise((resolve) => setTimeout(resolve, settleMs));
      }
      if (!pending()) throw new HostComputerError('Action cancelled.');
      const captureStart = performance.now();
      const image = await screenshot(points.width);
      computerTiming(action.kind, 'capture', captureStart, image.length);
      return image;
    },
  };
}

function actionSentence(action: ComputerAction): string {
  switch (action.kind) {
    case 'screenshot':
      return 'Took a screenshot.';
    case 'click':
      return `${action.double ? 'Double-clicked' : action.button === 'right' ? 'Right-clicked' : 'Clicked'} at ${action.x},${action.y}.`;
    case 'move':
      return `Moved the pointer to ${action.x},${action.y}.`;
    case 'type':
      return `Typed ${action.text.length} characters.`;
    case 'key':
      return `Pressed ${[...action.modifiers, action.key].join('+')}.`;
    case 'scroll':
      return `Scrolled at ${action.x},${action.y}.`;
    case 'release':
      return 'Let go of held keys and mouse buttons.';
  }
}

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

async function answer(
  driver: HostComputerDriver,
  command: ComputerCommand,
  pending: () => boolean,
): Promise<ComputerAnswer> {
  try {
    const png = await driver.perform(
      command.action,
      command.capture,
      pending,
      command.expectedScreen,
      command.sequence,
    );
    if (command.action.kind === 'release' || command.capture === 'none')
      return { ok: true, message: actionSentence(command.action), screenshot: null };
    if (
      !png ||
      png.length > maxScreenshotBytes ||
      pngSignature.some((byte, at) => png[at] !== byte)
    ) {
      return {
        ok: false,
        message: 'The action ran, but its screenshot could not be read.',
        screenshot: null,
      };
    }
    return { ok: true, message: actionSentence(command.action), screenshot: png };
  } catch (error) {
    const message =
      error instanceof HostComputerError ? error.message : 'The action failed on the server.';
    return { ok: false, message: message.slice(0, 300), screenshot: null };
  }
}

const unknownStatus: HostStatus = { screenRecording: false, accessibility: false, screen: null };

export function startHostComputer(input: {
  readonly hub: ComputerHub;
  readonly driver: HostComputerDriver;
  readonly name: string;
  readonly pollMs?: number;
  readonly log?: (line: string) => void;
}): { readonly id: string; stop(): void } {
  const id = randomUUID();
  const run = new AbortController();
  const pollMs = input.pollMs ?? 25_000;

  const loop = async (): Promise<void> => {
    let status = unknownStatus;
    let refreshAt = 0;
    while (!run.signal.aborted) {
      if (performance.now() >= refreshAt) {
        status = await input.driver.status().catch(() => unknownStatus);
        refreshAt = performance.now() + 20_000;
      }
      if (run.signal.aborted) {
        return;
      }
      input.hub.register(id, hostDeviceId, true, hostRegistration(input.name, status));
      const commands = await input.hub.poll(id, pollMs, run.signal);
      for (const command of commands) {
        const pending = () => !run.signal.aborted && input.hub.pending(id, command.id);
        if (!pending()) continue;
        const result = await answer(input.driver, command, pending);
        if (!result.ok) refreshAt = 0;
        input.hub.complete(id, command.id, result);
      }
    }
  };

  void loop().catch((error: unknown) => {
    input.log?.(`host computer: stopped (${error instanceof Error ? error.message : 'unknown'})`);
  });

  return {
    id,
    stop() {
      run.abort();
      input.driver.close?.();
      input.hub.remove(id);
    },
  };
}
