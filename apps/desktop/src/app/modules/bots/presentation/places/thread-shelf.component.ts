import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  foldText,
  searchTerms,
  type Bot,
  type ChannelSummary,
  type ChatMessage,
} from '@fauve/shared';
import { messageTime } from '../../core/rules/row-time';
import { channelStateLabel } from '../../core/rules/channel-view';
import { GolemPortrait } from '../golem-portrait/golem-portrait.component';
import { messageExcerpt } from '../message-excerpt';

@Component({
  selector: 'fauve-thread-shelf',
  imports: [RouterLink, GolemPortrait],
  templateUrl: './thread-shelf.component.html',
  styleUrls: ['./shelf.css', './thread-shelf.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ThreadShelf {
  protected readonly tr = translate;
  readonly threads = input.required<readonly ChannelSummary[]>();
  readonly golems = input.required<readonly Bot[]>();
  readonly originals = input<ReadonlyMap<string, ChatMessage>>();
  readonly listed = input.required<boolean>();
  readonly busy = input(false);
  readonly removed = output<ChannelSummary>();
  protected readonly query = signal('');
  protected readonly rows = computed(() => {
    const terms = searchTerms(this.query());
    const now = new Date();
    const originals = this.originals();
    const golems = new Map(this.golems().map((bot) => [bot.id, bot]));
    return this.threads().flatMap((thread) => {
      const source = originals?.get(thread.id);
      const golem = thread.bearerId ? golems.get(thread.bearerId) : undefined;
      if (terms.length) {
        const text = foldText(
          [
            thread.title,
            golem?.name,
            source?.content,
            ...(source?.attachments ?? []).map((file) => file.name),
          ].join(' '),
        );
        if (!terms.every((term) => text.includes(term))) return [];
      }
      const preview =
        source && (messageExcerpt(source.content, 240) || source.attachments?.[0]?.name);
      return [
        {
          thread,
          golem,
          preview: preview === thread.title ? null : preview,
          when: messageTime(thread.updatedAt, now),
          status: thread.running || thread.state !== 'active' ? channelStateLabel(thread) : null,
          count:
            thread.messageCount === 1
              ? translate('One message')
              : translate('{0} messages', thread.messageCount),
        },
      ];
    });
  });
}
