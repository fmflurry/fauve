import { HarnessLogo } from '../harness-logo.directive';
import { locale, translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  tokenUsageNoFilter,
  type TokenUsageFilter,
  type TokenUsagePeriod,
  type TokenUsageSession,
  type TokenUsageSessionPage,
} from '@fauve/shared/token-usage';
import type { Observable } from 'rxjs';
import {
  pagesFor,
  pagesToDrop,
  sessionPageSize,
  sessionWindow,
} from '@/modules/bots/core/rules/session-window';
import {
  nextSort,
  sessionId,
  sessionSorts,
  sortArrow,
  type UsageSort,
  type UsageSortKey,
} from '@/modules/bots/core/rules/token-usage-view';
import { TokenUsageFacade } from '@/modules/bots/application/facades/token-usage.facade';
import { UsageSessionEntry } from '@/modules/bots/presentation/usage-session-entry/usage-session-entry.component';

const overscan = 6;
const settleMs = 60;
const searchSettleMs = 250;

type Slot = { readonly index: number; readonly session: TokenUsageSession | null };

@Component({
  selector: 'fauve-usage-sessions-dialog',
  imports: [HarnessLogo, UsageSessionEntry],
  templateUrl: './usage-sessions-dialog.component.html',
  styleUrl: './usage-sessions-dialog.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UsageSessionsDialog {
  protected readonly tr = translate;

  private readonly facade = inject(TokenUsageFacade);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly viewport = viewChild<ElementRef<HTMLElement>>('viewport');

  readonly period = input.required<TokenUsagePeriod>();
  readonly filter = input<TokenUsageFilter>(tokenUsageNoFilter);
  readonly periodLabel = input('');
  readonly golems = input<readonly { readonly id: string; readonly name: string }[]>([]);
  readonly providers = input<readonly string[]>([]);
  readonly periodTotal = input<number | null>(null);
  readonly initialSort = input<UsageSort>({ key: 'tokens', descending: true });
  readonly closed = output<void>();

  readonly sorts = sessionSorts;
  readonly sort = linkedSignal(() => this.initialSort());
  readonly typed = signal('');
  readonly search = signal('');
  readonly botId = signal<string | null>(null);
  readonly provider = signal<string | null>(null);

  readonly total = signal<number | null>(null);
  readonly error = signal<string | null>(null);
  private readonly pages = signal<ReadonlyMap<number, readonly TokenUsageSession[]>>(new Map());
  private snapshot: number | null = null;
  private readonly pending = new Set<number>();
  private version = 0;

  readonly scrollTop = signal(0);
  readonly height = signal(480);
  readonly rowHeight = signal(54);
  readonly detail = signal(0);
  readonly expanded = signal<string | null>(null);
  private readonly openIndex = signal<number | null>(null);

  readonly window = computed(() =>
    sessionWindow({
      scrollTop: this.scrollTop(),
      viewport: this.height(),
      rowHeight: this.rowHeight(),
      total: this.total() ?? 0,
      open: this.openIndex(),
      detail: this.detail(),
      overscan,
    }),
  );
  readonly slots = computed<Slot[]>(() => {
    const { first, last } = this.window();
    const pages = this.pages();
    const slots: Slot[] = [];
    for (let index = first; index < last; index += 1) {
      const page = pages.get(Math.floor(index / sessionPageSize));
      slots.push({ index, session: page?.[index % sessionPageSize] ?? null });
    }
    return slots;
  });
  readonly count = computed(() => {
    const total = this.total();
    if (total === null) {
      return translate('Reading sessions…');
    }
    return total === 1
      ? translate('1 session')
      : translate('{0} sessions', total.toLocaleString(locale()));
  });
  readonly rowId = sessionId;

  constructor() {
    const destroy = inject(DestroyRef);
    let settle: ReturnType<typeof setTimeout> | undefined;
    let typing: ReturnType<typeof setTimeout> | undefined;
    destroy.onDestroy(() => {
      clearTimeout(settle);
      clearTimeout(typing);
      this.version += 1;
    });
    afterNextRender(() => {
      const dialog = this.dialog().nativeElement;
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }
      this.measure();
    });
    effect(() => {
      const query = {
        sort: this.sort(),
        search: this.search(),
        botId: this.botId(),
        provider: this.provider(),
        period: this.period(),
        filter: this.filter(),
      };
      untracked(() => this.restart(query.sort));
    });
    effect(() => {
      const { first, last } = this.window();
      const known = this.total() !== null;
      clearTimeout(settle);
      if (known) {
        settle = setTimeout(() => this.load(first, last), settleMs);
      }
    });
    effect(() => {
      const typed = this.typed();
      clearTimeout(typing);
      typing = setTimeout(() => this.search.set(typed.trim()), searchSettleMs);
    });
    afterRenderEffect({ read: () => this.measure() });
  }

  sortBy(key: UsageSortKey): void {
    this.sort.update((current) => nextSort(current, key));
  }

  arrow(key: UsageSortKey): string {
    return sortArrow(this.sort(), key);
  }

  onScroll(): void {
    this.scrollTop.set(this.viewport()?.nativeElement.scrollTop ?? 0);
  }

  onSearch(event: Event): void {
    const target = event.target;
    if (target instanceof HTMLInputElement) {
      this.typed.set(target.value);
    }
  }

  onGolem(event: Event): void {
    this.botId.set(selected(event));
  }

  onProvider(event: Event): void {
    this.provider.set(selected(event));
  }

  toggle(session: TokenUsageSession, index: number): void {
    const id = sessionId(session);
    if (this.expanded() === id) {
      this.collapse();
      return;
    }
    this.expanded.set(id);
    this.openIndex.set(index);
  }

  collapse(): void {
    this.expanded.set(null);
    this.openIndex.set(null);
    this.detail.set(0);
  }

  close(): void {
    const dialog = this.dialog().nativeElement;
    if (typeof dialog.close === 'function') {
      dialog.close();
    } else {
      this.closed.emit();
    }
  }

  backdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) {
      this.close();
    }
  }

  private restart(sort: UsageSort): void {
    this.version += 1;
    this.pending.clear();
    this.snapshot = null;
    this.pages.set(new Map());
    this.total.set(null);
    this.error.set(null);
    this.collapse();
    this.scrollTop.set(0);
    const viewport = this.viewport()?.nativeElement;
    if (viewport !== undefined) {
      viewport.scrollTop = 0;
    }
    this.fetch(0, sort);
  }

  private load(first: number, last: number): void {
    const sort = this.sort();
    const wanted = pagesFor(first, last);
    for (const page of wanted) {
      this.fetch(page, sort);
    }
    const center = wanted[Math.floor(wanted.length / 2)] ?? 0;
    const drop = pagesToDrop(this.pages().keys(), center);
    if (drop.length > 0) {
      this.pages.update((pages) => {
        const kept = new Map(pages);
        for (const page of drop) {
          kept.delete(page);
        }
        return kept;
      });
    }
  }

  private fetch(page: number, sort: UsageSort): void {
    if (this.pending.has(page) || this.pages().has(page)) {
      return;
    }
    const version = this.version;
    this.pending.add(page);
    this.request(page, sort)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (answer) => {
          if (version !== this.version) {
            return;
          }
          this.pending.delete(page);
          this.snapshot ??= answer.snapshot;
          this.total.set(answer.total);
          this.pages.update((pages) => new Map(pages).set(page, answer.sessions));
        },
        error: (error: unknown) => {
          if (version !== this.version) {
            return;
          }
          this.pending.delete(page);
          this.error.set(
            error instanceof Error ? error.message : translate('Could not read the sessions'),
          );
        },
      });
  }

  private request(page: number, sort: UsageSort): Observable<TokenUsageSessionPage> {
    return this.facade.sessions({
      period: this.period(),
      sort: sort.key,
      descending: sort.descending,
      offset: page * sessionPageSize,
      limit: sessionPageSize,
      search: this.search(),
      botId: this.botId(),
      provider: this.provider(),
      type: this.filter().type,
      golems: this.filter().golems,
      snapshot: this.snapshot,
    });
  }

  private measure(): void {
    const viewport = this.viewport()?.nativeElement;
    if (viewport === undefined) {
      return;
    }
    if (viewport.clientHeight > 0 && viewport.clientHeight !== this.height()) {
      this.height.set(viewport.clientHeight);
    }
    const row = viewport.querySelector<HTMLElement>('[data-session-toggle]');
    if (row !== null && row.offsetHeight > 0 && row.offsetHeight !== this.rowHeight()) {
      this.rowHeight.set(row.offsetHeight);
    }
    const open = viewport.querySelector<HTMLElement>('[data-session-detail]');
    const detail = open?.offsetHeight ?? 0;
    if (open !== null && detail !== this.detail()) {
      this.detail.set(detail);
    }
  }
}

function selected(event: Event): string | null {
  const target = event.target;
  return target instanceof HTMLSelectElement && target.value.length > 0 ? target.value : null;
}
