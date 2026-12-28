import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { shoppingLists, type ShoppingList } from '@fauve/shared';
import { ShoppingFacade } from '@/modules/bots/application/facades/shopping.facade';

@Component({
  selector: 'fauve-shopping-lists',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (shop.list(); as list) {
      @if (edit(); as action) {
        <form (submit)="save($event)">
          @if (action.type === 'delete') {
            <span>{{ tr('Delete “{0}” and its items?', action.name) }}</span>
          } @else {
            <input
              [attr.aria-label]="tr('List name')"
              [placeholder]="tr('List name')"
              maxlength="60"
              #field
              [value]="action.name"
              (input)="edit.set({ ...action, name: field.value })"
            />
          }
          <button
            type="submit"
            [class.danger]="action.type === 'delete'"
            [disabled]="busy() || !action.name.trim()"
          >
            {{
              action.type === 'delete'
                ? tr('Delete')
                : action.type === 'rename'
                  ? tr('Save')
                  : tr('Create')
            }}
          </button>
          <button type="button" (click)="edit.set(null)">{{ tr('Undo') }}</button>
        </form>
      } @else {
        <div class="heading">
          <svg class="basket" aria-hidden="true" viewBox="0 0 24 24">
            <path d="M2 10h20l-3 10H5zM6 10l4-7m8 7-4-7m-5 11v2m6-2v2" />
          </svg>
          <select
            [attr.aria-label]="tr('Active list')"
            #picker
            [disabled]="busy()"
            (change)="
              shop.change({ type: 'select', listId: picker.value, revision: list.revision })
            "
          >
            @for (entry of lists(); track entry.listId) {
              <option [value]="entry.listId" [selected]="entry.listId === list.listId">
                {{ entry.name }}
              </option>
            }
          </select>
          <ng-content />
          <button
            type="button"
            class="manage icon"
            [attr.aria-label]="tr('Manage lists')"
            [attr.aria-expanded]="expanded()"
            (click)="expanded.set(!expanded())"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="4" cy="12" r="1.25" />
              <circle cx="12" cy="12" r="1.25" />
              <circle cx="20" cy="12" r="1.25" />
            </svg>
          </button>
          <div class="tools" [class.expanded]="expanded()">
            <button (click)="open('create', list)" [disabled]="busy()">
              {{ tr('+ New list') }}
            </button>
            <button
              (click)="open('rename', list)"
              [disabled]="busy()"
              [attr.aria-label]="tr('Rename list')"
              [title]="tr('Rename list')"
            >
              <svg viewBox="0 0 24 24"><path d="M4 20l4-1 12-12-3-3-12 12zM14 7l3 3" /></svg>
            </button>
            <button
              (click)="open('delete', list)"
              [disabled]="busy()"
              [attr.aria-label]="tr('Delete list')"
              [title]="tr('Delete list')"
            >
              <svg viewBox="0 0 24 24">
                <path d="M3 6h18M5 6l1 15h12l1-15M9 6V3h6v3m-5 4v7m4-7v7" />
              </svg>
            </button>
          </div>
        </div>
      }
    }
  `,
  styles: `
    :host {
      display: block;
      container-type: inline-size;
    }
    div,
    form {
      display: flex;
      gap: 0.35rem;
      align-items: center;
    }
    .heading,
    form {
      flex-flow: row wrap;
    }
    input,
    select,
    span {
      min-width: 0;
      flex: 1 1 7rem;
      overflow-wrap: anywhere;
    }
    select {
      flex-basis: 0;
      font-size: 1.2rem;
      font-weight: 650;
      background: transparent;
      border: none;
      text-overflow: ellipsis;
    }
    .basket {
      flex: none;
      width: 2rem;
      height: 2rem;
      padding: 0.3rem;
      border-radius: 0.7rem;
      background: color-mix(in srgb, var(--accent) 13%, transparent);
      color: var(--accent);
    }
    button.manage {
      display: none;
    }
    @container (max-width: 31rem) {
      button.manage {
        display: grid;
        width: 44px;
        height: 44px;
      }
      .tools {
        display: none;
      }
      .tools.expanded {
        display: flex;
        flex-basis: 100%;
        flex-wrap: wrap;
        justify-content: flex-end;
      }
    }
    button,
    select,
    input {
      min-height: 2.5rem;
      padding: 0.5rem;
    }
    button {
      font-size: 0.85rem;
    }
    svg {
      display: block;
      width: 1.1rem;
      height: 1.1rem;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.7;
      stroke-linejoin: round;
      stroke-linecap: round;
    }
    @media (pointer: coarse) {
      button,
      select,
      input {
        min-height: 44px;
        min-width: 44px;
      }
    }
  `,
})
export class ShoppingLists {
  protected readonly tr = translate;

  readonly shop = inject(ShoppingFacade);
  readonly expanded = signal(false);
  readonly busy = computed(() => !!this.shop.pending().length);
  readonly lists = computed(() => {
    const state = this.shop.list();
    return state ? shoppingLists(state) : [];
  });
  readonly edit = signal<{
    type: 'create' | 'rename' | 'delete';
    listId: string;
    name: string;
    revision: number;
  } | null>(null);
  open(type: 'create' | 'rename' | 'delete', list: ShoppingList) {
    this.expanded.set(false);
    this.edit.set({
      type,
      listId: list.listId,
      name: type === 'create' ? '' : list.name,
      revision: list.revision,
    });
  }
  save(event: Event) {
    event.preventDefault();
    const action = this.edit();
    if (!action || !action.name.trim()) return;
    const { type, name, listId, revision } = action;
    this.shop.change(
      type === 'create'
        ? { type, name, revision }
        : type === 'rename'
          ? { type, name, listId, revision }
          : { type, listId, revision },
      () => this.edit.set(null),
    );
  }
}
