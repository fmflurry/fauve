import { locale, translate } from '@/core/i18n';
import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import type { BoardCard, Bot } from '@fauve/shared';
import { closeOnBack } from '@/core/screen-history';
import { columnLabels } from '@/modules/bots/core/rules/board-view';
import { TagSigil } from '@/modules/bots/presentation/card-tags/tag-sigil.component';
import { CardHistoryList } from '@/modules/bots/presentation/card-history/card-history.component';
import { MarkdownPipe } from '@/modules/bots/presentation/chat-page/markdown.pipe';
import { handleRichClick } from '@/modules/bots/presentation/rich-click';

const focusable = 'a[href], button:not(:disabled), summary, [tabindex="0"]';
let nextId = 0;

@Component({
  selector: 'fauve-archived-card-dialog',
  imports: [MarkdownPipe, TagSigil, CardHistoryList],
  templateUrl: './archived-card-dialog.component.html',
  styleUrls: [
    '../board-card-dialog/board-card-dialog.component.css',
    '../board-card-dialog/card-sheet.phone.css',
    './archived-card-dialog.component.css',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ArchivedCardDialog {
  protected readonly tr = translate;

  protected readonly id = `archived-card-${++nextId}`;
  readonly card = input.required<BoardCard>();
  readonly golems = input.required<readonly Bot[]>();
  readonly closed = output();
  protected readonly historyOpen = signal(false);

  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly document = inject(DOCUMENT);
  private readonly returnFocus: HTMLElement | null;

  protected readonly columnLabel = computed(() => columnLabels[this.card().column]);
  protected readonly golem = computed(() => {
    const golemId = this.card().golemId;
    if (golemId === null) {
      return translate('No agent');
    }
    return this.golems().find((golem) => golem.id === golemId)?.name ?? translate('Deleted agent');
  });
  protected readonly dates = computed(() => {
    const card = this.card();
    const run = card.lastRun;
    const rows: { label: string; value: string }[] = [
      { label: translate('Created'), value: when(card.createdAt) },
      { label: translate('Last edited'), value: when(card.updatedAt) },
    ];
    if (run !== null) {
      rows.push({ label: translate('Last run started'), value: when(run.startedAt) });
      if (run.finishedAt !== null) {
        rows.push({ label: translate('Last run finished'), value: when(run.finishedAt) });
      }
    }
    if (card.archivedAt !== null) {
      rows.push({ label: translate('Archived'), value: when(card.archivedAt) });
    }
    return rows;
  });

  constructor() {
    const active = this.document.activeElement;
    this.returnFocus = active instanceof HTMLElement ? active : null;
    afterNextRender(() => this.heading()?.nativeElement.focus());
    closeOnBack(() => this.close());
  }

  protected onReportClick(event: Event): void {
    handleRichClick(event);
  }

  protected trap(event: Event): void {
    if (!(event instanceof KeyboardEvent) || event.key !== 'Tab') {
      return;
    }
    const stops = [
      ...this.host.nativeElement.querySelectorAll<HTMLElement>(`.card-dialog :is(${focusable})`),
    ].filter((element) => element.closest('details:not([open]) > :not(summary)') === null);
    const first = stops[0];
    const last = stops.at(-1);
    if (first === undefined || last === undefined) {
      return;
    }
    const at = this.document.activeElement;
    const index = at instanceof HTMLElement ? stops.indexOf(at) : -1;
    if (event.shiftKey && index <= 0) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && index === stops.length - 1) {
      event.preventDefault();
      first.focus();
    }
  }

  protected close(): void {
    this.closed.emit();
    if (this.returnFocus?.isConnected === true) {
      this.returnFocus.focus();
    }
  }
}

function when(instant: string): string {
  return new Date(instant).toLocaleString(locale());
}
