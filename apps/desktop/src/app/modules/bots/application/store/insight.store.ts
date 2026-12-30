import type { BackupState, Recap, SearchResult } from '@fauve/shared';
import { Store } from 'flurryx';

interface InsightStoreConfig {
  RESULT: SearchResult;
  RECAP: Recap;
  BACKUPS: BackupState;
}

export const InsightStore = Store.for<InsightStoreConfig>().build({ historyLimit: 0 });
