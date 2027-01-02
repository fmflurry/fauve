import { translate } from '@/core/i18n';
import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  cardDescriptionMaxLength,
  cardReasonMaxLength,
  inferWorkItemUrl,
  checkingWorkItem,
  workItemChoiceSchema,
  workItemTypes,
  workItemUrlSchema,
  cardFeedbackMaxLength,
  cardPriorities,
  cardTitleMaxLength,
  messageMaxLength,
  newCardColumns,
  newPullRequests,
  openDependencies,
  ownerColumns,
  pullRequestLinks,
  qualifiedPullRequest,
  type Board,
  type BoardCard,
  type BoardColumn,
  type Bot,
  type CardAttachment,
  type CardPriority,
  type ChannelSummary,
  type ChatMessage,
  type CreateCardRequest,
  type NewCardColumn,
  type SketchSummary,
  type UpdateCardRequest,
} from '@fauve/shared';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { closeOnBack } from '@/core/screen-history';
import type { Observable } from 'rxjs';
import { awaitingMerge, columnLabels } from '@/modules/bots/core/rules/board-view';
import { applyWaitPicks, waitChoices, waitedCards } from '@/modules/bots/core/rules/waits-for';
import { acceptFiles, filesRoom } from '@/modules/bots/core/rules/card-files';
import { boardTags, tagLight } from '@/modules/bots/core/rules/card-tags';
import {
  pendingFile,
  releasePending,
  takePastedFiles,
  type PendingCardFile,
} from '@/modules/bots/presentation/card-files/card-file-prep';
import { CardFiles } from '@/modules/bots/presentation/card-files/card-files.component';
import { CardHistoryList } from '@/modules/bots/presentation/card-history/card-history.component';
import { TagSigil } from '@/modules/bots/presentation/card-tags/tag-sigil.component';
import { TagTray } from '@/modules/bots/presentation/card-tags/tag-tray.component';
import { MarkdownPipe } from '@/modules/bots/presentation/chat-page/markdown.pipe';
import {
  Combobox,
  type ComboOption,
} from '@/modules/bots/presentation/combobox/combobox.component';
import { BoardPullRequests } from '@/modules/bots/presentation/board-pull-requests/board-pull-requests.component';
import { ConfirmDialog } from '@/modules/bots/presentation/confirm-dialog/confirm-dialog.component';
import { inputValue } from '@/modules/bots/presentation/input-value';
import { handleRichClick } from '@/modules/bots/presentation/rich-click';
import { WaitsForPicker } from '@/modules/bots/presentation/waits-for-picker/waits-for-picker.component';

export type CardMove = {
  readonly column: BoardColumn;
  readonly position: number;
  readonly reason?: string;
};

export type CardSave = {
  readonly patch: UpdateCardRequest;
  readonly add: readonly File[];
  readonly remove: readonly string[];
};

export type CardCreate = {
  readonly request: CreateCardRequest;
  readonly add: readonly File[];
};

export type SendCardMessage = (cardId: string, content: string) => Observable<ChatMessage>;

type MessageNote = { readonly sent: boolean; readonly text: string };

const priorityOptions: readonly ComboOption[] = cardPriorities.map((priority) => ({
  id: priority,
  label: priority.charAt(0).toUpperCase() + priority.slice(1),
}));
const columnOptions: readonly ComboOption[] = ownerColumns.map((column) => ({
  id: column,
  label: columnLabels[column],
}));

const newColumnOptions: readonly ComboOption[] = newCardColumns.map((column) => ({
  id: column,
  label: columnLabels[column],
}));

const focusable =
  'a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]';
let nextId = 0;

@Component({
  selector: 'fauve-board-card-dialog',
  imports: [
    MarkdownPipe,
    ConfirmDialog,
    BoardPullRequests,
    Combobox,
    CardFiles,
    CardHistoryList,
    TagSigil,
    TagTray,
    WaitsForPicker,
  ],
  templateUrl: './board-card-dialog.component.html',
  styleUrls: [
    './board-card-dialog.component.css',
    './board-card-dialog.links.css',
    './board-card-dialog.actions.css',
    './card-sheet.phone.css',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BoardCardDialog {
  protected readonly tr = translate;

  protected readonly id = `card-${++nextId}`;
  readonly card = input.required<BoardCard>();
  readonly mode = input<'edit' | 'create'>('edit');
  readonly board = input.required<Board | null>();
  readonly golems = input.required<readonly Bot[]>();
  readonly archivedCards = input<readonly BoardCard[]>([]);
  readonly sketches = input<readonly SketchSummary[]>([]);
  readonly sendMessage = input<SendCardMessage | null>(null);
  readonly sketchOpened = output<string>();
  readonly sketchAdded = output();
  readonly channel = input<ChannelSummary | null>(null);
  readonly channelOpened = output<string>();
  readonly channelStarted = output();
  readonly closed = output();
  readonly saved = output<CardSave>();
  readonly tagsChanged = output<readonly string[]>();
  readonly created = output<CardCreate>();
  readonly removed = output();
  readonly archived = output();
  readonly ran = output<string | null>();
  readonly stopped = output();
  readonly approved = output();
  readonly chat = output<string>();
  readonly moved = output<CardMove>();

  protected readonly priorityOptions = priorityOptions;
  protected readonly awaitingMerge = computed(() =>
    awaitingMerge(this.card(), this.board()?.requirePrMerge),
  );
  protected readonly missingRepos = computed(() => {
    const { pullRequests, checkedOut } = this.card();
    return pullRequestLinks(pullRequests ?? [], this.board()?.pullRequestRepo, checkedOut).filter(
      (link) => link.startsWith('#'),
    );
  });
  protected readonly pullInput = signal('');
  protected readonly addedPulls = computed(() => {
    const text = this.pullInput().trim();
    return text ? newPullRequests.safeParse(text.split(/[,\s]+/)) : null;
  });
  private readonly repairVersion = computed(() => {
    const { id, updatedAt, runCount } = this.card();
    return JSON.stringify([id, updatedAt, runCount, this.missingRepos()]);
  });
  protected readonly repairs = linkedSignal<Record<string, string | null>>(() => {
    this.repairVersion();
    return {};
  });
  protected readonly invalidRepairs = computed(() => {
    const invalid = new Set<string>();
    for (const [number, text] of Object.entries(this.repairs())) {
      if (text && !qualifiedPullRequest(text)?.endsWith(number)) invalid.add(number);
    }
    return invalid;
  });
  protected readonly invalidPulls = computed(
    () => this.addedPulls()?.success === false || this.invalidRepairs().size > 0,
  );
  protected readonly editingPulls = computed(
    () => !!this.pullInput().trim() || Object.keys(this.repairs()).length > 0,
  );
  protected readonly columnOptions = columnOptions;
  protected readonly newColumnOptions = newColumnOptions;
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private readonly tagTray = viewChild(TagTray);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private returnFocus: HTMLElement | null = null;
  protected readonly historyOpen = signal(false);
  private readonly statusKey = computed(() => JSON.stringify([this.card().id, this.card().column]));
  protected readonly targetColumn = linkedSignal<BoardColumn | null>(() => {
    this.statusKey();
    return null;
  });
  protected readonly reasonMaxLength = cardReasonMaxLength;
  private readonly reasonKey = computed(() =>
    JSON.stringify([this.statusKey(), this.card().reason]),
  );
  private readonly reasonDraft = linkedSignal<string | null>(() => {
    this.reasonKey();
    return null;
  });
  protected readonly reason = computed(
    () => this.reasonDraft() ?? (this.targetColumn() ? '' : (this.card().reason ?? '')),
  );
  protected readonly editingReason = linkedSignal(() => {
    this.reasonKey();
    return !untracked(this.card).reason;
  });
  protected readonly reasonColumn = computed(() => {
    const target = this.targetColumn();
    return target ? columnLabels[target] : this.columnLabel();
  });
  protected readonly movingReason = computed(() => !!this.targetColumn() && !!this.reason().trim());
  protected readonly unsaved = computed(
    () =>
      this.dirty() ||
      this.movingReason() ||
      (!this.targetColumn() && this.reason() !== (this.card().reason ?? '')),
  );
  protected readonly newColumn = signal<NewCardColumn>('backlog');
  protected readonly creating = computed(() => this.mode() === 'create');
  protected readonly titleMaxLength = cardTitleMaxLength;
  protected readonly descriptionMaxLength = cardDescriptionMaxLength;
  protected readonly feedbackMaxLength = cardFeedbackMaxLength;
  protected readonly messageMaxLength = messageMaxLength;
  protected readonly message = signal('');
  protected readonly sending = signal(false);
  protected readonly messageNote = signal<MessageNote | null>(null);
  protected readonly title = signal('');
  protected readonly description = signal('');
  protected readonly taskTooLong = computed(
    () =>
      this.description().length > cardDescriptionMaxLength &&
      this.description() !== this.card().originalDescription,
  );
  protected readonly checkingWorkItem = checkingWorkItem;
  protected readonly missingFields = computed(() => {
    const result = this.card().workItemSync;
    return result && typeof result === 'object' ? result.fields.join(', ') : null;
  });
  protected readonly workItemTypes = workItemTypes;
  protected readonly childType = signal('');
  protected readonly parentId = signal('');
  protected readonly choice = computed(() =>
    this.board()?.azureProjectUrl &&
    this.card().workItemReview &&
    !checkingWorkItem(this.card().workItemReview) &&
    !this.workItemUrl().trim() &&
    (this.childType() || this.parentId())
      ? workItemChoiceSchema.safeParse({ type: this.childType(), parent: Number(this.parentId()) })
      : null,
  );
  protected setChoice(event: Event, field: 'type' | 'parent'): void {
    (field === 'type' ? this.childType : this.parentId).set(inputValue(event));
    this.dirty.set(true);
  }
  private readonly enteredLink = signal<string | null>(null);
  protected readonly workItemUrl = computed(
    () =>
      this.enteredLink() ??
      (this.creating()
        ? (inferWorkItemUrl(this.title() + '\n' + this.description()) ?? '')
        : (this.card().workItemUrl ?? '')),
  );
  protected readonly validLink = computed(
    () => workItemUrlSchema.safeParse(this.workItemUrl()).data,
  );
  protected readonly invalidLink = computed(() => !!this.workItemUrl().trim() && !this.validLink());
  protected readonly golemId = signal<string | null>(null);
  protected readonly priority = signal<CardPriority>('normal');
  /** Compare against the original selection or the last submission until the gateway catches up. */
  private readonly tagEdit = signal<{
    readonly before: readonly string[];
    readonly after: readonly string[];
  } | null>(null);
  protected readonly tags = computed(() => this.tagEdit()?.after ?? this.card().tags);
  // An older gateway refuses tags, so omit a list that ends as it began.
  private readonly changedTags = computed(() => {
    const edit = this.tagEdit();
    if (edit === null) return null;
    const { before, after } = edit;
    return after.length === before.length && after.every((tag, at) => tag === before[at])
      ? null
      : after;
  });
  protected readonly onBoard = computed(() =>
    boardTags(this.board()?.cards ?? []).map(({ tag }) => tag),
  );
  protected readonly light = computed(() =>
    tagLight({ column: this.card().column, tags: this.tags() }),
  );
  protected readonly dependenciesReviewed = signal(false);
  protected readonly dependsOn = signal<readonly string[]>([]);
  protected readonly feedback = signal('');
  protected readonly confirming = signal(false);
  protected readonly picking = signal(false);
  protected readonly pendingFiles = signal<readonly PendingCardFile[]>([]);
  protected readonly removedFiles = signal<readonly string[]>([]);
  protected readonly fileProblem = signal<string | null>(null);
  protected readonly keptFiles = computed(() => {
    const removed = new Set(this.removedFiles());
    return this.card().attachments.filter((file) => !removed.has(file.id));
  });
  private readonly taskField = viewChild<ElementRef<HTMLTextAreaElement>>('taskField');
  private readonly injector = inject(Injector);
  protected readonly editingTask = signal(true);
  protected readonly hasTask = computed(() => this.description().trim().length > 0);
  protected readonly taskPreview = computed(
    () =>
      !this.creating() &&
      this.hasTask() &&
      (!this.editingTask() || this.card().column === 'running'),
  );
  protected readonly taskToggle = computed(
    () => !this.creating() && this.hasTask() && this.card().column !== 'running',
  );
  protected readonly dirty = signal(false);
  protected readonly hasEdits = computed(() => this.unsaved() || this.changedTags() !== null);
  protected readonly columnLabel = computed(() =>
    this.creating() ? columnLabels[this.newColumn()] : columnLabels[this.card().column],
  );

  protected readonly place = computed(() => {
    const card = this.card();
    const column = (this.board()?.cards ?? [])
      .filter((entry) => entry.column === card.column)
      .sort((left, right) => left.position - right.position);
    const index = column.findIndex((entry) => entry.id === card.id);
    return { index, last: column.length - 1 };
  });
  protected readonly golemOptions = computed<readonly ComboOption[]>(() => [
    { id: null, label: translate('No agent') },
    ...this.golems().map((golem) => ({ id: golem.id, label: golem.name })),
  ]);
  protected readonly waited = computed(() =>
    waitedCards(this.dependsOn(), this.board()?.cards ?? [], this.archivedCards()),
  );
  protected readonly waitOptions = computed(() =>
    waitChoices(this.board()?.cards ?? [], this.card().id),
  );
  protected readonly blockedBy = computed(() => {
    const cards = this.board()?.cards ?? [];
    const open = new Set(openDependencies(cards, this.card()));
    return cards.filter((card) => open.has(card.id)).map((card) => card.title);
  });
  protected readonly runBlocker = computed(() => {
    if (this.card().golemId === null) {
      return translate('Pick an agent and save to run this card.');
    }
    if (this.card().dependenciesInvalid)
      return translate('Review the saved dependencies before running this card.');
    const blocked = this.blockedBy();
    return blocked.length > 0 ? translate('Waits for {0}.', blocked.join(', ')) : null;
  });

  constructor() {
    afterNextRender(() => this.heading()?.nativeElement.focus());
    closeOnBack(() => {
      if (this.unsaved()) {
        return false;
      }
      this.close();
      return true;
    });
    inject(DestroyRef).onDestroy(() => releasePending(this.pendingFiles()));
    let shown: string | null = null;
    effect(() => {
      const card = this.card();
      untracked(() => {
        if (card.id === shown && this.hasEdits()) {
          return;
        }
        if (card.id !== shown) {
          this.feedback.set('');
          this.message.set('');
          this.sending.set(false);
          this.messageNote.set(null);
          this.confirming.set(false);
          this.picking.set(false);
          this.targetColumn.set(null);
          this.editingTask.set(card.description.trim().length === 0);
          const active = this.document.activeElement;
          this.returnFocus = active instanceof HTMLElement ? active : null;
          if (shown !== null) {
            this.heading()?.nativeElement.focus();
          }
        }
        shown = card.id;
        this.childType.set('');
        this.parentId.set('');
        this.enteredLink.set(null);
        this.pullInput.set('');
        this.repairs.set({});
        this.title.set(card.title);
        this.description.set(card.originalDescription ?? card.description);
        this.golemId.set(card.golemId);
        this.priority.set(card.priority);
        this.tagEdit.set(null);
        this.newColumn.set(newCardColumns.find((column) => column === card.column) ?? 'backlog');
        this.dependsOn.set(card.dependsOn);
        this.dependenciesReviewed.set(false);
        this.resetFiles();
        this.dirty.set(false);
      });
    });
  }

  protected onWorkItem(event: Event): void {
    this.enteredLink.set(inputValue(event));
    this.dirty.set(true);
  }

  protected onPullInput(event: Event): void {
    this.pullInput.set(inputValue(event));
    this.dirty.set(true);
  }

  protected repairPull(number: string, value: string | null): void {
    const next = { ...this.repairs() };
    if (value === null || value.trim()) next[number] = value;
    else delete next[number];
    this.repairs.set(next);
    this.dirty.set(true);
  }

  protected onTitle(event: Event): void {
    this.title.set(inputValue(event));
    this.dirty.set(true);
  }

  protected onReason(event: Event): void {
    this.reasonDraft.set(inputValue(event));
    this.editingReason.set(true);
  }

  protected onDescription(event: Event): void {
    this.description.set(inputValue(event));
    this.dirty.set(true);
  }

  protected toggleTaskPreview(): void {
    const editing = !this.editingTask();
    this.editingTask.set(editing);
    if (editing) {
      afterNextRender(() => this.taskField()?.nativeElement.focus(), { injector: this.injector });
    }
  }

  protected onGolem(golemId: string | null): void {
    this.golemId.set(golemId);
    this.dirty.set(true);
  }

  protected onPriority(value: string | null): void {
    const known = cardPriorities.find((priority) => priority === value);
    if (known !== undefined) {
      this.priority.set(known);
      this.dirty.set(true);
    }
  }

  protected onTags(tags: readonly string[]): void {
    this.tagEdit.set({ before: this.tagEdit()?.before ?? this.card().tags, after: tags });
    if (this.creating()) {
      this.dirty.set(true);
    }
  }

  protected onRemoveWait(cardId: string): void {
    this.dependenciesReviewed.set(true);
    this.dependsOn.update((list) => list.filter((id) => id !== cardId));
    this.dirty.set(true);
  }

  protected onWaitsPicked(picked: readonly string[]): void {
    this.picking.set(false);
    const next = applyWaitPicks(
      this.dependsOn(),
      this.waitOptions().map((card) => card.id),
      picked,
    );
    const current = this.dependsOn();
    if (next.length !== current.length || next.some((id, index) => id !== current[index])) {
      this.dependenciesReviewed.set(true);
      this.dependsOn.set(next);
      this.dirty.set(true);
    }
  }

  protected onFilesPicked(files: File[]): void {
    const { accepted, problem } = acceptFiles(
      files,
      filesRoom(this.keptFiles().length, this.pendingFiles().length),
    );
    this.fileProblem.set(problem);
    if (accepted.length > 0) {
      this.pendingFiles.update((list) => [...list, ...accepted.map(pendingFile)]);
      this.dirty.set(true);
    }
  }

  protected async onPaste(event: ClipboardEvent): Promise<void> {
    const target = event.target;
    if (
      this.card().column === 'running' ||
      (target instanceof Element && target.closest('.run') !== null)
    ) {
      return;
    }
    const files = takePastedFiles(event);
    if (files !== null) {
      this.onFilesPicked(await files);
    }
  }

  protected onRemoveSaved(file: CardAttachment): void {
    this.removedFiles.update((list) => [...list, file.id]);
    this.fileProblem.set(null);
    this.dirty.set(true);
  }

  protected onRemovePending(entry: PendingCardFile): void {
    releasePending([entry]);
    this.pendingFiles.update((list) => list.filter((item) => item.key !== entry.key));
    this.fileProblem.set(null);
    this.dirty.set(true);
  }

  private resetFiles(): void {
    releasePending(this.pendingFiles());
    this.pendingFiles.set([]);
    this.removedFiles.set([]);
    this.fileProblem.set(null);
  }

  protected onFeedback(event: Event): void {
    this.feedback.set(inputValue(event));
  }

  protected save(event: Event): void {
    event.preventDefault();
    const choice = this.choice();
    if (
      this.movingReason() ||
      choice?.success === false ||
      this.invalidLink() ||
      this.invalidPulls() ||
      this.taskTooLong() ||
      this.title().trim().length === 0
    ) {
      return;
    }
    if (this.tagTray()?.addTyped() === false) {
      return;
    }
    this.dirty.set(false);
    const link =
      this.enteredLink() === null && (!this.creating() || !this.validLink())
        ? {}
        : { workItemUrl: this.validLink() ?? null };
    const changed = this.changedTags();
    const tags = changed === null ? {} : { tags: [...changed] };
    const added = this.addedPulls()?.data;
    const pulls = added ? { addPullRequests: added } : {};
    if (changed !== null) {
      this.tagEdit.set({ before: changed, after: changed });
    }
    if (this.creating()) {
      this.created.emit({
        request: {
          ...link,
          ...pulls,
          ...tags,
          title: this.title(),
          description: this.description(),
          column: this.newColumn(),
          ...(this.reason().trim() ? { reason: this.reason() } : {}),
          priority: this.priority(),
          golemId: this.golemId(),
          dependsOn: [...this.dependsOn()],
        },
        add: this.pendingFiles().map((entry) => entry.file),
      });
      this.resetFiles();
      return;
    }
    const resolutions = Object.fromEntries(
      Object.entries(this.repairs()).map(([number, value]) => [
        number,
        value === null ? null : qualifiedPullRequest(value),
      ]),
    );
    const { updatedAt, runCount } = this.card();
    this.saved.emit({
      patch: {
        ...(choice?.success ? { workItemChoice: choice.data } : link),
        ...(!this.targetColumn() && this.reason() !== (this.card().reason ?? '')
          ? { reason: this.reason() }
          : {}),
        ...pulls,
        ...(Object.keys(resolutions).length
          ? { repairPullRequests: { updatedAt, runCount, resolutions } }
          : {}),
        ...tags,
        title: this.title(),
        ...(this.description() === this.card().originalDescription
          ? {}
          : { description: this.description() }),
        golemId: this.golemId(),
        priority: this.priority(),
        ...(this.card().dependenciesInvalid && this.dependenciesReviewed()
          ? { repairDependencies: true as const }
          : {}),
        ...(this.card().dependenciesInvalid && !this.dependenciesReviewed()
          ? {}
          : { dependsOn: [...this.dependsOn()] }),
      },
      add: this.pendingFiles().map((entry) => entry.file),
      remove: [...this.removedFiles()],
    });
    this.resetFiles();
  }

  protected askChanges(event: Event): void {
    event.preventDefault();
    const feedback = this.feedback().trim();
    if (feedback.length === 0) {
      return;
    }
    this.feedback.set('');
    this.ran.emit(feedback);
  }

  protected onMessage(event: Event): void {
    this.message.set(inputValue(event));
  }

  protected sendToGolem(event: Event): void {
    event.preventDefault();
    const send = this.sendMessage();
    const content = this.message().trim();
    if (send === null || content.length === 0 || this.sending()) {
      return;
    }
    const card = this.card();
    const name = this.golemName(card.golemId);
    this.sending.set(true);
    this.messageNote.set(null);
    send(card.id, content)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          if (this.card().id !== card.id) {
            return;
          }
          this.sending.set(false);
          this.message.set('');
          this.messageNote.set({ sent: true, text: translate('Sent to {0}.', name) });
        },
        error: (error: unknown) => {
          if (this.card().id !== card.id) {
            return;
          }
          this.sending.set(false);
          this.messageNote.set({
            sent: false,
            text:
              error instanceof Error && error.message.length > 0
                ? error.message
                : translate('The message did not reach {0}.', name),
          });
        },
      });
  }

  protected onNewColumn(value: string | null): void {
    const column = newCardColumns.find((entry) => entry === value);
    if (column !== undefined) {
      this.newColumn.set(column);
    }
  }

  protected onColumn(value: string | null): void {
    const column = ownerColumns.find((entry) => entry === value);
    this.targetColumn.set(column === undefined || column === this.card().column ? null : column);
  }

  protected moveToColumn(): void {
    const column = this.targetColumn();
    if (column === null) {
      return;
    }
    const size = (this.board()?.cards ?? []).filter((entry) => entry.column === column).length;
    const reason = this.reason().trim();
    this.moved.emit({ column, position: size, ...(reason ? { reason } : {}) });
  }

  protected onEscape(event: Event): void {
    const target = event.target;
    const inField =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLElement && target.getAttribute('role') === 'combobox');
    if (!inField && !this.unsaved()) {
      this.close();
    }
  }

  protected onBackdrop(): void {
    if (!this.unsaved()) {
      this.close();
    }
  }

  protected trap(event: Event): void {
    if (!(event instanceof KeyboardEvent) || event.key !== 'Tab') {
      return;
    }
    const stops = [
      ...this.host.nativeElement.querySelectorAll<HTMLElement>(`.card-dialog :is(${focusable})`),
    ].filter((element) => element.closest('details:not([open]) > :not(summary)') === null);
    const first = stops[0];
    const last = stops.at(-1);
    if (first === undefined || last === undefined) {
      return;
    }
    const active = this.document.activeElement;
    const index = active instanceof HTMLElement ? stops.indexOf(active) : -1;
    if (event.shiftKey && index <= 0) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && index === stops.length - 1) {
      event.preventDefault();
      first.focus();
    }
  }

  protected step(delta: -1 | 1): void {
    const { index, last } = this.place();
    const position = index + delta;
    if (index >= 0 && position >= 0 && position <= last) {
      this.moved.emit({ column: this.card().column, position });
    }
  }

  protected onReportClick(event: Event): void {
    handleRichClick(event);
  }

  protected close(): void {
    const tags = this.changedTags();
    if (!this.creating() && tags !== null) {
      this.tagsChanged.emit(tags);
    }
    this.closed.emit();
    if (this.returnFocus?.isConnected === true) {
      this.returnFocus.focus();
    }
  }

  protected golemName(golemId: string | null): string {
    return this.golems().find((golem) => golem.id === golemId)?.name ?? translate('the agent');
  }
}
