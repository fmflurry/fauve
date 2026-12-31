import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { HostUpdateService } from '@/core/host-update';
import { UpdateCheck } from '@/core/update-check';
import { HostUpdateCard } from './host-update.component';

describe('HostUpdateCard', () => {
  afterEach(() => sessionStorage.clear());

  function setup(compact = false) {
    const activeId = signal('one');
    const deferredServer = signal('');
    const host = {
      supported: signal(true),
      load: vi.fn(),
      startUpdate: vi.fn(),
      status: signal({ detail: 'pnpm install · exit 1' }),
      busy: signal(false),
      notice: signal(null),
      stashSha: signal<string | null>(null),
      error: signal<string | null>(null),
      step: signal('Installing dependencies…'),
      recovery: signal('Free up some space.'),
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: GatewayConnection,
          useValue: { activeId, connections: signal([{ id: 'one', name: 'Studio' }]) },
        },
        { provide: HostUpdateService, useValue: host },
        {
          provide: UpdateCheck,
          useValue: {
            serverBehind: signal(true),
            serverDeferred: computed(() => activeId() === deferredServer()),
            laterServer: () => deferredServer.set(activeId()),
            latest: signal('0.142.0'),
            serverTarget: signal('0.143.0'),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(HostUpdateCard);
    fixture.componentRef.setInput('compact', compact);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    return { element, fixture, host, activeId };
  }

  it('links to Settings and dismisses only this server’s banner', () => {
    const { fixture, element, host, activeId } = setup(true);
    expect(element.querySelector('a')?.href).toContain('/settings?section=server#gateway-update');
    element.querySelector('button')?.click();
    fixture.detectChanges();
    expect(element.querySelector('a')).toBeNull();
    expect(host.startUpdate).not.toHaveBeenCalled();
    activeId.set('two');
    fixture.detectChanges();
    expect(element.querySelector('a')).not.toBeNull();
    host.supported.set(false);
    fixture.detectChanges();
    expect(element.querySelector('a')).toBeNull();
  });

  it('names the running version and the one an update installs', () => {
    for (const compact of [true, false]) {
      const { element } = setup(compact);
      expect(element.textContent?.replace(/\s+/g, ' ')).toMatch(/0\.142\.0 → 0\.143\.0/);
      TestBed.resetTestingModule();
    }
  });

  it('only offers a supported server update at home and makes a failure retryable', () => {
    const { fixture, element, host } = setup();
    fixture.componentRef.setInput('home', true);
    host.supported.set(false);
    fixture.detectChanges();
    expect(element.querySelector('button')).toBeNull();

    host.supported.set(true);
    host.error.set('Disk full');
    fixture.detectChanges();
    expect(element.textContent).toContain('Disk full');
    const retry = element.querySelector('button');
    expect(retry?.textContent?.trim()).toBe('Try again');
    retry?.click();
    expect(host.startUpdate).toHaveBeenCalledOnce();
    host.error.set(null);
    host.busy.set(true);
    fixture.detectChanges();
    expect(element.textContent).toContain('Installing dependencies…');
    expect(retry?.disabled).toBe(true);
  });

  it('shows the backup only when the server saved local changes', () => {
    const { fixture, element, host } = setup();
    expect(element.textContent).not.toContain('Git stash');
    host.stashSha.set('a'.repeat(40));
    fixture.detectChanges();
    expect(element.textContent).toContain('Git stash aaaaaaaaaaaa');
  });

  it('keeps recovery visible, folds technical details and disables a retry during work', () => {
    const { fixture, element, host } = setup();
    host.error.set('Disk full');
    fixture.detectChanges();
    expect(element.querySelector('[role=alert]')?.textContent).toContain('Disk full');
    expect(element.textContent).toContain('Free up some space');
    expect(element.querySelector('details')?.open).toBe(false);
    expect(element.querySelector('details')?.textContent).toContain('pnpm install · exit 1');
    const retry = element.querySelector('button');
    retry?.click();
    expect(host.startUpdate).toHaveBeenCalledOnce();
    host.error.set(null);
    host.busy.set(true);
    fixture.detectChanges();
    expect(retry?.disabled).toBe(true);
    expect(element.querySelector('[role=status]')?.textContent).toContain(
      'Installing dependencies',
    );
  });
});
