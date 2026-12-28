import { translate } from '@/core/i18n';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import {
  chefGolemId,
  parseBotAppearance,
  type Approval,
  type Bot,
  type CompanionRequest,
  type ServerSettings,
} from '@fauve/shared';
import { Subscription, catchError, forkJoin, of, throwError } from 'rxjs';
import { GatewayConnection } from '@/connection/gateway-connection';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionUseCase } from '@/modules/bots/application/use-cases/companion.use-case';
import { ListApprovalsUseCase } from '@/modules/bots/application/use-cases/list-approvals.use-case';
import { MembersUseCase } from '@/modules/bots/application/use-cases/members.use-case';
import { ServerSettingsUseCase } from '@/modules/bots/application/use-cases/server-settings.use-case';
import { StopTurnUseCase } from '@/modules/bots/application/use-cases/stop-turn.use-case';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { jobsInHand, type Job } from '@/modules/bots/core/rules/companion';
import { HomeViewState } from '@/modules/bots/core/rules/home-view';

type Kept = Pick<ServerSettings, 'companionId' | 'companionManner' | 'preferredName'>;
type Known = {
  readonly server: string;
  readonly settings: Kept;
  readonly owner: boolean;
};

/** The companion as this device last saw it: it stands there before the server answers. */
export type CompanionFace = Pick<Bot, 'id' | 'name' | 'appearance'>;

export const companionFaceKey = 'fauve.companion';

export type CompanionStage = 'loading' | 'none' | 'ready' | 'unavailable';

/** The one golem the owner talks to, and what the others do behind it. */
@Injectable()
export class CompanionFacade {
  private readonly bots = inject(BotsFacade);
  private readonly connection = inject(GatewayConnection);
  private readonly port = inject(CompanionUseCase).port;
  private readonly settingsPort = inject(ServerSettingsUseCase).port;
  private readonly members = inject(MembersUseCase);
  private readonly listApprovals = inject(ListApprovalsUseCase);
  private readonly stopTurn = inject(StopTurnUseCase);
  private readonly home = inject(HomeViewState);

  /** Which server this is about. The ids of the built-in golems are the same on each one. */
  readonly server = computed(() => `${this.connection.activeId() ?? ''} ${this.connection.url()}`);
  private readonly knownState = signal<Known | null>(null);
  private readonly known = computed(() => {
    const known = this.knownState();
    return known?.server === this.server() ? known : null;
  });
  private readonly connected = computed(
    () => this.bots.connectionStatus()?.startsWith('Connected to ') === true,
  );
  private readonly refused = signal<string | null>(null);
  /** A companion that the settings still name, and that is gone from the server. */
  private readonly lost = signal<string | null>(null);
  private readonly approvalState = signal<readonly Approval[]>([]);
  private readonly stoppingState = signal<ReadonlySet<string>>(new Set());
  private readonly busyState = signal(false);
  private readonly errorState = signal<string | null>(null);
  private reading: Subscription | null = null;
  private approvalTicket = 0;
  private approvalServer: string | null = null;

  /** The forge is open on the companion that exists. */
  readonly reshaping = signal(false);
  readonly busy = this.busyState.asReadonly();
  readonly error = this.errorState.asReadonly();
  readonly stopping = this.stoppingState.asReadonly();
  readonly id = computed(() => this.known()?.settings.companionId ?? null);
  readonly manner = computed(() => this.known()?.settings.companionManner ?? null);
  readonly ownerName = computed(() => this.known()?.settings.preferredName ?? null);
  readonly golem = computed(() => {
    const id = this.id();
    return id === null ? null : (this.bots.bots().find((bot) => bot.id === id) ?? null);
  });
  private readonly remembered = computed(() => readFace(this.server()));
  readonly face = computed<CompanionFace | null>(() => {
    const golem = this.golem();
    return golem ?? (this.known() === null ? this.remembered() : null);
  });
  readonly stage = computed<CompanionStage>(() => {
    const known = this.known();
    if (known === null && this.refused() === this.server()) return 'unavailable';
    if (known === null || this.bots.connectionStatus() === null) return 'loading';
    if (this.golem() !== null) return 'ready';
    if (!known.owner) return 'unavailable';
    return this.id() === null || this.id() === this.lost() ? 'none' : 'loading';
  });
  /** The golem that already leads the others: it can take the role and keep its memory. */
  readonly candidate = computed(() => {
    const bots = this.bots.bots();
    return (
      bots.find((bot) => bot.id === chefGolemId) ??
      bots.find((bot) => bot.orchestration === true) ??
      null
    );
  });
  /** What the golems behind the companion wait for. Its own cards are in its chat. */
  readonly approvals = computed(() => {
    const id = this.id();
    return id === null ? [] : this.approvalState().filter((approval) => approval.botId !== id);
  });
  readonly jobs = computed<readonly Job[]>(() => {
    const id = this.id();
    return id === null
      ? []
      : jobsInHand(id, this.bots.bots(), this.bots.turnIds(), this.bots.turns(), this.approvals());
  });

  constructor() {
    effect(() => {
      const golem = this.golem();
      const known = this.known();
      if (known !== null && (golem !== null || known.settings.companionId === null)) {
        keepFace(known.server, golem);
      }
    });
    // Read again at every connection: another device may have changed the role meanwhile, and this
    // one may have been paired again as somebody else.
    effect(() => {
      const server = this.server();
      const connected = this.connected();
      untracked(() => {
        if (this.approvalServer !== server) {
          this.approvalServer = server;
          this.approvalState.set([]);
        }
        if (connected) this.read(server);
      });
    });
    effect(() => {
      const id = this.id();
      if (id === null || !this.connected() || this.golem() !== null) return;
      untracked(() => {
        if (this.lost() !== id) this.read(this.server(), () => this.lost.set(id));
      });
    });
    effect(() => {
      this.bots.turns();
      this.bots.approvalIds();
      if (this.id() !== null) {
        untracked(() => this.readApprovals());
      }
    });
  }

  /** Brings the companion in front when the chat to open is its own. */
  greets(botId: string): boolean {
    if (this.home.entry() !== 'companion' || this.face()?.id !== botId) return false;
    this.home.meet();
    return true;
  }

  refresh(): void {
    this.read(this.server());
  }

  awaken(request: CompanionRequest, done: () => void): void {
    if (this.busyState()) return;
    this.busyState.set(true);
    this.errorState.set(null);
    const server = this.server();
    this.port.awaken(request).subscribe({
      next: ({ bot, settings }) => {
        this.busyState.set(false);
        if (server !== this.server()) return;
        this.bots.keepBot(bot);
        this.knownState.set({ server, settings, owner: true });
        done();
      },
      error: (error: unknown) => {
        this.busyState.set(false);
        this.errorState.set(
          request.botId === null && isMissing(error)
            ? translate('This server is older than the app. Update it, then wake your golem.')
            : message(error, translate('Your golem could not be woken')),
        );
      },
    });
  }

  /** The owner goes back to talking with each golem; no golem is lost. */
  retire(): void {
    const server = this.server();
    this.settingsPort.updateSettings({ companionId: null }).subscribe({
      next: (settings) => {
        const known = this.knownState();
        if (known?.server === server) this.knownState.set({ ...known, settings });
        this.home.enterBy('workshop');
      },
      error: (error: unknown) =>
        this.errorState.set(message(error, translate('The change could not be saved'))),
    });
  }

  stop(job: Job): void {
    const turnId = job.turnId;
    if (turnId === null || this.stoppingState().has(turnId)) return;
    this.stoppingState.update((all) => new Set([...all, turnId]));
    const settle = (): void =>
      this.stoppingState.update((all) => new Set([...all].filter((id) => id !== turnId)));
    this.stopTurn.execute(job.botId, turnId).subscribe({
      next: (turns) => {
        settle();
        this.bots.markTurns(job.botId, turns);
      },
      error: settle,
    });
  }

  private read(server: string, then: () => void = () => undefined): void {
    this.reading?.unsubscribe();
    this.reading = forkJoin({
      settings: this.settingsPort.settings(),
      // A gateway without members has one user, and it is the owner.
      me: this.members
        .me()
        .pipe(
          catchError((error: unknown) => (isMissing(error) ? of(null) : throwError(() => error))),
        ),
    }).subscribe({
      next: ({ settings, me }) => {
        if (server === this.server()) {
          this.refused.set(null);
          this.knownState.set({ server, settings, owner: me?.member.owner ?? true });
          then();
        }
      },
      error: () => this.refused.set(server),
    });
  }

  private readApprovals(): void {
    const ticket = ++this.approvalTicket;
    this.listApprovals.execute().subscribe({
      next: (approvals) => {
        if (ticket === this.approvalTicket) {
          this.approvalState.set(approvals.filter((approval) => approval.status === 'pending'));
        }
      },
      error: () => undefined,
    });
  }
}

function readFace(server: string): CompanionFace | null {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(companionFaceKey) ?? 'null');
    if (typeof kept !== 'object' || kept === null || !('server' in kept)) return null;
    const { id, name, appearance } = kept as Record<string, unknown>;
    if (kept.server !== server || typeof id !== 'string' || typeof name !== 'string') return null;
    const look = parseBotAppearance(appearance);
    return { id, name, appearance: look.success ? look.data : null };
  } catch {
    return null;
  }
}

function keepFace(server: string, golem: CompanionFace | null): void {
  try {
    if (golem === null) {
      localStorage.removeItem(companionFaceKey);
      return;
    }
    const { id, name, appearance } = golem;
    localStorage.setItem(companionFaceKey, JSON.stringify({ server, id, name, appearance }));
  } catch {
    // Without storage, the golem appears once the server answers.
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof GatewayRequestError && error.code === 'not_found';
}

function message(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.length > 0 ? error.message : fallback;
}
