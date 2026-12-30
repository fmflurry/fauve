import type { CompanionFace } from '../../application/facades/companion.facade';
import { CompanionPortrait } from './companion-portrait.component';
import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { placeKinds, type PlaceKind } from '@fauve/shared';
import { placeNames } from '@/modules/bots/core/rules/places';

/** The ways out of the golem's home, and back to it. */
@Component({
  selector: 'fauve-companion-dock',
  imports: [CompanionPortrait],
  template: `
    <nav [attr.aria-label]="tr('Places')">
      <button
        type="button"
        class="home"
        [attr.aria-current]="open() === null ? 'page' : null"
        [title]="face()?.name ?? tr('Home')"
        (click)="chosen.emit(null)"
      >
        @if (face(); as agent) {
          <fauve-companion-portrait
            aria-hidden="true"
            [botId]="agent.id"
            [appearance]="agent.appearance ?? null"
          />
          <span>{{ agent.name }}</span>
        } @else {
          <span>{{ tr('Home') }}</span>
        }
      </button>
      @for (kind of kinds; track kind) {
        <button
          type="button"
          [attr.aria-current]="open() === kind ? 'page' : null"
          [title]="names[kind]"
          (click)="chosen.emit(kind)"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="icons[kind]" /></svg>
          <span>{{ names[kind] }}</span>
        </button>
      }
    </nav>
  `,
  styleUrl: './companion-dock.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompanionDock {
  protected readonly tr = translate;

  readonly face = input.required<CompanionFace | null>();
  readonly open = input<PlaceKind | null>(null);
  readonly chosen = output<PlaceKind | null>();

  protected readonly kinds = placeKinds;
  protected readonly names = placeNames;
  protected readonly icons: Readonly<Record<PlaceKind, string>> = {
    threads:
      'M7 8v6a4 4 0 0 0 4 4h3M7 3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5M9.5 5.5H17M14 15h7v6h-7z',
    boards: 'M4 4.5h4.5v15H4zM10.5 4.5H15v10.5h-4.5zM17 4.5h3.5v7H17z',
    channels: 'M5 4h14q3 0 3 3v7q0 3-3 3h-8l-5 4v-4H5q-3 0-3-3V7q0-3 3-3zM7 9h10M7 12.5h6',
    sketches: 'M4 20l4-1L19 8a2.1 2.1 0 0 0-3-3L5 16zM14 6.5l3.5 3.5',
    plugins:
      'M4 5h5.5a2.5 2.5 0 1 1 5 0H19v5.5a2.5 2.5 0 1 1 0 5V20h-4.5a2.5 2.5 0 1 0-5 0H4v-4.5a2.5 2.5 0 1 0 0-5Z',
  };
}
