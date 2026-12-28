import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { projectColor, type BoardSummary } from '@fauve/shared';
import {
  ProjectFocusState,
  focusLabel,
  focusOnScope,
  isFocusEmpty,
  toggleFocusBoard,
  type FocusScope,
} from '@/modules/bots/core/rules/project-focus';

const quickFilters: readonly { readonly scope: FocusScope; readonly label: string }[] = [
  {
    scope: 'all',
    get label() {
      return translate('All');
    },
  },
  {
    scope: 'personal',
    get label() {
      return translate('Personal');
    },
  },
  {
    scope: 'work',
    get label() {
      return translate('Work');
    },
  },
];

@Component({
  selector: 'fauve-project-focus',
  template: `
    <section class="focus" [attr.aria-label]="tr('Project focus')">
      <div class="quick" role="group" [attr.aria-label]="tr('Quick filter')">
        @for (entry of quickFilters; track entry.scope) {
          <button
            type="button"
            [class.on]="state.focus().scope === entry.scope && state.focus().boardIds.length === 0"
            [attr.aria-pressed]="
              state.focus().scope === entry.scope && state.focus().boardIds.length === 0
            "
            (click)="state.set(quick(entry.scope))"
          >
            {{ entry.label }}
          </button>
        }
      </div>
      <button
        type="button"
        class="pick"
        [class.active]="!empty()"
        [attr.aria-expanded]="open()"
        aria-controls="fauve-focus-list"
        (click)="toggleList()"
      >
        <span class="label">{{ tr('Focus: {0}', label()) }}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      @if (open()) {
        <ul id="fauve-focus-list" class="list stone-menu">
          @for (board of boards(); track board.id) {
            <li>
              <label>
                <input
                  type="checkbox"
                  [checked]="state.focus().boardIds.includes(board.id)"
                  (change)="state.set(toggle(board.id))"
                />
                <span class="dot" [style.background]="color(board)" aria-hidden="true"></span>
                <span class="name">{{ board.name }}</span>
                <span class="scope">{{
                  board.scope === 'work' ? tr('Work') : tr('Personal')
                }}</span>
              </label>
            </li>
          } @empty {
            <li class="quiet">{{ tr('No project yet.') }}</li>
          }
          @if (!empty()) {
            <li>
              <button type="button" class="clear" (click)="state.clear()">
                {{ tr('Show every project') }}
              </button>
            </li>
          }
        </ul>
      }
    </section>
  `,
  styles: `
    :host {
      display: block;
    }
    .focus {
      display: grid;
      gap: 0.4rem;
      margin: 0.5rem 0;
    }
    :host(.inline) .focus {
      position: relative;
      grid-template-columns: auto auto;
      margin: 0;
    }
    :host(.inline) .list {
      position: absolute;
      z-index: 2;
      top: calc(100% + 0.4rem);
      right: 0;
      min-width: 100%;
    }
    .quick {
      display: flex;
      border-radius: var(--pebble);
      padding: 0.2rem;
      background: var(--groove);
      box-shadow: var(--groove-edge);
      overflow: hidden;
    }
    .quick button {
      flex: 1;
      min-height: 2rem;
      padding: 0.3rem 0.5rem;
      border: 0;
      background: none;
      color: var(--muted);
      font-size: 0.8rem;
    }
    .quick button:hover {
      background: var(--stone-hover);
      color: var(--text);
    }
    .quick button.on {
      background: var(--tab-face);
      box-shadow: inset 0 0 0 1px var(--tab-edge);
      color: var(--text);
      font-weight: 600;
    }
    .pick {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.4rem;
      min-height: 2rem;
      padding: 0.3rem 0.75rem;
      font-size: 0.8rem;
      color: var(--muted);
    }
    .pick:hover {
      color: var(--text);
    }
    .pick.active {
      color: var(--text);
      border-color: color-mix(in srgb, var(--accent) 60%, transparent);
    }
    .pick .label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .pick svg {
      width: 1rem;
      height: 1rem;
      flex: none;
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
    }
    .list {
      display: grid;
      gap: 0.1rem;
      max-height: 14rem;
      margin: 0;
      overflow: auto;
      list-style: none;
    }
    .list label {
      display: flex;
      flex-direction: row;
      align-items: center;
      gap: 0.45rem;
      min-height: 2rem;
      padding: 0.1rem 0.3rem;
      font-size: 0.85rem;
      cursor: pointer;
    }
    .dot {
      width: 0.6rem;
      height: 0.6rem;
      flex: none;
      border-radius: 50%;
    }
    .name {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .scope,
    .quiet {
      color: var(--muted);
      font-size: 0.72rem;
    }
    .clear {
      width: 100%;
      min-height: 2rem;
      font-size: 0.8rem;
    }
    @media (pointer: coarse) {
      .quick button,
      .pick,
      .list label,
      .clear {
        min-height: 44px;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectFocusPicker {
  protected readonly tr = translate;

  readonly boards = input<readonly BoardSummary[]>([]);
  readonly listOpened = output();
  protected readonly state = inject(ProjectFocusState);
  protected readonly quickFilters = quickFilters;
  protected readonly open = signal(false);
  protected readonly empty = computed(() => isFocusEmpty(this.state.focus()));
  protected readonly label = computed(() => focusLabel(this.boards(), this.state.focus()));

  protected toggleList(): void {
    this.open.set(!this.open());
    if (this.open()) {
      this.listOpened.emit();
    }
  }

  protected quick(scope: FocusScope) {
    return focusOnScope(scope);
  }

  protected toggle(boardId: string) {
    return toggleFocusBoard(this.state.focus(), boardId);
  }

  protected color(board: BoardSummary): string {
    return projectColor(board);
  }
}
