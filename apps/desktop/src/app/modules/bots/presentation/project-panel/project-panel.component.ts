import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { projectColor, type BoardCard, type BoardSummary } from '@fauve/shared';
import { columnLabels } from '@/modules/bots/core/rules/board-view';

@Component({
  selector: 'fauve-project-panel',
  imports: [RouterLink],
  templateUrl: './project-panel.component.html',
  styleUrl: './project-panel.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectPanel {
  protected readonly tr = translate;

  readonly project = input.required<BoardSummary>();
  readonly cards = input<readonly BoardCard[] | null>(null);
  readonly closed = output();
  readonly channelOpened = output();

  protected readonly columnLabels = columnLabels;
  protected readonly color = computed(() => projectColor(this.project()));
}
