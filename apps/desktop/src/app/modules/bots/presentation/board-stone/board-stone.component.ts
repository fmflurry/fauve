import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
} from '@angular/core';
import {
  checkingWorkItem,
  mascotAppearance,
  workItemLabel,
  type BoardCard,
  type Bot,
  type CardAttachment,
} from '@fauve/shared';
import { GatewayConnection } from '@/connection/gateway-connection';
import { tileFiles } from '@/modules/bots/core/rules/card-files';
import { cardLight, tagLight } from '@/modules/bots/core/rules/card-tags';
import { attachmentUrl } from '@/modules/bots/infrastructure/api/attachment';
import { TagSigil } from '@/modules/bots/presentation/card-tags/tag-sigil.component';
import { GolemPortrait } from '@/modules/bots/presentation/golem-portrait/golem-portrait.component';

/**
 * A card as a piece of the golem that has it: cut in the same stone, with one light in it. It sits
 * on the button itself, so the copy that follows the pointer in a drag keeps its look.
 */
@Component({
  selector: 'button[fauveBoardStone]',
  imports: [GolemPortrait, TagSigil],
  templateUrl: './board-stone.component.html',
  styleUrls: ['./board-stone.component.css', './board-stone.light.css', './board-stone.state.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-column]': 'card().column',
    '[attr.data-light]': 'light()',
    '[style.--stone]': 'look()?.color',
    '[style.--lit]': 'lit()',
  },
})
export class BoardStone {
  protected readonly tr = translate;

  private readonly connection = inject(GatewayConnection);
  readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  readonly card = input.required<BoardCard>();
  readonly golem = input<Bot | null>(null);
  readonly waits = input<readonly string[]>([]);
  readonly wave = input<string | null>(null);

  protected readonly look = computed(() => {
    const golem = this.golem();
    return golem === null ? null : mascotAppearance(golem.id, golem.appearance);
  });
  protected readonly light = computed(() => cardLight(this.card()));
  protected readonly lit = computed(() => {
    switch (this.light()) {
      case 'golem':
        return this.look()?.eyes ?? 'var(--accent)';
      case 'review':
        return 'var(--warn)';
      case 'failed':
        return 'var(--red)';
      default:
        return tagLight(this.card());
    }
  });
  protected readonly golemName = computed(() => {
    const card = this.card();
    if (card.golemId !== null) {
      return this.golem()?.name ?? translate('Deleted golem');
    }
    return card.column === 'todo' ? translate('No golem') : null;
  });
  /** Normal is what every card is, so only the rest is worth a word. */
  protected readonly priority = computed(() => {
    const { priority } = this.card();
    return priority === 'normal' ? null : priority;
  });
  protected readonly state = computed(() => {
    const { column, lastRun, runCount } = this.card();
    if (column === 'running') {
      return lastRun?.checkoutQueued
        ? translate('Waiting for worktree…')
        : lastRun?.waitingFor
          ? translate('Waiting on its session…')
          : translate('Running…');
    }
    return runCount > 1 && column !== 'failed' ? translate('Run {0} times', runCount) : null;
  });
  protected readonly problem = computed(() => {
    const { column, lastRun } = this.card();
    return column === 'failed' ? (lastRun?.error ?? null) : null;
  });
  protected readonly notice = computed(() => {
    const sync = this.card().workItemSync;
    if (sync && sync !== 'checked') return translate('Work item out of sync');
    const review = this.card().workItemReview;
    if (!review) {
      return null;
    }
    return checkingWorkItem(review)
      ? translate('Checking work item…')
      : translate('Decision needed');
  });
  protected readonly link = computed(() => {
    const url = this.card().workItemUrl;
    return url ? { url, label: workItemLabel(url) } : null;
  });
  protected readonly files = computed(() => tileFiles(this.card().attachments));

  protected thumb(file: CardAttachment): string {
    return attachmentUrl(this.connection.url(), file);
  }
}
