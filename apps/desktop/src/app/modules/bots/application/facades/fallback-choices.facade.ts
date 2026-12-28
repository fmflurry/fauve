import { Injectable, computed, inject, signal } from '@angular/core';
import { fallbackAgentIds, type AgentSummary, type ModelList } from '@fauve/shared';
import { syncToKeyedStore, syncToStore } from 'flurryx';
import { EMPTY, catchError, filter, finalize, map, throwError } from 'rxjs';
import { GatewayConnection } from '@/connection/gateway-connection';
import { FallbackChoicesStore } from '@/modules/bots/application/store/fallback-choices.store';
import { ListAgentsUseCase } from '@/modules/bots/application/use-cases/list-agents.use-case';
import { ListModelsUseCase } from '@/modules/bots/application/use-cases/list-models.use-case';
import { ServerSettingsUseCase } from '@/modules/bots/application/use-cases/server-settings.use-case';
import { Untracked } from '@/modules/bots/application/store/untracked';

export type FallbackModels = ModelList | 'error';

const noAgents: AgentSummary[] = [];

@Injectable()
export class FallbackChoicesFacade {
  readonly store = inject(FallbackChoicesStore);
  private readonly listAgents = inject(ListAgentsUseCase);
  private readonly listModels = inject(ListModelsUseCase);
  private readonly settings = inject(ServerSettingsUseCase).port;
  private readonly connection = inject(GatewayConnection);
  private readonly serverErrorState = signal(false);
  private readonly asked = new Set<string>();
  private connectionId: string | null = null;
  private loading = 0;

  readonly agents = computed<AgentSummary[]>(() => this.store.get('AGENTS')().data ?? noAgents);
  readonly serverList = computed(() => this.store.get('SERVER')().data?.providerFallbacks ?? null);
  readonly defaultAgent = computed(() => this.store.get('SERVER')().data?.defaultAgent ?? null);
  readonly serverRead = computed(() => this.store.get('SERVER')().data !== undefined);
  readonly serverError = this.serverErrorState.asReadonly();

  @Untracked()
  load(): void {
    this.forgetOtherServer();
    if (this.loading > 0) {
      return;
    }
    const from = this.connectionId;
    const here = (): boolean => this.connectionId === from;
    const settled = (): void => {
      if (here()) {
        this.loading = Math.max(0, this.loading - 1);
      }
    };
    this.loading = 2;
    this.serverErrorState.set(false);
    this.listAgents
      .execute()
      .pipe(
        finalize(settled),
        catchError(() => EMPTY),
        filter(here),
        map((agents) =>
          agents.filter(
            (agent) =>
              agent.installed && (fallbackAgentIds as readonly string[]).includes(agent.id),
          ),
        ),
        syncToStore(this.store, 'AGENTS'),
      )
      .subscribe();
    this.settings
      .settings()
      .pipe(
        finalize(settled),
        catchError(() => {
          if (here()) {
            this.serverErrorState.set(true);
          }
          return EMPTY;
        }),
        filter(here),
        map((settings) => ({
          providerFallbacks: settings.providerFallbacks,
          defaultAgent: settings.defaultAgent,
        })),
        syncToStore(this.store, 'SERVER'),
      )
      .subscribe();
  }

  list(agent: string, model: string | null): FallbackModels | null {
    const data = this.store.get('MODEL_LISTS')().data;
    const id = key(agent, model);
    return data?.status[id] === 'Error' ? 'error' : (data?.entities[id] ?? null);
  }

  @Untracked()
  want(agent: string, model: string | null): void {
    if (this.forgetOtherServer()) {
      this.load();
    }
    const id = key(agent, model);
    if (this.asked.has(id)) {
      return;
    }
    this.asked.add(id);
    const from = this.connectionId;
    const here = (): boolean => from === this.connectionId;
    this.listModels
      .forProvider(agent, model)
      .pipe(
        catchError((error: unknown) => (here() ? throwError(() => error) : EMPTY)),
        filter(here),
        syncToKeyedStore(this.store, 'MODEL_LISTS', id),
      )
      .subscribe({ error: () => undefined });
  }

  private forgetOtherServer(): boolean {
    const id = this.connection.activeId();
    if (id === this.connectionId) {
      return false;
    }
    this.connectionId = id;
    this.loading = 0;
    this.asked.clear();
    this.store.clearAll();
    this.serverErrorState.set(false);
    return true;
  }
}

function key(agent: string, model: string | null): string {
  return `${agent}\n${model ?? ''}`;
}
