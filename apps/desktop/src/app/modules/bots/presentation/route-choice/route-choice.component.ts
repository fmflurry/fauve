import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import {
  sessionStateLabel,
  type GolemSession,
  type RouteChoice,
  type RouteTarget,
} from '@fauve/shared';

@Component({
  selector: 'fauve-route-choice',
  templateUrl: './route-choice.component.html',
  styleUrl: './route-choice.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'group', '[attr.aria-labelledby]': "'route-' + choice().messageId" },
})
export class RouteChoiceCard {
  protected readonly tr = translate;

  readonly choice = input.required<RouteChoice>();
  readonly sessions = input<ReadonlyMap<string, GolemSession>>(new Map());
  readonly canStart = computed(() => this.choice().choices.some((option) => option.to === 'new'));
  readonly options = computed(() =>
    this.choice()
      .choices.filter((option) => option.to !== 'new')
      .map((option) => {
        const session = this.sessions().get(option.to);
        const title = session?.title ?? option.title;
        const detail = [session?.openQuestion, session?.progress, session?.intent].find(
          (text) => text && text !== title,
        );
        return {
          to: option.to,
          title,
          detail,
          state: session?.state,
          label: session ? sessionStateLabel(session) : '',
        };
      }),
  );
  readonly excerpt = input.required<string>();
  readonly disabled = input(false);
  readonly picked = output<RouteTarget | null>();
}
