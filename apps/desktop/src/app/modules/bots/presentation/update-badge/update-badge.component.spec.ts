import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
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
});
