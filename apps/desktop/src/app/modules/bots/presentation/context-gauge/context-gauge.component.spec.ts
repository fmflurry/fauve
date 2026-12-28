import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { BotContext } from '@fauve/shared';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ContextGaugeFacade } from '@/modules/bots/application/facades/context-gauge.facade';
import { ContextGauge } from '@/modules/bots/presentation/context-gauge/context-gauge.component';

const chef: BotContext = {
  usedTokens: 48_000,
  budgetTokens: 50_000,
  windowTokens: 200_000,
  threshold: 80,
  autoCompact: true,
  compacting: false,
  lastCompactedAt: null,
  lastError: null,
  canCompact: true,
};

class FakeGauges {
  readonly context = signal<BotContext | null>(chef);
  readonly error = signal<string | null>(null);
  readonly requested = signal(0);
  readonly compacting = computed(() => this.context()?.compacting === true);

  compact(): void {
    this.requested.update((count) => count + 1);
    const context = this.context();
    if (context !== null) {
      this.context.set({ ...context, compacting: true });
    }
  }
}

describe('ContextGauge', () => {
  let gauges: FakeGauges;
  const working = signal(false);
  const openTurns = computed(() => (working() ? [{ id: 'turn-1' }] : []));

  beforeEach(() => {
    gauges = new FakeGauges();
    working.set(false);
    TestBed.configureTestingModule({
      providers: [
        { provide: ContextGaugeFacade, useValue: gauges },
        { provide: BotsFacade, useValue: { openTurns } },
      ],
    });
  });

  function render(): HTMLElement {
    const fixture = TestBed.createComponent(ContextGauge);
    fixture.autoDetectChanges();
    document.body.append(fixture.nativeElement as HTMLElement);
    return fixture.nativeElement as HTMLElement;
  }

  const ring = (root: HTMLElement): HTMLButtonElement | null =>
    root.querySelector<HTMLButtonElement>('button.ring');

  it('shows nothing until the golem has a size', () => {
    gauges.context.set({ ...chef, usedTokens: null });
    const root = render();
    expect(ring(root)).toBeNull();
    gauges.context.set(chef);
    TestBed.tick();
    expect(ring(root)).not.toBeNull();
  });

  it('shows a 48k session at 96% in the warning state, with words for a screen reader', () => {
    const root = render();
    const button = ring(root);
    expect(button?.dataset['level']).toBe('over');
    expect(button?.textContent).toContain('96');
    expect(button?.getAttribute('aria-label')).toBe(
      'Context 96% full: 48,000 of 50,000 tokens, compacts at 80%, at the threshold',
    );
    expect(button?.getAttribute('aria-expanded')).toBe('false');
    expect(root.querySelector('.fill')?.getAttribute('stroke-dasharray')).toBe('96 100');
  });

  it('opens a popover with the size, the window, the threshold, and the last compaction', () => {
    const root = render();
    ring(root)?.click();
    TestBed.tick();
    const popover = root.querySelector('[role="dialog"]');
    expect(ring(root)?.getAttribute('aria-expanded')).toBe('true');
    expect(ring(root)?.getAttribute('aria-controls')).toBe(popover?.id);
    const text = popover?.textContent?.replace(/\s+/g, ' ') ?? '';
    expect(text).toContain('48,000 of 50,000 tokens');
    expect(text).toContain('Model window 200,000 tokens');
    expect(text).toContain('Compacts on its own at 80%');
    expect(text).toContain('Never compacted');
  });

  it('compacts now, then says it is compacting', () => {
    const root = render();
    ring(root)?.click();
    TestBed.tick();
    const compact = root.querySelector<HTMLButtonElement>('button.compact');
    expect(compact?.textContent?.trim()).toBe('Compact now');
    compact?.click();
    TestBed.tick();
    expect(gauges.requested()).toBe(1);
    expect(compact?.textContent?.trim()).toBe('Compacting…');
    expect(compact?.disabled).toBe(true);
    expect(ring(root)?.getAttribute('aria-busy')).toBe('true');
  });

  it('waits for an idle golem, and stays closed to a member who may not change it', () => {
    working.set(true);
    const root = render();
    ring(root)?.click();
    TestBed.tick();
    expect(root.querySelector<HTMLButtonElement>('button.compact')?.disabled).toBe(true);
    expect(root.querySelector('.hint')?.textContent).toContain('Wait until the agent is idle');
    working.set(false);
    gauges.context.set({ ...chef, canCompact: false });
    TestBed.tick();
    expect(root.querySelector<HTMLButtonElement>('button.compact')?.disabled).toBe(true);
    expect(root.querySelector('.hint')?.textContent).toContain('Only someone who may change');
  });

  it('shows why automatic compaction stopped', () => {
    gauges.context.set({
      ...chef,
      lastCompactedAt: '2026-11-27T10:00:00.000Z',
      lastError: 'Automatic compaction stopped after 2 failed tries.',
    });
    const root = render();
    ring(root)?.click();
    TestBed.tick();
    expect(root.querySelector('[role="status"]')?.textContent).toContain(
      'Automatic compaction stopped after 2 failed tries.',
    );
    expect(root.textContent).toContain('Last compacted');
  });

  it('closes on Escape, giving focus back to the ring, and on a click outside', () => {
    const root = render();
    ring(root)?.click();
    TestBed.tick();
    root
      .querySelector('[role="dialog"]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    TestBed.tick();
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(ring(root));

    ring(root)?.click();
    TestBed.tick();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    TestBed.tick();
    expect(root.querySelector('[role="dialog"]')).toBeNull();
  });
});
