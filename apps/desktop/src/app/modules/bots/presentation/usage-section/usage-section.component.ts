import { locale, translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import {
  tokenUsagePeriods,
  type TokenUsageHour,
  type TokenUsagePeriod,
  type TokenUsageSession,
  type TokenUsageType,
} from '@fauve/shared/token-usage';
import { GatewayConnection } from '@/connection/gateway-connection';
import type { ChipBot } from '@/modules/bots/core/rules/chip-bots';
import {
  TokenUsageFacade,
  todaySessionLimit,
} from '@/modules/bots/application/facades/token-usage.facade';
import { tokenUsageProviders } from '@/modules/bots/usage.providers';
import {
  kindSlot,
  shareRows,
  slotFor,
  usageTimeline,
} from '@/modules/bots/core/rules/token-usage-charts';
import {
  kindLabel,
  nextSort,
  sessionId,
  sessionSorts,
  sortArrow,
  toggleSession,
  unknownNote,
  type UsageSortKey,
} from '@/modules/bots/core/rules/token-usage-view';
import {
  isUsageFiltered,
  usageFilterSummary,
  usageGolemChoices,
} from '@/modules/bots/core/rules/usage-filter';
import { ProviderUsagePanel } from '../provider-usage/provider-usage.component';
import { UsageFilterBar } from '@/modules/bots/presentation/usage-filter-bar/usage-filter-bar.component';
import { UsageGolemFilter } from '@/modules/bots/presentation/usage-golem-filter/usage-golem-filter.component';
import { UsageComposition } from '@/modules/bots/presentation/usage-composition/usage-composition.component';
import { UsageHeatmap } from '@/modules/bots/presentation/usage-heatmap/usage-heatmap.component';
import { UsageKpis } from '@/modules/bots/presentation/usage-kpis/usage-kpis.component';
import { UsageRanking } from '@/modules/bots/presentation/usage-ranking/usage-ranking.component';
import { UsageSessionEntry } from '@/modules/bots/presentation/usage-session-entry/usage-session-entry.component';
import { UsageSessionsDialog } from '@/modules/bots/presentation/usage-sessions-dialog/usage-sessions-dialog.component';
import { UsageTimeline } from '@/modules/bots/presentation/usage-timeline/usage-timeline.component';

function periodLabel(period: TokenUsagePeriod): string {
  if (period === '7d') return translate('7 days');
  if (period === '30d') return translate('30 days');
  return translate('All time');
}

@Component({
  selector: 'fauve-usage-section',
  imports: [
    ProviderUsagePanel,
    UsageComposition,
    UsageFilterBar,
    UsageGolemFilter,
    UsageHeatmap,
    UsageKpis,
    UsageRanking,
    UsageSessionEntry,
    UsageSessionsDialog,
    UsageTimeline,
  ],
  providers: tokenUsageProviders(),
  templateUrl: './usage-section.component.html',
  styleUrls: ['../usage-controls.css', './usage-section.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UsageSection {
  protected readonly tr = translate;
  protected readonly locale = locale;

  private readonly facade = inject(TokenUsageFacade);
  readonly golemLooks = input<readonly ChipBot[]>([]);

  readonly periods = computed(() =>
    tokenUsagePeriods.map((id) => ({ id, label: periodLabel(id) })),
  );
  readonly period = this.facade.period;
  readonly report = this.facade.report;
  readonly loading = this.facade.loading;
  readonly error = this.facade.error;
  readonly forbidden = this.facade.forbidden;
  readonly today = this.facade.today;
  readonly todayLoading = this.facade.todayLoading;
  readonly todayError = this.facade.todayError;
  readonly sort = this.facade.todaySort;
  readonly filter = this.facade.filter;
  readonly filtered = computed(() => isUsageFiltered(this.filter()));
  readonly golemChoices = computed(() =>
    usageGolemChoices(this.report()?.byGolem ?? [], this.filter().golems, this.golemLooks()),
  );
  readonly filterSummary = computed(() => usageFilterSummary(this.filter(), this.golemChoices()));
  readonly sorts = sessionSorts;
  readonly todayLimit = todaySessionLimit;
  readonly expanded = signal<string | null>(null);
  readonly showAll = signal(false);

  readonly totals = computed(() => this.report()?.totals ?? null);
  readonly periodLabel = computed(() => periodLabel(this.period()));
  readonly note = computed(() => {
    const totals = this.totals();
    return totals === null ? null : unknownNote(totals);
  });
  readonly now = computed(() => {
    const to = this.report()?.to;
    const at = to === undefined ? new Date() : new Date(to);
    return Number.isNaN(at.getTime()) ? new Date() : at;
  });
  readonly hours = computed<readonly TokenUsageHour[]>(() => {
    const report = this.report();
    if (report === null) {
      return [];
    }
    if (report.hourly.length > 0 || report.daily.length === 0) {
      return report.hourly;
    }
    return report.daily.map(({ day, ...totals }) => ({ ...totals, hour: `${day}T12` }));
  });
  readonly days = computed(() => {
    const report = this.report();
    return report === null
      ? []
      : usageTimeline(this.hours(), report.period, report.from, this.now(), 'day');
  });
  readonly providerRows = computed(() =>
    shareRows(
      (this.report()?.byProvider ?? []).map((row) => ({
        id: row.provider,
        label: row.provider,
        detail: turns(row.turns),
        total: row.totalTokens,
        slot: slotFor(row.provider),
      })),
    ),
  );
  readonly kindRows = computed(() =>
    shareRows(
      (this.report()?.byKind ?? []).map((row) => ({
        id: row.kind,
        label: kindLabel(row.kind),
        detail: `${count(row.sessions, 'session')} · ${turns(row.turns)}`,
        total: row.totalTokens,
        slot: kindSlot(row.kind),
      })),
    ),
  );
  readonly topRows = computed(() =>
    shareRows(
      (this.report()?.sessions ?? []).slice(0, 6).map((row) => ({
        id: sessionId(row),
        label: row.title,
        detail: `${row.golemName} · ${kindLabel(row.kind)}`,
        total: row.totalTokens,
        slot: 1,
      })),
      this.totals()?.totalTokens ?? null,
    ),
  );
  readonly golems = computed(() =>
    this.golemChoices()
      .filter((golem) => this.filter().golems.length === 0 || golem.picked)
      .map((golem) => ({ id: golem.id, name: golem.name })),
  );
  readonly providers = computed(() => (this.report()?.byProvider ?? []).map((row) => row.provider));
  readonly todayCount = computed(() => {
    const total = this.today()?.total;
    return total === undefined ? '' : count(total, 'session');
  });

  readonly rowId = sessionId;

  constructor() {
    const connection = inject(GatewayConnection);
    effect(() => {
      const server = connection.activeId();
      untracked(() => {
        this.showAll.set(false);
        this.facade.useServer(server);
        this.facade.reset();
        this.facade.reload();
      });
    });
  }

  choose(period: TokenUsagePeriod): void {
    this.facade.choose(period);
  }

  chooseType(type: TokenUsageType): void {
    this.facade.chooseType(type);
  }

  toggleGolem(id: string): void {
    this.facade.toggleGolem(id);
  }

  allGolems(): void {
    this.facade.allGolems();
  }

  clearFilter(): void {
    this.facade.clearFilter();
  }

  sortBy(key: UsageSortKey): void {
    this.facade.sortToday(nextSort(this.sort(), key));
  }

  arrow(key: UsageSortKey): string {
    return sortArrow(this.sort(), key);
  }

  toggle(session: TokenUsageSession): void {
    this.expanded.update((open) => toggleSession(open, sessionId(session)));
  }

  collapse(): void {
    this.expanded.set(null);
  }

  openAll(): void {
    this.showAll.set(true);
  }

  closeAll(): void {
    this.showAll.set(false);
  }
}

function count(value: number, noun: string): string {
  const n = value.toLocaleString(locale());
  if (noun === 'session')
    return value === 1 ? translate('1 session') : translate('{0} sessions', n);
  return value === 1 ? translate('1 turn') : translate('{0} turns', n);
}

function turns(value: number): string {
  return count(value, 'turn');
}
