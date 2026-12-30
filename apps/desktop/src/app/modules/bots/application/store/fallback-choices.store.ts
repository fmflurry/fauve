import type { AgentSummary, ModelList, ServerSettings } from '@fauve/shared';
import type { KeyedResourceData } from 'flurryx';
import { Store } from 'flurryx';

interface FallbackChoicesStoreConfig {
  AGENTS: AgentSummary[];
  SERVER: Pick<ServerSettings, 'providerFallbacks' | 'defaultAgent'>;
  MODEL_LISTS: KeyedResourceData<string, ModelList>;
}

export const FallbackChoicesStore = Store.for<FallbackChoicesStoreConfig>().build({
  historyLimit: 0,
});
