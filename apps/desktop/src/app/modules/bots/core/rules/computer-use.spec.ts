import type { ComputerView } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import {
  actionSentence,
  canControl,
  computerRegistration,
  computerState,
  screenshotPoint,
  toBase64,
} from '@/modules/bots/core/rules/computer-use';

const view: ComputerView = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'MacBook',
  platform: 'darwin',
  supported: true,
  enabled: true,
  online: true,
  permissions: { screenRecording: true, accessibility: true },
  screen: { width: 1280, height: 800 },
  lastSeenAt: '2026-11-17T10:00:00.000Z',
};

describe('computer use rules', () => {
  it('registers what the shell says, with a name to fall back on', () => {
    const status = {
      supported: true,
      platform: 'darwin' as const,
      name: '  ',
      screenRecording: false,
      accessibility: true,
      screen: null,
    };
    expect(computerRegistration(status, true)).toEqual({
      name: 'This computer',
      platform: 'darwin',
      supported: true,
      enabled: true,
      permissions: { screenRecording: false, accessibility: true },
      screen: null,
    });
    expect(computerRegistration({ ...status, name: 'x'.repeat(80) }, false).name).toHaveLength(60);
    const zeroWidth = String.fromCharCode(0x200b);
    expect(computerRegistration({ ...status, name: `Mac${zeroWidth} mini` }, true).name).toBe(
      'Mac mini',
    );
  });

  it('says what each action did', () => {
    expect(actionSentence({ kind: 'screenshot' })).toBe('Took a screenshot.');
    expect(actionSentence({ kind: 'click', x: 1, y: 2, button: 'left', double: true })).toBe(
      'Double-clicked at 1,2.',
    );
    expect(actionSentence({ kind: 'click', x: 1, y: 2, button: 'right', double: false })).toBe(
      'Right-clicked at 1,2.',
    );
    expect(actionSentence({ kind: 'type', text: 'abc' })).toBe('Typed 3 characters.');
    expect(actionSentence({ kind: 'key', key: 'c', modifiers: ['cmd'] })).toBe('Pressed cmd+c.');
    expect(actionSentence({ kind: 'scroll', x: 3, y: 4, dx: 0, dy: 2 })).toBe('Scrolled at 3,4.');
    expect(actionSentence({ kind: 'move', x: 5, y: 6 })).toBe('Moved the pointer to 5,6.');
  });

  it('encodes bytes as base64, past one chunk too', () => {
    expect(toBase64(Uint8Array.from([104, 105]))).toBe('aGk=');
    const large = new Uint8Array(0x8000 * 2 + 3).fill(65);
    expect(atob(toBase64(large))).toHaveLength(large.length);
  });

  it('maps a point on the shown picture to the screenshot pixels, kept inside it', () => {
    const natural = { width: 1280, height: 800 };
    expect(screenshotPoint(320, 200, { width: 640, height: 400 }, natural)).toEqual({
      x: 640,
      y: 400,
    });
    expect(screenshotPoint(700, -5, { width: 640, height: 400 }, natural)).toEqual({
      x: 1279,
      y: 0,
    });
    expect(screenshotPoint(1, 1, { width: 0, height: 400 }, natural)).toBeNull();
  });

  it('says why a computer cannot be controlled', () => {
    expect(computerState(view)).toBe('Online');
    expect(canControl(view)).toBe(true);
    expect(computerState({ ...view, online: false })).toBe('Offline');
    expect(canControl({ ...view, online: false })).toBe(false);
    expect(computerState({ ...view, enabled: false })).toBe('Computer use is turned off on it');
    expect(computerState({ ...view, supported: false })).toContain('needs Fauve on macOS');
    expect(
      computerState({ ...view, permissions: { screenRecording: false, accessibility: false } }),
    ).toBe('Online, needs Screen Recording and Accessibility (it asks on the first action)');
  });
});
