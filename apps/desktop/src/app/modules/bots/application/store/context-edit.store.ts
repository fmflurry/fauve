import type {
  AppleAppsStatus,
  ConnectorList,
  MacAutomationAccess,
  McpServerView,
  SharedMcpAccess,
  Skill,
} from '@fauve/shared';
import { Store } from 'flurryx';
import type { WorkspaceFiles } from '@/modules/bots/core/ports/context-edit.port';

interface ContextEditStoreConfig {
  MEMORIES: string[];
  SHARED_MEMORIES: string[];
  SKILLS: { readonly enabled: readonly string[]; readonly library: readonly Skill[] };
  MCP_SERVERS: readonly McpServerView[];
  SHARED_MCP: SharedMcpAccess['servers'];
  FILES: WorkspaceFiles;
  OPEN_FILE: { readonly path: string; readonly text: string };
  APPLE_STATUS: AppleAppsStatus;
  APPLE_ACCESS: MacAutomationAccess['apps'];
  CONNECTORS: Pick<ConnectorList, 'connectors' | 'hostDevice'>;
}

export const ContextEditStore = Store.for<ContextEditStoreConfig>().build({ historyLimit: 0 });
