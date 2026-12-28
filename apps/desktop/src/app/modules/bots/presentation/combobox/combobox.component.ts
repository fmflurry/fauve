import { translate } from '@/core/i18n';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  type ElementRef,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { rankedByName } from '@/modules/bots/core/rules/name-search';
import { inputValue } from '@/modules/bots/presentation/input-value';

export type ComboOption = {
  readonly id: string | null;
  readonly label: string;
  readonly keywords?: string;
  readonly section?: string;
  readonly badge?: string;
};

const maxShown = 8;
let nextId = 0;

@Component({
  selector: 'fauve-combobox',
  templateUrl: './combobox.component.html',
  styleUrl: './combobox.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Combobox {
  protected readonly tr = translate;

  readonly options = input.required<readonly ComboOption[]>();
  readonly value = input<string | null>(null);
  readonly name = input.required<string>();
  readonly searchable = input(false);
  readonly menuBoundary = input<HTMLElement>();
  protected readonly above = signal(false);
  protected readonly room = signal<number | null>(null);
  private readonly menu = viewChild<ElementRef<HTMLUListElement>>('menu');
  readonly placeholder = input('');
  readonly disabled = input(false);
  readonly picked = output<string | null>();

  readonly uid = `fauve-combo-${nextId++}`;
  private readonly opened = signal(false);
  readonly open = computed(() => this.opened() && !this.disabled());
  readonly query = signal('');
  readonly active = signal(0);
  private readonly field = viewChild<ElementRef<HTMLInputElement | HTMLButtonElement>>('field');

  constructor() {
    afterRenderEffect(() => {
      const menu = this.menu()?.nativeElement;
      if (!menu || !this.menuBoundary()) return;
      const option = menu.querySelector<HTMLElement>('#' + this.optionId(this.active()));
      if (!option) return;
      // Only scroll the options, keeping the editor and its live preview in place.
      if (option.offsetTop < menu.scrollTop) menu.scrollTop = option.offsetTop;
      else if (option.offsetTop + option.offsetHeight > menu.scrollTop + menu.clientHeight) {
        menu.scrollTop = option.offsetTop + option.offsetHeight - menu.clientHeight;
      }
    });
    effect(() => {
      if (this.disabled()) {
        untracked(() => this.close());
      }
    });
  }

  readonly selected = computed(
    () => this.options().find((option) => option.id === this.value()) ?? null,
  );

  readonly shownLabel = computed(() => this.selected()?.label ?? this.value() ?? '');

  readonly matches = computed(() => {
    const options = this.options();
    const sections = [...new Set(options.map((option) => option.section ?? ''))];
    const all = rankedByName(
      options,
      this.query(),
      (option) => `${option.label} ${option.keywords ?? ''} ${option.section ?? ''}`,
    ).sort(
      (left, right) => sections.indexOf(left.section ?? '') - sections.indexOf(right.section ?? ''),
    );
    if (!this.searchable()) return { shown: all, more: 0 };
    return { shown: all.slice(0, maxShown), more: Math.max(0, all.length - maxShown) };
  });

  optionId(index: number): string {
    return `${this.uid}-${index}`;
  }

  heading(index: number): string | null {
    const shown = this.matches().shown;
    const section = shown[index]?.section ?? '';
    return section !== '' && shown[index - 1]?.section !== section ? section : null;
  }

  show(): void {
    if (!this.open() && !this.disabled()) {
      const at = this.matches().shown.findIndex((option) => option.id === this.value());
      this.active.set(Math.max(0, at));
      const panel = this.menuBoundary()?.getBoundingClientRect();
      const field = this.field()?.nativeElement.getBoundingClientRect();
      if (panel && field) {
        const top = field.top - panel.top;
        const bottom = panel.bottom - field.bottom;
        this.above.set(top > bottom);
        this.room.set(Math.max(top, bottom));
      }
      this.opened.set(true);
    }
  }

  close(): void {
    this.opened.set(false);
    this.query.set('');
  }

  toggle(): void {
    this.field()?.nativeElement.focus();
    if (this.open()) {
      this.close();
    } else {
      this.show();
    }
  }

  onInput(event: Event): void {
    this.query.set(inputValue(event));
    this.active.set(0);
    this.opened.set(true);
  }

  onKeydown(event: KeyboardEvent): void {
    const count = this.matches().shown.length;
    this.active.set(Math.min(this.active(), Math.max(0, count - 1)));
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!this.open()) {
        this.show();
        return;
      }
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.active.set(count === 0 ? 0 : (this.active() + step + count) % count);
    } else if (event.key === 'Enter') {
      if (this.open()) {
        event.preventDefault();
        const option = this.matches().shown[this.active()];
        if (option !== undefined) {
          this.choose(option);
        }
      }
    } else if (event.key === 'Escape' && this.open()) {
      event.preventDefault();
      event.stopPropagation();
      this.close();
    }
  }

  onFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget;
    const host = (event.currentTarget as HTMLElement | null) ?? null;
    if (!(next instanceof Node) || host === null || !host.contains(next)) {
      this.close();
    }
  }

  choose(option: ComboOption): void {
    this.close();
    this.field()?.nativeElement.focus();
    if (option.id !== this.value()) {
      this.picked.emit(option.id);
    }
  }
}
