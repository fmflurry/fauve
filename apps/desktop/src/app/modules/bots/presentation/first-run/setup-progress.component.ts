import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';

@Component({
  selector: 'fauve-setup-progress',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: ` <ol class="steps" [attr.aria-label]="tr('Setup steps')" [class.complete]="complete()">
    @for (label of labels(); track label; let index = $index) {
      <li
        [class.done]="index < current()"
        [attr.aria-current]="index === current() ? 'step' : null"
      >
        <i aria-hidden="true"></i><span>{{ index + 1 }}. {{ label }}</span>
      </li>
    }
  </ol>`,
  styleUrl: './setup-progress.component.css',
})
export class SetupProgress {
  protected readonly tr = translate;

  readonly labels = input.required<string[]>();
  readonly current = input.required<number>();
  readonly complete = input(false);
}
