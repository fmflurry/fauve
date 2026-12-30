import type { BoardSummary } from '@fauve/shared';
import { Store } from 'flurryx';

interface TagsStoreConfig {
  BOARDS: readonly BoardSummary[];
}

export const TagsStore = Store.for<TagsStoreConfig>().build({ historyLimit: 0 });
