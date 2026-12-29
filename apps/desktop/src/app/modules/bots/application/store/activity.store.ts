import type { ActivityChanged } from '@fauve/shared';
import { Store } from 'flurryx';

interface ActivityStoreConfig {
  COUNTS: ActivityChanged;
}

export const ActivityStore = Store.for<ActivityStoreConfig>().build({ historyLimit: 0 });
