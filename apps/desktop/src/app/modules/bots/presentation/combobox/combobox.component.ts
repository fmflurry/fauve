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
  viewChildren,
} from '@angular/core';
import { foldedNameMatch, foldText, searchWords } from '@/modules/bots/core/rules/name-search';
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
  private readonly rows = viewChildren<ElementRef<HTMLLIElement>>('row');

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
    // Keep typing and pointer movement local so they don't recheck a long chat.
    effect((cleanup) => {
      const field: HTMLElement | undefined = this.field()?.nativeElement;
      if (!field) return;
      const listeners = new AbortController();
      const options = { signal: listeners.signal };
      field.addEventListener('keydown', (event) => this.onKeydown(event), options);
      if (field instanceof HTMLInputElement) {
        field.addEventListener('focus', () => this.show(), options);
        field.addEventListener('click', () => this.show(), options);
        field.addEventListener('input', (event) => this.onInput(event), options);
      }
      cleanup(() => listeners.abort());
    });
    effect((cleanup) => {
      const rows = this.rows();
      if (!rows.length) return;
      const listeners = new AbortController();
      const options = { signal: listeners.signal };
      rows.forEach(({ nativeElement }, index) => {
        nativeElement.addEventListener('mousemove', () => this.active.set(index), options);
        nativeElement.addEventListener('mousedown', (event) => event.preventDefault(), options);
      });
      cleanup(() => listeners.abort());
    });
  }

  readonly selected = computed(
    () => this.options().find((option) => option.id === this.value()) ?? null,
  );

  readonly shownLabel = computed(() => this.selected()?.label ?? this.value() ?? '');

  private readonly sections = computed(() => {
    const groups = new Map<string, ComboOption[]>();
    for (const option of this.options()) {
      const key = option.section ?? '';
      const group = groups.get(key);
      if (group) group.push(option);
      else groups.set(key, [option]);
    }
    return [...groups.values()];
  });

  // Only fold the catalog once, and only if the user actually searches.
  private readonly index = computed(() =>
    this.sections().map((group) =>
      group.map((option) => ({
        option,
        name: foldText(`${option.label} ${option.keywords ?? ''} ${option.section ?? ''}`),
      })),
    ),
  );

  readonly matches = computed(() => {
    if (!this.searchable()) return { shown: this.sections().flat(), more: 0 };
    const words = searchWords(this.query());
    const shown: ComboOption[] = [];
    if (words.length === 0) {
      for (const group of this.sections()) {
        shown.push(...group.slice(0, maxShown - shown.length));
        if (shown.length === maxShown) break;
      }
      return { shown, more: this.options().length - shown.length };
    }

    let total = 0;
    for (const group of this.index()) {
      // Scores range from zero to twice the number of words. Keep ties in
      // catalog order and count matches even after the visible slots fill.
      const slots = maxShown - shown.length;
      const byRank: ComboOption[][] = [];
      for (const { option, name } of group) {
        const rank = foldedNameMatch(name, words);
        if (rank === null) continue;
        total++;
        if (!slots) continue;
        const bucket = (byRank[rank] ??= []);
        if (bucket.length < slots) bucket.push(option);
      }
      for (const bucket of byRank) {
        if (bucket) shown.push(...bucket.slice(0, maxShown - shown.length));
        if (shown.length === maxShown) break;
      }
    }
    return { shown, more: total - shown.length };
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
      // Input can arrive before Angular's next frame, especially when pasting.
      // Clear the displayed selection before the browser inserts the query.
      const field = this.field()?.nativeElement;
      if (field instanceof HTMLInputElement) field.value = '';
      const at = this.matches().shown.findIndex((option) => option.id === this.value());
      this.active.set(Math.max(0, at));
      const panel = this.menuBoundary()?.getBoundingClientRect();
      if (panel && field) {
        const bounds = field.getBoundingClientRect();
        const top = bounds.top - panel.top;
        const bottom = panel.bottom - bounds.bottom;
        this.above.set(top > bottom);
        this.room.set(Math.max(top, bottom));
      }
      this.opened.set(true);
    }
  }

  close(): void {
    // Opening and closing in the same frame leaves the value binding unchanged.
    const field = this.field()?.nativeElement;
    if (this.opened() && field instanceof HTMLInputElement) field.value = this.shownLabel();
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

  private onInput(event: Event): void {
    this.query.set(inputValue(event));
    this.active.set(0);
    this.opened.set(true);
  }

  private onKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!this.open()) {
        this.show();
        return;
      }
      const count = this.matches().shown.length;
      const current = Math.min(this.active(), count - 1);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.active.set(count === 0 ? 0 : (current + step + count) % count);
    } else if (event.key === 'Enter') {
      if (this.open()) {
        event.preventDefault();
        const shown = this.matches().shown;
        const option = shown[Math.min(this.active(), shown.length - 1)];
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
