import type { Observable } from 'rxjs';
import type {
  AppleAppsStatus,
  ConnectorId,
  ConnectorList,
  MacAutomationAccess,
  McpServer,
  McpServerView,
  McpSignInStart,
  SharedMcpAccess,
  Skill,
  WorkspaceFile,
} from '@fauve/shared';

export type FileScope =
  { readonly kind: 'workspace'; readonly botId: string } | { readonly kind: 'shared' };

export type MemoryScope =
  { readonly kind: 'bot'; readonly botId: string } | { readonly kind: 'shared' };

export type WorkspaceFiles = {
  readonly files: readonly WorkspaceFile[];
  readonly truncated: boolean;
};

export type SkillsView = {
  readonly enabled: readonly string[];
  readonly library: readonly Skill[];
};

export type MemoryText = {
  readonly text: string;
  readonly updatedAt: string | null;
  readonly readsSharedMemory?: boolean;
};

export abstract class ContextEditPort {
  abstract memory(scope: MemoryScope): Observable<MemoryText>;
  abstract saveMemory(scope: MemoryScope, memory: MemoryText): Observable<MemoryText>;
  abstract skills(botId: string | null): Observable<SkillsView>;
  abstract saveSkill(name: string, body: string): Observable<void>;
  abstract deleteSkill(name: string): Observable<void>;
  abstract setSkillEnabled(botId: string, name: string, enabled: boolean): Observable<void>;
  abstract setSkillGlobal(name: string, global: boolean): Observable<void>;
  abstract mcpServers(botId: string): Observable<McpServerView[]>;
  abstract sharedMcpAccess(botId: string): Observable<SharedMcpAccess['servers']>;
  abstract setSharedMcpEnabled(botId: string, name: string, enabled: boolean): Observable<void>;
  abstract saveMcpServer(botId: string, server: McpServer): Observable<void>;
  abstract deleteMcpServer(botId: string, name: string): Observable<void>;
  abstract setMcpAskEachTool(botId: string, name: string, askEachTool: boolean): Observable<void>;
  abstract signInMcpServer(botId: string, name: string): Observable<McpSignInStart>;
  abstract finishMcpSignIn(botId: string, name: string, state: string): Observable<boolean>;
  abstract signOutMcpServer(botId: string, name: string): Observable<void>;
  abstract connectAppleApps(): Observable<void>;
  abstract appleAppsStatus(): Observable<AppleAppsStatus>;
  abstract appleAppsAccess(): Observable<MacAutomationAccess>;
  abstract connectors(): Observable<ConnectorList>;
  abstract setConnector(id: ConnectorId, enabled: boolean): Observable<ConnectorList>;
  abstract startOffice365SignIn(): Observable<ConnectorList>;
  abstract checkOffice365SignIn(): Observable<ConnectorList>;
  abstract signOutOffice365(): Observable<ConnectorList>;
  abstract files(scope: FileScope): Observable<WorkspaceFiles>;
  abstract readFile(scope: FileScope, path: string): Observable<string>;
  abstract writeFile(scope: FileScope, path: string, text: string): Observable<void>;
  abstract deleteFile(scope: FileScope, path: string): Observable<void>;
}
