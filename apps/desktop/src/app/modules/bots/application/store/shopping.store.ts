import type { ShoppingList } from '@fauve/shared';
import { Store } from 'flurryx';

interface ShoppingStoreConfig {
  LIST: ShoppingList;
}
export const ShoppingStore = Store.for<ShoppingStoreConfig>().build({ historyLimit: 0 });
