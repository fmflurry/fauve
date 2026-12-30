import { translate } from '@/core/i18n';
import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  linkedSignal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { interval } from 'rxjs';
import { stepLabel, type CompanionStep } from '../../core/rules/companion-activity';

@Component({
  selector: 'fauve-companion-activity',
  imports: [NgTemplateOutlet],
  templateUrl: './companion-activity.component.html',
  styleUrl: './companion-activity.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.inline]': 'inline()',
    '[class.compact]': 'compact()',
    '[class.discreet]': 'discreet()',
  },
})
export class CompanionActivity {
  protected readonly tr = translate;

  readonly turn = input.required<{ readonly id: string; readonly startedAt: number }>();
  readonly step = input.required<CompanionStep>();
  readonly scope = input<string>();
  readonly inline = input(false);
  readonly compact = input(false);
  readonly discreet = input(false);

  private static nextId = 0;
  protected readonly historyId = 'fauve-step-history-' + CompanionActivity.nextId++;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly tick = toSignal(interval(1000));
  protected readonly elapsed = computed(() => {
    this.tick();
    return Math.max(0, Math.floor((Date.now() - this.turn().startedAt) / 1000));
  });
  protected readonly history = linkedSignal<
    { id: string; scope: string | undefined; step: CompanionStep },
    readonly CompanionStep[]
  >({
    source: () => ({ id: this.turn().id, scope: this.scope(), step: this.step() }),
    computation: ({ id, scope, step }, before) => {
      const earlier = before?.source.id === id && before.source.scope === scope ? before.value : [];
      if (earlier[0]?.text === step.text) return earlier;
      return [step, ...earlier.slice(0, 23)];
    },
  });
  protected readonly previous = computed(() => this.history().slice(1));
  protected readonly label = computed(() => stepLabel(this.step().action));
  protected readonly previousLabel = computed(() => {
    const prior = this.previous()[0];
    return prior ? stepLabel(prior.action) : null;
  });
  protected readonly showTrail = computed(
    () => this.previous().length > 0 || this.step().action !== 'request' || this.elapsed() >= 3,
  );

  /** Keep the history on the same side as the status, even beside an open conversation. */
  protected placeHistory(panel: HTMLElement): void {
    const box = this.host.nativeElement.getBoundingClientRect();
    const maxWidth = Math.min(336, window.innerWidth - 24);
    const width = this.inline() ? maxWidth : Math.min(maxWidth, box.width);
    const above = box.top > window.innerHeight - box.bottom;
    panel.style.width = width + 'px';
    panel.style.left =
      Math.max(12, Math.min(box.left + (box.width - width) / 2, window.innerWidth - width - 12)) +
      'px';
    panel.style.top = above ? 'auto' : box.bottom + 8 + 'px';
    panel.style.bottom = above ? window.innerHeight - box.top + 8 + 'px' : 'auto';
  }
}
