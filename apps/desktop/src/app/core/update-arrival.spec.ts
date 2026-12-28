import { TestBed } from '@angular/core/testing';
import { fauveVersion } from '@fauve/shared/version';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RestartAura } from './restart-aura';
import { UpdateArrival } from './update-arrival';

describe('UpdateArrival', () => {
  const key = 'fauve.lastAppVersion';
  const reveal = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    reveal.mockReset().mockResolvedValue(undefined);
    TestBed.configureTestingModule({ providers: [{ provide: RestartAura, useValue: { reveal } }] });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
    localStorage.clear();
  });

  it.each([null, fauveVersion, '99.0.0', 'invalid'])('stays quiet after %s', (previous) => {
    if (previous) localStorage.setItem(key, previous);
    const arrival = TestBed.inject(UpdateArrival);
    arrival.start();
    expect(arrival.phase()).toBeNull();
    expect(localStorage.getItem(key)).toBe(fauveVersion);
  });

  it('recognises a configured client from before version tracking', () => {
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({ connections: [{ id: crypto.randomUUID(), url: 'https://studio.example' }] }),
    );
    localStorage.setItem('fauve.theme', 'dark');
    expect(TestBed.inject(UpdateArrival).phase()).toBe('pending');
    expect(localStorage.getItem(key)).toBe(fauveVersion);
  });

  it('does not consume the update in the notch window', () => {
    vi.stubGlobal('location', { pathname: '/notch' });
    localStorage.setItem(key, '0.1.0');
    expect(TestBed.inject(UpdateArrival).phase()).toBeNull();
    expect(localStorage.getItem(key)).toBe('0.1.0');
  });

  it('stays quiet when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    expect(TestBed.inject(UpdateArrival).phase()).toBeNull();
  });

  it('confirms a newer web build once for 2.5 seconds after the light finishes', async () => {
    vi.unstubAllGlobals();
    const meta = document.head.appendChild(document.createElement('meta'));
    meta.name = 'fauve-gateway';
    localStorage.setItem(key, '0.1.0');
    const arrival = TestBed.inject(UpdateArrival);
    meta.remove();
    arrival.start();
    arrival.start();
    expect(arrival.phase()).toBe('revealing');
    await vi.advanceTimersByTimeAsync(16);
    expect(reveal).toHaveBeenCalledOnce();
    expect(arrival.phase()).toBe('updated');
    await vi.advanceTimersByTimeAsync(2499);
    expect(arrival.phase()).toBe('updated');
    await vi.advanceTimersByTimeAsync(1);
    expect(arrival.phase()).toBeNull();
    expect(localStorage.getItem(key)).toBe(fauveVersion);
  });
});
