import type { AgentSummary, AgentVersion, ModelList, ServerSettings } from '@fauve/shared';
import { Store, type KeyedResourceData } from 'flurryx';

export type AgentInstallRun = { readonly action: 'install' | 'update' };

interface ServerSettingsStoreConfig {
  SETTINGS: ServerSettings;
  MODELS: ModelList;
  AGENTS: AgentSummary[];
  VERSIONS: AgentVersion[];
  INSTALLS: KeyedResourceData<string, AgentInstallRun>;
}

export const ServerSettingsStore = Store.for<ServerSettingsStoreConfig>().build({
  historyLimit: 0,
});
