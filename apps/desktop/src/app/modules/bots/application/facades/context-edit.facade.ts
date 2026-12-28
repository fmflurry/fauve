import { translate } from '@/core/i18n';
import { Injectable, computed, inject, signal } from '@angular/core';
import {
  sharedMcpScope,
  type AppleAppsStatus,
  type ConnectorId,
  type ConnectorList,
  type ConnectorView,
  type MacAutomationAccess,
  type McpServer,
  type McpServerView,
  type McpSignInStart,
  type SharedMcpAccess,
  type Skill,
  type WorkspaceFile,
} from '@fauve/shared';
import {
  EMPTY,
  catchError,
  concatMap,
  finalize,
  from,
  map,
  of,
  switchMap,
  type Observable,
  type Subscription,
} from 'rxjs';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ContextEditStore } from '@/modules/bots/application/store/context-edit.store';
import { EditContextUseCase } from '@/modules/bots/application/use-cases/edit-context.use-case';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import type {
  FileScope,
  MemoryScope,
  MemoryText,
  WorkspaceFiles,
} from '@/modules/bots/core/ports/context-edit.port';
import { Untracked } from '@/modules/bots/application/store/untracked';

export function memoryEntries(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

type Slice =
  | 'memory'
  | 'sharedMemory'
  | 'skills'
  | 'mcp'
  | 'sharedMcp'
  | 'files'
  | 'file'
  | 'apple'
  | 'connectors';

const contextBot = (botId: string): string | null => (botId === sharedMcpScope ? null : botId);

const noMemories: string[] = [];
const noNames: readonly string[] = [];
const noSkills: readonly Skill[] = [];
const noMcpServers: readonly McpServerView[] = [];
const noSharedMcp: SharedMcpAccess['servers'] = [];
const noFiles: readonly WorkspaceFile[] = [];
const noConnectors: readonly ConnectorView[] = [];

@Injectable()
export class ContextEditFacade {
  readonly store = inject(ContextEditStore);
  private readonly edit = inject(EditContextUseCase).port;
  private readonly bots = inject(BotsFacade);
  private connectorAsks = 0;
  private readonly latest: Record<Slice, number> = {
    memory: 0,
    sharedMemory: 0,
    skills: 0,
    mcp: 0,
    sharedMcp: 0,
    files: 0,
    file: 0,
    apple: 0,
    connectors: 0,
  };
  private readonly memoryVersions: Record<MemoryScope['kind'], string | null> = {
    bot: null,
    shared: null,
  };
  private readonly memorySaves = new Map<string, number>();
  private mcpShown: string | null = null;

  readonly memories = computed<string[]>(() => this.store.get('MEMORIES')().data ?? noMemories);
  readonly sharedMemories = computed<string[]>(
    () => this.store.get('SHARED_MEMORIES')().data ?? noMemories,
  );
  readonly memoryLoaded = computed(() => Array.isArray(this.store.get('MEMORIES')().data));
  readonly sharedMemoryLoaded = computed(() =>
    Array.isArray(this.store.get('SHARED_MEMORIES')().data),
  );
  readonly readsSharedMemory = signal(false);
  readonly enabledSkills = computed<readonly string[]>(
    () => this.store.get('SKILLS')().data?.enabled ?? noNames,
  );
  readonly library = computed<readonly Skill[]>(
    () => this.store.get('SKILLS')().data?.library ?? noSkills,
  );
  readonly mcpLoaded = computed(() => Array.isArray(this.store.get('MCP_SERVERS')().data));
  readonly mcpServers = computed<readonly McpServerView[]>(
    () => this.store.get('MCP_SERVERS')().data ?? noMcpServers,
  );
  readonly sharedMcp = computed<SharedMcpAccess['servers']>(
    () => this.store.get('SHARED_MCP')().data ?? noSharedMcp,
  );
  readonly sharedMcpSaving = signal<readonly string[]>([]);
  readonly mcpFlagsSaving = signal<readonly string[]>([]);
  readonly signIn = signal<{
    readonly botId: string;
    readonly name: string;
    readonly start: McpSignInStart;
  } | null>(null);
  private signInTimer: ReturnType<typeof setInterval> | null = null;
  private signInWait: Subscription | null = null;
  private signInRun = 0;
  readonly files = computed<readonly WorkspaceFile[]>(
    () => this.store.get('FILES')().data?.files ?? noFiles,
  );
  readonly filesTruncated = computed(() => this.store.get('FILES')().data?.truncated === true);
  readonly openFile = computed(() => this.store.get('OPEN_FILE')().data ?? null);
  private readonly deletingFiles = signal<ReadonlySet<string>>(new Set());
  private filesShown: string | null = null;
  readonly error = signal<string | null>(null);
  readonly appleStatus = computed<AppleAppsStatus | null>(
    () => this.store.get('APPLE_STATUS')().data ?? null,
  );
  readonly appleAccess = computed<MacAutomationAccess['apps'] | null>(
    () => this.store.get('APPLE_ACCESS')().data ?? null,
  );
  readonly appleAsking = signal(false);
  readonly connectors = computed<readonly ConnectorView[]>(
    () => this.store.get('CONNECTORS')().data?.connectors ?? noConnectors,
  );
  readonly connectorsHostDevice = computed(
    () => this.store.get('CONNECTORS')().data?.hostDevice === true,
  );
  readonly connectorsSaving = signal<readonly ConnectorId[]>([]);
  readonly connectorsAsking = signal(false);
  readonly connectorsError = signal<string | null>(null);

  @Untracked()
  loadAppleAppsStatus(): void {
    this.run('apple', this.edit.appleAppsStatus(), (status) => {
      this.store.update('APPLE_STATUS', { data: status });
      this.store.update('APPLE_ACCESS', { data: status.access?.apps ?? undefined });
    });
  }

  @Untracked()
  connectAppleApps(): void {
    this.appleAsking.set(true);
    this.run(
      'apple',
      this.edit.connectAppleApps(),
      () => {
        if (this.mcpShown === sharedMcpScope) {
          this.loadMcpServers(sharedMcpScope, true);
        }
        this.loadConnectors();
        this.askAppleAccess();
      },
      undefined,
      () => this.appleAsking.set(false),
    );
  }

  @Untracked()
  askAppleAccess(): void {
    this.appleAsking.set(true);
    this.store.clear('APPLE_ACCESS');
    this.run(
      'apple',
      this.edit.appleAppsAccess(),
      (access) => {
        this.appleAsking.set(false);
        this.store.update('APPLE_ACCESS', { data: access.apps });
        this.loadAppleAppsStatus();
      },
      undefined,
      () => this.appleAsking.set(false),
    );
  }

  @Untracked()
  loadConnectors(): void {
    this.runConnectors(this.edit.connectors(), (list) => {
      this.showConnectors(list);
    });
  }

  @Untracked()
  toggleConnector(id: ConnectorId, enabled: boolean, refused?: () => void): void {
    if (this.connectorsSaving().includes(id)) {
      return;
    }
    this.connectorsError.set(null);
    const beforeEnabled = this.connectors().find((entry) => entry.id === id)?.enabled ?? false;
    this.connectorsSaving.update((ids) => [...ids, id]);
    this.setConnectors(
      this.connectors().map((entry) => (entry.id === id ? { ...entry, enabled } : entry)),
    );
    this.runConnectors(
      this.edit.setConnector(id, enabled).pipe(finalize(() => this.dropSaving(id))),
      (list) => {
        this.showConnectors(list);
        if (this.mcpShown === sharedMcpScope) {
          this.loadMcpServers(sharedMcpScope, true);
        }
        this.loadAppleAppsStatus();
      },
      () => {
        this.setConnectors(
          this.connectors().map((entry) =>
            entry.id === id ? { ...entry, enabled: beforeEnabled } : entry,
          ),
        );
        refused?.();
      },
    );
  }

  @Untracked()
  startOffice365SignIn(): void {
    this.askConnector(this.edit.startOffice365SignIn());
  }

  @Untracked()
  checkOffice365SignIn(): void {
    this.askConnector(this.edit.checkOffice365SignIn());
  }

  @Untracked()
  signOutOffice365(): void {
    this.askConnector(this.edit.signOutOffice365());
  }

  private askConnector(request: Observable<ConnectorList>): void {
    if (this.connectorsAsking()) {
      return;
    }
    this.connectorsError.set(null);
    this.connectorAsks += 1;
    this.connectorsAsking.set(true);
    this.runConnectors(
      request.pipe(
        finalize(() => {
          this.connectorAsks = Math.max(0, this.connectorAsks - 1);
          if (this.connectorAsks === 0) {
            this.connectorsAsking.set(false);
          }
        }),
      ),
      (list) => {
        this.showConnectors(list);
      },
    );
  }

  private runConnectors<T>(
    request: Observable<T>,
    done: (value: T) => void,
    failed?: () => void,
  ): void {
    const ticket = ++this.latest.connectors;
    let value: T | undefined;
    request.subscribe({
      next: (next) => {
        value = next;
      },
      complete: () => {
        if (ticket === this.latest.connectors) {
          done(value as T);
        }
      },
      error: (error: unknown) => {
        if (ticket !== this.latest.connectors) {
          return;
        }
        this.connectorsError.set(
          error instanceof Error ? error.message : translate('The connector change failed'),
        );
        failed?.();
      },
    });
  }

  private showConnectors(list: ConnectorList): void {
    this.store.update('CONNECTORS', {
      data: { connectors: list.connectors, hostDevice: list.hostDevice },
    });
  }

  private setConnectors(connectors: readonly ConnectorView[]): void {
    this.store.update('CONNECTORS', {
      data: { connectors: [...connectors], hostDevice: this.connectorsHostDevice() },
    });
  }

  private setMcpServers(servers: readonly McpServerView[]): void {
    this.store.update('MCP_SERVERS', { data: servers });
  }

  private dropSaving(id: ConnectorId): void {
    this.connectorsSaving.update((ids) => ids.filter((entry) => entry !== id));
  }

  @Untracked()
  loadMemory(scope: MemoryScope, keep = false): void {
    if (!keep) {
      this.store.clear(memoryStoreKey(scope));
    }
    if (scope.kind === 'shared') {
      this.readMemory(scope);
      return;
    }
    const sharedTicket = ++this.latest.sharedMemory;
    const both = this.edit
      .memory(scope)
      .pipe(
        switchMap((own) =>
          own.readsSharedMemory === true
            ? this.edit.memory({ kind: 'shared' }).pipe(map((shared) => ({ own, shared })))
            : of({ own, shared: null }),
        ),
      );
    this.run('memory', both, ({ own, shared }) => {
      this.showMemory(scope, own);
      this.readsSharedMemory.set(shared !== null);
      if (shared !== null && sharedTicket === this.latest.sharedMemory) {
        this.showMemory({ kind: 'shared' }, shared);
      }
    });
  }

  private readMemory(scope: MemoryScope): void {
    this.run(memorySlice(scope), this.edit.memory(scope), (memory) =>
      this.showMemory(scope, memory),
    );
  }

  private showMemory(scope: MemoryScope, memory: MemoryText): void {
    this.memoryVersions[scope.kind] = memory.updatedAt;
    this.store.update(memoryStoreKey(scope), { data: memoryEntries(memory.text) });
  }

  memorySaving(scope: MemoryScope): boolean {
    return (this.memorySaves.get(memoryKey(scope)) ?? 0) > 0;
  }

  @Untracked()
  saveMemories(scope: MemoryScope, entries: readonly string[], changedBot: string | null): void {
    const clean = entries.map((entry) => entry.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const key = memoryKey(scope);
    const save = this.edit
      .saveMemory(scope, {
        text: clean.join('\n'),
        updatedAt: this.memoryVersions[scope.kind],
      })
      .pipe(
        finalize(() => {
          const remaining = (this.memorySaves.get(key) ?? 0) - 1;
          if (remaining <= 0) {
            this.memorySaves.delete(key);
          } else {
            this.memorySaves.set(key, remaining);
          }
        }),
      );
    this.memorySaves.set(key, (this.memorySaves.get(key) ?? 0) + 1);
    this.run(
      memorySlice(scope),
      save,
      (memory) => this.showMemory(scope, memory),
      changedBot,
      (error) => {
        if (error instanceof GatewayRequestError && error.code === 'memory_changed') {
          this.readMemory(scope);
          this.error.set(
            scope.kind === 'shared'
              ? translate(
                  'An agent changed the shared memory meanwhile, so it was reloaded. Edit again.',
                )
              : translate(
                  'The agent changed its memory meanwhile, so it was reloaded. Edit again.',
                ),
          );
        }
      },
    );
  }

  @Untracked()
  loadSkills(botId: string | null): void {
    this.run('skills', this.edit.skills(botId), (view) => {
      this.store.update('SKILLS', { data: { enabled: view.enabled, library: view.library } });
    });
  }

  @Untracked()
  saveSkill(botId: string | null, name: string, body: string): void {
    this.run('skills', this.edit.saveSkill(name, body), () => this.loadSkills(botId), botId);
  }

  @Untracked()
  deleteSkill(botId: string | null, name: string): void {
    this.run('skills', this.edit.deleteSkill(name), () => this.loadSkills(botId), botId);
  }

  @Untracked()
  setSkillEnabled(botId: string, name: string, enabled: boolean): void {
    this.run(
      'skills',
      this.edit.setSkillEnabled(botId, name, enabled),
      () => this.loadSkills(botId),
      botId,
      () => {
        const message = this.error();
        this.loadSkills(botId);
        this.error.set(message);
      },
    );
  }

  @Untracked()
  setSkillGlobal(botId: string | null, name: string, global: boolean): void {
    this.run(
      'skills',
      this.edit.setSkillGlobal(name, global),
      () => this.loadSkills(botId),
      botId,
      () => {
        const message = this.error();
        this.loadSkills(botId);
        this.error.set(message);
      },
    );
  }

  @Untracked()
  loadMcpServers(botId: string, keep = false): void {
    this.mcpShown = botId;
    if (!keep) {
      this.store.clear('MCP_SERVERS');
    }
    this.run('mcp', this.edit.mcpServers(botId), (servers) => this.setMcpServers(servers));
  }

  @Untracked()
  saveMcpServer(botId: string, server: McpServer, saved?: () => void, settled?: () => void): void {
    this.run(
      'mcp',
      this.edit.saveMcpServer(botId, server).pipe(finalize(() => settled?.())),
      () => {
        saved?.();
        this.loadMcpServers(botId, true);
      },
      contextBot(botId),
    );
  }

  @Untracked()
  deleteMcpServer(botId: string, name: string): void {
    this.run(
      'mcp',
      this.edit.deleteMcpServer(botId, name),
      () => this.loadMcpServers(botId, true),
      contextBot(botId),
    );
  }

  findMcpServer(
    botId: string,
    name: string,
  ): Observable<{ readonly scope: string; readonly server: McpServerView } | null> {
    const pick = (scope: string, servers: readonly McpServerView[]) => {
      const server = servers.find((candidate) => candidate.name === name);
      return server === undefined ? null : { scope, server };
    };
    return this.edit.mcpServers(botId).pipe(
      switchMap((own) => {
        const mine = pick(botId, own);
        return mine !== null
          ? of(mine)
          : this.edit
              .mcpServers(sharedMcpScope)
              .pipe(map((shared) => pick(sharedMcpScope, shared)));
      }),
    );
  }

  @Untracked()
  loadSharedMcp(botId: string): void {
    this.store.clear('SHARED_MCP');
    this.run('sharedMcp', this.edit.sharedMcpAccess(botId), (servers) =>
      this.store.update('SHARED_MCP', { data: servers }),
    );
  }

  @Untracked()
  setSharedMcpEnabled(botId: string, name: string, enabled: boolean): void {
    const flip = (on: boolean): void =>
      this.store.update('SHARED_MCP', {
        data: this.sharedMcp().map((server) =>
          server.name === name ? { ...server, enabled: on } : server,
        ),
      });
    const settle = (): void =>
      this.sharedMcpSaving.update((names) => names.filter((saving) => saving !== name));
    flip(enabled);
    this.error.set(null);
    this.sharedMcpSaving.update((names) => [...names, name]);
    this.edit.setSharedMcpEnabled(botId, name, enabled).subscribe({
      complete: () => {
        settle();
        this.bots.refreshContext(botId);
      },
      error: (error: unknown) => {
        settle();
        flip(!enabled);
        this.error.set(error instanceof Error ? error.message : translate('The change failed'));
      },
    });
  }

  @Untracked()
  setMcpAskEachTool(botId: string, name: string, askEachTool: boolean): void {
    const flip = (ask: boolean): void =>
      this.setMcpServers(
        this.mcpServers().map((server) =>
          server.name === name ? { ...server, askEachTool: ask } : server,
        ),
      );
    const settle = (): void =>
      this.mcpFlagsSaving.update((names) => names.filter((saving) => saving !== name));
    flip(askEachTool);
    this.error.set(null);
    this.mcpFlagsSaving.update((names) => [...names, name]);
    this.edit.setMcpAskEachTool(botId, name, askEachTool).subscribe({
      complete: settle,
      error: (error: unknown) => {
        settle();
        flip(!askEachTool);
        this.error.set(error instanceof Error ? error.message : translate('The change failed'));
      },
    });
  }

  @Untracked()
  signInMcpServer(botId: string, name: string, started: (start: McpSignInStart) => void): void {
    this.stopSignIn();
    const run = this.signInRun;
    this.setMcpServers(
      this.mcpServers().map((server) =>
        server.name === name && 'signInError' in server ? { ...server, signInError: null } : server,
      ),
    );
    this.edit.signInMcpServer(botId, name).subscribe({
      next: (start) => {
        if (run !== this.signInRun) {
          return;
        }
        const state =
          start.mode === 'browser'
            ? new URL(start.authorizationUrl).searchParams.get('state')
            : null;
        if (start.mode === 'browser' && state === null) {
          this.error.set(translate('The sign-in page is invalid'));
          return;
        }
        this.signIn.set({ botId, name, start });
        started(start);
        if (state !== null) {
          this.signInWait = this.edit.finishMcpSignIn(botId, name, state).subscribe({
            error: (error: unknown) => {
              if (run !== this.signInRun) {
                return;
              }
              if (error instanceof GatewayRequestError && error.code === 'sign_in_failed') {
                this.loadMcpServers(botId, true);
                return;
              }
              this.stopSignIn();
              this.error.set(
                error instanceof Error ? error.message : translate('The sign-in failed'),
              );
            },
          });
        }
        const deadline = Date.now() + (start.mode === 'device' ? start.expiresIn : 600) * 1000;
        this.signInTimer = setInterval(() => {
          const done = this.mcpServers().some(
            (server) =>
              server.name === name &&
              'signedIn' in server &&
              (server.signedIn || server.signInError !== null),
          );
          if (done || Date.now() > deadline) {
            this.stopSignIn();
            return;
          }
          const ticket = this.latest.mcp;
          this.edit.mcpServers(botId).subscribe({
            next: (servers) => {
              if (ticket === this.latest.mcp && run === this.signInRun) {
                this.setMcpServers(servers);
              }
            },
            error: () => undefined,
          });
        }, 3000);
      },
      error: (error: unknown) => {
        if (run === this.signInRun) {
          this.error.set(error instanceof Error ? error.message : translate('The sign-in failed'));
        }
      },
    });
  }

  stopSignIn(): void {
    this.signInRun += 1;
    if (this.signInTimer !== null) {
      clearInterval(this.signInTimer);
      this.signInTimer = null;
    }
    this.signInWait?.unsubscribe();
    this.signInWait = null;
    this.signIn.set(null);
  }

  @Untracked()
  signOutMcpServer(botId: string, name: string): void {
    this.run(
      'mcp',
      this.edit.signOutMcpServer(botId, name),
      () => this.loadMcpServers(botId, true),
      contextBot(botId),
    );
  }

  @Untracked()
  loadFiles(scope: FileScope): void {
    this.filesShown = fileScopeKey(scope);
    this.store.clear('OPEN_FILE');
    this.store.clear('FILES');
    this.run('files', this.edit.files(scope), (listing) => this.showFiles(listing));
  }

  private showFiles(listing: WorkspaceFiles): void {
    this.store.update('FILES', {
      data: { files: [...listing.files], truncated: listing.truncated },
    });
  }

  @Untracked()
  open(scope: FileScope, path: string): void {
    this.run('file', this.edit.readFile(scope, path), (text) =>
      this.store.update('OPEN_FILE', { data: { path, text } }),
    );
  }

  @Untracked()
  newFile(): void {
    this.latest.file += 1;
    this.store.update('OPEN_FILE', { data: { path: '', text: '' } });
  }

  @Untracked()
  closeFile(): void {
    this.latest.file += 1;
    this.store.clear('OPEN_FILE');
  }

  @Untracked()
  writeFile(scope: FileScope, path: string, text: string): void {
    this.run(
      'file',
      this.edit.writeFile(scope, path, text),
      () => this.loadFiles(scope),
      botOf(scope),
    );
  }

  @Untracked()
  deleteFile(scope: FileScope, path: string): void {
    this.run('file', this.edit.deleteFile(scope, path), () => this.loadFiles(scope), botOf(scope));
  }

  deletingIn(scope: FileScope): boolean {
    return this.deletingFiles().has(fileScopeKey(scope));
  }

  @Untracked()
  deleteFiles(scope: FileScope, paths: readonly string[]): void {
    const key = fileScopeKey(scope);
    this.error.set(null);
    this.deletingFiles.update((keys) => new Set(keys).add(key));
    const failed: string[] = [];
    from(paths)
      .pipe(
        concatMap((path) =>
          this.edit.deleteFile(scope, path).pipe(
            catchError((error: unknown) => {
              if (!(error instanceof GatewayRequestError && error.code === 'file_not_found')) {
                failed.push(path);
              }
              return EMPTY;
            }),
          ),
        ),
        finalize(() =>
          this.deletingFiles.update((keys) => {
            const next = new Set(keys);
            next.delete(key);
            return next;
          }),
        ),
      )
      .subscribe({
        complete: () => {
          const bot = botOf(scope);
          if (bot !== null) {
            this.bots.refreshContext(bot);
          }
          if (this.filesShown !== key) {
            return;
          }
          this.reloadFiles(scope);
          if (failed.length > 0) {
            this.error.set(failedDeletes(failed));
          }
        },
      });
  }

  private reloadFiles(scope: FileScope): void {
    const ticket = ++this.latest.files;
    this.edit.files(scope).subscribe({
      next: (listing) => {
        if (ticket === this.latest.files) {
          this.showFiles(listing);
        }
      },
      error: (error: unknown) => {
        if (ticket === this.latest.files && this.error() === null) {
          this.error.set(
            error instanceof Error ? error.message : translate('Could not read the files'),
          );
        }
      },
    });
  }

  private run<T>(
    slice: Slice,
    request: Observable<T>,
    done: (value: T) => void,
    changedBot?: string | null,
    failed?: (error: unknown) => void,
  ): void {
    const ticket = ++this.latest[slice];
    this.error.set(null);
    let value: T | undefined;
    request.subscribe({
      next: (next) => {
        value = next;
      },
      complete: () => {
        if (changedBot) {
          this.bots.refreshContext(changedBot);
        }
        if (ticket === this.latest[slice]) {
          done(value as T);
        }
      },
      error: (error: unknown) => {
        if (ticket !== this.latest[slice]) {
          return;
        }
        this.error.set(error instanceof Error ? error.message : translate('The change failed'));
        failed?.(error);
      },
    });
  }
}

function botOf(scope: FileScope): string | null {
  return scope.kind === 'workspace' ? scope.botId : null;
}

function fileScopeKey(scope: FileScope): string {
  return scope.kind === 'shared' ? 'shared' : `bot:${scope.botId}`;
}

function failedDeletes(paths: readonly string[]): string {
  const count = paths.length === 1 ? '1 file' : `${paths.length} files`;
  const shown = paths.slice(0, 5).join(', ');
  const more = paths.length > 5 ? ` and ${paths.length - 5} more` : '';
  return translate('{0} could not be deleted: {1}{2}', count, shown, more);
}

function memoryStoreKey(scope: MemoryScope): 'MEMORIES' | 'SHARED_MEMORIES' {
  return scope.kind === 'shared' ? 'SHARED_MEMORIES' : 'MEMORIES';
}

function memorySlice(scope: MemoryScope): 'memory' | 'sharedMemory' {
  return scope.kind === 'shared' ? 'sharedMemory' : 'memory';
}

function memoryKey(scope: MemoryScope): string {
  return scope.kind === 'shared' ? 'shared' : `bot:${scope.botId}`;
}
