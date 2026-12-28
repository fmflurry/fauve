import { translate } from '@/core/i18n';
import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import type { CompanionResult } from '@fauve/shared';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { attachmentAudioType } from '@/modules/bots/core/rules/attachment-audio';
import { shortWhen } from '@/modules/bots/core/rules/short-when';
import { AttachmentViewer } from '@/modules/bots/presentation/attachment-viewer/attachment-viewer.component';
import {
  InterfacesPipe,
  ListedAttachmentsPipe,
} from '@/modules/bots/presentation/chat-page/interfaces.pipe';
import { MarkdownPipe } from '@/modules/bots/presentation/chat-page/markdown.pipe';
import { GolemPortrait } from '@/modules/bots/presentation/golem-portrait/golem-portrait.component';
import { AttachmentShelf } from '@/modules/bots/presentation/message-attachments/attachment-shelf';
import { MessageAttachments } from '@/modules/bots/presentation/message-attachments/message-attachments.component';
import { MessageInterface } from '@/modules/bots/presentation/message-interface/message-interface.component';
import { handleRichClick } from '@/modules/bots/presentation/rich-click';
import { routinePreview } from './routine-preview';
import { RoutineReader } from './routine-reader.component';

@Component({
  selector: 'fauve-routine-card',
  imports: [
    AttachmentViewer,
    GolemPortrait,
    InterfacesPipe,
    ListedAttachmentsPipe,
    MarkdownPipe,
    MessageAttachments,
    MessageInterface,
    NgTemplateOutlet,
    RoutineReader,
  ],
  templateUrl: './routine-card.component.html',
  styleUrl: './routine-card.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RoutineCard {
  protected readonly tr = translate;

  readonly result = input.required<CompanionResult>();
  readonly count = input.required<number>();
  readonly consulted = input(false);
  readonly hasHistory = input(false);
  readonly saving = input(false);
  readonly failed = input(false);
  readonly reply = output<void>();
  readonly markRead = output<void>();
  readonly leaveHistory = output<void>();
  readonly browse = output<void>();
  readonly expanded = model(false);
  readonly folded = model.required<boolean>();
  protected readonly fullScreen = signal(false);

  private readonly injector = inject(Injector);
  private readonly bots = inject(BotsFacade);
  private readonly face = inject(CompanionFacade).face;
  protected readonly replyLabel = computed(() => {
    const mascot = this.face();
    return mascot ? translate('Reply to {0}', mascot.name) : translate('Reply');
  });
  protected readonly look = computed(
    () => this.bots.bots().find((bot) => bot.id === this.result().botId)?.appearance ?? null,
  );
  protected readonly when = computed(() => shortWhen(this.result().finishedAt));
  protected readonly follow = handleRichClick;
  protected readonly preview = computed(() => routinePreview(this.result().output));
  private readonly attachments = computed(() => this.result().attachments);
  protected readonly audio = computed(() =>
    this.attachments().find((file) => attachmentAudioType(file) !== null),
  );
  protected readonly more = computed(() =>
    this.attachments().filter((file) => file !== this.audio()),
  );
  protected readonly files = new AttachmentShelf(this.attachments);

  private image(name: string) {
    const base = name.split('/').pop();
    return this.attachments().find(
      (file) => file.kind === 'image' && (file.name === name || file.name === base),
    );
  }

  protected readonly imageSrc = (name: string): string | null => {
    const file = this.image(name);
    return file ? this.files.attachmentSrc(file) : null;
  };

  protected readonly openImage = (name: string): void => {
    const file = this.image(name);
    if (file) this.files.openAttachment(file);
  };

  protected send(text: string): void {
    this.bots.send(text, undefined, false, undefined, undefined, undefined, this.result().botId);
  }

  constructor() {
    effect(() => {
      if (this.folded()) return;
      const audio = this.audio();
      const files = this.expanded()
        ? this.attachments()
        : this.attachments().filter(
            (file) => file === audio || (this.fullScreen() && file.kind === 'image'),
          );
      untracked(() => this.files.load(files));
    });
  }

  protected toggle(card: HTMLElement, focus: HTMLButtonElement): void {
    if (this.consulted()) return this.leaveHistory.emit();
    // Keep the player mounted so the listener can resume at the same position.
    if (!this.folded()) {
      for (const media of card.querySelectorAll<HTMLMediaElement>('audio, video')) media.pause();
    }
    this.folded.update((folded) => !folded);
    afterNextRender(() => focus.focus({ preventScroll: true }), { injector: this.injector });
  }
}
