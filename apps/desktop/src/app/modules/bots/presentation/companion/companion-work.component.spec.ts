import { Component, input, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { Approval, Bot } from '@fauve/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { WorkFacade, type Told } from '@/modules/bots/application/facades/work.facade';
import type { ChatMessage } from '@/modules/bots/core/models/bot.model';
import type { Job } from '@/modules/bots/core/rules/companion';
import type { Step } from '@/modules/bots/core/rules/work-trail';
import { ApprovalCard } from '@/modules/bots/presentation/approval-card/approval-card.component';
import { CompanionWork } from '@/modules/bots/presentation/companion/companion-work.component';
import { GolemPortrait } from '@/modules/bots/presentation/golem-portrait/golem-portrait.component';

@Component({ selector: 'fauve-approval-card', template: 'card' })
class CardStub {
  readonly approval = input.required<Approval>();
  readonly showActor = input(true);
}
@Component({ selector: 'fauve-golem-portrait', template: '' })
class PortraitStub {
  readonly botId = input.required<string>();
  readonly appearance = input<unknown>();
  readonly busy = input(false);
  readonly stone = input(false);
}

const job: Job = {
  id: 't1',
  botId: 'coder',
  golem: 'Coder',
  turnId: 't1',
  sessionId: null,
  label: 'Fix the login',
  status: 'Running tests…',
  writing: 'The cookie is',
  startedAt: new Date(Date.now() - 8.5 * 60_000).toISOString(),
  color: '#5ee0c8',
  waiting: false,
};
const bot = (id: string, name: string, over: Partial<Bot> = {}): Bot =>
  ({ id, name, appearance: null, lastMessage: null, lastMessageAt: null, ...over }) as Bot;
const said = (role: 'user' | 'assistant', content: string): ChatMessage =>
  ({ id: content, role, content, createdAt: new Date().toISOString() }) as ChatMessage;

describe('CompanionWork', () => {
  const jobs = signal<readonly Job[]>([]);
  const stopping = signal<ReadonlySet<string>>(new Set());
  const approvals = signal<readonly Approval[]>([]);
  const bots = signal<readonly Bot[]>([]);
  const lately = signal<readonly Bot[]>([]);
  const steps = signal<ReadonlyMap<string, readonly Step[]>>(new Map());
  const told = signal<ReadonlyMap<string, Told>>(new Map());
  const toldBy = (botId: string) => told().get(botId) ?? null;
  const stop = vi.fn();
  const read = vi.fn();
  let fixture: ComponentFixture<CompanionWork>;

  beforeEach(() => {
    vi.clearAllMocks();
    jobs.set([job]);
    stopping.set(new Set());
    approvals.set([]);
    bots.set([bot('moss', 'Moss'), bot('coder', 'Coder')]);
    lately.set([]);
    steps.set(new Map());
    told.set(new Map());
    TestBed.configureTestingModule({
      providers: [
        {
          provide: CompanionFacade,
          useValue: { jobs, stopping, approvals, stop, id: () => 'moss', golem: () => bots()[0] },
        },
        { provide: WorkFacade, useValue: { lately, steps, toldBy, read } },
        { provide: BotsFacade, useValue: { bots } },
      ],
    });
    TestBed.overrideComponent(CompanionWork, {
      remove: { imports: [ApprovalCard, GolemPortrait] },
      add: { imports: [CardStub, PortraitStub] },
    });
  });

  function open(golem: string | null = null): HTMLElement {
    fixture = TestBed.createComponent(CompanionWork);
    fixture.componentRef.setInput('golem', golem);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  const cards = (host: HTMLElement): HTMLElement[] => [
    ...host.querySelectorAll<HTMLElement>('.jobs > li'),
  ];
  const tap = (host: HTMLElement, selector: string): void => {
    host.querySelector<HTMLButtonElement>(selector)?.click();
    fixture.detectChanges();
  };

  it('only shows work from the open board, even when the same agent works elsewhere', () => {
    jobs.set([job, { ...job, id: 't2', boardId: 'web', label: 'Ship site' }]);
    lately.set([bot('scout', 'Scout', { lastMessage: 'Unrelated news' })]);
    told.set(
      new Map([
        ['coder', { state: 'read', asked: null, answer: said('assistant', 'Other reply') }],
      ]),
    );
    const host = open();
    fixture.componentRef.setInput('boardId', 'web');
    fixture.detectChanges();
    expect(cards(host)).toHaveLength(1);
    tap(host, '.job');
    expect(host.textContent).toContain('Ship site');
    expect(host.textContent).not.toContain('Other reply');
    expect(host.textContent).not.toContain('Unrelated news');
  });

  it('tells what each golem does, for how long, and stops one', () => {
    jobs.set([job, { ...job, id: 'scout', botId: 'scout', turnId: null, waiting: true }]);
    const host = open();
    const [first, second] = cards(host);
    expect(first?.textContent).toContain('Running tests…');
    expect(first?.textContent).toContain('8 min');
    expect(second?.textContent).toContain('Waiting for your OK');
    expect(host.querySelectorAll('.stop')).toHaveLength(1);
    tap(host, '.stop');
    expect(stop).toHaveBeenCalledWith(job);
    stopping.set(new Set(['t1']));
    fixture.detectChanges();
    expect(host.querySelector<HTMLButtonElement>('.stop')?.disabled).toBe(true);
    jobs.set([]);
    fixture.detectChanges();
    expect(host.textContent).toContain('Nothing right now');
  });

  it('opens a job on its steps and its words, and lets the owner ask about it', () => {
    steps.set(new Map([['t1', [{ text: 'Reading the ticket', at: 1 }]]]));
    told.set(
      new Map([['coder', { state: 'read', asked: said('user', 'Fix **it**'), answer: null }]]),
    );
    const host = open();
    const asked: string[] = [];
    fixture.componentInstance.ask.subscribe((text) => asked.push(text));
    expect(host.querySelector('.more')).toBeNull();
    expect(read).not.toHaveBeenCalled();
    tap(host, '.job');
    expect(read).toHaveBeenCalledWith('coder', null);
    const more = host.querySelector('.more');
    expect(more?.querySelector('ol')?.textContent).toContain('Reading the ticket');
    expect(more?.textContent).toContain('The cookie is');
    expect(more?.textContent).toContain('Fix it');
    tap(host, '.more > .quiet');
    expect(asked).toEqual(['How is Coder getting on with “Fix the login”?']);
    tap(host, '.job');
    expect(host.querySelector('.more')).toBeNull();
  });

  it('keeps a delegated request folded even when the phone opens the job directly', () => {
    jobs.set([{ ...job, label: 'Moss → Coder', askedBy: 'Moss' }]);
    const content =
      'From Moss (another bot, not the owner):\n<<bot-ab>>\nMoss. Check the tests.\n<</bot-ab>>';
    told.set(new Map([['coder', { state: 'read', asked: said('user', content), answer: null }]]));
    const host = open('coder');
    const details = host.querySelector('details');
    expect(details?.open).toBe(false);
    expect(details?.querySelector('summary')?.textContent).toContain('Request from Moss');
    tap(host, 'summary');
    expect(details?.open).toBe(true);
    expect(details?.querySelector('p')?.textContent).toBe('Check the tests.');
    expect(toldBy('coder')?.asked?.content).toBe(content);
    const ask = vi.fn();
    fixture.componentInstance.ask.subscribe(ask);
    tap(host, '.more > .quiet');
    expect(ask).toHaveBeenCalledWith('How is Coder getting on with the request from Moss?');
  });

  it('keeps the card of a golem open when its work ends, with the answer', () => {
    const host = open('coder');
    expect(cards(host)[0]?.classList).toContain('shown');
    lately.set([bot('coder', 'Coder', { lastMessage: 'Fixed.' })]);
    told.set(
      new Map([
        ['coder', { state: 'read', asked: null, answer: said('assistant', 'It is **fixed**.') }],
      ]),
    );
    jobs.set([]);
    fixture.detectChanges();
    expect(host.querySelector('.past.shown .rich strong')?.textContent).toBe('fixed');
    jobs.set([{ ...job, id: 't2' }]);
    lately.set([]);
    fixture.detectChanges();
    expect(cards(host)[0]?.classList).toContain('shown');
  });

  it('reads the golem again when it has said more', () => {
    open('coder');
    expect(read).toHaveBeenCalledTimes(1);
    bots.set([bot('moss', 'Moss'), bot('coder', 'Coder')]);
    fixture.detectChanges();
    expect(read).toHaveBeenCalledTimes(1);
    bots.set([
      bot('moss', 'Moss'),
      bot('coder', 'Coder', { lastMessageAt: new Date().toISOString() }),
    ]);
    fixture.detectChanges();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('shows a golem that is asked for even when it did nothing today', () => {
    bots.set([...bots(), bot('scout', 'Scout')]);
    const host = open('scout');
    expect(host.querySelector('.past.shown')?.textContent).toContain('Scout');
    expect(read).toHaveBeenCalledWith('scout', undefined);
  });

  it('leads from its own work to the conversation, and reads nothing twice', () => {
    jobs.set([{ ...job, botId: 'moss' }]);
    const host = open('moss');
    const talked = vi.fn();
    fixture.componentInstance.talk.subscribe(talked);
    tap(host, '.more > .quiet');
    expect(talked).toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it('asks for an OK on the work that waits', () => {
    jobs.set([{ ...job, waiting: true }]);
    approvals.set([{ id: 'a1', botId: 'coder' } as Approval]);
    const host = open();
    expect(host.querySelectorAll('fauve-approval-card')).toHaveLength(1);
    expect(cards(host)[0]?.querySelector('fauve-approval-card')).not.toBeNull();
  });

  it('asks apart from the jobs when it cannot tell which one waits', () => {
    jobs.set([job, { ...job, id: 't2', turnId: 't2' }]);
    approvals.set([{ id: 'a1', botId: 'coder' } as Approval]);
    const host = open();
    expect(host.querySelector('.asker')?.textContent).toBe('Coder asks');
    expect(host.querySelectorAll('fauve-approval-card')).toHaveLength(1);
    expect(host.querySelector('.jobs fauve-approval-card')).toBeNull();
  });

  it('never lets a link of an answer take the place of the app', () => {
    lately.set([bot('coder', 'Coder')]);
    jobs.set([]);
    told.set(
      new Map([
        [
          'coder',
          { state: 'read', asked: null, answer: said('assistant', '[See](https://x.test)') },
        ],
      ]),
    );
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    const host = open('coder');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    host.querySelector('.rich a')?.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(opened).toHaveBeenCalled();
  });

  it('has the companion show what is more than words', () => {
    lately.set([bot('coder', 'Coder')]);
    jobs.set([]);
    const answer = { ...said('assistant', '```mermaid\ngraph TD; A-->B\n```'), botId: 'coder' };
    told.set(new Map([['coder', { state: 'read', asked: null, answer }]]));
    const host = open('coder');
    const asked: string[] = [];
    fixture.componentInstance.ask.subscribe((text) => asked.push(text));
    tap(host, '.more > .quiet');
    expect(asked).toEqual(['Show me the last answer of Coder, with everything in it.']);
  });
});
