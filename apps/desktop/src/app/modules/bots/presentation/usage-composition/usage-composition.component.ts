import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { TokenUsageTotals } from '@fauve/shared/token-usage';
import {
  cacheHitOf,
  donutArcs,
  partsOf,
  percent,
  usageParts,
} from '@/modules/bots/core/rules/token-usage-charts';
import { exactTokens, formatTokens } from '@/modules/bots/core/rules/token-usage-view';

const radius = 44;
const length = 2 * Math.PI * radius;
const tones = {
  input: 'var(--s1)',
  output: 'var(--s2)',
  cacheRead: 'var(--s3)',
  cacheWrite: 'var(--s4)',
};

@Component({
  selector: 'fauve-usage-composition',
  template: `
    <h3 class="group">{{ tr('Token mix') }}</h3>
    <div class="body">
      <svg class="donut" viewBox="0 0 100 100" role="img" [attr.aria-label]="summary()">
        <circle class="track" cx="50" cy="50" [attr.r]="radius" />
        @for (arc of arcs(); track arc.part) {
          <circle
            class="arc"
            cx="50"
            cy="50"
            [attr.r]="radius"
            [attr.stroke]="arc.tone"
            [attr.stroke-dasharray]="arc.dash"
            [attr.stroke-dashoffset]="arc.offset"
          >
            <title>{{ arc.label }}: {{ format(arc.value) }} ({{ pct(arc.share) }})</title>
          </circle>
        }
        <title>{{ tr('Cache hit rate is cache reads divided by all prompt tokens.') }}</title>
        <text x="50" y="50" class="big">{{ hit() }}</text>
        <text x="50" y="62" class="small">{{ tr('cache hit') }}</text>
      </svg>
      <ul class="legend">
        @for (arc of breakdown(); track arc.part) {
          <li [attr.data-part]="arc.part">
            <span class="swatch" [style.background]="arc.tone"></span>
            <span class="name">{{ arc.label }}</span>
            <span class="value" [title]="exact(arc.value)">{{ format(arc.value) }}</span>
            <span class="share">{{ pct(arc.share) }}</span>
          </li>
        }
      </ul>
    </div>
  `,
  styleUrls: ['../usage-controls.css', './usage-composition.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UsageComposition {
  protected readonly tr = translate;

  readonly totals = input.required<TokenUsageTotals>();
  readonly radius = radius;

  readonly arcs = computed(() =>
    donutArcs(partsOf(this.totals()), length).map((arc) => ({ ...arc, tone: tones[arc.part] })),
  );
  readonly breakdown = computed(() => {
    const totals = this.totals();
    return usageParts.map(({ part, label }) => {
      const value = totals[`${part}Tokens`];
      const share = this.arcs().find((arc) => arc.part === part)?.share;
      return { part, label, value, tone: tones[part], share: share ?? (value === 0 ? 0 : null) };
    });
  });
  readonly hit = computed(() => percent(cacheHitOf(this.totals())));
  readonly summary = computed(() =>
    translate(
      'Token mix: {0}; cache hit {1}',
      this.arcs()
        .map((arc) => `${arc.label} ${percent(arc.share)}`)
        .join(', '),
      this.hit(),
    ),
  );
  readonly format = formatTokens;
  readonly exact = exactTokens;
  readonly pct = percent;
}
