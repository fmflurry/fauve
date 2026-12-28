import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  HomeViewState,
  InHome,
  homeViewPath,
  type HomeView,
} from '@/modules/bots/core/rules/home-view';

import { mascotAppearance } from '@fauve/shared';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { CompanionPortrait } from '@/modules/bots/presentation/companion/companion-portrait.component';
import { firstLook } from '@/modules/bots/presentation/companion/forge-choices';

export type WorkspaceView = HomeView;

const entries: readonly { readonly view: HomeView; readonly label: string }[] = [
  {
    view: 'golems',
    get label() {
      return translate('Agents');
    },
  },
  {
    view: 'boards',
    get label() {
      return translate('Boards');
    },
  },
  {
    view: 'sketches',
    get label() {
      return translate('Sketches');
    },
  },
  {
    view: 'channels',
    get label() {
      return translate('Channels');
    },
  },
  { view: 'plugins', label: 'Plugins' },
];

@Component({
  selector: 'fauve-workspace-switch',
  imports: [CompanionPortrait, RouterLink],
  template: `
    @if (door(); as door) {
      <a class="door" routerLink="/" [style.--glow]="door.light" (click)="home.meet()">
        <fauve-companion-portrait [botId]="door.seed" [appearance]="door.look" />
        <span>{{ door.label }}</span>
      </a>
    }
    @if (!golemsOnly()) {
      <nav class="switch" [attr.aria-label]="tr('Views')">
        @for (entry of entries; track entry.view) {
          <a
            [routerLink]="inHome ? '/' : path(entry.view)"
            [attr.aria-current]="current() === entry.view ? 'page' : null"
            (click)="pick(entry.view)"
          >
            @switch (entry.view) {
              @case ('golems') {
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="3" y="6" width="18" height="14" rx="4" />
                  <path d="M8.5 11v3m7-3v3M12 6V3M1 12v3m22-3v3" />
                </svg>
              }
              @case ('boards') {
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M3 4h4v16H3zM10 4h4v11h-4zM17 4h4v7h-4z" />
                </svg>
              }
              @case ('sketches') {
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 20l4-1 11-11a2.1 2.1 0 0 0-3-3L5 16z" />
                  <path d="M14 6l4 4" />
                </svg>
              }
              @case ('plugins') {
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    d="M3 4h6a3 3 0 1 1 6 0h4v6a3 3 0 1 1 0 6v4h-6a3 3 0 1 0-6 0H3v-6a3 3 0 1 0 0-6Z"
                  />
                </svg>
              }
              @case ('channels') {
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M5 4h14q3 0 3 3v7q0 3-3 3h-8l-5 4v-4H5q-3 0-3-3V7q0-3 3-3z" />
                  <path d="M7 9h10M7 12.5h6" />
                </svg>
              }
            }
            {{ entry.label }}
          </a>
        }
      </nav>
    }
  `,
  styles: `
    :host {
      display: block;
      container-type: inline-size;
    }
    .switch {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 0.1rem;
      padding: 0.2rem;
      border-radius: var(--pebble);
      background: var(--groove);
      box-shadow: var(--groove-edge);
    }

    .door {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      padding: 0.35rem 0.8rem 0.35rem 0.45rem;
      border: 1px solid color-mix(in srgb, var(--glow) 32%, var(--line));
      border-radius: var(--pebble);
      background: linear-gradient(
        100deg,
        color-mix(in srgb, var(--glow) 16%, transparent),
        transparent 70%
      );
      color: var(--text);
      font-weight: 600;
      text-decoration: none;
    }
    .door:has(+ .switch) {
      margin-bottom: 0.5rem;
    }
    .door:hover {
      border-color: var(--glow);
    }
    .door fauve-companion-portrait {
      width: 2rem;
      height: 2rem;
    }
    .door span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .switch a {
      display: inline-flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 0.25rem;
      min-width: 0;
      padding: 0.45rem 0 0.55rem;
      border-radius: 0.85rem 0.72rem 0.8rem 0.75rem;
      color: var(--muted);
      font-size: min(0.7rem, 3.85cqi);
      letter-spacing: -0.01em;
      text-decoration: none;
      white-space: nowrap;
    }

    .switch a:hover {
      background: var(--stone-hover);
      color: var(--text);
    }

    .switch a[aria-current='page'] {
      background: var(--tab-face);
      box-shadow: var(--tab-light);
      color: var(--text);
      font-weight: 600;
    }
    a[aria-current] svg {
      color: var(--accent);
      filter: drop-shadow(0 1px 4px color-mix(in srgb, var(--accent) 26%, transparent));
    }
    a:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: -2px;
    }

    .switch svg {
      width: 1.16rem;
      height: 1.16rem;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceSwitch {
  protected readonly tr = translate;

  readonly active = input<WorkspaceView>('golems');

  protected readonly entries = entries;
  protected readonly inHome = inject(InHome);
  protected readonly home = inject(HomeViewState);
  private readonly companion = inject(CompanionFacade, { optional: true });
  /** The way back to the one golem the owner talks to. */
  protected readonly door = computed(() => {
    const stage = this.companion?.stage();
    const face = this.companion?.face() ?? null;
    if (stage === 'none') {
      const look = firstLook();
      return {
        label: translate('Shape your companion'),
        seed: 'companion',
        look,
        light: look.eyes,
      };
    }
    return stage === undefined || stage === 'unavailable' || face === null
      ? null
      : {
          label: translate('Talk to {0}', face.name),
          seed: face.id,
          look: face.appearance ?? null,
          light: mascotAppearance(face.id, face.appearance).eyes,
        };
  });
  protected readonly current = computed(() => (this.inHome ? this.home.view() : this.active()));

  readonly golemsOnly = computed(
    () =>
      this.home.allGolems() &&
      this.current() === 'golems' &&
      this.door() !== null &&
      this.companion?.stage() !== 'none',
  );

  protected path(view: HomeView): string {
    return homeViewPath(view);
  }

  protected pick(view: HomeView): void {
    this.home.select(view);
  }
}
