import type { BrowserCard } from '@fauve/shared/browser-card';
import type { KeyedResourceData } from 'flurryx';
import { Store } from 'flurryx';

interface BrowserCardStoreConfig {
  CARDS: KeyedResourceData<string, BrowserCard>;
}

export const BrowserCardStore = Store.for<BrowserCardStoreConfig>().build({ historyLimit: 0 });
