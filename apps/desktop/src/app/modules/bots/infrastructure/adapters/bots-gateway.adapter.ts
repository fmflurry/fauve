import { autonomyView, type AutonomyEdit, type AutonomyView } from '@fauve/shared';
import { HomeViewState } from '@/modules/bots/core/rules/home-view';
import { GatewayConnection } from '@/connection/gateway-connection';
import { CompanionPreferences } from './companion-preferences';
import { Injectable, InjectionToken, Injector, inject } from '@angular/core';
import {
  consumeSseBuffer,
  nextReceipts,
  type RequestReceipt,
  stripHiddenText,
  messageReactions,
  visibleChatHistory,
  parseAgentList,
  parseAgentLogin,
  parseAgentSignInList,
  parseAgentVersionList,
  parseAppleAppsStatus,
  parseBotContext,
  parseConnectorList,
  parseMacAutomationAccess,
  parseModelList,
  parsePairingCode,
  parseProviderUsageList,
  parseHostMcpStatusList,
  parsePushPublicKey,
  parseServerSettings,
  parseSectionList,
  parseApproval,
  parseBot,
  parseBotTurnList,
  parseBrowserStatus,
  parseRoutineView,
  parseSkill,
  parseMcpServerList,
  parseSharedMcpAccess,
  sharedMcpScope,
  parseMcpSignInStart,
  parseMessageAttachments,
  parseWorkspaceFile,
  parseFileText,
  type AgentSignIn,
  type AgentSummary,
  type AgentVersion,
  type AppleAppsStatus,
  type ConnectorId,
  type ConnectorList,
  type ModelList,
  type PairingCode,
  type ProviderUsage,
  type HostMcpHttpServer,
  type HostMcpStatus,
  type ServerSettings,
  type UpdateServerSettingsRequest,
  type CreateRoutineRequest,
  parseCreatedRoutine,
  parseHookSecretIssued,
  type UpdateRoutineRequest,
  type RoutineView,
  type Approval,
  type ApprovalDecisionName,
  type Bot,
  type BotContext,
  type BotLayout,
  type BotTurn,
  type ChatMessage,
  type ServerEvent,
  type OwnerFile,
  type Place,
  type MessageReaction,
  type Skill,
  type MacAutomationAccess,
  type McpServer,
  type McpServerView,
  type McpSignInStart,
  type SharedMcpAccess,
  type PushSubscriptionRequest,
  type DeviceDescriptor,
  type AgentLogin,
} from '@fauve/shared';
import { Observable } from 'rxjs';
import { inferDesktopMode } from '@/core/rules/desktop-mode.rule';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import {
  BotContextPort,
  type BotContextView,
  type IssuedHookSecret,
} from '@/modules/bots/core/ports/bot-context.port';
import { AgentSignInPort } from '@/modules/bots/core/ports/agent-sign-in.port';
import { BotLayoutPort } from '@/modules/bots/core/ports/bot-layout.port';
import { CreateBotPort } from '@/modules/bots/core/ports/create-bot.port';
import { UpdateBotPort, type BotUpdate } from '@/modules/bots/core/ports/update-bot.port';
import { GatewayInfoPort } from '@/modules/bots/core/ports/gateway-info.port';
import { ServerSettingsPort } from '@/modules/bots/core/ports/server-settings.port';
import { ProviderUsagePort } from '@/modules/bots/core/ports/provider-usage.port';
import { HostMcpPort } from '@/modules/bots/core/ports/host-mcp.port';
import { DecideApprovalPort } from '@/modules/bots/core/ports/decide-approval.port';
import { ListApprovalsPort } from '@/modules/bots/core/ports/list-approvals.port';
import { ListBotsPort } from '@/modules/bots/core/ports/list-bots.port';
import { LoadMessagesPort } from '@/modules/bots/core/ports/load-messages.port';
import { MessageActionsPort } from '@/modules/bots/core/ports/message-actions.port';
import {
  ContextEditPort,
  type FileScope,
  type MemoryScope,
  type MemoryText,
  type SkillsView,
  type WorkspaceFiles,
} from '@/modules/bots/core/ports/context-edit.port';
import {
  SendMessagePort,
  type ChatTurnSnapshot,
  type VoiceDelivery,
} from '@/modules/bots/core/ports/send-message.port';
import { OAuthLoopback } from '@/modules/bots/infrastructure/adapters/oauth-loopback';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';
import { withoutWaitingLine } from '@/modules/bots/core/rules/waiting-line';
import { StopTurnPort } from '@/modules/bots/core/ports/stop-turn.port';
import { ContextGaugePort } from '@/modules/bots/core/ports/context-gauge.port';

export const STREAM_IDLE_MS = new InjectionToken<number>('STREAM_IDLE_MS', {
  providedIn: 'root',
  factory: () => 30_000,
});

const listTimeoutMs = 20_000;

@Injectable()
export class BotsGatewayAdapter
  implements
    ListBotsPort,
    CreateBotPort,
    UpdateBotPort,
    LoadMessagesPort,
    MessageActionsPort,
    ContextEditPort,
    SendMessagePort,
    ListApprovalsPort,
    DecideApprovalPort,
    BotContextPort,
    GatewayInfoPort,
    ServerSettingsPort,
    BotLayoutPort,
    AgentSignInPort,
    ProviderUsagePort,
    HostMcpPort,
    StopTurnPort,
    ContextGaugePort
{
  private readonly injector = inject(Injector);
  private readonly home = inject(HomeViewState);
  private readonly endpoint = inject(GatewayEndpoint);
  private readonly loopback = inject(OAuthLoopback);
  private readonly streamIdleMs = inject(STREAM_IDLE_MS);

  list(): Observable<Bot[]> {
    return call(async () =>
      readBots(await this.endpoint.get('/v1/bots', AbortSignal.timeout(listTimeoutMs))),
    );
  }

  deleteBot(botId: string): Observable<void> {
    return call(async () => {
      await this.endpoint.delete(`/v1/bots/${encodeURIComponent(botId)}`);
    });
  }

  sections(): Observable<string[]> {
    return call(async () => readSections(await this.endpoint.get('/v1/sections')));
  }

  saveLayout(layout: BotLayout): Observable<string[]> {
    return call(async () => readSections(await this.endpoint.put('/v1/layout', layout)));
  }

  update(botId: string, patch: BotUpdate): Observable<Bot> {
    return new Observable((subscriber) => {
      void this.endpoint
        .patch(`/v1/bots/${encodeURIComponent(botId)}`, patch)
        .then((payload) => {
          subscriber.next(readBot(payload));
          subscriber.complete();
        })
        .catch((error: unknown) => subscriber.error(asRequestError(error)));
    });
  }

  create(
    name: string,
    description?: string,
    template?: import('@fauve/shared').CreateBotRequest['template'],
  ): Observable<Bot> {
    return new Observable((subscriber) => {
      void this.endpoint
        .post('/v1/bots', {
          name,
          ...(description === undefined ? {} : { description }),
          ...(template ? { template } : {}),
        })
        .then((payload) => {
          subscriber.next(readBot(payload));
          subscriber.complete();
        })
        .catch((error: unknown) => subscriber.error(asRequestError(error)));
    });
  }

  load(botId: string): Observable<ChatMessage[]> {
    return call(() => this.history(botId));
  }

  private async history(botId: string): Promise<ChatMessage[]> {
    const payload = await this.endpoint.get(
      `/v1/bots/${encodeURIComponent(botId)}/messages`,
      AbortSignal.timeout(listTimeoutMs),
    );
    return readMessages(payload);
  }

  react(
    botId: string,
    messageId: string,
    reactions: readonly MessageReaction[],
  ): Observable<ChatMessage> {
    return new Observable((subscriber) => {
      void this.endpoint
        .patch(messagePath(botId, messageId), { reactions })
        .then((payload) => {
          subscriber.next(readMessage(payload));
          subscriber.complete();
        })
        .catch((error: unknown) => subscriber.error(asRequestError(error)));
    });
  }

  memory(scope: MemoryScope): Observable<MemoryText> {
    return call(async () => readMemory(await this.endpoint.get(memoryPath(scope))));
  }

  saveMemory(scope: MemoryScope, memory: MemoryText): Observable<MemoryText> {
    return call(async () => readMemory(await this.endpoint.put(memoryPath(scope), memory)));
  }

  skills(botId: string | null): Observable<SkillsView> {
    return call(async () => {
      const [enabled, library] = await Promise.all([
        botId === null ? null : this.endpoint.get(`/v1/bots/${encodeURIComponent(botId)}/skills`),
        this.endpoint.get('/v1/skills'),
      ]);
      return {
        enabled: enabled === null ? [] : readSkills(enabled).map((skill) => skill.name),
        library: readSkills(library),
      };
    });
  }

  saveSkill(name: string, body: string): Observable<void> {
    return call(async () => {
      await this.endpoint.put(`/v1/skills/${encodeURIComponent(name)}`, { body });
    });
  }

  deleteSkill(name: string): Observable<void> {
    return call(async () => {
      await this.endpoint.delete(`/v1/skills/${encodeURIComponent(name)}`);
    });
  }

  setSkillEnabled(botId: string, name: string, enabled: boolean): Observable<void> {
    return call(async () => {
      const route = `/v1/bots/${encodeURIComponent(botId)}/skills/${encodeURIComponent(name)}`;
      await (enabled ? this.endpoint.put(route) : this.endpoint.delete(route));
    });
  }

  setSkillGlobal(name: string, global: boolean): Observable<void> {
    return call(async () => {
      await this.endpoint.patch(`/v1/skills/${encodeURIComponent(name)}`, { global });
    });
  }

  mcpServers(botId: string): Observable<McpServerView[]> {
    return call(async () => {
      const parsed = parseMcpServerList(
        await this.endpoint.get(mcpPath(botId) + '?includeOAuthClient=1&includeEnv=1'),
      );
      if (!parsed.success) {
        throw new GatewayRequestError('invalid_json', 'MCP server list is invalid');
      }
      return parsed.data.servers;
    });
  }

  sharedMcpAccess(botId: string): Observable<SharedMcpAccess['servers']> {
    return call(async () => {
      const parsed = parseSharedMcpAccess(
        await this.endpoint.get(`/v1/bots/${encodeURIComponent(botId)}/shared-mcp-servers`),
      );
      if (!parsed.success) {
        throw new GatewayRequestError('invalid_json', 'Server MCP list is invalid');
      }
      return parsed.data.servers;
    });
  }

  setSharedMcpEnabled(botId: string, name: string, enabled: boolean): Observable<void> {
    return call(async () => {
      await this.endpoint.put(
        `/v1/bots/${encodeURIComponent(botId)}/shared-mcp-servers/${encodeURIComponent(name)}`,
        { enabled },
      );
    });
  }

  saveMcpServer(botId: string, server: McpServer): Observable<void> {
    const { name, ...body } = server;
    return call(async () => {
      await this.endpoint.put(`${mcpPath(botId)}/${encodeURIComponent(name)}`, body);
    });
  }

  connectAppleApps(): Observable<void> {
    return call(async () => {
      await this.endpoint.post('/v1/apple-apps', {});
    });
  }

  appleAppsAccess(): Observable<MacAutomationAccess> {
    return call(async () => {
      const parsed = parseMacAutomationAccess(
        await this.endpoint.post('/v1/apple-apps/access', {}),
      );
      if (!parsed.success) {
        throw new GatewayRequestError('invalid_json', 'Apple apps access reply is invalid');
      }
      return parsed.data;
    });
  }

  appleAppsStatus(): Observable<AppleAppsStatus> {
    return call(async () => {
      const parsed = parseAppleAppsStatus(await this.endpoint.get('/v1/apple-apps'));
      if (!parsed.success) {
        throw new GatewayRequestError('invalid_json', 'Apple apps status is invalid');
      }
      return parsed.data;
    });
  }

  connectors(): Observable<ConnectorList> {
    return call(() => this.connectorList('get'));
  }

  setConnector(id: ConnectorId, enabled: boolean): Observable<ConnectorList> {
    return call(() =>
      this.connectorList('put', `/v1/connectors/${encodeURIComponent(id)}`, { enabled }),
    );
  }

  startOffice365SignIn(): Observable<ConnectorList> {
    return call(() => this.connectorList('post', '/v1/connectors/office365/sign-in', {}));
  }

  checkOffice365SignIn(): Observable<ConnectorList> {
    return call(() => this.connectorList('post', '/v1/connectors/office365/sign-in/check', {}));
  }

  signOutOffice365(): Observable<ConnectorList> {
    return call(() => this.connectorList('delete', '/v1/connectors/office365/sign-in'));
  }

  private async connectorList(
    method: 'get' | 'post' | 'put' | 'delete',
    path = '/v1/connectors',
    body?: unknown,
  ): Promise<ConnectorList> {
    let reply: unknown;
    switch (method) {
      case 'get':
        reply = await this.endpoint.get(path);
        break;
      case 'delete':
        reply = await this.endpoint.delete(path);
        break;
      case 'put':
        reply = await this.endpoint.put(path, body);
        break;
      case 'post':
        reply = await this.endpoint.post(path, body);
        break;
    }
    const parsed = parseConnectorList(reply);
    if (!parsed.success) {
      throw new GatewayRequestError('invalid_json', 'The connector list is invalid');
    }
    return parsed.data;
  }

  setMcpAskEachTool(botId: string, name: string, askEachTool: boolean): Observable<void> {
    return call(async () => {
      await this.endpoint.put(`${mcpPath(botId)}/${encodeURIComponent(name)}`, { askEachTool });
    });
  }

  signInMcpServer(botId: string, name: string): Observable<McpSignInStart> {
    return call(async () => {
      const redirectUri = this.loopback.available() ? await this.loopback.start() : undefined;
      const parsed = parseMcpSignInStart(
        await this.endpoint.post(`${mcpPath(botId)}/${encodeURIComponent(name)}/sign-in`, {
          gatewayUrl: this.endpoint.baseUrl(),
          ...(redirectUri === undefined ? {} : { redirectUri }),
        }),
      );
      if (!parsed.success) {
        throw new GatewayRequestError('invalid_json', 'Sign-in reply is invalid');
      }
      return parsed.data;
    });
  }

  finishMcpSignIn(botId: string, name: string, state: string): Observable<boolean> {
    return call(async () => {
      if (!this.loopback.available()) {
        return false;
      }
      const back = await this.loopback.wait(state);
      const error = back.error !== null && /^[a-z_]{1,64}$/.test(back.error) ? back.error : null;
      await this.endpoint.post(`${mcpPath(botId)}/${encodeURIComponent(name)}/sign-in/complete`, {
        state: back.state,
        ...(back.code === null ? {} : { code: back.code }),
        ...(error === null ? {} : { error }),
      });
      return true;
    });
  }

  signOutMcpServer(botId: string, name: string): Observable<void> {
    return call(async () => {
      await this.endpoint.delete(`${mcpPath(botId)}/${encodeURIComponent(name)}/sign-in`);
    });
  }

  deleteMcpServer(botId: string, name: string): Observable<void> {
    return call(async () => {
      await this.endpoint.delete(`${mcpPath(botId)}/${encodeURIComponent(name)}`);
    });
  }

  files(scope: FileScope): Observable<WorkspaceFiles> {
    return call(async () =>
      readFiles(
        await this.endpoint.get(
          scope.kind === 'shared'
            ? '/v1/shared'
            : `/v1/bots/${encodeURIComponent(scope.botId)}/workspace`,
        ),
      ),
    );
  }

  readFile(scope: FileScope, path: string): Observable<string> {
    return call(async () => {
      const parsed = parseFileText(await this.endpoint.get(filePath(scope, path)));
      if (!parsed.success) {
        throw new GatewayRequestError('invalid_json', 'File payload is invalid');
      }
      return parsed.data.text;
    });
  }

  writeFile(scope: FileScope, path: string, text: string): Observable<void> {
    return call(async () => {
      await this.endpoint.put(filePath(scope, path), { text });
    });
  }

  deleteFile(scope: FileScope, path: string): Observable<void> {
    return call(async () => {
      await this.endpoint.delete(filePath(scope, path));
    });
  }

  remove(botId: string, messageId: string): Observable<void> {
    return new Observable((subscriber) => {
      void this.endpoint
        .delete(messagePath(botId, messageId))
        .then(() => subscriber.complete())
        .catch((error: unknown) => subscriber.error(asRequestError(error)));
    });
  }

  send(
    botId: string,
    content: string,
    replyToId?: string,
    requestId?: string,
    screenshotPng?: string,
    sessionId?: string,
    attachments?: readonly OwnerFile[],
    device?: DeviceDescriptor,
    speech?: VoiceDelivery,
    viewing?: Place,
  ): Observable<ChatTurnSnapshot> {
    return new Observable((subscriber) => {
      const controller = new AbortController();
      void this.stream(
        botId,
        {
          content: stripHiddenText(content),
          ...(speech && 'followUp' in speech
            ? { followUpCallId: speech.callId, interrupted: speech.followUp }
            : speech
              ? { voiceCall: true, voiceWorker: true, voiceCallId: speech.callId }
              : {}),
          replyToId,
          requestId,
          screenshotPng,
          sessionId,
          ...(attachments?.length === 1 ? { attachment: attachments[0] } : {}),
          ...(attachments !== undefined && attachments.length > 1
            ? { attachments: [...attachments] }
            : {}),
          ...(device === undefined ? {} : { device }),
          ...(viewing === undefined ? {} : { viewing }),
        },
        controller.signal,
        subscriber,
        speech?.event,
      );
      return () => controller.abort();
    });
  }

  steer(
    botId: string,
    content: string,
    replyToId: string | undefined,
    requestId: string,
    device?: DeviceDescriptor,
    voiceCallId?: string,
    viewing?: Place,
  ): Observable<ChatMessage | null> {
    return call(async () => {
      try {
        const payload = await this.endpoint.post(`/v1/bots/${encodeURIComponent(botId)}/steer`, {
          content: stripHiddenText(content),
          replyToId,
          requestId,
          ...(voiceCallId ? { voiceCall: true, voiceCallId } : {}),
          ...(device === undefined ? {} : { device }),
          ...(viewing === undefined ? {} : { viewing }),
        });
        return isRecord(payload) ? readMessage(payload['message']) : null;
      } catch (error) {
        if (asRequestError(error).code === 'unavailable') {
          throw error;
        }
        return null;
      }
    });
  }

  stop(botId: string, turnId: string): Observable<readonly BotTurn[]> {
    return call(async () => {
      const payload = await this.endpoint.post(
        `/v1/bots/${encodeURIComponent(botId)}/turns/${encodeURIComponent(turnId)}/stop`,
        {},
      );
      const parsed = parseBotTurnList(payload);
      if (!parsed.success) {
        throw new GatewayRequestError('invalid_response', 'The running turns are invalid');
      }
      return parsed.data;
    });
  }

  contextGauge(botId: string): Observable<BotContext> {
    return call(async () =>
      gauge(await this.endpoint.get(`/v1/bots/${encodeURIComponent(botId)}/context`)),
    );
  }

  compactContext(botId: string): Observable<BotContext> {
    return call(async () =>
      gauge(await this.endpoint.post(`/v1/bots/${encodeURIComponent(botId)}/context/compact`, {})),
    );
  }

  agents(): Observable<AgentSummary[]> {
    return new Observable((subscriber) => {
      void this.endpoint
        .get('/v1/agents')
        .then((payload) => {
          const parsed = parseAgentList(payload);
          subscriber.next(parsed.success ? parsed.data.agents : []);
          subscriber.complete();
        })
        .catch((error: unknown) => subscriber.error(asRequestError(error)));
    });
  }

  servers(): Observable<HostMcpStatus[]> {
    return new Observable((subscriber) => {
      void this.endpoint
        .get('/v1/mcp/bridge')
        .then((payload) => {
          const parsed = parseHostMcpStatusList(payload);
          if (parsed.success) {
            subscriber.next(parsed.data.servers);
            subscriber.complete();
          } else {
            subscriber.error(new Error('The MCP server list is invalid'));
          }
        })
        .catch((error: unknown) => {
          const request = asRequestError(error);
          if (request.code === 'not_found') {
            subscriber.next([]);
            subscriber.complete();
            return;
          }
          subscriber.error(request);
        });
    });
  }

  saveServers(servers: readonly HostMcpHttpServer[]): Observable<HostMcpStatus[]> {
    return new Observable((subscriber) => {
      void this.endpoint
        .put('/v1/mcp/bridge', { servers })
        .then((payload) => {
          const parsed = parseHostMcpStatusList(payload);
          if (parsed.success) {
            subscriber.next(parsed.data.servers);
            subscriber.complete();
          } else {
            subscriber.error(new Error('The MCP server list is invalid'));
          }
        })
        .catch((error: unknown) => subscriber.error(asRequestError(error)));
    });
  }

  usage(fresh = false): Observable<ProviderUsage[]> {
    return new Observable((subscriber) => {
      void this.endpoint
        .get(fresh ? '/v1/providers/usage?refresh=1' : '/v1/providers/usage')
        .then((payload) => {
          const parsed = parseProviderUsageList(payload);
          if (parsed.success) {
            subscriber.next(parsed.data.providers);
            subscriber.complete();
          } else {
            subscriber.error(new Error('The provider usage list is invalid'));
          }
        })
        .catch((error: unknown) => subscriber.error(asRequestError(error)));
    });
  }

  startProviderSignIn(agent: string): Observable<AgentLogin> {
    return call(async () => {
      // A remote browser cannot receive a callback on the gateway's loopback address.
      const device =
        agent === 'vibe' &&
        !this.loopback.available() &&
        inferDesktopMode(this.endpoint.baseUrl()) === 'client';
      const parsed = parseAgentLogin(
        await this.endpoint.post(
          `/v1/agents/${encodeURIComponent(agent)}/login${device ? '?flow=device' : ''}`,
          {},
        ),
      );
      if (!parsed.success) {
        throw new GatewayRequestError('invalid_json', 'The sign-in page is invalid');
      }
      return parsed.data;
    });
  }

  waitProviderSignIn(agent: string): Observable<void> {
    return call(async () => {
      await this.endpoint.post(`/v1/agents/${encodeURIComponent(agent)}/login/wait`, {});
    });
  }

  finishProviderSignIn(agent: string, code: string): Observable<void> {
    return call(async () => {
      await this.endpoint.post(`/v1/agents/${encodeURIComponent(agent)}/login/code`, { code });
    });
  }

  cancelProviderSignIn(agent: string): Observable<void> {
    return call(async () => {
      await this.endpoint.delete(`/v1/agents/${encodeURIComponent(agent)}/login`);
    });
  }

  models(botId: string): Observable<ModelList> {
    return new Observable((subscriber) => {
      void this.endpoint
        .get(`/v1/bots/${encodeURIComponent(botId)}/models`)
        .then((payload) => {
          const parsed = parseModelList(payload);
          if (parsed.success) {
            subscriber.next(parsed.data);
            subscriber.complete();
          } else {
            subscriber.error(new Error('The model list is invalid'));
          }
        })
        .catch((error: unknown) => subscriber.error(asRequestError(error)));
    });
  }

  settings(): Observable<ServerSettings> {
    return call(async () => readSettings(await this.endpoint.get('/v1/settings')));
  }

  updateSettings(patch: UpdateServerSettingsRequest): Observable<ServerSettings> {
    return call(async () => readSettings(await this.endpoint.patch('/v1/settings', patch)));
  }

  providerModels(
    agent: string,
    model: string | null = null,
    defaults: 'agent' | 'bot' = 'agent',
  ): Observable<ModelList> {
    const query = new URLSearchParams({ agent });
    if (model !== null) query.set('model', model);
    if (defaults === 'bot') query.set('defaults', 'bot');
    return call(async () => {
      const parsed = parseModelList(await this.endpoint.get(`/v1/models?${query}`));
      if (!parsed.success) {
        throw new GatewayRequestError('invalid_json', 'The model list is invalid');
      }
      return parsed.data;
    });
  }

  async pairingState(id: string, cancel: boolean): Promise<'pending' | 'paired' | 'expired'> {
    const path = '/v1/pairing/' + encodeURIComponent(id);
    const result = cancel ? await this.endpoint.delete(path) : await this.endpoint.get(path);
    if (
      result &&
      typeof result === 'object' &&
      'state' in result &&
      (result.state === 'paired' || result.state === 'expired' || result.state === 'pending')
    )
      return result.state;
    throw new GatewayRequestError('invalid_json', 'Invalid pairing status');
  }

  pairDevice(device?: import('@fauve/shared').CreatePairingRequest): Observable<PairingCode> {
    return call(async () => {
      const parsed = parsePairingCode(
        await this.endpoint.post('/v1/pairing', device ?? { name: 'Phone', platform: 'ios' }),
      );
      if (!parsed.success) {
        throw new GatewayRequestError('invalid_json', 'The pairing code is invalid');
      }
      return parsed.data;
    });
  }

  pushKey(): Observable<string> {
    return call(async () => {
      const parsed = parsePushPublicKey(await this.endpoint.get('/v1/push/key'));
      if (!parsed.success) {
        throw new GatewayRequestError('invalid_json', 'The push key is invalid');
      }
      return parsed.data.publicKey;
    });
  }

  subscribePush(subscription: PushSubscriptionRequest): Observable<void> {
    return call(async () => {
      await this.endpoint.post('/v1/push/subscriptions', subscription);
    });
  }

  signIns(agent: string): Observable<AgentSignIn[]> {
    return call(async () =>
      readSignIns(await this.endpoint.get(`/v1/agents/${encodeURIComponent(agent)}/sign-ins`)),
    );
  }

  signIn(agent: string, account: string, key: string): Observable<AgentSignIn[]> {
    return call(async () =>
      readSignIns(
        await this.endpoint.put(
          `/v1/agents/${encodeURIComponent(agent)}/sign-ins/${encodeURIComponent(account)}`,
          { key },
        ),
      ),
    );
  }

  agentVersions(): Observable<AgentVersion[]> {
    return new Observable((subscriber) => {
      void this.endpoint
        .get('/v1/agents/versions')
        .then((payload) => {
          const parsed = parseAgentVersionList(payload);
          subscriber.next(parsed.success ? parsed.data.versions : []);
        })
        .catch(() => subscriber.next([]))
        .finally(() => subscriber.complete());
    });
  }

  installAgent(id: string): Observable<AgentSummary[]> {
    return call(async () => {
      const parsed = parseAgentList(
        await this.endpoint.post(`/v1/agents/${encodeURIComponent(id)}/install`, {}),
      );
      if (!parsed.success) {
        throw new GatewayRequestError('invalid_json', 'The agent list is invalid');
      }
      return parsed.data.agents;
    });
  }

  serverModels(): Observable<ModelList> {
    return call(async () => {
      const parsed = parseModelList(await this.endpoint.get('/v1/models'));
      if (!parsed.success) {
        throw new GatewayRequestError('invalid_json', 'The model list is invalid');
      }
      return parsed.data;
    });
  }

  modelLabel(): Observable<string> {
    return new Observable((subscriber) => {
      void this.endpoint
        .get('/health')
        .then((payload) => {
          const model =
            typeof payload === 'object' && payload !== null && 'model' in payload
              ? payload.model
              : null;
          subscriber.next(typeof model === 'string' ? model : '');
          subscriber.complete();
        })
        .catch((error: unknown) => subscriber.error(asRequestError(error)));
    });
  }

  listPending(botId?: string): Observable<Approval[]> {
    const query = new URLSearchParams({
      status: 'pending',
      ...(botId === undefined ? {} : { botId }),
    });
    return new Observable((subscriber) => {
      void this.endpoint
        .get(`/v1/approvals?${query.toString()}`)
        .then((payload) => {
          subscriber.next(readApprovals(payload));
          subscriber.complete();
        })
        .catch((error: unknown) => subscriber.error(asRequestError(error)));
    });
  }

  decide(approvalId: string, decision: ApprovalDecisionName): Observable<void> {
    return new Observable((subscriber) => {
      void this.endpoint
        .post(`/v1/approvals/${encodeURIComponent(approvalId)}`, { decision })
        .then(() => {
          subscriber.next();
          subscriber.complete();
        })
        .catch((error: unknown) => subscriber.error(asRequestError(error)));
    });
  }

  autonomy(botId: string, edit?: AutonomyEdit): Observable<AutonomyView> {
    const url = '/v1/bots/' + encodeURIComponent(botId) + '/autonomy';
    return call(async () =>
      autonomyView.parse(await (edit ? this.endpoint.patch(url, edit) : this.endpoint.get(url))),
    );
  }

  loadContext(botId: string): Observable<BotContextView> {
    return new Observable((subscriber) => {
      void this.readContext(botId)
        .then((view) => {
          subscriber.next(view);
          subscriber.complete();
        })
        .catch((error: unknown) => subscriber.error(asRequestError(error)));
    });
  }

  createRoutine(botId: string, input: CreateRoutineRequest): Observable<IssuedHookSecret | null> {
    return call(async () => {
      const created = parseCreatedRoutine(
        await this.endpoint.post(`/v1/bots/${encodeURIComponent(botId)}/routines`, input),
      );
      return created.success && created.data.secret !== undefined
        ? { routineId: created.data.id, secret: created.data.secret }
        : null;
    });
  }

  renewHookSecret(botId: string, routineId: string): Observable<IssuedHookSecret> {
    return call(async () => {
      const issued = parseHookSecretIssued(
        await this.endpoint.post(
          `/v1/bots/${encodeURIComponent(botId)}/routines/${encodeURIComponent(routineId)}/secret`,
          {},
        ),
      );
      if (!issued.success) {
        throw new Error('The gateway did not answer a new secret');
      }
      return { routineId, secret: issued.data.secret };
    });
  }

  updateRoutine(botId: string, routineId: string, patch: UpdateRoutineRequest): Observable<void> {
    return call(async () => {
      await this.endpoint.patch(
        `/v1/bots/${encodeURIComponent(botId)}/routines/${encodeURIComponent(routineId)}`,
        patch,
      );
    });
  }

  deleteRoutine(botId: string, routineId: string): Observable<void> {
    return call(async () => {
      await this.endpoint.delete(
        `/v1/bots/${encodeURIComponent(botId)}/routines/${encodeURIComponent(routineId)}`,
      );
    });
  }

  takeover(botId: string): Observable<string> {
    return this.browserAction(botId, 'takeover');
  }

  release(botId: string): Observable<string> {
    return this.browserAction(botId, 'release');
  }

  open(botId: string, url?: string): Observable<string> {
    return this.browserAction(botId, 'open', url === undefined ? {} : { url });
  }

  startSignIn(botId: string, url?: string): Observable<string> {
    return this.browserAction(botId, 'sign-in', url === undefined ? {} : { url });
  }

  finishSignIn(botId: string): Observable<string> {
    return this.browserAction(botId, 'sign-in-done');
  }

  private browserAction(
    botId: string,
    action: 'takeover' | 'release' | 'open' | 'sign-in' | 'sign-in-done',
    body: { url?: string } = {},
  ): Observable<string> {
    return new Observable((subscriber) => {
      void this.endpoint
        .post(`/v1/bots/${encodeURIComponent(botId)}/browser/${action}`, body)
        .then((payload) => {
          subscriber.next(readPhase(payload));
          subscriber.complete();
        })
        .catch((error: unknown) => subscriber.error(asRequestError(error)));
    });
  }

  private async readContext(botId: string): Promise<BotContextView> {
    const encoded = encodeURIComponent(botId);
    const [memory, skills, mcp, workspace, browser, routines] = await Promise.all([
      this.readMemorySummary(botId),
      this.endpoint.get(`/v1/bots/${encoded}/skills`),
      this.endpoint.get(`/v1/bots/${encoded}/mcp-servers`).catch(() => null),
      this.endpoint.get(`/v1/bots/${encoded}/workspace`),
      this.endpoint.get(`/v1/bots/${encoded}/browser`),
      this.endpoint.get(`/v1/bots/${encoded}/routines`),
    ]);
    return {
      memory,
      skills: readSkillNames(skills),
      mcp: readMcpNames(mcp),
      workspace: readFileNames(workspace, 'No workspace files'),
      browserPhase: readPhase(browser),
      routines: readRoutines(routines),
    };
  }

  private async readMemorySummary(botId: string): Promise<string> {
    const own = readMemory(await this.endpoint.get(memoryPath({ kind: 'bot', botId })));
    const shared =
      own.readsSharedMemory === true
        ? readMemory(await this.endpoint.get(memoryPath({ kind: 'shared' }))).text
        : '';
    return memorySummary(own.text, shared);
  }

  private async stream(
    botId: string,
    body: {
      content: string;
      replyToId?: string;
      requestId?: string;
      screenshotPng?: string;
      sessionId?: string;
      viewing?: Place;
      attachment?: OwnerFile;
      attachments?: OwnerFile[];
    },
    signal: AbortSignal,
    subscriber: {
      next: (snapshot: ChatTurnSnapshot) => void;
      error: (error: unknown) => void;
      complete: () => void;
    },
    speech?: (event: ServerEvent) => void,
  ): Promise<void> {
    try {
      const client =
        body.requestId && this.home.onStage()?.botId === botId
          ? {
              id: this.injector.get(GatewayConnection).activeId(),
              url: this.endpoint.baseUrl(),
            }
          : null;
      const current = () =>
        client &&
        !signal.aborted &&
        this.home.onStage()?.botId === botId &&
        client.id === this.injector.get(GatewayConnection).activeId() &&
        client.url === this.endpoint.baseUrl();
      const prior = await this.history(botId);
      const response = await this.endpoint.postStream(
        `/v1/bots/${encodeURIComponent(botId)}/messages`,
        current() ? { ...body, clientPreferences: true } : body,
        signal,
      );
      if (!response.ok || response.body === null) {
        const payload: unknown = await response.json().catch(() => null);
        throw failure(payload);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let user: ChatMessage | null = null;
      const streamApprovals = new Map<string, Approval>();
      const settledIds = new Set<string>();
      const latestApproval = (): Approval | null => [...streamApprovals.values()].at(-1) ?? null;
      let status: string | null = null;
      let source: ChatTurnSnapshot['source'];
      let intent: string | null = null;
      let receipts: RequestReceipt[] = [];
      let draftId = crypto.randomUUID();
      let draftAt = new Date().toISOString();
      let draft = '';
      const finished: ChatMessage[] = [];
      let done = false;
      const priorIds = new Set(prior.map((row) => row.id));
      let baseMessages: ChatMessage[] = prior;
      let baseDirty = true;
      const grown = (): ChatMessage[] => {
        if (!baseDirty) {
          return baseMessages;
        }
        const extra: ChatMessage[] = [];
        if (user !== null && !priorIds.has(user.id)) {
          extra.push(user);
        }
        for (const row of finished) {
          if (!priorIds.has(row.id) && row.id !== user?.id) {
            extra.push(row);
          }
        }
        baseMessages = extra.length === 0 ? prior : [...prior, ...extra];
        baseDirty = false;
        return baseMessages;
      };
      const requestRows = (last?: string) =>
        body.viewing && user
          ? {
              requestMessageIds: [
                user.id,
                ...finished.map((row) => row.id),
                ...(last ? [last] : []),
              ],
            }
          : {};
      const live = (): ChatTurnSnapshot => {
        const messages = grown();
        const writing = draft.length > 0 && user !== null;
        return {
          messages:
            writing && user !== null
              ? [...messages, draftMessage(draftId, draftAt, user, draft)]
              : messages,
          pendingApproval: latestApproval(),
          pendingApprovals: [...streamApprovals.values()],
          ...(settledIds.size > 0 ? { settledApprovalIds: [...settledIds] } : {}),
          status,
          ...(receipts.length ? { receipts } : {}),
          ...(source ? { source } : {}),
          ...requestRows(writing ? draftId : undefined),
          draftId: writing ? draftId : null,
          ...(writing || finished.length > 0 ? { streaming: true } : {}),
        };
      };
      let changed = false;
      const emit = (): void => {
        changed = true;
      };
      const flush = (): void => {
        if (changed && user !== null) {
          subscriber.next(live());
        }
        changed = false;
      };
      while (!signal.aborted) {
        const chunk = await readBeforeIdle(reader, this.streamIdleMs);
        if (chunk.done) {
          break;
        }
        buffer += decoder.decode(chunk.value, { stream: true });
        const consumed = consumeSseBuffer(buffer);
        buffer = consumed.rest;
        for (const event of consumed.events) {
          if (event.type === 'chat.preferences') {
            if (event.requestId === body.requestId && current() && !response.redirected) {
              const reply = this.injector.get(CompanionPreferences).read(event.area);
              if (reply)
                void this.endpoint
                  .put('/v1/companion/preferences/' + event.nonce, reply, 'error')
                  .catch(() => undefined);
            }
            continue;
          }
          speech?.(event);
          if (!speech) receipts = nextReceipts(receipts, event);
          if (event.type === 'chat.ack') {
            user = speech ? { ...event.userMessage, spoken: true } : event.userMessage;
            baseDirty = true;
            emit();
          } else if (event.type === 'chat.routed' && speech && event.sessionId) {
            user = routedMessage(user, event.sessionId);
            baseDirty = true;
            emit();
          } else if (event.type === 'approval.required') {
            if (!settledIds.has(event.approval.id)) {
              streamApprovals.set(event.approval.id, event.approval);
            }
            emit();
          } else if (event.type === 'approval.settled') {
            settledIds.add(event.approvalId);
            streamApprovals.delete(event.approvalId);
            emit();
          } else if (event.type === 'chat.status') {
            status = event.status;
            source = event.kind;
            if (event.kind === 'intent') {
              intent = event.status;
            }
            emit();
          } else if (event.type === 'chat.delta') {
            if (!speech) draft += event.delta;
            status = intent ?? 'Writing the reply';
            source = 'delta';
            emit();
          } else if (event.type === 'chat.message') {
            if (!event.message.spoken) {
              finished.push(event.message);
              baseDirty = true;
            }
            if (source === 'delta') {
              source = undefined;
              status = intent ?? 'Working on it';
            }
            draft = '';
            draftId = crypto.randomUUID();
            draftAt = new Date().toISOString();
            emit();
          } else if (event.type === 'chat.done') {
            flush();
            done = true;
            streamApprovals.clear();
            subscriber.next({
              messages: withRow(prior, user, finished, event.assistantMessage),
              ...requestRows(event.assistantMessage.id),
              done: true,
              pendingApproval: null,
              pendingApprovals: [],
              ...(settledIds.size > 0 ? { settledApprovalIds: [...settledIds] } : {}),
              ...(event.notify === undefined ? {} : { notify: event.notify }),
            });
          } else if (event.type === 'chat.error') {
            changed = false;
            if (user !== null) {
              subscriber.next({
                messages: grown(),
                pendingApproval: latestApproval(),
                pendingApprovals: [...streamApprovals.values()],
                ...(settledIds.size > 0 ? { settledApprovalIds: [...settledIds] } : {}),
              });
            }
            throw new GatewayRequestError('chat_error', event.message, event.agent);
          }
        }
        flush();
      }
      if (!signal.aborted) {
        if (!done && (draft.length > 0 || finished.length > 0)) {
          subscriber.next({
            messages: grown(),
            pendingApproval: latestApproval(),
            pendingApprovals: [...streamApprovals.values()],
            ...(settledIds.size > 0 ? { settledApprovalIds: [...settledIds] } : {}),
          });
        }
        subscriber.complete();
      }
    } catch (error) {
      if (!signal.aborted) {
        subscriber.error(asRequestError(error));
      }
    }
  }
}

function routedMessage(message: ChatMessage | null, sessionId: string): ChatMessage | null {
  return message ? { ...message, sessionId } : null;
}

function snapshot(
  prior: ChatMessage[],
  user: ChatMessage | null,
  pendingApproval: Approval | null,
): ChatTurnSnapshot {
  return {
    messages: user === null || prior.some((row) => row.id === user.id) ? prior : [...prior, user],
    pendingApproval,
  };
}

function draftMessage(
  id: string,
  createdAt: string,
  user: ChatMessage,
  content: string,
): ChatMessage {
  return {
    id,
    botId: user.botId,
    ...(user.boardId ? { boardId: user.boardId } : {}),
    role: 'assistant',
    content,
    createdAt,
    sourceDeviceId: null,
    screenshotId: null,
  };
}

function withRow(
  prior: ChatMessage[],
  user: ChatMessage | null,
  finished: readonly ChatMessage[],
  assistant: ChatMessage,
): ChatMessage[] {
  const { messages } = snapshot(prior, user, null);
  const rows = [...messages];
  for (const row of [...finished, assistant]) {
    if (!rows.some((known) => known.id === row.id)) {
      rows.push(row);
    }
  }
  return rows;
}

function readSignIns(payload: unknown): AgentSignIn[] {
  const parsed = parseAgentSignInList(payload);
  if (!parsed.success) {
    throw new GatewayRequestError('invalid_json', 'The sign-in list is invalid');
  }
  return parsed.data.signIns;
}

function readBots(payload: unknown): Bot[] {
  if (!isRecord(payload) || !Array.isArray(payload['bots'])) {
    throw new GatewayRequestError('invalid_json', 'Agent list is invalid');
  }
  return payload['bots'].map(readBot);
}

function readBot(payload: unknown): Bot {
  const parsed = parseBot(payload);
  if (!parsed.success) {
    throw new GatewayRequestError('invalid_json', 'Agent payload is invalid');
  }
  return parsed.data;
}

function readSections(payload: unknown): string[] {
  const parsed = parseSectionList(payload);
  if (!parsed.success) {
    throw new GatewayRequestError('invalid_json', 'Section list is invalid');
  }
  return parsed.data.sections;
}

function messagePath(botId: string, messageId: string): string {
  return `/v1/bots/${encodeURIComponent(botId)}/messages/${encodeURIComponent(messageId)}`;
}

function readMessages(payload: unknown): ChatMessage[] {
  if (!isRecord(payload) || !Array.isArray(payload['messages'])) {
    throw new GatewayRequestError('invalid_json', 'Message list is invalid');
  }
  const rows: unknown[] = payload['messages'];
  const messages = rows.map(parseMessageRow).filter((row) => row !== null);
  if (rows.length > 0 && messages.length === 0) {
    throw new GatewayRequestError('invalid_json', 'Message list is invalid');
  }
  return visibleChatHistory(messages);
}

function readApprovals(payload: unknown): Approval[] {
  if (!isRecord(payload) || !Array.isArray(payload['approvals'])) {
    throw new GatewayRequestError('invalid_json', 'Approval list is invalid');
  }
  return payload['approvals'].map((item) => {
    const parsed = parseApproval(item);
    if (!parsed.success) {
      throw new GatewayRequestError('invalid_json', 'Approval list is invalid');
    }
    return parsed.data;
  });
}

function readMessage(payload: unknown): ChatMessage {
  const message = parseMessageRow(payload);
  if (message === null || message.content.length === 0) {
    throw new GatewayRequestError('invalid_json', 'Message list is invalid');
  }
  return message;
}

function parseMessageRow(payload: unknown): ChatMessage | null {
  if (!isRecord(payload)) {
    return null;
  }
  const id = payload['id'];
  const botId = payload['botId'];
  const role = payload['role'];
  const content = payload['content'];
  const createdAt = payload['createdAt'];
  const sourceDeviceId = payload['sourceDeviceId'];
  const screenshotId = payload['screenshotId'];
  if (
    typeof id !== 'string' ||
    typeof botId !== 'string' ||
    (role !== 'user' && role !== 'assistant') ||
    typeof content !== 'string' ||
    typeof createdAt !== 'string' ||
    (sourceDeviceId !== undefined &&
      sourceDeviceId !== null &&
      typeof sourceDeviceId !== 'string') ||
    (screenshotId !== undefined && screenshotId !== null && typeof screenshotId !== 'string')
  ) {
    return null;
  }
  return {
    id,
    botId,
    role,
    content: role === 'assistant' ? withoutWaitingLine(content) : content,
    createdAt,
    sourceDeviceId: typeof sourceDeviceId === 'string' ? sourceDeviceId : null,
    screenshotId: typeof screenshotId === 'string' ? screenshotId : null,
    ...messageExtras(payload['replyToId'], payload['reactions'], payload['attachments']),
    ...(role === 'assistant' && typeof payload['shoppingListId'] === 'string'
      ? { shoppingListId: payload['shoppingListId'] }
      : {}),
    ...(payload['spoken'] === true ? { spoken: true as const } : {}),
    ...(payload['origin'] === 'routine' ? { origin: 'routine' as const } : {}),
    ...(typeof payload['boardId'] === 'string' ? { boardId: payload['boardId'] } : {}),
    ...(typeof payload['sessionId'] === 'string' ? { sessionId: payload['sessionId'] } : {}),
  };
}

function messageExtras(
  replyToId: unknown,
  reactions: unknown,
  attachments: unknown,
): Pick<ChatMessage, 'replyToId' | 'reactions' | 'attachments'> {
  const known = Array.isArray(reactions)
    ? reactions.filter((value): value is MessageReaction =>
        (messageReactions as readonly unknown[]).includes(value),
      )
    : [];
  const files = attachments === undefined ? null : parseMessageAttachments(attachments);
  return {
    ...(typeof replyToId === 'string' ? { replyToId } : {}),
    ...(known.length > 0 ? { reactions: known } : {}),
    ...(files?.success === true ? { attachments: files.data } : {}),
  };
}

function failure(payload: unknown): GatewayRequestError {
  if (!isRecord(payload) || !isRecord(payload['error'])) {
    return new GatewayRequestError('unavailable', 'Gateway unavailable');
  }
  const code = payload['error']['code'];
  const message = payload['error']['message'];
  if (typeof code === 'string' && typeof message === 'string' && message.length > 0) {
    return new GatewayRequestError(code, message);
  }
  return new GatewayRequestError('unavailable', 'Gateway unavailable');
}

function gauge(payload: unknown): BotContext {
  const parsed = parseBotContext(payload);
  if (!parsed.success) {
    throw new GatewayRequestError('invalid_response', 'The context gauge is invalid');
  }
  return parsed.data;
}

function asRequestError(error: unknown): GatewayRequestError {
  if (error instanceof GatewayRequestError) {
    return error;
  }
  return new GatewayRequestError('unavailable', 'Gateway unavailable');
}

type ByteReader<T> = { read(): Promise<{ done: boolean; value?: T }> };

async function readBeforeIdle<T>(
  reader: ByteReader<T>,
  idleMs: number,
): Promise<{ done: boolean; value?: T }> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      reader.read(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new GatewayRequestError('unavailable', 'The reply stream stopped')),
          idleMs,
        );
      }),
    ]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

function memoryPath(scope: MemoryScope): string {
  return scope.kind === 'shared'
    ? '/v1/shared/memory'
    : `/v1/bots/${encodeURIComponent(scope.botId)}/memory`;
}

function readMemory(payload: unknown): MemoryText {
  if (
    !isRecord(payload) ||
    typeof payload['text'] !== 'string' ||
    (payload['updatedAt'] !== null && typeof payload['updatedAt'] !== 'string')
  ) {
    throw new GatewayRequestError('invalid_json', 'Memory payload is invalid');
  }
  const reads = payload['readsSharedMemory'];
  return {
    text: payload['text'],
    updatedAt: payload['updatedAt'],
    ...(typeof reads === 'boolean' ? { readsSharedMemory: reads } : {}),
  };
}

function readSettings(payload: unknown): ServerSettings {
  const parsed = parseServerSettings(payload);
  if (!parsed.success) {
    throw new GatewayRequestError('invalid_json', 'Server settings payload is invalid');
  }
  return parsed.data;
}

function call<T>(run: () => Promise<T>): Observable<T> {
  return new Observable((subscriber) => {
    run()
      .then((value) => {
        subscriber.next(value);
        subscriber.complete();
      })
      .catch((error: unknown) => subscriber.error(asRequestError(error)));
  });
}

function filePath(scope: FileScope, path: string): string {
  const base =
    scope.kind === 'shared'
      ? '/v1/shared/file'
      : `/v1/bots/${encodeURIComponent(scope.botId)}/workspace/file`;
  return `${base}?path=${encodeURIComponent(path)}`;
}

function memorySummary(own: string, shared: string): string {
  const count = (text: string): number =>
    text.split('\n').filter((line) => line.trim().length > 0).length;
  const mine = count(own);
  const everyone = count(shared);
  const parts = [
    ...(mine > 0 ? [mine === 1 ? '1 memory' : `${mine} memories`] : []),
    ...(everyone > 0 ? [`${everyone} shared`] : []),
  ];
  return parts.length === 0 ? 'No memory yet' : parts.join(' · ');
}

function readSkills(payload: unknown): Skill[] {
  if (!isRecord(payload) || !Array.isArray(payload['skills'])) {
    throw new GatewayRequestError('invalid_json', 'Skill list is invalid');
  }
  return payload['skills'].flatMap((item) => {
    const parsed = parseSkill(item);
    return parsed.success ? [parsed.data] : [];
  });
}

function mcpPath(botId: string): string {
  return botId === sharedMcpScope
    ? '/v1/mcp-servers'
    : `/v1/bots/${encodeURIComponent(botId)}/mcp-servers`;
}

function readMcpNames(payload: unknown): string {
  const parsed = parseMcpServerList(payload);
  const names = parsed.success ? parsed.data.servers.map((server) => server.name) : [];
  return names.length === 0 ? 'No MCP servers' : names.join(', ');
}

function readSkillNames(payload: unknown): string {
  const names = readSkills(payload).map((skill) => skill.name);
  return names.length === 0 ? 'No skills' : names.join(', ');
}

function readFiles(payload: unknown): WorkspaceFiles {
  if (!isRecord(payload) || !Array.isArray(payload['files'])) {
    throw new GatewayRequestError('invalid_json', 'File list is invalid');
  }
  const files = payload['files'].map((item) => {
    const parsed = parseWorkspaceFile(item);
    if (!parsed.success) {
      throw new GatewayRequestError('invalid_json', 'File list is invalid');
    }
    return parsed.data;
  });
  return { files, truncated: payload['truncated'] === true };
}

function readFileNames(payload: unknown, empty: string): string {
  const count = readFiles(payload).files.length;
  return count === 0 ? empty : count === 1 ? '1 file' : `${count} files`;
}

function readRoutines(payload: unknown): RoutineView[] {
  if (!isRecord(payload) || !Array.isArray(payload['routines'])) {
    throw new GatewayRequestError('invalid_json', 'Routine list is invalid');
  }
  return payload['routines'].map((item) => {
    const parsed = parseRoutineView(item);
    if (!parsed.success) {
      throw new GatewayRequestError('invalid_json', 'Routine list is invalid');
    }
    return parsed.data;
  });
}

function readPhase(payload: unknown): string {
  const parsed = parseBrowserStatus(payload);
  if (!parsed.success) {
    throw new GatewayRequestError('invalid_json', 'Browser status is invalid');
  }
  return parsed.data.phase;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
