import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DesktopUpdates } from './desktop-updates';
import { RestartAura } from './restart-aura';

describe('DesktopUpdates', () => {
  const interval = 15 * 60 * 1000;
  let updates: DesktopUpdates;
  const invoke = vi.fn();
  const listen = vi.fn();
  const unlisten = vi.fn();
  const aura = { rise: vi.fn(), fade: vi.fn() };

  // The native side of the event bridge. A mock of the event module does not hold here: the runner
  // shares modules between files, and another file can load the real one first.
  const native = {
    transformCallback: (handler: unknown) => handler,
    invoke: (command: string, ...rest: unknown[]): unknown => {
      if (command === 'plugin:event|listen') {
        const { event, handler } = rest[0] as { event: string; handler: unknown };
        listen(event, handler);
        return Promise.resolve(1);
      }
      return command === 'plugin:event|unlisten' ? Promise.resolve() : invoke(command, ...rest);
    },
  };

  beforeEach(() => {
    vi.useFakeTimers();
    listen.mockReset();
    unlisten.mockReset();
    aura.rise.mockReset().mockResolvedValue(undefined);
    aura.fade.mockReset();
    TestBed.configureTestingModule({ providers: [{ provide: RestartAura, useValue: aura }] });
    vi.stubGlobal('__TAURI_INTERNALS__', native);
    vi.stubGlobal('__TAURI_EVENT_PLUGIN_INTERNALS__', { unregisterListener: unlisten });
    updates = TestBed.inject(DesktopUpdates);
  });

  afterEach(async () => {
    TestBed.resetTestingModule();
    // It unsubscribes one step later, and still needs the bridge for that.
    await vi.advanceTimersByTimeAsync(0);
    vi.unstubAllGlobals();
    vi.useRealTimers();
    invoke.mockReset();
  });

  it('does nothing on the web or phone', async () => {
    vi.unstubAllGlobals();
    await updates.start();
    expect(updates.enabled()).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('keeps the setting hidden in unsupported shells', async () => {
    invoke.mockResolvedValue(null);
    await updates.start();
    await vi.advanceTimersByTimeAsync(interval);
    expect(updates.enabled()).toBeNull();
    expect(updates.standalone()).toBe(false);
    expect(invoke.mock.calls.map(([name]) => name)).toEqual([
      'desktop_update_settings',
      'plugin:app|identifier',
    ]);
  });

  it('activates native updates after first-run setup and retries a failed check', async () => {
    invoke
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('app.fauve.client')
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce('Network unavailable')
      .mockResolvedValueOnce('0.236.10');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await updates.start();
    expect(updates.standalone()).toBe(true);
    await updates.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(updates.standalone()).toBe(false);
    expect(updates.clientCurrent()).toBe(true);
    await updates.check();
    expect(updates.clientCurrent()).toBe(false);
    expect(updates.ready()).toBe('');
    await updates.check();
    expect(updates.ready()).toBe('0.236.10');
    expect(fetch).not.toHaveBeenCalled();
    expect(updates.release()).toBe('');
  });

  it('only checks standalone releases on request and never stages an unsigned package', async () => {
    invoke.mockResolvedValueOnce(null).mockResolvedValueOnce('app.fauve.client');
    const release = (tag_name: string) => ({
      tag_name,
      draft: false,
      prerelease: false,
      assets: [
        'Fauve-Client-macos-universal.zip',
        'Fauve-Client-linux-x64.AppImage',
        'Fauve-Client-windows-x64.exe',
        'SHA256SUMS',
      ].map((name) => ({ name })),
    });
    const fetchReleases = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json([
          release('v9.0.0'),
          { ...release('client-v8.0.0'), prerelease: true },
          { ...release('client-v7.0.0'), draft: true },
          { ...release('client-v6.0.0'), assets: [] },
          release('client-v0.1.0'),
        ]),
      )
      .mockResolvedValueOnce(Response.json([release('client-v2.9.9'), release('client-v2.10.0')]));
    vi.stubGlobal('fetch', fetchReleases);
    await updates.start();
    await vi.advanceTimersByTimeAsync(interval);
    expect(updates.standalone()).toBe(true);
    expect(fetchReleases).not.toHaveBeenCalled();
    await Promise.all([updates.check(), updates.check()]);
    expect(fetchReleases).toHaveBeenCalledTimes(1);
    expect(updates.status()).toContain('Up to date');
    expect(updates.clientCurrent()).toBe(true);
    expect(updates.release()).toBe('');
    await updates.check();
    expect(updates.release()).toBe('2.10.0');
    expect(updates.clientCurrent()).toBe(false);
    expect(updates.ready()).toBe('');
    await updates.openRelease();
    expect(invoke).toHaveBeenCalledWith(
      'plugin:opener|open_url',
      expect.objectContaining({
        url: 'https://github.com/fmflurry/fauve/releases/tag/client-v2.10.0',
      }),
      undefined,
    );
  });

  it('does not report a failed release lookup as up to date', async () => {
    invoke.mockResolvedValueOnce(null).mockResolvedValueOnce('app.fauve.client');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
    await updates.start();
    await updates.check();
    expect(updates.status()).toContain('Could not check');
    expect(updates.checking()).toBe(false);
    expect(updates.ready()).toBe('');
  });

  it('checks on launch and retries failures until a package is ready', async () => {
    invoke
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce('Offline')
      .mockResolvedValueOnce('1.2.3');
    await updates.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(updates.status()).toBe('Offline');
    await vi.advanceTimersByTimeAsync(interval * 2);
    expect(updates.status()).toContain('1.2.3 will install when you quit');
    expect(invoke.mock.calls.map(([name]) => name)).toEqual([
      'desktop_update_settings',
      'desktop_update_check',
      'desktop_update_check',
    ]);
  });

  it('checks on wake, coalesces overlapping checks and starts a fresh 15 minute interval', async () => {
    invoke.mockResolvedValueOnce(true).mockResolvedValue(null);
    await updates.start();
    await vi.advanceTimersByTimeAsync(interval - 1000);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(listen).toHaveBeenCalledWith('desktop-wake', expect.any(Function));
    const wake = listen.mock.calls[0]![1] as () => void;
    wake();
    wake();
    await vi.advanceTimersByTimeAsync(interval - 1);
    expect(invoke).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(invoke).toHaveBeenCalledTimes(4);
    invoke.mockResolvedValueOnce(false);
    await updates.select('off');
    expect(unlisten).toHaveBeenCalledOnce();
    wake();
    await vi.advanceTimersByTimeAsync(interval);
    expect(invoke).toHaveBeenCalledTimes(5);
  });

  it('catches a suspended webview without a native event and ignores a duplicate resume', async () => {
    invoke.mockResolvedValueOnce(true).mockResolvedValue(null);
    await updates.start();
    await vi.advanceTimersByTimeAsync(0);
    vi.setSystemTime(Date.now() + 180_000);
    await vi.advanceTimersByTimeAsync(30_000);
    document.dispatchEvent(new Event('resume'));
    await vi.advanceTimersByTimeAsync(0);
    expect(invoke).toHaveBeenCalledTimes(3);
  });

  it('respects a saved opt-out and checks immediately after opting back in', async () => {
    invoke.mockResolvedValueOnce(false).mockResolvedValueOnce(true).mockResolvedValueOnce(null);
    await updates.start();
    await vi.advanceTimersByTimeAsync(interval);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(updates.enabled()).toBe(false);
    await updates.select('on');
    await vi.advanceTimersByTimeAsync(0);
    expect(invoke.mock.calls[1]?.[1]).toEqual({ enabled: true });
    expect(updates.enabled()).toBe(true);
    expect(updates.status()).toContain('latest published');
  });

  it('does not overlap checks or show a late result after opting out', async () => {
    let finish!: (version: string) => void;
    const download = new Promise<string>((resolve) => {
      finish = resolve;
    });
    invoke.mockResolvedValueOnce(true).mockReturnValueOnce(download).mockResolvedValueOnce(false);
    await updates.start();
    await vi.advanceTimersByTimeAsync(interval);
    expect(invoke).toHaveBeenCalledTimes(2);
    await updates.select('off');
    expect(invoke.mock.calls[2]?.[1]).toEqual({ enabled: false });
    finish('1.2.3');
    await vi.advanceTimersByTimeAsync(interval);
    expect(invoke).toHaveBeenCalledTimes(3);
    expect(updates.enabled()).toBe(false);
    expect(updates.status()).toBe('');
  });

  it('checks again when re-enabled before the cancelled check settles', async () => {
    let finish!: (version: string) => void;
    const download = new Promise<string>((resolve) => {
      finish = resolve;
    });
    invoke
      .mockResolvedValueOnce(true)
      .mockReturnValueOnce(download)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce('1.2.4');
    await updates.start();
    await updates.select('off');
    await updates.select('on');
    expect(invoke).toHaveBeenCalledTimes(4);
    finish('1.2.3');
    await vi.advanceTimersByTimeAsync(0);
    expect(updates.status()).toContain('1.2.4 will install when you quit');
  });

  const names = () => invoke.mock.calls.map(([name]) => name);

  it('reports a busy gateway with no light and retries without downloading twice', async () => {
    invoke
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce('1.2.3')
      .mockRejectedValueOnce('Server is busy')
      .mockResolvedValue(undefined);
    await updates.restart();
    await updates.start();
    await vi.advanceTimersByTimeAsync(0);
    await updates.restart();
    expect(updates.restartError()).toBe('Server is busy');
    expect(updates.restarting()).toBe(false);
    expect(aura.rise).not.toHaveBeenCalled();
    await updates.check();
    await updates.restart();
    await updates.restart();
    expect(names()).toEqual([
      'desktop_update_settings',
      'desktop_update_check',
      'desktop_update_restart_check',
      'desktop_update_restart_check',
      'desktop_update_restart',
    ]);
  });

  it('restarts only once the light has crossed the app from the button', async () => {
    let arrive!: () => void;
    aura.rise.mockReturnValue(new Promise<void>((resolve) => (arrive = resolve)));
    invoke.mockResolvedValueOnce(true).mockResolvedValueOnce('1.2.3').mockResolvedValue(undefined);
    await updates.start();
    await vi.advanceTimersByTimeAsync(0);
    const button = document.createElement('button');
    const restarting = updates.restart(button);
    await vi.advanceTimersByTimeAsync(0);
    expect(aura.rise).toHaveBeenCalledExactlyOnceWith(button);
    expect(names()).not.toContain('desktop_update_restart');
    arrive();
    await restarting;
    expect(names().at(-1)).toBe('desktop_update_restart');
    expect(updates.restarting()).toBe(true);
    expect(aura.fade).not.toHaveBeenCalled();
  });

  it('gives the app back when a golem starts to work under the light', async () => {
    invoke
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce('1.2.3')
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce('Rocky is working');
    await updates.start();
    await vi.advanceTimersByTimeAsync(0);
    await updates.restart();
    expect(aura.fade).toHaveBeenCalledOnce();
    expect(updates.restartError()).toBe('Rocky is working');
    expect(updates.restarting()).toBe(false);
    expect(updates.ready()).toBe('1.2.3');
  });

  it('discards the restart prompt on opt-out', async () => {
    invoke.mockResolvedValueOnce(true).mockResolvedValueOnce('1.2.3').mockResolvedValueOnce(false);
    await updates.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(updates.ready()).toBe('1.2.3');
    await updates.select('off');
    expect(updates.ready()).toBe('');
    await updates.restart();
    expect(invoke).toHaveBeenCalledTimes(3);
  });

  it('keeps the saved value visible if the change fails', async () => {
    invoke.mockResolvedValueOnce(false).mockRejectedValueOnce('Disk full');
    await updates.start();
    await updates.select('on');
    expect(updates.enabled()).toBe(false);
    expect(updates.saveError()).toContain('Could not save');
  });
});
