import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Approval, ApprovalDecisionName } from '@fauve/shared';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ApprovalCard } from '@/modules/bots/presentation/approval-card/approval-card.component';

const approval: Approval = {
  id: 'cccccccc-dddd-4eee-8fff-111111111111',
  botId: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  action: 'write_file',
  riskLevel: 'medium',
  argsSummary: 'write_file notes/hello.txt (5 bytes)',
  status: 'pending',
  createdAt: '2026-11-03T21:00:00.000Z',
  expiresAt: '2026-11-03T21:05:00.000Z',
  decidedAt: null,
};

const idle = { decisionsHeld: signal(false) };

describe('ApprovalCard', () => {
  it('takes no decision while the click that answered the last request can still land', () => {
    const decide = vi.fn();
    const decisionsHeld = signal(true);
    TestBed.configureTestingModule({
      providers: [{ provide: BotsFacade, useValue: { decide, decisionsHeld } }],
    });
    const fixture = TestBed.createComponent(ApprovalCard);
    fixture.componentRef.setInput('approval', approval);
    fixture.detectChanges();
    const buttons = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')];
    expect(buttons).toHaveLength(3);
    for (const button of buttons) button.click();
    expect(decide).not.toHaveBeenCalled();

    decisionsHeld.set(false);
    fixture.detectChanges();
    buttons[0]?.click();
    expect(decide).toHaveBeenCalledExactlyOnceWith(approval.id, 'approve_once');
  });

  it('keeps buttons disabled while this approval decision is in flight', () => {
    const decide = vi.fn();
    const decidingIds = signal<ReadonlySet<string>>(new Set([approval.id]));
    TestBed.configureTestingModule({
      providers: [
        {
          provide: BotsFacade,
          useValue: { decide, decisionsHeld: signal(false), decidingIds },
        },
      ],
    });
    const fixture = TestBed.createComponent(ApprovalCard);
    fixture.componentRef.setInput('approval', approval);
    fixture.detectChanges();
    const buttons = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')];
    for (const button of buttons) {
      expect(button.disabled).toBe(true);
      button.click();
    }
    expect(decide).not.toHaveBeenCalled();

    decidingIds.set(new Set());
    fixture.detectChanges();
    buttons[0]?.click();
    expect(decide).toHaveBeenCalledExactlyOnceWith(approval.id, 'approve_once');
  });

  it('shows the request and posts each decision for it', () => {
    const decisions: [string, ApprovalDecisionName][] = [];
    TestBed.configureTestingModule({
      providers: [
        {
          provide: BotsFacade,
          useValue: {
            ...idle,
            decide: (id: string, decision: ApprovalDecisionName) => decisions.push([id, decision]),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(ApprovalCard);
    fixture.componentRef.setInput('approval', approval);
    fixture.detectChanges();
    const card: HTMLElement = fixture.nativeElement;
    expect(card.textContent).toContain('write_file notes/hello.txt (5 bytes)');
    expect(card.textContent).toContain('Write file');
    expect(card.textContent).not.toContain('risk');
    for (const button of card.querySelectorAll('button')) {
      button.click();
    }
    expect(decisions).toEqual([
      [approval.id, 'approve_once'],
      [approval.id, 'deny'],
      [approval.id, 'always_allow'],
    ]);
  });

  it('explains which Coder permission is remembered without showing its internal key', () => {
    TestBed.configureTestingModule({ providers: [{ provide: BotsFacade, useValue: idle }] });
    const fixture = TestBed.createComponent(ApprovalCard);
    const card: HTMLElement = fixture.nativeElement;
    for (const [kind, title] of [
      ['launch', 'Start a coding session'],
      ['execute', 'Run a command'],
    ]) {
      const hash = 'a'.repeat(32);
      fixture.componentRef.setInput('approval', {
        ...approval,
        action: 'agent_tool_coder_' + kind + '_' + hash,
      });
      fixture.detectChanges();
      expect(card.querySelector('h2')?.textContent).toContain(title);
      expect(card.querySelector('.approval-hint')?.textContent).toContain('this destination');
      expect(card.textContent).not.toContain(hash);
    }
  });

  it.each([
    ['bot_delete', 'Delete agent'],
    ['channel_delete', 'Delete channel'],
    ['medic_admin', 'Medic admin'],
    ['board_coder', 'Board coder'],
    ['agent_browser_reclaim', 'Browser reclaim'],
    ['plugin_proposal', 'Plugin proposal'],
    ['agenda_invite', 'Agenda invite'],
    ['app_settings', 'App settings'],
  ])('shows %s with only one-time decisions', (action, title) => {
    TestBed.configureTestingModule({ providers: [{ provide: BotsFacade, useValue: idle }] });
    const fixture = TestBed.createComponent(ApprovalCard);
    const argsSummary = 'Permanently delete "Ledger"? This cannot be undone.';
    fixture.componentRef.setInput('approval', { ...approval, action, argsSummary });
    fixture.detectChanges();
    const card: HTMLElement = fixture.nativeElement;
    expect(card.textContent).toContain(title);
    expect(card.querySelector('.approval-args')?.textContent).toBe(argsSummary);
    expect(
      [...card.querySelectorAll('button')].map((button) => button.textContent?.trim()),
    ).toEqual(['Approve once', 'Deny']);
  });

  it('keeps the lines of a bot_create draft', () => {
    TestBed.configureTestingModule({ providers: [{ provide: BotsFacade, useValue: idle }] });
    const fixture = TestBed.createComponent(ApprovalCard);
    const argsSummary =
      'bot_create: "Ledger"\nDescription: "Tracks spending"\nInstructions:\nYou log.';
    fixture.componentRef.setInput('approval', { ...approval, action: 'bot_create', argsSummary });
    fixture.detectChanges();
    const args: HTMLElement = fixture.nativeElement.querySelector('.approval-args');
    expect(args.textContent).toBe(argsSummary);
    expect(getComputedStyle(args).whiteSpace).toBe('pre-wrap');
  });

  it('keeps each scope label of a memory note on its own line, so a forged one cannot hide', () => {
    TestBed.configureTestingModule({ providers: [{ provide: BotsFacade, useValue: idle }] });
    const fixture = TestBed.createComponent(ApprovalCard);
    const argsSummary = 'memory_note:\n[all golems] Prefers tea.\n[this golem] Likes rain.';
    fixture.componentRef.setInput('approval', { ...approval, action: 'memory_note', argsSummary });
    fixture.detectChanges();
    const args: HTMLElement = fixture.nativeElement.querySelector('.approval-args');
    expect(args.textContent).toContain('\n[this golem] Likes rain.');
    expect(getComputedStyle(args).whiteSpace).toBe('pre-wrap');
  });

  it('names the card and each of its buttons after the request', () => {
    TestBed.configureTestingModule({ providers: [{ provide: BotsFacade, useValue: idle }] });
    const fixture = TestBed.createComponent(ApprovalCard);
    fixture.componentRef.setInput('approval', approval);
    fixture.detectChanges();
    const card: HTMLElement = fixture.nativeElement.querySelector('section.approval');
    expect(card?.getAttribute('aria-label')).toBe('Approval: write_file notes/hello.txt (5 bytes)');
    const names = [...(card?.querySelectorAll('button') ?? [])].map((button) =>
      button.getAttribute('aria-label'),
    );
    expect(names).toEqual([
      'Approve once: write_file notes/hello.txt (5 bytes)',
      'Deny: write_file notes/hello.txt (5 bytes)',
      'Always allow: write_file notes/hello.txt (5 bytes)',
    ]);
    expect(card?.querySelector('button')?.textContent?.trim()).toBe('Approve once');
  });

  it('cuts a long request short in that name, never splitting a surrogate pair', () => {
    TestBed.configureTestingModule({ providers: [{ provide: BotsFacade, useValue: idle }] });
    const fixture = TestBed.createComponent(ApprovalCard);
    const argsSummary = `memory_note: ${'Prefers tea over coffee. '.repeat(3)}`;
    fixture.componentRef.setInput('approval', { ...approval, action: 'memory_note', argsSummary });
    fixture.detectChanges();
    const card: HTMLElement = fixture.nativeElement.querySelector('section.approval');
    const name = card?.getAttribute('aria-label') ?? '';
    expect(name.startsWith('Approval: memory_note: ')).toBe(true);
    expect(name.endsWith('…')).toBe(true);
    expect(name.length).toBeLessThanOrEqual('Approval: '.length + 81);
  });

  it("names an agent's tool call plainly and folds its raw arguments", () => {
    TestBed.configureTestingModule({ providers: [{ provide: BotsFacade, useValue: idle }] });
    const fixture = TestBed.createComponent(ApprovalCard);
    fixture.componentRef.setInput('approval', {
      ...approval,
      action: 'agent_tool_other',
      riskLevel: 'high',
      argsSummary: 'agent_tool_other: execute [code="await tools.x()"]',
    });
    fixture.detectChanges();
    const card: HTMLElement = fixture.nativeElement;
    expect(card.querySelector('h2')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Use a tool execute',
    );
    expect(card.textContent).not.toContain('agent_tool_other');
    expect(card.textContent).not.toContain('high');
    const more = card.querySelector('details');
    expect(more?.hasAttribute('open')).toBe(false);
    expect(more?.querySelector('.approval-args')?.textContent).toBe(
      'execute [code="await tools.x()"]',
    );
  });
});
