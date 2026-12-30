import type { ProviderUsage } from '@fauve/shared';
import { Store } from 'flurryx';

interface ProviderUsageStoreConfig {
  PROVIDERS: ProviderUsage[];
}

export const ProviderUsageStore = Store.for<ProviderUsageStoreConfig>().build({ historyLimit: 0 });
