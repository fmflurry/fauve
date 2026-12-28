import { HarnessLogo } from '../harness-logo.directive';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  output,
} from '@angular/core';
import type { TokenUsageSession } from '@fauve/shared/token-usage';
import {
  exactTokens,
  formatTokens,
  kindLabel,
  sessionFacts,
  sessionId,
  sessionLine,
} from '@/modules/bots/core/rules/token-usage-view';

@Component({
  imports: [HarnessLogo],
  selector: 'fauve-usage-session-entry',
  templateUrl: './usage-session-entry.component.html',
  styleUrl: './usage-session-entry.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'listitem',
    class: 'entry',
    '[class.open]': 'open()',
    '[attr.data-usage-session]': 'id()',
    '(keydown.escape)': 'escape($event)',
  },
})
export class UsageSessionEntry {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly session = input.required<TokenUsageSession>();
  readonly open = input(false);
  readonly periodTotal = input<number | null>(null);
  readonly scope = input('usage');
  readonly toggled = output<void>();
  readonly closed = output<void>();

  readonly id = computed(() => sessionId(this.session()));
  readonly rowId = computed(() => `${this.scope()}-row-${this.id()}`);
  readonly detailId = computed(() => `${this.scope()}-detail-${this.id()}`);
  readonly facts = computed(() => sessionFacts(this.session(), this.periodTotal()));
  readonly line = computed(() => sessionLine(this.session()));
  readonly kind = computed(() => kindLabel(this.session().kind));
  readonly format = formatTokens;
  readonly exact = exactTokens;

  escape(event: Event): void {
    if (!this.open()) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    this.closed.emit();
    this.host.nativeElement.querySelector<HTMLButtonElement>('[data-session-toggle]')?.focus();
  }
}
