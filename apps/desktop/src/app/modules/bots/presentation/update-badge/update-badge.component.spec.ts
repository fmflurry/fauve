import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { Router } from '@angular/router';
import { DesktopUpdates } from '@/core/desktop-updates';
import { UpdateCheck } from '@/core/update-check';
import { UpdateBadge } from '@/modules/bots/presentation/update-badge/update-badge.component';

describe('UpdateBadge', () => {
  it('shows the glowing update pill when the host is ahead', () => {
    TestBed.configureTestingModule({
      imports: [UpdateBadge],
      providers: [
        {
          provide: UpdateCheck,
          useValue: {
            available: signal(true),
            deferred: signal(false),
            latest: signal('0.2.0'),
            start: () => undefined,
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(UpdateBadge);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('.update-glow')?.textContent?.trim()).toBe('Update 0.2.0');
    expect(host.querySelector('.update-glow')?.getAttribute('aria-label')).toContain('0.2.0');
  });

  it('offers one web reload at home and yields to a staged desktop package', () => {
    const update = {
      start: vi.fn(),
      serverBehind: signal(false),
      available: signal(true),
      latest: signal('9.9.9'),
      deferred: signal(false),
      freshness: signal('reload'),
      reload: vi.fn(),
      later: vi.fn(),
    };
    TestBed.configureTestingModule({
      providers: [{ provide: UpdateCheck, useValue: update }],
    });
    const fixture = TestBed.createComponent(UpdateBadge);
    fixture.componentRef.setInput('home', true);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.textContent).toContain('Fauve 9.9.9 is available');
    const [now, later] = host.querySelectorAll('button');
    expect(now?.textContent?.trim()).toBe('Update now');
    now?.click();
    expect(update.reload).toHaveBeenCalledOnce();
    later?.click();
    expect(update.later).toHaveBeenCalledOnce();

    update.deferred.set(true);
    fixture.componentRef.setInput('home', false);
    fixture.detectChanges();
    expect(host.querySelector('button')).toBeNull();

    update.deferred.set(false);
    fixture.componentRef.setInput('home', true);
    TestBed.inject(DesktopUpdates).ready.set('9.9.9');
    fixture.detectChanges();
    expect(host.querySelector('button')).toBeNull();
  });

  it('does not present a newer server as an installable desktop package', () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    try {
      const update = {
        start: vi.fn(),
        serverBehind: signal(false),
        available: signal(true),
        latest: signal('9.9.9'),
        appVersion: '1.0.0',
        deferred: signal(false),
        freshness: signal('update-app'),
        reload: vi.fn(),
      };
      TestBed.configureTestingModule({
        providers: [{ provide: UpdateCheck, useValue: update }],
      });
      const router = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      const fixture = TestBed.createComponent(UpdateBadge);
      fixture.componentRef.setInput('home', true);
      fixture.detectChanges();
      const host: HTMLElement = fixture.nativeElement;
      expect(host.textContent).toContain('The server runs a newer Fauve.');
      expect(host.textContent).not.toContain('is available');
      host.querySelector('button')?.click();
      expect(router).toHaveBeenCalledWith('/settings');
      expect(update.reload).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
