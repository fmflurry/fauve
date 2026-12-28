import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { parsePullRequest, pullRequestLinks } from '@fauve/shared';
import { handleRichClick } from '@/modules/bots/presentation/rich-click';

function pullLink(reference: string) {
  const pull = parsePullRequest(reference);
  return {
    label: reference,
    href: pull && `https://github.com/${pull.repo}/pull/${pull.number}`,
  };
}

@Component({
  selector: 'fauve-board-pull-requests',
  templateUrl: './board-pull-requests.component.html',
  styleUrl: './board-pull-requests.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BoardPullRequests {
  protected readonly tr = translate;

  readonly references = input.required<readonly string[]>();
  readonly repository = input<string>();
  readonly checkedOut = input<boolean>();
  protected readonly open = handleRichClick;
  protected readonly links = computed(() =>
    pullRequestLinks(this.references(), this.repository(), this.checkedOut()).map(pullLink),
  );
}
