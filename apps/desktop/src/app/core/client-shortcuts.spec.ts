import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientShortcuts, shortcutDefaults, shortcutFrom } from './client-shortcuts';

const invoke = vi.fn();

const key = (key: string, mods: KeyboardEventInit) =>
  new KeyboardEvent('keydown', { key, ...mods });
beforeEach(() => {
  vi.stubGlobal('__TAURI_INTERNALS__', {
    invoke: (name: string, args: unknown) => invoke(name, args),
  });
  localStorage.clear();
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Windows NT 10.0');
  vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it('keeps the existing macOS opt-in and separates the Windows default from Alt Space', () => {
  expect(shortcutDefaults(false).region).toBe('Ctrl+Shift+Space');
  expect(shortcutDefaults(true).region).toBe('Alt+Space');
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Macintosh');
  localStorage.setItem('fauve.ask-region', 'on');
  const keys = TestBed.inject(ClientShortcuts);
  expect(keys.enabled()).toBe(true);
  expect(keys.label('region')).toBe('⌥ Space');
});
it('rejects plain text, composition, repeat and modifier-only keys', () => {
  expect(shortcutFrom(key('a', {}))).toBeNull();
  expect(shortcutFrom(key('Control', { ctrlKey: true }))).toBeNull();
  expect(shortcutFrom(key('x', { ctrlKey: true, isComposing: true }))).toBeNull();
  expect(shortcutFrom(key('x', { ctrlKey: true, repeat: true }))).toBeNull();
  expect(shortcutFrom(key(' ', { ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+Space');
});
it('restores per-client changes and rejects duplicates and unsupported input', async () => {
  const keys = TestBed.inject(ClientShortcuts);
  expect(await keys.save('search', 'Ctrl+Shift+J')).toBe(true);
  expect(keys.matches('search', key('J', { ctrlKey: true, shiftKey: true }))).toBe(true);
  expect(keys.matches('search', key('k', { ctrlKey: true }))).toBe(false);
  expect(await keys.save('sidebar', 'Ctrl+Shift+J')).toBe(false);
  expect(await keys.save('settings', 'Ctrl+C')).toBe(false);
  expect(await keys.save('settings', 'Alt+Space')).toBe(false);
  expect(await keys.save('region', 'A')).toBe(false);
  TestBed.resetTestingModule();
  const next = TestBed.inject(ClientShortcuts);
  expect(next.binding('search')).toBe('Ctrl+Shift+J');
  expect(await next.reset('search')).toBe(true);
  expect(next.binding('search')).toBe('Ctrl+K');
  expect(invoke).not.toHaveBeenCalled();
});
it('keeps a working shortcut on native conflict and unregisters on exit', async () => {
  const keys = TestBed.inject(ClientShortcuts);
  expect(keys.supported).toBe(true);
  expect(keys.enabled()).toBe(false);
  await keys.mount(true);
  expect(await keys.save('region', 'Ctrl+Shift+R', true)).toBe(true);
  expect(invoke).toHaveBeenLastCalledWith('region_shortcut', {
    enabled: true,
    accelerator: 'Ctrl+Shift+R',
    probe: false,
  });
  vi.mocked(invoke).mockRejectedValueOnce(new Error('busy'));
  expect(await keys.save('region', 'Ctrl+Shift+G', true)).toBe(false);
  expect(keys.binding('region')).toBe('Ctrl+Shift+R');
  expect(keys.enabled()).toBe(true);
  expect(keys.error()).toContain('unavailable');
  await keys.mount(false);
  expect(invoke).toHaveBeenLastCalledWith(
    'region_shortcut',
    expect.objectContaining({ enabled: false, probe: false }),
  );
});
it('checks availability without keeping a global binding active in Settings', async () => {
  const keys = TestBed.inject(ClientShortcuts);
  expect(await keys.save('region', 'Ctrl+Shift+M', true)).toBe(true);
  expect(invoke).toHaveBeenCalledWith('region_shortcut', {
    accelerator: 'Ctrl+Shift+M',
    enabled: false,
    probe: true,
  });
  await keys.mount(true);
  expect(invoke).toHaveBeenLastCalledWith(
    'region_shortcut',
    expect.objectContaining({ enabled: true, probe: false }),
  );
});
it('registers the physical key on macOS and shows the typed AZERTY letter after restart', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Macintosh');
  const keys = TestBed.inject(ClientShortcuts);
  const event = key('A', { code: 'KeyQ', metaKey: true, shiftKey: true });
  expect(await keys.save('region', shortcutFrom(event)!, true, event.code)).toBe(true);
  expect(keys.label('region')).toContain('A');
  TestBed.resetTestingModule();
  const next = TestBed.inject(ClientShortcuts);
  await next.mount(true);
  expect(next.label('region')).toContain('A');
  expect(invoke).toHaveBeenLastCalledWith('region_shortcut', {
    enabled: true,
    probe: false,
    accelerator: 'Shift+Super+Q',
  });
  await next.reset('region');
  expect(invoke).toHaveBeenLastCalledWith('region_shortcut', {
    enabled: true,
    probe: false,
    accelerator: 'Alt+Space',
  });
});
it('never binds a keypad digit to a different global key', () => {
  expect(shortcutFrom(key('1', { ctrlKey: true, code: 'Numpad1' }))).toBeNull();
  expect(shortcutFrom(key('1', { ctrlKey: true, code: 'Digit1' }))).toBe('Ctrl+1');
});
it('maps the whole AZERTY key token and refuses an unknown physical key', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Macintosh');
  const keys = TestBed.inject(ClientShortcuts);
  await keys.mount(true);
  for (const [typed, physical, native] of [
    ['Comma', 'KeyM', 'M'],
    ['M', 'Semicolon', 'Semicolon'],
  ] as const) {
    expect(await keys.save('region', 'Ctrl+Shift+' + typed, true, physical)).toBe(true);
    expect(invoke).toHaveBeenLastCalledWith('region_shortcut', {
      enabled: true,
      probe: false,
      accelerator: 'Ctrl+Shift+' + native,
    });
  }
  expect(await keys.save('region', 'Ctrl+Shift+M', true, 'IntlBackslash')).toBe(false);
});
