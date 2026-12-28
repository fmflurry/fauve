import { locale, translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ContextGaugeFacade } from '@/modules/bots/application/facades/context-gauge.facade';
import { gaugeLines, gaugeView, hasGauge } from '@/modules/bots/core/rules/context-gauge';

@Component({
  selector: 'fauve-context-gauge',
  templateUrl: './context-gauge.component.html',
  styleUrl: './context-gauge.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:pointerdown)': 'closeOutside($event)',
  },
})
export class ContextGauge {
  protected readonly tr = translate;

  private readonly gauges = inject(ContextGaugeFacade);
  private readonly bots = inject(BotsFacade);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly ring = viewChild<ElementRef<HTMLButtonElement>>('ring');

  readonly context = computed(() => {
    const context = this.gauges.context();
    return hasGauge(context) ? context : null;
  });
  readonly view = computed(() => {
    const context = this.context();
    return context === null ? null : gaugeView(context);
  });
  readonly lines = computed(() => {
    const context = this.context();
    return context === null ? [] : gaugeLines(context);
  });
  readonly open = signal(false);
  readonly compacting = this.gauges.compacting;
  readonly error = this.gauges.error;
  private readonly working = computed(() => this.bots.openTurns().length > 0);
  readonly canCompact = computed(
    () => this.context()?.canCompact === true && !this.working() && !this.compacting(),
  );
  readonly compactHint = computed(() => {
    if (this.context()?.canCompact !== true) {
      return translate('Only someone who may change this golem can compact it');
    }
    if (this.compacting()) {
      return null;
    }
    return this.working() ? translate('Wait until the golem is idle') : null;
  });

  toggle(): void {
    this.open.update((open) => !open);
  }

  close(returnFocus = false): void {
    if (!this.open()) {
      return;
    }
    this.open.set(false);
    if (returnFocus) {
      this.ring()?.nativeElement.focus();
    }
  }

  closeOutside(event: Event): void {
    const target = event.target;
    if (
      this.open() &&
      target instanceof Node &&
      !(this.host.nativeElement as HTMLElement).contains(target)
    ) {
      this.close();
    }
  }

  compact(): void {
    if (this.canCompact()) {
      this.gauges.compact();
    }
  }

  when(iso: string): string {
    const at = new Date(iso);
    return Number.isNaN(at.getTime())
      ? iso
      : at.toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
  }
}
