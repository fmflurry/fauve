import { forPlace } from '../../core/rules/places';
import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  type ComponentRef,
  EnvironmentInjector,
  createComponent,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
  viewChildren,
  afterNextRender,
  afterRenderEffect,
} from '@angular/core';
import {
  attachmentMaxLabel,
  messageMaxLength,
  type BotTurn,
  type OwnerFile,
  type Place,
} from '@fauve/shared';
import { Preferences } from '@/core/preferences';
import { ReloadGuard } from '@/core/reload-guard';
import { ComposerDraftsFacade } from '@/modules/bots/application/facades/composer-drafts.facade';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { SessionsFacade } from '@/modules/bots/application/facades/sessions.facade';
import { TagsFacade } from '@/modules/bots/application/facades/tags.facade';
import { rankedByName } from '@/modules/bots/core/rules/name-search';
import { tagListLabel, taggedChoices } from '@/modules/bots/core/rules/tag-choices';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import { transformCharacter } from '@/modules/bots/core/rules/vim-edits';
import {
  vimKey,
  vimModifiers,
  vimStart,
  type VimEffect,
  type VimFind,
  type VimKey,
  type VimRegister,
  type VimState,
} from '@/modules/bots/core/rules/vim';
import { BotAvatar } from '@/modules/bots/presentation/bot-avatar/bot-avatar.component';
import { CallLine } from '../voice-call/call-line';
import type { ChannelCall } from '../../application/services/channel-call';
import { VoiceFacade } from '@/modules/bots/application/facades/voice.facade';
import { ConfirmDialog } from '@/modules/bots/presentation/confirm-dialog/confirm-dialog.component';
import { readPastedImage } from '@/modules/bots/presentation/chat-composer/image-paste';
import {
  fileSize,
  ownerFileMaxBytes,
  readOwnerFile,
} from '@/modules/bots/presentation/chat-composer/file-attach';
import {
  attachmentRefusal,
  ownerFilesOf,
  photoBytes,
  photoName,
  transferFiles,
  type ComposerAttachment,
} from '@/modules/bots/presentation/chat-composer/composer-attachments';
import { RuneMark } from '@/modules/bots/presentation/rune/rune.component';
import { VoiceDictation } from '@/modules/bots/presentation/voice-dictation/voice-dictation.component';
import { messageExcerpt } from '@/modules/bots/presentation/message-excerpt';
import { ComposerResize } from './composer-resize.component';
import {
  caretHolder,
  caretIntoDraft,
  caretRange,
  chipBeside,
  chipBot,
  textOver,
  chipName,
  chipOver,
  couldGrow,
  cursorRange,
  draftCaret,
  draftEmpty,
  draftLength,
  draftPieces,
  draftSlice,
  draftText,
  draftView,
  flattenDraft,
  insertText,
  insertWords,
  isChip,
  nameAtEnd,
  overWholeChips,
  placeDraftCaret,
  removeChip,
  replaceDraft,
  restoreDraft,
  selectDraft,
  transformDraft,
  selectedDraftLength,
  settleCaret,
  settleDraft,
  stepOverChip,
  typedTag,
  withoutHolders,
  type ChipBot,
  type DraftPiece,
  type TypedTag,
} from '@/modules/bots/presentation/chat-composer/rich-draft';

type DraftStep = { readonly pieces: readonly DraftPiece[]; readonly caret: number };

type TagChoice =
  | { readonly kind: 'golem'; readonly key: string; readonly label: string; readonly bot: ChipBot }
  | {
      readonly kind: 'board' | 'sketch';
      readonly key: string;
      readonly label: string;
      readonly tag: string;
    };

export type ComposedMessage = { readonly text: string; readonly attachments: readonly OwnerFile[] };
export type ComposerSender = (message: ComposedMessage, sent: () => void) => void;

const caretKeys = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End']);
const maxPhotoBytes = 40 * 1024 * 1024;
const maxUndoSteps = 100;
const cursorHighlight = 'vim-cursor';
const vimBadges = {
  insert: {
    text: 'INSERT',
    get name() {
      return translate('Vim insert mode');
    },
    get label() {
      return translate('Vim insert mode, switch to normal');
    },
  },
  normal: {
    text: 'NORMAL',
    get name() {
      return translate('Vim normal mode');
    },
    get label() {
      return translate('Vim normal mode, switch to insert');
    },
  },
  visual: {
    text: 'VISUAL',
    get name() {
      return translate('Vim visual mode');
    },
    get label() {
      return translate('Vim visual mode, switch to normal');
    },
  },
  'visual-line': {
    text: 'V-LINE',
    get name() {
      return translate('Vim visual line mode');
    },
    get label() {
      return translate('Vim visual line mode, switch to normal');
    },
  },
} as const;

@Component({
  selector: 'fauve-chat-composer',
  imports: [VoiceDictation, ConfirmDialog, RuneMark, ComposerResize],
  templateUrl: './chat-composer.component.html',
  styleUrls: [
    './chat-composer.component.css',
    './chat-composer.attachments.css',
    './chat-composer.controls.css',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:pointerdown)': 'onOutsidePointer($event)' },
})
export class ChatComposer {
  protected readonly tr = translate;

  private readonly facade = inject(BotsFacade);
  readonly voice = inject(VoiceFacade);
  private readonly voiceIdle = computed(
    () => !this.voice.calling() && this.voice.phase() === 'idle',
  );
  readonly channelCall = input<ChannelCall | null>(null);
  private readonly line = inject(CallLine);
  protected readonly shareTarget = computed(() => {
    const target = this.line.destination();
    if (!target || this.locked() || this.replyingTo() || this.line.pending()) return null;
    if (this.hosted()) {
      const channel = this.channelCall();
      return channel && channel.id === target.channelId && channel.bearerId === target.botId
        ? target
        : null;
    }
    return !target.channelId &&
      target.botId === this.facade.selectedBotId() &&
      !this.sessions.target()
      ? target
      : null;
  });
  protected readonly hasShare = computed(
    () => !!this.draftMessage().trim() || !!this.attachments().length,
  );
  readonly canCall = computed(
    () =>
      (this.hosted()
        ? !this.locked() && !!this.channelCall()
        : this.facade.selectedBotId() !== null) && this.voiceIdle(),
  );
  readonly offline = this.facade.offline;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly drafts = inject(ComposerDraftsFacade);
  private readonly sessions = inject(SessionsFacade);
  private readonly tags = inject(TagsFacade);
  private readonly preferences = inject(Preferences);
  private readonly sidebar = inject(SidebarState);
  private readonly injector = inject(EnvironmentInjector);
  private readonly field = viewChild<ElementRef<HTMLElement>>('composer');
  private readonly tagOptions = viewChildren<ElementRef<HTMLElement>>('tagOption');
  private readonly library = viewChild<ElementRef<HTMLInputElement>>('library');
  private readonly camera = viewChild<ElementRef<HTMLInputElement>>('camera');
  private readonly files = viewChild<ElementRef<HTMLInputElement>>('files');
  private readonly photoButton = viewChild<ElementRef<HTMLButtonElement>>('photoButton');
  private readonly photoBox = viewChild<ElementRef<HTMLElement>>('photoBox');
  private readonly stopBox = viewChild<ElementRef<HTMLElement>>('stopBox');
  private readonly stopButton = viewChild<ElementRef<HTMLButtonElement>>('stopButton');
  private readonly stopMenu = viewChild<ElementRef<HTMLElement>>('stopMenu');
  readonly draftKey = input<string | null>(null);
  readonly sender = input<ComposerSender | null>(null);
  readonly withTurns = input(false);
  readonly scope = input<Place | null>(null);
  readonly placeholderText = input<string | null>(null);
  readonly locked = input(false);
  readonly replyQuote = input<string | null>(null);
  readonly replyCancelled = output();
  readonly hosted = computed(() => this.sender() !== null);
  private readonly golemKey = computed(() => {
    const id = this.hosted() ? null : this.facade.selectedBotId();
    return id === null ? null : this.drafts.key(id);
  });
  protected readonly draftId = computed(() => this.golemKey() ?? this.draftKey() ?? '');
  private spokenAt: Range | null = null;
  private ending: Promise<boolean> | null = null;
  private meant: readonly unknown[] = [];
  private clearedAt = -Infinity;
  private binding?: { editor: HTMLElement; golem: string | null; key: string | null };
  private attachmentIds = 0;
  private draftEpoch = 0;
  private readonly faces = new Map<HTMLElement, ComponentRef<BotAvatar>>();
  private readonly composing = signal(false);
  private register: VimRegister | null = null;
  private lastFind: VimFind | null = null;
  private commandKeys: VimKey[] = [];
  private lastChange: { readonly keys: readonly VimKey[]; readonly typed: string | null } | null =
    null;
  private changeInsert: {
    readonly keys: readonly VimKey[];
    readonly start: number;
    readonly before: string;
  } | null = null;
  private replaying = false;
  private undoSteps: DraftStep[] = [];
  private redoSteps: DraftStep[] = [];
  private insertStepTaken = false;
  private composeStep: DraftStep | null = null;
  private readonly vim = signal<VimState>(vimStart);
  readonly vimMode = computed(() => (this.preferences.vimKeys() ? this.vim().mode : null));
  readonly vimBadge = computed(() => {
    const mode = this.vimMode();
    return mode === null ? null : vimBadges[mode];
  });
  private visualHead = 0;

  readonly messageMaxLength = messageMaxLength;
  readonly draftMessage = signal('');
  protected readonly manualHeight = signal<number | null>(null);
  readonly attachments = signal<readonly ComposerAttachment[]>([]);
  readonly imageError = signal<string | null>(null);
  readonly canCapture = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  readonly photoMenuOpen = signal(false);
  readonly stopMenuOpen = signal(false);
  readonly confirmingStop = signal<BotTurn | null>(null);
  readonly availableTurns = computed(() =>
    forPlace(this.facade.openTurns(), this.scope(), this.sessions.filter()),
  );
  readonly stoppingTurn = this.facade.stoppingTurn;
  readonly working = computed(
    () => (!this.hosted() || this.withTurns()) && this.availableTurns().length > 0,
  );
  readonly stopLabel = computed(() => {
    const count = this.availableTurns().length;
    return count > 1 ? translate('Stop one of {0} tasks', count) : translate('Stop');
  });
  readonly stopQuestion = computed(() => {
    const turn = this.confirmingStop();
    if (turn === null) {
      return null;
    }
    const others = this.availableTurns().filter((running) => running.id !== turn.id).length;
    const named = `${this.turnKind(turn.kind)}: “${turn.label}”.`;
    return {
      heading: others > 0 ? translate('Stop this job?') : translate('Stop the current job?'),
      body:
        others > 0
          ? others === 1
            ? translate('{0} Only this job stops; the other one keeps running.', named)
            : translate('{0} Only this job stops; the other {1} keep running.', named, others)
          : translate('{0} The agent drops this work now and does not pick it up again.', named),
    };
  });
  private readonly imageReads = signal(0);
  readonly readingImage = computed(() => this.imageReads() > 0);
  private readonly fileReads = signal(0);
  readonly readingFile = computed(() => this.fileReads() > 0);
  readonly reading = computed(() => this.readingImage() || this.readingFile());
  readonly fileSize = fileSize;
  readonly listId = 'composer-tags';
  private readonly tagQuery = signal<TypedTag | null>(null);
  readonly activeTag = signal(0);
  readonly tagChoices = computed<readonly TagChoice[]>(() => {
    const typed = this.tagQuery();
    if (typed === null || this.commanding()) {
      return [];
    }
    const own = this.hosted() ? null : this.facade.selectedBotId();
    const others = this.facade.bots().filter((bot) => bot.id !== own);
    const golems = rankedByName(others, typed.query, (bot) => bot.name)
      .slice(0, 8)
      .map((bot): TagChoice => ({ kind: 'golem', key: `golem:${bot.id}`, label: bot.name, bot }));
    const tags = taggedChoices(this.tags.boards(), this.tags.sketches(), typed.query).map(
      (choice): TagChoice =>
        choice.kind === 'board'
          ? { kind: 'board', key: `board:${choice.id}`, label: choice.label, tag: choice.tag }
          : { kind: 'sketch', key: `sketch:${choice.id}`, label: choice.label, tag: choice.tag },
    );
    return [...golems, ...tags];
  });
  readonly tagListLabel = computed(() =>
    tagListLabel(
      this.tagChoices().filter((choice) => choice.kind === 'board').length,
      this.tagChoices().filter((choice) => choice.kind === 'sketch').length,
    ),
  );
  readonly activeChoice = computed(() =>
    Math.min(this.activeTag(), Math.max(0, this.tagChoices().length - 1)),
  );
  readonly placeholder = computed(() => {
    const hosted = this.placeholderText();
    if (hosted !== null) {
      return hosted;
    }
    if (this.facade.offline()) {
      return translate('The server is offline; your message will go out when it reconnects');
    }
    const selected = this.facade.bots().find((bot) => bot.id === this.facade.selectedBotId());
    if (selected?.templateId === 'coder')
      return translate('Describe a task or type /code to list projects');
    return selected === undefined ? translate('Message') : translate('Message {0}', selected.name);
  });

  readonly replyingTo = computed(() => {
    if (this.hosted()) {
      return this.replyQuote();
    }
    const target = this.facade.replyingTo();
    return target && forPlace([target], this.scope(), this.sessions.filter()).length
      ? messageExcerpt(target.content)
      : null;
  });

  constructor() {
    effect((onCleanup) => {
      const editor = this.field()?.nativeElement;
      if (editor === undefined) {
        return;
      }
      const stop = new AbortController();
      const options = { signal: stop.signal };
      editor.addEventListener('input', () => this.onInput(), options);
      editor.addEventListener('beforeinput', (event) => this.onBeforeInput(event), options);
      editor.addEventListener('keydown', (event) => this.onKey(event), options);
      editor.addEventListener('keyup', (event) => this.onCaret(event), options);
      editor.addEventListener('compositionstart', () => this.onComposeStart(), options);
      editor.addEventListener('focus', () => this.drawCursor(), options);
      editor.addEventListener('pointerdown', () => this.leaveVisual(), options);
      editor.addEventListener('blur', () => this.drawCursor(), options);
      editor.addEventListener('compositionend', () => this.onComposeEnd(), options);
      editor.addEventListener('copy', (event) => this.onCopy(event, false), options);
      editor.addEventListener('cut', (event) => this.onCopy(event, true), options);
      editor.ownerDocument.addEventListener(
        'selectionchange',
        () => {
          if (!this.composing()) {
            settleCaret(editor);
          }
          if (this.vimMode() !== null) {
            this.drawCursor();
          }
        },
        options,
      );
      onCleanup(() => stop.abort());
    });
    effect(() => {
      if (this.facade.selectedBotId() === null) {
        return;
      }
      if (untracked(() => this.sidebar.phone() || this.hosted()) || this.canCapture) {
        return;
      }
      afterNextRender(
        () => {
          if (document.querySelector('dialog[open], [aria-modal="true"]') === null) {
            const editor = this.field()?.nativeElement;
            if (!editor || editor === document.activeElement) return;
            editor.focus({ preventScroll: true });
            if (this.draftMessage()) placeDraftCaret(editor, draftView(editor).length);
          }
        },
        { injector: this.injector },
      );
    });
    effect(() => {
      this.facade.selectedBotId();
      this.scope();
      this.preferences.vimKeys();
      untracked(() => {
        this.resetVim();
        this.stopMenuOpen.set(false);
        this.confirmingStop.set(null);
      });
    });
    effect(() => {
      const asked = this.confirmingStop();
      if (asked !== null && !this.availableTurns().some((turn) => turn.id === asked.id)) {
        untracked(() => this.confirmingStop.set(null));
      }
    });
    effect(() => {
      this.bindDraft();
      this.takeSpoken();
    });
    effect(() => {
      const editor = this.field()?.nativeElement;
      if (editor && this.voice.draft() === this.draftId()) this.spokenAt = caretRange(editor);
    });
    // Home stays under a thread or a channel with its composer hidden: the microphone must not.
    effect((onCleanup) => {
      this.scope();
      onCleanup(() => untracked(() => this.leaveDictation()));
    });
    afterRenderEffect(() => {
      this.tagOptions()[this.activeChoice()]?.nativeElement.scrollIntoView?.({ block: 'nearest' });
    });
    effect(() => {
      if (this.replyingTo() !== null) {
        this.field()?.nativeElement.focus();
      }
    });
    const guard = inject(ReloadGuard);
    effect(() => {
      guard.hold(
        'composer',
        this.draftMessage().trim().length > 0 || this.attachments().length > 0 || this.reading(),
      );
    });
    effect(() => {
      this.vimMode();
      untracked(() => this.drawCursor());
    });
    inject(DestroyRef).onDestroy(() => {
      this.draftEpoch += 1;
      cursorHighlights()?.delete(cursorHighlight);
      guard.hold('composer', false);
      this.dropFaces();
    });
  }

  private bindDraft(): void {
    const key = this.draftKey();
    const golem = this.golemKey();
    const editor = this.field()?.nativeElement;
    if (
      !editor ||
      (this.binding?.editor === editor && this.binding.golem === golem && this.binding.key === key)
    )
      return;
    untracked(() => {
      this.leaveDictation();
      this.clearDraft(false);
      this.binding = { editor, golem, key };
      if (golem !== null) {
        const saved = this.drafts.read(golem);
        if (!saved) return;
        restoreDraft(editor, saved.pieces, (piece) => this.chipBotOf(piece));
        settleDraft(editor);
        this.draftMessage.set(draftText(editor));
        editor.toggleAttribute('data-empty', draftEmpty(editor));
        this.mountFaces();
        this.attachments.set(saved.attachments);
        for (const file of saved.attachments)
          this.attachmentIds = Math.max(this.attachmentIds, file.id);
        if (editor === document.activeElement) placeDraftCaret(editor, draftView(editor).length);
        return;
      }
      if (!key) return;
      try {
        const text = localStorage.getItem(key);
        if (text) this.restoreText(text, false);
      } catch {
        /* Storage is optional. */
      }
    });
  }

  // What was said belongs to the draft it was said in, which gets it when it is open again. A reply
  // that is not kept gets nothing: the next one is to someone else.
  private leaveDictation(): void {
    if (!this.binding) return;
    const left = this.binding.golem ?? this.binding.key ?? '';
    if (!left) this.voice.takeWords(left);
    if (this.voice.draft() !== left) return;
    if (!left) this.voice.cancel();
    else if (this.voice.phase() !== 'idle') void this.voice.finish();
  }

  cancelReply(): void {
    if (this.hosted()) {
      this.replyCancelled.emit();
      return;
    }
    this.facade.replyTo(null);
  }

  async onPaste(event: ClipboardEvent): Promise<void> {
    event.preventDefault();
    const files = transferFiles(event.clipboardData);
    if (files.length > 0) {
      await this.attachAll(files);
      return;
    }
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (text.length > 0) {
      this.insertPlain(text);
    }
  }

  private onCopy(event: ClipboardEvent, cut: boolean): void {
    const editor = this.field()?.nativeElement;
    const selection = editor?.ownerDocument.getSelection() ?? null;
    if (editor === undefined || selection === null || selection.rangeCount === 0) {
      return;
    }
    const range = selection.getRangeAt(0);
    if (
      event.clipboardData === null ||
      selection.isCollapsed ||
      !editor.contains(range.startContainer) ||
      !editor.contains(range.endContainer)
    ) {
      return;
    }
    const grown = cut && overWholeChips(editor, range);
    if (grown) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
    const text = selection.toString();
    if (!grown && !text.includes(caretHolder)) {
      return;
    }
    event.preventDefault();
    event.clipboardData.setData('text/plain', withoutHolders(text));
    if (cut) {
      range.deleteContents();
      this.leaveVisual();
      this.afterEdit();
    }
  }

  onDragOver(event: DragEvent): void {
    if (event.dataTransfer?.types.includes('Files') === true) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    }
  }

  async onDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    const files = transferFiles(event.dataTransfer);
    if (files.length > 0) {
      await this.attachAll(files);
      return;
    }
    const text = event.dataTransfer?.getData('text/plain') ?? '';
    if (text.length > 0) {
      this.insertPlain(text);
    }
  }

  private insertPlain(text: string): void {
    this.bindDraft();
    const editor = this.field()?.nativeElement;
    if (editor === undefined) {
      return;
    }
    this.leaveVisual();
    const room = messageMaxLength - draftLength(editor) + selectedDraftLength(editor);
    if (room > 0) {
      this.beforeTyping(editor);
    }
    if (room <= 0 || !insertText(editor, text.slice(0, room))) {
      return;
    }
    this.afterEdit();
  }

  // Words come while the owner types, or works elsewhere: they go where the dictation started, and
  // leave the focus, the selection and an unfinished input method composition alone.
  private takeSpoken(): void {
    const editor = this.field()?.nativeElement;
    if (editor === undefined || this.composing()) {
      return;
    }
    const words = this.voice.takeWords(this.draftId());
    if (words.length === 0) {
      return;
    }
    untracked(() => {
      const selection = document.getSelection();
      // Settling the draft moves a caret left in it, and a browser moves the focus with the caret.
      if (editor !== document.activeElement && editor.contains(selection?.anchorNode ?? null)) {
        selection?.removeAllRanges();
      }
      this.leaveVisual();
      this.beforeTyping(editor);
      const atEnd = editor.scrollTop + editor.clientHeight >= editor.scrollHeight - 1;
      const room = Math.max(0, messageMaxLength - draftLength(editor));
      this.spokenAt = insertWords(editor, this.spokenAt, words, room);
      this.afterEdit();
      if (atEnd) editor.scrollTop = editor.scrollHeight;
    });
  }

  protected startCall(): void {
    // The second tap of a double tap on Send lands here, on the button that took its place.
    if (performance.now() - this.clearedAt > 500) this.voice.callRequested.next(this.channelCall());
  }

  choosePhoto(): void {
    this.photoMenuOpen.update((open) => !open);
  }

  pickPhoto(): void {
    this.photoMenuOpen.set(false);
    this.photoButton()?.nativeElement.focus();
    this.library()?.nativeElement.click();
  }

  takePhoto(): void {
    this.photoMenuOpen.set(false);
    this.photoButton()?.nativeElement.focus();
    this.camera()?.nativeElement.click();
  }

  pickFile(): void {
    this.photoMenuOpen.set(false);
    this.photoButton()?.nativeElement.focus();
    this.files()?.nativeElement.click();
  }

  async onFile(event: Event): Promise<void> {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) {
      return;
    }
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length === 0) {
      return;
    }
    await this.attachAll(files, 'file');
    this.field()?.nativeElement.focus();
  }

  closePhotoMenu(): void {
    if (this.photoMenuOpen()) {
      this.photoMenuOpen.set(false);
      this.photoButton()?.nativeElement.focus();
    }
  }

  stopClicked(): void {
    if (this.stoppingTurn() !== null) {
      return;
    }
    const turns = this.availableTurns();
    const only = turns.length === 1 ? turns[0] : undefined;
    if (only !== undefined) {
      this.confirmingStop.set(only);
      return;
    }
    if (turns.length === 0) {
      return;
    }
    this.stopMenuOpen.update((open) => !open);
    if (this.stopMenuOpen()) {
      afterNextRender(
        () => this.stopMenu()?.nativeElement.querySelector<HTMLButtonElement>('button')?.focus(),
        { injector: this.injector },
      );
    } else {
      this.stopButton()?.nativeElement.focus();
    }
  }

  stopTurnClicked(turn: BotTurn): void {
    if (this.stoppingTurn() === turn.id) {
      return;
    }
    this.closeStopMenu();
    this.confirmingStop.set(turn);
  }

  confirmStop(): void {
    const turn = this.confirmingStop();
    this.confirmingStop.set(null);
    if (
      turn === null ||
      this.stoppingTurn() !== null ||
      !this.availableTurns().some((running) => running.id === turn.id)
    ) {
      return;
    }
    this.facade.stopTurn(turn.id);
    afterNextRender(() => this.field()?.nativeElement.focus({ preventScroll: true }), {
      injector: this.injector,
    });
  }

  cancelStop(): void {
    this.confirmingStop.set(null);
  }

  closeStopMenu(): void {
    if (!this.stopMenuOpen()) {
      return;
    }
    this.stopMenuOpen.set(false);
    this.stopButton()?.nativeElement.focus();
  }

  turnKind(kind: BotTurn['kind']): string {
    switch (kind) {
      case 'chat':
        return 'Chat';
      case 'resume':
        return translate('Resumed');
      case 'routine':
        return translate('Routine');
      case 'ask':
        return translate('Ask');
      case 'tag':
        return translate('Tagged');
      default:
        return translate('Working');
    }
  }

  onOutsidePointer(event: PointerEvent): void {
    const box = this.photoBox()?.nativeElement;
    if (
      this.photoMenuOpen() &&
      !(event.target instanceof Node && box !== undefined && box.contains(event.target))
    ) {
      this.photoMenuOpen.set(false);
    }
    const stop = this.stopBox()?.nativeElement;
    if (
      this.stopMenuOpen() &&
      !(event.target instanceof Node && stop !== undefined && stop.contains(event.target))
    ) {
      this.stopMenuOpen.set(false);
    }
  }

  onPhotoFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget;
    const box = event.currentTarget;
    if (!(box instanceof HTMLElement) || !(next instanceof Node) || !box.contains(next)) {
      this.photoMenuOpen.set(false);
    }
  }

  async onPhoto(event: Event): Promise<void> {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) {
      return;
    }
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length === 0) {
      return;
    }
    const pictures = files.filter((file) => file.type.startsWith('image/'));
    if (pictures.length === 0) {
      this.imageError.set(translate('Choose a picture to send.'));
      return;
    }
    await this.attachAll(pictures);
    this.field()?.nativeElement.focus();
  }

  addRegion(file: File) {
    void this.attachAll([file]);
    this.field()?.nativeElement.focus();
  }
  private async attachAll(files: readonly File[], as?: 'file'): Promise<void> {
    this.bindDraft();
    this.imageError.set(null);
    const epoch = this.draftEpoch;
    for (const file of files) {
      if (epoch !== this.draftEpoch) return;
      await (as !== 'file' && file.type.startsWith('image/')
        ? this.attachPhoto(file)
        : this.attachFile(file));
    }
  }

  private async attachFile(file: File): Promise<void> {
    const epoch = this.draftEpoch;
    const early =
      file.size > ownerFileMaxBytes ? null : attachmentRefusal(this.attachments(), file.size);
    if (early !== null) {
      this.imageError.set(early);
      return;
    }
    this.fileReads.update((count) => count + 1);
    try {
      const read = await readOwnerFile(file);
      if (epoch !== this.draftEpoch) {
        return;
      }
      if (!read.ok) {
        this.imageError.set(
          read.reason === 'empty'
            ? translate('That file is empty.')
            : translate('That file is too large to send. Files go up to {0}.', attachmentMaxLabel),
        );
        return;
      }
      this.add({ kind: 'file', ...read.file, preview: null });
    } catch {
      if (epoch === this.draftEpoch) {
        this.imageError.set(translate('That file could not be read.'));
      }
    } finally {
      if (epoch === this.draftEpoch) this.fileReads.update((count) => Math.max(0, count - 1));
    }
  }

  private async attachPhoto(file: File): Promise<void> {
    const epoch = this.draftEpoch;
    if (file.size > maxPhotoBytes) {
      this.imageError.set(translate('That image is too large to send.'));
      return;
    }
    const full = attachmentRefusal(this.attachments(), 0);
    if (full !== null) {
      this.imageError.set(full);
      return;
    }
    this.imageReads.update((count) => count + 1);
    try {
      const image = await readPastedImage(file);
      if (epoch !== this.draftEpoch) {
        return;
      }
      if (image === null) {
        this.imageError.set(translate('That image is too large to send.'));
        return;
      }
      this.add({
        kind: 'image',
        name: photoName(file.name),
        mimeType: 'image/png',
        dataBase64: image.base64,
        size: photoBytes(image.base64),
        preview: image.preview,
      });
    } catch {
      if (epoch === this.draftEpoch) {
        this.imageError.set(translate('That image could not be read.'));
      }
    } finally {
      if (epoch === this.draftEpoch) this.imageReads.update((count) => Math.max(0, count - 1));
    }
  }

  private add(item: Omit<ComposerAttachment, 'id'>): void {
    const refusal = attachmentRefusal(this.attachments(), item.size);
    if (refusal !== null) {
      this.imageError.set(refusal);
      return;
    }
    this.attachments.update((list) => [...list, { ...item, id: ++this.attachmentIds }]);
    this.saveDraft();
  }

  removeAttachment(id: number): void {
    this.attachments.update((list) => list.filter((item) => item.id !== id));
    this.saveDraft();
    this.imageError.set(null);
  }

  onComposeStart(): void {
    this.bindDraft();
    this.composing.set(true);
    const editor = this.field()?.nativeElement;
    this.composeStep = editor !== undefined && this.commanding() ? this.snapshot(editor) : null;
  }

  onComposeEnd(): void {
    this.composing.set(false);
    const editor = this.field()?.nativeElement;
    const step = this.composeStep;
    this.composeStep = null;
    this.leaveVisual();
    if (editor !== undefined && step !== null) {
      this.restore(editor, step);
      return;
    }
    this.afterEdit();
  }

  private prepared?: { botId: string; at: number };

  private prepareDraft(): void {
    const botId = this.facade.selectedBotId();
    if (!botId || this.hosted() || this.offline() || this.working() || this.locked()) return;
    const at = performance.now();
    if (this.prepared?.botId === botId && at - this.prepared.at < 20_000) return;
    this.prepared = { botId, at };
    this.sessions.prepareDraft();
  }

  onInput(): void {
    this.leaveVisual();
    this.afterEdit();
    if (this.draftMessage()) this.prepareDraft();
  }

  onCaret(event: Event): void {
    if (event.type === 'focus') {
      this.bindDraft();
      this.prepareDraft();
    }
    if (event instanceof KeyboardEvent && !caretKeys.has(event.key)) {
      return;
    }
    this.readTag();
  }

  closeTags(): void {
    this.tagQuery.set(null);
  }

  pickTag(choice: TagChoice | undefined): void {
    const typed = this.tagQuery();
    const editor = this.field()?.nativeElement;
    if (choice === undefined || typed === null || editor === undefined) {
      return;
    }
    const end = typed.start + 1 + typed.query.length;
    const placed =
      choice.kind === 'golem'
        ? chipOver(editor, typed.start, end, choice.bot) !== null
        : textOver(editor, typed.start, end, choice.tag);
    if (!placed) {
      return;
    }
    this.tagQuery.set(null);
    this.afterEdit();
    editor.focus();
  }

  private onTagKey(event: KeyboardEvent): boolean {
    const choices = this.tagChoices();
    if (choices.length === 0 || event.isComposing) {
      return false;
    }
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step !== 0) {
      this.activeTag.set((this.activeChoice() + step + choices.length) % choices.length);
    } else if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
      this.pickTag(choices[this.activeChoice()] ?? choices[0]);
    } else if (event.key === 'Escape') {
      this.tagQuery.set(null);
    } else {
      return false;
    }
    event.preventDefault();
    return true;
  }

  onBeforeInput(event: InputEvent): void {
    this.bindDraft();
    const editor = this.field()?.nativeElement;
    if (editor === undefined || event.isComposing) {
      return;
    }
    const type = event.inputType;
    if (
      this.commanding() &&
      (type.startsWith('insert') || type.startsWith('delete') || type.startsWith('history')) &&
      type !== 'deleteByCut'
    ) {
      event.preventDefault();
      return;
    }
    if (type.startsWith('format')) {
      event.preventDefault();
      return;
    }
    if (type.startsWith('insert') || type.startsWith('delete')) {
      this.beforeTyping(editor);
    }
    if (type === 'insertFromPaste' || type === 'insertFromDrop' || type === 'insertFromYank') {
      event.preventDefault();
      return;
    }
    if (
      type === 'deleteContentBackward' ||
      type === 'deleteContentForward' ||
      type === 'deleteWordBackward' ||
      type === 'deleteWordForward'
    ) {
      const chip = chipBeside(editor, type.includes('Forward'));
      if (chip !== null) {
        event.preventDefault();
        removeChip(editor, chip);
        this.afterEdit();
      }
      return;
    }
    if (type !== 'insertText' && type !== 'insertLineBreak' && type !== 'insertParagraph') {
      return;
    }
    const added = type === 'insertText' ? (event.data?.length ?? 0) : 1;
    if (draftLength(editor) - selectedDraftLength(editor) + added > messageMaxLength) {
      event.preventDefault();
    }
  }

  onKey(event: KeyboardEvent): void {
    if (this.onTagKey(event) || this.onVimKey(event)) {
      return;
    }
    if (event.key === 'Escape' && this.replyingTo() !== null) {
      event.preventDefault();
      this.cancelReply();
      return;
    }
    if (event.key === 'Enter') {
      if (this.preferences.sends(event)) {
        this.send(event);
        return;
      }
      if (event.isComposing) {
        return;
      }
      event.preventDefault();
      const editor = this.field()?.nativeElement;
      if (
        editor !== undefined &&
        draftLength(editor) - selectedDraftLength(editor) < messageMaxLength
      ) {
        this.beforeTyping(editor);
        if (insertText(editor, '\n')) {
          this.afterEdit();
        }
      }
      return;
    }
    this.onArrow(event);
    if ((event.metaKey || event.ctrlKey) && 'biu'.includes(event.key.toLowerCase())) {
      event.preventDefault();
    }
  }

  private onArrow(event: KeyboardEvent): void {
    const editor = this.field()?.nativeElement;
    if (
      editor === undefined ||
      (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.isComposing
    ) {
      return;
    }
    const rightToLeft = getComputedStyle(editor).direction === 'rtl';
    const forward = (event.key === 'ArrowRight') !== rightToLeft;
    if (stepOverChip(editor, forward, event.shiftKey)) {
      event.preventDefault();
      this.readTag();
    }
  }

  toggleVimMode(): void {
    const editor = this.field()?.nativeElement;
    if (editor === undefined || this.vimMode() === null) {
      return;
    }
    caretIntoDraft(editor);
    if (flattenDraft(editor, (piece) => this.chipBotOf(piece))) {
      this.afterEdit();
    }
    const key = this.vim().mode === 'normal' ? 'i' : 'Escape';
    this.clearPending();
    this.feed(editor, { key, ctrl: false });
    editor.focus({ preventScroll: true });
  }

  private onVimKey(event: KeyboardEvent): boolean {
    const editor = this.field()?.nativeElement;
    if (
      editor === undefined ||
      this.vimMode() === null ||
      event.isComposing ||
      event.metaKey ||
      event.altKey ||
      (event.key === 'Enter' && this.vim().pending === '')
    ) {
      return false;
    }
    if (
      this.vim().mode === 'insert' &&
      event.key !== 'Escape' &&
      !(event.ctrlKey && event.key === '[')
    ) {
      return false;
    }
    if (flattenDraft(editor, (piece) => this.chipBotOf(piece))) {
      this.afterEdit();
    }
    const { mode, pending } = this.vim();
    if (mode === 'normal' && event.key === '.' && !event.ctrlKey && /^\d*$/u.test(pending)) {
      event.preventDefault();
      this.repeatChange(editor);
      return true;
    }
    if (!this.feed(editor, { key: event.key, ctrl: event.ctrlKey })) {
      return false;
    }
    event.preventDefault();
    return true;
  }

  private feed(editor: HTMLElement, key: VimKey): boolean {
    const text = draftView(editor);
    const result = vimKey(
      this.vim(),
      { text, caret: this.vimCaret(editor, text) },
      key,
      this.register,
      this.lastFind,
    );
    if (result === null) {
      return false;
    }
    const startsInsert = this.recordChange(editor, key, result);
    this.applyVim(editor, result);
    if (startsInsert !== null) {
      this.changeInsert = {
        keys: startsInsert,
        start: draftCaret(editor) ?? 0,
        before: draftView(editor),
      };
    }
    return true;
  }

  private recordChange(editor: HTMLElement, key: VimKey, result: VimEffect): VimKey[] | null {
    const from = this.vim().mode;
    if (this.replaying || vimModifiers.has(key.key)) {
      return null;
    }
    if (from === 'insert') {
      const stay = this.changeInsert;
      if (stay !== null && result.state.mode !== 'insert') {
        this.lastChange = { keys: stay.keys, typed: this.typedSince(editor, stay) };
        this.changeInsert = null;
      }
      return null;
    }
    if (from !== 'normal') {
      this.commandKeys = [];
      return null;
    }
    this.commandKeys.push(key);
    if (result.state.mode === 'normal' && result.state.pending !== '') {
      return null;
    }
    const keys = this.commandKeys;
    this.commandKeys = [];
    if (result.state.mode === 'insert') {
      return keys;
    }
    if (result.changes.length > 0 || result.transform !== null) {
      this.lastChange = { keys, typed: null };
    }
    return null;
  }

  private typedSince(
    editor: HTMLElement,
    stay: { readonly start: number; readonly before: string },
  ): string | null {
    const after = draftView(editor);
    const end = draftCaret(editor) ?? after.length;
    const { start, before } = stay;
    const typedOnly =
      end >= start &&
      after === before.slice(0, start) + after.slice(start, end) + before.slice(start);
    return typedOnly && end > start ? draftSlice(editor, start, end) : null;
  }

  private clearPending(): void {
    this.vim.set({ ...this.vim(), pending: '' });
    this.commandKeys = [];
  }

  private repeatChange(editor: HTMLElement): void {
    this.clearPending();
    const change = this.lastChange;
    if (change === null) {
      return;
    }
    this.replaying = true;
    try {
      for (const key of change.keys) {
        this.feed(editor, key);
      }
      if (this.vim().mode === 'insert') {
        if (change.typed !== null) {
          this.insertPlain(change.typed);
        }
        this.feed(editor, { key: 'Escape', ctrl: false });
      }
    } finally {
      this.replaying = false;
    }
  }

  private applyVim(editor: HTMLElement, result: VimEffect): void {
    if (result.find !== null) {
      this.lastFind = result.find;
    }
    if (result.yank !== null) {
      this.register = {
        text: draftSlice(editor, result.yank.start, result.yank.end),
        linewise: result.yank.linewise,
      };
    }
    if (result.history !== null) {
      this.stepHistory(editor, result.history);
      this.vim.set(result.state);
      this.drawCursor();
      return;
    }
    const edits = result.changes.length > 0 || result.transform !== null;
    const entersInsert = result.state.mode === 'insert' && this.vim().mode !== 'insert';
    if (edits || entersInsert) {
      this.remember(editor, edits);
    }
    this.insertStepTaken = result.state.mode === 'insert';
    this.vim.set(result.state);
    let caret = result.caret;
    for (const { start, end, insert } of [...result.changes].reverse()) {
      const room = messageMaxLength - draftLength(editor) + draftSlice(editor, start, end).length;
      const kept = insert.slice(0, Math.max(0, room));
      replaceDraft(editor, start, end, kept);
      if (caret > start) {
        caret = Math.max(start, caret - (insert.length - kept.length));
      }
    }
    const transform = result.transform;
    if (transform !== null) {
      transformDraft(editor, transform.start, transform.end, (char) =>
        transformCharacter(transform, char),
      );
    }
    if (edits) {
      this.afterEdit();
    }
    if (result.selection === null) {
      placeDraftCaret(editor, caret);
    } else {
      this.visualHead = caret;
      selectDraft(
        editor,
        result.selection.start,
        result.selection.end,
        caret < result.state.anchor,
      );
    }
    if (result.state.mode !== 'insert') {
      this.tagQuery.set(null);
    }
    this.drawCursor();
  }

  private leaveVisual(): void {
    const mode = this.vim().mode;
    if (mode === 'visual' || mode === 'visual-line') {
      this.vim.set({ mode: 'normal', pending: '', anchor: 0 });
    }
  }

  private vimCaret(editor: HTMLElement, text: string): number {
    const mode = this.vim().mode;
    if (mode === 'visual' || mode === 'visual-line') {
      return Math.min(this.visualHead, text.length);
    }
    return draftCaret(editor) ?? text.length;
  }

  private commanding(): boolean {
    const mode = this.vimMode();
    return mode === 'normal' || mode === 'visual' || mode === 'visual-line';
  }

  private drawCursor(): void {
    const editor = this.field()?.nativeElement;
    if (editor === undefined) {
      return;
    }
    const registry = cursorHighlights();
    const focused = editor.ownerDocument.activeElement === editor;
    const range =
      registry !== null && focused && this.vimMode() === 'normal' ? cursorRange(editor) : null;
    if (range === null) {
      registry?.delete(cursorHighlight);
    } else {
      registry?.set(cursorHighlight, new Highlight(range));
    }
    editor.toggleAttribute('data-vim-block', range !== null);
  }

  private beforeTyping(editor: HTMLElement): void {
    if (this.vimMode() !== 'insert') {
      return;
    }
    this.redoSteps = [];
    if (!this.insertStepTaken) {
      this.remember(editor, true);
      this.insertStepTaken = true;
    }
  }

  private snapshot(editor: HTMLElement): DraftStep {
    return { pieces: draftPieces(editor), caret: draftCaret(editor) ?? 0 };
  }

  private remember(editor: HTMLElement, edits: boolean): void {
    const step = this.snapshot(editor);
    const last = this.undoSteps.at(-1);
    if (edits) {
      this.redoSteps = [];
    }
    if (last !== undefined && samePieces(last, step)) {
      return;
    }
    this.undoSteps = [...this.undoSteps, step].slice(-maxUndoSteps);
  }

  private stepHistory(editor: HTMLElement, step: 'undo' | 'redo'): void {
    const current = this.snapshot(editor);
    if (step === 'undo') {
      while (this.undoSteps.length > 0 && samePieces(this.undoSteps.at(-1) as DraftStep, current)) {
        this.undoSteps = this.undoSteps.slice(0, -1);
      }
      const previous = this.undoSteps.at(-1);
      if (previous === undefined) {
        return;
      }
      this.undoSteps = this.undoSteps.slice(0, -1);
      this.redoSteps = [...this.redoSteps, current];
      this.restore(editor, previous);
      return;
    }
    const next = this.redoSteps.at(-1);
    if (next === undefined) {
      return;
    }
    this.redoSteps = this.redoSteps.slice(0, -1);
    this.undoSteps = [...this.undoSteps, current];
    this.restore(editor, next);
  }

  private chipBotOf(piece: { readonly id: string; readonly name: string }): ChipBot {
    const bot = this.facade.bots().find((entry) => entry.id === piece.id);
    return bot ?? { id: piece.id, name: piece.name, appearance: null };
  }

  private restore(editor: HTMLElement, step: DraftStep): void {
    restoreDraft(editor, step.pieces, (piece) => this.chipBotOf(piece));
    this.afterEdit();
    placeDraftCaret(editor, step.caret);
    this.drawCursor();
  }

  private resetVim(): void {
    this.vim.set(vimStart);
    this.undoSteps = [];
    this.redoSteps = [];
    this.insertStepTaken = false;
    this.composeStep = null;
    this.visualHead = 0;
    this.commandKeys = [];
    this.changeInsert = null;
  }

  sendFromTouch(event: TouchEvent): void {
    const button = event.currentTarget;
    const touch = event.changedTouches[0];
    if (!(button instanceof HTMLElement) || touch === undefined) {
      return;
    }
    const box = button.getBoundingClientRect();
    if (
      touch.clientX < box.left ||
      touch.clientX > box.right ||
      touch.clientY < box.top ||
      touch.clientY > box.bottom
    ) {
      return;
    }
    this.send(event);
  }

  protected addToCall(): void {
    const target = this.shareTarget();
    if (
      !target ||
      this.reading() ||
      !this.hasShare() ||
      this.binding?.golem !== this.golemKey() ||
      this.binding?.key !== this.draftKey()
    )
      return;
    const text = this.draftMessage().trim();
    if (text.length > messageMaxLength - 500) {
      this.imageError.set(
        translate('Shorten the message to leave room for your spoken instructions.'),
      );
      return;
    }
    const attachments = ownerFilesOf(this.attachments());
    this.line.pending.set({
      workerId: target.workerId,
      text,
      attachments,
      label: [text, ...attachments.map((file) => file.name)]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 120),
    });
    this.clearDraft();
  }

  /**
   * Where a message goes, read when it is sent. One that waits for its last words stays a draft if
   * this changed meanwhile: the page may show another channel, session or board by then.
   */
  private destination(): readonly unknown[] {
    return [this.draftEpoch, this.sessions.target(), this.sessions.filter(), this.scope()];
  }

  send(event: Event): void {
    event.preventDefault();
    if (
      this.locked() ||
      this.reading() ||
      this.binding?.golem !== this.golemKey() ||
      this.binding?.key !== this.draftKey()
    ) {
      return;
    }
    const draft = this.draftId();
    if (this.voice.draft() === draft && this.voice.phase() !== 'idle') {
      const ending = this.voice.finish();
      this.meant = this.destination();
      if (ending === this.ending) return;
      this.ending = ending;
      void ending.then((written) => {
        if (ending !== this.ending) return;
        this.ending = null;
        const now = this.destination();
        if (written && this.meant.every((part, index) => part === now[index])) this.send(event);
      });
      return;
    }
    this.composing.set(false);
    this.takeSpoken();
    const editor = this.field()?.nativeElement;
    const content = (editor === undefined ? '' : draftText(editor))
      .trim()
      .slice(0, messageMaxLength);
    const waiting = this.attachments();
    if (content.length === 0 && waiting.length === 0) {
      return;
    }
    const alone = waiting.every((item) => item.kind === 'image')
      ? translate('Image')
      : translate('File');
    const text = content.length > 0 ? content : alone;
    const files = ownerFilesOf(waiting);
    const host = this.sender();
    if (host !== null) {
      const epoch = this.draftEpoch;
      host({ text, attachments: files }, () => {
        if (this.draftEpoch === epoch) this.clearDraft();
      });
      return;
    }
    const quick = /^\/btw(?:\s|$)/iu.test(text.trimStart());
    const target = this.sessions.target() ?? (quick ? this.sessions.filter() : null) ?? undefined;
    const [only] = waiting;
    const photo = waiting.length === 1 && only?.kind === 'image' ? only.dataBase64 : undefined;
    if (
      this.facade.send(
        text,
        photo,
        this.replyingTo() !== null,
        target,
        photo === undefined && files.length > 0 ? files : undefined,
      ) === false
    ) {
      return;
    }
    this.sessions.takeTarget();
    if (quick) this.sessions.clearFilter();
    this.prepared = undefined;
    this.clearDraft();
  }

  private readTag(): void {
    const editor = this.field()?.nativeElement;
    if (editor === undefined) {
      return;
    }
    const typed = typedTag(editor);
    if (typed !== null) {
      this.tags.ensure();
    }
    const previous = this.tagQuery();
    if (
      typed === null ||
      previous === null ||
      typed.start !== previous.start ||
      typed.query !== previous.query
    ) {
      this.activeTag.set(0);
    }
    this.tagQuery.set(typed);
  }

  private convertTypedTag(): boolean {
    const editor = this.field()?.nativeElement;
    const typed = this.tagQuery();
    if (editor === undefined || typed === null || this.composing()) {
      return false;
    }
    const bots = this.facade.bots();
    const name = nameAtEnd(
      typed.view,
      typed.start,
      bots.map((bot) => bot.name),
    );
    const names = bots.map((bot) => bot.name);
    if (name === null || couldGrow(typed.view, typed.start, names)) {
      return false;
    }
    const bot = bots.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
    if (bot === undefined) {
      return false;
    }
    const endsAtCaret = typed.query.trimEnd().toLowerCase() === name.toLowerCase();
    return chipOver(editor, typed.start, typed.start + 1 + name.length, bot, endsAtCaret) !== null;
  }

  private afterEdit(): void {
    const editor = this.field()?.nativeElement;
    if (editor === undefined) {
      return;
    }
    this.readTag();
    if (this.convertTypedTag()) {
      this.readTag();
    }
    if (!this.composing()) {
      settleDraft(editor, this.spokenAt);
    }
    this.draftMessage.set(draftText(editor));
    this.saveDraft();
    const empty = draftEmpty(editor);
    editor.toggleAttribute('data-empty', empty);
    if (empty) this.manualHeight.set(null);
    this.mountFaces();
  }

  restoreText(text: string, focus = true): void {
    this.bindDraft();
    const editor = this.field()?.nativeElement;
    if (!editor) return;
    editor.append(document.createTextNode((draftEmpty(editor) ? '' : '\n') + text));
    this.afterEdit();
    if (focus) this.focusDraft();
  }

  focusDraft(): void {
    const editor = this.field()?.nativeElement;
    if (!editor) return;
    editor.focus({ preventScroll: true });
    placeDraftCaret(editor, draftLength(editor));
  }
  private saveDraft(): void {
    if (!this.binding) return;
    const { editor, golem, key } = this.binding;
    if (golem !== null) {
      this.drafts.save(golem, {
        pieces: draftPieces(editor),
        attachments: this.attachments(),
      });
      return;
    }
    if (!key) return;
    try {
      const text = this.draftMessage();
      if (text) localStorage.setItem(key, text);
      else localStorage.removeItem(key);
    } catch {
      /* The current edit still works without persistent storage. */
    }
  }
  private clearDraft(sent = true): void {
    this.manualHeight.set(null);
    const editor = this.field()?.nativeElement;
    if (editor !== undefined) {
      editor.replaceChildren();
      editor.setAttribute('data-empty', '');
      const focused = editor.ownerDocument.activeElement;
      if (sent && (focused === null || focused === document.body || this.host.contains(focused)))
        editor.focus();
    }
    this.dropFaces();
    this.resetVim();
    this.tagQuery.set(null);
    this.draftMessage.set('');
    this.composing.set(false);
    this.spokenAt = null;
    this.photoMenuOpen.set(false);
    this.fileReads.set(0);
    this.imageReads.set(0);
    this.activeTag.set(0);
    this.draftEpoch += 1;
    this.attachments.set([]);
    this.imageError.set(null);
    if (sent) {
      this.clearedAt = performance.now();
      this.saveDraft();
    }
  }

  private mountFaces(): void {
    const editor = this.field()?.nativeElement;
    if (editor === undefined) {
      return;
    }
    for (const [chip, face] of this.faces) {
      if (!editor.contains(chip)) {
        face.destroy();
        this.faces.delete(chip);
      }
    }
    for (const chip of editor.querySelectorAll<HTMLElement>('.golem-tag')) {
      if (!isChip(chip) || this.faces.has(chip)) {
        continue;
      }
      const host = chip.querySelector<HTMLElement>('fauve-bot-avatar');
      if (host === null) {
        continue;
      }
      const stored = this.facade.bots().find((bot) => bot.id === chipBot(chip));
      const bot: ChipBot = stored ?? {
        id: chipBot(chip) || chipName(chip),
        name: chipName(chip),
        appearance: null,
      };
      const face = createComponent(BotAvatar, {
        environmentInjector: this.injector,
        hostElement: host,
      });
      face.setInput('botId', bot.id);
      face.setInput('appearance', bot.appearance);
      face.changeDetectorRef.detectChanges();
      this.faces.set(chip, face);
    }
  }

  private dropFaces(): void {
    for (const face of this.faces.values()) {
      face.destroy();
    }
    this.faces.clear();
  }
}

function samePieces(a: DraftStep, b: DraftStep): boolean {
  return JSON.stringify(a.pieces) === JSON.stringify(b.pieces);
}

function cursorHighlights(): HighlightRegistry | null {
  return typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight === 'function'
    ? CSS.highlights
    : null;
}
