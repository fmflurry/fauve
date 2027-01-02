import { locale, translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { BoardCard, CardHistory } from '@fauve/shared';
import { BoardsFacade } from '@/modules/bots/application/facades/boards.facade';
import { activityLabels } from '@/modules/bots/core/rules/board-view';
import { MarkdownPipe } from '@/modules/bots/presentation/chat-page/markdown.pipe';
import { handleRichClick } from '@/modules/bots/presentation/rich-click';

@Component({
  selector: 'fauve-card-history',
  imports: [MarkdownPipe],
  templateUrl: './card-history.component.html',
  styleUrl: './card-history.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CardHistoryList {
  readonly card = input.required<BoardCard>();
  private readonly facade = inject(BoardsFacade);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly tr = translate;
  protected readonly labels = activityLabels;
  protected readonly onLink = handleRichClick;
  protected readonly events = signal<CardHistory['events']>([]);
  protected readonly before = signal<string | null>(null);
  protected readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  private readonly version = computed(() => {
    const { boardId, id, updatedAt, column, reason } = this.card();
    return JSON.stringify([boardId, id, updatedAt, column, reason]);
  });
  private readonly page = linkedSignal(() => {
    this.version();
    return { before: null as string | null };
  });

  constructor() {
    effect((cleanup) => {
      const { before } = this.page();
      if (!before) {
        this.events.set([]);
        this.before.set(null);
      }
      this.state.set('loading');
      const request = this.facade
        .cardHistory(untracked(this.card), before)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (page) => {
            this.events.update((events) => [...events, ...page.events]);
            this.before.set(page.before);
            this.state.set('ready');
          },
          error: () => this.state.set('error'),
        });
      cleanup(() => request.unsubscribe());
    });
  }

  protected load(): void {
    this.page.set({ before: this.before() });
  }

  protected time(instant: string): string {
    return new Date(instant).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
  }
}
