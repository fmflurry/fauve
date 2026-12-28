import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import {
  recapOutcomes,
  type CompanionResult,
  type RecapItem,
  type RecapOutcome,
} from '@fauve/shared';
import { RecapFacade } from '@/modules/bots/application/facades/recap.facade';
import { PlaceOpener } from '@/modules/bots/application/services/place-opener';
import { SheetDialog } from '@/modules/bots/presentation/sheet-dialog/sheet-dialog.component';
import { shortWhen } from '@/modules/bots/core/rules/short-when';

const labels: Record<RecapOutcome, string> = {
  get waiting() {
    return translate('Waiting for you');
  },
  failed: 'Failed',
  get finished() {
    return translate('Finished');
  },
};

@Component({
  selector: 'fauve-away-recap',
  imports: [SheetDialog],
  template: `
    @if (recap(); as told) {
      <div class="banner">
        <button type="button" class="tell" aria-haspopup="dialog" (click)="open.set(true)">
          <strong>{{ tr('While you were away') }}</strong>
          <small>{{ summary() }}</small>
        </button>
        <button
          type="button"
          class="icon"
          [attr.aria-label]="tr('Dismiss the recap')"
          (click)="dismiss()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" /></svg>
        </button>
      </div>
      @if (open()) {
        <fauve-sheet-dialog [heading]="tr('While you were away')" (closed)="open.set(false)">
          <p class="quiet">{{ tr('What changed since {0}.', when(told.since)) }}</p>
          <div class="rows">
            @for (group of groups(); track group.outcome) {
              <h3 [class]="group.outcome">{{ group.label }}</h3>
              <ul [attr.aria-label]="group.label">
                @for (item of group.items; track item.source + item.id) {
                  <li>
                    <button type="button" class="row" (click)="go(item)">
                      <strong>{{ item.title }}</strong>
                      <time [attr.datetime]="item.at">{{ when(item.at) }}</time>
                      <span class="excerpt">{{ detail(item) }}</span>
                    </button>
                  </li>
                }
              </ul>
            }
          </div>
          <button type="button" class="primary" (click)="dismiss()">
            {{ tr('Mark as seen') }}
          </button>
        </fauve-sheet-dialog>
      }
    }
  `,
  styleUrl: '../place-rows.css',
  styles: `
    :host:empty {
      display: none;
    }
    .banner {
      display: flex;
      align-items: center;
      padding-right: 0.35rem;
      border: 1px solid var(--line);
      border-radius: var(--slab);
      background: var(--bg-raised);
    }
    .tell {
      flex: 1;
      min-width: 0;
      padding: 0.6rem 0.7rem;
      border: 0;
      border-radius: inherit;
      background: transparent;
      text-align: left;
    }
    .tell strong {
      font-size: 0.88rem;
      font-weight: 600;
    }
    small {
      display: block;
      color: var(--muted);
      font-size: 0.8rem;
      font-variant-numeric: tabular-nums;
    }
    .icon svg {
      width: 1rem;
      height: 1rem;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
    }
    h3.waiting {
      color: var(--warn);
    }
    h3.failed {
      color: var(--red);
    }
    .primary {
      align-self: flex-end;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AwayRecap {
  protected readonly tr = translate;

  private readonly facade = inject(RecapFacade, { optional: true });
  private readonly opener = inject(PlaceOpener, { optional: true });

  protected readonly when = shortWhen;
  protected readonly open = signal(false);
  readonly presented = input<readonly CompanionResult[]>([]);
  protected readonly recap = computed(() => {
    const recap = this.facade?.recap();
    if (!recap || !this.presented().length) return recap ?? null;
    // Keep grouped runs and failures. A single delivery already has its own card at home.
    const items = recap.items.filter(
      (item) =>
        item.source !== 'routine' ||
        item.count > 1 ||
        !this.presented().some((result) => result.id === item.id),
    );
    if (!items.length) return null;
    const finished = recap.counts.finished - (recap.items.length - items.length);
    return { ...recap, items, counts: { ...recap.counts, finished } };
  });
  protected readonly summary = computed(() => {
    const counts = this.recap()?.counts;
    return recapOutcomes
      .filter((outcome) => (counts?.[outcome] ?? 0) > 0)
      .map((outcome) => `${counts?.[outcome]} ${outcome}`)
      .join(' · ');
  });
  protected readonly groups = computed(() =>
    recapOutcomes
      .map((outcome) => ({
        outcome,
        label: labels[outcome],
        items: (this.recap()?.items ?? []).filter((item) => item.outcome === outcome),
      }))
      .filter((group) => group.items.length > 0),
  );

  protected detail(item: RecapItem): string {
    const more =
      item.count > 1 ? `${item.count} ${item.source === 'routine' ? 'runs' : 'replies'}. ` : '';
    return `${more}${item.detail}`;
  }

  protected dismiss(): void {
    this.open.set(false);
    this.facade?.dismiss();
  }

  protected go(item: RecapItem): void {
    this.open.set(false);
    const kind = item.source === 'channel' || item.source === 'card' ? item.source : 'chat';
    const id = item.source === 'routine' || item.source === 'approval' ? null : item.id;
    this.opener?.openAfterDialog({ kind, placeId: item.placeId, id });
  }
}
