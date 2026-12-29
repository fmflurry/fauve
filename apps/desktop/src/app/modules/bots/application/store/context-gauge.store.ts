import type { BotContext } from '@fauve/shared';
import type { KeyedResourceData } from 'flurryx';
import { Store } from 'flurryx';

interface ContextGaugeStoreConfig {
  GAUGES: KeyedResourceData<string, BotContext>;
}

export const ContextGaugeStore = Store.for<ContextGaugeStoreConfig>().build({ historyLimit: 0 });
