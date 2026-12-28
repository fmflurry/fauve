import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input, linkedSignal } from '@angular/core';
import type { TokenUsageHour, TokenUsagePeriod } from '@fauve/shared/token-usage';
import {
  defaultTimelineMode,
  niceCeiling,
  usageParts,
  usageTimeline,
  type TimelineMode,
  type UsageBucket,
} from '@/modules/bots/core/rules/token-usage-charts';
import { exactTokens, formatTokens } from '@/modules/bots/core/rules/token-usage-view';

const partTone: Record<(typeof usageParts)[number]['part'], string> = {
  input: 'var(--s1)',
  output: 'var(--s2)',
  cacheRead: 'var(--s3)',
  cacheWrite: 'var(--s4)',
};

@Component({
  selector: 'fauve-usage-timeline',
  templateUrl: './usage-timeline.component.html',
  styleUrls: ['../usage-controls.css', './usage-timeline.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UsageTimeline {
  protected readonly tr = translate;

  readonly hourly = input.required<readonly TokenUsageHour[]>();
  readonly period = input.required<TokenUsagePeriod>();
  readonly from = input<string | null>(null);
  readonly now = input.required<Date>();

  readonly modes: readonly { readonly id: TimelineMode; readonly label: string }[] = [
    {
      id: 'day',
      get label() {
        return translate('By day');
      },
    },
    {
      id: 'hour',
      get label() {
        return translate('Today by hour');
      },
    },
  ];
  readonly mode = linkedSignal(() => defaultTimelineMode(this.hourly(), this.now()));
  readonly parts = usageParts.map((entry) => ({ ...entry, tone: partTone[entry.part] }));

  readonly periodBuckets = computed<UsageBucket[]>(() =>
    usageTimeline(this.hourly(), this.period(), this.from(), this.now(), this.mode()),
  );
  readonly earlierDays = computed(() => {
    const days = this.periodBuckets();
    if (this.mode() !== 'day' || this.period() !== '30d') {
      return 0;
    }
    const first = days.findIndex((day) => day.turns > 0);
    return first >= days.length / 3 ? Math.max(0, Math.min(first, days.length - 7)) : 0;
  });
  readonly expanded = linkedSignal({ source: this.periodBuckets, computation: () => false });
  readonly buckets = computed(() =>
    this.periodBuckets().slice(this.expanded() ? 0 : this.earlierDays()),
  );
  readonly top = computed(() =>
    niceCeiling(this.buckets().reduce((max, bucket) => Math.max(max, bucket.total), 0)),
  );
  readonly sums = computed(() => {
    const buckets = this.buckets();
    return this.parts.map((entry) => ({
      ...entry,
      value: buckets.reduce((sum, bucket) => sum + bucket[entry.part], 0),
    }));
  });
  readonly columns = computed(() => {
    const top = this.top();
    return this.buckets().map((bucket) => ({
      ...bucket,
      segments: this.parts
        .filter((entry) => bucket[entry.part] > 0)
        .map((entry) => ({
          part: entry.part,
          tone: entry.tone,
          height: top <= 0 ? 0 : (bucket[entry.part] / top) * 100,
        })),
      tip: tip(bucket),
    }));
  });
  readonly ticks = computed(() => {
    const buckets = this.buckets();
    if (buckets.length === 0) {
      return [];
    }
    const steps = Math.min(7, buckets.length - 1);
    const picks = Array.from({ length: steps + 1 }, (_, i) =>
      Math.round((i * (buckets.length - 1)) / Math.max(steps, 1)),
    );
    return picks.map((index, i) => ({
      minor: i !== 0 && i !== steps && i !== Math.floor(steps / 2),
      label: buckets[index]?.label.replace('Week of ', '') ?? '',
      left: ((index + 0.5) / buckets.length) * 100,
    }));
  });
  readonly format = formatTokens;
  readonly exact = exactTokens;

  choose(mode: TimelineMode): void {
    this.mode.set(mode);
  }
}

function tip(bucket: UsageBucket): string {
  const lines = usageParts
    .filter(({ part }) => bucket[part] > 0)
    .map(({ part, label }) => `${label}: ${formatTokens(bucket[part])}`);
  const turns = bucket.turns === 1 ? '1 turn' : `${bucket.turns} turns`;
  return [`${bucket.label} · ${formatTokens(bucket.total)} · ${turns}`, ...lines].join('\n');
}
