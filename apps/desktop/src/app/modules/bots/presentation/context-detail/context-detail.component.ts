import { translate } from '@/core/i18n';
import { Vignette } from '../atelier/vignette.component';
import { Clockwork } from '../atelier/clockwork.component';
import { AutonomyPanel } from './autonomy-panel.component';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  fileTextMaxLength,
  hookSignatureHeaders,
  parseMcpEnv,
  parseMcpServer,
  sharedMcpScope,
  skillBodyMaxLength,
  skillNamePattern,
  type Bot,
  type CreateRoutineRequest,
  type McpServer,
  type McpSignInStart,
  type RoutineRun,
  type RoutineView,
  type UpdateRoutineRequest,
  type Skill,
} from '@fauve/shared';
import { copyText, openExternal } from '@/context-menu/clipboard';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ContextEditFacade } from '@/modules/bots/application/facades/context-edit.facade';
import { friendlySkillName } from '@/modules/bots/core/rules/skill-name';
import type { BotContextView } from '@/modules/bots/core/ports/bot-context.port';
import type { FileScope, MemoryScope } from '@/modules/bots/core/ports/context-edit.port';
import {
  Combobox,
  type ComboOption,
} from '@/modules/bots/presentation/combobox/combobox.component';
import { NgTemplateOutlet } from '@angular/common';
import { BotAvatar } from '@/modules/bots/presentation/bot-avatar/bot-avatar.component';
import { BrowserLive } from '@/modules/bots/presentation/browser-live/browser-live.component';
import { ConnectorsCard } from '@/modules/bots/presentation/connectors-card/connectors-card.component';
import { ConfirmDialog } from '@/modules/bots/presentation/confirm-dialog/confirm-dialog.component';
import { inputValue } from '@/modules/bots/presentation/input-value';
import { messageTime } from '@/modules/bots/core/rules/row-time';

export type ContextKind =
  'memory' | 'sharedMemory' | 'skills' | 'mcp' | 'workspace' | 'shared' | 'browser' | 'routines';

type MemoryList = {
  readonly scope: MemoryScope['kind'];
  readonly heading: string | null;
  readonly noun: string;
  readonly empty: string;
  readonly entries: readonly string[];
};

const titles: Record<ContextKind, string> = {
  get memory() {
    return translate('Memory');
  },
  get sharedMemory() {
    return translate('Shared memory');
  },
  get skills() {
    return translate('Skills');
  },
  get mcp() {
    return translate('MCP servers');
  },
  get workspace() {
    return translate('Workspace');
  },
  get shared() {
    return translate('Shared files');
  },
  get browser() {
    return translate('Browser');
  },
  get routines() {
    return translate('Routines');
  },
};

@Component({
  selector: 'fauve-context-detail',
  imports: [
    Vignette,
    Clockwork,
    AutonomyPanel,
    BotAvatar,
    Combobox,
    BrowserLive,
    ConfirmDialog,
    NgTemplateOutlet,
    ConnectorsCard,
  ],
  templateUrl: './context-detail.component.html',
  styleUrls: ['./context-detail.component.css', './context-detail.editor.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContextDetail {
  protected readonly tr = translate;

  private readonly edits = inject(ContextEditFacade);
  private readonly bots = inject(BotsFacade);

  readonly secretExample = 'Bearer {{secrets.API_KEY}}';
  readonly kind = input.required<ContextKind>();
  readonly botId = input.required<string | null>();
  readonly embedded = input(false);
  readonly back = output();
  readonly focusSkill = input<string | null>(null);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private shownSkill: string | null = null;
  private memoryScopeShown: string | null = null;
  private memoryContext: BotContextView | null = null;
  private memoryRefreshDeferred = false;

  readonly title = computed(() => titles[this.kind()]);
  readonly memoryLists = computed<readonly MemoryList[]>(() => {
    const plain = {
      heading: null,
      noun: 'memory',
      empty: translate('No memory yet. The agent proposes memories as you chat, or add one here.'),
    };
    if (this.kind() === 'sharedMemory') {
      return this.edits.sharedMemoryLoaded()
        ? [{ ...plain, scope: 'shared', entries: this.edits.sharedMemories() }]
        : [];
    }
    if (!this.edits.memoryLoaded()) {
      return [];
    }
    const own = { ...plain, scope: 'bot' as const, entries: this.edits.memories() };
    return this.edits.readsSharedMemory()
      ? [
          {
            ...own,
            heading: translate('Only this agent'),
            empty: translate('Nothing here yet. Facts that only matter for its own role go here.'),
          },
          {
            scope: 'shared',
            heading: translate('Shared by every agent'),
            noun: translate('shared memory'),
            empty: translate('Nothing here yet. Facts about you, such as your family, go here.'),
            entries: this.edits.sharedMemories(),
          },
        ]
      : [own];
  });
  readonly enabledSkills = this.edits.enabledSkills;
  readonly library = this.edits.library;
  private readonly skillPlace = linkedSignal<string | null, ReadonlyMap<string, boolean>>({
    source: () => this.botId(),
    computation: () => new Map(),
  });
  private readonly isOwnSkill = (name: string): boolean =>
    this.skillPlace().get(name) ?? this.isEnabled(name);
  readonly shownSkills = computed(() =>
    this.botId() === null
      ? this.library()
      : this.library().filter((skill) => this.isOwnSkill(skill.name)),
  );
  readonly otherSkills = computed(() =>
    this.botId() === null ? [] : this.library().filter((skill) => !this.isOwnSkill(skill.name)),
  );
  readonly isFocused = (skill: { readonly name: string }): boolean =>
    skill.name === this.focusSkill();
  readonly friendlyName = friendlySkillName;
  readonly learnedByBot = (skill: Skill): Bot | null => {
    const id =
      skill.learnedBy ??
      (skill.learned === true && this.isEnabled(skill.name) ? this.botId() : null);
    return id === null ? null : (this.bots.bots().find((bot) => bot.id === id) ?? null);
  };
  readonly mcpServers = this.edits.mcpServers;
  readonly mcpScope = computed(() => this.botId() ?? sharedMcpScope);
  readonly sharedMcp = this.edits.sharedMcp;
  readonly runResultLabel: Readonly<Record<RoutineRun['result'], string>> = {
    get kept() {
      return translate('Spoke up');
    },
    get quiet() {
      return translate('Quiet');
    },
    failed: 'Failed',
  };
  readonly signingIn = this.edits.signIn;
  readonly files = this.edits.files;
  readonly filesTruncated = this.edits.filesTruncated;
  readonly openFile = this.edits.openFile;
  readonly error = this.edits.error;
  readonly browserPhase = computed(() => this.bots.context().browserPhase);
  readonly browserChanging = this.bots.browserChanging;
  readonly openAddress = signal('');
  readonly signInAddress = signal('');
  readonly fileMax = fileTextMaxLength;
  readonly skillMax = skillBodyMaxLength;

  readonly editing = signal<{
    readonly scope: MemoryScope['kind'];
    readonly index: number;
    readonly entry: string | null;
  } | null>(null);
  readonly draft = signal('');
  readonly skillName = signal('');
  readonly skillBody = signal('');
  readonly openedSkill = signal<Skill | null>(null);
  readonly editingSkill = signal<string | null>(null);
  readonly confirmingSkill = signal<string | null>(null);
  readonly confirmingSkillLabel = computed(() => {
    const name = this.confirmingSkill();
    if (name === null) {
      return '';
    }
    const learned = this.library().find((skill) => skill.name === name)?.learned === true;
    return friendlySkillName(name, learned);
  });
  readonly mcpName = signal('');
  readonly mcpCommand = signal('');
  readonly mcpArgs = signal('');
  readonly mcpEnv = signal('');
  readonly envExample = 'BRAVE_API_KEY={{secrets.BRAVE_API_KEY}}';
  readonly envDraft = computed(() => (this.mcpEnv().trim() ? parseMcpEnv(this.mcpEnv()) : null));
  private readonly mcpNameField = viewChild<ElementRef<HTMLInputElement>>('mcpNameField');
  readonly mcpTransports: readonly ComboOption[] = [
    {
      id: 'stdio',
      get label() {
        return translate('Local command');
      },
    },
    {
      id: 'http',
      get label() {
        return translate('Remote, streamable HTTP');
      },
    },
    {
      id: 'sse',
      get label() {
        return translate('Remote, SSE');
      },
    },
  ];
  readonly mcpTransport = signal<'stdio' | 'http' | 'sse'>('stdio');
  readonly mcpUrl = signal('');
  readonly mcpHeaderName = signal('');
  readonly mcpHeaderValue = signal('');
  readonly mcpClientId = signal('');
  readonly mcpClientSecret = signal('');
  readonly mcpClientScope = signal('');
  readonly mcpDraft = computed<McpServer | null>(() => {
    const transport = this.mcpTransport();
    const env = transport === 'stdio' ? this.envDraft() : null;
    if (env && !env.success) return null;
    const header = { name: this.mcpHeaderName(), value: this.mcpHeaderValue() };
    const clientId = this.mcpClientId();
    const clientSecret = this.mcpClientSecret();
    const scope = this.mcpClientScope();
    const oauthClient =
      clientId === '' && clientSecret === '' && scope === ''
        ? {}
        : {
            oauthClient: {
              clientId,
              ...(clientSecret === '' ? {} : { clientSecret }),
              ...(scope === '' ? {} : { scope }),
            },
          };
    const parsed = parseMcpServer(
      transport === 'stdio'
        ? {
            name: this.mcpName(),
            command: this.mcpCommand(),
            ...(env ? { env: env.data } : {}),
            args: this.mcpArgs()
              .split('\n')
              .map((line) => line.trim())
              .filter((line) => line.length > 0),
          }
        : {
            name: this.mcpName(),
            type: transport,
            url: this.mcpUrl(),
            headers: header.name === '' && header.value === '' ? [] : [header],
            ...oauthClient,
          },
    );
    return parsed.success ? parsed.data : null;
  });
  readonly mcpReplaces = computed(() =>
    this.mcpServers().some((server) => server.name === this.mcpName()),
  );
  readonly routineName = signal('');
  readonly routineSchedule = signal('0 * * * *');
  readonly routinePrompt = signal('');
  readonly routineQuiet = signal(true);
  readonly refreshRoutines = (id: string) => this.bots.refreshContext(id);
  readonly routines = computed(() => this.bots.context().routines);
  readonly confirmingRoutine = signal<string | null>(null);
  readonly confirmingRenew = signal<string | null>(null);
  readonly issuedHookSecret = computed(() => this.bots.issuedHookSecret());
  readonly hookSecretCopied = signal(false);
  readonly signatureHeaders = hookSignatureHeaders;
  readonly editingRoutine = signal<string | null>(null);
  readonly editRoutineName = signal('');
  readonly editRoutineSchedule = signal('');
  readonly editRoutinePrompt = signal('');
  readonly editRoutineQuiet = signal(true);
  readonly filePath = signal('');
  readonly fileText = signal('');
  private readonly pickedPaths = signal<ReadonlySet<string>>(new Set());
  readonly pickedFiles = computed(() =>
    this.files()
      .map((file) => file.path)
      .filter((path) => this.pickedPaths().has(path)),
  );
  readonly pickedCount = computed(() => this.pickedFiles().length);
  readonly allFilesPicked = computed(
    () => this.files().length > 0 && this.pickedFiles().length === this.files().length,
  );
  readonly confirmingFiles = signal(false);
  readonly deletingFiles = computed(() => {
    const scope = this.scope();
    return scope !== null && this.edits.deletingIn(scope);
  });
  private readonly focusAfterDelete = signal<string | null>(null);
  readonly confirmFilesHeading = computed(() => {
    const picked = this.pickedFiles();
    return picked.length === 1
      ? translate('Delete {0}?', picked[0])
      : translate('Delete {0} files?', picked.length);
  });
  readonly confirmFilesBody = computed(() => {
    const one = this.pickedFiles().length === 1;
    const who =
      this.kind() === 'shared' ? translate('Every agent loses') : translate('This agent loses');
    return translate('{0} {1}. This cannot be undone.', who, one ? 'it' : 'them');
  });

  readonly skillNameValid = computed(() => skillNamePattern.test(this.skillName()));
  readonly skillTaken = computed(
    () =>
      this.editingSkill() === '' && this.library().some((skill) => skill.name === this.skillName()),
  );
  readonly skillTooLong = computed(() => this.skillBody().trim().length > this.skillMax);
  readonly canSaveSkill = computed(
    () =>
      this.skillNameValid() &&
      !this.skillTaken() &&
      !this.skillTooLong() &&
      this.skillBody().trim().length > 0,
  );
  readonly browserError = this.bots.error;
  private readonly backButton = viewChild<ElementRef<HTMLButtonElement>>('backButton');
  private readonly browserControl = viewChild<ElementRef<HTMLButtonElement>>('browserControl');
  readonly restoreFocus = signal(false);
  private readonly live = viewChild(BrowserLive);
  private readonly enterLiveWhenReady = signal(false);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.edits.stopSignIn());
    if (!this.embedded()) {
      afterNextRender(() => this.backButton()?.nativeElement.focus());
    }
    effect(() => {
      if (!this.enterLiveWhenReady() || this.browserPhase() !== 'taken_over') {
        return;
      }
      const live = this.live();
      if (live !== undefined) {
        untracked(() => {
          this.enterLiveWhenReady.set(false);
          live.enterTheatre();
        });
      }
    });
    effect(() => {
      const settled = this.bots.browserChanging() === null;
      if (!this.restoreFocus() || !settled) {
        return;
      }
      untracked(() => {
        this.restoreFocus.set(false);
        afterNextRender(() => this.browserControl()?.nativeElement.focus({ preventScroll: true }), {
          injector: this.injector,
        });
      });
    });
    effect(() => {
      const kind = this.kind();
      const botId = this.botId();
      this.editing.set(null);
      this.openedSkill.set(null);
      this.editingSkill.set(null);
      this.confirmingSkill.set(null);
      this.confirmingRoutine.set(null);
      this.confirmingRenew.set(null);
      this.editingRoutine.set(null);
      this.pickedPaths.set(new Set());
      this.confirmingFiles.set(false);
      this.focusAfterDelete.set(null);
      this.edits.stopSignIn();
      const memory = this.memoryScope();
      const files = this.scope();
      if (kind === 'sharedMemory' && memory !== null) {
        this.edits.loadMemory(memory);
      } else if (kind === 'skills') {
        this.edits.loadSkills(botId);
      } else if (kind === 'mcp') {
        this.edits.loadMcpServers(botId ?? sharedMcpScope);
        if (botId !== null) {
          this.edits.loadSharedMcp(botId);
        }
      } else if ((kind === 'workspace' || kind === 'shared') && files !== null) {
        this.edits.loadFiles(files);
      }
    });
    effect(() => {
      const editing = this.editing();
      const context = this.bots.context();
      const contextChanged = this.memoryContext !== context;
      this.memoryContext = context;
      const memory = this.memoryScope();
      const scope = this.kind() === 'memory' && memory?.kind === 'bot' ? memory.botId : null;
      const scopeChanged = this.memoryScopeShown !== scope;
      this.memoryScopeShown = scope;
      if (this.kind() !== 'memory' || memory === null) {
        return;
      }
      if (scopeChanged) {
        this.memoryRefreshDeferred = false;
        this.edits.loadMemory(memory);
        return;
      }
      const saving = untracked(
        () => this.edits.memorySaving(memory) || this.edits.memorySaving({ kind: 'shared' }),
      );
      if (editing !== null || saving) {
        this.memoryRefreshDeferred ||= contextChanged;
        return;
      }
      if (contextChanged || this.memoryRefreshDeferred) {
        this.memoryRefreshDeferred = false;
        this.edits.loadMemory(memory, true);
      }
    });
    effect(() => {
      const name = this.focusSkill();
      if (name === this.shownSkill || !this.library().some((skill) => skill.name === name)) {
        return;
      }
      this.shownSkill = name;
      const skill = this.library().find((entry) => entry.name === name);
      if (skill !== undefined) {
        this.openSkill(skill);
      }
    });
    effect(() => {
      const target = this.focusAfterDelete();
      if (target === null || this.deletingFiles()) {
        return;
      }
      untracked(() => {
        this.focusAfterDelete.set(null);
        afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(target)?.focus(), {
          injector: this.injector,
        });
      });
    });
    effect(() => {
      const file = this.openFile();
      this.filePath.set(file?.path ?? '');
      this.fileText.set(file?.text ?? '');
    });
  }

  memoryScope(
    kind: MemoryScope['kind'] = this.kind() === 'sharedMemory' ? 'shared' : 'bot',
  ): MemoryScope | null {
    const botId = this.botId();
    if (kind === 'shared') {
      return { kind: 'shared' };
    }
    return botId === null ? null : { kind: 'bot', botId };
  }

  scope(): FileScope | null {
    const botId = this.botId();
    if (this.kind() === 'shared') {
      return { kind: 'shared' };
    }
    return botId === null ? null : { kind: 'workspace', botId };
  }

  onDraft(event: Event): void {
    this.draft.set(inputValue(event));
  }

  isEditingMemory(list: MemoryList, index: number): boolean {
    return this.editedIndex(list) === index;
  }

  private editedIndex(list: MemoryList): number | null {
    const editing = this.editing();
    if (editing === null || editing.scope !== list.scope) {
      return null;
    }
    const { index, entry } = editing;
    return entry === null || list.entries[index] === entry ? index : list.entries.indexOf(entry);
  }

  startMemory(list: MemoryList, index: number): void {
    const entry = list.entries[index] ?? null;
    this.editing.set({ scope: list.scope, index, entry });
    this.draft.set(entry ?? '');
  }

  saveMemory(list: MemoryList): void {
    const index = this.editedIndex(list);
    const text = this.draft().trim();
    const scope = this.memoryScope(list.scope);
    if (index === null || text.length === 0 || scope === null) {
      return;
    }
    const next = [...list.entries];
    if (index === -1) {
      next.push(text);
    } else {
      next[index] = text;
    }
    this.edits.saveMemories(scope, next, this.botId());
    this.editing.set(null);
  }

  removeMemory(list: MemoryList, index: number): void {
    const scope = this.memoryScope(list.scope);
    if (scope !== null) {
      this.edits.saveMemories(
        scope,
        list.entries.filter((_, at) => at !== index),
        this.botId(),
      );
    }
  }

  isEnabled(name: string): boolean {
    return this.enabledSkills().includes(name);
  }

  toggleAskEachTool(name: string, event: Event): void {
    const ask = event.target instanceof HTMLInputElement && event.target.checked;
    this.edits.setMcpAskEachTool(this.mcpScope(), name, ask);
  }

  toggleSharedMcp(name: string, event: Event): void {
    const botId = this.botId();
    const enabled = event.target instanceof HTMLInputElement && event.target.checked;
    if (botId !== null) {
      this.edits.setSharedMcpEnabled(botId, name, enabled);
    }
  }

  savingSharedMcp(name: string): boolean {
    return this.edits.sharedMcpSaving().includes(name);
  }

  savingAskEachTool(name: string): boolean {
    return this.edits.mcpFlagsSaving().includes(name);
  }

  toggleGlobal(name: string, event: Event): void {
    const global = event.target instanceof HTMLInputElement && event.target.checked;
    this.edits.setSkillGlobal(this.botId(), name, global);
  }

  isGlobal(name: string): boolean {
    return this.library().some((skill) => skill.name === name && skill.global === true);
  }

  toggleSkill(name: string, event: Event): void {
    const botId = this.botId();
    const enabled = event.target instanceof HTMLInputElement && event.target.checked;
    if (botId !== null) {
      this.skillPlace.update((place) => new Map(place).set(name, this.isOwnSkill(name)));
      this.edits.setSkillEnabled(botId, name, enabled);
    }
  }

  openSkill(skill: Skill): void {
    this.openedSkill.set(skill);
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLElement>('.skill-dialog .close')?.focus(),
      { injector: this.injector },
    );
  }

  closeSkill(): void {
    this.openedSkill.set(null);
    this.editingSkill.set(null);
  }

  startSkill(name: string | null, body = ''): void {
    this.editingSkill.set(name ?? '');
    this.skillName.set(name ?? '');
    this.skillBody.set(body);
    const field = name === null ? '.skill-form input' : '.skill-form textarea';
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(field)?.focus(), {
      injector: this.injector,
    });
  }

  onSkillName(event: Event): void {
    this.skillName.set(inputValue(event).trim());
  }

  onSkillBody(event: Event): void {
    this.skillBody.set(inputValue(event));
  }

  saveSkill(): void {
    if (!this.canSaveSkill()) {
      return;
    }
    this.edits.saveSkill(this.botId(), this.skillName(), this.skillBody());
    this.openedSkill.set(null);
    this.editingSkill.set(null);
  }

  deleteSkill(name: string): void {
    this.openedSkill.set(null);
    this.confirmingSkill.set(null);
    this.edits.deleteSkill(this.botId(), name);
  }

  onMcpName(event: Event): void {
    this.mcpName.set(inputValue(event).trim());
  }

  onMcpTransport(transport: string | null): void {
    if (transport === 'stdio' || transport === 'http' || transport === 'sse') {
      this.mcpTransport.set(transport);
    }
  }

  onMcpUrl(event: Event): void {
    this.mcpUrl.set(inputValue(event).trim());
  }

  onMcpHeaderName(event: Event): void {
    this.mcpHeaderName.set(inputValue(event).trim());
  }

  onMcpHeaderValue(event: Event): void {
    this.mcpHeaderValue.set(inputValue(event).trim());
  }

  onMcpClientId(event: Event): void {
    this.mcpClientId.set(inputValue(event).trim());
  }

  onMcpClientSecret(event: Event): void {
    this.mcpClientSecret.set(inputValue(event).trim());
  }

  onMcpClientScope(event: Event): void {
    this.mcpClientScope.set(inputValue(event).trim().replace(/\s+/g, ' '));
  }

  onMcpCommand(event: Event): void {
    this.mcpCommand.set(inputValue(event).trim());
  }

  onMcpArgs(event: Event): void {
    this.mcpArgs.set(inputValue(event));
  }

  onMcpEnv(event: Event): void {
    this.mcpEnv.set(inputValue(event));
  }

  editCommand(server: Extract<McpServer, { command: string }>): void {
    this.mcpTransport.set('stdio');
    this.mcpName.set(server.name);
    this.mcpCommand.set(server.command);
    this.mcpArgs.set(server.args.join('\n'));
    this.mcpEnv.set((server.env ?? []).map(({ name, value }) => `${name}=${value}`).join('\n'));
    this.mcpNameField()?.nativeElement.focus();
  }

  saveMcpServer(): void {
    const server = this.mcpDraft();
    if (server === null) {
      return;
    }
    this.edits.saveMcpServer(this.mcpScope(), server, () => {
      this.mcpName.set('');
      this.mcpCommand.set('');
      this.mcpArgs.set('');
      this.mcpEnv.set('');
      this.mcpUrl.set('');
      this.mcpHeaderName.set('');
      this.mcpHeaderValue.set('');
      this.mcpClientId.set('');
      this.mcpClientSecret.set('');
      this.mcpClientScope.set('');
    });
  }

  signInMcpServer(name: string): void {
    this.edits.signInMcpServer(this.mcpScope(), name, (start) => this.openSignIn(start));
  }

  openSignIn(start: McpSignInStart): void {
    const url =
      start.mode === 'device'
        ? (start.verificationUriComplete ?? start.verificationUri)
        : start.authorizationUrl;
    openExternal(url).catch(() => undefined);
  }

  signOutMcpServer(name: string): void {
    this.edits.signOutMcpServer(this.mcpScope(), name);
  }

  removeMcpServer(name: string): void {
    this.edits.deleteMcpServer(this.mcpScope(), name);
  }

  open(path: string): void {
    const scope = this.scope();
    if (scope !== null) {
      this.edits.open(scope, path);
    }
  }

  newFile(): void {
    this.edits.newFile();
  }

  closeFile(): void {
    this.edits.closeFile();
  }

  onFilePath(event: Event): void {
    this.filePath.set(inputValue(event).trim());
  }

  onFileText(event: Event): void {
    this.fileText.set(inputValue(event));
  }

  saveFile(): void {
    const scope = this.scope();
    if (this.filePath().length === 0 || scope === null) {
      return;
    }
    this.edits.writeFile(scope, this.filePath(), this.fileText());
  }

  deleteFile(path: string): void {
    const scope = this.scope();
    if (scope !== null) {
      this.edits.deleteFile(scope, path);
    }
  }

  isPicked(path: string): boolean {
    return this.pickedPaths().has(path);
  }

  togglePicked(path: string): void {
    this.pickedPaths.update((paths) => {
      const next = new Set(paths);
      if (!next.delete(path)) {
        next.add(path);
      }
      return next;
    });
  }

  toggleAllPicked(): void {
    this.pickedPaths.set(
      this.allFilesPicked() ? new Set() : new Set(this.files().map((file) => file.path)),
    );
  }

  deletePicked(): void {
    const scope = this.scope();
    const paths = this.pickedFiles();
    this.confirmingFiles.set(false);
    if (scope === null || paths.length === 0) {
      return;
    }
    const emptied = paths.length === this.files().length;
    this.pickedPaths.set(new Set());
    this.focusAfterDelete.set(emptied ? 'button.add' : '.file-tools input');
    this.edits.deleteFiles(scope, paths);
  }

  onRoutineName(event: Event): void {
    this.routineName.set(inputValue(event));
  }

  onRoutineSchedule(event: Event): void {
    this.routineSchedule.set(inputValue(event));
  }

  onRoutinePrompt(event: Event): void {
    this.routinePrompt.set(inputValue(event));
  }

  onRoutineQuiet(event: Event): void {
    const target = event.target;
    this.routineQuiet.set(target instanceof HTMLInputElement && target.checked);
  }

  createRoutine(event: Event, kind: CreateRoutineRequest['kind']): void {
    event.preventDefault();
    const name = this.routineName().trim();
    const prompt = this.routinePrompt().trim();
    const schedule = this.routineSchedule().trim();
    if (name.length === 0 || prompt.length === 0 || (kind === 'cron' && schedule.length === 0)) {
      return;
    }
    this.bots.createRoutine({
      name,
      kind,
      prompt,
      quiet: this.routineQuiet(),
      ...(kind === 'cron' ? { schedule } : {}),
    });
  }

  setOpenAddress(event: Event): void {
    this.openAddress.set(inputValue(event).trim());
  }

  skillUsage(skill: Skill): string {
    if (skill.uses === undefined || skill.lastUsedAt === undefined) {
      return translate('Not used yet');
    }
    const count = skill.uses === 1 ? 'once' : `${skill.uses} times`;
    const who = this.botId() === null ? '' : translate(' across all agents');
    return translate(
      'Used {0}{1} · last {2}',
      count,
      who,
      messageTime(skill.lastUsedAt, new Date()),
    );
  }

  routineWhen(iso: string | null): string {
    return iso === null ? '' : messageTime(iso, new Date());
  }

  runOutput(output: string): string {
    return output.replace(/\s*NO_REPLY\s*$/, '').trim();
  }

  editRoutine(routine: RoutineView): void {
    this.editRoutineName.set(routine.name);
    this.editRoutineSchedule.set(routine.schedule ?? '');
    this.editRoutinePrompt.set(routine.prompt);
    this.editRoutineQuiet.set(routine.quiet);
    this.editingRoutine.set(routine.id);
  }

  onEditRoutineName(event: Event): void {
    this.editRoutineName.set(inputValue(event));
  }

  onEditRoutineSchedule(event: Event): void {
    this.editRoutineSchedule.set(inputValue(event));
  }

  onEditRoutinePrompt(event: Event): void {
    this.editRoutinePrompt.set(inputValue(event));
  }

  onEditRoutineQuiet(event: Event): void {
    const target = event.target;
    this.editRoutineQuiet.set(target instanceof HTMLInputElement && target.checked);
  }

  routineEditFilled(routine: RoutineView): boolean {
    return (
      this.editRoutineName().trim().length > 0 &&
      this.editRoutinePrompt().trim().length > 0 &&
      (routine.kind !== 'cron' || this.editRoutineSchedule().trim().length > 0)
    );
  }

  saveRoutine(event: Event, routine: RoutineView): void {
    event.preventDefault();
    if (!this.routineEditFilled(routine)) {
      return;
    }
    const name = this.editRoutineName().trim();
    const schedule = this.editRoutineSchedule().trim();
    const prompt = this.editRoutinePrompt().trim();
    const quiet = this.editRoutineQuiet();
    const patch: UpdateRoutineRequest = {
      ...(name !== routine.name ? { name } : {}),
      ...(routine.kind === 'cron' && schedule !== routine.schedule ? { schedule } : {}),
      ...(prompt !== routine.prompt ? { prompt } : {}),
      ...(quiet !== routine.quiet ? { quiet } : {}),
    };
    if (Object.keys(patch).length === 0) {
      this.editingRoutine.set(null);
      return;
    }
    this.bots.updateRoutine(routine.id, patch, () => {
      if (this.editingRoutine() === routine.id) {
        this.editingRoutine.set(null);
      }
    });
  }

  askRenewSecret(routine: RoutineView): void {
    this.confirmingRenew.set(routine.id);
  }

  renewSecret(id: string): void {
    this.confirmingRenew.set(null);
    this.hookSecretCopied.set(false);
    this.bots.renewHookSecret(id);
  }

  copyHookSecret(secret: string): void {
    void copyText(secret).then(() => this.hookSecretCopied.set(true));
  }

  dismissHookSecret(): void {
    this.hookSecretCopied.set(false);
    this.bots.dismissHookSecret();
  }

  askRemoveRoutine(routine: RoutineView): void {
    this.confirmingRoutine.set(routine.id);
  }

  deleteRoutine(id: string): void {
    this.confirmingRoutine.set(null);
    this.bots.deleteRoutine(id);
  }

  openBrowser(event: Event): void {
    event.preventDefault();
    const url = this.openAddress();
    this.enterLive();
    this.bots.openBrowser(url.length > 0 ? url : undefined);
  }

  takeover(): void {
    this.enterLive();
    this.bots.takeover();
  }

  setSignInAddress(event: Event): void {
    this.signInAddress.set((event.target as HTMLInputElement).value);
  }

  startSignIn(event: Event): void {
    event.preventDefault();
    const url = this.signInAddress().trim();
    this.bots.startSignIn(url.length > 0 ? url : undefined);
  }

  finishSignIn(): void {
    this.bots.finishSignIn();
  }

  fullScreen(): void {
    this.enterLive();
  }

  release(): void {
    this.bots.releaseBrowser();
  }

  private enterLive(): void {
    const live = this.live();
    if (live === undefined) {
      this.enterLiveWhenReady.set(true);
      return;
    }
    live.enterTheatre();
  }
}
