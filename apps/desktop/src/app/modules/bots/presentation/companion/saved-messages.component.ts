import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { channelTitleMaxLength, foldText, searchTerms, type ChatMessage } from '@fauve/shared';
import { BookmarksFacade } from '../../application/facades/bookmarks.facade';
import { MessageThreadFacade } from '../../application/facades/message-thread.facade';
import { CompanionFacade } from '../../application/facades/companion.facade';
import { channelsProviders } from '../../channels.providers';
import { messageTime } from '../../core/rules/row-time';
import { letterPeek } from '../chat-page/bot-letter';
import { messageExcerpt } from '../message-excerpt';
import { SheetDialog } from '../sheet-dialog/sheet-dialog.component';

function excerpt(row: ChatMessage) {
  return (
    letterPeek(messageExcerpt(row.content, 360), 180) ||
    row.attachments?.[0]?.name ||
    translate('Message')
  );
}

@Component({
  selector: 'fauve-saved-messages',
  imports: [SheetDialog],
  providers: [channelsProviders(), MessageThreadFacade],
  templateUrl: './saved-messages.component.html',
  styleUrl: './saved-messages.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SavedMessages {
  protected readonly tr = translate;
  protected readonly marks = inject(BookmarksFacade);
  private readonly companion = inject(CompanionFacade);
  protected readonly thread = inject(MessageThreadFacade);
  protected readonly name = computed(() => this.companion.golem()?.name);
  protected readonly query = signal('');
  protected readonly starting = computed(() => {
    const current = this.marks.dialog();
    return current && current !== 'list' ? { message: current, preview: excerpt(current) } : null;
  });
  protected readonly max = channelTitleMaxLength;
  protected readonly title = linkedSignal(() => letterPeek(this.starting()?.preview ?? '', 56));
  protected readonly removed = signal<string | null>(null);
  protected readonly list = computed(() => {
    const terms = searchTerms(this.query());
    const now = new Date();
    return this.marks
      .saved()
      .filter(({ message, thread }) => {
        if (!terms.length) return true;
        const text = foldText(
          [
            message.content,
            thread?.title,
            ...(message.attachments ?? []).map((file) => file.name),
          ].join(' '),
        );
        return terms.every((term) => text.includes(term));
      })
      .map(({ message, thread }) => ({
        message,
        thread,
        time: messageTime(message.createdAt, now),
        text: excerpt(message),
      }));
  });

  protected remove(id: string) {
    this.removed.set(id);
    this.marks.load({ messageId: id, saved: false });
  }

  protected undo(id: string) {
    this.removed.set(null);
    this.marks.load({ messageId: id, saved: true });
  }

  protected create(event: Event) {
    event.preventDefault();
    const selection = this.starting();
    if (selection) this.thread.create(selection.message, this.title().trim());
  }
}
