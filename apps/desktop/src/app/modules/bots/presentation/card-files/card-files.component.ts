import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { cardAttachmentKind, type CardAttachment, type MessageAttachment } from '@fauve/shared';
import { openExternal } from '@/context-menu/clipboard';
import { GatewayConnection, isTauriRuntime } from '@/connection/gateway-connection';
import { fileSizeLabel, filesRoom, viewedFile } from '@/modules/bots/core/rules/card-files';
import {
  attachmentDownloadUrl,
  attachmentUrl,
  loadAttachment,
  saveBlob,
} from '@/modules/bots/infrastructure/api/attachment';
import { AttachmentViewer } from '@/modules/bots/presentation/attachment-viewer/attachment-viewer.component';
import { RuneMark } from '@/modules/bots/presentation/rune/rune.component';
import {
  prepareCardFile,
  type PendingCardFile,
} from '@/modules/bots/presentation/card-files/card-file-prep';

let nextId = 0;

@Component({
  selector: 'fauve-card-files',
  imports: [AttachmentViewer, RuneMark],
  templateUrl: './card-files.component.html',
  styleUrl: './card-files.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CardFiles {
  protected readonly tr = translate;

  private readonly connection = inject(GatewayConnection);
  protected readonly id = `card-files-${++nextId}`;
  readonly saved = input<readonly CardAttachment[]>([]);
  readonly pending = input<readonly PendingCardFile[]>([]);
  readonly disabled = input(false);
  readonly picked = output<File[]>();
  readonly removeSaved = output<CardAttachment>();
  readonly removePending = output<PendingCardFile>();

  private readonly photoButton = viewChild<ElementRef<HTMLButtonElement>>('photoButton');
  protected readonly canCapture =
    typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  protected readonly photoMenuOpen = signal(false);
  protected readonly preparing = signal(false);
  protected readonly room = computed(() => filesRoom(this.saved().length, this.pending().length));
  protected readonly count = computed(() => this.saved().length + this.pending().length);
  protected readonly viewing = signal<MessageAttachment | null>(null);
  protected readonly viewedBlob = signal<Blob | null | undefined>(undefined);
  protected readonly viewedUrl = signal<string | null>(null);

  protected readonly sizeLabel = fileSizeLabel;

  protected isImage(file: CardAttachment): boolean {
    return cardAttachmentKind(file.mime) === 'image';
  }

  protected thumbnail(file: CardAttachment): string {
    return attachmentUrl(this.connection.url(), file);
  }

  protected choosePhoto(): void {
    if (this.canCapture) {
      this.photoMenuOpen.update((open) => !open);
    } else {
      this.pick('library');
    }
  }

  protected pick(which: 'camera' | 'library' | 'file'): void {
    this.photoMenuOpen.set(false);
    const input = document.getElementById(`${this.id}-${which}`);
    if (input instanceof HTMLInputElement) {
      input.click();
    }
  }

  protected closePhotoMenu(): void {
    if (this.photoMenuOpen()) {
      this.photoMenuOpen.set(false);
      this.photoButton()?.nativeElement.focus();
    }
  }

  protected async onFiles(event: Event): Promise<void> {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) {
      return;
    }
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length === 0) {
      return;
    }
    this.preparing.set(true);
    try {
      this.picked.emit(await Promise.all(files.map(prepareCardFile)));
    } finally {
      this.preparing.set(false);
    }
  }

  protected open(file: CardAttachment): void {
    const viewed = viewedFile(file);
    this.viewing.set(viewed);
    this.viewedBlob.set(undefined);
    this.viewedUrl.set(null);
    void loadAttachment(attachmentUrl(this.connection.url(), file)).then(
      (blob) => {
        if (this.viewing()?.id !== viewed.id) {
          return;
        }
        this.viewedBlob.set(blob);
        this.viewedUrl.set(blob === null ? null : URL.createObjectURL(blob));
      },
      () => {
        if (this.viewing()?.id === viewed.id) {
          this.viewedBlob.set(null);
        }
      },
    );
  }

  protected closeViewer(): void {
    const url = this.viewedUrl();
    if (url !== null && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
    this.viewing.set(null);
    this.viewedUrl.set(null);
  }

  protected download(file: MessageAttachment): void {
    if (isTauriRuntime()) {
      openExternal(attachmentDownloadUrl(this.connection.url(), file)).catch(() => undefined);
      return;
    }
    const blob = this.viewedBlob();
    if (blob !== null && blob !== undefined) {
      saveBlob(blob, file.name);
    }
  }
}
