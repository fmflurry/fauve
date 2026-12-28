import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  viewChild,
} from '@angular/core';
import type { SearchHit, SearchKind } from '@fauve/shared';
import { SearchFacade } from '@/modules/bots/application/facades/search.facade';
import { PlaceOpener } from '@/modules/bots/application/services/place-opener';
import { SheetDialog } from '@/modules/bots/presentation/sheet-dialog/sheet-dialog.component';
import { shortWhen } from '@/modules/bots/core/rules/short-when';

const groups: readonly { readonly kind: SearchKind; readonly label: string }[] = [
  {
    kind: 'chat',
    get label() {
      return translate('Chats');
    },
  },
  {
    kind: 'channel',
    get label() {
      return translate('Channels');
    },
  },
  {
    kind: 'card',
    get label() {
      return translate('Cards');
    },
  },
];

@Component({
  selector: 'fauve-search-dialog',
  imports: [SheetDialog],
  template: `
    <fauve-sheet-dialog [heading]="tr('Search everything')" (closed)="facade.hide()">
      <input
        #field
        type="search"
        [placeholder]="tr('Words from a message or a card')"
        [attr.aria-label]="tr('Search every conversation and card')"
        autocomplete="off"
        [value]="facade.query()"
        (input)="facade.type(field.value)"
        (keydown)="move($event)"
      />
      <p class="quiet" role="status">{{ status() }}</p>
      @if (facade.error(); as message) {
        <p class="error" role="alert">{{ message }}</p>
      }
      <div class="rows" (keydown)="move($event)">
        @for (group of shown(); track group.kind) {
          <h3>{{ group.label }}</h3>
          <ul [attr.aria-label]="group.label">
            @for (hit of group.hits; track hit.id) {
              <li>
                <button type="button" class="row" (click)="open(hit)">
                  <strong>{{ hit.placeName }}</strong>
                  <time [attr.datetime]="hit.createdAt">{{ when(hit.createdAt) }}</time>
                  <span class="excerpt">
                    @if (author(hit); as name) {
                      {{ name }}:
                    }
                    {{ hit.excerpt.before }}<mark>{{ hit.excerpt.match }}</mark
                    >{{ hit.excerpt.after }}
                  </span>
                </button>
              </li>
            }
          </ul>
        }
      </div>
    </fauve-sheet-dialog>
  `,
  styleUrl: '../place-rows.css',
  styles: `
    input {
      padding: 0.6rem 0.8rem;
      border: 1px solid var(--line);
      border-radius: var(--pebble);
      background: var(--bg-input);
      color: var(--text);
      font: inherit;
    }
    mark {
      border-radius: 0.2rem;
      background: color-mix(in srgb, var(--accent) 32%, transparent);
      color: var(--text);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SearchDialog {
  protected readonly tr = translate;

  protected readonly facade = inject(SearchFacade);
  private readonly opener = inject(PlaceOpener);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  protected readonly when = shortWhen;
  protected readonly shown = computed(() =>
    groups
      .map((group) => ({
        ...group,
        hits: this.facade.hits().filter((hit) => hit.kind === group.kind),
      }))
      .filter((group) => group.hits.length > 0),
  );
  protected readonly status = computed(() => {
    if (!this.facade.longEnough()) {
      return translate('Chats, channels and board cards. Accents and capitals do not matter.');
    }
    if (!this.facade.answered()) {
      return translate('Searching…');
    }
    if (this.facade.error() !== null) {
      return '';
    }
    const count = this.facade.hits().length;
    if (count === 0) {
      return this.facade.partial()
        ? translate('Nothing found yet, and older messages were not read. Add a word.')
        : translate('Nothing found.');
    }
    const found = count === 1 ? '1 result' : `${count} results`;
    return this.facade.partial()
      ? translate('{0}, the latest first. Add a word to narrow it.', found)
      : found;
  });

  constructor() {
    afterNextRender(() => this.field().nativeElement.focus());
  }

  protected author(hit: SearchHit): string | null {
    if (hit.kind === 'card') {
      return null;
    }
    return hit.author ?? translate('You');
  }

  protected open(hit: SearchHit): void {
    this.facade.hide();
    this.opener.openAfterDialog(hit);
  }

  protected move(event: KeyboardEvent): void {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
      return;
    }
    const stops: HTMLElement[] = [
      this.field().nativeElement,
      ...this.host.nativeElement.querySelectorAll<HTMLElement>('.row'),
    ];
    const at = stops.findIndex((stop) => stop === document.activeElement);
    const next = stops[at + (event.key === 'ArrowDown' ? 1 : -1)];
    if (next !== undefined) {
      event.preventDefault();
      next.focus();
    }
  }
}
