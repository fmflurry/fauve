import { translate } from '@/core/i18n';
import { agendaId } from '@fauve/shared';
import { PluginMark } from '../places/plugin-mark.component';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

export type PluginTile = {
  readonly id: string;
  readonly name: string;
  readonly mark: string;
  readonly about: string;
  readonly note: string;
  readonly color: string;
};

/** The plugins as small tools the companion holds ready. */
@Component({
  selector: 'fauve-plugin-shelf',
  imports: [PluginMark, RouterLink],
  template: `
    <header class="top">
      <h1>Plugins</h1>
      <a class="manage" routerLink="/settings" [queryParams]="{ section: 'plugins' }">
        {{ tr('Manage plugins') }}
      </a>
    </header>
    <ul>
      @for (tile of tiles(); track tile.id) {
        <li>
          <a
            class="tile plugin-stone"
            routerLink="/plugins"
            [queryParams]="{ plugin: tile.id }"
            [style.--tint]="tile.color"
          >
            <span class="mark" aria-hidden="true">
              @if (tile.id === 'shopping' || tile.id === agendaId) {
                <fauve-plugin-mark [kind]="tile.id" />
              } @else {
                {{ tile.mark }}
              }
            </span>
            <strong>{{ tile.name }}</strong>
            @if (tile.note) {
              <p>{{ tile.note }}</p>
            }
            <span class="foot">{{ tile.about }}</span>
          </a>
        </li>
      }
      <li>
        <a
          class="tile fresh"
          routerLink="/settings"
          [queryParams]="{ section: 'plugins' }"
          fragment="create-plugin"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          {{ tr('Create a plugin') }}
        </a>
      </li>
    </ul>
  `,
  styles: `
    .mark {
      display: grid;
      place-items: center;
      width: 3rem;
      height: 3rem;
      border-radius: 1rem;
      background: color-mix(in srgb, var(--tint) 18%, transparent);
      color: var(--tint);
      font-size: 1.5rem;
      font-family: var(--voice);
      font-weight: 650;
    }

    .manage {
      padding: 0.5rem 0.95rem;
      border: 1px solid var(--stone-edge);
      border-radius: var(--pebble);
      background: var(--stone-fill);
      color: var(--muted);
      font-size: 0.84rem;
      text-decoration: none;
    }

    @container (max-width: 34rem) {
      .top h1 {
        flex-basis: auto;
      }

      .manage {
        display: inline-flex;
        align-items: center;
        min-height: 44px;
      }

      ul {
        gap: 0.65rem;
      }

      li .tile {
        min-height: 4rem;
        padding: 0.85rem;
        border-radius: 1.15rem;
      }

      .tile:not(.fresh) {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr);
        gap: 0.25rem 0.8rem;
      }

      .mark {
        grid-row: 1 / span 3;
        align-self: center;
      }

      .tile .foot {
        min-height: 0;
      }
    }

    .manage:hover {
      background: var(--stone-lit);
      color: var(--text);
    }
  `,
  styleUrls: ['./shelf.css', './plugin-stone.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PluginShelf {
  protected readonly tr = translate;

  readonly agendaId = agendaId;
  readonly tiles = input.required<readonly PluginTile[]>();
}
