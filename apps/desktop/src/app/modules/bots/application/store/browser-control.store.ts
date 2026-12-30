import type { KeyedResourceData } from 'flurryx';
import { Store } from 'flurryx';

interface BrowserControlStoreConfig {
  PHASES: KeyedResourceData<string, string>;
  SHOWN: string;
}

export const BrowserControlStore = Store.for<BrowserControlStoreConfig>().build({
  historyLimit: 0,
});
