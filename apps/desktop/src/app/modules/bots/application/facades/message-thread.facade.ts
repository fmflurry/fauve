import { translate } from '@/core/i18n';
import { DestroyRef, Injectable, inject, linkedSignal, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { ChatMessage } from '@fauve/shared';
import { ChannelsUseCase } from '../use-cases/channels.use-case';
import { BookmarksFacade } from './bookmarks.facade';

@Injectable()
export class MessageThreadFacade {
  private readonly marks = inject(BookmarksFacade);
  private readonly destroy = inject(DestroyRef);
  // ChannelsFacade clears the open channel's draft when it starts. The sheet can open over that channel.
  private readonly channels = inject(ChannelsUseCase);
  private readonly pending = signal(false);
  private readonly error = linkedSignal({
    source: this.marks.dialog,
    computation: () => '',
  });
  readonly busy = this.pending.asReadonly();
  readonly failure = this.error.asReadonly();

  create(message: ChatMessage, title: string): void {
    if (!title || this.busy() || this.marks.saving()) return;
    this.pending.set(true);
    this.error.set('');
    this.channels
      .transfer({
        botId: message.botId,
        source: { threadFrom: message.id },
        destination: { title, bearerId: message.botId },
      })
      .pipe(takeUntilDestroyed(this.destroy))
      .subscribe({
        next: (channel) => {
          this.marks.load();
          this.marks.visit(channel.id);
        },
        error: (reason: unknown) => {
          this.pending.set(false);
          this.error.set(
            reason instanceof Error ? reason.message : translate('The channel was not created'),
          );
        },
      });
  }
}
