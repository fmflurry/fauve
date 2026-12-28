import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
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

    TestBed.inject(DesktopUpdates).ready.set('9.9.9');
    fixture.detectChanges();
    expect(host.querySelector('button')).toBeNull();
  });
});
