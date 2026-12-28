import { TestBed } from '@angular/core/testing';
import type { ServerSettings } from '@fauve/shared';
import { Subject } from 'rxjs';
import { ServerIconFacade } from '@/modules/bots/application/facades/server-icon.facade';
import { ServerSettingsUseCase } from '@/modules/bots/application/use-cases/server-settings.use-case';
import { ServerSettingsPort } from '@/modules/bots/core/ports/server-settings.port';

const settings = (icon: string | null): ServerSettings => ({
  name: null,
  defaultModel: null,
  defaultEffort: null,
  routineModel: null,
  approvalTimeoutMs: 60_000,
  scheduler: true,
  autonomous: false,
  providerFallback: true,
  providerFallbacks: null,
  companionId: null,
  companionManner: null,
  orchestration: false,
  sessionsRunningMax: 3,
  orchestratorModel: null,
  browserBackend: 'auto',
  usageRetentionDays: 90,
  defaultAgent: null,
  icon,
});

const home = 'data:image/webp;base64,SG9tZQ==';
const lab = 'data:image/png;base64,TGFi';

describe('ServerIconFacade', () => {
  let replies: Subject<ServerSettings>[];

  beforeEach(() => {
    replies = [];
    TestBed.configureTestingModule({
      providers: [
        ServerIconFacade,
        ServerSettingsUseCase,
        {
          provide: ServerSettingsPort,
          useValue: {
            settings: () => {
              const reply = new Subject<ServerSettings>();
              replies.push(reply);
              return reply;
            },
          },
        },
      ],
    });
  });

  it('shows the server picture, and clears it at once for another server', () => {
    const facade = TestBed.inject(ServerIconFacade);
    facade.follow('home', true);
    replies[0]?.next(settings(home));
    expect(facade.icon()).toBe(home);

    facade.follow('home', true);
    expect(facade.icon()).toBe(home);
    replies[1]?.next(settings(null));
    expect(facade.icon()).toBeNull();

    facade.follow('home', true);
    replies[2]?.next(settings(home));
    facade.follow('lab', true);
    expect(facade.icon()).toBeNull();
    replies[3]?.next(settings(lab));
    expect(facade.icon()).toBe(lab);
  });

  it('clears the old picture for a server that is not reachable, and reads nothing', () => {
    const facade = TestBed.inject(ServerIconFacade);
    facade.follow('home', true);
    replies[0]?.next(settings(home));
    facade.follow('home', false);
    expect(facade.icon()).toBe(home);
    facade.follow('lab', false);
    expect(facade.icon()).toBeNull();
    expect(replies).toHaveLength(1);
  });

  it('drops a reply that a later read, a lost connection, or a save made old', () => {
    const facade = TestBed.inject(ServerIconFacade);
    facade.follow('home', true);
    facade.follow('lab', true);
    replies[1]?.next(settings(lab));
    replies[0]?.next(settings(home));
    expect(facade.icon()).toBe(lab);

    facade.follow('lab', true);
    facade.show(settings(home));
    replies[2]?.next(settings(lab));
    expect(facade.icon()).toBe(home);

    facade.follow('lab', true);
    facade.follow('lab', false);
    replies[3]?.next(settings(null));
    expect(facade.icon()).toBe(home);
  });

  it("holds the server's display name with its picture, and forgets it for another server", () => {
    const facade = TestBed.inject(ServerIconFacade);
    facade.follow('home', true);
    expect(facade.name()).toBeNull();
    replies[0]?.next({ ...settings(home), name: 'Mac mini' });
    expect(facade.name()).toBe('Mac mini');

    facade.show({ icon: home, name: 'Salon' });
    expect(facade.name()).toBe('Salon');

    facade.follow('lab', false);
    expect(facade.name()).toBeNull();
  });

  it('keeps the initials when the settings cannot be read', () => {
    const facade = TestBed.inject(ServerIconFacade);
    facade.follow('home', true);
    replies[0]?.error(new Error('offline'));
    expect(facade.icon()).toBeNull();
  });
});
