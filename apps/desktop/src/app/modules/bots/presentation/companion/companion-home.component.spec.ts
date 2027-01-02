import {
  Component,
  forwardRef,
  inject,
  input,
  output,
  signal,
  viewChild,
  type TemplateRef,
} from '@angular/core';
import { of, Subject } from 'rxjs';
import { GatewayConnection } from '@/connection/gateway-connection';
import { HostSetup } from '@/connection/host-setup';
import { ServerSettingsFacade } from '../../application/facades/server-settings.facade';
import { ProviderSignInFacade } from '../../application/facades/provider-sign-in.facade';
import { AgentSignInUseCase } from '../../application/use-cases/agent-sign-in.use-case';
import { ListAgentsUseCase } from '../../application/use-cases/list-agents.use-case';
import { LoadProviderUsageUseCase } from '../../application/use-cases/load-provider-usage.use-case';
import { InsightUseCase } from '../../application/use-cases/insight.use-case';
import { ChannelChanges } from '../../application/services/channel-changes';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import {
  felineAppearance,
  mascotAppearance,
  type Approval,
  type BotTurn,
  type Bot,
  type MascotAppearance,
  type Place,
} from '@fauve/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Preferences } from '@/core/preferences';
import { ScreenHistory } from '@/core/screen-history';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { SessionsFacade } from '@/modules/bots/application/facades/sessions.facade';
import {
  CompanionFacade,
  type CompanionStage,
} from '@/modules/bots/application/facades/companion.facade';
import { VoiceFacade, type CallGlance } from '@/modules/bots/application/facades/voice.facade';
import { WorkFacade } from '@/modules/bots/application/facades/work.facade';
import { PlaceRoute } from '@/modules/bots/application/services/place-route';
import type { ChatMessage } from '@/modules/bots/core/models/bot.model';
import type { Job } from '@/modules/bots/core/rules/companion';
import { companionStep } from '../../core/rules/companion-activity';
import { HomeViewState } from '@/modules/bots/core/rules/home-view';
import { MessageTarget } from '@/modules/bots/core/rules/message-target';
import { PlaceStage } from '@/modules/bots/core/rules/places';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import { ApprovalCard } from '@/modules/bots/presentation/approval-card/approval-card.component';
import { AwayRecap } from '@/modules/bots/presentation/away-recap/away-recap.component';
import { ChatPage } from '@/modules/bots/presentation/chat-page/chat-page.component';
import { SOLO_CHAT } from '@/modules/bots/presentation/chat-page/solo-chat';
import { CompanionWork } from '@/modules/bots/presentation/companion/companion-work.component';
import { Automations } from './automations.component';
import { PersonalFollowUps } from './personal-follow-ups.component';
import { CompanionResults } from './companion-results.component';
import { CompanionHome } from '@/modules/bots/presentation/companion/companion-home.component';
import { readPortrait } from '@/modules/bots/presentation/companion/portrait-album';
import { GolemStage } from '@/modules/bots/presentation/golem-stage/golem-stage.component';
import type { Spot } from '@/modules/bots/presentation/golem-stage/stage-frame';
import { PortraitStudio } from '@/modules/bots/presentation/golem-portrait/portrait-studio';
import { CallLine } from '@/modules/bots/presentation/voice-call/call-line';
import { UpdateBadge } from '@/modules/bots/presentation/update-badge/update-badge.component';

const mossId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const moss = {
  id: mossId,
  name: 'Moss',
  appearance: null,
  unread: false,
  lastMessageAt: null,
} as unknown as Bot;

@Component({ selector: 'fauve-golem-stage', template: '' })
class StageStub {
  readonly look = input.required<MascotAppearance>();
  readonly mood = input<string>('idle');
  readonly prop = input<string | null>(null);
  readonly spot = input<Spot>();
  readonly sparks = input<readonly unknown[]>([]);
  readonly tags = input(false);
  readonly rubble = input(false);
  readonly loudness = input<unknown>();
  readonly portrait = input(false);
  readonly resting = input(false);
  readonly phone = input(false);
  readonly sitter = input<MascotAppearance | null>(null);
  readonly portrayed = output<string>();
  readonly sketched = output<{ look: MascotAppearance; picture: string | null }>();
  readonly woke = output<void>();
  readonly chosen = output<string>();
}

const prefill = vi.fn();
@Component({
  selector: 'fauve-chat-page',
  template: '<input aria-label="Message" />',
  providers: [{ provide: ChatPage, useExisting: forwardRef(() => ChatStub) }],
})
class ChatStub {
  readonly prefill = prefill;
  readonly focusComposer = vi.fn();
}
@Component({ selector: 'fauve-approval-card', template: 'card' })
class CardStub {
  readonly approval = input.required<Approval>();
  readonly showActor = input(true);
}
@Component({ selector: 'fauve-away-recap', template: '' })
class RecapStub {
  readonly presented = input<unknown>();
}

const openRead = vi.fn();
const hasRead = signal(false);
@Component({
  selector: 'fauve-companion-results',
  template: '',
  providers: [{ provide: CompanionResults, useExisting: forwardRef(() => ResultsStub) }],
})
class ResultsStub {
  readonly visibleCount = signal(0);
  readonly results = signal([]);
  readonly reading = signal(false);
  readonly available = hasRead;
  readonly open = openRead;
}
@Component({ selector: 'fauve-personal-follow-ups', template: '' })
class FollowStub {}
@Component({ selector: 'fauve-automations', template: '' })
class AutomationStub {}
@Component({ selector: 'fauve-update-badge', template: '' })
class BadgeStub {}
@Component({ template: '<ng-template #panel>End call</ng-template>' })
class PanelLender {
  readonly panel = viewChild.required<TemplateRef<unknown>>('panel');
}
@Component({ selector: 'fauve-companion-work', template: '<h1>In hand</h1>' })
class WorkStub {
  readonly boardId = input<string>();
  readonly golem = input<string | null>(null);
  readonly closed = output<void>();
  readonly talk = output<void>();
  readonly ask = output<string>();
}
@Component({ selector: 'fauve-boards-stub', template: '<p class="boards">Website</p>' })
class BoardsStub {
  constructor() {
    inject(PlaceStage).talk.set({
      line: 'One card at work.',
      ideas: [{ label: 'Plan a project', text: 'Make a board for ' }],
    });
  }
}

const reply = (content: string, over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'r1',
  botId: mossId,
  role: 'assistant',
  content,
  createdAt: new Date(Date.now() + 1000).toISOString(),
  sourceDeviceId: null,
  screenshotId: null,
  ...over,
});

const inSeconds = (seconds: number): string => new Date(Date.now() + seconds * 1000).toISOString();

describe('CompanionHome', () => {
  const golem = signal<Bot | null>(moss);
  /** What this device keeps of the companion until its server answers. */
  const remembered = signal<Bot | null>(null);
  const server = signal('home http://mini');
  const stage = signal<CompanionStage>('ready');
  const jobs = signal<readonly Job[]>([]);
  const approvals = signal<readonly Approval[]>([]);
  const reshaping = signal(false);
  const awaken = vi.fn((_request: unknown, _done: () => void) => undefined);
  const messages = signal<readonly ChatMessage[]>([]);
  const places = new Map<string, Place>();
  const session = signal<string | null>(null);
  const queued = signal(new Map<string, unknown>());
  const liveApproval = signal<Approval | null>(null);
  const chatApprovals = signal<readonly Approval[]>([]);
  const openTurns = signal<readonly BotTurn[]>([]);
  const turnIds = signal<ReadonlySet<string>>(new Set());
  const sendingTurn = signal<{
    id: string;
    startedAt: number;
    boardId?: string;
    viewing?: Place;
    sessionId?: string;
  } | null>(null);
  const liveStatus = signal<string | null>(null);
  const statusSource = signal<'tool' | 'intent' | 'reasoning' | 'delta' | undefined>(undefined);
  const selectedBotId = signal<string | null>(null);
  const offline = signal(false);
  const connectionProblem = signal<string | null>(null);
  const signedOutAgent = signal<{ agent: string } | null>(null);
  const onCall = signal<CallGlance | null>(null);
  const selectBot = vi.fn((id: string) => selectedBotId.set(id));
  let fixture: ComponentFixture<CompanionHome>;
  const accounts = vi.fn();
  const loadSettings = vi.fn();

  beforeEach(async () => {
    localStorage.clear();
    vi.clearAllMocks();
    hasRead.set(false);
    accounts.mockReturnValue(of([]));
    golem.set(moss);
    remembered.set(null);
    server.set('home http://mini');
    stage.set('ready');
    jobs.set([]);
    approvals.set([]);
    reshaping.set(false);
    messages.set([]);
    queued.set(new Map());
    places.clear();
    session.set(null);
    liveApproval.set(null);
    chatApprovals.set([]);
    openTurns.set([]);
    turnIds.set(new Set());
    sendingTurn.set(null);
    liveStatus.set(null);
    statusSource.set(undefined);
    selectedBotId.set(null);
    offline.set(false);
    connectionProblem.set(null);
    signedOutAgent.set(null);
    onCall.set(null);
    TestBed.configureTestingModule({
      providers: [
        ChannelChanges,
        { provide: GatewayConnection, useValue: { activeId: signal('home') } },
        { provide: HostSetup, useValue: {} },
        {
          provide: ProviderSignInFacade,
          useValue: { signIn: signal(null), signedIn: new Subject(), cancel: vi.fn() },
        },
        { provide: LoadProviderUsageUseCase, useValue: { execute: accounts } },
        { provide: AgentSignInUseCase, useValue: {} },
        { provide: ListAgentsUseCase, useValue: {} },
        {
          provide: ServerSettingsFacade,
          useValue: {
            load: loadSettings,
            settings: signal({ defaultAgent: 'codex' }),
            agents: signal([
              { id: 'codex', label: 'Codex', installed: true, installHint: 'npm install codex' },
              {
                id: 'claude',
                label: 'Claude Code',
                installed: false,
                installHint: 'npm install claude',
              },
            ]),
            versions: signal([]),
            error: signal(null),
            installing: signal(null),
            installResult: signal(null),
          },
        },
        {
          provide: SessionsFacade,
          useValue: { filter: session, queued, clearFilter: () => session.set(null) },
        },
        { provide: InsightUseCase, useValue: { bookmarks: () => of([]) } },
        provideRouter([
          { path: 'boards', component: BoardsStub },
          { path: 'boards/:id', component: BoardsStub },
          { path: 'plugins', component: BoardsStub },
          { path: '**', children: [] },
        ]),
        {
          provide: CompanionFacade,
          useValue: {
            golem,
            stage,
            jobs,
            approvals,
            reshaping,
            awaken,
            face: () => golem() ?? remembered(),
            server,
            id: () => golem()?.id ?? null,
            manner: signal('Calm.'),
            ownerName: signal('Ada'),
            candidate: signal(null),
            busy: signal(false),
            error: signal(null),
            stopping: signal(new Set()),
            stop: vi.fn(),
          },
        },
        {
          provide: BotsFacade,
          useValue: {
            bots: signal([moss, { id: 'coder', name: 'Coder' }]),
            chipBots: signal([moss, { id: 'coder', name: 'Coder', appearance: null }]),
            messages,
            chatApprovals,
            messagePlace: (id: string) => places.get(id),
            liveApproval,
            turnIds,
            openTurns,
            selectedBotId,
            selectBot,
            offline,
            historyStatus: signal('ready'),
            connectionProblem,
            connectionStatus: signal('Connected to http://mini'),
            sendingTurn,
            statusSource,
            liveStatus,
            lastTurnResult: signal(null),
            signedOutFor: (place: Place | null, only: string | null) =>
              place || only ? null : signedOutAgent(),
          },
        },
        { provide: WorkFacade, useValue: {} },
        {
          provide: VoiceFacade,
          useValue: { onCall, phase: signal('idle'), loudness: () => null },
        },
      ],
    });
    TestBed.overrideComponent(CompanionHome, {
      remove: {
        imports: [
          GolemStage,
          ChatPage,
          ApprovalCard,
          AwayRecap,
          UpdateBadge,
          CompanionWork,
          CompanionResults,
          PersonalFollowUps,
          Automations,
        ],
      },
      add: {
        imports: [
          StageStub,
          ChatStub,
          CardStub,
          RecapStub,
          BadgeStub,
          WorkStub,
          ResultsStub,
          FollowStub,
          AutomationStub,
        ],
      },
    });
    await TestBed.compileComponents();
  });

  afterEach(() => vi.useRealTimers());

  function open(): HTMLElement {
    fixture = TestBed.createComponent(CompanionHome);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  const host = (): HTMLElement => fixture.nativeElement as HTMLElement;
  function press(label: string): void {
    const found = [...host().querySelectorAll('button')].find(
      (entry) => entry.textContent?.trim() === label || entry.getAttribute('aria-label') === label,
    );
    if (found === undefined) throw new Error(`no button ${label}`);
    found.click();
    fixture.detectChanges();
  }
  /** The way back to a place has the same words as its button in the dock. */
  function dock(label: string): void {
    const found = [
      ...host().querySelectorAll<HTMLButtonElement>('nav[aria-label="Places"] button'),
    ];
    const button = found.find((entry) => entry.textContent?.trim() === label);
    if (button === undefined) throw new Error(`no ${label} in the dock`);
    button.click();
    fixture.detectChanges();
  }
  const talking = (): boolean => host().classList.contains('talking');
  const words = (): string =>
    host().querySelector('.words')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

  it('links straight to Usage from the companion menu', () => {
    const menu = open().querySelector('#fauve-backstage');
    expect(menu?.querySelector('a[href="/settings?section=usage"]')?.textContent?.trim()).toBe(
      'Usage',
    );
  });

  it('keeps the mascot on the same session as the open private conversation', () => {
    const page = open();
    press('Open the conversation');
    session.set('one');
    turnIds.set(new Set([mossId]));
    sendingTurn.set({ id: 'foreign', sessionId: 'two', startedAt: Date.now() });
    liveStatus.set('Reading files');
    fixture.detectChanges();
    expect(page.querySelector('fauve-companion-activity')).toBeNull();
    expect(words()).not.toContain('Reading files');

    openTurns.set([
      {
        id: 'current',
        kind: 'chat',
        sessionId: 'one',
        label: 'Compare flights',
        status: 'Searching the web',
        startedAt: inSeconds(-2),
      },
    ]);
    fixture.detectChanges();
    expect(words()).toContain('Searching the web');
    expect(words()).not.toContain('Reading files');
    session.set('two');
    fixture.detectChanges();
    expect(words()).toContain('Reading files');
    expect(words()).not.toContain('Searching the web');
    press('Close the conversation');
    expect(session()).toBeNull();
  });

  it('keeps a queued receipt on folded Home until a worker picks up the request', () => {
    const page = open();
    messages.set([reply('Find a train', { role: 'user' })]);
    queued.set(new Map([['r1', {}]]));
    fixture.detectChanges();
    const receipt = () => page.querySelector('.companion-receipt')?.textContent;
    expect(receipt()).toContain('your turn');
    const task: BotTurn = { id: 'one', kind: 'chat', label: 'Work', startedAt: inSeconds(-2) };
    turnIds.set(new Set([mossId]));
    openTurns.set([task]);
    fixture.detectChanges();
    expect(receipt()).toContain('your turn');
    queued.set(new Map());
    openTurns.set([{ ...task, receipts: [{ messageId: 'r1', intent: 'Checking trains.' }] }]);
    fixture.detectChanges();
    expect(receipt()).toContain('Checking trains.');
    openTurns.set([]);
    turnIds.set(new Set());
    fixture.detectChanges();
    expect(receipt()).toBeUndefined();
  });

  it('shows only observed steps, counts from send and resets even on back-to-back requests', () => {
    vi.useFakeTimers();
    const page = open();
    const actor = fixture.debugElement.query(By.directive(StageStub)).injector.get(StageStub);
    const chip = () => page.querySelector('fauve-companion-activity button');
    turnIds.set(new Set([mossId]));
    sendingTurn.set({ id: 'first', startedAt: Date.now() });
    messages.set([reply('Find a train', { role: 'user' })]);
    fixture.detectChanges();
    expect(chip()).toBeNull();
    liveStatus.set('Searching the web');
    statusSource.set('tool');
    fixture.detectChanges();
    expect(actor.prop()).toBe('search');
    expect(chip()?.textContent).not.toContain('0 s');
    vi.advanceTimersByTime(4000);
    fixture.detectChanges();
    expect(chip()?.textContent).toContain('4 s');
    expect(words()).toContain('Searching the web');
    liveStatus.set('Reading the schedules');
    statusSource.set('intent');
    fixture.detectChanges();
    expect(actor.prop()).toBe('read');
    expect(chip()?.textContent).toContain('Search');
    expect(page.querySelectorAll('fauve-companion-activity li')).toHaveLength(2);
    TestBed.inject(Preferences).discreetGolems.set(true);
    fixture.detectChanges();
    expect(actor.prop()).toBeNull();
    expect(words()).toContain('Reading the schedules');
    sendingTurn.set({ id: 'second', startedAt: Date.now() });
    liveStatus.set('Waiting for a response');
    fixture.detectChanges();
    expect(words()).not.toContain('Searching the web');
    expect(chip()).toBeNull();
    expect(page.querySelector('fauve-companion-activity .seconds')).toBeNull();
    turnIds.set(new Set());
    sendingTurn.set(null);
    messages.set([reply('There is a direct train.')]);
    fixture.detectChanges();
    expect(chip()).toBeNull();
    expect(words()).toContain('There is a direct train.');
  });

  it('takes the thinking pose while reasoning and releases it when work starts', () => {
    open();
    const actor = fixture.debugElement.query(By.directive(StageStub)).injector.get(StageStub);
    turnIds.set(new Set([mossId]));
    sendingTurn.set({ id: 'first', startedAt: Date.now() });
    statusSource.set('reasoning');
    liveStatus.set('Réflexion…');
    fixture.detectChanges();
    expect(actor.mood()).toBe('thinking');
    expect(actor.prop()).toBeNull();
    statusSource.set('tool');
    liveStatus.set('Reading a file');
    fixture.detectChanges();
    expect(actor.mood()).toBe('working');
    expect(actor.prop()).toBe('read');
  });

  it('keeps a laptop out for a processing step until the reply or discreet mode', () => {
    vi.useFakeTimers();
    open();
    const actor = fixture.debugElement.query(By.directive(StageStub)).injector.get(StageStub);
    turnIds.set(new Set([mossId]));
    sendingTurn.set({ id: 'photo', startedAt: Date.now() });
    statusSource.set('intent');
    liveStatus.set('Compression de la photo sous 5 Mo');
    fixture.detectChanges();
    expect(actor.prop()).toBe('laptop');
    vi.advanceTimersByTime(22000);
    fixture.detectChanges();
    expect(words()).toContain('Compression de la photo sous 5 Mo');
    expect(actor.prop()).toBe('laptop');
    const discreet = TestBed.inject(Preferences).discreetGolems;
    discreet.set(true);
    fixture.detectChanges();
    expect(actor.prop()).toBeNull();
    discreet.set(false);
    statusSource.set('delta');
    fixture.detectChanges();
    expect(actor.prop()).toBe('write');
    sendingTurn.set(null);
    turnIds.set(new Set());
    fixture.detectChanges();
    expect(actor.prop()).toBeNull();
  });

  it('shows the hourglass only after three uninterrupted seconds of explicit waiting', () => {
    vi.useFakeTimers();
    open();
    const actor = fixture.debugElement.query(By.directive(StageStub)).injector.get(StageStub);
    turnIds.set(new Set([mossId]));
    sendingTurn.set({ id: 'first', startedAt: Date.now() });
    messages.set([reply('Find a train', { role: 'user' })]);
    statusSource.set('tool');
    const show = (text: string, elapsed: number) => {
      liveStatus.set(text);
      fixture.detectChanges();
      vi.advanceTimersByTime(elapsed);
      fixture.detectChanges();
      return actor.prop();
    };
    expect(show('Running a command', 8000)).toBe('laptop');
    expect(show('Waiting for a response', 2999)).toBeNull();
    expect(show('Reading a file', 1000)).toBe('read');
    expect(show('En attente du serveur', 2999)).toBeNull();
    expect(show('En attente du serveur', 1)).toBe('hourglass');
    sendingTurn.set({ id: 'second', startedAt: Date.now() });
    expect(show('En attente du serveur', 0)).toBeNull();
    expect(show('En attente du serveur', 3000)).toBe('hourglass');
    expect(show('Searching the web', 0)).toBe('search');
  });

  it('keeps a quiet wait truthful and caps the history before yielding to the reply', () => {
    vi.useFakeTimers();
    const page = open();
    const actor = fixture.debugElement.query(By.directive(StageStub)).injector.get(StageStub);
    const question = reply('Find a train', { role: 'user' });
    turnIds.set(new Set([mossId]));
    sendingTurn.set({ id: 'request', startedAt: Date.now() });
    messages.set([question]);
    fixture.detectChanges();
    vi.advanceTimersByTime(2999);
    fixture.detectChanges();
    expect(page.querySelector('fauve-companion-activity button')).toBeNull();
    vi.advanceTimersByTime(1);
    fixture.detectChanges();
    expect(page.querySelector('fauve-companion-activity .seconds')?.textContent).toBe('3 s');
    expect(page.querySelector('fauve-companion-activity button')).toBeNull();
    expect(actor.prop()).toBeNull();
    expect(page.querySelectorAll('fauve-companion-activity li')).toHaveLength(0);
    statusSource.set('intent');
    for (let i = 1; i <= 30; i++) {
      liveStatus.set('Reading page ' + i);
      fixture.detectChanges();
    }
    statusSource.set('tool');
    fixture.detectChanges();
    const steps = page.querySelectorAll('fauve-companion-activity li');
    expect(steps).toHaveLength(23);
    expect(steps[0].textContent).toContain('Reading page 29');
    expect(steps[22].textContent).toContain('Reading page 7');
    statusSource.set('delta');
    messages.set([question, reply('Here are your trains.')]);
    fixture.detectChanges();
    expect(actor.prop()).toBe('write');
    expect(page.querySelector('fauve-companion-activity')).toBeNull();
    expect(words()).toContain('Here are your trains.');
  });

  it('recovers the actual server activity without a local stream and never replays the preview', () => {
    const page = open();
    const actor = fixture.debugElement.query(By.directive(StageStub)).injector.get(StageStub);
    const turn: BotTurn = {
      id: 'continued',
      kind: 'chat',
      label: 'Session',
      startedAt: inSeconds(-9),
      status: 'Recherche sur le web',
      preview: 'private prompt',
    };
    turnIds.set(new Set([mossId]));
    openTurns.set([turn]);
    fixture.detectChanges();
    expect(page.querySelector('fauve-companion-activity p')?.textContent).toContain(
      'Recherche sur le web',
    );
    expect(words()).not.toContain('private prompt');
    expect(words()).toContain('9 s');
    expect(actor.prop()).toBe('search');
    openTurns.set([{ ...turn, status: 'Lecture des résultats' }]);
    fixture.detectChanges();
    expect(actor.prop()).toBe('read');
    expect(words()).toContain('Recherche');
    openTurns.set([{ ...turn, status: 'Session: Compression de la photo sous 5 Mo' }]);
    fixture.detectChanges();
    expect(actor.prop()).toBe('laptop');
    openTurns.set([]);
    turnIds.set(new Set());
    fixture.detectChanges();
    expect(actor.prop()).toBeNull();
    expect(page.querySelector('fauve-companion-activity')).toBeNull();
  });

  it('keeps a resumed wait to one clock and only offers real previous steps', () => {
    vi.useFakeTimers();
    const page = open();
    const turn: BotTurn = {
      id: 'continued',
      kind: 'chat',
      label: 'Session',
      startedAt: inSeconds(-9),
      preview: '',
    };
    turnIds.set(new Set([mossId]));
    openTurns.set([turn]);
    fixture.detectChanges();
    vi.advanceTimersByTime(8000);
    openTurns.set([{ ...turn }]);
    fixture.detectChanges();
    const status = page.querySelector('fauve-companion-activity')!;
    expect(status.querySelector('.seconds')?.textContent).toBe('17 s');
    expect(status.textContent).not.toContain('9 s');
    expect(status.querySelector('button, [role=dialog]')).toBeNull();
    openTurns.set([{ ...turn, status: 'Searching the web' }]);
    fixture.detectChanges();
    expect(status.querySelector('button[popovertarget]')).not.toBeNull();
    expect(status.querySelector('li')?.textContent).toContain('Working on your request');
    expect(status.querySelector('[role=dialog]')?.textContent).not.toContain('Searching the web');
    expect(status.querySelector('[role=dialog]')?.textContent).not.toMatch(/\d+ s/);
    openTurns.set([{ ...turn, id: 'next', startedAt: inSeconds(0) }]);
    fixture.detectChanges();
    expect(status.querySelector('button, [role=dialog], .seconds')).toBeNull();
  });

  it('times the remaining server turn from its own start without an idle gap', () => {
    vi.useFakeTimers();
    const page = open();
    const first: BotTurn = {
      id: 'first',
      kind: 'chat',
      label: 'Session',
      startedAt: inSeconds(0),
      status: 'Searching the web',
      preview: '',
    };
    const elapsed = () => page.querySelector('fauve-companion-activity .seconds')?.textContent;
    turnIds.set(new Set([mossId]));
    openTurns.set([first]);
    fixture.detectChanges();
    vi.advanceTimersByTime(30000);
    const second = { ...first, id: 'second', startedAt: inSeconds(0) };
    openTurns.set([first, second]);
    fixture.detectChanges();
    expect(words()).toContain('2 tasks in progress');
    vi.advanceTimersByTime(5000);
    openTurns.set([second]);
    fixture.detectChanges();
    expect(elapsed()).toBe('5 s');
    vi.advanceTimersByTime(1000);
    openTurns.set([{ ...second, status: 'Reading the results' }]);
    fixture.detectChanges();
    expect(elapsed()).toBe('6 s');
  });

  it('rests the main stage in a channel and brings it back for a call', async () => {
    const page = open();
    const actor = fixture.debugElement.query(By.directive(StageStub)).injector.get(StageStub);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/channels/c1');
    fixture.detectChanges();
    expect(actor.resting()).toBe(true);
    expect(page.querySelector('.words fauve-companion-activity')).toBeNull();
    onCall.set({ botId: mossId, mood: 'speaking', label: 'Speaking', caption: null });
    fixture.detectChanges();
    expect(actor.phone()).toBe(true);
    expect(actor.resting()).toBe(false);
    onCall.set(null);
    fixture.detectChanges();
    expect(actor.resting()).toBe(true);
    await router.navigateByUrl('/');
    fixture.detectChanges();
    expect(actor.resting()).toBe(false);
  });

  it('shows activity when voice work starts and returns to the handset for speech', () => {
    const page = open();
    const actor = fixture.debugElement.query(By.directive(StageStub)).injector.get(StageStub);
    const work = {
      id: 'spoken',
      startedAt: Date.now() - 4020,
      step: companionStep('Recherche sur le web', 'tool'),
    };
    onCall.set({ botId: mossId, mood: 'listening', label: 'Recherche', caption: null, work });
    fixture.detectChanges();
    expect(actor.prop()).toBe('search');
    expect(actor.phone()).toBe(false);
    expect(page.querySelector('fauve-companion-activity p')?.textContent).toContain(
      'Recherche sur le web',
    );
    expect(words()).toContain('4 s');
    onCall.set({
      botId: mossId,
      mood: 'speaking',
      label: 'Speaking',
      caption: { text: 'Voici le résultat.', owner: false },
    });
    fixture.detectChanges();
    expect(actor.prop()).toBeNull();
    expect(actor.phone()).toBe(true);
    expect(words()).toBe('Voici le résultat.');
  });

  it('yields the hands to the phone and approvals, and removes stale progress on disconnect', () => {
    const page = open();
    const actor = fixture.debugElement.query(By.directive(StageStub)).injector.get(StageStub);
    turnIds.set(new Set([mossId]));
    sendingTurn.set({ id: 'request', startedAt: Date.now() });
    messages.set([reply('Find a train', { role: 'user' })]);
    liveStatus.set('Je cherche les trains directs');
    statusSource.set('intent');
    fixture.detectChanges();
    expect(actor.prop()).toBe('search');
    onCall.set({ botId: mossId, mood: 'thinking', label: 'Thinking…', caption: null });
    fixture.detectChanges();
    expect(actor.prop()).toBeNull();
    expect(page.querySelector('fauve-companion-activity')).toBeNull();
    onCall.set(null);
    chatApprovals.set([{ id: 'ok' } as Approval]);
    fixture.detectChanges();
    expect(actor.prop()).toBeNull();
    expect(words()).toContain('Waiting for your OK');
    chatApprovals.set([]);
    press('Close the conversation');
    offline.set(true);
    fixture.detectChanges();
    expect(words()).toContain('I lost the server');
    expect(actor.prop()).toBeNull();
    expect(words()).not.toContain('Je cherche');
  });

  it('stands in front with its chat ready, and greets', () => {
    open();
    expect(selectBot).toHaveBeenCalledWith(mossId);
    expect(host().dataset['act']).toBe('home');
    expect(words()).toContain('Ada');
    expect(words()).toContain('What can I take off your hands?');
    expect(talking()).toBe(false);
  });

  it('suggests nothing at home, and keeps the read updates in the menu', () => {
    HTMLElement.prototype.hidePopover ??= vi.fn();
    const entry = () =>
      [...host().querySelectorAll('nav button')].find((button) =>
        button.textContent?.includes('View read updates'),
      );
    open();
    expect(host().querySelector('.ideas')).toBeNull();
    expect(entry()).toBeUndefined();
    hasRead.set(true);
    fixture.detectChanges();
    expect(entry()).toBeDefined();
    press('View read updates');
    expect(openRead).toHaveBeenCalledOnce();
  });

  it('asks its stage for one picture of each look, for the pages without a stage', () => {
    open();
    const stage = fixture.debugElement.query(By.directive(StageStub))
      .componentInstance as StageStub;
    expect(stage.portrait()).toBe(true);
    stage.portrayed.emit('data:image/webp;base64,AAAA');
    fixture.detectChanges();
    expect(stage.portrait()).toBe(false);
    expect(readPortrait(stage.look())).toBe('data:image/webp;base64,AAAA');
    expect(host().querySelector('.dock .home img')?.getAttribute('src')).toBe(
      'data:image/webp;base64,AAAA',
    );
    golem.set({ ...moss, appearance: felineAppearance('fat-chaton') });
    fixture.detectChanges();
    expect(stage.portrait()).toBe(true);
    expect(host().querySelector('.dock .home fauve-bot-avatar')).not.toBeNull();
    stage.portrayed.emit('data:image/webp;base64,BBBB');
    fixture.detectChanges();
    expect(host().querySelector('.dock .home img')?.getAttribute('src')).toBe(
      'data:image/webp;base64,BBBB',
    );
  });

  it('takes its chat back when another golem was open', () => {
    open();
    selectedBotId.set('coder');
    golem.set({ ...moss });
    fixture.detectChanges();
    expect(selectedBotId()).toBe(mossId);
  });

  it('says a short answer itself, and clears it once read', () => {
    open();
    messages.set([reply('Yes, **this** morning.')]);
    fixture.detectChanges();
    expect(words()).toContain('Yes, this morning.');
    expect(talking()).toBe(false);
    press('Done');
    expect(words()).toContain('What can I take off your hands?');
  });

  it('shows a handoff without reading the instructions or opening the chat on its own', () => {
    open();
    messages.set([reply('To Coder: ' + 'Internal details. '.repeat(60))]);
    fixture.detectChanges();
    expect(talking()).toBe(false);
    expect(words()).toContain('Forwarded to Coder');
    expect(words()).not.toContain('Internal details');
    press('Forwarded to Coder');
    expect(talking()).toBe(true);
  });

  it('clears its words while it already works on the next thing', () => {
    open();
    turnIds.set(new Set([mossId]));
    messages.set([reply('The build is green.')]);
    fixture.detectChanges();
    press('Done');
    expect(words()).not.toContain('The build is green.');
    messages.set([...messages(), reply('Ada wrote back.', { id: 'r2', createdAt: inSeconds(5) })]);
    fixture.detectChanges();
    expect(words()).toContain('Ada wrote back.');
  });

  it('clears its words when the clock of the host runs behind this device', () => {
    open();
    const asked = reply('Is it out?', { id: 'q1', role: 'user', createdAt: inSeconds(9) });
    messages.set([asked, reply('Yes.', { createdAt: inSeconds(2) })]);
    fixture.detectChanges();
    expect(words()).toContain('Yes.');
    press('Done');
    expect(words()).not.toContain('Is it out?');
    expect(words()).toContain('What can I take off your hands?');
  });

  it('keeps the words cleared when the reply that was half written comes whole', () => {
    open();
    const asked = reply('Is it out?', { id: 'q1', role: 'user' });
    turnIds.set(new Set([mossId]));
    messages.set([asked, reply('Yes, this', { id: 'draft' })]);
    fixture.detectChanges();
    press('Done');
    expect(words()).not.toContain('Yes, this');
    messages.set([asked, reply('Yes, this morning.')]);
    turnIds.set(new Set());
    fixture.detectChanges();
    expect(words()).not.toContain('Yes, this');
    expect(words()).toContain('What can I take off your hands?');
  });

  it('opens the conversation once for a rich reply that gets its own id later', () => {
    open();
    const asked = reply('Show me', { id: 'q1', role: 'user' });
    turnIds.set(new Set([mossId]));
    messages.set([asked, reply('```ts\nconst a', { id: 'draft' })]);
    fixture.detectChanges();
    expect(talking()).toBe(true);
    press('Close the conversation');
    messages.set([asked, reply('```ts\nconst a = 1;\n```')]);
    turnIds.set(new Set());
    fixture.detectChanges();
    expect(talking()).toBe(false);
  });

  it('rolls its words up to one line without losing them', async () => {
    open();
    document.body.append(host());
    messages.set([reply('The build is green.')]);
    fixture.detectChanges();
    press('Hide');
    await fixture.whenStable();
    fixture.detectChanges();
    const line = host().querySelector<HTMLButtonElement>('.rolled');
    expect(line?.textContent).toContain('The build is green.');
    expect(words()).not.toContain('Done');
    expect(document.activeElement).toBe(line);
    line?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host().querySelector('.rolled')).toBeNull();
    expect(words()).toContain('Done');
    expect(document.activeElement?.textContent).toContain('Hide');
  });

  it('keeps its words rolled up for the turn, and opens them for the next one', () => {
    open();
    const rolled = () => host().querySelector('.rolled') !== null;
    turnIds.set(new Set([mossId]));
    messages.set([reply('Half of', { id: 'draft' })]);
    fixture.detectChanges();
    press('Hide');
    messages.set([reply('Half of it is done.', { id: 'r1' })]);
    fixture.detectChanges();
    expect(rolled()).toBe(true);
    turnIds.set(new Set());
    fixture.detectChanges();
    expect(rolled()).toBe(true);
    messages.set([...messages(), reply('Ada wrote back.', { id: 'r2', createdAt: inSeconds(5) })]);
    fixture.detectChanges();
    expect(rolled()).toBe(false);
  });

  it('opens the conversation for a rich answer, a card and a wanted message', () => {
    open();
    messages.set([reply('```ts\nconst a = 1;\n```')]);
    fixture.detectChanges();
    expect(talking()).toBe(true);
    press('Close the conversation');
    expect(talking()).toBe(false);

    chatApprovals.set([{ id: 'a1' } as Approval]);
    fixture.detectChanges();
    expect(talking()).toBe(true);
    chatApprovals.set([]);
    press('Close the conversation');

    TestBed.inject(MessageTarget).want({ kind: 'chat', placeId: mossId, id: 'm1' });
    fixture.detectChanges();
    expect(talking()).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(talking()).toBe(false);
  });

  it('shows what the others do as lights, and their questions as its own', () => {
    const job = { id: 't1', botId: 'coder', label: 'Fix it', color: '#5ee0c8', waiting: true };
    jobs.set([job as Job]);
    approvals.set([{ id: 'a1', botId: 'coder' } as Approval]);
    open();
    expect(words()).toContain('One thing needs your OK.');
    expect(host().querySelectorAll('.asks fauve-approval-card')).toHaveLength(1);
    expect(host().querySelector('.asks')?.textContent).toContain('Coder asks');
    expect(host().querySelector('.hand')?.textContent).toContain('1');
    const scene = fixture.debugElement.children.find(
      (child) => child.componentInstance instanceof StageStub,
    )?.componentInstance as StageStub;
    expect(scene.sparks()).toEqual([
      { id: 't1', color: '#5ee0c8', waiting: true, label: 'Fix it' },
    ]);
    expect(scene.mood()).toBe('asking');
    const lights = scene.sparks();
    jobs.set([{ ...job, status: 'Reading' } as Job]);
    fixture.detectChanges();
    expect(scene.sparks()).toBe(lights);
    jobs.set([{ ...job, waiting: false } as Job]);
    fixture.detectChanges();
    expect(scene.sparks()).not.toBe(lights);
  });

  const work = (): WorkStub | undefined =>
    fixture.debugElement.query(By.directive(WorkStub))?.componentInstance as WorkStub | undefined;
  const oneJob = { id: 't1', botId: 'coder', label: 'Fix it', color: '#5ee0c8' } as Job;

  it('shows what is in hand beside it, and takes the keyboard there and back', async () => {
    jobs.set([oneJob]);
    open();
    document.body.append(host());
    press('1 in hand. See what');
    await fixture.whenStable();
    expect(host().classList).toContain('placed');
    expect(document.activeElement?.textContent).toBe('In hand');
    expect(work()?.golem()).toBeNull();
    work()?.closed.emit();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(work()).toBeUndefined();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('1 in hand. See what');

    press('1 in hand. See what');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(work()).toBeUndefined();
  });

  it('goes from the conversation to the work of one golem, and back, without leaving', () => {
    jobs.set([oneJob]);
    open();
    press('Open the conversation');
    fixture.debugElement.injector.get(SOLO_CHAT)?.visit('coder');
    fixture.detectChanges();
    expect(talking()).toBe(false);
    expect(work()?.golem()).toBe('coder');
    expect(host().dataset['act']).toBe('home');
    work()?.ask.emit('How is it going?');
    expect(prefill).toHaveBeenCalledWith('How is it going?');
    work()?.talk.emit();
    fixture.detectChanges();
    expect(talking()).toBe(true);
    expect(work()).toBeUndefined();
  });

  it('leaves the work on screen when a long reply or a card comes in', () => {
    jobs.set([oneJob]);
    open();
    press('1 in hand. See what');
    messages.set([reply('```ts\nconst a = 1;\n```')]);
    fixture.detectChanges();
    expect(work()).toBeDefined();
    expect(talking()).toBe(false);
    messages.set([]);
    chatApprovals.set([{ id: 'a1' } as Approval]);
    fixture.detectChanges();
    expect(work()).toBeDefined();
    press('See what needs your OK');
    expect(talking()).toBe(true);
    press('Close the conversation');
    chatApprovals.set([]);
    messages.set([reply('```ts\nconst a = 1;\n```')]);
    fixture.detectChanges();
    expect(talking()).toBe(false);
  });

  it('says beside the work that only the conversation can settle something', () => {
    jobs.set([oneJob]);
    open();
    press('1 in hand. See what');
    const asked = reply('Merge it', { id: 'q1', role: 'user' });
    messages.set([asked]);
    chatApprovals.set([{ id: 'a1' } as Approval]);
    fixture.detectChanges();
    expect(words()).toContain('See what needs your OK');
    messages.set([asked, reply('I am about to')]);
    fixture.detectChanges();
    expect(words()).toContain('See what needs your OK');

    onCall.set({ botId: mossId, mood: 'thinking', label: 'Thinking…', caption: null });
    fixture.detectChanges();
    expect(words()).toContain('See what needs your OK');
    onCall.set(null);

    chatApprovals.set([]);
    signedOutAgent.set({ agent: 'claude-code' });
    fixture.detectChanges();
    expect(words()).toContain('An agent has to be signed in');
    press('See which one');
    expect(talking()).toBe(true);
  });

  it('closes the work with the back gesture of a phone', async () => {
    HTMLElement.prototype.hidePopover ??= vi.fn();
    TestBed.inject(SidebarState).phone.set(true);
    const layers: (() => void)[] = [];
    const close = vi.fn();
    vi.spyOn(TestBed.inject(ScreenHistory), 'open').mockImplementation((back) => {
      layers.push(back);
      return { close };
    });
    open();
    document.body.append(host());
    press('What is in hand');
    expect(work()).toBeDefined();
    layers.at(-1)?.();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(work()).toBeUndefined();
    expect(close).not.toHaveBeenCalled();
    // Nothing is in hand, so its button is not there to take the keyboard back.
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Behind the scenes');

    press('Open the conversation');
    fixture.componentInstance.see('coder');
    fixture.detectChanges();
    expect(close).toHaveBeenCalledTimes(1);
    expect(layers).toHaveLength(3);
  });

  it('shows the job whose light is pointed at around the golem', () => {
    jobs.set([oneJob]);
    open();
    const stage = fixture.debugElement.query(By.directive(StageStub))
      .componentInstance as StageStub;
    stage.chosen.emit('gone');
    fixture.detectChanges();
    expect(work()).toBeUndefined();
    stage.chosen.emit('t1');
    fixture.detectChanges();
    expect(work()?.golem()).toBe('coder');
  });

  it('puts the work away for the place the owner chooses', async () => {
    jobs.set([oneJob]);
    open();
    press('1 in hand. See what');
    await TestBed.inject(Router).navigateByUrl('/boards');
    fixture.detectChanges();
    expect(work()).toBeUndefined();
    expect(host().querySelector('.boards')).not.toBeNull();
  });

  it('has its stage draw the golems that a page asks for', () => {
    const studio = TestBed.inject(PortraitStudio);
    const look = mascotAppearance('coder', null);
    vi.spyOn(studio, 'sitter').mockReturnValue(look);
    const hang = vi.spyOn(studio, 'hang');
    open();
    const scene = fixture.debugElement.query(By.directive(StageStub))
      .componentInstance as StageStub;
    expect(scene.sitter()).toEqual(look);
    scene.sketched.emit({ look, picture: 'data:image/webp;base64,BBBB' });
    expect(hang).toHaveBeenCalledWith(look, 'data:image/webp;base64,BBBB');
  });

  it('follows a call with its body and its words', () => {
    open();
    onCall.set({
      botId: mossId,
      mood: 'speaking',
      label: 'Speaking…',
      caption: { text: 'It rains today.', owner: false },
    });
    fixture.detectChanges();
    expect(words()).toBe('It rains today.');
    const scene = fixture.debugElement.query(By.directive(StageStub))
      .componentInstance as StageStub;
    expect(scene.phone()).toBe(true);
    expect(scene.mood()).toBe('speaking');
    onCall.set({ botId: mossId, mood: 'dialing', label: 'Connecting…', caption: null });
    fixture.detectChanges();
    expect(words()).toBe('One moment, I am picking up…');
    onCall.set({
      botId: mossId,
      mood: 'hearing',
      label: 'Hearing you',
      caption: { text: 'Is it out?', owner: true },
    });
    fixture.detectChanges();
    expect(words()).toBe('“Is it out?”');
    expect(host().querySelector('.reply.heard')).not.toBeNull();
    onCall.set({ botId: 'coder', mood: 'speaking', label: 'Speaking…', caption: null });
    fixture.detectChanges();
    expect(words()).toContain('Ada');
    expect(scene.phone()).toBe(false);
  });

  it('makes room for the controls of the call that the call lends it', () => {
    const lender = TestBed.createComponent(PanelLender);
    lender.detectChanges();
    open();
    expect(host().querySelector('.wire')).toBeNull();
    TestBed.inject(CallLine).panel.set(lender.componentInstance.panel());
    fixture.detectChanges();
    expect(host().classList).toContain('on-call');
    expect(host().querySelector('.wire')?.textContent).toBe('End call');
  });

  it('sleeps without the server and says so', () => {
    offline.set(true);
    open();
    expect(words()).toContain('I lost the server');
  });

  it('offers other agents when a CLI is already signed in before shaping the first golem', async () => {
    golem.set(null);
    stage.set('none');
    accounts.mockReturnValue(of([{ id: 'codex', state: 'ok' }]));
    open();
    expect(loadSettings).not.toHaveBeenCalled();
    press('Create my agent');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host().dataset['act']).toBe('agents');
    expect(host().querySelector('h2')?.textContent).toBe('Connect your agents');
    expect(host().querySelector('.chosen')?.textContent).toContain('Codex');
    expect(host().querySelector('[aria-label="Install Claude Code"]')).not.toBeNull();
    expect(host().textContent).toContain('Settings › This server › Agents');
    press('Continue');
    expect(host().dataset['act']).toBe('forge');
  });

  it('starts as a few stones, takes a shape, then wakes under its name', () => {
    vi.useFakeTimers();
    golem.set(null);
    stage.set('none');
    open();
    expect(host().dataset['act']).toBe('rubble');
    TestBed.inject(HomeViewState).agentsReviewedOn.set('home');
    press('Create my agent');
    expect(loadSettings).not.toHaveBeenCalled();
    expect(host().dataset['act']).toBe('forge');
    awaken.mockImplementationOnce((_request, done) => {
      golem.set(moss);
      stage.set('ready');
      done();
    });
    press('Soul');
    const field = host().querySelector<HTMLInputElement>('[aria-label="Name"]');
    if (field === null) throw new Error('no name field');
    field.value = 'Moss';
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    press('Wake Moss');
    expect(awaken.mock.calls[0]?.[0]).toMatchObject({
      name: 'Moss',
      crew: false,
      appearance: { shape: 'round' },
    });
    expect(host().dataset['act']).toBe('waking');
    expect(host().querySelector('h1')?.textContent).toContain('Hello, Ada. I am Moss.');
    const scene = fixture.debugElement.children.find(
      (child) => child.componentInstance instanceof StageStub,
    )?.componentInstance as StageStub;
    expect(scene.rubble()).toBe(true);
    vi.advanceTimersByTime(500);
    fixture.detectChanges();
    expect(scene.rubble()).toBe(false);
    scene.woke.emit();
    vi.advanceTimersByTime(1600);
    fixture.detectChanges();
    expect(host().dataset['act']).toBe('home');
  });

  it('opens the forge on the golem that exists, and leaves it unchanged on cancel', async () => {
    open();
    document.body.append(host());
    press('Change Moss');
    expect(host().dataset['act']).toBe('forge');
    expect(host().querySelector('h1')?.textContent).toContain('Change Moss');
    press('Cancel');
    expect(host().dataset['act']).toBe('home');
    expect(awaken).not.toHaveBeenCalled();
    await fixture.whenStable();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Change Moss');
  });

  it('offers agents before the golem list and lets the owner connect later', async () => {
    golem.set(null);
    stage.set('none');
    open();
    TestBed.inject(HomeViewState).agentsReviewedOn.set('other-server');
    press('Keep the agent list');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host().dataset['act']).toBe('agents');
    expect(host().textContent).toContain('npx @openai/codex login');
    press('Later');
    expect(TestBed.inject(HomeViewState).entry()).toBe('workshop');
  });

  it('waits for the golem before it changes it, so that it never makes a second one', () => {
    stage.set('loading');
    golem.set(null);
    reshaping.set(true);
    open();
    expect(host().dataset['act']).toBe('waiting');
    golem.set(moss);
    stage.set('ready');
    fixture.detectChanges();
    expect(host().dataset['act']).toBe('forge');
    expect(host().querySelector('h1')?.textContent).toContain('Change Moss');
  });

  it('shows the way to the golems when its own does not come', () => {
    vi.useFakeTimers();
    golem.set(null);
    stage.set('loading');
    open();
    expect(host().querySelector('.intro .greeting-skeleton')).not.toBeNull();
    vi.advanceTimersByTime(6000);
    fixture.detectChanges();
    press('Go to all the agents');
    expect(TestBed.inject(HomeViewState).met()).toBe(false);
  });

  it('keeps the remembered face and replaces loading with a connection notice until recovery', () => {
    golem.set(null);
    remembered.set(moss);
    stage.set('loading');
    open();
    expect(host().querySelector('.words .greeting-skeleton')).not.toBeNull();
    offline.set(true);
    connectionProblem.set('Connection problem. Your message list is out of date.');
    fixture.detectChanges();
    expect(host().querySelector('.greeting-skeleton, fauve-chat-page')).toBeNull();
    expect(host().querySelector('.intro')?.textContent).toContain(connectionProblem());
    expect(fixture.debugElement.query(By.directive(StageStub)).componentInstance.rubble()).toBe(
      false,
    );
    offline.set(false);
    connectionProblem.set(null);
    golem.set(moss);
    stage.set('ready');
    fixture.detectChanges();
    expect(host().querySelector('.intro, .greeting-skeleton')).toBeNull();
    expect(host().querySelector('fauve-chat-page')).not.toBeNull();
  });

  it('opens the conversation by itself once for each cause, and stays closed after that', () => {
    open();
    chatApprovals.set([{ id: 'a1' } as Approval]);
    fixture.detectChanges();
    expect(talking()).toBe(true);
    press('Close the conversation');
    messages.set([reply('Short.')]);
    chatApprovals.set([{ id: 'a1' } as Approval]);
    fixture.detectChanges();
    expect(talking()).toBe(false);
    chatApprovals.set([{ id: 'a2' } as Approval]);
    fixture.detectChanges();
    expect(talking()).toBe(true);
  });

  it('gives the phone back key to the conversation', async () => {
    TestBed.inject(SidebarState).phone.set(true);
    open();
    press('Open the conversation');
    expect(talking()).toBe(true);
    const popped = new Promise((done) => addEventListener('popstate', done, { once: true }));
    history.back();
    await popped;
    fixture.detectChanges();
    expect(talking()).toBe(false);
  });

  it('leads home from the conversation, by its way back and by the tab of the golem', async () => {
    open();
    document.body.append(host());
    expect(host().querySelector('.back')).toBeNull();
    press('Open the conversation');
    press('Back to Home');
    expect(talking()).toBe(false);
    expect(words()).toContain('What can I take off your hands?');
    await fixture.whenStable();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Open the conversation');

    press('Open the conversation');
    dock('Moss');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(talking()).toBe(false);
  });

  it('comes back to the conversation once the work it led to is closed', () => {
    jobs.set([oneJob]);
    open();
    press('Open the conversation');
    press('1 in hand. See what');
    expect(work()).toBeDefined();
    expect(talking()).toBe(false);
    work()?.closed.emit();
    fixture.detectChanges();
    expect(work()).toBeUndefined();
    expect(talking()).toBe(true);
  });

  it('comes back to the conversation when a phone goes back from the work', async () => {
    HTMLElement.prototype.hidePopover ??= vi.fn();
    TestBed.inject(SidebarState).phone.set(true);
    open();
    const afterPop = async (act: () => void): Promise<void> => {
      const popped = new Promise((done) => addEventListener('popstate', done, { once: true }));
      act();
      await popped;
      fixture.detectChanges();
    };
    const goBack = (): Promise<void> => afterPop(() => history.back());
    press('Open the conversation');
    await afterPop(() => press('What is in hand'));
    expect(work()).toBeDefined();
    await goBack();
    expect(work()).toBeUndefined();
    expect(talking()).toBe(true);
    await goBack();
    expect(talking()).toBe(false);
  });

  it('ends the conversation for good with Escape and with the back gesture of a phone', async () => {
    const lookAround = async (): Promise<void> => {
      for (const label of ['Boards', 'Moss']) {
        dock(label);
        await fixture.whenStable();
        fixture.detectChanges();
      }
    };
    open();
    press('Open the conversation');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(talking()).toBe(false);
    await lookAround();
    expect(talking()).toBe(false);

    HTMLElement.prototype.hidePopover ??= vi.fn();
    TestBed.inject(SidebarState).phone.set(true);
    fixture.detectChanges();
    press('Open the conversation');
    const popped = new Promise((done) => addEventListener('popstate', done, { once: true }));
    history.back();
    await popped;
    fixture.detectChanges();
    TestBed.inject(SidebarState).phone.set(false);
    fixture.detectChanges();
    await lookAround();
    expect(talking()).toBe(false);
  });

  it('keeps the keyboard in the bar when Escape is pressed on the way back', async () => {
    open();
    document.body.append(host());
    press('Open the conversation');
    host().querySelector<HTMLElement>('.back')?.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Open the conversation');

    press('Open the conversation');
    const field = host().querySelector<HTMLElement>('fauve-chat-page input');
    field?.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(field);
  });

  it('does not open the conversation of a golem on the one that comes after it', () => {
    open();
    press('Open the conversation');
    golem.set(null);
    stage.set('none');
    fixture.detectChanges();
    golem.set({ ...moss, id: 'fern', name: 'Fern' });
    stage.set('ready');
    fixture.detectChanges();
    expect(host().dataset['act']).toBe('home');
    expect(talking()).toBe(false);

    press('Open the conversation');
    fixture.destroy();
    golem.set(moss);
    open();
    expect(talking()).toBe(false);
  });

  it('opens the conversation before the server has named the golem, and keeps it for that golem only', () => {
    golem.set(null);
    remembered.set(moss);
    stage.set('loading');
    open();
    press('Open the conversation');
    expect(talking()).toBe(true);
    golem.set(moss);
    stage.set('ready');
    fixture.detectChanges();
    expect(talking()).toBe(true);
    golem.set({ ...moss, id: 'fern', name: 'Fern' });
    fixture.detectChanges();
    expect(talking()).toBe(false);
  });

  it('does not open the conversation left on another server, where a golem may have the same id', () => {
    open();
    press('Open the conversation');
    fixture.destroy();
    server.set('work http://office');
    open();
    expect(talking()).toBe(false);
    server.set('home http://mini');
    fixture.detectChanges();
    expect(talking()).toBe(false);
  });

  it('opens the conversation after the forge for a card that came in meanwhile', () => {
    open();
    press('Change Moss');
    expect(host().dataset['act']).toBe('forge');
    chatApprovals.set([{ id: 'a1' } as Approval]);
    fixture.detectChanges();
    reshaping.set(false);
    fixture.detectChanges();
    expect(talking()).toBe(true);
  });

  it('still tells the unread news when it opens', () => {
    golem.set({ ...moss, unread: true, lastMessageAt: inSeconds(0) } as unknown as Bot);
    messages.set([reply('The build is green.')]);
    open();
    expect(words()).toContain('The build is green.');
  });

  it('finds the conversation as it was after the settings or the list of golems', () => {
    open();
    press('Open the conversation');
    fixture.destroy();
    open();
    expect(talking()).toBe(true);
    press('Close the conversation');
    fixture.destroy();
    open();
    expect(talking()).toBe(false);
  });

  describe('beside a place', () => {
    const settle = async (): Promise<void> => {
      await fixture.whenStable();
      fixture.detectChanges();
    };
    const placed = (): boolean => host().classList.contains('placed');

    it('remembers the board chat width separately and leaves room for the board', async () => {
      const page = open();
      const sidebar = TestBed.inject(SidebarState);
      sidebar.viewportWidth.set(1600);
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/boards/web');
      await settle();
      const handle = () => page.querySelector('.board-resize');
      handle()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
      fixture.detectChanges();
      expect(handle()?.getAttribute('aria-valuenow')).toBe('800');
      expect(sidebar.width()).toBe(272);
      sidebar.viewportWidth.set(900);
      fixture.detectChanges();
      expect(handle()?.getAttribute('aria-valuenow')).toBe('450');
      sidebar.phone.set(true);
      fixture.detectChanges();
      expect(handle()).toBeNull();
      sidebar.viewportWidth.set(1600);
      sidebar.phone.set(false);
      await router.navigateByUrl('/boards');
      await settle();
      expect(handle()).toBeNull();
      await router.navigateByUrl('/boards/design');
      await settle();
      expect(handle()?.getAttribute('aria-valuenow')).toBe('800');
      handle()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      fixture.detectChanges();
      expect(handle()?.getAttribute('aria-valuenow')).toBe('368');
    });

    it.each(['/threads/t1', '/channels/t1'])(
      'keeps private replies, work and approvals out of %s until private chat opens',
      async (path) => {
        const page = open();
        const actor = fixture.debugElement.query(By.directive(StageStub)).injector.get(StageStub);
        const stage = fixture.debugElement.injector.get(PlaceStage);
        const router = TestBed.inject(Router);
        await router.navigateByUrl(path);
        stage.talk.set({ line: 'Lane matchup', ideas: [] });
        await settle();
        messages.set([
          reply('Private question', { id: 'q', role: 'user' }),
          reply('Unrelated update', { id: 'a', boardId: 't1' }),
        ]);
        fixture.detectChanges();
        expect(page.querySelector('.bar .message-companion')?.getAttribute('aria-label')).toBe(
          'Message Moss privately',
        );
        expect(page.querySelector('.room button')).toBeNull();
        expect(page.querySelector('.words .row')).toBeNull();

        jobs.set([oneJob]);
        approvals.set([{ id: 'other', botId: 'coder' } as Approval]);
        chatApprovals.set([{ id: 'private', botId: mossId } as Approval]);
        signedOutAgent.set({ agent: 'codex' });
        sendingTurn.set({ id: 's1', startedAt: Date.now() });
        turnIds.set(new Set([mossId]));
        liveStatus.set('Reading files');
        statusSource.set('tool');
        fixture.detectChanges();
        expect(words()).toBe('');
        expect(actor.sparks()).toEqual([]);
        expect(page.querySelector('.hand')).toBeNull();
        expect(actor.prop()).toBeNull();
        expect(actor.mood()).not.toBe('asking');

        press('Message Moss privately');
        expect(talking()).toBe(true);
        expect(words()).toContain('Waiting for your OK');
        press('Close the conversation');
        expect(words()).toBe('');
        await router.navigateByUrl(path.replace('t1', 't2'));
        await settle();
        expect(words()).not.toContain('Searching the web');
        expect(actor.prop()).toBeNull();
      },
    );

    it.each([
      '/sketches/draft',
      '/plugins?plugin=agenda',
      '/threads',
      '/boards',
      '/channels',
      '/sketches',
      '/plugins',
    ])(
      'keeps unrelated local and remote chat off %s and leaves the unread answer at home',
      async (path) => {
        open();
        const router = TestBed.inject(Router);
        await router.navigateByUrl(path);
        await settle();
        messages.set([reply('Private answer')]);
        turnIds.set(new Set([mossId]));
        openTurns.set([
          {
            id: 't',
            kind: 'chat',
            label: 'Task',
            status: 'Reading files',
            startedAt: inSeconds(-2),
          },
        ]);
        fixture.detectChanges();
        expect(words()).not.toContain('Private answer');
        expect(words()).not.toContain('Reading files');
        expect(host().querySelector('fauve-companion-activity')).toBeNull();
        openTurns.set([]);
        turnIds.set(new Set());
        await router.navigateByUrl('/');
        await settle();
        expect(words()).toContain('Private answer');
      },
    );

    it('matches side requests by kind and id and keeps each dismissal local', async () => {
      open();
      const router = TestBed.inject(Router);
      const plugin = { kind: 'plugins', id: 'shared' } as const;
      const sketch = { kind: 'sketches', id: 'shared' } as const;
      await router.navigateByUrl('/plugins?plugin=shared');
      await settle();
      places.set('p', plugin);
      places.set('s', sketch);
      messages.set([
        reply('Shopping', { id: 'p' }),
        reply('Diagram', { id: 's' }),
        reply('Unrelated'),
      ]);
      fixture.detectChanges();
      expect(words()).toContain('Shopping');
      expect(words()).not.toContain('Diagram');
      press('Done');
      await router.navigateByUrl('/sketches/shared');
      await settle();
      expect(words()).toContain('Diagram');
      await router.navigateByUrl('/plugins?plugin=shared');
      await settle();
      expect(words()).not.toContain('Shopping');
      sendingTurn.set({ id: 'request', startedAt: Date.now(), viewing: plugin });
      liveStatus.set('Reading files');
      fixture.detectChanges();
      expect(words()).toContain('Reading files');
      await router.navigateByUrl('/plugins?plugin=other');
      await settle();
      expect(words()).not.toContain('Reading files');
    });

    it('keeps replies on their board when other work arrives and boards change', async () => {
      open();
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/boards/web');
      await settle();
      const global = reply('Global news', { id: 'global' });
      const other = reply('Design news', { boardId: 'design', id: 'design' });
      messages.set([other, global]);
      fixture.detectChanges();
      expect(words()).toBe('One card at work.');
      messages.set([
        reply('Website question', { boardId: 'web', id: 'q', role: 'user' }),
        reply('Website answer', { boardId: 'web', id: 'a' }),
        other,
        global,
      ]);
      fixture.detectChanges();
      expect(words()).toContain('Website answer');
      expect(words()).not.toContain('news');
      press('Done');
      expect(words()).toBe('One card at work.');
      await router.navigateByUrl('/boards/design');
      await settle();
      expect(words()).toContain('Design news');
      await router.navigateByUrl('/boards/web');
      await settle();
      expect(words()).toBe('One card at work.');
    });

    it('keeps local and remote activity on the board where it started', async () => {
      open();
      await TestBed.inject(Router).navigateByUrl('/boards/web');
      await settle();
      const turn = { id: 'a', startedAt: Date.now(), boardId: 'design' };
      sendingTurn.set(turn);
      turnIds.set(new Set([mossId]));
      liveStatus.set('Searching the web');
      statusSource.set('tool');
      const remote = {
        id: 'b',
        kind: 'chat' as const,
        label: 'Review',
        status: 'Reading files',
        startedAt: inSeconds(-2),
      };
      openTurns.set([remote]);
      fixture.detectChanges();
      expect(words()).toBe('One card at work.');
      openTurns.set([remote, { ...remote, id: 'c', boardId: 'web' }]);
      fixture.detectChanges();
      expect(words()).toContain('Reading files');
      expect(words()).not.toContain('Searching the web');
      sendingTurn.set({ ...turn, boardId: 'web' });
      fixture.detectChanges();
      expect(words()).toContain('Searching the web');
    });

    it('stays on screen, says a word about the place and lends its ideas', async () => {
      open();
      const home = TestBed.inject(HomeViewState);
      expect(home.onStage()).toEqual({ botId: mossId, place: null });
      press('Boards');
      await settle();
      expect(TestBed.inject(Router).url).toBe('/boards');
      expect(placed()).toBe(true);
      expect(host().querySelector('.pane .boards')).not.toBeNull();
      expect(host().querySelector('fauve-golem-stage')).not.toBeNull();
      expect(words()).toBe('One card at work.');
      expect(home.onStage()).toEqual({ botId: mossId, place: { kind: 'boards', id: null } });
      press('Plan a project');
      expect(prefill).toHaveBeenCalledWith('Make a board for ');
      press('Moss');
      await settle();
      expect(placed()).toBe(false);
      expect(words()).toContain('Ada');
      fixture.destroy();
      expect(home.onStage()).toBeNull();
    });

    it('brings the same golem back to the middle when pressed beside a board', async () => {
      open();
      const stage = fixture.debugElement.query(By.directive(StageStub)).injector.get(StageStub);
      press('Boards');
      await settle();
      expect(stage.spot()?.x).toBeLessThan(0.5);
      press('Back to Moss');
      await settle();
      expect(TestBed.inject(Router).url).toBe('/');
      expect(placed()).toBe(false);
      expect(stage.spot()?.x).toBe(0.5);
      expect(host().querySelector('[aria-label="Back to Moss"]')).toBeNull();
    });

    it('shows only approvals for the live request beside a place', async () => {
      open();
      press('Boards');
      await settle();
      chatApprovals.set([{ id: 'a1' } as Approval]);
      fixture.detectChanges();
      expect(placed()).toBe(true);
      expect(words()).toBe('One card at work.');
      sendingTurn.set({
        id: 'request',
        startedAt: Date.now(),
        viewing: { kind: 'boards', id: null },
      });
      liveApproval.set({ id: 'a1' } as Approval);
      fixture.detectChanges();
      press('See what needs your OK');
      expect(talking()).toBe(true);
      chatApprovals.set([]);
      liveApproval.set(null);
      sendingTurn.set(null);
      press('Close the conversation');
      expect(placed()).toBe(true);
      signedOutAgent.set({ agent: 'claude-code' });
      fixture.detectChanges();
      expect(words()).toBe('One card at work.');
    });

    it('leaves the conversation for what the golem shows, and for a place that is chosen', async () => {
      open();
      press('Open the conversation');
      TestBed.inject(PlaceRoute).show({ kind: 'boards', id: null });
      await settle();
      expect(talking()).toBe(false);
      expect(placed()).toBe(true);
      TestBed.inject(PlaceRoute).show({ kind: 'boards', id: 'web' });
      await settle();
      press('Open the conversation');
      dock('Boards');
      await settle();
      expect(talking()).toBe(false);
      expect(TestBed.inject(Router).url).toBe('/boards/web');
      dock('Boards');
      await settle();
      expect(TestBed.inject(Router).url).toBe('/boards');
    });

    it('keeps the conversation for the way back to the golem', async () => {
      open();
      press('Open the conversation');
      dock('Boards');
      await settle();
      expect(placed()).toBe(true);
      expect(talking()).toBe(false);
      dock('Moss');
      await settle();
      expect(talking()).toBe(true);
      dock('Moss');
      await settle();
      expect(talking()).toBe(false);
      dock('Boards');
      await settle();
      dock('Moss');
      await settle();
      expect(talking()).toBe(false);
      expect(words()).toContain('Ada');
    });

    it('goes from the conversation to a place without showing home in between', async () => {
      open();
      press('Open the conversation');
      dock('Boards');
      expect(talking()).toBe(true);
      await settle();
      expect(talking()).toBe(false);
      expect(placed()).toBe(true);
    });

    it('names the place that the conversation covers, and leads back to it', async () => {
      open();
      dock('Boards');
      await settle();
      press('Open the conversation');
      press('Back to Boards');
      expect(placed()).toBe(true);
      expect(TestBed.inject(Router).url).toBe('/boards');
      dock('Moss');
      await settle();
      expect(talking()).toBe(false);
    });

    it('leads home by the tab of the golem when the conversation covers a place', async () => {
      open();
      dock('Boards');
      await settle();
      press('Open the conversation');
      dock('Moss');
      await settle();
      expect(TestBed.inject(Router).url).toBe('/');
      expect(talking()).toBe(false);
    });

    it('opens the conversation on the way back for a long reply that came in meanwhile', async () => {
      open();
      dock('Boards');
      await settle();
      messages.set([reply('```ts\nconst a = 1;\n```')]);
      fixture.detectChanges();
      expect(placed()).toBe(true);
      dock('Moss');
      await settle();
      expect(talking()).toBe(true);
    });

    it('opens the conversation on the way back for a card that still waits', async () => {
      open();
      dock('Boards');
      await settle();
      chatApprovals.set([{ id: 'a1' } as Approval]);
      fixture.detectChanges();
      expect(placed()).toBe(true);
      dock('Moss');
      await settle();
      expect(talking()).toBe(true);
      press('Close the conversation');
      dock('Boards');
      await settle();
      dock('Moss');
      await settle();
      expect(talking()).toBe(false);
    });

    it('forgets a long reply that was put away, and a card that was settled elsewhere', async () => {
      open();
      dock('Boards');
      await settle();
      places.set('r1', { kind: 'boards', id: null });
      messages.set([reply('```ts\nconst a = 1;\n```')]);
      fixture.detectChanges();
      press('Done');
      chatApprovals.set([{ id: 'a1' } as Approval]);
      fixture.detectChanges();
      chatApprovals.set([]);
      fixture.detectChanges();
      dock('Moss');
      await settle();
      expect(talking()).toBe(false);
      expect(words()).toContain('Ada');
    });

    it('keeps the conversation the owner left open when a reply is put away', async () => {
      open();
      press('Open the conversation');
      dock('Boards');
      await settle();
      places.set('r1', { kind: 'boards', id: null });
      messages.set([reply('```ts\nconst a = 1;\n```')]);
      fixture.detectChanges();
      press('Done');
      dock('Moss');
      await settle();
      expect(talking()).toBe(true);
    });

    it('finds a long reply on the way back, also from another place', async () => {
      open();
      dock('Boards');
      await settle();
      messages.set([reply('```ts\nconst a = 1;\n```')]);
      fixture.detectChanges();
      dock('Channels');
      await settle();
      expect(talking()).toBe(false);
      dock('Moss');
      await settle();
      expect(talking()).toBe(true);
    });

    it('opens the companion over the channel before filling in a suggestion', async () => {
      open();
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/channels/c1');
      fixture.debugElement.injector.get(PlaceStage).talk.set({
        line: 'Studio',
        ideas: [{ label: 'Sum it up', text: 'Sum up this channel' }],
      });
      await settle();
      HTMLElement.prototype.hidePopover ??= vi.fn();
      expect(host().querySelector('#fauve-backstage')?.textContent).toContain('Sum it up');
      press('Sum it up');
      expect(talking()).toBe(true);
      await settle();
      expect(prefill).toHaveBeenCalledExactlyOnceWith('Sum up this channel');
      press('Back to Channels');
      expect(placed()).toBe(true);
      expect(router.url).toBe('/channels/c1');
    });

    it('keeps the conversation that an idea opened over a plugin on a phone', async () => {
      HTMLElement.prototype.hidePopover ??= vi.fn();
      TestBed.inject(SidebarState).phone.set(true);
      open();
      dock('Plugins');
      await settle();
      press('Plan a project');
      expect(talking()).toBe(true);
      await settle();
      expect(prefill).toHaveBeenCalledWith('Make a board for ');
      dock('Boards');
      // A phone goes back over the conversation first, then to the board.
      await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/boards'));
      await settle();
      expect(placed()).toBe(true);
      dock('Plugins');
      await settle();
      expect(placed()).toBe(true);
      dock('Moss');
      await settle();
      expect(talking()).toBe(true);
    });

    describe('with the conversation open over it', () => {
      beforeEach(async () => {
        jobs.set([oneJob]);
        open();
        dock('Boards');
        await settle();
        press('Open the conversation');
      });

      it('comes back to the conversation after the work, the forge and the settings', async () => {
        press('1 in hand. See what');
        expect(talking()).toBe(false);
        work()?.closed.emit();
        fixture.detectChanges();
        expect(talking()).toBe(true);

        press('Change Moss');
        expect(host().dataset['act']).toBe('forge');
        reshaping.set(false);
        fixture.detectChanges();
        expect(talking()).toBe(true);

        fixture.destroy();
        open();
        await settle();
        expect(talking()).toBe(true);
        press('Back to Boards');
        expect(placed()).toBe(true);
      });

      it('goes home by the tab of the golem without showing the place in between', async () => {
        dock('Moss');
        expect(talking()).toBe(true);
        await settle();
        expect(talking()).toBe(false);
        expect(placed()).toBe(false);
      });

      it('goes from the work to the conversation at home without showing the place', async () => {
        press('1 in hand. See what');
        dock('Moss');
        expect(work()).toBeDefined();
        await settle();
        expect(work()).toBeUndefined();
        expect(TestBed.inject(Router).url).toBe('/');
        expect(talking()).toBe(true);
      });

      it('shows the place that the owner or the golem asks for, and the conversation at home', async () => {
        dock('Boards');
        expect(placed()).toBe(true);
        expect(host().querySelector('.hand')).toBeNull();
        HTMLElement.prototype.hidePopover ??= vi.fn();
        press('What is in hand');
        work()?.closed.emit();
        fixture.detectChanges();
        expect(work()).toBeUndefined();
        expect(talking()).toBe(false);

        press('Open the conversation');
        TestBed.inject(PlaceRoute).show({ kind: 'boards', id: null });
        await settle();
        expect(placed()).toBe(true);

        press('Open the conversation');
        dock('Channels');
        await settle();
        dock('Boards');
        await settle();
        expect(placed()).toBe(true);
        dock('Moss');
        await settle();
        expect(talking()).toBe(true);
      });
    });

    it('hands the focus to the heading of the page, once it is there', async () => {
      open();
      document.body.append(host());
      press('Boards');
      await settle();
      expect(document.activeElement).toBe(document.body);
      const heading = document.createElement('h2');
      host().querySelector('.pane')?.append(heading);
      await vi.waitFor(() => expect(document.activeElement).toBe(heading));
      heading.blur();
      expect(heading.hasAttribute('tabindex')).toBe(false);
    });

    it('leaves the focus where the owner put it', async () => {
      open();
      document.body.append(host());
      press('Boards');
      await settle();
      const field = host().querySelector<HTMLElement>('fauve-chat-page input');
      field?.focus();
      host().querySelector('.pane')?.append(document.createElement('h2'));
      await new Promise((resolve) => setTimeout(resolve));
      expect(document.activeElement).toBe(field);
    });

    it('goes back to the list of golems from anywhere', async () => {
      open();
      press('Boards');
      await settle();
      const sidebar = TestBed.inject(SidebarState);
      sidebar.setOpen(false);
      press('All agents');
      await settle();
      expect(sidebar.open()).toBe(true);
      expect(TestBed.inject(Router).url).toBe('/');
      expect(TestBed.inject(HomeViewState).met()).toBe(false);
    });
  });
});
