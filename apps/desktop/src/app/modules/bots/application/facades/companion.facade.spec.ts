import { signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  chefGolemId,
  type Approval,
  type Bot,
  type BotTurn,
  type CompanionAnswer,
  type CompanionRequest,
  type ServerSettings,
} from '@fauve/shared';
import { Subject, of, throwError, type Observable } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import {
  CompanionFacade,
  companionFaceKey,
} from '@/modules/bots/application/facades/companion.facade';
import { CompanionUseCase } from '@/modules/bots/application/use-cases/companion.use-case';
import { ListApprovalsUseCase } from '@/modules/bots/application/use-cases/list-approvals.use-case';
import { MembersUseCase } from '@/modules/bots/application/use-cases/members.use-case';
import { ServerSettingsUseCase } from '@/modules/bots/application/use-cases/server-settings.use-case';
import { StopTurnUseCase } from '@/modules/bots/application/use-cases/stop-turn.use-case';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { HomeViewState } from '@/modules/bots/core/rules/home-view';

const mossId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const coderId = '7f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const bot = (id: string, name: string): Bot =>
  ({ id, name, appearance: null, orchestration: null }) as Bot;
const moss = bot(mossId, 'Moss');
const coder = bot(coderId, 'Coder');
const turn: BotTurn = {
  id: 't1',
  kind: 'chat',
  label: 'fix the login',
  startedAt: '2026-12-23T09:00:00Z',
};
const settings = (companionId: string | null): ServerSettings =>
  ({ companionId, companionManner: 'Calm.', preferredName: 'Ada' }) as ServerSettings;

class FakeBots {
  readonly bots = signal<readonly Bot[]>([moss, coder]);
  readonly connectionStatus = signal<string | null>('Connected to http://mini');
  readonly turnIds = signal<ReadonlySet<string>>(new Set());
  readonly turns = signal<ReadonlyMap<string, readonly BotTurn[]>>(new Map());
  readonly approvalIds = signal<ReadonlySet<string>>(new Set());
  readonly pendingApprovals = signal<readonly Approval[]>([]);
  readonly keepBot = vi.fn((kept: Bot) => this.bots.update((all) => [...all, kept]));
  readonly markTurns = vi.fn();
}

describe('CompanionFacade', () => {
  let bots: FakeBots;
  let served: () => Observable<ServerSettings>;
  let me: () => Observable<unknown>;
  let approvals: Approval[];
  let url: WritableSignal<string>;
  const updateSettings = vi.fn((change: Partial<ServerSettings>) =>
    of({ ...settings(null), ...change }),
  );
  const awaken = vi.fn<(request: CompanionRequest) => Observable<CompanionAnswer>>();
  const stop = vi.fn((_botId: string, _turnId: string) => of([]));

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    bots = new FakeBots();
    served = () => of(settings(mossId));
    me = () => of({ member: { owner: true } });
    approvals = [];
    url = signal('http://mini');
    TestBed.configureTestingModule({
      providers: [
        CompanionFacade,
        { provide: BotsFacade, useFactory: () => bots },
        {
          provide: GatewayConnection,
          useFactory: () => ({ activeId: signal('mini'), url }),
        },
        { provide: CompanionUseCase, useValue: { port: { awaken } } },
        {
          provide: ServerSettingsUseCase,
          useValue: { port: { settings: () => served(), updateSettings } },
        },
        { provide: MembersUseCase, useValue: { me: () => me() } },
        { provide: ListApprovalsUseCase, useValue: { execute: () => of(approvals) } },
        { provide: StopTurnUseCase, useValue: { execute: stop } },
      ],
    });
  });

  function open(): CompanionFacade {
    const facade = TestBed.inject(CompanionFacade);
    TestBed.tick();
    return facade;
  }

  it('finds the companion of the server, with its manner and the name of its owner', () => {
    const facade = open();
    expect(facade.stage()).toBe('ready');
    expect(facade.golem()).toBe(moss);
    expect(facade.manner()).toBe('Calm.');
    expect(facade.ownerName()).toBe('Ada');
  });

  it('asks the owner to shape one', () => {
    served = () => of(settings(null));
    expect(open().stage()).toBe('none');
  });

  it('keeps members on the golems shared with them', () => {
    served = () => of(settings(null));
    me = () => of({ member: { owner: false } });
    expect(open().stage()).toBe('unavailable');
  });

  it('counts a server without members as the owner’s own', () => {
    served = () => of(settings(null));
    me = () => throwError(() => new GatewayRequestError('not_found', 'No such route'));
    expect(open().stage()).toBe('none');
  });

  it('asks nobody to shape a golem while it does not know who holds this device', () => {
    served = () => of(settings(null));
    me = () => throwError(() => new Error('timeout'));
    expect(open().stage()).toBe('unavailable');
  });

  it('asks for a new companion once the one of the settings is gone', () => {
    const facade = open();
    bots.bots.set([coder]);
    TestBed.tick();
    expect(facade.stage()).toBe('none');
    expect(facade.golem()).toBeNull();
  });

  it('follows the role when another device gives it away', () => {
    const facade = open();
    served = () => of(settings(coderId));
    bots.connectionStatus.set('Reconnecting…');
    TestBed.tick();
    bots.connectionStatus.set('Connected to http://mini');
    TestBed.tick();
    expect(facade.golem()).toBe(coder);
  });

  it('gives the golems back to a device that is paired again as a member', () => {
    const facade = open();
    served = () => of(settings(null));
    me = () => of({ member: { owner: false } });
    bots.connectionStatus.set(null);
    TestBed.tick();
    bots.connectionStatus.set('Connected to http://mini');
    TestBed.tick();
    expect(facade.stage()).toBe('unavailable');
  });

  it('forgets the approvals of the server it left', () => {
    bots.pendingApprovals.set([{ id: 'a1', botId: coderId, status: 'pending' }] as Approval[]);
    const facade = open();
    expect(facade.approvals()).toHaveLength(1);
    bots.connectionStatus.set(null);
    bots.pendingApprovals.set([]);
    url.set('http://studio');
    TestBed.tick();
    bots.bots.set([moss, coder]);
    served = () => of(settings(mossId));
    bots.connectionStatus.set('Connected to http://studio');
    TestBed.tick();
    expect(facade.approvals()).toEqual([]);
  });

  it('leaves the golem list in front when the server cannot say', () => {
    served = () => throwError(() => new Error('broken'));
    expect(open().stage()).toBe('unavailable');
  });

  it('keeps the face of the companion on this device', () => {
    open();
    expect(JSON.parse(localStorage.getItem(companionFaceKey) ?? '{}')).toMatchObject({
      id: mossId,
      name: 'Moss',
    });
  });

  it('stands there from the first frame on the next visit', () => {
    localStorage.setItem(
      companionFaceKey,
      JSON.stringify({ server: 'mini http://mini', id: mossId, name: 'Moss', appearance: null }),
    );
    const answer = new Subject<ServerSettings>();
    served = () => answer;
    const facade = open();
    expect(facade.stage()).toBe('loading');
    expect(facade.face()).toMatchObject({ id: mossId, name: 'Moss' });
    answer.next(settings(null));
    answer.complete();
    TestBed.tick();
    expect(facade.face()).toBeNull();
    expect(localStorage.getItem(companionFaceKey)).toBeNull();
  });

  it('gathers the work and the approvals of the others, not its own', () => {
    bots.pendingApprovals.set([
      { id: 'a1', botId: coderId, status: 'pending' },
      { id: 'a2', botId: mossId, status: 'pending' },
      { id: 'a3', botId: coderId, status: 'approved' },
    ] as Approval[]);
    bots.turns.set(new Map([[coderId, [turn]]]));
    const facade = open();
    expect(facade.approvals().map((approval) => approval.id)).toEqual(['a1']);
    expect(facade.jobs()).toEqual([
      expect.objectContaining({ id: 't1', label: 'Fix the login', waiting: true }),
    ]);
    const job = facade.jobs()[0];
    if (job !== undefined) facade.stop(job);
    expect(stop).toHaveBeenCalledWith(coderId, 't1');
    expect(bots.markTurns).toHaveBeenCalledWith(coderId, []);
  });

  it('offers the golem that already leads the others for the role', () => {
    served = () => of(settings(null));
    const facade = open();
    expect(facade.candidate()).toBeNull();
    bots.bots.update((all) => [...all, { ...coder, id: 'lead', orchestration: true }]);
    expect(facade.candidate()?.id).toBe('lead');
    bots.bots.update((all) => [...all, bot(chefGolemId, 'Chef')]);
    expect(facade.candidate()?.id).toBe(chefGolemId);
  });

  it('wakes a new companion, and says why when it cannot', () => {
    served = () => of(settings(null));
    const facade = open();
    const done = vi.fn();
    const request = { name: 'Pip' } as CompanionRequest;
    awaken.mockReturnValueOnce(throwError(() => new Error('The name is taken')));
    facade.awaken(request, done);
    expect(facade.error()).toBe('The name is taken');
    expect(done).not.toHaveBeenCalled();

    const pip = bot('8f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', 'Pip');
    awaken.mockReturnValueOnce(of({ bot: pip, settings: settings(pip.id), added: [] }));
    facade.awaken(request, done);
    expect(done).toHaveBeenCalledOnce();
    expect(facade.error()).toBeNull();
    expect(facade.golem()).toBe(pip);
  });

  it('says that the server is too old when it cannot wake a golem at all', () => {
    served = () => of(settings(null));
    const facade = open();
    awaken.mockReturnValueOnce(
      throwError(() => new GatewayRequestError('not_found', 'No such route')),
    );
    facade.awaken({ name: 'Pip', botId: null } as CompanionRequest, vi.fn());
    expect(facade.error()).toContain('older than the app');
  });

  it('ends the role without touching the golem, and opens on the list again', () => {
    const facade = open();
    facade.retire();
    expect(updateSettings).toHaveBeenCalledWith({ companionId: null });
    expect(facade.stage()).toBe('none');
    expect(bots.bots()).toContain(moss);
    expect(TestBed.inject(HomeViewState).entry()).toBe('workshop');
  });

  it('comes in front for its own chat only, and only where it is the front door', () => {
    const facade = open();
    const home = TestBed.inject(HomeViewState);
    home.select('boards');
    expect(facade.greets(coderId)).toBe(false);
    expect(home.met()).toBe(false);
    expect(facade.greets(mossId)).toBe(true);
    expect(home.met()).toBe(true);
    home.enterBy('workshop');
    expect(facade.greets(mossId)).toBe(false);
  });
});
