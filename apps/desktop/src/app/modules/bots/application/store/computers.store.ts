import type { ComputerView } from '@fauve/shared';
import { Store } from 'flurryx';

interface ComputersStoreConfig {
  COMPUTERS: ComputerView[];
}

export const ComputersStore = Store.for<ComputersStoreConfig>().build({ historyLimit: 0 });
