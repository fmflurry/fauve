import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { defaultVoxtralModels, type VoiceStatus } from '@fauve/shared';
import { describe, expect, it, vi } from 'vitest';
import { VoiceFacade } from '@/modules/bots/application/facades/voice.facade';
import { VoiceSettings } from '@/modules/bots/presentation/voice-settings/voice-settings.component';

function render(status: VoiceStatus | null, error: string | null = null) {
  const facade = {
    serverId: signal('gateway'),
    calling: signal(false),
    phase: signal('idle'),
    stt: vi.fn(async () => ({
      provider: 'parakeet',
      keySet: false,
      limitCents: 500,
      month: '2026-12',
      usedSeconds: 0,
      vocabulary: [],
    })),
    status: signal(status),
    statusError: signal(error),
    refresh: vi.fn(() => Promise.resolve()),
    install: vi.fn(() => Promise.resolve()),
  };
  TestBed.configureTestingModule({ providers: [{ provide: VoiceFacade, useValue: facade }] });
  const fixture = TestBed.createComponent(VoiceSettings);
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement, facade };
}

const text = (node: Element | null): string => node?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

describe('VoiceSettings', () => {
  it('requires a key to enable cloud audio and sends a monthly cap in whole cents', async () => {
    const { fixture, host, facade } = render({ state: 'ready', progress: null, message: null });
    await Promise.resolve();
    fixture.detectChanges();
    await fixture.whenStable();
    const select = host.querySelector('select')!;
    select.value = 'voxtral';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    const save = host.querySelector<HTMLButtonElement>('.save')!;
    expect(save.disabled).toBe(true);
    function fill(selector: string, value: string) {
      const input = host.querySelector<HTMLInputElement>(selector)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    }
    fill('input[type=password]', 'studio-test');
    fill('input[type=number]', '1.345');
    expect(save.disabled).toBe(true);
    fill('input[type=number]', '1.34');
    fill('textarea', 'DPS, pull request');
    save.click();
    expect(facade.stt).toHaveBeenLastCalledWith({
      provider: 'voxtral',
      models: defaultVoxtralModels,
      limitCents: 134,
      vocabulary: ['DPS', 'pull request'],
      apiKey: 'studio-test',
    });
    await Promise.resolve();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(host.querySelector('input[type=password]')).toBeNull();
  });
  it('reads the status when it opens', () => {
    const { facade, host } = render(null);
    expect(facade.refresh).toHaveBeenCalledTimes(1);
    expect(text(host.querySelector('.status'))).toBe('Checking…');
    expect(host.querySelector('button')).toBeNull();
  });

  it('offers the install while the model is missing', () => {
    const { facade, host } = render({ state: 'missing', progress: null, message: null });
    expect(text(host.querySelector('.status'))).toContain('Not installed');
    const button = host.querySelector('button');
    expect(text(button)).toBe('Install');
    button?.click();
    expect(facade.install).toHaveBeenCalledTimes(1);
  });

  it('shows the download as it goes, with no button to start another', () => {
    const { fixture, facade, host } = render({
      state: 'installing',
      progress: 0.416,
      message: null,
    });
    expect(text(host.querySelector('.status'))).toBe('Downloading… 42%');
    expect(host.querySelector('progress')?.value).toBe(42);
    expect(host.querySelector('button')).toBeNull();
    expect(text(host.querySelector('[role="status"]'))).toBe('Downloading the speech model');
    facade.status.set({ state: 'ready', progress: null, message: null });
    fixture.detectChanges();
    expect(text(host.querySelector('.status'))).toContain('Installed');
    expect(host.querySelector('progress')).toBeNull();
    expect(text(host.querySelector('[role="status"]'))).toBe('The speech model is installed');
  });

  it('gives the reason of a failed install and offers another try', () => {
    const { host } = render({
      state: 'failed',
      progress: null,
      message: 'The downloaded model is incomplete',
    });
    expect(text(host.querySelector('.status'))).toBe(
      'The install failed: The downloaded model is incomplete',
    );
    expect(text(host.querySelector('button'))).toBe('Try again');
  });

  it('says so on a server that cannot run the model, and when the server did not answer', () => {
    const { host } = render(
      { state: 'unsupported', progress: null, message: null },
      'Gateway unavailable',
    );
    expect(text(host.querySelector('.status'))).toBe('This server cannot run the speech model.');
    expect(host.querySelector('button')).toBeNull();
    expect(text(host.querySelector('[role="alert"]'))).toBe('Gateway unavailable');
  });
});
