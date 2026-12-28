import { DestroyRef, inject, signal } from '@angular/core';
import type { MessageAttachment } from '@fauve/shared';
import { GatewayConnection, isTauriRuntime } from '@/connection/gateway-connection';
import {
  outsideOpenHint,
  outsideOpenLabel,
  outsideOpenTitle,
  revealLabel,
  type OpenOutcome,
  type OpenTarget,
} from '@/modules/bots/core/rules/attachment-open';
import { attachmentUrl } from '@/modules/bots/infrastructure/api/attachment';
import { openInDefaultApp, openInNewTab } from '@/modules/bots/infrastructure/api/attachment-open';

const outcomeShownMs = 2500;

export class AttachmentOpener {
  private readonly connection = inject(GatewayConnection);
  private readonly outcomes = signal<Readonly<Record<string, OpenOutcome>>>({});
  private readonly resets = new Map<string, ReturnType<typeof setTimeout>>();

  target(): OpenTarget {
    return isTauriRuntime() ? 'app' : 'tab';
  }

  revealText(): string | null {
    return this.target() === 'app' ? revealLabel(globalThis.navigator?.userAgent ?? '') : null;
  }

  constructor(
    private readonly blobOf: (file: MessageAttachment) => Blob | null | undefined,
    private readonly tabUrlOf: (file: MessageAttachment) => string | null = () => null,
  ) {
    inject(DestroyRef).onDestroy(() => {
      for (const reset of this.resets.values()) {
        clearTimeout(reset);
      }
    });
  }

  label(file: MessageAttachment): string {
    return outsideOpenLabel(this.target(), this.outcomes()[file.id] ?? null);
  }

  title(file: MessageAttachment): string {
    const outcome = this.outcomes()[file.id] ?? null;
    const hint = outsideOpenHint(outcome);
    return hint === null
      ? outsideOpenTitle(this.target(), file.name)
      : `${outsideOpenLabel(this.target(), outcome)} ${file.name}. ${hint}`;
  }

  open(file: MessageAttachment): void {
    if (this.target() === 'tab') {
      const own = this.tabUrlOf(file);
      if (own !== null || file.token.length > 0) {
        openInNewTab(own ?? attachmentUrl(this.connection.url(), file));
      }
      return;
    }
    this.hand(file, 'open');
  }

  reveal(file: MessageAttachment): void {
    if (this.target() === 'app') {
      this.hand(file, 'reveal');
    }
  }

  private hand(file: MessageAttachment, action: 'open' | 'reveal'): void {
    const blob = this.blobOf(file);
    if (blob === undefined) {
      return;
    }
    const handed =
      blob === null ? Promise.resolve<OpenOutcome>('failed') : openInDefaultApp(file, blob, action);
    void handed.then((outcome) => {
      if (outcome !== 'opened') {
        this.show(file, outcome);
      }
    });
  }

  private show(file: MessageAttachment, outcome: OpenOutcome): void {
    this.outcomes.update((current) => ({ ...current, [file.id]: outcome }));
    clearTimeout(this.resets.get(file.id));
    this.resets.set(
      file.id,
      setTimeout(() => {
        this.resets.delete(file.id);
        this.outcomes.update((current) =>
          Object.fromEntries(Object.entries(current).filter(([id]) => id !== file.id)),
        );
      }, outcomeShownMs),
    );
  }
}
