import { ComputerControlFacade } from '@/modules/bots/application/facades/computer-control.facade';
import { ComputerControlStore } from '@/modules/bots/application/store/computer-control.store';
import { ComputerControlUseCase } from '@/modules/bots/application/use-cases/computer-control.use-case';
import { MachineControlBanner } from '@/modules/bots/presentation/machine-control-banner/machine-control-banner.component';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type {
  Channel,
  ChannelMessage,
  ChannelSummary,
  CreateChannelRequest,
  MessageReaction,
  OwnerFile,
  StartCardChannelRequest,
  UpdateChannelRequest,
} from '@fauve/shared';
import { mascotAppearance, messageReactions } from '@fauve/shared';
import { Observable, Subject, map, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { ContextMenu, type ContextMenuItem } from '@/context-menu/context-menu';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ProviderUsageFacade } from '@/modules/bots/application/facades/provider-usage.facade';
import { ProviderSignInFacade } from '@/modules/bots/application/facades/provider-sign-in.facade';
import { SessionsFacade } from '@/modules/bots/application/facades/sessions.facade';
import { BoardChanges } from '@/modules/bots/application/services/board-changes';
import { ChannelChanges } from '@/modules/bots/application/services/channel-changes';
import { SketchChanges } from '@/modules/bots/application/services/sketch-changes';
import { BoardsUseCase } from '@/modules/bots/application/use-cases/boards.use-case';
import { ChannelsPort } from '@/modules/bots/core/ports/channels.port';
import { SketchesPort } from '@/modules/bots/core/ports/sketches.port';
import { ChannelsPage } from '@/modules/bots/presentation/channels-page/channels-page.component';
import { chipBotsOf } from '@/modules/bots/core/rules/chip-bots';
import { HomeViewState } from '@/modules/bots/core/rules/home-view';
import { PlaceStage } from '@/modules/bots/core/rules/places';
import { ProjectFocusState, projectFocusKey } from '@/modules/bots/core/rules/project-focus';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import { VoiceFacade } from '@/modules/bots/application/facades/voice.facade';

const at = '2026-11-27T10:00:00.000Z';
const builder = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const writer = '7a2d2f4b-8c3e-4d9f-8b21-22c3d4e5f6a7';
const tester = '8b3e3a5c-9d4f-4e0a-9c32-33d4e5f6a7b8';

function message(seq: number, patch: Partial<ChannelMessage>): ChannelMessage {
  return {
    id: `m${seq}`,
    channelId: 'c1',
    seq,
    authorKind: 'golem',
    botId: builder,
    authorName: 'Builder',
    role: 'bearer',
    text: '',
    status: 'done',
    createdAt: at,
    updatedAt: at,
    ...patch,
  };
}

function summary(id: string, patch: Partial<ChannelSummary> = {}): ChannelSummary {
  return {
    id,
    title: `Channel ${id}`,
    state: 'active',
    bearerId: builder,
    participants: [builder, writer],
    boardId: null,
    cardId: null,
    project: false,
    cardTitle: null,
    running: false,
    working: [],
    messageCount: 0,
    createdAt: at,
    updatedAt: at,
    ...patch,
  };
}

const thread: ChannelMessage[] = [
  message(1, {
    authorKind: 'owner',
    botId: null,
    authorName: 'Owner',
    role: 'owner',
    text: 'Ship the checkout <b>x</b>',
  }),
  message(2, {
    text: 'On it, **MERGEABLE**, @Writer knows.\n\n| PR | State |\n| --- | --- |\n| #12 | open |',
  }),
  message(3, { role: 'delegation', text: 'To Writer: draft the copy' }),
  message(4, { role: 'delegate', botId: writer, authorName: 'Writer', text: 'Draft ready' }),
  message(5, {
    role: 'delegate',
    botId: writer,
    authorName: 'Writer',
    status: 'failed',
    text: 'Oops',
  }),
];

class FakeChannels {
  listed: ChannelSummary[] = [
    summary('c1', {
      title: 'Checkout',
      boardId: 'shop',
      cardId: 'pay',
      cardTitle: 'Payment',
      messageCount: thread.length,
    }),
    summary('c2', { title: 'Docs', running: true }),
    summary('c3', { title: 'Old', state: 'archived' }),
  ];
  readonly calls: unknown[][] = [];
  held: Subject<Channel> | null = null;
  readonly postedIds: string[] = [];

  full(id: string, patch: Partial<Channel> = {}): Channel {
    const found = this.listed.find((entry) => entry.id === id) ?? summary(id);
    return { ...found, messages: id === 'c1' ? thread : [], ...patch };
  }

  list(): Observable<ChannelSummary[]> {
    return of(this.listed);
  }
  get(id: string): Observable<Channel> {
    return of(this.full(id));
  }
  create(request: CreateChannelRequest): Observable<Channel> {
    this.calls.push(['create', request]);
    return of(this.full('c9', { title: request.title }));
  }
  startFromCard(request: StartCardChannelRequest): Observable<Channel> {
    return of(this.full('c1', { boardId: request.boardId }));
  }
  post(
    id: string,
    text: string,
    attachment?: OwnerFile,
    replyToId?: string,
    messageId?: string,
  ): Observable<Channel> {
    this.postedIds.push(messageId ?? '');
    if (this.held !== null) {
      this.calls.push(['post', id, text]);
      return this.held.asObservable();
    }
    this.calls.push([
      'post',
      id,
      text,
      ...(attachment === undefined ? [] : [attachment]),
      ...(replyToId === undefined ? [] : [{ replyToId }]),
    ]);
    return of(this.full(id));
  }
  readonly reactions = new Map<string, readonly MessageReaction[]>();
  react(
    id: string,
    messageId: string,
    reactions: readonly MessageReaction[],
  ): Observable<ChannelMessage> {
    this.calls.push(['react', id, messageId, reactions]);
    this.reactions.set(messageId, reactions);
    const found = thread.find((entry) => entry.id === messageId) ?? thread[0];
    if (found === undefined) {
      throw new Error('no thread');
    }
    return of({ ...found, reactions: [...reactions] });
  }
  stop(id: string, golemId?: string): Observable<Channel> {
    this.calls.push(golemId === undefined ? ['stop', id] : ['stop', id, golemId]);
    return of(this.full(id, { running: false, state: 'stopped', working: [] }));
  }
  resume(id: string): Observable<Channel> {
    this.calls.push(['resume', id]);
    return of(this.full(id));
  }
  reassign(id: string, bearerId: string): Observable<Channel> {
    this.calls.push(['reassign', id, bearerId]);
    return of(this.full(id, { bearerId }));
  }
  remove(id: string): Observable<void> {
    this.calls.push(['remove', id]);
    this.listed = this.listed.filter((row) => row.id !== id);
    return of(undefined);
  }
  archive(id: string): Observable<Channel> {
    this.calls.push(['archive', id]);
    return of(this.full(id, { state: 'archived' }));
  }
  update(id: string, patch: UpdateChannelRequest): Observable<Channel> {
    this.calls.push(['update', id, patch]);
    const found = this.full(id);
    return of({
      ...found,
      ...(patch.title === undefined ? {} : { title: patch.title }),
      ...(patch.participants === undefined
        ? {}
        : { participants: [found.bearerId ?? builder, ...patch.participants] }),
    });
  }
}

const writerLook = { ...mascotAppearance(writer, null), eyes: '#33ddaa' };
const golemList = [
  { id: builder, name: 'Builder', appearance: null },
  { id: writer, name: 'Writer', appearance: writerLook },
  { id: tester, name: 'Tester', appearance: null },
];

async function open(
  url = '/channels',
  fake = new FakeChannels(),
  boards: readonly { id: string; scope: 'personal' | 'work'; name: string }[] = [],
): Promise<{ harness: RouterTestingHarness; host: HTMLElement; fake: FakeChannels }> {
  TestBed.overrideComponent(MachineControlBanner, {
    set: {
      providers: [
        ComputerControlFacade,
        {
          provide: ComputerControlUseCase,
          useValue: {
            read: () => throwError(() => new Error('no route')),
            stop: () => throwError(() => new Error('no route')),
          },
        },
      ],
    },
  });
  TestBed.configureTestingModule({
    imports: [ChannelsPage],
    providers: [
      provideRouter([
        { path: '', pathMatch: 'full', children: [] },
        {
          path: 'channels',
          component: ChannelsPage,
          children: [
            { path: '', children: [] },
            { path: ':channelId', children: [] },
          ],
        },
      ]),
      ChannelChanges,
      {
        provide: ProviderUsageFacade,
        useValue: {
          providers: signal([
            { id: 'claude', label: 'Claude Code', canSignIn: true, state: 'signed-out' },
            { id: 'other', label: 'Other', canSignIn: false, state: 'signed-out' },
          ]),
          load: vi.fn(),
        },
      },
      {
        provide: ProviderSignInFacade,
        useValue: { signIn: signal(null), signedIn: new Subject<string>(), start: vi.fn() },
      },
      SketchChanges,
      BoardChanges,
      { provide: BoardsUseCase, useValue: { list: () => of(boards) } },
      {
        provide: BotsFacade,
        useValue: {
          bots: signal(golemList),
          chipBots: signal(chipBotsOf(golemList)),
          loadBots: vi.fn(),
          selectedBotId: signal<string | null>(null),
          offline: signal(false),
          replyingTo: signal(null),
          openTurns: signal([]),
          stoppingTurn: signal(null),
          send: vi.fn(),
          selectBot: vi.fn(),
          forwardText: vi.fn(),
        },
      },
      {
        provide: VoiceFacade,
        useValue: {
          offered: signal(false),
          status: signal(null),
          calling: signal(false),
          phase: signal('idle'),
          draft: signal(null),
          takeWords: () => '',
          unsent: signal(false),
          load: vi.fn(),
        },
      },
      { provide: SessionsFacade, useValue: { target: signal(null), takeTarget: () => null } },
    ],
  });
  TestBed.overrideProvider(ChannelsPort, { useValue: fake });
  TestBed.overrideProvider(SketchesPort, { useValue: { list: () => of([]) } });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url, ChannelsPage);
  harness.detectChanges();
  const host = harness.routeNativeElement;
  if (host === null) {
    throw new Error('the page did not render');
  }
  return { harness, host, fake };
}

function button(host: ParentNode, label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll('button')].find(
    (entry) => entry.textContent?.replace(/\s+/g, ' ').trim() === label,
  );
  if (found === undefined) {
    throw new Error(`No button ${label}`);
  }
  return found;
}

const enabled = (host: HTMLElement): Record<string, boolean> =>
  Object.fromEntries(
    ['Stop', 'Resume', 'Reassign', 'Archive'].map((label) => [
      label,
      !button(host.querySelector('.actions') ?? host, label).disabled,
    ]),
  );

function sendButton(host: HTMLElement): HTMLButtonElement {
  const send = host.querySelector<HTMLButtonElement>('fauve-chat-composer button.send');
  if (send === null) {
    throw new Error('no Send');
  }
  return send;
}

function write(host: HTMLElement, text: string): HTMLElement {
  const field = host.querySelector<HTMLElement>('fauve-chat-composer [role="textbox"]');
  if (field === null) {
    throw new Error('no composer');
  }
  field.textContent = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  return field;
}

function type(field: HTMLInputElement | HTMLTextAreaElement | null, value: string): void {
  if (field === null) {
    throw new Error('no field');
  }
  field.value = value;
  field.dispatchEvent(new Event('input'));
}

describe('ChannelsPage', () => {
  it('offers one sign-in on the latest failed reply for a supported provider', async () => {
    const fake = new FakeChannels();
    const text = 'Claude Code is not signed in on the host. Sign it in from Providers.';
    fake.get = () =>
      of(
        fake.full('c1', {
          messages: [
            message(1, { text, status: 'failed', signedOutAgent: 'claude' }),
            message(2, {
              text: 'Partial reply',
              role: 'delegate',
              status: 'failed',
              signedOutAgent: 'claude',
            }),
            message(3, { text: 'Other error', status: 'failed', signedOutAgent: 'other' }),
            message(4, { text }),
          ],
        }),
      );
    const { host } = await open('/channels/c1', fake);
    const cards = host.querySelectorAll('fauve-host-sign-in');
    expect(cards).toHaveLength(1);
    expect(cards[0]?.closest('li')?.dataset['messageId']).toBe('m2');
    button(cards[0]!, 'Sign in').click();
    expect(TestBed.inject(ProviderSignInFacade).start).toHaveBeenCalledWith('claude');
  });

  afterEach(() => TestBed.resetTestingModule());

  it('lists the channels with their state and a dot on the running one', async () => {
    const { host } = await open();

    const entries = [...host.querySelectorAll('.entry')];
    expect(entries.map((entry) => entry.querySelector('.name')?.textContent?.trim())).toEqual([
      'Checkout',
      'Docs',
      'Old',
    ]);
    expect(entries.map((entry) => entry.querySelector('.entry-meta')?.textContent)).toEqual([
      expect.stringContaining('Active'),
      expect.stringContaining('Running'),
      expect.stringContaining('Archived'),
    ]);
    expect(entries.map((entry) => entry.querySelector('.running-dot') !== null)).toEqual([
      false,
      true,
      false,
    ]);
    const views = [...host.querySelectorAll<HTMLAnchorElement>('fauve-workspace-switch a')];
    expect(views[3]?.getAttribute('aria-current')).toBe('page');
    expect(host.querySelector('.empty h1')?.textContent).toContain('Channels');
  });

  it('shows the Golems back link above the tabs only on a phone', async () => {
    const { harness, host } = await open();
    const sidebar = TestBed.inject(SidebarState);
    expect(host.querySelector('a.back')).toBeNull();

    sidebar.phone.set(true);
    harness.detectChanges();
    expect(host.querySelector('a.back')?.getAttribute('href')).toBe('/');

    sidebar.phone.set(false);
    harness.detectChanges();
    expect(host.querySelector('a.back')).toBeNull();
    expect(host.querySelector('fauve-workspace-switch a')?.getAttribute('href')).toBe('/');
  });

  it('marks the page as the list only while no thread or form is open', async () => {
    const { harness, host } = await open();
    const page = (): Element | null => host.querySelector('.page');
    expect(page()?.classList.contains('listing')).toBe(true);

    button(host.querySelector('.side') ?? host, 'New channel').click();
    harness.detectChanges();
    expect(page()?.classList.contains('listing')).toBe(false);

    await harness.navigateByUrl('/channels/c1');
    harness.detectChanges();
    expect(page()?.classList.contains('listing')).toBe(false);
    expect(page()?.classList.contains('reading')).toBe(true);
  });

  it('explains a channel under New channel on a phone with no channel yet', async () => {
    const empty = new FakeChannels();
    empty.listed = [];
    const { harness, host } = await open('/channels', empty);
    const side = (): HTMLElement => host.querySelector<HTMLElement>('.side') ?? host;
    expect(side().textContent).toContain('No channel yet.');
    expect(side().textContent).not.toContain('A channel is a lasting thread');

    TestBed.inject(SidebarState).phone.set(true);
    harness.detectChanges();
    expect(side().textContent).toContain('A channel is a lasting thread');
    expect(host.querySelector('.empty p')?.textContent).toContain('A channel is a lasting thread');
  });

  it('opens a thread: the owner on one side, each golem with its role, as markdown', async () => {
    const { harness, host } = await open();
    host.querySelector<HTMLButtonElement>('.entry')?.click();
    await harness.fixture.whenStable();
    harness.detectChanges();

    expect(host.querySelector('.thread-head h1')?.textContent).toBe('Checkout');
    expect(host.querySelector('.bearer strong')?.textContent).toContain('Builder');
    expect(
      [...host.querySelectorAll('.participants li')].map((entry) => entry.textContent?.trim()),
    ).toEqual(['Builder', 'Writer']);
    const own = host.querySelector('.transcript > li.user > .rich');
    expect(own?.textContent?.trim()).toBe('Ship the checkout <b>x</b>');
    expect(own?.querySelector('b')).toBeNull();
    const golems = [...host.querySelectorAll<HTMLElement>('.transcript > li.assistant')];
    expect(golems[0]?.style.getPropertyValue('--bot-edge')).not.toBe('');
    expect(golems[0]?.style.getPropertyValue('--bot-bubble')).not.toBe('');
    expect(golems.map((entry) => entry.querySelector('.role')?.textContent)).toEqual([
      'Bearer',
      'Delegated to Writer',
      'Delegate',
      'Delegate',
    ]);
    const reply = golems[0]?.querySelector('.rich');
    expect(reply?.querySelector('table td')?.textContent).toBe('#12');
    expect(reply?.querySelector('strong')?.textContent).toBe('MERGEABLE');
    expect(reply?.querySelector('.mention')?.textContent).toBe('@Writer');
    expect(reply?.textContent).not.toContain('|');
    expect(reply?.textContent).not.toContain('**');
    expect(golems[3]?.querySelector('.flag.failed')?.textContent).toBe('Failed');
  });

  it("shows the chat's own emergency stop for a golem of the channel that drives a computer (ADR 0255)", async () => {
    const { harness, host } = await open();
    host.querySelector<HTMLButtonElement>('.entry')?.click();
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(host.querySelector('fauve-machine-control-banner button')).toBeNull();
    TestBed.inject(ComputerControlStore).updateKeyedOne('CONTROLS', writer, {
      computer: { id: 'mac-1', name: 'Mac mini' },
      active: true,
      stopped: false,
    });
    harness.detectChanges();
    const stop = host.querySelector<HTMLButtonElement>('fauve-machine-control-banner button.stop');
    expect(stop?.textContent).toContain('Stop machine control');
    expect(host.querySelector('ol.transcript fauve-machine-control-banner')).toBeNull();
  });

  it("draws a golem's tag as the chat's chip, with its avatar, and opens that golem", async () => {
    const fake = new FakeChannels();
    const owner = thread[0];
    if (owner === undefined) {
      throw new Error('no thread');
    }
    const tagged = [{ ...owner, text: 'Ask @writer for the copy' }, ...thread.slice(1)];
    fake.get = (id) => of(fake.full(id, { messages: tagged }));
    const { harness, host } = await open('/channels/c1', fake);
    await harness.fixture.whenStable();
    harness.detectChanges();

    const chips = [
      host.querySelector<HTMLElement>('.transcript > li.user > .rich .mention'),
      host.querySelector<HTMLElement>('.transcript > li.assistant > .rich .mention'),
    ];
    expect(chips.map((chip) => chip?.textContent)).toEqual(['@writer', '@Writer']);
    for (const chip of chips) {
      expect(chip?.classList.contains('golem-tag')).toBe(true);
      const avatar = chip?.querySelector('fauve-bot-avatar');
      expect(avatar?.getAttribute('data-bot-id')).toBe(writer);
      expect(avatar?.querySelector('svg')).not.toBeNull();
      expect(chip?.querySelector('.golem-tag-name')?.textContent).toBe(
        chip === chips[0] ? 'writer' : 'Writer',
      );
      expect(chip?.style.getPropertyValue('--bot-edge')).toBe('#33ddaa');
    }

    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    chips[1]?.querySelector<HTMLElement>('fauve-bot-avatar')?.click();
    expect(TestBed.inject(BotsFacade).selectBot).toHaveBeenCalledWith(writer);
    expect(TestBed.inject(HomeViewState).view()).toBe('golems');
    expect(navigate).toHaveBeenCalledWith(['/']);
  });

  it("opens the card's board on the card", async () => {
    const { host } = await open('/channels/c1');
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    button(host, 'Payment').click();

    expect(navigate).toHaveBeenCalledWith(['/boards', 'shop'], {
      queryParams: { card: 'Payment' },
    });
  });

  it('enables each action as the channel stands', async () => {
    const running = await open('/channels/c2');
    expect(enabled(running.host)).toEqual({
      Stop: true,
      Resume: false,
      Reassign: false,
      Archive: true,
    });
    write(running.host, 'One more thing');
    running.harness.detectChanges();
    expect(sendButton(running.host).disabled).toBe(false);
    expect(
      running.host
        .querySelector('fauve-chat-composer [role="textbox"]')
        ?.getAttribute('data-placeholder'),
    ).toBe('Add to the current turn…');
    expect(running.host.querySelector('.chip.state')?.textContent).toBe('Running');
    TestBed.resetTestingModule();

    const idle = await open('/channels/c1');
    expect(enabled(idle.host)).toEqual({
      Stop: false,
      Resume: true,
      Reassign: true,
      Archive: true,
    });
    TestBed.resetTestingModule();

    const archived = await open('/channels/c3');
    expect(enabled(archived.host)).toEqual({
      Stop: false,
      Resume: false,
      Reassign: false,
      Archive: false,
    });
    expect(archived.host.querySelector('fauve-chat-composer')).toBeNull();
    expect(archived.host.querySelector('.read-only')?.textContent).toContain('archived');
  });

  it('hides spoken acknowledgements and keeps activity below a typed follow-up', async () => {
    const fake = new FakeChannels();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(at) + 12_000);
    fake.get = (id) =>
      of({
        ...summary(id, { running: true }),
        messages: [
          message(1, { status: 'running' }),
          message(2, { spoken: true, text: 'I will pass this on.' }),
          message(3, {
            authorKind: 'owner',
            role: 'owner',
            botId: null,
            delivery: 'steered',
            deliveredTo: builder,
            text: 'Here is the link.',
          }),
        ],
      });
    const { host } = await open('/channels/c1', fake).finally(() => clock.mockRestore());
    const rows = [...host.querySelectorAll('.transcript > li')];
    expect(rows.map((row) => row.getAttribute('data-message-id'))).toEqual(['m3', null]);
    expect(host.querySelector('.transcript')?.textContent).not.toContain('I will pass this on.');
    expect(rows[0]?.textContent).toContain('Steered to Builder');
    const activity = rows[1]?.querySelector('fauve-companion-activity');
    expect(activity?.textContent).toContain('Builder');
    expect(host.querySelector('fauve-work-actor, fauve-working-row')).toBeNull();
    expect(activity?.querySelector('.seconds')?.textContent).toBe('12 s');
  });

  it('shows a running row as working, and stops its one golem only once the owner confirms', async () => {
    const fake = new FakeChannels();
    fake.listed[1] = summary('c2', {
      title: 'Docs',
      running: true,
      working: [{ botId: builder, role: 'bearer' }],
    });
    const original = fake.get.bind(fake);
    fake.get = (id: string) =>
      id === 'c2'
        ? of({ ...fake.listed[1], messages: [message(1, { status: 'running', channelId: 'c2' })] })
        : original(id);
    const { harness, host } = await open('/channels/c2', fake);
    const activity = host.querySelector('fauve-companion-activity');
    expect(activity?.querySelector('[role="status"]')?.textContent).toContain(
      'Builder · Working on it',
    );
    expect(activity?.querySelector('button, [role=dialog]')).toBeNull();
    expect(host.querySelector('.empty-thread, .transcript .assistant')).toBeNull();

    const stop = button(host.querySelector('.actions') ?? host, 'Stop');
    expect(stop.getAttribute('aria-haspopup')).toBe('dialog');
    stop.click();
    harness.detectChanges();
    expect(host.querySelector('[aria-label="Stop which agent"]')).toBeNull();
    const dialog = host.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain('Stop Builder?');
    expect(dialog?.textContent).toContain('Builder bears this channel, so its whole turn stops');
    button(dialog ?? host, 'Cancel').click();
    harness.detectChanges();
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(fake.calls).toEqual([]);

    button(host.querySelector('.actions') ?? host, 'Stop').click();
    harness.detectChanges();
    button(host.querySelector('[role="alertdialog"]') ?? host, 'Stop').click();
    harness.detectChanges();

    expect(fake.calls).toEqual([['stop', 'c2', builder]]);
    expect(host.querySelector('.chip.state')?.textContent).toBe('Stopped');
    expect(host.querySelector('fauve-companion-activity')).toBeNull();
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
  });

  describe('Stop with several golems working (ADR 0217)', () => {
    function busyChannel(): { fake: FakeChannels; finish: () => void } {
      const fake = new FakeChannels();
      let working: ChannelSummary['working'] = [
        { botId: builder, role: 'bearer' },
        { botId: writer, role: 'delegate' },
      ];
      fake.listed[1] = summary('c2', { title: 'Docs', running: true });
      const original = fake.get.bind(fake);
      fake.get = (id: string) =>
        id === 'c2'
          ? of({
              ...fake.listed[1],
              working,
              messages: [
                message(1, { status: 'running', channelId: 'c2' }),
                message(2, { role: 'delegation', channelId: 'c2', text: 'To Writer: copy' }),
                message(3, {
                  role: 'delegate',
                  botId: writer,
                  authorName: 'Writer',
                  status: working.length > 1 ? 'running' : 'done',
                  channelId: 'c2',
                }),
              ],
            })
          : original(id);
      fake.stop = (id: string, golemId?: string) => {
        fake.calls.push(golemId === undefined ? ['stop', id] : ['stop', id, golemId]);
        working = working.filter((entry) => entry.botId !== golemId);
        return fake.get(id);
      };
      return {
        fake,
        finish: () => {
          working = [{ botId: builder, role: 'bearer' }];
        },
      };
    }

    function choices(host: HTMLElement): string[] {
      return [
        ...(host.querySelector('[aria-label="Stop which agent"]')?.querySelectorAll('button') ??
          []),
      ].map((entry) => entry.textContent?.replace(/\s+/g, ' ').trim() ?? '');
    }

    it('lists the golems working and stops the picked delegate after its confirmation', async () => {
      const { fake } = busyChannel();
      const { harness, host } = await open('/channels/c2', fake);
      const stop = button(host.querySelector('.actions') ?? host, 'Stop');
      expect(stop.getAttribute('aria-haspopup')).toBe('true');
      expect(stop.getAttribute('aria-expanded')).toBe('false');

      stop.click();
      harness.detectChanges();
      expect(stop.getAttribute('aria-expanded')).toBe('true');
      expect(choices(host)).toEqual(['Builder Bearer', 'Writer Delegate', 'Stop all', 'Cancel']);
      expect(fake.calls).toEqual([]);
      button(host, 'Cancel').click();
      harness.detectChanges();
      expect(choices(host)).toEqual([]);

      stop.click();
      harness.detectChanges();
      button(host, 'Writer Delegate').click();
      harness.detectChanges();
      expect(choices(host)).toEqual([]);
      const dialog = host.querySelector('[role="alertdialog"]');
      expect(dialog?.textContent).toContain('Stop Writer?');
      expect(dialog?.textContent).toContain(
        "Only Writer's part stops; its words so far stay. Builder is told you stopped it and goes on without it.",
      );
      expect(fake.calls).toEqual([]);
      button(dialog ?? host, 'Stop').click();
      harness.detectChanges();

      expect(fake.calls).toEqual([['stop', 'c2', writer]]);
      expect(host.querySelector('.chip.state')?.textContent).toBe('Running');
      button(host.querySelector('.actions') ?? host, 'Stop').click();
      harness.detectChanges();
      expect(choices(host)).toEqual([]);
      expect(host.querySelector('[role="alertdialog"]')?.textContent).toContain('Stop Builder?');
    });

    it('stops every golem with Stop all, once confirmed', async () => {
      const { fake } = busyChannel();
      const { harness, host } = await open('/channels/c2', fake);
      button(host.querySelector('.actions') ?? host, 'Stop').click();
      harness.detectChanges();
      button(host, 'Stop all').click();
      harness.detectChanges();
      const dialog = host.querySelector('[role="alertdialog"]');
      expect(dialog?.textContent).toContain('Stop every agent?');
      button(dialog ?? host, 'Cancel').click();
      harness.detectChanges();
      expect(fake.calls).toEqual([]);

      button(host.querySelector('.actions') ?? host, 'Stop').click();
      harness.detectChanges();
      button(host, 'Stop all').click();
      harness.detectChanges();
      button(host.querySelector('[role="alertdialog"]') ?? host, 'Stop all').click();
      harness.detectChanges();
      expect(fake.calls).toEqual([['stop', 'c2']]);
    });

    it('closes the confirmation with nothing sent when that golem finished first', async () => {
      const { fake, finish } = busyChannel();
      const { harness, host } = await open('/channels/c2', fake);
      button(host.querySelector('.actions') ?? host, 'Stop').click();
      harness.detectChanges();
      button(host, 'Writer Delegate').click();
      harness.detectChanges();
      expect(host.querySelector('[role="alertdialog"]')).not.toBeNull();

      finish();
      TestBed.inject(ChannelChanges).tell('c2');
      harness.detectChanges();

      expect(host.querySelector('[role="alertdialog"]')).toBeNull();
      expect(host.textContent).toContain('The agent finished; nothing was stopped.');
      expect(fake.calls).toEqual([]);
    });
  });

  it("posts with the chat's composer and clears it once the gateway stored the message", async () => {
    const { harness, host, fake } = await open('/channels/c1');
    expect(host.querySelector('form.reply')).toBeNull();
    const composer = host.querySelector('fauve-chat-composer');
    expect(composer?.querySelector('.photo-button')).not.toBeNull();
    expect(composer?.querySelector('[role="textbox"][contenteditable="true"]')).not.toBeNull();
    expect(composer?.querySelector('fauve-voice-dictation')).not.toBeNull();
    expect(composer?.querySelector('[role="textbox"]')?.getAttribute('data-placeholder')).toBe(
      'Write to Builder…',
    );

    const field = write(host, '  Add Apple Pay  ');
    harness.detectChanges();
    sendButton(host).click();
    harness.detectChanges();

    expect(fake.calls).toEqual([['post', 'c1', 'Add Apple Pay']]);
    expect(field.textContent).toBe('');
  });

  it('sends during a turn: the message shows at once, then how it reached the golems (ADR 0216)', async () => {
    const { harness, host, fake } = await open('/channels/c2');
    fake.held = new Subject<Channel>();
    write(host, 'Use the v2 notes');
    harness.detectChanges();
    sendButton(host).click();
    harness.detectChanges();

    expect(fake.calls).toEqual([['post', 'c2', 'Use the v2 notes']]);
    const id = fake.postedIds[0] ?? '';
    const pending = host.querySelector(`.transcript > li[data-message-id="${id}"]`);
    expect(pending?.textContent).toContain('Use the v2 notes');
    expect(pending?.querySelector('.channel-delivery[data-delivery]')?.textContent).toContain(
      'Sending…',
    );
    write(host, 'And the v3 ones');
    harness.detectChanges();
    expect(sendButton(host).disabled).toBe(false);

    fake.held.next(
      fake.full('c2', {
        messages: [
          {
            id,
            channelId: 'c2',
            seq: 1,
            authorKind: 'owner',
            botId: null,
            authorName: 'Owner',
            role: 'owner',
            text: 'Use the v2 notes',
            delivery: 'queued',
            status: 'done',
            createdAt: at,
            updatedAt: at,
          },
        ],
      }),
    );
    harness.detectChanges();
    const rows = host.querySelectorAll(`.transcript > li[data-message-id="${id}"]`);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.querySelector('.channel-delivery[data-delivery]')?.textContent).toContain(
      'Queued for the next turn',
    );
  });

  describe('reply and react, as in a golem chat (ADR 0209)', () => {
    function row(host: HTMLElement, id: string): HTMLElement {
      const found = host.querySelector<HTMLElement>(`.transcript > li[data-message-id="${id}"]`);
      if (found === null) {
        throw new Error(`no row ${id}`);
      }
      return found;
    }

    function quick(host: HTMLElement, id: string, label: 'React' | 'Reply'): HTMLButtonElement {
      const found = row(host, id).querySelector<HTMLButtonElement>(
        `:scope > fauve-message-quick-actions button[aria-label="${label}"]`,
      );
      if (found === null) {
        throw new Error(`no ${label} on ${id}`);
      }
      return found;
    }

    it("replies to a golem's message: the bar quotes it, Send carries it, and it clears", async () => {
      const { harness, host, fake } = await open('/channels/c1');
      expect(host.querySelectorAll('.transcript > li > fauve-message-quick-actions')).toHaveLength(
        5,
      );
      quick(host, 'm4', 'Reply').click();
      harness.detectChanges();
      expect(host.querySelector('.reply-bar .reply-text')?.textContent).toBe('Writer: Draft ready');

      write(host, 'Ship this draft');
      harness.detectChanges();
      sendButton(host).click();
      harness.detectChanges();

      expect(fake.calls).toEqual([['post', 'c1', 'Ship this draft', { replyToId: 'm4' }]]);
      expect(host.querySelector('.reply-bar')).toBeNull();
    });

    it("replies to the owner's own message, and Cancel drops the reply", async () => {
      const { harness, host, fake } = await open('/channels/c1');
      quick(host, 'm1', 'Reply').click();
      harness.detectChanges();
      expect(host.querySelector('.reply-bar .reply-text')?.textContent).toBe(
        'You: Ship the checkout <b>x</b>',
      );
      host
        .querySelector<HTMLButtonElement>('.reply-bar button[aria-label="Cancel reply"]')
        ?.click();
      harness.detectChanges();
      expect(host.querySelector('.reply-bar')).toBeNull();

      write(host, 'Plain');
      harness.detectChanges();
      sendButton(host).click();
      expect(fake.calls).toEqual([['post', 'c1', 'Plain']]);
    });

    it('shows the quote above a reply in the thread, naming who wrote it', async () => {
      const fake = new FakeChannels();
      fake.get = (id: string) =>
        of({
          ...summary(id),
          messages: [
            ...thread.slice(0, 2),
            message(6, {
              id: 'm6',
              authorKind: 'owner',
              botId: null,
              authorName: 'Owner',
              role: 'owner',
              text: 'Merge it',
              replyToId: 'm2',
            }),
            message(7, {
              id: 'm7',
              authorKind: 'owner',
              botId: null,
              authorName: 'Owner',
              role: 'owner',
              text: 'Again',
              replyToId: 'gone',
            }),
          ],
        });
      const { host } = await open('/channels/c1', fake);
      expect(row(host, 'm6').querySelector('.message-quote')?.textContent).toContain(
        'Builder: On it, **MERGEABLE**',
      );
      expect(row(host, 'm7').querySelector('.message-quote')?.textContent).toBe('Deleted message');
      expect(row(host, 'm1').querySelector('.message-quote')).toBeNull();
    });

    it("reacts to a golem's or the owner's message and takes a reaction off with a tap", async () => {
      const { harness, host, fake } = await open('/channels/c1');
      quick(host, 'm2', 'React').click();
      harness.detectChanges();
      const strip = row(host, 'm2').querySelector('.message-picker');
      expect(strip?.getAttribute('aria-label')).toBe('React');
      expect([...(strip?.querySelectorAll('fauve-reaction-choices button') ?? [])]).toHaveLength(
        messageReactions.length,
      );
      button(strip ?? host, '👍').click();
      harness.detectChanges();

      expect(fake.calls).toEqual([['react', 'c1', 'm2', ['👍']]]);
      expect(row(host, 'm2').querySelector('.message-picker')).toBeNull();
      const chip = row(host, 'm2').querySelector<HTMLButtonElement>(
        'fauve-message-reactions button',
      );
      expect(chip?.getAttribute('aria-label')).toBe('Remove reaction 👍');
      chip?.click();
      harness.detectChanges();
      expect(fake.calls.at(-1)).toEqual(['react', 'c1', 'm2', []]);
      expect(row(host, 'm2').querySelector('fauve-message-reactions')).toBeNull();

      quick(host, 'm1', 'React').click();
      harness.detectChanges();
      button(row(host, 'm1'), '❤️').click();
      harness.detectChanges();
      expect(fake.calls.at(-1)).toEqual(['react', 'c1', 'm1', ['❤️']]);
      expect(row(host, 'm1').querySelector('fauve-message-reactions')?.textContent).toContain('❤️');
    });

    it('offers neither on an archived channel, a notice, or an answer still running', async () => {
      const fake = new FakeChannels();
      fake.get = (id: string) =>
        of({
          ...summary(id, id === 'c3' ? { state: 'archived' } : {}),
          messages: [
            message(1, { id: 'n1', authorKind: 'owner', role: 'notice', text: 'Handed over' }),
            message(2, { id: 'r2', status: 'running', text: 'Partial reply', reactions: ['👍'] }),
            message(3, { id: 'd3', reactions: ['😂'] }),
          ],
        });
      const running = await open('/channels/c1', fake);
      expect(
        [...running.host.querySelectorAll('.transcript > li')].map(
          (entry) => entry.querySelector('fauve-message-quick-actions') !== null,
        ),
      ).toEqual([false, false, true, false]);
      TestBed.resetTestingModule();

      const archived = await open('/channels/c3', fake);
      expect(archived.host.querySelector('fauve-message-quick-actions')).toBeNull();
      const chip = archived.host.querySelector<HTMLButtonElement>(
        '[data-message-id="d3"] fauve-message-reactions button',
      );
      expect(chip?.textContent?.trim()).toBe('😂');
      chip?.click();
      expect(fake.calls).toEqual([]);
    });
  });

  describe('the message menu, as in a golem chat (ADR 0212)', () => {
    function row(host: HTMLElement, id: string): HTMLElement {
      const found = host.querySelector<HTMLElement>(`.transcript > li[data-message-id="${id}"]`);
      if (found === null) {
        throw new Error(`no row ${id}`);
      }
      return found;
    }

    function rightClick(target: HTMLElement): readonly ContextMenuItem[] {
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return TestBed.inject(ContextMenu).take(event);
    }

    function item(items: readonly ContextMenuItem[], label: string): ContextMenuItem {
      const found = items.find((entry) => entry.label === label);
      if (found === undefined) {
        throw new Error(`no ${label} in ${items.map((entry) => entry.label).join(', ')}`);
      }
      return found;
    }

    const labels = (items: readonly ContextMenuItem[]): string[] =>
      items.map((entry) => entry.label);

    it("offers React…, Reply, Forward… and Copy message on the owner's and each golem's message", async () => {
      const { host } = await open('/channels/c1');
      for (const id of ['m1', 'm2', 'm3', 'm4', 'm5']) {
        expect(labels(rightClick(row(host, id)))).toEqual([
          'React…',
          'Reply',
          'Forward…',
          'Copy message',
        ]);
      }
      expect(rightClick(host.querySelector<HTMLElement>('.thread-head') ?? host)).toEqual([]);
    });

    it('React… opens the emoji strip and a pick reacts through the channel', async () => {
      const { harness, host, fake } = await open('/channels/c1');
      void item(rightClick(row(host, 'm2')), 'React…').run();
      harness.detectChanges();
      const strip = row(host, 'm2').querySelector('.message-picker');
      expect(strip?.getAttribute('aria-label')).toBe('React');
      button(strip ?? host, '🙏').click();
      harness.detectChanges();
      expect(fake.calls).toEqual([['react', 'c1', 'm2', ['🙏']]]);
      expect(row(host, 'm2').querySelector('.message-picker')).toBeNull();
    });

    it('Reply quotes the message in the composer and Send carries it', async () => {
      const { harness, host, fake } = await open('/channels/c1');
      void item(rightClick(row(host, 'm4')), 'Reply').run();
      harness.detectChanges();
      expect(host.querySelector('.reply-bar .reply-text')?.textContent).toBe('Writer: Draft ready');
      write(host, 'Good');
      harness.detectChanges();
      sendButton(host).click();
      expect(fake.calls).toEqual([['post', 'c1', 'Good', { replyToId: 'm4' }]]);
    });

    it("Forward… lists every golem and sends the words to the picked one's chat", async () => {
      const { harness, host } = await open('/channels/c1');
      const router = TestBed.inject(Router);
      const bots = TestBed.inject(BotsFacade);
      void item(rightClick(row(host, 'm4')), 'Forward…').run();
      harness.detectChanges();
      const strip = row(host, 'm4').querySelector('.message-picker');
      expect(strip?.getAttribute('aria-label')).toBe('Forward to');
      expect(
        [...(strip?.querySelectorAll('button') ?? [])].map((entry) => entry.textContent?.trim()),
      ).toEqual(['Builder', 'Writer', 'Tester', 'Cancel']);
      button(strip ?? host, 'Tester').click();
      await harness.fixture.whenStable();

      expect(bots.forwardText).toHaveBeenCalledWith(
        'Writer in the channel Checkout',
        'Draft ready',
        tester,
      );
      expect(router.url).toBe('/');

      TestBed.resetTestingModule();
      const again = await open('/channels/c1');
      void item(rightClick(row(again.host, 'm1')), 'Forward…').run();
      again.harness.detectChanges();
      button(row(again.host, 'm1'), 'Builder').click();
      expect(TestBed.inject(BotsFacade).forwardText).toHaveBeenCalledWith(
        'the owner in the channel Checkout',
        'Ship the checkout <b>x</b>',
        builder,
      );
    });

    it('Copy message puts the words on the clipboard', async () => {
      const write = vi.fn(() => Promise.resolve());
      vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: write } });
      try {
        const { host } = await open('/channels/c1');
        await item(rightClick(row(host, 'm2')), 'Copy message').run();
        expect(write).toHaveBeenCalledWith(thread[1]?.text);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('the … button opens the same menu under itself', async () => {
      const { host } = await open('/channels/c1');
      const more = row(host, 'm2').querySelector<HTMLButtonElement>(
        ':scope > fauve-message-quick-actions button[aria-label="More actions"]',
      );
      expect(more).not.toBeNull();
      const menu = TestBed.inject(ContextMenu);
      const offer = vi.spyOn(menu, 'offer');
      more?.click();
      expect(offer).toHaveBeenCalledTimes(1);
      expect(labels(offer.mock.calls[0]?.[1] ?? [])).toEqual([
        'React…',
        'Reply',
        'Forward…',
        'Copy message',
      ]);
    });

    it('offers only Copy message on an answer still running or an archived channel', async () => {
      const fake = new FakeChannels();
      fake.get = (id: string) =>
        of({
          ...summary(id, id === 'c3' ? { state: 'archived' } : {}),
          messages: [
            message(1, { id: 'r1', status: 'running', text: 'Working' }),
            message(2, { id: 'd2', text: 'Done' }),
            message(3, {
              id: 'f3',
              authorKind: 'owner',
              botId: null,
              authorName: 'Owner',
              role: 'owner',
              text: '',
              attachments: [
                {
                  id: '00000000-0000-4000-9000-000000000002',
                  token: 'b'.repeat(32),
                  name: 'spec.pdf',
                  kind: 'file',
                  size: 10,
                },
              ],
            }),
          ],
        });
      const running = await open('/channels/c1', fake);
      expect(labels(rightClick(row(running.host, 'r1')))).toEqual(['Copy message']);
      expect(labels(rightClick(row(running.host, 'f3')))).toEqual(['React…', 'Reply']);
      TestBed.resetTestingModule();

      const archived = await open('/channels/c3', fake);
      expect(labels(rightClick(row(archived.host, 'd2')))).toEqual(['Copy message']);
    });
  });

  it('shows the file the owner sent on its message', async () => {
    const fake = new FakeChannels();
    fake.get = (id: string) =>
      of({
        ...summary(id),
        messages: [
          message(1, {
            authorKind: 'owner',
            botId: null,
            authorName: 'Owner',
            role: 'owner',
            text: 'Read this',
            attachments: [
              {
                id: '00000000-0000-4000-9000-000000000001',
                token: 'a'.repeat(32),
                name: 'notes.pdf',
                kind: 'file',
                size: 2048,
              },
            ],
          }),
        ],
      });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('pdf'))),
    );
    try {
      const { host } = await open('/channels/c1', fake);
      const card = host.querySelector('.transcript > li.user .attachment-card');
      expect(card?.querySelector('.attachment-name')?.textContent).toBe('notes.pdf');
      expect(
        [...(card?.querySelectorAll('button') ?? [])].map((each) =>
          each.getAttribute('aria-label'),
        ),
      ).toEqual([
        'Open notes.pdf',
        'Open notes.pdf in a new tab',
        'Copy notes.pdf',
        'Download notes.pdf',
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('plays a video in a channel with the player the chat uses (ADR 0224)', async () => {
    const fake = new FakeChannels();
    fake.get = (id: string) =>
      of({
        ...summary(id),
        messages: [
          message(1, {
            text: 'The recording',
            attachments: [
              {
                id: '00000000-0000-4000-9000-000000000004',
                token: 'd'.repeat(32),
                name: 'talk.webm',
                kind: 'file',
                size: 20 * 1024 * 1024,
              },
            ],
          }),
        ],
      });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(new Uint8Array([1, 2, 3])))),
    );
    const realCreate = URL.createObjectURL;
    const types: string[] = [];
    URL.createObjectURL = (blob: Blob) => {
      types.push(blob.type);
      return 'blob:video';
    };
    try {
      const { harness, host } = await open('/channels/c1', fake);
      await vi.waitFor(() => {
        harness.detectChanges();
        expect(host.querySelector('.transcript > li.assistant video')).not.toBeNull();
      });
      const player = host.querySelector('.transcript > li.assistant video.attachment-video');
      expect(player?.hasAttribute('controls')).toBe(true);
      expect(player?.getAttribute('src')).toBe('blob:video');
      expect(types).toEqual(['video/webm']);
    } finally {
      URL.createObjectURL = realCreate;
      vi.unstubAllGlobals();
    }
  });

  it('shows the files a golem attached on its message, as the chat does (ADR 0214)', async () => {
    const capture = {
      id: '00000000-0000-4000-9000-000000000002',
      token: 'b'.repeat(32),
      name: 'show-me.png',
      kind: 'image' as const,
      size: 512_000,
    };
    const page = {
      id: '00000000-0000-4000-9000-000000000003',
      token: 'c'.repeat(32),
      name: 'show-me.html',
      kind: 'html' as const,
      size: 17_000,
    };
    const fake = new FakeChannels();
    fake.get = (id: string) =>
      of({
        ...summary(id),
        messages: [message(1, { text: 'Here is the page.', attachments: [capture, page] })],
      });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(new Uint8Array([1, 2, 3])))),
    );
    const realCreate = URL.createObjectURL;
    URL.createObjectURL = () => 'blob:file';
    try {
      const { harness, host } = await open('/channels/c1', fake);
      const row = (): Element | null => host.querySelector('.transcript > li.assistant');
      await vi.waitFor(() => {
        harness.detectChanges();
        expect(row()?.querySelector('fauve-chat-image img')?.getAttribute('src')).toBe('blob:file');
      });
      expect(row()?.querySelector('.attachment-name')?.textContent?.trim()).toBe('show-me.html');
      const action = (label: string): HTMLButtonElement | undefined =>
        [...(row()?.querySelectorAll<HTMLButtonElement>('.attachment-action') ?? [])].find(
          (each) => each.textContent?.trim() === label,
        );
      action('Preview')?.click();
      harness.detectChanges();
      const frame = row()?.querySelector('iframe.attachment-preview');
      expect(frame?.getAttribute('sandbox')).toBe('');
      expect(frame?.getAttribute('src')).toBe('blob:file');
      action('Open')?.click();
      harness.detectChanges();
      const viewer = host.querySelector('fauve-attachment-viewer');
      expect(viewer?.querySelector('[role="dialog"] h2')?.textContent).toBe('show-me.html');
      viewer?.querySelector<HTMLButtonElement>('.close')?.click();
      harness.detectChanges();
      expect(host.querySelector('fauve-attachment-viewer')).toBeNull();
      row()
        ?.querySelector<HTMLButtonElement>('fauve-chat-image button[aria-label="Open show-me.png"]')
        ?.click();
      harness.detectChanges();
      expect(
        host.querySelector('fauve-attachment-viewer .viewer-image img')?.getAttribute('src'),
      ).toBe('blob:file');
    } finally {
      URL.createObjectURL = realCreate;
      vi.unstubAllGlobals();
    }
  });

  it('hands the channel to another participant', async () => {
    const { harness, host, fake } = await open('/channels/c1');

    button(host, 'Reassign').click();
    harness.detectChanges();
    const picker = host.querySelector('.reassign');
    expect(
      [...(picker?.querySelectorAll('button') ?? [])].map((entry) => entry.textContent?.trim()),
    ).toEqual(['Writer', 'Cancel']);
    button(picker ?? host, 'Writer').click();
    harness.detectChanges();

    expect(fake.calls).toEqual([['reassign', 'c1', writer]]);
    expect(host.querySelector('.bearer strong')?.textContent).toContain('Writer');
  });

  it('edits the name and the golems in a dialog, the bearer locked in', async () => {
    const { harness, host, fake } = await open('/channels/c1');

    button(host.querySelector('.actions') ?? host, 'Settings').click();
    harness.detectChanges();
    const dialog = host.querySelector<HTMLElement>('fauve-channel-edit-dialog [role="dialog"]');
    if (dialog === null) {
      throw new Error('no edit dialog');
    }
    const boxes = () =>
      [...dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].map((box) => ({
        name: box.closest('label')?.querySelector('.name')?.textContent?.trim(),
        checked: box.checked,
        disabled: box.disabled,
      }));
    expect(boxes()).toEqual([
      { name: 'Builder', checked: true, disabled: true },
      { name: 'Writer', checked: true, disabled: false },
      { name: 'Tester', checked: false, disabled: false },
    ]);
    expect(dialog.querySelector('.count')?.textContent?.trim()).toBe('2 / 8');
    expect(dialog.textContent).toContain(
      'To hand the channel to another agent, choose Reassign in Channel actions.',
    );

    type(dialog.querySelector<HTMLInputElement>('input[name="title"]'), 'Checkout v2');
    const [, writerBox, testerBox] = [
      ...dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ];
    writerBox?.dispatchEvent(new Event('change'));
    testerBox?.dispatchEvent(new Event('change'));
    harness.detectChanges();
    expect(boxes().map((box) => box.checked)).toEqual([true, false, true]);
    button(dialog, 'Save').click();
    harness.detectChanges();

    expect(fake.calls).toEqual([
      ['update', 'c1', { title: 'Checkout v2', participants: [tester] }],
    ]);
    expect(host.querySelector('fauve-channel-edit-dialog')).toBeNull();
    expect(
      [...host.querySelectorAll('.participants li')].map((entry) => entry.textContent?.trim()),
    ).toEqual(['Builder', 'Tester']);
  });

  it('says a golem taken out while it answers finishes its turn, and cancels with nothing sent', async () => {
    const fake = new FakeChannels();
    fake.listed = [
      summary('c1', { title: 'Checkout', participants: [builder, writer], running: true }),
    ];
    const full = fake.get.bind(fake);
    fake.get = (id) =>
      full(id).pipe(
        map((channel) => ({
          ...channel,
          messages: [
            message(6, {
              role: 'delegate',
              botId: writer,
              authorName: 'Writer',
              status: 'running',
            }),
          ],
        })),
      );
    const { harness, host } = await open('/channels/c1', fake);

    expect(button(host.querySelector('.actions') ?? host, 'Settings').disabled).toBe(false);
    button(host.querySelector('.actions') ?? host, 'Settings').click();
    harness.detectChanges();
    const dialog = host.querySelector<HTMLElement>('fauve-channel-edit-dialog') ?? host;
    dialog
      .querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]
      ?.dispatchEvent(new Event('change'));
    harness.detectChanges();
    expect(dialog.querySelector('.leaving')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Writer is answering now: its turn finishes, then it gets no more messages here. Nothing is stopped.',
    );
    button(dialog, 'Cancel').click();
    harness.detectChanges();
    expect(host.querySelector('fauve-channel-edit-dialog')).toBeNull();
    expect(fake.calls).toEqual([]);
  });

  it('offers no edit on an archived channel', async () => {
    const { host } = await open('/channels/c3');
    expect(button(host.querySelector('.actions') ?? host, 'Settings').disabled).toBe(true);
  });

  it('deletes an archived thread only after confirmation and leaves the channel', async () => {
    const { harness, host, fake } = await open('/channels/c3');
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    for (const action of ['Cancel', 'Delete']) {
      button(host.querySelector('.actions') ?? host, 'Delete').click();
      harness.detectChanges();
      const dialog = host.querySelector('[role="alertdialog"]');
      expect(dialog?.textContent).toContain('Delete Old?');
      expect(fake.calls).toEqual([]);
      button(dialog ?? host, action).click();
      harness.detectChanges();
    }
    expect(fake.calls).toEqual([['remove', 'c3']]);
    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(['/channels'], { replaceUrl: true }),
    );
  });

  it('archives only once the owner confirms', async () => {
    const { harness, host, fake } = await open('/channels/c1');

    button(host.querySelector('.actions') ?? host, 'Archive').click();
    harness.detectChanges();
    const dialog = host.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain('Archive Checkout?');
    button(dialog ?? host, 'Cancel').click();
    harness.detectChanges();
    expect(fake.calls).toEqual([]);

    button(host.querySelector('.actions') ?? host, 'Archive').click();
    harness.detectChanges();
    button(host.querySelector('[role="alertdialog"]') ?? host, 'Archive').click();
    harness.detectChanges();

    expect(fake.calls).toEqual([['archive', 'c1']]);
    expect(host.querySelector('.reply')).toBeNull();
  });

  it('creates a channel with a bearer, participants, and a first message', async () => {
    const { harness, host, fake } = await open();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    button(host.querySelector('.side') ?? host, 'New channel').click();
    harness.detectChanges();
    const form = host.querySelector('form.new-form');
    expect(button(form ?? host, 'Create channel').disabled).toBe(true);
    type(form?.querySelector('input[type="text"]') ?? null, 'Launch');
    const checks = [...(form?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])];
    expect(checks.map((check) => [check.checked, check.disabled])).toEqual([
      [true, true],
      [false, false],
      [false, false],
    ]);
    checks[2]?.click();
    type(form?.querySelector('textarea') ?? null, 'Plan the launch');
    harness.detectChanges();
    button(form ?? host, 'Create channel').click();
    harness.detectChanges();

    expect(fake.calls).toEqual([
      [
        'create',
        { title: 'Launch', bearerId: builder, participants: [tester], message: 'Plan the launch' },
      ],
    ]);
    expect(navigate).toHaveBeenCalledWith(['/channels', 'c9']);
  });
});

describe('ChannelsPage focus (ADR 0201)', () => {
  afterEach(() => {
    localStorage.removeItem(projectFocusKey);
    TestBed.resetTestingModule();
  });

  it('lists only the channels of the projects in focus, and tags a project channel', async () => {
    localStorage.setItem(projectFocusKey, JSON.stringify({ scope: 'work', boardIds: [] }));
    const fake = new FakeChannels();
    fake.listed = [
      summary('c1', { title: 'Shop project', boardId: 'shop', project: true }),
      summary('c2', { title: 'CRM card', boardId: 'crm', cardId: 'k1' }),
      summary('c3', { title: 'Loose' }),
    ];
    const { harness, host } = await open('/channels', fake, [
      { id: 'shop', scope: 'personal', name: 'Shop' },
      { id: 'crm', scope: 'work', name: 'CRM' },
    ]);
    const titles = () =>
      [...host.querySelectorAll('.list .entry .name')].map((entry) => entry.textContent?.trim());
    expect(titles()).toEqual(['CRM card']);
    TestBed.inject(ProjectFocusState).set({ scope: 'personal', boardIds: [] });
    harness.detectChanges();
    expect(titles()).toEqual(['Shop project']);
    expect(host.querySelector('.list .tag')?.textContent?.trim()).toBe('Project');
    TestBed.inject(ProjectFocusState).clear();
    harness.detectChanges();
    expect(titles()).toEqual(['Shop project', 'CRM card', 'Loose']);
  });
});

describe('ChannelsPage beside the companion', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  const beside = (url: string, fake = new FakeChannels()): ReturnType<typeof open> => {
    TestBed.configureTestingModule({ providers: [PlaceStage] });
    return open(url, fake);
  };
  const said = (): string | undefined => TestBed.inject(PlaceStage).talk()?.line;

  it('puts only the current channel action beside its participants and resets on navigation', async () => {
    const fake = new FakeChannels();
    fake.get = (id) =>
      of({
        ...summary(id, { running: true }),
        messages: [
          message(1, {
            channelId: id,
            status: 'running',
            progress: {
              turnId: 'shared',
              startedAt: at,
              text: id === 'c1' ? 'Reading files' : 'Searching the web',
            },
          }),
        ],
      });
    const { host, harness } = await beside('/channels/c1', fake);
    const progress = () => host.querySelector('.people fauve-companion-activity');
    expect(progress()?.querySelector('button')?.textContent).toContain('Reading files');
    expect(
      host.querySelector('fauve-activity-badge, .transcript fauve-companion-activity, .seconds'),
    ).toBeNull();
    await harness.navigateByUrl('/channels/c2');
    harness.detectChanges();
    expect(progress()?.textContent).toContain('Searching the web');
    expect(progress()?.textContent).not.toContain('Reading files');
    const previous = progress();
    TestBed.inject(GatewayConnection).save('https://another.example');
    harness.detectChanges();
    expect(progress()).not.toBe(previous);
  });

  it('seats the golems of each channel, and says which one is at work', async () => {
    const { host } = await beside('/channels');
    expect(host.querySelector('aside, #fauve-side-panel, fauve-side-panel-toggle')).toBeNull();
    const tiles = [...host.querySelectorAll('fauve-channel-shelf a.tile')];
    expect(tiles.map((tile) => tile.querySelector('strong')?.textContent)).toEqual([
      'Checkout',
      'Docs',
      'Old',
    ]);
    expect(tiles[0]?.getAttribute('href')).toBe('/channels/c1');
    expect(tiles[0]?.querySelector('.who')?.textContent).toBe('Builder, Writer');
    expect(tiles[0]?.querySelectorAll('fauve-golem-portrait')).toHaveLength(2);
    expect(tiles[1]?.querySelector('.state.running')).not.toBeNull();
    expect(tiles[2]?.classList).toContain('archived');
    expect(said()).toBe('They are at work in Docs.');
  });

  it('opens on all the channels, whichever was open last', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation((key) =>
      key.endsWith('|last') ? 'c1' : null,
    );
    const { harness, host } = await beside('/channels');
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(TestBed.inject(Router).url).toBe('/channels');
    expect(host.querySelectorAll('fauve-channel-shelf a.tile')).toHaveLength(3);
  });

  it('says who leads the channel that is open', async () => {
    await beside('/channels/c1');
    expect(said()).toBe('Builder leads this one with Writer.');
  });

  it('starts a channel, and asks before it deletes one', async () => {
    const { harness, host, fake } = await beside('/channels');
    host.querySelector<HTMLButtonElement>('button[aria-label="Delete channel Docs"]')?.click();
    harness.detectChanges();
    expect(fake.calls).toEqual([]);
    expect(host.ownerDocument.querySelector('dialog, [role="alertdialog"]')).not.toBeNull();
    button(host, 'Cancel').click();
    harness.detectChanges();
    button(host, 'New channel').click();
    harness.detectChanges();
    expect(host.querySelector('fauve-channel-shelf')).toBeNull();
    expect(button(host, 'Create channel')).toBeDefined();
  });
});
