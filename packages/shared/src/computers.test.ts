import { describe, expect, it } from 'vitest';
import {
  computerActionSummary,
  parseComputerAction,
  parseComputerControl,
  parseComputerRegistration,
  parseComputerResult,
  pngSize,
  type ComputerAction,
} from './computers.js';
import { parseBotStreamEvent } from './events.js';
import { consumeSseBuffer } from './protocol.js';

const zeroWidthSpace = String.fromCharCode(0x200b);
const rightToLeftOverride = String.fromCharCode(0x202e);
const bell = String.fromCharCode(7);

describe('parseComputerAction', () => {
  it('fills a click with a left single click', () => {
    expect(parseComputerAction({ kind: 'click', x: 10, y: 20 })).toEqual({
      success: true,
      data: { kind: 'click', x: 10, y: 20, button: 'left', double: false },
    });
  });

  it('refuses a point off any screen and a fractional one', () => {
    expect(parseComputerAction({ kind: 'move', x: 10_001, y: 0 }).success).toBe(false);
    expect(parseComputerAction({ kind: 'move', x: 1.5, y: 0 }).success).toBe(false);
    expect(parseComputerAction({ kind: 'move', x: -1, y: 0 }).success).toBe(false);
  });

  it('takes typed text with tabs and line breaks', () => {
    expect(parseComputerAction({ kind: 'type', text: 'hello\tworld\nbye' }).success).toBe(true);
  });

  it('refuses text a card would hide or reorder', () => {
    for (const text of [`a${zeroWidthSpace}b`, `a${rightToLeftOverride}b`, `a${bell}b`, '']) {
      expect(parseComputerAction({ kind: 'type', text }).success).toBe(false);
    }
    expect(parseComputerAction({ kind: 'type', text: 'x'.repeat(501) }).success).toBe(false);
  });

  it('takes named keys, one key character, and each modifier once', () => {
    expect(parseComputerAction({ kind: 'key', key: 'Return' }).success).toBe(true);
    expect(parseComputerAction({ kind: 'key', key: 'c', modifiers: ['cmd'] })).toEqual({
      success: true,
      data: { kind: 'key', key: 'c', modifiers: ['cmd'] },
    });
    expect(parseComputerAction({ kind: 'key', key: 'F13' }).success).toBe(false);
    expect(parseComputerAction({ kind: 'key', key: 'ab' }).success).toBe(false);
    expect(parseComputerAction({ kind: 'key', key: 'C' }).success).toBe(false);
    expect(parseComputerAction({ kind: 'key', key: 'a', modifiers: ['cmd', 'cmd'] }).success).toBe(
      false,
    );
  });

  it('bounds a scroll and refuses unknown fields', () => {
    expect(parseComputerAction({ kind: 'scroll', x: 1, y: 1, dx: 0, dy: -5 }).success).toBe(true);
    expect(parseComputerAction({ kind: 'scroll', x: 1, y: 1, dx: 0, dy: 51 }).success).toBe(false);
    expect(parseComputerAction({ kind: 'screenshot', extra: 1 }).success).toBe(false);
    expect(parseComputerAction({ kind: 'shell', command: 'ls' }).success).toBe(false);
  });
});

describe('parseComputerRegistration', () => {
  const registration = {
    name: 'MacBook',
    platform: 'darwin',
    supported: true,
    enabled: true,
    permissions: { screenRecording: true, accessibility: false },
    screen: { width: 1512, height: 982 },
  };

  it('takes what a running app says about itself', () => {
    expect(parseComputerRegistration(registration).success).toBe(true);
    expect(parseComputerRegistration({ ...registration, screen: null }).success).toBe(true);
  });

  it('refuses a blank name and an unknown field', () => {
    expect(parseComputerRegistration({ ...registration, name: '  ' }).success).toBe(false);
    expect(parseComputerRegistration({ ...registration, owner: 'x' }).success).toBe(false);
    expect(
      parseComputerRegistration({ ...registration, name: `Mac${rightToLeftOverride}Book` }).success,
    ).toBe(false);
  });
});

describe('parseComputerResult', () => {
  it('takes base64 only', () => {
    expect(parseComputerResult({ ok: true, message: 'Done', screenshotPng: 'iVBO' }).success).toBe(
      true,
    );
    expect(
      parseComputerResult({ ok: true, message: 'Done', screenshotPng: 'not png!' }).success,
    ).toBe(false);
  });
});

describe('computerActionSummary', () => {
  it('says each action in one line', () => {
    const cases: [ComputerAction, string][] = [
      [{ kind: 'screenshot' }, 'screenshot'],
      [{ kind: 'click', x: 1, y: 2, button: 'right', double: true }, 'double right click at 1,2'],
      [{ kind: 'move', x: 3, y: 4 }, 'move the pointer to 3,4'],
      [{ kind: 'type', text: 'hi' }, 'type (2 chars): "hi"'],
      [{ kind: 'type', text: '# note\nrm -rf ~' }, 'type (15 chars): "# note\\nrm -rf ~"'],
      [{ kind: 'key', key: 'space', modifiers: ['cmd'] }, 'press cmd+space'],
      [{ kind: 'scroll', x: 5, y: 6, dx: 0, dy: -3 }, 'scroll 0,-3 at 5,6'],
    ];
    for (const [action, line] of cases) {
      expect(computerActionSummary(action)).toBe(line);
    }
  });
});

describe('pngSize', () => {
  it('reads the width and height from the header', () => {
    const header = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0,
      0x05, 0x00, 0, 0, 0x03, 0x20,
    ]);
    expect(pngSize(header)).toEqual({ width: 1280, height: 800 });
  });

  it('is null for bytes that are not a PNG', () => {
    expect(pngSize(new Uint8Array(30))).toBeNull();
    expect(pngSize(Uint8Array.from([0x89, 0x50]))).toBeNull();
  });
});

describe('machine control (ADR 0255)', () => {
  it('reads release with no fields, which no golem tool offers', () => {
    expect(parseComputerAction({ kind: 'release' })).toMatchObject({
      success: true,
      data: { kind: 'release' },
    });
    expect(parseComputerAction({ kind: 'release', x: 1 }).success).toBe(false);
    expect(computerActionSummary({ kind: 'release' })).toBe('release held keys and mouse buttons');
  });

  it('reads a golem machine control and its live event', () => {
    const control = { computer: { id: 'mac-1', name: 'Mac mini' }, active: true, stopped: false };
    expect(parseComputerControl(control)).toMatchObject({ success: true, data: control });
    expect(parseComputerControl({ computer: null, active: false }).success).toBe(false);
    expect(
      parseBotStreamEvent({
        type: 'bot.computer',
        botId: 'b1',
        control: { ...control, stopped: true },
      }),
    ).toMatchObject({ success: true, data: { type: 'bot.computer', botId: 'b1' } });
  });

  it('skips chat.computer on a chat stream, as a type it does not know', () => {
    const frame = `data: ${JSON.stringify({ type: 'chat.computer', requestId: 'r', botId: 'b', control: { computer: null, active: false, stopped: true } })}\n\n`;
    expect(consumeSseBuffer(frame)).toEqual({ events: [], rest: '' });
  });
});
