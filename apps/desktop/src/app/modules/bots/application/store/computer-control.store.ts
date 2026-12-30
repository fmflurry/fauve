import type { ComputerControl } from '@fauve/shared';
import type { KeyedResourceData } from 'flurryx';
import { Store } from 'flurryx';

interface ComputerControlStoreConfig {
  CONTROLS: KeyedResourceData<string, ComputerControl>;
}

export const ComputerControlStore = Store.for<ComputerControlStoreConfig>().build({
  historyLimit: 0,
});
