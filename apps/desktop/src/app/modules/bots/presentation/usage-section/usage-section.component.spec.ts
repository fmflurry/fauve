import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type {
  TokenUsageFilter,
  TokenUsagePeriod,
  TokenUsageReport,
  TokenUsageSession,
  TokenUsageSessionPage,
  TokenUsageSessionQuery,
  TokenUsageTotals,
} from '@fauve/shared/token-usage';
import { Subject, of, throwError, type Observable } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { ProviderUsageFacade } from '@/modules/bots/application/facades/provider-usage.facade';
import { TokenUsageFacade } from '@/modules/bots/application/facades/token-usage.facade';
import { LoadTokenUsageSessionsUseCase } from '@/modules/bots/application/use-cases/load-token-usage-sessions.use-case';
import { LoadTokenUsageUseCase } from '@/modules/bots/application/use-cases/load-token-usage.use-case';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { TokenUsagePort } from '@/modules/bots/core/ports/token-usage.port';
import { sortSessions } from '@/modules/bots/core/rules/token-usage-view';
import { usageFilterKey } from '@/modules/bots/core/rules/usage-filter';
import { UsageSection } from '@/modules/bots/presentation/usage-section/usage-section.component';

const unknown: TokenUsageTotals = {
  turns: 1,
  unknownTurns: 1,
  inputTokens: null,
  outputTokens: null,
  cacheReadTokens: null,
  cacheWriteTokens: null,
  totalTokens: null,
};

function spent(input: number, output: number, turns = 1): TokenUsageTotals {
  return {
    turns,
    unknownTurns: 0,
    inputTokens: input,
    outputTokens: output,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    totalTokens: input + output,
  };
}

function report(period: TokenUsagePeriod): TokenUsageReport {
  return {
    period,
    from: period === 'all' ? null : '2026-11-08T00:00:00.000Z',
    to: '2026-12-08T00:00:00.000Z',
    totals: { ...spent(12_000, 3_400, 3), unknownTurns: 1, turns: 4 },
    byProvider: [
      { provider: 'claude', ...spent(12_000, 3_400, 3) },
      { provider: 'echo', ...unknown },
    ],
    byGolem: [{ botId: 'b1', name: 'Nimbus', ...spent(12_000, 3_400, 4) }],
    sessions: [
      {
        key: 'agent:a',
        botId: 'b1',
        golemName: 'Nimbus',
        kind: 'chat',
        title: 'Plan the trip',
        provider: 'claude',
        model: 'sonnet',
        firstAt: '2026-12-01T10:00:00.000Z',
        lastAt: '2026-12-01T11:00:00.000Z',
        ...spent(2_000, 400),
      },
      {
        key: 'routine:r',
        botId: 'b1',
        golemName: 'Nimbus',
        kind: 'routine',
        title: 'Morning news',
        provider: 'claude',
        model: null,
        firstAt: '2026-12-02T07:00:00.000Z',
        lastAt: '2026-12-02T07:00:00.000Z',
        ...spent(10_000, 3_000, 2),
      },
      {
        key: 'chat:b1',
        botId: 'b1',
        golemName: 'Nimbus',
        kind: 'chat',
        title: 'Hello',
        provider: 'echo',
        model: null,
        firstAt: '2026-12-03T07:00:00.000Z',
        lastAt: '2026-12-03T07:00:00.000Z',
        ...unknown,
      },
    ],
    daily: [
      { day: '2026-12-01', ...spent(2_000, 400) },
      { day: '2026-12-02', ...spent(10_000, 3_000, 2) },
      { day: '2026-12-03', ...unknown },
    ],
    hourly: [
      { hour: '2026-12-01T10', ...spent(2_000, 400) },
      { hour: '2026-12-02T07', ...spent(10_000, 3_000, 2) },
      { hour: '2026-12-03T07', ...unknown },
    ],
    byKind: [
      { kind: 'routine', sessions: 1, ...spent(10_000, 3_000, 2) },
      { kind: 'chat', sessions: 2, ...spent(2_000, 400, 2) },
    ],
    sessionCount: 3,
  };
}

class FakePort {
  readonly asked: TokenUsagePeriod[] = [];
  readonly filters: (TokenUsageFilter | undefined)[] = [];
  nothing = false;
  readonly queries: TokenUsageSessionQuery[] = [];
  sessions(query: TokenUsageSessionQuery): Observable<TokenUsageSessionPage> {
    this.queries.push(query);
    if (this.forbidden) {
      return throwError(() => new GatewayRequestError('forbidden', 'Your account cannot do that'));
    }
    const all: TokenUsageSession[] = sortSessions(report('all').sessions, {
      key: query.sort,
      descending: query.descending,
    });
    return of({
      period: query.period,
      total: all.length,
      offset: query.offset,
      snapshot: 7,
      sessions: all.slice(query.offset, query.offset + query.limit),
    });
  }
  forbidden = false;
  failing = false;
  pending: Subject<TokenUsageReport> | null = null;
  report(period: TokenUsagePeriod, filter?: TokenUsageFilter): Observable<TokenUsageReport> {
    this.asked.push(period);
    this.filters.push(filter);
    if (this.nothing) {
      const none = { ...spent(0, 0, 0), inputTokens: null, outputTokens: null, totalTokens: null };
      return of({
        ...report(period),
        totals: none,
        byProvider: [],
        sessions: [],
        daily: [],
        hourly: [],
        byKind: [],
        sessionCount: 0,
      });
    }
    if (this.forbidden) {
      return throwError(() => new GatewayRequestError('forbidden', 'Your account cannot do that'));
    }
    if (this.failing) {
      return throwError(() => new Error('The gateway is unreachable'));
    }
    return this.pending ?? of(report(period));
  }
}

function setup(fake = new FakePort()): {
  fixture: ComponentFixture<UsageSection>;
  fake: FakePort;
  host: HTMLElement;
} {
  TestBed.configureTestingModule({
    imports: [UsageSection],
    providers: [
      { provide: GatewayConnection, useValue: { activeId: signal('server-1') } },
      {
        provide: ProviderUsageFacade,
        useValue: {
          providers: signal([
            {
              id: 'antigravity',
              label: 'Antigravity',
              state: 'ok',
              message: null,
              windows: [],
              groups: [
                { label: 'Gemini', windows: [{ id: '5h', usedPercent: 80, resetsAt: null }] },
                { label: 'Claude', windows: [{ id: '5h', usedPercent: 95, resetsAt: null }] },
              ],
            },
          ]),
          loading: signal(false),
          error: signal(null),
          signIn: signal(null),
          reload: () => undefined,
        },
      },
    ],
  });
  TestBed.overrideComponent(UsageSection, {
    set: {
      providers: [
        TokenUsageFacade,
        LoadTokenUsageUseCase,
        LoadTokenUsageSessionsUseCase,
        { provide: TokenUsagePort, useValue: fake },
      ],
    },
  });
  const fixture = TestBed.createComponent(UsageSection);
  fixture.detectChanges();
  return { fixture, fake, host: fixture.nativeElement as HTMLElement };
}

function text(host: HTMLElement, selector: string): string[] {
  return [...host.querySelectorAll(selector)].map((node) => node.textContent?.trim() ?? '');
}

beforeEach(() => {
  localStorage.removeItem(usageFilterKey);
});

describe('Settings › Usage', () => {
  it('shows independent plan quotas above the filtered token history', () => {
    const { host, fixture } = setup();
    expect(host.querySelector('fauve-provider-usage [popover]')).toBeNull();
    expect(text(host, '.providers h2')).toEqual(['Provider quotas']);
    expect(text(host, '.family')).toEqual(['Gemini', 'Claude']);
    expect(host.querySelector('.meter.warn')?.getAttribute('aria-label')).toBe(
      'Antigravity Gemini 5h',
    );
    expect(host.querySelector('.meter.hot')?.getAttribute('aria-label')).toBe(
      'Antigravity Claude 5h',
    );
    host.querySelector<HTMLButtonElement>('[data-usage-type="routines"]')!.click();
    fixture.detectChanges();
    expect(text(host, '.meter .left')).toEqual(['20% left', '5% left']);
  });

  it('separates the headline numbers from the token mix and keeps unreported counts unknown', () => {
    const { host, fake } = setup();
    expect(fake.asked).toEqual(['30d']);
    expect(text(host, '[data-kpi] dd')).toEqual(['15.4k', '4', '3', '5.1k']);
    expect(text(host, '[data-part] .value')).toEqual(['12k', '3.4k', 'unknown', 'unknown']);
    expect(text(host, 'fauve-usage-composition .big')).toEqual(['—']);
    expect(host.textContent).toContain('1 turn of 4 came from a provider that reports no usage');
  });

  it('folds only leading idle days, restores the full period and keeps today at 24 hours', () => {
    const { fixture, host } = setup();
    const buckets = () => [...host.querySelectorAll('[data-bucket]')];
    const earlier = host.querySelector<HTMLButtonElement>('.earlier')!;
    const compact = buckets();
    expect(compact.length).toBeGreaterThanOrEqual(7);
    expect(compact.length).toBeLessThan(12);
    expect(earlier.getAttribute('aria-expanded')).toBe('false');
    earlier.click();
    fixture.detectChanges();
    expect(buckets().length).toBeGreaterThanOrEqual(30);
    expect(buckets().slice(-compact.length)).toEqual(compact);
    expect(
      buckets()
        .slice(0, -compact.length)
        .every((day) => day.getAttribute('title')?.includes('0 turns')),
    ).toBe(true);
    earlier.click();
    fixture.detectChanges();
    expect(buckets()).toEqual(compact);
    host.querySelector<HTMLButtonElement>('.switch button:last-child')!.click();
    fixture.detectChanges();
    expect(buckets()).toHaveLength(24);
    expect(host.querySelector('.earlier')).toBeNull();
  });

  it('keeps a reported zero in the mix without adding an arc', () => {
    const fake = new FakePort();
    fake.report = (period) => {
      const data = report(period);
      return of({ ...data, totals: { ...data.totals, cacheWriteTokens: 0 } });
    };
    const { host } = setup(fake);
    expect(text(host, '[data-part="cacheWrite"] .value')).toEqual(['0']);
    expect(text(host, '[data-part="cacheRead"] .value')).toEqual(['unknown']);
    expect(host.querySelectorAll('fauve-usage-composition .arc')).toHaveLength(2);
  });

  it('measures a costly session against the whole period even when only one session is listed', () => {
    const fake = new FakePort();
    fake.report = (period) => {
      const data = report(period);
      return of({ ...data, sessions: data.sessions.slice(0, 1) });
    };
    const { host } = setup(fake);
    expect(text(host, '.costs .share')).toEqual(['16%']);
  });

  it('draws the charts of the period from the report', () => {
    const { host } = setup();
    const busy = [...host.querySelectorAll('fauve-usage-timeline [data-bucket]')].filter(
      (bar) => bar.querySelector('.seg') !== null,
    );
    expect(busy.length).toBeGreaterThanOrEqual(1);
    expect(busy.every((bar) => bar.querySelectorAll('.seg').length === 2)).toBe(true);
    expect(busy[0]?.getAttribute('title')).toMatch(/Input: .*\nOutput: /);
    expect(text(host, 'fauve-usage-composition [data-part] .name')).toEqual([
      'Input',
      'Output',
      'Cache read',
      'Cache write',
    ]);
    expect(host.querySelectorAll('fauve-usage-heatmap .map .cell')).toHaveLength(7 * 24);
    expect(
      host.querySelectorAll('fauve-usage-heatmap .map .cell:not([data-level="0"])').length,
    ).toBe(2);
    const ranking = (heading: string): string[] => {
      const panel = [...host.querySelectorAll('fauve-usage-ranking')].find((node) =>
        node.querySelector('h3')?.textContent?.includes(heading),
      );
      return [...(panel?.querySelectorAll('.name') ?? [])].map((node) => node.textContent ?? '');
    };
    expect(ranking('By provider')).toEqual(['claude', 'echo']);
    expect(host.querySelectorAll('fauve-usage-ranking .harness-logo')).toHaveLength(2);
    expect(host.querySelector('[data-rank="claude"] .harness-logo-claude')).not.toBeNull();
    expect(text(host, 'fauve-usage-golem-filter .golem-tag-name')).toEqual(['Nimbus']);
    expect(ranking('Chats, sessions and routines')).toEqual(['Routine', 'Chat']);
    expect(ranking('Costliest sessions')).toEqual(['Plan the trip', 'Morning news', 'Hello']);
  });

  it('lists today’s sessions as compact rows, the costliest first and an unknown one last', () => {
    const { fixture, host, fake } = setup();
    expect(fake.queries[0]).toMatchObject({
      period: 'all',
      sort: 'tokens',
      descending: true,
      offset: 0,
      limit: 100,
    });
    expect(new Date(fake.queries[0]?.since ?? '').getHours()).toBe(0);
    expect(host.querySelector('[data-usage-today-count]')?.textContent?.trim()).toBe('3 sessions');
    const titles = (): string[] => text(host, '[data-usage-session] .title');
    expect(titles()).toEqual(['Morning news', 'Plan the trip', 'Hello']);
    expect(text(host, '[data-session-tokens]')).toEqual(['13k', '2.4k', 'unknown']);
    expect(host.querySelector<HTMLElement>('[data-session-tokens]')?.title).toBe('13,000 tokens');
    expect(text(host, '[data-usage-session] .tag')).toEqual(['Routine', 'Chat', 'Chat']);
    expect(text(host, '[data-usage-session] .who')[0]).toMatch(/^Nimbus · Dec \d{1,2}, /);
    expect(host.querySelector('[data-session-detail]')).toBeNull();
    expect(host.textContent).not.toContain('sonnet');
    const sortButton = (label: string): HTMLButtonElement =>
      [...host.querySelectorAll<HTMLButtonElement>('.today .sorts button')].find((button) =>
        button.textContent?.trim().startsWith(label),
      )!;
    expect(sortButton('Tokens').getAttribute('aria-pressed')).toBe('true');
    sortButton('Tokens').click();
    fixture.detectChanges();
    expect(titles()).toEqual(['Plan the trip', 'Morning news', 'Hello']);
    expect(sortButton('Tokens').textContent?.trim()).toBe('Tokens↑');
    sortButton('Session').click();
    fixture.detectChanges();
    expect(titles()).toEqual(['Hello', 'Morning news', 'Plan the trip']);
    expect(sortButton('Session').getAttribute('aria-pressed')).toBe('true');
    expect(sortButton('Tokens').getAttribute('aria-pressed')).toBe('false');
    expect(fake.queries.at(-1)).toMatchObject({ sort: 'title', descending: false });
  });

  it('opens a session’s details under its row, one at a time', () => {
    const { fixture, host } = setup();
    const rows = (): HTMLButtonElement[] => [
      ...host.querySelectorAll<HTMLButtonElement>('[data-session-toggle]'),
    ];
    const [morning, plan] = rows();
    expect(morning?.getAttribute('aria-expanded')).toBe('false');
    plan!.click();
    fixture.detectChanges();
    const detail = host.querySelector<HTMLElement>('[data-session-detail]');
    expect(plan!.getAttribute('aria-expanded')).toBe('true');
    expect(plan!.getAttribute('aria-controls')).toBe(detail?.id);
    expect(detail?.getAttribute('aria-labelledby')).toBe(plan!.id);
    expect(detail?.closest('[data-usage-session]')).toBe(plan!.closest('[data-usage-session]'));
    const fact = (label: string): string =>
      host.querySelector(`[data-fact="${label}"] dd`)?.textContent?.trim() ?? '';
    expect(fact('Model')).toBe('sonnet');
    expect(fact('Provider')).toBe('claude');
    expect(detail?.querySelector('[data-fact="Provider"] .harness-logo-claude')).not.toBeNull();
    expect(fact('Input')).toBe('2k');
    expect(fact('Output')).toBe('400');
    expect(fact('Cache read')).toBe('unknown');

    morning!.click();
    fixture.detectChanges();
    expect(host.querySelectorAll('[data-session-detail]')).toHaveLength(1);
    expect(plan!.getAttribute('aria-expanded')).toBe('false');
    expect(morning!.getAttribute('aria-expanded')).toBe('true');
    expect(fact('Turns')).toBe('2');

    morning!.click();
    fixture.detectChanges();
    expect(host.querySelector('[data-session-detail]')).toBeNull();
  });

  it('closes the open session on Escape and puts the focus back on its row', () => {
    const { fixture, host } = setup();
    const row = host.querySelector<HTMLButtonElement>('[data-session-toggle]')!;
    row.click();
    fixture.detectChanges();
    host
      .querySelector('[data-session-detail]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(host.querySelector('[data-session-detail]')).toBeNull();
    expect(document.activeElement).toBe(row);
  });

  it('reads the period the owner picks', () => {
    const { fixture, fake, host } = setup();
    const button = [...host.querySelectorAll<HTMLButtonElement>('.periods button')].find(
      (entry) => entry.textContent?.trim() === '7 days',
    )!;
    button.click();
    fixture.detectChanges();
    expect(fake.asked).toEqual(['30d', '7d']);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    button.click();
    expect(fake.asked).toEqual(['30d', '7d']);
  });

  it('keeps the previous report while the next one loads', () => {
    const { fixture, fake, host } = setup();
    fake.pending = new Subject<TokenUsageReport>();
    host.querySelectorAll<HTMLButtonElement>('.periods button')[2]?.click();
    fixture.detectChanges();
    expect(host.querySelector('.dash.busy')).not.toBeNull();
    fake.pending.next(report('all'));
    fake.pending.complete();
    fixture.detectChanges();
    expect(host.querySelector('.dash.busy')).toBeNull();
  });

  it('tells a member the usage is the owner’s, and shows an error otherwise', () => {
    const member = new FakePort();
    member.forbidden = true;
    const { host } = setup(member);
    expect(host.textContent).toContain('Only the owner of this server reads its usage.');
    expect(host.querySelector('[data-usage-sessions]')).toBeNull();
    expect(host.querySelector('fauve-provider-usage')).toBeNull();
    TestBed.resetTestingModule();
    const broken = new FakePort();
    broken.failing = true;
    const failed = setup(broken);
    expect(failed.host.querySelector('[role="alert"]')?.textContent).toContain('unreachable');
  });

  it('says so when no turn finished in the period', () => {
    const empty = new FakePort();
    empty.report = (period) => {
      empty.asked.push(period);
      return of({
        ...report(period),
        totals: { ...unknown, turns: 0, unknownTurns: 0 },
        byProvider: [],
        byGolem: [],
        sessions: [],
        daily: [],
      });
    };
    const { host } = setup(empty);
    expect(host.textContent).toContain('No golem turn finished in this period.');
    expect(host.querySelector('fauve-usage-timeline')).toBeNull();
  });

  it('opens every session of the period in a dialog, and closes it', () => {
    const { fixture, host, fake } = setup();
    expect(host.querySelector('[data-usage-dialog]')).toBeNull();
    host.querySelector<HTMLButtonElement>('[data-usage-show-all]')!.click();
    fixture.detectChanges();
    const dialog = host.querySelector('[data-usage-dialog]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('All sessions');
    expect(dialog?.textContent).toContain('30 days');
    expect(fake.queries.at(-1)).toMatchObject({
      period: '30d',
      sort: 'tokens',
      descending: true,
      offset: 0,
      limit: 200,
      snapshot: null,
    });
    dialog!.querySelector<HTMLButtonElement>('.close')!.click();
    dialog!.dispatchEvent(new Event('close'));
    fixture.detectChanges();
    expect(host.querySelector('[data-usage-dialog]')).toBeNull();
  });

  describe('filters (ADR 0268)', () => {
    function click(host: HTMLElement, selector: string): void {
      const button = host.querySelector<HTMLButtonElement>(selector);
      expect(button, selector).not.toBeNull();
      button!.click();
    }

    function kept(): unknown {
      return JSON.parse(localStorage.getItem(usageFilterKey) ?? 'null');
    }

    it('shows sessions and routines, unfiltered, until the owner picks', () => {
      const { host, fake } = setup();
      expect(fake.filters).toEqual([{ type: 'all', golems: [] }]);
      expect(host.querySelector('[data-usage-type="all"]')?.getAttribute('aria-pressed')).toBe(
        'true',
      );
      expect(host.querySelector('[data-usage-active-filter]')).toBeNull();
      expect(host.querySelector('[data-usage-all-golems]')?.getAttribute('aria-pressed')).toBe(
        'true',
      );
    });

    it('reads the report and today’s sessions again for the type picked, and keeps it', () => {
      const { fixture, host, fake } = setup();
      click(host, '[data-usage-type="routines"]');
      fixture.detectChanges();
      expect(fake.filters.at(-1)).toEqual({ type: 'routines', golems: [] });
      expect(fake.queries.at(-1)).toMatchObject({ type: 'routines', golems: [] });
      expect(host.querySelector('[data-usage-type="routines"]')?.getAttribute('aria-pressed')).toBe(
        'true',
      );
      expect(host.querySelector('[data-usage-active-filter]')?.textContent).toContain(
        'Routines only',
      );
      expect(kept()).toEqual({ type: 'routines', golems: {} });
      const reads = fake.filters.length;
      click(host, '[data-usage-type="routines"]');
      expect(fake.filters.length).toBe(reads);
    });

    it('filters by a golem clicked in By golem, with its tag, and adds and drops golems', () => {
      const { fixture, host, fake } = setup();
      const row = host.querySelector<HTMLElement>('[data-usage-golem="b1"]');
      expect(row?.getAttribute('aria-pressed')).toBe('false');
      expect(row?.querySelector('.golem-tag fauve-bot-avatar[data-bot-id="b1"]')).not.toBeNull();
      expect(row?.style.getPropertyValue('--bot-edge')).toMatch(/^#/);
      row!.click();
      fixture.detectChanges();
      expect(fake.filters.at(-1)).toEqual({ type: 'all', golems: ['b1'] });
      expect(fake.queries.at(-1)).toMatchObject({ golems: ['b1'] });
      expect(host.querySelector('[data-usage-golem="b1"]')?.getAttribute('aria-pressed')).toBe(
        'true',
      );
      expect(host.querySelector('[data-usage-all-golems]')?.getAttribute('aria-pressed')).toBe(
        'false',
      );
      const picked = host.querySelector('[data-usage-active-filter] [data-usage-picked="b1"]');
      expect(picked?.textContent).toContain('Nimbus');
      expect(kept()).toEqual({ type: 'all', golems: { 'server-1': ['b1'] } });

      click(host, '[data-usage-golem="b1"]');
      fixture.detectChanges();
      expect(fake.filters.at(-1)).toEqual({ type: 'all', golems: [] });
      expect(kept()).toEqual({ type: 'all', golems: {} });
    });

    it('combines the type and the golems, and All golems keeps the type', () => {
      const { fixture, host, fake } = setup();
      click(host, '[data-usage-type="sessions"]');
      fixture.detectChanges();
      click(host, '[data-usage-golem="b1"]');
      fixture.detectChanges();
      expect(fake.filters.at(-1)).toEqual({ type: 'sessions', golems: ['b1'] });
      expect(fake.queries.at(-1)).toMatchObject({ type: 'sessions', golems: ['b1'] });
      click(host, '[data-usage-all-golems]');
      fixture.detectChanges();
      expect(fake.filters.at(-1)).toEqual({ type: 'sessions', golems: [] });
      click(host, '[data-usage-golem="b1"]');
      fixture.detectChanges();
      click(host, '[data-usage-clear-filter]');
      fixture.detectChanges();
      expect(fake.filters.at(-1)).toEqual({ type: 'all', golems: [] });
      expect(host.querySelector('[data-usage-active-filter]')).toBeNull();
    });

    it('opens the dialog on the filtered sessions', () => {
      const { fixture, host, fake } = setup();
      click(host, '[data-usage-type="routines"]');
      fixture.detectChanges();
      click(host, '[data-usage-golem="b1"]');
      fixture.detectChanges();
      click(host, '[data-usage-show-all]');
      fixture.detectChanges();
      expect(fake.queries.at(-1)).toMatchObject({ type: 'routines', golems: ['b1'] });
    });

    it('comes back with the filter kept for this server', () => {
      localStorage.setItem(
        usageFilterKey,
        JSON.stringify({ type: 'routines', golems: { 'server-1': ['b1'], other: ['zz'] } }),
      );
      const { host, fake } = setup();
      expect(fake.filters).toEqual([{ type: 'routines', golems: ['b1'] }]);
      expect(fake.queries[0]).toMatchObject({ type: 'routines', golems: ['b1'] });
      expect(host.querySelector('[data-usage-golem="b1"]')?.getAttribute('aria-pressed')).toBe(
        'true',
      );
    });

    it('says clearly when nothing matches, and keeps the golems to pick from', () => {
      const fake = new FakePort();
      fake.nothing = true;
      localStorage.setItem(
        usageFilterKey,
        JSON.stringify({ type: 'routines', golems: { 'server-1': ['b1'] } }),
      );
      const { fixture, host } = setup(fake);
      const empty = host.querySelector('[data-usage-empty-filter]');
      expect(empty?.textContent).toContain('Nothing matches these filters');
      expect(empty?.textContent).toContain('Routines · Nimbus');
      expect(empty?.textContent).toContain('in the last 30 days');
      expect(host.querySelector('fauve-usage-timeline')).toBeNull();
      expect(host.querySelector('fauve-usage-kpis')).toBeNull();
      expect(host.querySelector('[data-usage-golem="b1"]')).not.toBeNull();
      expect(host.textContent).not.toContain('No golem turn finished in this period.');
      fake.nothing = false;
      empty!.querySelector<HTMLButtonElement>('button')!.click();
      fixture.detectChanges();
      expect(host.querySelector('[data-usage-empty-filter]')).toBeNull();
      expect(host.querySelector('fauve-usage-timeline')).not.toBeNull();
    });
  });
});
