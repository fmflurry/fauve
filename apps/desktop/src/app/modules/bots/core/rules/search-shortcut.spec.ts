import { isSearchShortcut } from '@/modules/bots/core/rules/search-shortcut';

const key = (init: KeyboardEventInit): KeyboardEvent =>
  new KeyboardEvent('keydown', { key: 'k', cancelable: true, ...init });

describe('isSearchShortcut', () => {
  it('takes Command on a Mac and Control elsewhere', () => {
    expect(isSearchShortcut(key({ metaKey: true }), true)).toBe(true);
    expect(isSearchShortcut(key({ ctrlKey: true }), true)).toBe(false);
    expect(isSearchShortcut(key({ ctrlKey: true }), false)).toBe(true);
    expect(isSearchShortcut(key({ metaKey: true }), false)).toBe(false);
  });

  it('leaves plain typing and other shortcuts alone', () => {
    expect(isSearchShortcut(key({}), false)).toBe(false);
    expect(isSearchShortcut(key({ ctrlKey: true, shiftKey: true }), false)).toBe(false);
    expect(isSearchShortcut(key({ ctrlKey: true, key: 'j' }), false)).toBe(false);
  });

  it('waits while another dialog is open', () => {
    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    document.body.append(dialog);
    expect(isSearchShortcut(key({ ctrlKey: true }), false)).toBe(false);
    dialog.remove();
  });
});
