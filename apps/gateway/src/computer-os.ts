import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ComputerDriver, PointerAction } from './computer.js';

export type CommandResult = { code: number; stderr: string };

export type CommandRunner = (file: string, args: readonly string[]) => Promise<CommandResult>;

export type OsStep = { file: string; args: string[] };

const keyCodes: Readonly<Record<string, number>> = {
  Return: 36,
  Tab: 48,
  Escape: 53,
  space: 49,
  Left: 123,
  Right: 124,
  Down: 125,
  Up: 126,
  BackSpace: 51,
};

export function planComputerCommands(
  platform: 'darwin' | 'linux',
  action: PointerAction,
  shotPath: string,
): OsStep[] {
  const steps: OsStep[] = [];
  if (action.kind !== 'screenshot') {
    steps.push(platform === 'darwin' ? darwinInput(action) : linuxInput(action));
  }
  steps.push(
    platform === 'darwin'
      ? { file: 'screencapture', args: ['-x', shotPath] }
      : { file: 'import', args: ['-window', 'root', shotPath] },
  );
  return steps;
}

export function createOsComputerDriver(
  platform: 'darwin' | 'linux',
  runner: CommandRunner,
): ComputerDriver {
  return {
    async perform(action) {
      const dir = await mkdtemp(path.join(tmpdir(), 'fauve-shot-'));
      const shotPath = path.join(dir, 'screen.png');
      try {
        for (const step of planComputerCommands(platform, action, shotPath)) {
          const result = await runner(step.file, step.args);
          if (result.code !== 0) {
            throw new Error('The computer driver is unavailable');
          }
        }
        return await readFile(shotPath);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}

export function runProcess(file: string, args: readonly string[]): Promise<CommandResult> {
  return new Promise((resolve) => {
    const child = spawn(file, [...args], { shell: false, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString('utf8')}`.slice(0, 500);
    });
    child.on('error', () => resolve({ code: 127, stderr: '' }));
    child.on('close', (code) => resolve({ code: code ?? 1, stderr }));
  });
}

function darwinInput(action: Exclude<PointerAction, { kind: 'screenshot' }>): OsStep {
  return { file: 'osascript', args: ['-l', 'JavaScript', '-e', darwinScript(action)] };
}

function darwinScript(action: Exclude<PointerAction, { kind: 'screenshot' }>): string {
  if (action.kind === 'mouse_move' || action.kind === 'mouse_click') {
    const button = action.kind === 'mouse_click' && action.button === 'right' ? 'Right' : 'Left';
    const click =
      action.kind === 'mouse_click'
        ? `post($.kCGEvent${button}MouseDown); post($.kCGEvent${button}MouseUp);`
        : '';
    return `ObjC.import('CoreGraphics'); const point = $.CGPointMake(${action.x}, ${action.y}); function post(type) { $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent($(), type, point, $.kCGMouseButton${button})); } post($.kCGEventMouseMoved); ${click}`;
  }
  if (action.kind === 'key_press') {
    const code = keyCodes[action.key];
    if (code !== undefined) {
      return `ObjC.import('CoreGraphics'); const down = $.CGEventCreateKeyboardEvent($(), ${code}, true); const up = $.CGEventCreateKeyboardEvent($(), ${code}, false); $.CGEventPost($.kCGHIDEventTap, down); $.CGEventPost($.kCGHIDEventTap, up);`;
    }
    return `Application('System Events').keystroke(${JSON.stringify(action.key)})`;
  }
  return `Application('System Events').keystroke(${JSON.stringify(action.text)})`;
}

function linuxInput(action: Exclude<PointerAction, { kind: 'screenshot' }>): OsStep {
  if (action.kind === 'mouse_move') {
    return { file: 'xdotool', args: ['mousemove', String(action.x), String(action.y)] };
  }
  if (action.kind === 'mouse_click') {
    return {
      file: 'xdotool',
      args: [
        'mousemove',
        String(action.x),
        String(action.y),
        'click',
        action.button === 'right' ? '3' : '1',
      ],
    };
  }
  if (action.kind === 'key_press') {
    return { file: 'xdotool', args: ['key', action.key] };
  }
  return { file: 'xdotool', args: ['type', '--', action.text] };
}
