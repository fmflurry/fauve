import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { Tour } from './tour.component';

function openTour() {
  const fixture = TestBed.createComponent(Tour);
  const root: HTMLElement = fixture.nativeElement;
  fixture.detectChanges();
  function click(label: string) {
    const button = Array.from(root.querySelectorAll('button')).find(
      (element) => (element.getAttribute('aria-label') ?? element.textContent.trim()) === label,
    );
    expect(button, label).toBeDefined();
    button!.click();
    fixture.detectChanges();
  }
  click('Take a guided tour');
  return { root, click, preview: () => root.querySelector('fauve-tour-preview') };
}

describe('guided tour previews', () => {
  it('shows the corresponding example for each tip and restarts after finishing', () => {
    const { click, preview, root } = openTour();
    for (const [title, example] of [
      ['Meet the team', '@Medic'],
      ['Keep work together', 'Continue in a channel'],
      ['Connect tools', 'Manage MCP servers'],
      ['Schedule a check-in', 'Last runs'],
      ['Stay in control', 'Token usage'],
    ] as const) {
      expect(root.querySelector('h3')?.textContent).toBe(title);
      expect(preview()?.textContent).toContain(example);
      click(title === 'Stay in control' ? 'Finish tour' : 'Next');
    }
    expect(preview()).toBeNull();
    click('Take a guided tour');
    expect(preview()?.textContent).toContain('@Medic');
    click('Skip tour');
    expect(preview()).toBeNull();
  });

  it('keeps playback paused across slides and supports returning to a previous tip', () => {
    const { click, preview } = openTour();
    click('Pause preview');
    expect(preview()?.classList.contains('paused')).toBe(true);
    click('Next');
    expect(preview()?.classList.contains('poster')).toBe(true);
    click('Back');
    expect(preview()?.textContent).toContain('@Medic');
    click('Play preview');
    expect(preview()?.classList.contains('paused')).toBe(false);
  });

  it('starts on a still example when the system requests reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
    }));
    try {
      const { preview, click } = openTour();
      expect(preview()?.classList.contains('poster')).toBe(true);
      click('Play preview');
      expect(preview()?.classList.contains('poster')).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
