import { describe, expect, it } from 'vitest';
import { browserCommand } from '@/modules/bots/core/rules/browser-command';

function press(
  key: string,
  modifiers: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey', true>> = {},
) {
  return browserCommand({ key, ctrlKey: false, metaKey: false, altKey: false, ...modifiers });
}

describe('browserCommand', () => {
  it('leaves ordinary keys to the page', () => {
    expect(press('a')).toBeNull();
    expect(press('Enter')).toBeNull();
    expect(press('ArrowLeft')).toBeNull();
    expect(press('[')).toBeNull();
  });

  it('takes the address, reload, and back or forward from both a Mac and a PC', () => {
    expect(press('l', { metaKey: true })).toBe('focusAddress');
    expect(press('L', { ctrlKey: true })).toBe('focusAddress');
    expect(press('r', { metaKey: true })).toBe('reload');
    expect(press('R', { ctrlKey: true })).toBe('reload');
    expect(press('[', { metaKey: true })).toBe('back');
    expect(press(']', { metaKey: true })).toBe('forward');
    expect(press('ArrowLeft', { altKey: true })).toBe('back');
    expect(press('ArrowRight', { altKey: true })).toBe('forward');
  });

  it('exits on Escape, and leaves another shortcut to the app', () => {
    expect(press('Escape')).toBe('exit');
    expect(press('q', { metaKey: true })).toBeNull();
    expect(press('r', { altKey: true })).toBeNull();
  });
});
