import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { AgentSummary, ModelList } from '@fauve/shared';
import { Subject, of, throwError } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { FallbackChoicesFacade } from '@/modules/bots/application/facades/fallback-choices.facade';
import { ListAgentsUseCase } from '@/modules/bots/application/use-cases/list-agents.use-case';
import { ListModelsUseCase } from '@/modules/bots/application/use-cases/list-models.use-case';
import { ServerSettingsUseCase } from '@/modules/bots/application/use-cases/server-settings.use-case';

const agents: AgentSummary[] = [
  { id: 'claude', label: 'Claude Code', installed: false, installHint: null },
  { id: 'opencode', label: 'OpenCode', installed: true, installHint: null },
  { id: 'custom', label: 'Custom', installed: true, installHint: null },
];
const list: ModelList = {
  provider: 'opencode',
  models: [{ id: 'opencode-go/kimi', label: 'Kimi K2' }],
  defaultId: null,
  efforts: [],
  defaultEffort: null,
};

function setup(options: { settingsFail?: boolean; pending?: Subject<unknown>[] } = {}) {
  const asked: string[] = [];
  const activeId = signal('server-a');
  let settingsReads = 0;
  TestBed.configureTestingModule({
    providers: [
      FallbackChoicesFacade,
      { provide: ListAgentsUseCase, useValue: { execute: () => of(agents) } },
      {
        provide: ListModelsUseCase,
        useValue: {
          forProvider: (agent: string, model: string | null) => {
            asked.push(`${agent} ${model ?? '-'}`);
            return agent === 'codex' ? throwError(() => new Error('down')) : of(list);
          },
        },
      },
      {
        provide: ServerSettingsUseCase,
        useValue: {
          port: {
            settings: () => {
              settingsReads += 1;
              if (options.pending !== undefined) {
                const answer = new Subject<unknown>();
                options.pending.push(answer);
                return answer.asObservable();
              }
              return options.settingsFail === true
                ? throwError(() => new Error('down'))
                : of({
                    defaultAgent: 'opencode',
                    providerFallbacks: [{ agent: 'opencode', model: null, effort: null }],
                  });
            },
          },
        },
      },
      { provide: GatewayConnection, useValue: { activeId } },
    ],
  });
  return {
    facade: TestBed.inject(FallbackChoicesFacade),
    asked,
    activeId,
    settingsReads: () => settingsReads,
  };
}

describe('FallbackChoicesFacade', () => {
  it('offers only the installed catalog agents, and reads the server list', () => {
    const { facade } = setup();
    facade.load();
    expect(facade.agents().map((agent) => agent.id)).toEqual(['opencode']);
    expect(facade.serverList()).toEqual([{ agent: 'opencode', model: null, effort: null }]);
  });

  it('reads each agent and model once, and keeps a failed read as failed', () => {
    const { facade, asked } = setup();
    expect(facade.list('opencode', null)).toBeNull();
    facade.want('opencode', null);
    facade.want('opencode', null);
    facade.want('codex', 'gpt-5.5');
    expect(asked).toEqual(['opencode -', 'codex gpt-5.5']);
    expect(facade.list('opencode', null)).toEqual(list);
    expect(facade.list('codex', 'gpt-5.5')).toBe('error');
  });

  it('forgets the lists of a server it left', () => {
    const { facade, asked, activeId } = setup();
    facade.want('opencode', null);
    activeId.set('server-b');
    facade.want('opencode', null);
    expect(asked).toEqual(['opencode -', 'opencode -']);
  });

  it("says the server's list could not be read", () => {
    const { facade } = setup({ settingsFail: true });
    facade.load();
    expect(facade.serverError()).toBe(true);
    expect(facade.serverRead()).toBe(false);
  });

  it('asks once while a load is out, and drops an answer from a server it left', () => {
    const pending: Subject<unknown>[] = [];
    const { facade, activeId, settingsReads } = setup({ pending });
    facade.load();
    facade.load();
    expect(settingsReads()).toBe(1);
    activeId.set('server-b');
    facade.want('opencode', null);
    expect(settingsReads()).toBe(2);
    pending[0]?.next({ defaultAgent: 'claude', providerFallbacks: [] });
    expect(facade.serverList()).toBeNull();
    pending[1]?.next({ defaultAgent: null, providerFallbacks: [] });
    expect(facade.serverList()).toEqual([]);
  });

  it('reads the default agent with the list', () => {
    const { facade } = setup();
    facade.load();
    expect(facade.defaultAgent()).toBe('opencode');
  });

  it('keeps each list in its store by agent and model, and empties the store for another server', () => {
    const { facade, activeId } = setup();
    facade.load();
    facade.want('opencode', null);
    facade.want('codex', 'gpt-5.5');

    const lists = facade.store.get('MODEL_LISTS')().data ?? {};
    expect(Object.values(lists).map((entry) => entry?.status)).toEqual(['Success', 'Error']);

    activeId.set('server-b');
    facade.want('opencode', null);
    expect(facade.list('codex', 'gpt-5.5')).toBeNull();
  });
});
