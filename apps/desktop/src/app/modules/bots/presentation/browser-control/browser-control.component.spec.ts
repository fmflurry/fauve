import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { BrowserCopyResult } from '@fauve/shared';
import { EMPTY, NEVER, Subject, type Observable } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { BrowserControlFacade } from '@/modules/bots/application/facades/browser-control.facade';
import { BrowserLivePort, type LiveEvent } from '@/modules/bots/core/ports/browser-live.port';
import { FullscreenPort } from '@/modules/bots/core/ports/fullscreen.port';
import { BrowserControl } from './browser-control.component';

const botId = '11111111-1111-4111-8111-111111111111';

class FakeLive extends BrowserLivePort {
  live(): Observable<LiveEvent> {
    return new Subject<LiveEvent>();
  }
  send(): Observable<void> {
    return NEVER;
  }
  copy(): Observable<BrowserCopyResult> {
    return NEVER;
  }
}

class FakeScreen extends FullscreenPort {
  calls: string[] = [];
  enter(): void {
    this.calls.push('enter');
  }
  exit(): void {
    this.calls.push('exit');
  }
  changes(): Observable<boolean> {
    return EMPTY;
  }
}

class FakeControl {
  readonly shown = signal<string | null>(null);
  readonly phases = signal<Readonly<Record<string, string>>>({});
  calls: string[] = [];
  phase(id: string): string | null {
    return this.phases()[id] ?? null;
  }
  leave(): void {
    this.calls.push('leave');
    this.shown.set(null);
  }
  release(id: string): void {
    this.calls.push(`release ${id}`);
    this.shown.set(null);
  }
}

function render() {
  const control = new FakeControl();
  const screen = new FakeScreen();
  TestBed.configureTestingModule({
    imports: [BrowserControl],
    providers: [
      { provide: BrowserLivePort, useClass: FakeLive },
      { provide: FullscreenPort, useValue: screen },
    ],
  });
  TestBed.overrideComponent(BrowserControl, {
    set: { providers: [{ provide: BrowserControlFacade, useValue: control }] },
  });
  const fixture = TestBed.createComponent(BrowserControl);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const settle = () => {
    fixture.detectChanges();
    TestBed.tick();
    fixture.detectChanges();
  };
  return { fixture, host, control, screen, settle };
}

describe('BrowserControl (ADR 0257)', () => {
  it('shows nothing until a card takes control', () => {
    const { host } = render();
    expect(host.querySelector('fauve-browser-live')).toBeNull();
  });

  it("opens the live view's full-screen window for the golem a card took over", () => {
    const { host, control, screen, settle } = render();
    control.shown.set(botId);
    control.phases.set({ [botId]: 'taken_over' });
    settle();
    expect(host.querySelector('fauve-browser-live')).not.toBeNull();
    expect(host.querySelector('.theatre[role="dialog"]')).not.toBeNull();
    expect(screen.calls).toContain('enter');
    expect(
      (host.querySelector('.theatre input[aria-label="Address"]') as HTMLInputElement).disabled,
    ).toBe(false);
  });

  it('comes back to the chat when the window closes, keeping the takeover', () => {
    const { host, control, settle } = render();
    control.shown.set(botId);
    control.phases.set({ [botId]: 'taken_over' });
    settle();
    (host.querySelector('[aria-label="Exit full screen"]') as HTMLButtonElement).click();
    settle();
    expect(control.calls).toEqual(['leave']);
    expect(host.querySelector('fauve-browser-live')).toBeNull();
  });

  it("gives the browser back on the window's Release", () => {
    const { host, control, settle } = render();
    control.shown.set(botId);
    control.phases.set({ [botId]: 'taken_over' });
    settle();
    const release = [...host.querySelectorAll('.theatre button')].find(
      (button) => button.textContent?.trim() === 'Release',
    ) as HTMLButtonElement;
    release.click();
    settle();
    expect(control.calls[0]).toBe(`release ${botId}`);
    expect(host.querySelector('fauve-browser-live')).toBeNull();
  });
});
