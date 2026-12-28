import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type {
  TokenUsageSession,
  TokenUsageSessionPage,
  TokenUsageSessionQuery,
} from '@fauve/shared/token-usage';
import { of, type Observable } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TokenUsageFacade } from '@/modules/bots/application/facades/token-usage.facade';
import { UsageSessionsDialog } from '@/modules/bots/presentation/usage-sessions-dialog/usage-sessions-dialog.component';

const million = 1_000_000;

function session(index: number): TokenUsageSession {
  return {
    key: `session:${index}`,
    botId: index % 2 === 0 ? 'b1' : 'b2',
    golemName: index % 2 === 0 ? 'Nimbus' : 'Pebble',
    kind: 'session',
    title: `Task ${index}`,
    provider: 'claude',
    model: 'opus',
    firstAt: '2026-12-08T09:00:00.000Z',
    lastAt: '2026-12-08T10:00:00.000Z',
    turns: 2,
    unknownTurns: 0,
    inputTokens: 100,
    outputTokens: 20,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    totalTokens: 120,
  };
}

class FakeFacade {
  readonly queries: TokenUsageSessionQuery[] = [];
  sessions(query: TokenUsageSessionQuery): Observable<TokenUsageSessionPage> {
    this.queries.push(query);
    const sessions: TokenUsageSession[] = [];
    for (
      let index = query.offset;
      index < Math.min(million, query.offset + query.limit);
      index += 1
    ) {
      sessions.push(session(index));
    }
    return of({
      period: query.period,
      total: million,
      offset: query.offset,
      snapshot: 41,
      sessions,
    });
  }
}

function setup(): {
  fixture: ComponentFixture<UsageSessionsDialog>;
  fake: FakeFacade;
  host: HTMLElement;
  closed: number[];
} {
  const fake = new FakeFacade();
  TestBed.configureTestingModule({
    imports: [UsageSessionsDialog],
    providers: [{ provide: TokenUsageFacade, useValue: fake }],
  });
  const fixture = TestBed.createComponent(UsageSessionsDialog);
  fixture.componentRef.setInput('period', '30d');
  fixture.componentRef.setInput('periodLabel', '30 days');
  fixture.componentRef.setInput('golems', [
    { id: 'b1', name: 'Nimbus' },
    { id: 'b2', name: 'Pebble' },
  ]);
  fixture.componentRef.setInput('providers', ['claude', 'codex']);
  const closed: number[] = [];
  fixture.componentInstance.closed.subscribe(() => closed.push(1));
  fixture.detectChanges();
  return { fixture, fake, host: fixture.nativeElement as HTMLElement, closed };
}

function settle(fixture: ComponentFixture<UsageSessionsDialog>, ms = 300): void {
  vi.advanceTimersByTime(ms);
  fixture.detectChanges();
  vi.advanceTimersByTime(ms);
  fixture.detectChanges();
}

describe('the full session list (ADR 0262)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads the first page and draws only the rows in view of a million', () => {
    const { fixture, fake, host } = setup();
    settle(fixture);
    expect(fake.queries[0]).toMatchObject({
      period: '30d',
      sort: 'tokens',
      descending: true,
      offset: 0,
      limit: 200,
      snapshot: null,
      search: '',
      botId: null,
      provider: null,
    });
    expect(host.querySelector('[data-usage-all-count]')?.textContent?.trim()).toBe(
      '1,000,000 sessions',
    );
    const rows = host.querySelectorAll('fauve-usage-session-entry');
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.length).toBeLessThan(40);
    expect(rows[0]?.getAttribute('aria-setsize')).toBe('1000000');
    const spacer = host.querySelector<HTMLElement>('.spacer');
    expect(spacer?.style.height).toBe('8000000px');
  });

  it('reads the page a deep scroll lands on, from the first page’s snapshot', () => {
    const { fixture, fake, host } = setup();
    settle(fixture);
    const viewport = host.querySelector<HTMLElement>('[data-usage-all]')!;
    viewport.scrollTop = 4_000_000;
    viewport.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
    settle(fixture);
    const deep = fake.queries.at(-1);
    expect(deep?.snapshot).toBe(41);
    expect(deep?.offset).toBeGreaterThan(400_000);
    const first = host.querySelector('fauve-usage-session-entry');
    expect(Number(first?.getAttribute('aria-posinset'))).toBeGreaterThan(400_000);
    expect(first?.textContent).toContain(
      `Task ${Number(first?.getAttribute('aria-posinset')) - 1}`,
    );
  });

  it('asks the host again from the top for a new sort, search, golem or provider', () => {
    const { fixture, fake, host } = setup();
    settle(fixture);
    const button = [...host.querySelectorAll<HTMLButtonElement>('.sorts button')].find((entry) =>
      entry.textContent?.trim().startsWith('Agent'),
    )!;
    button.click();
    fixture.detectChanges();
    settle(fixture);
    expect(fake.queries.at(-1)).toMatchObject({
      sort: 'golem',
      descending: false,
      offset: 0,
      snapshot: null,
    });
    expect(button.getAttribute('aria-pressed')).toBe('true');

    const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = 'trip';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    settle(fixture);
    expect(fake.queries.at(-1)).toMatchObject({ search: 'trip', offset: 0 });

    const [golem, provider] = [...host.querySelectorAll<HTMLSelectElement>('select')];
    golem!.value = 'b2';
    golem!.dispatchEvent(new Event('change'));
    provider!.value = 'codex';
    provider!.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    settle(fixture);
    expect(fake.queries.at(-1)).toMatchObject({ botId: 'b2', provider: 'codex', search: 'trip' });
  });

  it('opens a row’s details in place, and Escape closes them, not the dialog', () => {
    const { fixture, host, closed } = setup();
    settle(fixture);
    const toggle = host.querySelectorAll<HTMLButtonElement>('[data-session-toggle]')[1]!;
    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelectorAll('[data-session-detail]')).toHaveLength(1);
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    host.querySelector('[data-session-detail]')!.dispatchEvent(escape);
    fixture.detectChanges();
    expect(escape.defaultPrevented).toBe(true);
    expect(host.querySelector('[data-session-detail]')).toBeNull();
    expect(closed).toEqual([]);
  });

  it('says closed when its close button or the backdrop is clicked', () => {
    const { fixture, host, closed } = setup();
    const dialog = host.querySelector<HTMLDialogElement>('dialog')!;
    host.querySelector<HTMLButtonElement>('.close')!.click();
    dialog.dispatchEvent(new Event('close'));
    fixture.detectChanges();
    expect(closed.length).toBeGreaterThan(0);
    const before = closed.length;
    host.querySelector<HTMLElement>('.top')!.click();
    expect(closed.length).toBe(before);
  });
});
