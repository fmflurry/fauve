import { PluginSkeleton } from '../user-plugins/plugin-skeleton.component';
import { translate } from '@/core/i18n';
import { ShoppingLists } from './shopping-lists.component';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { accentColors } from '../user-plugins/plugin-appearance';
import {
  defaultShoppingTemplate,
  shoppingArticle,
  shoppingAisles,
  type ShoppingAisle,
  type ShoppingTemplate,
  shoppingLabels,
  type ShoppingItem,
} from '@fauve/shared';
import { ShoppingFacade } from '@/modules/bots/application/facades/shopping.facade';

@Component({
  selector: 'fauve-shopping-list',
  imports: [PluginSkeleton, ShoppingLists],
  templateUrl: './shopping-list.component.html',
  styleUrls: ['./shopping-list.component.css', './shopping-appearance.css'],
  host: { '[style.--accent]': 'accent()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShoppingListView {
  protected readonly tr = translate;

  readonly shop = inject(ShoppingFacade);
  readonly mode = input<'card' | 'store' | 'list'>('card');
  readonly aisles = shoppingAisles;
  readonly editing = signal<{
    id: string;
    label: string;
    revision: number;
    aisle?: ShoppingAisle;
  } | null>(null);
  readonly editingVisible = computed(() => {
    const edit = this.editing();
    return !!edit && this.shop.items().some((item) => item.id === edit.id);
  });
  readonly draft = signal('');
  readonly preview = input<ShoppingTemplate>();
  readonly template = computed(
    () => this.preview() ?? this.shop.list()?.template ?? defaultShoppingTemplate,
  );
  readonly accent = computed(() => accentColors[this.template().accent]);
  readonly items = computed(() => {
    const items = this.shop.items();
    if (!this.preview() || items.length) return items;
    return [translate('2 L of milk'), translate('6 eggs'), translate('3 apples')].map(
      (label, i) => ({
        id: 'preview-' + i,
        label,
        checked: i === 1,
        needsAisle: true,
        ...shoppingArticle(label),
      }),
    );
  });
  readonly count = computed(() => this.items().filter((i) => i.checked).length);
  readonly groups = computed(() => {
    const items = this.items();
    if (this.mode() === 'card') return [['', items.slice(0, 6)] as const];
    switch (this.template().groupBy) {
      case 'none':
        return [['', items] as const];
      case 'status':
        return [
          ['À prendre', items.filter((i) => !i.checked)] as const,
          [translate('In cart'), items.filter((i) => i.checked)] as const,
        ].filter(([, entries]) => entries.length);
      case 'aisle': {
        const groups = new Map<string, typeof items>();
        for (const item of items) {
          const key = item.needsAisle ? 'À classer' : item.aisle!;
          const group = groups.get(key) ?? [];
          group.push(item);
          groups.set(key, group);
        }
        return [...groups];
      }
    }
  });
  assignAisle(item: ShoppingItem, revision: number, select: HTMLSelectElement) {
    const aisle = shoppingAisles.find((value) => value === select.value);
    select.value = '';
    if (aisle) this.shop.change({ type: 'edit', id: item.id, label: item.label, revision, aisle });
  }
  editItem(item: ShoppingItem, revision: number) {
    this.editing.set({ id: item.id, label: item.label, revision });
  }
  pickAisle(name: string) {
    const aisle = shoppingAisles.find((value) => value === name);
    this.editing.update((edit) => (edit ? { ...edit, aisle } : null));
  }
  save(event: Event) {
    event.preventDefault();
    const edit = this.editing();
    if (!edit || !edit.label.trim()) return;
    this.shop.change({ type: 'edit', ...edit }, () => this.editing.set(null));
  }
  add(event: Event) {
    event.preventDefault();
    const draft = this.draft();
    const labels = shoppingLabels(draft);
    if (labels.length)
      this.shop.change({ type: 'add', listId: this.shop.list()?.listId, labels }, () => {
        if (this.draft() === draft) this.draft.set('');
      });
  }
}
