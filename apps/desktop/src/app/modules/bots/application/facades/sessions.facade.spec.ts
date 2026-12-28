import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { GolemSession, RouteTarget, SessionList, UpdateSessionRequest } from '@fauve/shared';
import { Observable, Subject, of, throwError } from 'rxjs';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { SessionsFacade } from '@/modules/bots/application/facades/sessions.facade';
import { SessionChanges } from '@/modules/bots/application/services/session-changes';
import { SessionsUseCase } from '@/modules/bots/application/use-cases/sessions.use-case';
import { SessionsPort } from '@/modules/bots/core/ports/sessions.port';

const session = (id: string, state: GolemSession['state'] = 'idle'): GolemSession => ({
  id,
  botId: 'bot-a',
  title: `Session ${id}`,
  intent: '',
  progress: '',
  entities: [],
  openQuestion: null,
  state,
  done: false,
  createdAt: '2026-11-25T10:00:00.000Z',
  lastActivityAt: '2026-11-25T10:00:00.000Z',
  closedAt: state === 'closed' ? '2026-11-25T11:00:00.000Z' : null,
  digest: state === 'closed' ? '- a note' : null,
  notes: 0,
});

class FakePort extends SessionsPort {
  lists: Record<string, SessionList> = {};
  failure: Error | null = null;
  found: GolemSession[] = [];
  calls: unknown[][] = [];
  held: Subject<GolemSession> | null = null;

  list(botId: string): Observable<SessionList> {
    this.calls.push(['list', botId]);
    const listed = this.lists[botId];
    return listed === undefined ? throwError(() => new Error('not found')) : of(listed);
  }

  search(botId: string, query: string): Observable<GolemSession[]> {
    this.calls.push(['search', botId, query]);
    return this.failure ? throwError(() => this.failure) : of(this.found);
  }

  route(botId: string, messageId: string, to: RouteTarget): Observable<SessionList> {
    this.calls.push(['route', botId, messageId, to]);
    if (this.failure) {
      return throwError(() => this.failure);
    }
    const after: SessionList = { sessions: [session('s1', 'running')], choices: [] };
    this.lists[botId] = after;
    return of(after);
  }

  update(botId: string, sessionId: string, patch: UpdateSessionRequest): Observable<GolemSession> {
    this.calls.push(['update', botId, sessionId, patch]);
    if (this.held !== null) {
      return this.held.asObservable();
    }
    return this.failure ? throwError(() => this.failure) : of(session(sessionId));
  }

  forget(botId: string, sessionId: string): Observable<void> {
    this.calls.push(['forget', botId, sessionId]);
    return of(undefined);
  }
}

class FakeBots {
  readonly selectedBotId = signal<string | null>(null);
  readonly synced: string[] = [];
  readonly pending: string[] = [];

  syncBot(botId: string): void {
    this.synced.push(botId);
  }

  loadPending(botId: string): void {
    this.pending.push(botId);
  }
}

describe('SessionsFacade', () => {
  let port: FakePort;
  let bots: FakeBots;

  function start(): SessionsFacade {
    const facade = TestBed.inject(SessionsFacade);
    TestBed.tick();
    return facade;
  }

  beforeEach(() => {
    port = new FakePort();
    bots = new FakeBots();
    port.lists['bot-a'] = {
      sessions: [session('s1', 'running'), session('s2'), session('s3', 'closed')],
      choices: [{ messageId: 'm1', choices: [{ to: 'new', title: 'New session' }] }],
    };
    port.lists['bot-b'] = { sessions: [], choices: [] };
    TestBed.configureTestingModule({
      providers: [
        SessionsFacade,
        SessionsUseCase,
        SessionChanges,
        { provide: SessionsPort, useValue: port },
        { provide: BotsFacade, useValue: bots },
      ],
    });
  });

  it('reads the sessions of the open golem, and again when another one opens', () => {
    const facade = start();
    expect(facade.sessions()).toEqual([]);
    bots.selectedBotId.set('bot-a');
    TestBed.tick();
    expect(facade.open().map((row) => row.id)).toEqual(['s1', 's2']);
    expect(facade.closed().map((row) => row.id)).toEqual(['s3']);
    expect(facade.choices()).toHaveLength(1);
    expect(facade.byId().get('s2')?.title).toBe('Session s2');
    bots.selectedBotId.set('bot-b');
    TestBed.tick();
    expect(facade.sessions()).toEqual([]);
    expect(facade.choices()).toEqual([]);
  });

  it('uses a spoken target once and never takes a later selection from another chat', () => {
    bots.selectedBotId.set('bot-a');
    const facade = start();
    facade.setTarget('s2');
    const first = facade.captureTarget('bot-a')!;
    const second = facade.captureTarget('bot-a')!;
    bots.selectedBotId.set('bot-b');
    TestBed.tick();
    expect(first.current()).toBe('s2');
    first.consume();
    expect(second.current()).toBeUndefined();
    facade.setTarget('new');
    expect(facade.captureTarget('bot-a')).toBeNull();
    second.consume();
    expect(facade.target()).toBe('new');
  });

  it('shows no session for a gateway that has none', () => {
    bots.selectedBotId.set('bot-old');
    const facade = start();
    expect(facade.sessions()).toEqual([]);
    expect(facade.error()).toBeNull();
  });

  it("reads again when the gateway says the open golem's sessions changed, and its chat with them", () => {
    bots.selectedBotId.set('bot-a');
    const facade = start();
    const changes = TestBed.inject(SessionChanges);
    port.lists['bot-a'] = { sessions: [session('s9')], choices: [] };
    changes.tell('bot-b');
    expect(facade.open().map((row) => row.id)).toEqual(['s1', 's2']);
    changes.tell('bot-a');
    expect(facade.open().map((row) => row.id)).toEqual(['s9']);
    expect(bots.synced).toEqual(['bot-a']);
    expect(bots.pending).toEqual(['bot-a']);
    port.lists['bot-a'] = { sessions: [], choices: [] };
    changes.tell(null);
    expect(facade.sessions()).toEqual([]);
  });

  it('aims the next message at a session once, and forgets a target that is gone', () => {
    bots.selectedBotId.set('bot-a');
    const facade = start();
    expect(facade.target()).toBeNull();
    facade.setTarget('s2');
    expect(facade.target()).toBe('s2');
    expect(facade.takeTarget()).toBe('s2');
    expect(facade.target()).toBeNull();
    facade.setTarget('new');
    expect(facade.target()).toBe('new');
    facade.setTarget('gone');
    expect(facade.target()).toBeNull();
    facade.setTarget('s1');
    bots.selectedBotId.set('bot-b');
    TestBed.tick();
    expect(facade.target()).toBeNull();
    facade.setTarget(null);
    expect(facade.takeTarget()).toBeNull();
  });

  it('narrows the chat to one session and back', () => {
    bots.selectedBotId.set('bot-a');
    const facade = start();
    facade.toggleFilter('s1');
    expect(facade.filter()).toBe('s1');
    facade.toggleFilter('s1');
    expect(facade.filter()).toBeNull();
    facade.toggleFilter('s2');
    facade.clearFilter();
    expect(facade.filter()).toBeNull();
    facade.toggleFilter('gone');
    expect(facade.filter()).toBeNull();
  });

  it("folds each golem's strip until the owner opens it, and keeps it open for that golem only", () => {
    const facade = start();
    facade.toggleExpanded();
    expect(facade.expanded()).toBe(false);
    bots.selectedBotId.set('bot-a');
    TestBed.tick();
    expect(facade.expanded()).toBe(false);
    facade.toggleExpanded();
    expect(facade.expanded()).toBe(true);
    bots.selectedBotId.set('bot-b');
    TestBed.tick();
    expect(facade.expanded()).toBe(false);
    bots.selectedBotId.set('bot-a');
    TestBed.tick();
    expect(facade.expanded()).toBe(true);
    facade.toggleExpanded();
    expect(facade.expanded()).toBe(false);
  });

  it('sends a pick and shows the list the gateway answers with', () => {
    bots.selectedBotId.set('bot-a');
    const facade = start();
    facade.pick('m1', 'new');
    expect(port.calls.slice(-2)).toEqual([
      ['route', 'bot-a', 'm1', 'new'],
      ['list', 'bot-a'],
    ]);
    expect(facade.choices()).toEqual([]);
    expect(facade.sessions().map((row) => row.id)).toEqual(['s1']);
    expect(facade.busy()).toBe(false);
  });

  it('renames, closes, reopens, and reads the list again after each', () => {
    bots.selectedBotId.set('bot-a');
    const facade = start();
    facade.toggleFilter('s2');
    facade.rename('s2', 'Board polish');
    expect(port.calls.at(-2)).toEqual(['update', 'bot-a', 's2', { title: 'Board polish' }]);
    expect(port.calls.at(-1)).toEqual(['list', 'bot-a']);
    facade.close('s2');
    expect(port.calls.at(-2)).toEqual(['update', 'bot-a', 's2', { state: 'closed' }]);
    expect(facade.filter()).toBeNull();
    facade.reopen('s3');
    expect(port.calls.at(-2)).toEqual(['update', 'bot-a', 's3', { state: 'open' }]);
  });

  it('says why a change was refused', () => {
    bots.selectedBotId.set('bot-a');
    const facade = start();
    port.failure = new Error('A session that works cannot be closed; stop it first');
    facade.close('s1');
    expect(facade.error()).toBe('A session that works cannot be closed; stop it first');
    port.failure = new Error('');
    facade.pick('m1', 's2');
    expect(facade.error()).toBe('Could not send the message there');
    port.failure = null;
    facade.rename('s1', 'Fix CI');
    expect(facade.error()).toBeNull();
  });

  it('searches the closed sessions, clears on an empty search, and drops a deleted record', () => {
    bots.selectedBotId.set('bot-a');
    const facade = start();
    expect(facade.found()).toBeNull();
    port.found = [session('s3', 'closed'), session('s4', 'closed')];
    facade.search('  lockfile ');
    expect(port.calls.at(-1)).toEqual(['search', 'bot-a', 'lockfile']);
    expect(facade.found()?.map((row) => row.id)).toEqual(['s3', 's4']);
    facade.forget('s3');
    expect(port.calls).toContainEqual(['forget', 'bot-a', 's3']);
    expect(facade.found()?.map((row) => row.id)).toEqual(['s4']);
    facade.search('   ');
    expect(facade.found()).toBeNull();
  });

  it("drops an answer that comes back after another golem opened, and keeps that golem's sessions", () => {
    bots.selectedBotId.set('bot-a');
    const facade = start();
    port.lists['bot-b'] = { sessions: [session('b1')], choices: [] };
    port.held = new Subject<GolemSession>();
    facade.rename('s1', 'Fix the lockfile');
    expect(facade.busy()).toBe(true);
    bots.selectedBotId.set('bot-b');
    TestBed.tick();
    expect(facade.open().map((row) => row.id)).toEqual(['b1']);
    const reads = port.calls.length;
    port.held.next(session('s1'));
    port.held.complete();
    expect(port.calls).toHaveLength(reads);
    expect(facade.open().map((row) => row.id)).toEqual(['b1']);
    expect(facade.busy()).toBe(false);
    expect(facade.error()).toBeNull();
  });

  it('stays busy until every request on its way has answered', () => {
    bots.selectedBotId.set('bot-a');
    const facade = start();
    port.held = new Subject<GolemSession>();
    facade.rename('s1', 'One');
    const first = port.held;
    port.held = new Subject<GolemSession>();
    facade.rename('s2', 'Two');
    first.next(session('s1'));
    first.complete();
    expect(facade.busy()).toBe(true);
    port.held.error(new Error('refused'));
    expect(facade.busy()).toBe(false);
    expect(facade.error()).toBe('refused');
  });

  it('narrows the chat to a closed session a search found, though the list does not hold it', () => {
    bots.selectedBotId.set('bot-a');
    const facade = start();
    port.found = [session('old', 'closed')];
    facade.search('lockfile');
    facade.toggleFilter('old');
    expect(facade.filter()).toBe('old');
    expect(facade.filtered()?.title).toBe('Session old');
    facade.search('');
    expect(facade.found()).toBeNull();
    expect(facade.filter()).toBe('old');
    facade.toggleFilter('old');
    expect(facade.filter()).toBeNull();
    facade.search('lockfile');
    facade.toggleFilter('old');
    facade.forget('old');
    expect(facade.filter()).toBeNull();
  });

  it('does nothing with no golem open', () => {
    const facade = start();
    const before = port.calls.length;
    facade.pick('m1', 'new');
    facade.rename('s1', 'x');
    facade.forget('s1');
    facade.search('lockfile');
    facade.toggleFilter('s1');
    facade.setTarget('new');
    expect(port.calls).toHaveLength(before);
    expect(facade.filter()).toBeNull();
    expect(facade.target()).toBeNull();
  });

  it('keeps the list and the search in its store, each with the golem it was read for', () => {
    bots.selectedBotId.set('bot-a');
    const facade = start();
    port.found = [session('s9', 'closed')];
    facade.search('invoice');

    expect(facade.store.get('SESSIONS')().data?.botId).toBe('bot-a');
    expect(
      facade.store
        .get('FOUND')()
        .data?.sessions.map((row) => row.id),
    ).toEqual(['s9']);

    bots.selectedBotId.set('bot-b');
    TestBed.tick();

    expect(facade.found()).toBeNull();
    expect(facade.store.get('FOUND')().data).toBeUndefined();
    expect(facade.store.get('SESSIONS')().data?.botId).toBe('bot-b');
  });
});
