import { DestroyRef, computed, inject, signal, type Signal } from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import type { MessageAttachment } from '@fauve/shared';
import { openExternal } from '@/context-menu/clipboard';
import { GatewayConnection, isTauriRuntime } from '@/connection/gateway-connection';
import { Preferences, type ImageSize } from '@/core/preferences';
import { copyHint, copyLabel, type CopyOutcome } from '@/modules/bots/core/rules/attachment-copy';
import { shownAttachmentBlob } from '@/modules/bots/core/rules/attachment-video';
import { chosenImageSize, shownImageSize } from '@/modules/bots/core/rules/image-size';
import { copyAttachment } from '@/modules/bots/infrastructure/api/attachment-clipboard';
import {
  attachmentDownloadUrl,
  attachmentUrl,
  loadAttachment,
  saveBlob,
} from '@/modules/bots/infrastructure/api/attachment';
import { fileSize } from '@/modules/bots/presentation/chat-composer/file-attach';
import { AttachmentOpener } from './attachment-opener';
import type { AttachmentView } from './message-attachments.component';

const copyShownMs = 1500;

export class AttachmentShelf implements AttachmentView {
  private readonly destroyRef = inject(DestroyRef);
  private readonly connection = inject(GatewayConnection);
  private readonly preferences = inject(Preferences);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly urls = signal<Readonly<Record<string, string>>>({});
  private readonly blobs = signal<Readonly<Record<string, Blob | null>>>({});
  private readonly previews = signal<Readonly<Record<string, SafeResourceUrl | null>>>({});
  private readonly requested = new Set<string>();
  private generation = 0;
  private readonly imageSizes = signal<ReadonlyMap<string, ImageSize>>(new Map());
  private readonly copyStates = signal<Readonly<Record<string, CopyOutcome>>>({});
  private readonly copyResets = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly viewingId = signal<string | null>(null);

  readonly previewingAttachment = signal<string | null>(null);
  readonly outside = new AttachmentOpener((file) => this.attachmentBlob(file));
  readonly shownImageSize = computed(() => shownImageSize(this.preferences.imageSize()));
  readonly viewing: Signal<MessageAttachment | null>;

  constructor(files: Signal<readonly MessageAttachment[]>) {
    this.viewing = computed(() => {
      const id = this.viewingId();
      return id === null ? null : (files().find((file) => file.id === id) ?? null);
    });
    this.destroyRef.onDestroy(() => this.release());
  }

  release(): void {
    this.generation += 1;
    for (const url of Object.values(this.urls())) {
      if (url.length > 0 && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    }
    this.requested.clear();
    this.urls.set({});
    this.blobs.set({});
    this.previews.set({});
    this.previewingAttachment.set(null);
    this.viewingId.set(null);
    for (const reset of this.copyResets.values()) {
      clearTimeout(reset);
    }
    this.copyResets.clear();
    this.copyStates.set({});
  }

  load(files: readonly MessageAttachment[]): void {
    const base = this.connection.url();
    const generation = this.generation;
    for (const file of files) {
      if (this.requested.has(file.id)) {
        continue;
      }
      this.requested.add(file.id);
      void loadAttachment(attachmentUrl(base, file)).then(
        (blob) => this.landed(file, blob, generation),
        () => this.landed(file, null, generation),
      );
    }
  }

  private landed(file: MessageAttachment, blob: Blob | null, generation: number): void {
    if (this.destroyRef.destroyed || this.generation !== generation) return;
    const url = blob === null ? null : URL.createObjectURL(shownAttachmentBlob(file, blob));
    this.blobs.update((current) => ({ ...current, [file.id]: blob }));
    this.urls.update((current) => {
      const previous = current[file.id];
      if (previous && previous !== url && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(previous);
      }
      return { ...current, [file.id]: url ?? '' };
    });
    this.previews.update((current) => ({
      ...current,
      [file.id]: url === null ? null : this.sanitizer.bypassSecurityTrustResourceUrl(url),
    }));
  }

  attachmentSrc(file: MessageAttachment): string | null {
    const url = this.urls()[file.id];
    return url !== undefined && url.length > 0 ? url : null;
  }

  attachmentBlob(file: MessageAttachment): Blob | null | undefined {
    return this.blobs()[file.id];
  }

  attachmentPreview(file: MessageAttachment): SafeResourceUrl | null {
    return this.previews()[file.id] ?? null;
  }

  toggleAttachmentPreview(file: MessageAttachment): void {
    this.previewingAttachment.update((current) => (current === file.id ? null : file.id));
  }

  imageSize(key: string): ImageSize {
    return chosenImageSize(this.imageSizes(), key, this.preferences.imageSize());
  }

  setImageSize(key: string, size: ImageSize): void {
    this.imageSizes.update((sizes) => new Map(sizes).set(key, size));
  }

  attachmentSize(bytes: number): string {
    return fileSize(bytes);
  }

  openAttachment(file: MessageAttachment): void {
    this.viewingId.set(file.id);
  }

  closeAttachment(): void {
    this.viewingId.set(null);
  }

  downloadAttachment(file: MessageAttachment): void {
    if (isTauriRuntime()) {
      openExternal(attachmentDownloadUrl(this.connection.url(), file)).catch(() => undefined);
      return;
    }
    const blob = this.attachmentBlob(file);
    if (blob !== null && blob !== undefined) {
      saveBlob(blob, file.name);
    }
  }

  copyAttachment(file: MessageAttachment): void {
    const blob = this.attachmentBlob(file);
    if (blob === undefined) {
      return;
    }
    const copy =
      blob === null ? Promise.resolve<CopyOutcome>('failed') : copyAttachment(file, blob);
    void copy.then((outcome) => {
      this.copyStates.update((current) => ({ ...current, [file.id]: outcome }));
      clearTimeout(this.copyResets.get(file.id));
      this.copyResets.set(
        file.id,
        setTimeout(() => {
          this.copyResets.delete(file.id);
          this.copyStates.update((current) =>
            Object.fromEntries(Object.entries(current).filter(([id]) => id !== file.id)),
          );
        }, copyShownMs),
      );
    });
  }

  copyState(file: MessageAttachment): CopyOutcome | null {
    return this.copyStates()[file.id] ?? null;
  }

  copyLabel(file: MessageAttachment): string {
    return copyLabel(this.copyState(file));
  }

  copyHint(file: MessageAttachment): string | null {
    return copyHint(this.copyState(file));
  }
}
