import { translate } from '@/core/i18n';
import { NgComponentOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  signal,
  type Type,
} from '@angular/core';
import type { SafeResourceUrl } from '@angular/platform-browser';
import type { MessageAttachment } from '@fauve/shared';
import type { ImageSize } from '@/core/preferences';
import type { CopyOutcome } from '@/modules/bots/core/rules/attachment-copy';
import type { ShownImageSize } from '@/modules/bots/core/rules/image-size';
import { attachmentAudioType } from '@/modules/bots/core/rules/attachment-audio';
import { attachmentVideoType } from '@/modules/bots/core/rules/attachment-video';
import { ChatImage } from '@/modules/bots/presentation/chat-image/chat-image.component';
import type { AttachmentOpener } from './attachment-opener';

export type AttachmentView = {
  /** Undefined while the file is on its way, null when it could not be read. */
  attachmentBlob(file: MessageAttachment): Blob | null | undefined;
  attachmentSrc(file: MessageAttachment): string | null;
  attachmentPreview(file: MessageAttachment): SafeResourceUrl | null;
  previewingAttachment(): string | null;
  imageSize(key: string): ImageSize;
  shownImageSize(): ShownImageSize;
  copyState(file: MessageAttachment): CopyOutcome | null;
  copyLabel(file: MessageAttachment): string;
  copyHint(file: MessageAttachment): string | null;
  attachmentSize(bytes: number): string;
  setImageSize(key: string, size: ImageSize): void;
  openAttachment(file: MessageAttachment): void;
  copyAttachment(file: MessageAttachment): void;
  downloadAttachment(file: MessageAttachment): void;
  toggleAttachmentPreview(file: MessageAttachment): void;
  readonly outside: AttachmentOpener;
};

let audioPlayer: Promise<Type<unknown>> | null = null;
function loadAudioPlayer(): Promise<Type<unknown>> {
  audioPlayer ??= import('@/modules/bots/presentation/audio-player/audio-player.component').then(
    (module) => module.AudioPlayer,
  );
  return audioPlayer;
}

@Component({
  selector: 'fauve-message-attachments',
  imports: [ChatImage, NgComponentOutlet],
  templateUrl: './message-attachments.component.html',
  styleUrl: './message-attachments.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MessageAttachments {
  protected readonly tr = translate;

  readonly files = input.required<readonly MessageAttachment[]>();
  readonly view = input.required<AttachmentView>();

  readonly audioPlayer = signal<Type<unknown> | null>(null);
  private readonly downloads = new Map<string, () => void>();
  private readonly hasAudio = computed(() => this.files().some((file) => this.isAudio(file)));

  constructor() {
    effect(() => {
      if (this.hasAudio() && this.audioPlayer() === null) {
        void loadAudioPlayer().then(
          (player) => this.audioPlayer.set(player),
          () => undefined,
        );
      }
    });
  }

  isVideo(file: MessageAttachment): boolean {
    return attachmentVideoType(file) !== null;
  }

  isAudio(file: MessageAttachment): boolean {
    return attachmentAudioType(file) !== null;
  }

  audioInputs(file: MessageAttachment, view: AttachmentView): Record<string, unknown> {
    let download = this.downloads.get(file.id);
    if (download === undefined) {
      download = () => this.view().downloadAttachment(file);
      this.downloads.set(file.id, download);
    }
    return {
      src: view.attachmentSrc(file),
      name: file.name,
      size: view.attachmentSize(file.size),
      download,
    };
  }
}
