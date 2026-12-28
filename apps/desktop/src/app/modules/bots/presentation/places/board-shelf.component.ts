import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { boardNameMaxLength, projectColor, type Bot, type BoardSummary } from '@fauve/shared';
import { boardProgress } from '@/modules/bots/core/rules/places';
import { GolemPortrait } from '@/modules/bots/presentation/golem-portrait/golem-portrait.component';
import { inputValue } from '@/modules/bots/presentation/input-value';
import { ProjectFocusPicker } from '@/modules/bots/presentation/project-focus/project-focus.component';

const facesMax = 4;

/** The projects as the companion lays them out: what each is about, and how far it got. */
@Component({
  selector: 'fauve-board-shelf',
  imports: [GolemPortrait, ProjectFocusPicker, RouterLink],
  template: `
    <header class="top">
      <h1>{{ tr('Boards') }}</h1>
      @if (boards().length > 0) {
        <fauve-project-focus class="inline" [boards]="boards()" />
        <button type="button" class="sky" (click)="constellation.emit()">
          {{ tr('Constellation') }}
        </button>
      }
    </header>
    @if (boards().length > 0 && tiles().length === 0) {
      <p class="none">{{ tr('No project in focus.') }}</p>
    }
    <ul>
      @for (tile of tiles(); track tile.board.id) {
        <li>
          <a
            class="tile"
            [routerLink]="['/boards', tile.board.id]"
            [style.--tint]="tile.color"
            (contextmenu)="menu.emit({ event: $event, board: tile.board })"
          >
            <span class="head">
              <strong>{{ tile.board.name }}</strong>
              @if (tile.board.scope === 'work') {
                <span class="scope">{{ tr('Work') }}</span>
              }
            </span>
            @if (tile.board.description) {
              <p>{{ tile.board.description }}</p>
            }
            <span class="meter" aria-hidden="true">
              @for (part of tile.progress.parts; track part.kind) {
                <i [class]="part.kind" [style.flex-grow]="part.cards"></i>
              }
            </span>
            <span class="foot">
              <span>{{ tile.progress.line }}</span>
              <span class="faces" aria-hidden="true">
                @for (golem of tile.golems; track golem.id) {
                  <fauve-golem-portrait [botId]="golem.id" [appearance]="golem.appearance" />
                }
              </span>
            </span>
          </a>
        </li>
      }
      <li>
        <form class="tile fresh" (submit)="create($event)">
          <input
            [attr.aria-label]="tr('New board name')"
            [placeholder]="tr('Name a new board')"
            autocomplete="off"
            [maxLength]="nameMaxLength"
            [value]="name()"
            (input)="onName($event)"
          />
          <button type="submit" class="primary" [disabled]="adding() || name().trim() === ''">
            {{ tr('Add') }}
          </button>
        </form>
      </li>
    </ul>
  `,
  styleUrls: ['./shelf.css', './board-shelf.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BoardShelf {
  protected readonly tr = translate;

  readonly boards = input.required<readonly BoardSummary[]>();
  /** The boards that the project focus lets through. */
  readonly shown = input.required<readonly BoardSummary[]>();
  readonly golems = input.required<readonly Bot[]>();
  readonly adding = input(false);
  readonly created = output<string>();
  readonly menu = output<{ readonly event: MouseEvent; readonly board: BoardSummary }>();
  readonly constellation = output();

  protected readonly nameMaxLength = boardNameMaxLength;
  protected readonly name = signal('');
  protected readonly tiles = computed(() => {
    const golems = new Map(this.golems().map((golem) => [golem.id, golem]));
    return this.shown().map((board) => ({
      board,
      color: projectColor(board),
      progress: boardProgress(board),
      golems: board.golemIds.flatMap((id) => golems.get(id) ?? []).slice(0, facesMax),
    }));
  });

  protected onName(event: Event): void {
    this.name.set(inputValue(event));
  }

  protected create(event: Event): void {
    event.preventDefault();
    const name = this.name().trim();
    if (name === '') return;
    this.created.emit(name);
  }
}
