import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { VoiceFacade, type VoicePhase } from '@/modules/bots/application/facades/voice.facade';
import { VoiceDictation } from '@/modules/bots/presentation/voice-dictation/voice-dictation.component';

@Component({
  imports: [VoiceDictation],
  template: '<fauve-voice-dictation draft="d" />',
})
class Host {}

function render(offered = true) {
  const facade = {
    status: signal(null),
    offered: signal(offered),
    calling: signal(false),
    phase: signal<VoicePhase>('idle'),
    seconds: signal(0),
    notice: signal<string | null>(null),
    installOffered: signal(false),
    unsent: signal(false),
    load: vi.fn(),
    cancel: vi.fn(),
    dismissNotice: vi.fn(),
    begin: vi.fn((_: string) => Promise.resolve()),
    finish: vi.fn(() => Promise.resolve(true)),
  };
  @Component({ template: '' })
  class Blank {}
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'settings', component: Blank }]),
      { provide: VoiceFacade, useValue: facade },
    ],
  });
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const button = (): HTMLButtonElement | null => host.querySelector('button.mic');
  return { fixture, host, facade, button };
}

describe('VoiceDictation', () => {
  it('reads the model status once, and shows nothing where dictation is not offered', () => {
    const { facade, button, host } = render(false);
    expect(facade.load).toHaveBeenCalledTimes(1);
    expect(button()).toBeNull();
    expect(host.querySelector('fauve-voice-dictation')?.children).toHaveLength(0);
  });

  it('shows the one line a tap gets when this page cannot record', () => {
    const { fixture, facade, button, host } = render();
    facade.begin.mockImplementation(() => {
      facade.notice.set('The microphone needs a secure page: open Fauve at its https:// address.');
      return Promise.resolve();
    });
    button()?.click();
    fixture.detectChanges();
    expect(host.querySelector('.notice[role="alert"]')?.textContent).toContain(
      'needs a secure page',
    );
    expect(button()).not.toBeNull();
  });

  it('starts a recording for its draft on a press, and leaves the focus where it is', () => {
    const { facade, button } = render();
    expect(button()?.getAttribute('aria-label')).toBe('Dictate');
    expect(button()?.getAttribute('aria-pressed')).toBe('false');
    const press = new MouseEvent('mousedown', { cancelable: true });
    button()?.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    button()?.click();
    expect(facade.begin.mock.calls).toEqual([['d']]);
  });

  it('shows the time while recording, and ends it on the second press', () => {
    const { fixture, facade, button, host } = render();
    facade.phase.set('recording');
    facade.seconds.set(75);
    fixture.detectChanges();
    expect(host.querySelector('.time')?.textContent).toBe('1:15');
    expect(button()?.getAttribute('aria-label')).toBe('Stop dictating');
    expect(button()?.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Recording');
    button()?.click();
    expect(facade.finish).toHaveBeenCalledTimes(1);
  });

  it('tries again after a failure, or lets the last words go with the notice', () => {
    const { fixture, facade, button, host } = render();
    facade.notice.set('Unreachable');
    fixture.detectChanges();
    expect(host.querySelector('.notice .again')).toBeNull();
    facade.unsent.set(true);
    fixture.detectChanges();
    expect(button()?.getAttribute('aria-label')).toBe('Try again');
    button()?.click();
    host.querySelector<HTMLButtonElement>('.notice .again')?.click();
    expect(facade.finish).toHaveBeenCalledTimes(2);
    expect(facade.begin).not.toHaveBeenCalled();
    host.querySelector<HTMLButtonElement>('.notice button[aria-label="Dismiss"]')?.click();
    expect(facade.cancel).toHaveBeenCalledTimes(1);
    expect(facade.dismissNotice).toHaveBeenCalledTimes(1);
  });

  it('keeps the unsent words while the owner goes to install the model', () => {
    const { fixture, facade, host } = render();
    facade.notice.set('The speech model is not installed on this server yet.');
    facade.installOffered.set(true);
    facade.unsent.set(true);
    fixture.detectChanges();
    host.querySelector<HTMLAnchorElement>('[role="alert"] a')?.click();
    expect(facade.cancel).not.toHaveBeenCalled();
    expect(facade.dismissNotice).not.toHaveBeenCalled();
  });

  it('gives the focus of Try again to the microphone, since the notice goes away', () => {
    const { fixture, facade, button, host } = render();
    document.body.append(host);
    facade.notice.set('Unreachable');
    facade.unsent.set(true);
    fixture.detectChanges();
    const again = host.querySelector<HTMLButtonElement>('.notice .again');
    again?.focus();
    again?.click();
    expect(document.activeElement).toBe(button());
    host.remove();
  });

  it('waits while the server writes the words', () => {
    const { fixture, facade, button } = render();
    facade.phase.set('transcribing');
    fixture.detectChanges();
    expect(button()?.disabled).toBe(false);
    expect(button()?.getAttribute('aria-disabled')).toBe('true');
    expect(button()?.getAttribute('aria-label')).toBe('Writing what you said');
  });

  it('cancels on Escape, only while a recording is under way, and keeps the key to itself', () => {
    const { fixture, facade } = render();
    const behind = vi.fn();
    document.addEventListener('keydown', behind);
    const press = (): KeyboardEvent => {
      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      document.body.dispatchEvent(event);
      return event;
    };
    press();
    expect(facade.cancel).not.toHaveBeenCalled();
    expect(behind).toHaveBeenCalledTimes(1);
    facade.phase.set('recording');
    fixture.detectChanges();
    expect(press().defaultPrevented).toBe(true);
    expect(facade.cancel).toHaveBeenCalledTimes(1);
    expect(behind).toHaveBeenCalledTimes(1);
    facade.phase.set('idle');
    fixture.detectChanges();
    press();
    expect(facade.cancel).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', behind);
  });

  it('shows what went wrong, and lets the owner dismiss it', () => {
    const { fixture, facade, host } = render();
    facade.notice.set('No words were heard.');
    fixture.detectChanges();
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('No words were heard.');
    expect(alert?.querySelector('a')).toBeNull();
    alert?.querySelector('button')?.click();
    expect(facade.dismissNotice).toHaveBeenCalledTimes(1);
  });

  it('links a missing model to its install, in Settings › This server', async () => {
    const { fixture, facade, host } = render();
    facade.notice.set('The speech model is not installed on this server yet.');
    facade.installOffered.set(true);
    fixture.detectChanges();
    const link = host.querySelector<HTMLAnchorElement>('[role="alert"] a');
    expect(link?.textContent?.trim()).toBe('Install it in Settings');
    expect(link?.getAttribute('href')).toBe('/settings?section=server#voice');
    link?.click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/settings?section=server#voice');
    expect(facade.dismissNotice).toHaveBeenCalledTimes(1);
  });
});
