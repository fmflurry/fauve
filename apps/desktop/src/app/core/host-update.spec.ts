import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { HostUpdateService } from '@/core/host-update';
import { UpdateCheck } from '@/core/update-check';

describe('HostUpdateService', () => {
  const sha = 'a'.repeat(40);
  const status = (state: string, extra = {}) => ({ supported: true, state, ...extra });
  function setup() {
    vi.useFakeTimers();
    const activeId = signal('one');
    const requests = vi.fn();
    vi.stubGlobal('fetch', requests);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: GatewayConnection,
          useValue: {
            activeId,
            token: () => '',
            current: () => `https://${activeId()}.example`,
            prepare: async () => {},
          },
        },
      ],
    });
    const service = TestBed.inject(HostUpdateService);
    TestBed.tick();
    const respond = (body: unknown) =>
      requests.mockImplementationOnce(async () => Response.json(body));
    return { service, respond, requests, activeId };
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('handles older gateways and makes a failed update retryable', async () => {
    const { service, respond } = setup();
    respond(status('failed', { error: 'Exit status 1' }));
    await service.load();
    expect(service.error()).toContain('didn’t record');
    expect(service.busy()).toBe(false);
    respond(status('building', { step: 'Building the gateway…' }));
    await service.startUpdate();
    expect(service.error()).toBeNull();
    expect(service.busy()).toBe(true);
    respond(
      status('failed', {
        step: 'Building the gateway…',
        error: 'Disk full',
        recovery: 'Free space',
        detail: 'pnpm build',
      }),
    );
    await vi.advanceTimersByTimeAsync(2000);
    expect(service.error()).toBe('Disk full');
    expect(service.status()?.recovery).toBe('Free space');
    expect(service.busy()).toBe(false);
  });

  it('verifies a fast restart between polls and prevents duplicate starts', async () => {
    const { service, respond, requests } = setup();
    respond(status('building', { toSha: sha }));
    await Promise.all([service.startUpdate(), service.startUpdate()]);
    expect(requests).toHaveBeenCalledTimes(1);
    respond(status('idle'));
    respond({ ok: true, version: '0.143.0', sha });
    await vi.advanceTimersByTimeAsync(2000);
    expect(service.notice()).toContain('0.143.0');
    expect(service.busy()).toBe(false);
    expect(TestBed.inject(UpdateCheck).latest()).toBe('0.143.0');
  });

  it('keeps the backup reference through restart and clears it on a server switch', async () => {
    const { service, respond, activeId } = setup();
    const stashSha = 'b'.repeat(40);
    respond(status('building', { toSha: sha, stashSha }));
    await service.startUpdate();
    respond(status('idle'));
    respond({ ok: true, version: '0.153.1', sha });
    await vi.advanceTimersByTimeAsync(2000);
    expect(service.stashSha()).toBe(stashSha);
    expect(service.notice()).toContain('0.153.1');
    respond(status('idle'));
    activeId.set('two');
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(0);
    expect(service.stashSha()).toBeNull();
  });

  it('clears the previous backup when another device starts a clean update', async () => {
    const { service, respond } = setup();
    respond(status('failed', { stashSha: sha }));
    await service.load();
    expect(service.stashSha()).toBe(sha);
    respond(status('fetching'));
    await service.load();
    expect(service.stashSha()).toBeNull();
  });

  it('does not report success for a stale build after a disconnect', async () => {
    const { service, respond, requests } = setup();
    respond(status('restarting', { toSha: sha }));
    await service.startUpdate();
    requests.mockRejectedValueOnce(new Error('offline'));
    respond(status('idle'));
    respond({ ok: true, version: '0.142.0', sha: 'b'.repeat(40) });
    await vi.advanceTimersByTimeAsync(4000);
    expect(service.notice()).toBeNull();
    expect(service.error()).toContain('0.142.0');
    expect(service.busy()).toBe(false);
  });

  it('stops polling when the old gateway keeps saying restart scheduled', async () => {
    const { service, requests } = setup();
    requests.mockImplementation(async () => Response.json(status('done', { toSha: sha })));
    await service.load();
    await vi.advanceTimersByTimeAsync(80_000);
    expect(service.busy()).toBe(false);
    expect(service.error()).toContain('in time');
    const count = requests.mock.calls.length;
    await vi.advanceTimersByTimeAsync(6_000);
    expect(requests).toHaveBeenCalledTimes(count);
  });

  it('never sends a pending update to a newly selected gateway', async () => {
    const { service, requests, activeId } = setup();
    const starting = service.startUpdate();
    activeId.set('two');
    await starting;
    expect(requests.mock.calls.some(([, init]) => init.method === 'POST')).toBe(false);
  });

  it('explains how to update a gateway that rejects another web origin', async () => {
    const { service, requests } = setup();
    requests.mockResolvedValueOnce(
      Response.json({ error: { code: 'cross_origin_denied' } }, { status: 403 }),
    );
    await service.startUpdate();
    expect(service.error()).toContain('gateway’s own address');
  });

  it('drops responses from a previously selected server', async () => {
    const { service, requests, respond, activeId } = setup();
    let finish!: (response: Response) => void;
    requests.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
    );
    const loading = service.load();
    await vi.advanceTimersByTimeAsync(0);
    respond(status('idle'));
    activeId.set('two');
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(0);
    finish(Response.json(status('failed', { error: 'old' })));
    await loading;
    expect(service.status()?.state).toBe('idle');
    expect(service.error()).toBeNull();
  });
});
