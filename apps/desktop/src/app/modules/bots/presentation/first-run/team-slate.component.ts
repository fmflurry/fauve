import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { GolemTemplate } from '@fauve/shared';
import { AssemblyGuide } from './assembly-guide.component';

type MenuItem = {
  template: GolemTemplate;
  added: boolean;
  selected: boolean;
};

@Component({
  selector: 'fauve-team-slate',
  imports: [AssemblyGuide],
  templateUrl: './team-slate.component.html',
  styleUrls: ['./team-slate.component.css', './team-slate.choices.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TeamSlate {
  protected readonly tr = translate;

  readonly medicName = input.required<string>();
  readonly items = input.required<readonly MenuItem[]>();
  readonly busy = input(false);
  readonly pick = output<GolemTemplate>();
  readonly count = computed(() => this.items().filter((item) => item.selected).length);
}
