import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Subject, of, type Observable } from 'rxjs';
import type { Approval } from '@fauve/shared';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { NotchFacade } from '@/modules/bots/application/facades/notch.facade';
import type { Bot, ChatMessage } from '@/modules/bots/core/models/bot.model';
import { NotchPort, type NotchEvent } from '@/modules/bots/core/ports/notch.port';
import type { Attention, NotchNotice } from '@/modules/bots/core/rules/notch-notice';

const fixer: Bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Bug Fixer',
  createdAt: '2026-11-03T21:00:00.000Z',
  pinned: false,
  group: null,
  description: null,
  lastMessage: null,
  unread: false,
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
  lastMessageAt: null,
  position: 0,
};
const scout: Bot = { ...fixer, id: '7f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Scout' };

const reply: ChatMessage = {
  id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
  botId: fixer.id,
  role: 'assistant',
  content: 'Fixed it.',
  createdAt: '2026-11-03T21:06:01.000Z',
  sourceDeviceId: null,
  screenshotId: null,
};

const approval: Approval = {
  id: 'cccccccc-dddd-4eee-8fff-111111111111',
  botId: fixer.id,
  action: 'write_file',
  riskLevel: 'high',
  argsSummary: 'write_file notes/hello.txt (5 bytes)',
  status: 'pending',
  createdAt: '2026-11-03T21:06:00.000Z',
  expiresAt: '2026-11-03T21:07:00.000Z',
  decidedAt: null,
};

class FakeNotch extends NotchPort {
  supported = true;
  focused = false;
  readonly shown: NotchNotice[] = [];
  hides = 0;
  readonly stream = new Subject<NotchEvent>();

  available(): boolean {
    return this.supported;
  }

  windowFocused(): Observable<boolean> {
    return of(this.focused);
  }

  show(notice: NotchNotice): Observable<void> {
    this.shown.push(notice);
    return of(undefined);
  }

  hide(): Observable<void> {
    this.hides += 1;
    return of(undefined);
  }

  events(): Observable<NotchEvent> {
    return this.stream.asObservable();
  }
}

class FakeBots {
  readonly attention = new Subject<Attention>();
  readonly approvalSettled = new Subject<string>();
  readonly bots = signal<Bot[]>([fixer, scout]);
  readonly selectedBotId = signal<string | null>(scout.id);
  readonly calls: string[] = [];

  selectBot(botId: string): void {
    this.calls.push(`select ${botId}`);
    this.selectedBotId.set(botId);
  }

  replyTo(message: ChatMessage | null): void {
    this.calls.push(`replyTo ${message === null ? 'none' : message.id}`);
  }

  send(content: string): void {
    this.calls.push(`send ${content}`);
  }
}

describe('NotchFacade', () => {
  let notch: FakeNotch;
  let bots: FakeBots;
  let navigations: string[];
  let url: string;

  beforeEach(() => {
    notch = new FakeNotch();
    bots = new FakeBots();
    navigations = [];
    url = '/';
    TestBed.configureTestingModule({
      providers: [
        NotchFacade,
        { provide: CompanionFacade, useValue: null },
        { provide: NotchPort, useValue: notch },
        { provide: BotsFacade, useValue: bots },
        {
          provide: Router,
          useValue: {
            get url() {
              return url;
            },
            navigateByUrl: (to: string) => {
              navigations.push(to);
              url = to;
              return Promise.resolve(true);
            },
          },
        },
      ],
    });
  });

  it('shows a reply or an approval in the notch while the app is in the background', () => {
    TestBed.inject(NotchFacade).start();
    bots.attention.next({ kind: 'reply', botId: fixer.id, message: reply });
    bots.attention.next({ kind: 'approval', botId: fixer.id, approval });
    expect(notch.shown).toEqual([
      { botId: fixer.id, name: 'Bug Fixer', appearance: null, kind: 'reply', text: 'Fixed it.' },
      {
        botId: fixer.id,
        name: 'Bug Fixer',
        appearance: null,
        kind: 'approval',
        text: 'write_file notes/hello.txt (5 bytes)',
      },
    ]);
    bots.approvalSettled.next('other-approval-id');
    expect(notch.hides).toBe(0);
    bots.approvalSettled.next(approval.id);
    expect(notch.hides).toBe(1);
  });

  it('lets the companion speak for the golems behind it', () => {
    TestBed.overrideProvider(CompanionFacade, { useValue: { golem: () => scout } });
    TestBed.inject(NotchFacade).start();
    bots.attention.next({ kind: 'reply', botId: fixer.id, message: reply });
    bots.attention.next({ kind: 'approval', botId: fixer.id, approval });
    bots.attention.next({ kind: 'reply', botId: scout.id, message: reply });
    expect(notch.shown.map((notice) => [notice.name, notice.kind])).toEqual([
      ['Scout', 'approval'],
      ['Scout', 'reply'],
    ]);
  });

  it('lets a golem behind the companion answer the owner who wrote to it', () => {
    TestBed.overrideProvider(CompanionFacade, { useValue: { golem: () => scout } });
    TestBed.inject(NotchFacade).start();
    bots.attention.next({ kind: 'reply', botId: fixer.id, message: reply, direct: true });
    expect(notch.shown).toEqual([
      { botId: fixer.id, name: 'Bug Fixer', appearance: null, kind: 'reply', text: 'Fixed it.' },
    ]);
  });

  it("follows each golem's notification level, and the gateway's verdict on a reply", () => {
    bots.bots.set([
      { ...fixer, notificationLevel: 'sparse' },
      { ...scout, notificationLevel: 'none' },
    ]);
    TestBed.inject(NotchFacade).start();
    bots.attention.next({ kind: 'reply', botId: fixer.id, message: reply, notify: false });
    bots.attention.next({ kind: 'reply', botId: fixer.id, message: reply, notify: true });
    bots.attention.next({ kind: 'approval', botId: fixer.id, approval });
    bots.attention.next({ kind: 'reply', botId: scout.id, message: reply });
    bots.attention.next({ kind: 'approval', botId: scout.id, approval: { ...approval } });
    expect(notch.shown.map((notice) => [notice.name, notice.kind])).toEqual([
      ['Bug Fixer', 'reply'],
      ['Bug Fixer', 'approval'],
    ]);
  });

  it('stays quiet while the owner is looking at the app, or for a golem it does not know', () => {
    TestBed.inject(NotchFacade).start();
    notch.focused = true;
    bots.attention.next({ kind: 'reply', botId: fixer.id, message: reply });
    notch.focused = false;
    bots.attention.next({ kind: 'reply', botId: 'gone', message: reply });
    expect(notch.shown).toEqual([]);
  });

  it('listens to nothing outside the desktop shell', () => {
    notch.supported = false;
    TestBed.inject(NotchFacade).start();
    bots.attention.next({ kind: 'reply', botId: fixer.id, message: reply });
    notch.stream.next({ type: 'reply', payload: { botId: fixer.id, text: 'hi' } });
    expect(notch.shown).toEqual([]);
    expect(bots.calls).toEqual([]);
  });

  it('sends a reply typed in the pill to its own golem, as a fresh message', () => {
    TestBed.inject(NotchFacade).start();
    notch.stream.next({ type: 'reply', payload: { botId: fixer.id, text: ' on it ' } });
    expect(bots.calls).toEqual([`select ${fixer.id}`, 'replyTo none', 'send on it']);
  });

  it('does not reopen the golem that is already open before sending', () => {
    TestBed.inject(NotchFacade).start();
    notch.stream.next({ type: 'reply', payload: { botId: scout.id, text: 'ok' } });
    expect(bots.calls).toEqual(['replyTo none', 'send ok']);
  });

  it('drops a reply to an unknown golem or with no text', () => {
    TestBed.inject(NotchFacade).start();
    notch.stream.next({ type: 'reply', payload: { botId: 'gone', text: 'hi' } });
    notch.stream.next({ type: 'reply', payload: { botId: fixer.id, text: '  ' } });
    notch.stream.next({ type: 'reply', payload: 'nonsense' });
    expect(bots.calls).toEqual([]);
  });

  it('opens the chat of the golem the pill names, from Settings too', async () => {
    url = '/settings';
    TestBed.inject(NotchFacade).start();
    notch.stream.next({ type: 'open', payload: { botId: fixer.id } });
    await Promise.resolve();
    expect(navigations).toEqual(['/']);
    expect(bots.calls).toEqual([`select ${fixer.id}`]);

    notch.stream.next({ type: 'open', payload: { botId: 'gone' } });
    await Promise.resolve();
    expect(bots.calls).toHaveLength(1);
  });

  it('hides the pill once the owner comes back to the app', () => {
    TestBed.inject(NotchFacade).start();
    notch.stream.next({ type: 'focus' });
    expect(notch.hides).toBe(1);
  });

  it('starts once however many pages ask', () => {
    const facade = TestBed.inject(NotchFacade);
    facade.start();
    facade.start();
    bots.attention.next({ kind: 'reply', botId: fixer.id, message: reply });
    expect(notch.shown).toHaveLength(1);
  });
});
