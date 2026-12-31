import { TestBed } from '@angular/core/testing';
import { fauveVersion } from '@fauve/shared';
import { describe, expect, it, vi, afterEach, onTestFinished } from 'vitest';
import { PAGE_RELOAD, UpdateCheck } from '@/core/update-check';
import { ReloadGuard } from '@/core/reload-guard';
import { signal } from '@angular/core';
import { GatewayConnection } from '@/connection/gateway-connection';

describe('UpdateCheck', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
    activeServer.set('a');
  });

  const service = (reload = vi.fn(), options: { server?: string } = {}): UpdateCheck => {
    const server = options.server ?? 'http://127.0.0.1:4937';
    TestBed.configureTestingModule({
      providers: [
        UpdateCheck,
        {
          provide: GatewayConnection,
          useValue: { current: () => server, token: () => '', activeId: activeServer },
        },
        { provide: PAGE_RELOAD, useValue: reload },
      ],
    });
    return TestBed.inject(UpdateCheck);
  };
  const activeServer = signal('a');
  const ownGateway = (): string => window.location.origin;

  const health = (version: string, masterVersion?: string | null): void => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ version, masterVersion }) }),
    );
  };

  const servedByGateway = (): void => {
    const meta = document.head.appendChild(document.createElement('meta'));
    meta.name = 'fauve-gateway';
    meta.content = 'same-origin';
    onTestFinished(() => meta.remove());
  };

  it('reports a newer gateway without offering or performing a desktop reload', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    health('9.9.9');
    const reload = vi.fn();
    const update = service(reload);
    await update.refresh();
    expect(update.latest()).toBe('9.9.9');
    expect(update.freshness()).toBe('update-app');
    expect(update.available()).toBe(false);
    update.reload();
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('fauve.reloadedFor')).toBeNull();
  });

  it('offers the server update only when the app is ahead', async () => {
    const update = service();
    expect(update.serverBehind()).toBe(false);
    health('0.1.0');
    await update.refresh();
    expect(update.serverBehind()).toBe(true);
    health(fauveVersion);
    await update.refresh();
    expect(update.serverBehind()).toBe(false);
    health('9.9.9');
    await update.refresh();
    expect(update.serverBehind()).toBe(false);
  });

  it('offers the server update when the app is just as old as a gateway behind master', async () => {
    const update = service();
    health(fauveVersion, '9.9.9');
    await update.refresh();
    expect(update.serverBehind()).toBe(true);
    expect(update.serverTarget()).toBe('9.9.9');
    update.laterServer();
    expect(update.serverDeferred()).toBe(true);
    health(fauveVersion, '9.9.10');
    await update.refresh();
    expect(update.serverDeferred()).toBe(false);

    for (const master of [fauveVersion, '0.1.0', null]) {
      health(fauveVersion, master);
      await update.refresh();
      expect(update.serverBehind()).toBe(false);
      expect(update.serverTarget()).toBe(fauveVersion);
    }
    health('0.1.0', '0.1.1');
    await update.refresh();
    expect(update.serverTarget()).toBe(fauveVersion);
  });

  it('defers the server update without holding back the update of the app', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    health('9.9.8', '9.9.9');
    const update = service();
    await update.refresh();
    expect(update.freshness()).toBe('update-app');
    expect(update.serverBehind()).toBe(true);
    update.laterServer();
    expect(update.serverDeferred()).toBe(true);
    expect(update.deferred()).toBe(false);
    update.later();
    expect(update.deferred()).toBe(true);
    expect(update.serverDeferred()).toBe(true);
  });

  it('stays quiet when the versions match or the host has no version', async () => {
    health(fauveVersion);
    const update = service();
    update.start();
    await vi.waitFor(() => expect(update.latest()).toBe(fauveVersion));
    expect(update.available()).toBe(false);
    expect(update.freshness()).toBe('current');
    expect(update.appVersion).toBe(fauveVersion);
  });

  it('reloads an app its gateway serves once when the gateway is newer', async () => {
    servedByGateway();
    health('9.9.9');
    const reload = vi.fn();
    const update = service(reload, { server: ownGateway() });
    update.start();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(sessionStorage.getItem('fauve.reloadedFor')).toBe('9.9.9');
  });

  it('asks for a host rebuild instead of reloading again for the same version', async () => {
    servedByGateway();
    sessionStorage.setItem('fauve.reloadedFor', '9.9.9');
    health('9.9.9');
    const reload = vi.fn();
    const update = service(reload, { server: ownGateway() });
    update.start();
    await vi.waitFor(() => expect(update.freshness()).toBe('rebuild-host'));
    expect(update.available()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('never reloads when this tab cannot remember that it already did', async () => {
    servedByGateway();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage is off');
    });
    onTestFinished(() => {
      vi.restoreAllMocks();
    });
    health('9.9.9');
    const reload = vi.fn();
    const update = service(reload, { server: ownGateway() });
    update.start();
    await vi.waitFor(() => expect(update.freshness()).toBe('reload'));
    expect(reload).not.toHaveBeenCalled();
  });

  it('never reloads for a server that did not serve the page, whatever version it reports', async () => {
    servedByGateway();
    let call = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => {
        call += 1;
        return { ok: true, json: async () => ({ version: `9.0.${call}` }) };
      }),
    );
    const reload = vi.fn();
    const update = service(reload, { server: 'https://other-host.example:4937' });
    update.start();
    await vi.waitFor(() => expect(update.latest()).toBe('9.0.1'));
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(update.latest()).toBe('9.0.2'));
    expect(update.freshness()).toBe('current');
    expect(update.available()).toBe(false);
    update.reload();
    expect(reload).not.toHaveBeenCalled();
  });

  it('waits to reload while a draft, a photo, or a send would be lost', async () => {
    servedByGateway();
    health('9.9.9');
    const reload = vi.fn();
    const update = service(reload, { server: ownGateway() });
    const guard = TestBed.inject(ReloadGuard);
    guard.hold('composer', true);
    update.start();
    await vi.waitFor(() => expect(update.freshness()).toBe('reload'));
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('fauve.reloadedFor')).toBeNull();

    guard.hold('composer', false);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it('defers a web update across visibility checks only for the chosen version', async () => {
    servedByGateway();
    const reload = vi.fn();
    const update = service(reload, { server: ownGateway() });
    const guard = TestBed.inject(ReloadGuard);
    guard.hold('composer', true);
    health('9.9.8');
    await update.refresh();
    update.later();
    guard.hold('composer', false);
    await update.refresh();
    expect(reload).not.toHaveBeenCalled();
    expect(update.deferred()).toBe(true);
    health('9.9.9');
    await update.refresh();
    expect(update.deferred()).toBe(false);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('remembers the selected server even when session storage is blocked', async () => {
    const update = service();
    health('0.1.0');
    await update.refresh();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    onTestFinished(() => {
      vi.restoreAllMocks();
    });
    update.later();
    expect(update.deferred()).toBe(true);
    activeServer.set('b');
    expect(update.deferred()).toBe(false);
  });

  it('keeps the newest answer when an older check lands late', async () => {
    const answers: ((version: string) => void)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            answers.push((version) => resolve({ ok: true, json: async () => ({ version }) }));
          }),
      ),
    );
    const update = service();
    update.start();
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[1]('0.1.1');
    await vi.waitFor(() => expect(update.latest()).toBe('0.1.1'));
    answers[0]('9.9.9');
    await Promise.resolve();
    await Promise.resolve();
    expect(update.latest()).toBe('0.1.1');
  });

  it('checks the new server when the active server changes', async () => {
    health('0.1.0');
    const update = service();
    update.start();
    await vi.waitFor(() => expect(update.latest()).toBe('0.1.0'));
    health('9.9.9');
    activeServer.set('b');
    TestBed.tick();
    await vi.waitFor(() => expect(update.latest()).toBe('9.9.9'));
  });

  it('counts a Reload the owner presses as the one reload for that version', async () => {
    servedByGateway();
    health('9.9.9');
    const reload = vi.fn();
    const update = service(reload, { server: ownGateway() });
    TestBed.inject(ReloadGuard).hold('composer', true);
    update.start();
    await vi.waitFor(() => expect(update.freshness()).toBe('reload'));
    expect(update.available()).toBe(true);
    update.reload();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem('fauve.reloadedFor')).toBe('9.9.9');
  });

  it('checks again when the app comes back to the screen', async () => {
    health('0.1.0');
    const update = service();
    update.start();
    await vi.waitFor(() => expect(update.latest()).toBe('0.1.0'));
    health('9.9.9');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(update.latest()).toBe('9.9.9'));
  });
});
