import { describe, expect, it } from 'vitest';
import { computerKey } from './computer-input';

describe('computerKey', () => {
  it('sends text as typed and maps navigation and shortcuts to Mac keys', () => {
    expect(computerKey(new KeyboardEvent('keydown', { key: 'É', shiftKey: true }))).toEqual({
      kind: 'type',
      text: 'É',
    });
    expect(computerKey(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true }))).toEqual({
      kind: 'key',
      key: 'Left',
      modifiers: ['alt'],
    });
    expect(
      computerKey(new KeyboardEvent('keydown', { key: 'Z', metaKey: true, shiftKey: true })),
    ).toEqual({ kind: 'key', key: 'z', modifiers: ['cmd', 'shift'] });
  });
  it('keeps focus navigation, Escape, composing text and unsupported keys local', () => {
    for (const key of ['Escape', 'Tab', 'Shift', 'F12', 'Dead']) {
      expect(computerKey(new KeyboardEvent('keydown', { key }))).toBeNull();
    }
    expect(computerKey(new KeyboardEvent('keydown', { key: 'e', isComposing: true }))).toBeNull();
  });
});
