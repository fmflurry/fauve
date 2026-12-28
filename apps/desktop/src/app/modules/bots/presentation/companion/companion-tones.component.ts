import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { toneColor, toneOf, type Tone, type ToneRange } from '@/modules/bots/core/rules/tones';
import { inputValue } from '@/modules/bots/presentation/input-value';
import type { NamedColor } from './forge-choices';

/** One color of the golem: a few that suit it, or one the owner mixes. */
@Component({
  selector: 'fauve-companion-tones',
  template: `
    <fieldset>
      <legend>
        {{ label() }} <b>{{ chosen()?.name ?? tr('Your own') }}</b>
      </legend>
      <div class="tones" [class.lit]="lit()">
        @for (tone of tones(); track tone.color) {
          <button
            type="button"
            [style.--tone]="tone.color"
            [attr.aria-label]="label() + ': ' + tone.name"
            [title]="tone.name"
            [attr.aria-pressed]="value() === tone.color"
            (click)="pick(tone.color)"
          ></button>
        }
        <button
          type="button"
          class="mix"
          [class.own]="chosen() === null"
          [style.--tone]="value()"
          [attr.aria-label]="tr('{0}: mix your own', label())"
          [title]="tr('Mix your own')"
          [attr.aria-expanded]="mixing()"
          (click)="mixing.set(!mixing())"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 8h9m5 0h2M4 16h2m5 0h9" />
            <circle cx="15.5" cy="8" r="2.4" />
            <circle cx="8.5" cy="16" r="2.4" />
          </svg>
        </button>
      </div>
      @if (mixing()) {
        <div class="mixer">
          <input
            type="range"
            min="0"
            max="360"
            [attr.aria-label]="tr('{0} hue', label())"
            [style.--track]="hues()"
            [style.--tone]="value()"
            [value]="tone().hue"
            (input)="mix({ hue: number($event) })"
          />
          <input
            type="range"
            min="0"
            max="100"
            [attr.aria-label]="tr('{0} shade', label())"
            [style.--track]="shades()"
            [style.--tone]="value()"
            [value]="tone().shade"
            (input)="mix({ shade: number($event) })"
          />
        </div>
      }
    </fieldset>
  `,
  styleUrls: ['./companion-forge.fields.css', './companion-tones.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompanionTones {
  protected readonly tr = translate;

  readonly label = input.required<string>();
  readonly value = input.required<string>();
  readonly tones = input.required<readonly NamedColor[]>();
  readonly range = input.required<ToneRange>();
  /** A light rather than a surface. */
  readonly lit = input(false);
  readonly picked = output<string>();

  protected readonly mixing = signal(false);
  protected readonly chosen = computed(
    () => this.tones().find((tone) => tone.color === this.value()) ?? null,
  );
  /** Kept as it was moved: a gray has no hue to read back. */
  protected readonly tone = linkedSignal<string, Tone>({
    source: this.value,
    computation: (value, before) =>
      before !== undefined && toneColor(before.value, this.range()) === value
        ? before.value
        : toneOf(value, this.range()),
  });
  protected readonly hues = computed(() =>
    gradient(
      [0, 60, 120, 180, 240, 300, 360].map((hue) => ({ ...this.tone(), hue })),
      this.range(),
    ),
  );
  protected readonly shades = computed(() =>
    gradient(
      [0, 50, 100].map((shade) => ({ ...this.tone(), shade })),
      this.range(),
    ),
  );

  protected pick(color: string): void {
    this.picked.emit(color);
  }

  protected mix(change: Partial<Tone>): void {
    const tone = { ...this.tone(), ...change };
    this.tone.set(tone);
    this.picked.emit(toneColor(tone, this.range()));
  }

  protected number(event: Event): number {
    return Number(inputValue(event));
  }
}

function gradient(tones: readonly Tone[], range: ToneRange): string {
  return `linear-gradient(90deg, ${tones.map((tone) => toneColor(tone, range)).join(', ')})`;
}
