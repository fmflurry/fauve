import type { AgentSummary, BotContext, ModelList } from '@fauve/shared';
import { Component, input, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { doctorGolemId, mascotAppearance, type Bot } from '@fauve/shared';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import type { BotContextView } from '@/modules/bots/core/ports/bot-context.port';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import type { BotUpdate } from '@/modules/bots/core/ports/update-bot.port';
import { FallbackChoicesFacade } from '@/modules/bots/application/facades/fallback-choices.facade';
import { ContextGaugeFacade } from '@/modules/bots/application/facades/context-gauge.facade';
import { BotPanel } from '@/modules/bots/presentation/bot-panel/bot-panel.component';
import { ContextDetail } from '@/modules/bots/presentation/context-detail/context-detail.component';

const nimbus: Bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-11-03T21:00:00.000Z',
  pinned: false,
  group: null,
  description: null,
  appearance: null,
  agent: null,
  model: null,
  effort: null,
  notificationLevel: 'full',
  notificationGuidance: null,
  providerFallback: null,
  providerFallbacks: null,
  orchestration: null,
  contextCompactAt: null,
  contextAutoCompact: true,
  capabilities: ['bots'],
  lastMessage: null,
  unread: false,
  lastMessageAt: null,
  position: 0,
};

class PanelFacade {
  readonly bots = signal<Bot[]>([nimbus]);
  readonly selectedBotId = signal<string | null>(nimbus.id);
  readonly context = signal<BotContextView>({
    memory: 'No memory yet',
    skills: 'No skills',
    mcp: 'No MCP servers',
    browserPhase: 'closed',
    workspace: 'No workspace files',
    routines: [],
  });
  readonly botModelLabel = signal('Claude · Opus · Medium');
  readonly models = signal<ModelList | null>(null);
  readonly agents = signal<AgentSummary[]>([]);
  readonly updates: { id: string; patch: BotUpdate }[] = [];

  failNext = false;
  readonly deleteAsks: string[] = [];

  askDelete(bot: Bot): void {
    this.deleteAsks.push(bot.name);
  }

  updateBot(id: string, patch: BotUpdate, onFailed?: () => void, onSettled?: () => void): void {
    this.updates.push({ id, patch });
    if (this.failNext) {
      onFailed?.();
    } else {
      onSettled?.();
    }
  }
}

@Component({ selector: 'fauve-context-detail', template: '' })
class StubContextDetail {
  readonly kind = input.required<string>();
  readonly botId = input.required<string | null>();
  readonly embedded = input(false);
  readonly focusSkill = input<string | null>(null);
}

const gauge = signal<BotContext | null>(null);

const serverFallbacks = [{ agent: 'opencode', model: 'opencode-go/kimi', effort: null }];

function fallbackChoices(loaded = true) {
  const serverList = signal<typeof serverFallbacks | null>(loaded ? serverFallbacks : null);
  const choices = {
    agents: signal([
      { id: 'opencode', label: 'OpenCode', installed: true, installHint: null },
      { id: 'codex', label: 'Codex', installed: true, installHint: null },
    ]),
    serverList,
    serverRead: signal(loaded),
    serverError: signal(false),
    defaultAgent: signal<string | null>(null),
    loads: 0,
    list: () => null,
    want: () => undefined,
    load: () => {
      choices.loads += 1;
    },
  };
  return choices;
}

describe('BotPanel', () => {
  let facade: PanelFacade;

  beforeEach(() => {
    localStorage.clear();
    facade = new PanelFacade();
    gauge.set(null);
    TestBed.configureTestingModule({
      providers: [
        { provide: BotsFacade, useValue: facade },
        { provide: FallbackChoicesFacade, useValue: fallbackChoices() },
        { provide: ContextGaugeFacade, useValue: { context: gauge } },
      ],
    });
    TestBed.overrideComponent(BotPanel, {
      remove: { imports: [ContextDetail] },
      add: { imports: [StubContextDetail] },
    });
  });

  it('on a phone, closes the sheet on a long swipe down its grabber, and not on a short one', () => {
    const sidebar = TestBed.inject(SidebarState);
    sidebar.phone.set(true);
    sidebar.openPanel('golem');
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const grabber = root.querySelector<HTMLElement>('.grabber');
    expect(grabber).not.toBeNull();
    const swipe = (to: number): void => {
      grabber?.dispatchEvent(pointer('pointerdown', 100));
      grabber?.dispatchEvent(pointer('pointermove', to));
      expect(root.style.transform).toBe(`translateY(${to - 100}px)`);
      grabber?.dispatchEvent(pointer('pointerup', to));
      expect(root.style.transform).toBe('');
    };
    swipe(150);
    expect(sidebar.panelOpen()).toBe(true);
    const second = pointer('pointerdown', 100);
    Object.assign(second, { isPrimary: false });
    grabber?.dispatchEvent(second);
    grabber?.dispatchEvent(pointer('pointerup', 300));
    expect(sidebar.panelOpen()).toBe(true);
    swipe(200);
    expect(sidebar.panelOpen()).toBe(false);
  });

  it('has no grabber on a wide screen', () => {
    TestBed.inject(SidebarState).phone.set(false);
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.grabber')).toBeNull();
  });

  it('opens on the golem settings tab, listing each part as a row in its group', () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const tabs = [...root.querySelectorAll('.tabs [data-tab]')].map((button) =>
      button.getAttribute('data-tab'),
    );
    expect(tabs).toEqual(['golem']);
    expect(root.querySelector('.tabs [data-tab="golem"]')?.textContent?.trim()).toBe(
      'Agent settings',
    );
    expect(root.querySelector('[aria-label="Agent settings"]')).not.toBeNull();
    expect([...root.querySelectorAll('h3')].map((node) => node.textContent?.trim())).toEqual([
      'Behaves',
      'Brain',
      'Built-in tools',
      'Knows',
      'Does',
    ]);
    const rows = [...root.querySelectorAll('.rows button')].map((button) =>
      button.getAttribute('data-kind'),
    );
    expect(rows).toEqual([
      'notify',
      'fallback',
      'sessions',
      'context',
      'model',
      'memory',
      'skills',
      'workspace',
      'routines',
      'browser',
      'mcp',
    ]);
    expect(root.querySelector('input[autocomplete="off"][value="0 * * * *"]')).toBeNull();
    expect(root.textContent).not.toContain('Create routine');
  });

  it('shows what the golem runs in a Model row that opens the top bar model menu', () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const row = () => root.querySelector<HTMLButtonElement>('[data-kind="model"]');
    expect(row()?.textContent).toContain('Claude · Opus · Medium');
    expect(row()?.getAttribute('popovertarget')).toBe('fauve-model-menu');
    expect(row()?.disabled).toBe(true);
    expect(row()?.querySelector('.harness-logo-other')).not.toBeNull();

    facade.bots.set([{ ...nimbus, agent: 'claude' }]);
    facade.agents.set([{ id: 'claude', label: 'Claude Code', installed: true } as AgentSummary]);
    fixture.detectChanges();
    expect(row()?.disabled).toBe(false);
    expect(row()?.querySelector('.harness-logo-claude')).not.toBeNull();

    facade.botModelLabel.set('');
    fixture.detectChanges();
    expect(row()).toBeNull();
  });

  it('opens a row as its own tab, remembers it, and closing it goes back to the settings', () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    root.querySelector<HTMLButtonElement>('[data-kind="memory"]')?.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.tab()).toBe('memory');
    expect(root.querySelector('fauve-context-detail')).not.toBeNull();
    expect(root.querySelector('.tabs [data-tab="memory"]')).not.toBeNull();
    expect(localStorage.getItem('fauve.panelTab')).toBe('memory');

    root.querySelector<HTMLButtonElement>('[aria-label="Close Memory tab"]')?.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.tab()).toBe('golem');
    expect(root.querySelector('.tabs [data-tab="memory"]')).toBeNull();
  });

  it('moves focus to the tab now in view when a row opens a part or the open tab closes', async () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    document.body.append(root);
    root.querySelector<HTMLButtonElement>('[data-kind="skills"]')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(root.querySelector('.tabs [data-tab="skills"]'));

    root.querySelector<HTMLButtonElement>('[aria-label="Close Skills tab"]')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(root.querySelector('.tabs [data-tab="golem"]'));

    const sidebar = TestBed.inject(SidebarState);
    sidebar.setPanelTab('memory');
    sidebar.setPanelTab('skills');
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('[aria-label="Close Memory tab"]')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(root.querySelector('.tabs [data-tab="skills"]'));
    root.remove();
  });

  it('lists every part in the + menu, marks the one in view, and opens a pick as a tab', () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const items = () => [...root.querySelectorAll<HTMLButtonElement>('#fauve-panel-parts button')];
    expect(items()).toHaveLength(7);
    expect(items().some((item) => item.textContent?.includes('Approvals'))).toBe(false);
    expect(items()[0]?.getAttribute('aria-current')).toBe('true');
    items()
      .find((item) => item.textContent?.includes('Routines'))
      ?.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.tab()).toBe('routines');
    expect(root.querySelector('.tabs [data-tab="routines"]')).not.toBeNull();
    const current = items().find((item) => item.getAttribute('aria-current') === 'true');
    expect(current?.textContent).toContain('Routines');
  });

  it('ends with Delete golem…, which asks first, and never offers it for Docteur Golem', () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const remove = [...root.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Delete agent…',
    );
    remove?.click();
    expect(facade.deleteAsks).toEqual(['Nimbus']);
    facade.bots.set([{ ...nimbus, id: doctorGolemId, name: 'Docteur Golem' }]);
    facade.selectedBotId.set(doctorGolemId);
    fixture.detectChanges();
    expect(root.textContent).not.toContain('Delete agent…');
  });

  it('shows each behavior on one row with its pick, and its choices in the menu the row opens', () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const row = (kind: string) =>
      root.querySelector<HTMLButtonElement>(`.rows [data-kind="${kind}"]`);
    const text = (node: Element | null) =>
      [...(node?.querySelectorAll('.label, .summary') ?? [])]
        .map((span) => span.textContent?.trim())
        .join(' ');
    const menu = (kind: string) =>
      root.querySelector<HTMLElement>(`#${row(kind)?.getAttribute('popovertarget')}`);
    expect(text(row('notify'))).toBe('Notifications Full');
    expect(text(row('fallback'))).toBe('Fallback As the server says');
    expect(text(row('sessions'))).toBe('Messages As the server says');
    expect(text(row('context'))).toBe('Context 80%');
    for (const kind of ['notify', 'fallback', 'sessions', 'context']) {
      expect(menu(kind)?.hasAttribute('popover')).toBe(true);
      expect(menu(kind)?.querySelector('[role="radiogroup"]')).not.toBeNull();
    }
    expect(menu('notify')?.textContent).toContain(
      'It decides which replies are worth it; it still asks when it needs you',
    );

    facade.bots.set([
      { ...nimbus, notificationLevel: 'sparse', providerFallback: false, orchestration: true },
    ]);
    fixture.detectChanges();
    expect(text(row('notify'))).toBe('Notifications Sparse');
    expect(text(row('fallback'))).toBe('Fallback Stop');
    expect(text(row('sessions'))).toBe('Messages Several sessions');
  });

  it('opens a behavior menu under its row, as wide as the row', () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const row = root.querySelector<HTMLButtonElement>('.rows [data-kind="sessions"]');
    const menu = root.querySelector<HTMLElement>('#fauve-sessions-menu');
    if (row === null || menu === null) {
      throw new Error('no Messages row or menu');
    }
    row.getBoundingClientRect = () => new DOMRect(40, 100, 240, 36);
    row.click();
    expect(menu.style.left).toBe('40px');
    expect(menu.style.width).toBe('240px');
    expect(menu.style.top).toBe('140px');
    expect(menu.style.bottom).toBe('auto');
    expect(menu.style.maxHeight).toBe(`${window.innerHeight - 136 - 12}px`);

    row.getBoundingClientRect = () => new DOMRect(40, window.innerHeight - 50, 240, 36);
    row.click();
    expect(menu.style.top).toBe('auto');
    expect(menu.style.bottom).toBe('54px');
    expect(menu.style.maxHeight).toBe(`${window.innerHeight - 50 - 12}px`);
  });

  it('closes a behavior menu on a click or Enter, and keeps it while arrow keys move the pick', () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const menu = root.querySelector<HTMLElement>('#fauve-notify-menu');
    if (menu === null) {
      throw new Error('no notifications menu');
    }
    menu.hidePopover = vi.fn();
    const none = menu.querySelector<HTMLInputElement>('input[value="none"]');
    none?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    expect(menu.hidePopover).not.toHaveBeenCalled();
    none?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(menu.hidePopover).toHaveBeenCalledTimes(1);
    none?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(menu.hidePopover).toHaveBeenCalledTimes(2);
  });

  it('closes the behavior menus when the panel scrolls or the window resizes', () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const menus = [...root.querySelectorAll<HTMLElement>('.choice-menu')];
    expect(menus).toHaveLength(4);
    for (const menu of menus) {
      menu.hidePopover = vi.fn();
    }
    root.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('resize'));
    for (const menu of menus) {
      expect(menu.hidePopover).toHaveBeenCalledTimes(2);
    }
  });

  it("titles a golem's own fallback list", () => {
    facade.bots.set([{ ...nimbus, providerFallback: true }]);
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect([...root.querySelectorAll('h3')].map((node) => node.textContent?.trim())).toContain(
      'Its fallback list',
    );
  });

  it('sets how the golem notifies, and asks a sparse golem when to', () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const group = root.querySelector('[role="radiogroup"]');
    expect(group?.getAttribute('aria-labelledby')).toBe('fauve-notify-heading');
    const radio = (level: string): HTMLInputElement | null =>
      root.querySelector<HTMLInputElement>(`input[type="radio"][value="${level}"]`);
    expect(radio('full')?.checked).toBe(true);
    expect(root.textContent).not.toContain('When to notify you');

    radio('sparse')?.click();
    expect(facade.updates).toEqual([{ id: nimbus.id, patch: { notificationLevel: 'sparse' } }]);

    facade.bots.set([{ ...nimbus, notificationLevel: 'sparse' }]);
    fixture.detectChanges();
    const guidance = root.querySelector<HTMLTextAreaElement>('.guidance textarea');
    expect(guidance?.maxLength).toBe(500);
    if (guidance === null) {
      throw new Error('no guidance field');
    }
    guidance.value = '  Only when a payment fails  ';
    guidance.dispatchEvent(new Event('change'));
    guidance.value = '   ';
    guidance.dispatchEvent(new Event('change'));
    expect(facade.updates.slice(1)).toEqual([
      { id: nimbus.id, patch: { notificationGuidance: 'Only when a payment fails' } },
    ]);

    facade.bots.set([
      { ...nimbus, notificationLevel: 'sparse', notificationGuidance: 'Only failures' },
    ]);
    fixture.detectChanges();
    guidance.value = '';
    guidance.dispatchEvent(new Event('change'));
    expect(facade.updates.at(-1)).toEqual({
      id: nimbus.id,
      patch: { notificationGuidance: null },
    });
  });

  it('lists the built-in tools as switches, and saves the whole list on a change', () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const list = root.querySelector('ul.capabilities');
    expect(list?.getAttribute('aria-labelledby')).toBe('fauve-capabilities-heading');
    expect(root.querySelector('#fauve-capabilities-heading')?.textContent).toBe('Built-in tools');
    const box = (capability: string): HTMLInputElement | null =>
      root.querySelector<HTMLInputElement>(`[data-capability="${capability}"] input`);
    expect(
      [...root.querySelectorAll('[data-capability]')].map((row) =>
        row.getAttribute('data-capability'),
      ),
    ).toEqual(['bots', 'browser', 'computer', 'board']);
    expect(box('bots')?.checked).toBe(true);
    expect(box('browser')?.checked).toBe(false);
    expect(box('browser')?.getAttribute('role')).toBe('switch');
    expect(root.querySelector('[data-capability="tab"]')).toBeNull();
    expect(root.querySelector('[data-capability="computer"]')?.textContent).toContain(
      "Owner's computers",
    );

    box('browser')?.click();
    expect(facade.updates).toEqual([
      { id: nimbus.id, patch: { capabilities: ['bots', 'browser'] } },
    ]);
    facade.bots.set([{ ...nimbus, capabilities: ['bots', 'browser'] }]);
    fixture.detectChanges();
    box('bots')?.click();
    expect(facade.updates.at(-1)).toEqual({
      id: nimbus.id,
      patch: { capabilities: ['browser'] },
    });
  });

  it('puts a switch back when its change fails to save', () => {
    facade.failNext = true;
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const browser = root.querySelector<HTMLInputElement>('[data-capability="browser"] input');
    browser?.click();
    fixture.detectChanges();
    expect(facade.updates).toEqual([
      { id: nimbus.id, patch: { capabilities: ['bots', 'browser'] } },
    ]);
    expect(browser?.checked).toBe(false);
    expect(browser?.disabled).toBe(false);
  });

  it('checks the saved level again when the new one fails to save', () => {
    facade.failNext = true;
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const radio = (level: string): HTMLInputElement | null =>
      root.querySelector<HTMLInputElement>(`input[type="radio"][value="${level}"]`);
    radio('none')?.click();
    expect(facade.updates).toEqual([{ id: nimbus.id, patch: { notificationLevel: 'none' } }]);
    expect(radio('none')?.checked).toBe(false);
    expect(radio('full')?.checked).toBe(true);
  });

  it('follows the server on sessions until the golem chooses for itself', () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const group = root.querySelector('[aria-labelledby="fauve-sessions-heading"]');
    expect(group?.getAttribute('role')).toBe('radiogroup');
    const radio = (choice: string): HTMLInputElement | null =>
      root.querySelector<HTMLInputElement>(
        `input[name="fauve-sessions-choice"][value="${choice}"]`,
      );
    expect(radio('server')?.checked).toBe(true);
    radio('on')?.click();
    expect(facade.updates).toEqual([{ id: nimbus.id, patch: { orchestration: true } }]);
    facade.bots.set([{ ...nimbus, orchestration: true }]);
    fixture.detectChanges();
    expect(radio('on')?.checked).toBe(true);
    radio('off')?.click();
    expect(facade.updates.at(-1)).toEqual({ id: nimbus.id, patch: { orchestration: false } });
    facade.bots.set([{ ...nimbus, orchestration: false }]);
    fixture.detectChanges();
    radio('server')?.click();
    expect(facade.updates.at(-1)).toEqual({ id: nimbus.id, patch: { orchestration: null } });
    const sent = facade.updates.length;
    radio('off')?.click();
    expect(facade.updates).toHaveLength(sent);
  });

  it('compacts at 80% until the golem picks another threshold or turns it off', () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const group = root.querySelector('[aria-labelledby="fauve-context-heading"]');
    expect(group?.getAttribute('role')).toBe('radiogroup');
    const radio = (choice: string): HTMLInputElement | null =>
      root.querySelector<HTMLInputElement>(`input[name="fauve-context-choice"][value="${choice}"]`);
    expect(
      [...root.querySelectorAll<HTMLInputElement>('input[name="fauve-context-choice"]')].map(
        (input) => input.value,
      ),
    ).toEqual(['off', '60', '75', '80', '85', '90']);
    expect(radio('80')?.checked).toBe(true);

    radio('60')?.click();
    expect(facade.updates).toEqual([
      { id: nimbus.id, patch: { contextAutoCompact: true, contextCompactAt: 60 } },
    ]);
    facade.bots.set([{ ...nimbus, contextCompactAt: 60 }]);
    fixture.detectChanges();
    expect(radio('60')?.checked).toBe(true);
    const summary = (): string | undefined =>
      root.querySelector('.rows [data-kind="context"] .summary')?.textContent?.trim();
    expect(summary()).toBe('60%');

    radio('off')?.click();
    expect(facade.updates.at(-1)).toEqual({ id: nimbus.id, patch: { contextAutoCompact: false } });
    facade.bots.set([{ ...nimbus, contextCompactAt: 60, contextAutoCompact: false }]);
    fixture.detectChanges();
    expect(summary()).toBe('Off');
    radio('80')?.click();
    expect(facade.updates.at(-1)).toEqual({
      id: nimbus.id,
      patch: { contextAutoCompact: true, contextCompactAt: null },
    });
  });

  it('checks the saved context choice again when the new one fails to save', () => {
    facade.failNext = true;
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const radio = (choice: string): HTMLInputElement | null =>
      root.querySelector<HTMLInputElement>(`input[name="fauve-context-choice"][value="${choice}"]`);
    radio('90')?.click();
    expect(radio('80')?.checked).toBe(true);
    expect(radio('90')?.checked).toBe(false);
  });

  it('shows the context setting read-only to a member who may not change the golem', () => {
    gauge.set({
      usedTokens: 12_000,
      budgetTokens: 50_000,
      windowTokens: null,
      threshold: 80,
      autoCompact: true,
      compacting: false,
      lastCompactedAt: null,
      lastError: null,
      canCompact: false,
    });
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const row = root.querySelector<HTMLButtonElement>('.rows [data-kind="context"]');
    expect(row?.disabled).toBe(true);
    expect(row?.querySelector('.summary')?.textContent?.trim()).toBe('80%');
    root.querySelector<HTMLInputElement>('input[name="fauve-context-choice"][value="60"]')?.click();
    expect(facade.updates).toEqual([]);
  });

  it("follows the server's provider fallback until the golem picks its own list", () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const group = root.querySelector('[aria-labelledby="fauve-fallback-heading"]');
    expect(group?.getAttribute('role')).toBe('radiogroup');
    const radio = (choice: string): HTMLInputElement | null =>
      root.querySelector<HTMLInputElement>(
        `input[name="fauve-provider-fallback"][value="${choice}"]`,
      );
    expect(radio('server')?.checked).toBe(true);
    expect(root.querySelector('fauve-fallback-list')).toBeNull();

    radio('off')?.click();
    expect(facade.updates).toEqual([{ id: nimbus.id, patch: { providerFallback: false } }]);
    facade.bots.set([{ ...nimbus, providerFallback: false }]);
    fixture.detectChanges();
    expect(radio('off')?.checked).toBe(true);

    radio('own')?.click();
    expect(facade.updates.at(-1)).toEqual({ id: nimbus.id, patch: { providerFallback: true } });
    facade.bots.set([{ ...nimbus, providerFallback: true }]);
    fixture.detectChanges();
    expect(radio('own')?.checked).toBe(true);
    expect(root.querySelector<HTMLSelectElement>('[aria-label="Fallback provider 1"]')?.value).toBe(
      'opencode',
    );
    const remove = root.querySelector<HTMLButtonElement>('[aria-label="Remove fallback 1"]');
    remove?.click();
    expect(facade.updates.at(-1)).toEqual({
      id: nimbus.id,
      patch: { providerFallback: true, providerFallbacks: [] },
    });
    facade.bots.set([{ ...nimbus, providerFallback: true, providerFallbacks: [] }]);
    fixture.detectChanges();

    radio('server')?.click();
    expect(facade.updates.at(-1)).toEqual({
      id: nimbus.id,
      patch: { providerFallback: null, providerFallbacks: null },
    });
  });

  it("reads the server's list before showing it, and never saves a list it has not read", () => {
    const choices = fallbackChoices(false);
    TestBed.overrideProvider(FallbackChoicesFacade, { useValue: choices });
    facade.bots.set([{ ...nimbus, providerFallback: true }]);
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(choices.loads).toBeGreaterThan(0);
    expect(root.querySelector('fauve-fallback-list')).toBeNull();
    expect(root.textContent).toContain("Reading the server's fallback list");
    expect(facade.updates).toEqual([]);
    choices.serverList.set(serverFallbacks);
    fixture.detectChanges();
    expect(root.querySelector('fauve-fallback-list')).not.toBeNull();
  });

  it("shows the installed agents a golem turned on gets while the server's list is empty", () => {
    const choices = fallbackChoices();
    choices.serverList.set([]);
    TestBed.overrideProvider(FallbackChoicesFacade, { useValue: choices });
    facade.bots.set([{ ...nimbus, agent: 'claude', providerFallback: true }]);
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).not.toContain('Off: a failed provider');
    const agents = [...root.querySelectorAll<HTMLSelectElement>('select.agent')].map(
      (select) => select.value,
    );
    expect(agents).toEqual(['opencode', 'codex']);
  });

  it('says the server list could not be read instead of reading forever', () => {
    const choices = fallbackChoices(false);
    choices.serverError.set(true);
    TestBed.overrideProvider(FallbackChoicesFacade, { useValue: choices });
    facade.bots.set([{ ...nimbus, providerFallback: true }]);
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[role="alert"]')?.textContent).toContain(
      "The server's fallback list could not be read.",
    );
  });

  it('says an older server has no list instead of waiting for one', () => {
    const choices = fallbackChoices(false);
    choices.serverRead.set(true);
    TestBed.overrideProvider(FallbackChoicesFacade, { useValue: choices });
    facade.bots.set([{ ...nimbus, providerFallback: true }]);
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('fauve-fallback-list')).toBeNull();
    expect(root.textContent).toContain('This server is older: another installed provider answers.');
  });

  it('reads an older golem turned on, with no list of its own, as its own list', () => {
    facade.bots.set([{ ...nimbus, providerFallback: true }]);
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(
      root.querySelector<HTMLInputElement>('input[name="fauve-provider-fallback"][value="own"]')
        ?.checked,
    ).toBe(true);
    expect(root.querySelector('fauve-fallback-list')).not.toBeNull();
  });

  it('checks the saved fallback choice again when the new one fails to save', () => {
    facade.failNext = true;
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const radio = (choice: string): HTMLInputElement | null =>
      root.querySelector<HTMLInputElement>(
        `input[name="fauve-provider-fallback"][value="${choice}"]`,
      );
    radio('off')?.click();
    expect(facade.updates).toEqual([{ id: nimbus.id, patch: { providerFallback: false } }]);
    expect(radio('off')?.checked).toBe(false);
    expect(radio('server')?.checked).toBe(true);
  });

  it('has no Provider select: the model chip picks the provider, model, and effort', () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const labels = [...fixture.nativeElement.querySelectorAll('label')].map((node: Element) =>
      node.textContent?.trim(),
    );
    expect(labels.some((text: string | undefined) => text?.startsWith('Provider'))).toBe(false);
    expect(fixture.nativeElement.querySelector('select')).toBeNull();
  });

  it('stacks the tabs on more rows instead of hiding the ones that do not fit', () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const strip = (fixture.nativeElement as HTMLElement).querySelector('.tabs');
    expect(getComputedStyle(strip as Element).flexWrap).toBe('wrap');
  });
});

describe('BotPanel skill from the chat', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        { provide: BotsFacade, useValue: new PanelFacade() },
        { provide: FallbackChoicesFacade, useValue: fallbackChoices() },
        { provide: ContextGaugeFacade, useValue: { context: gauge } },
      ],
    });
    TestBed.overrideComponent(BotPanel, {
      remove: { imports: [ContextDetail] },
      add: { imports: [StubContextDetail] },
    });
  });

  it('opens Skills on the skill asked for, once', () => {
    TestBed.inject(SidebarState).openSkill('greet');
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(fixture.componentInstance.tab()).toBe('skills');
    expect(fixture.componentInstance.focusSkill()).toBe('greet');
    expect(root.querySelector('fauve-context-detail')).not.toBeNull();
    expect(TestBed.inject(SidebarState).skillRequest()).toBeNull();
    fixture.componentInstance.openTab('golem');
    expect(fixture.componentInstance.focusSkill()).toBeNull();
  });
});

describe('BotPanel style', () => {
  let facade: PanelFacade;

  beforeEach(() => {
    localStorage.clear();
    facade = new PanelFacade();
    gauge.set(null);
    TestBed.configureTestingModule({
      providers: [
        { provide: BotsFacade, useValue: facade },
        { provide: FallbackChoicesFacade, useValue: fallbackChoices() },
        { provide: ContextGaugeFacade, useValue: { context: gauge } },
      ],
    });
  });

  function rowButton(root: HTMLElement, label: string): HTMLButtonElement | undefined {
    return [...root.querySelectorAll('button')].find((node) =>
      node.textContent?.trim().startsWith(label),
    );
  }

  it('opens the style creator, saves the look once, and returns focus to its row', async () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('select option[value="tall"]')).toBeNull();
    rowButton(root, 'Customize style')?.click();
    fixture.detectChanges();
    expect(root.querySelector('fauve-style-creator')).not.toBeNull();
    expect(root.querySelector('[aria-label="Agent settings"]')).toBeNull();
    const shape = mascotAppearance(nimbus.id).shape === 'tall' ? 'wide' : 'tall';
    root.querySelector<HTMLInputElement>(`input[name="shape"][value="${shape}"]`)?.click();
    fixture.detectChanges();
    rowButton(root, 'Save')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(facade.updates).toHaveLength(1);
    expect(facade.updates[0]?.patch.appearance?.shape).toBe(shape);
    expect(root.querySelector('fauve-style-creator')).toBeNull();
    expect(document.activeElement).toBe(rowButton(root, 'Customize style'));
  });

  it('cancels without saving', () => {
    const fixture = TestBed.createComponent(BotPanel);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    rowButton(root, 'Customize style')?.click();
    fixture.detectChanges();
    rowButton(root, 'Cancel')?.click();
    fixture.detectChanges();
    expect(facade.updates).toEqual([]);
    expect(root.querySelector('fauve-style-creator')).toBeNull();
  });
});

function pointer(type: string, clientY: number): Event {
  const event = new Event(type);
  Object.assign(event, { pointerId: 1, clientY, isPrimary: true, button: 0 });
  return event;
}
