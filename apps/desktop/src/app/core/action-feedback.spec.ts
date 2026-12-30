import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app.component';
import { GatewayUrlPort } from '@/modules/bots/core/ports/gateway-url.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';
import { ActionFeedback } from './action-feedback';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe('Action feedback', () => {
  function setup() {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        GatewayEndpoint,
        {
          provide: GatewayUrlPort,
          useValue: { current: () => 'http://localhost', token: () => '' },
        },
      ],
    });
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const endpoint = TestBed.inject(GatewayEndpoint);
    const feedback = TestBed.inject(ActionFeedback);
    const progress = () => {
      fixture.detectChanges();
      return host.querySelector('.action-progress');
    };
    vi.useFakeTimers();
    return { fixture, endpoint, feedback, progress };
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('ignores background work and does not flash for a fast interaction', async () => {
    const { feedback, progress } = setup();
    const background = deferred<void>();
    feedback.request(background.promise);
    expect(feedback.pending()).toBe(0);
    document.dispatchEvent(new Event('click'));
    const fast = feedback.request(Promise.resolve('ready'));
    expect(progress()).toBeNull();
    await fast;
    vi.advanceTimersByTime(180);
    expect(progress()).toBeNull();
    expect(feedback.pending()).toBe(0);
    background.resolve();
  });

  it('stays visible until concurrent actions finish, including response parsing and errors', async () => {
    const { endpoint, progress, feedback } = setup();
    const payload = deferred<unknown>();
    const error = deferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({ ok: true, json: () => payload.promise })
        .mockReturnValueOnce(error.promise),
    );
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    const saved = endpoint.post('/save', {});
    const other = endpoint.get('/details');
    expect(progress()).toBeNull();
    vi.advanceTimersByTime(119);
    expect(progress()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(progress()?.getAttribute('role')).toBe('status');
    error.reject(new Error('offline'));
    await expect(other).rejects.toThrow('Gateway unavailable');
    expect(progress()).not.toBeNull();
    expect(feedback.pending()).toBe(1);
    payload.resolve({ ok: true });
    await expect(saved).resolves.toEqual({ ok: true });
    expect(progress()).toBeNull();
  });

  it('clears aborted requests and stops tracking a stream when the headers arrive', async () => {
    const { endpoint, feedback } = setup();
    const stream = new ReadableStream();
    const controller = new AbortController();
    const reason = new Error('aborted');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(new Response(stream)).mockRejectedValueOnce(reason),
    );
    document.dispatchEvent(new Event('submit'));
    const started = endpoint.postStream('/stream', {}, controller.signal);
    expect(feedback.pending()).toBe(1);
    const response = await started;
    expect(feedback.pending()).toBe(0);
    expect(response.bodyUsed).toBe(false);
    await response.body?.cancel();
    const cancelled = endpoint.get('/list', controller.signal);
    controller.abort();
    await expect(cancelled).rejects.toBe(reason);
    expect(feedback.pending()).toBe(0);
  });

  it('shows feedback while a navigation waits and clears it on cancellation', async () => {
    const { progress } = setup();
    const router = TestBed.inject(Router);
    const gate = deferred<boolean>();
    router.resetConfig([{ path: 'slow', canActivate: [() => gate.promise], children: [] }]);
    const navigation = router.navigateByUrl('/slow');
    expect(progress()).toBeNull();
    vi.advanceTimersByTime(120);
    expect(progress()).not.toBeNull();
    gate.resolve(false);
    await expect(navigation).resolves.toBe(false);
    expect(progress()).toBeNull();
  });
});
