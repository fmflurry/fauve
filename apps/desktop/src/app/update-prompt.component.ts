import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { translate } from '@/core/i18n';

@Component({
  selector: 'fauve-update-prompt',
  templateUrl: './update-prompt.component.html',
  styleUrl: './update-prompt.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'complementary', '[attr.aria-label]': 'label()' },
})
export class UpdatePrompt {
  protected readonly tr = translate;
  readonly label = input.required<string>();
  readonly heading = input.required<string>();
  readonly version = input<string>();
  readonly detail = input<string | null>();
  readonly action = input<string>();
  readonly busy = input(false);
  readonly now = output<HTMLButtonElement>();
  readonly later = output<void>();
}
