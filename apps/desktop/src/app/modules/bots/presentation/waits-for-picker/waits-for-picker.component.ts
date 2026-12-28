import { translate } from '@/core/i18n';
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
import type { BoardCard } from '@fauve/shared';
import { closeOnBack } from '@/core/screen-history';
import { columnLabels } from '@/modules/bots/core/rules/board-view';
import { filterWaitChoices } from '@/modules/bots/core/rules/waits-for';
import { inputValue } from '@/modules/bots/presentation/input-value';

const focusable = 'button:not(:disabled), input:not(:disabled)';
let nextId = 0;

@Component({
  selector: 'fauve-waits-for-picker',
  templateUrl: './waits-for-picker.component.html',
  styleUrl: './waits-for-picker.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WaitsForPicker {
  protected readonly tr = translate;

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly returnFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  private readonly search = viewChild<ElementRef<HTMLInputElement>>('search');

  readonly id = `waits-${++nextId}`;
  readonly cardTitle = input.required<string>();
  readonly choices = input.required<readonly BoardCard[]>();
  readonly selected = input.required<readonly string[]>();
  readonly applied = output<readonly string[]>();
  readonly cancelled = output();

  protected readonly columnLabels = columnLabels;
  protected readonly query = signal('');
  private readonly ticks = signal<ReadonlySet<string> | null>(null);
  protected readonly ticked = computed(() => this.ticks() ?? new Set(this.selected()));
  protected readonly shown = computed(() =>
    filterWaitChoices(this.choices(), this.query(), (column) => columnLabels[column]),
  );
  protected readonly count = computed(
    () => this.choices().filter((card) => this.ticked().has(card.id)).length,
  );

  constructor() {
    closeOnBack(() => {
      this.cancel();
      return true;
    });
    afterNextRender(() => this.search()?.nativeElement.focus());
  }

  protected onQuery(event: Event): void {
    this.query.set(inputValue(event));
  }

  protected toggle(cardId: string, event: Event): void {
    const checked = event.target instanceof HTMLInputElement && event.target.checked;
    const next = new Set(this.ticked());
    if (checked) {
      next.add(cardId);
    } else {
      next.delete(cardId);
    }
    this.ticks.set(next);
  }

  protected apply(): void {
    const ticked = this.ticked();
    this.applied.emit(this.choices().flatMap((card) => (ticked.has(card.id) ? [card.id] : [])));
    this.giveFocusBack();
  }

  protected cancel(): void {
    this.cancelled.emit();
    this.giveFocusBack();
  }

  protected onEscape(event: Event): void {
    event.stopPropagation();
    if (event.target instanceof HTMLInputElement && event.target.type === 'search') {
      if (this.query().length > 0) {
        this.query.set('');
        event.target.value = '';
        return;
      }
    }
    this.cancel();
  }

  protected trap(event: Event): void {
    if (!(event instanceof KeyboardEvent) || event.key !== 'Tab') {
      return;
    }
    const stops = [
      ...this.host.nativeElement.querySelectorAll<HTMLElement>(`.picker :is(${focusable})`),
    ];
    const first = stops[0];
    const last = stops.at(-1);
    if (first === undefined || last === undefined) {
      return;
    }
    const active = document.activeElement;
    const index = active instanceof HTMLElement ? stops.indexOf(active) : -1;
    if (event.shiftKey && index <= 0) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && index === stops.length - 1) {
      event.preventDefault();
      first.focus();
    }
  }

  private giveFocusBack(): void {
    if (this.returnFocus?.isConnected === true) {
      this.returnFocus.focus();
    }
  }
}
