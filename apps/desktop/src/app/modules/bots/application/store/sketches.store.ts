import type { SketchSummary } from '@fauve/shared';
import type { KeyedResourceData } from 'flurryx';
import { Store } from 'flurryx';

interface SketchesStoreConfig {
  SKETCHES: readonly SketchSummary[];
  PICTURES: KeyedResourceData<string, string>;
}

export const SketchesStore = Store.for<SketchesStoreConfig>().build({ historyLimit: 0 });
