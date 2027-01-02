import { CompanionPreferences } from './companion-preferences.js';
import { automationChange, bookmarkChange, isSpecialist } from '@fauve/shared';
import {
  managedEdit,
  decide as decideAutomation,
  overview as automationOverview,
} from './mascot.js';
import { wallDay as automationDay } from './agenda-store.js';
import { readAgenda } from './agenda.js';
import { agendaCommand } from '@fauve/shared';
import { agendaRequest } from './agenda.js';
import { runAgenda } from './agenda-scheduler.js';
import { createCompanionApp } from './companion-app.js';
import type { CalendarBridge } from './plugin-calendar.js';
import { azureBoard } from './azure-board.js';
import { azureWorkItemStates } from './azure-work-item-states.js';
import { workItemStateQueue } from './board-work-item-states.js';
import { workItemQueue } from './board-automation.js';
import { assessWorkItem } from './board-assessment.js';
import { draftPlugin } from './plugin-draft.js';
import { pluginCommand, pluginPublication } from '@fauve/shared';
import { pluginCatalog, publishPlugin } from './plugin-catalog.js';
import type { PluginsMcp } from './plugins-mcp.js';
import { parseShoppingChange, shoppingIntent } from '@fauve/shared';
import { autoEffortId, availableEffort } from './auto-effort.js';
import { liveCalls } from './live-voice.js';
import { callExcerptsSchema, liveRequestSchema, ownerFilesSchema } from '@fauve/shared';
import { listVoxtralModels, remoteStatus, transcribeRemote } from './stt.js';
import { publishedTemplates, publishTemplate, validCode } from './template-catalog.js';
import { awakenCompanion, companionOf, newsPrompt, throughCompanion } from './companion.js';
import { skillNameFor, templateSkill } from './doctor-golem.js';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { byteRange } from './byte-range.js';
import { hasWebBuild, sendUpdatingPage, serveWebApp } from './web-app.js';
import { redactOwnerMessage } from './owner-secrets.js';
import { sendAppRunner, sendYoutubeEmbed } from './embed.js';
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  parseComputerActionRequest,
  parseComputerRegistration,
  parseComputerResult,
  parseTabAnswer,
  parseGolemTabAnswer,
  parseTabPresence,
  pngSize,
  agentSignedOutCode,
  maskedSecret,
  redactSecrets,
  type ActivityChanged,
  type BotStreamEvent,
  parseTmuxInput,
  type TmuxFrame,
} from '@fauve/shared';
import {
  attachmentMaxLabel,
  encodeServerEvent,
  ownerFileBodyMaxBytes,
  parseAgentLoginCodeRequest,
  parseAgentSignInRequest,
  parseApprovalDecisionRequest,
  appleAppsServerName,
  parseCompleteLocalCommandRequest,
  doctorGolemId,
  tabPilotId,
  parseBotLayoutRequest,
  parseCreateBotRequest,
  companionRequestSchema,
  saveCompanionPresetSchema,
  companionReadChangeSchema,
  golemTemplates,
  parseCreatePairingRequest,
  parsePushSubscriptionRequest,
  autonomyEdit,
  parseCreateRoutineRequest,
  parseRotateHookSecretRequest,
  hookSecretPrefix,
  type CreatedRoutine,
  type HookSecretIssued,
  parseUpdateRoutineRequest,
  parseRedeemPairingRequest,
  parseSaveSkillRequest,
  parseSetSkillGlobalRequest,
  parsePlace,
  viewedBoard,
  parseSendMessageRequest,
  showsPlacesQuery,
  stripHiddenText,
  parseOwnerFile,
  parseOwnerFiles,
  ownerAttachmentMaxPerMessage,
  type OwnerFile,
  parseUpdateMemoryRequest,
  parseWriteFileRequest,
  skillNamePattern,
  parseUpdateMessageRequest,
  parseRouteMessageRequest,
  type ChatMessage,
  type MessageAttachment,
  type ServerEvent,
  parseUpdateSessionRequest,
  sessionQueryMaxLength,
  sessionsRunningMax,
  sessionSearchMax,
  parseUpdateBotRequest,
  parseModelList,
  mcpServerView,
  parseMcpServer,
  parseMcpServerFlag,
  parseSaveSecretRequest,
  parseGolemSecretRequest,
  isUiSecretName,
  secretHost,
  secretHosts,
  mergedSecretHosts,
  mergedSecretComputers,
  secretComputer,
  parseSharedMcpToggle,
  secretNamePattern,
  secretRefs,
  sharedMcpScope,
  parseMcpSignInComplete,
  parseMcpSignInRequest,
  parseConnectorToggle,
  parseUpdateServerSettingsRequest,
  parseBrowserCopyRequest,
  parseBrowserInput,
  parseBrowserOpenRequest,
  protocolVersion,
  fauveVersion,
  browserFrameUrlMaxLength,
  browserTabTitleMaxLength,
  type Approval,
  type AppleAppsStatus,
  type Bot,
  type ConnectorList,
  type Device,
  type DeviceDescriptor,
  type HookAccepted,
  type McpServer,
  type MacAutomationAccess,
  messageMaxLength,
  visibleChatHistory,
  type HostActivity,
  type ModelList,
  type Place,
  type ProviderUsage,
  type Routine,
  type ServerSettings,
  type UpdateServerSettingsRequest,
  type TailscaleStatus,
  defaultSpeech,
  speechRequestSchema,
  sttUpdateSchema,
  voiceMaxBytes,
  type VoiceStatus,
  usageRetentionDefaultDays,
} from '@fauve/shared';
import type { Kokoro } from './kokoro.js';
import type { Voice } from './voice.js';
import { authorizePeer, hasProxyHeaders, isLoopbackAddress } from './access.js';
import {
  newAttachmentToken,
  readAttachmentBytes,
  readAttachmentMeta,
  servedAttachment,
  removeAttachment,
  linkAttachment,
  storeChatOwnerFile,
} from './attachments.js';
import {
  applyApprovalDecision,
  expirePending,
  isOwnerOnlyApprovalAction,
} from './approval-lifecycle.js';
import {
  BrowserLiveUnavailableError,
  browserTabChangedMessage,
  createBrowserDriver,
  privateTargetMessage,
  signInUnavailableMessage,
  signingInMessage,
  type BrowserDriver,
  type BrowserTabList,
  type LiveFrame,
} from './browser-driver.js';
import { launchChromiumPage } from './playwright-page.js';
import {
  agentChangedReason,
  botDeletedReason,
  isPlainChat,
  ownerFilesFolder,
  ownerStoppedReason,
  findReachableBot,
  resumeUnfinishedTurns,
  botProvider,
  runChatTurn,
  type ChatTurnDeps,
  type SteerTurn,
} from './chat-turn.js';
import { decodeScreenshotPng } from './computer.js';
import { needsDeviceScreenshot, parseDoCommand } from './do-command.js';
import { newDeviceToken, newPairingCode, sha256Text } from './device-crypto.js';
import { isCronExpression, nextCron } from './cron.js';
import { createDecisionGate, type DecisionGate } from './decision-gate.js';
import { resolveDeviceOrigin } from './device-origin.js';
import { quickCommand } from './live-followup.js';
import { SessionDispatcher, publicSession } from './session-dispatch.js';
import { converse } from './voice-companion.js';
import { askRouter, mergeNotes, prepareRouter } from './orchestrator.js';
import { BotTurns, turnLabel } from './bot-turns.js';
import { ActivityHub } from './activity.js';
import { BackgroundJobs, hostProbe, type BackgroundJobsOptions } from './background-jobs.js';
import { TmuxSessions, type TmuxSessionsOptions } from './tmux-sessions.js';
import { CloudSessions, ghCloudPrLookup, type CloudSessionsOptions } from './cloud-sessions.js';
import { gitRepoOf, learnCheckoutRepos } from './coder-worktrees.js';
import { runNoteTurn, runWake } from './wake-turn.js';
import { GolemQueue } from './golem-queue.js';
import {
  ghPrSource,
  prWatchEveryMs,
  PrWatcher,
  prEventLabel,
  prEventPrompt,
  type PrSource,
  type PrWatchConfig,
} from './pr-watch.js';
import type { AgentCatalog } from './agent-catalog.js';
import type { ModelProvider } from './echo-provider.js';
import { ClaudeCodeModelProvider } from './claude-provider.js';
import {
  defaultCatalog,
  effortsFor,
  isCatalogId,
  modelTarget,
  type ModelCatalog,
  type ModelCatalogs,
  type ModelTarget,
} from './model-catalog.js';
import type { AgentSignIns, SignInOutcome } from './agent-sign-in.js';
import type { AgentLoginOutcome, AgentLogins } from './agent-login.js';
import { emptyMcpBridge, type McpBridge } from './mcp-bridge.js';
import { McpOAuth } from './mcp-oauth.js';
import { createMcpAuthCards, type McpAuthCards } from './mcp-auth-card.js';
import { oneLine } from './model-context.js';
import { printable } from './printable.js';
import { clearProviderUsageCache, readProviderUsage } from './provider-usage.js';
import type { GatewayActivity } from './idle-update.js';
import { hasRunningChannels } from './channel-run.js';
import type { HostUpdater } from './host-update.js';
import { tokenUsageSessionPage, tokenUsageReport } from './token-usage.js';
import { defaultFallbacks, serverFallbacks, type FallbackEntry } from './provider-fallback.js';
import type { BoardMcp } from './board-mcp.js';
import type { CompanionMcp } from './companion-mcp.js';
import type { Stage } from './stage.js';
import type { BoardSource } from './board-github.js';
import { boardMergeCheck, checkCardPulls } from './board-prs.js';
import { cancelChecks, hasRunningCards, resumeWaitingCards, runReady } from './board-run.js';
import type { BotsMcp } from './bots-mcp.js';
import type { BrowserMcp } from './browser-mcp.js';
import type { ComputerMcp } from './computer-mcp.js';
import type { ComputerControls } from './computer-control.js';
import type { LiveDesktop } from './live-desktop.js';
import type { ComputerHub } from './computers.js';
import { tabPilotOnlyMessage, type TabHub } from './browser-tabs.js';
import type { ExtensionBrowser } from './golem-browser.js';
import type { TabMcp } from './tab-mcp.js';
import { canDeferSkill } from './turn-context.js';
import type { UiMcp } from './ui-guide.js';
import type { Backups } from './backups.js';
import { insightRoutes } from './insight-http.js';
import type { MessageSearch } from './message-search.js';
import {
  createKeyedRateLimiter,
  createRateLimiter,
  type KeyedRateLimiter,
  type RateLimiter,
} from './rate-limit.js';
import { connectorDefinitions, connectorList, findConnector } from './connectors.js';
import type { Office365SignInManager } from './office365.js';
import { createOffice365SignIn } from './office365.js';
import { hookAddition, routineContent, runDueRoutines, runRoutine } from './routines.js';
import { ReactionTurns, reactionTurnDelayMs, runReactionTurn } from './reaction-turns.js';
import { generateHookSecret, HookDeliveries, verifyHookSignature } from './hook-signature.js';
import { tailscaleStatus } from './tailscale.js';
import { pushEndpointAllowed, vapidKeys, type Notify } from './push.js';
import { formatGatewayRequest } from './request-log.js';
import { hostDeviceId, type ApprovalFilter, type BotStore, type DeviceIdentity } from './store.js';
import { authorizeRoute, seesGolem, type MemberAccess } from './authorization.js';
import { me, memberRoutes } from './members-http.js';
import { boardRoutes } from './boards-http.js';
import { channelRoutes, deleteChannel, storeChannelFiles, dropSent } from './channels-http.js';
import { contextRoutes, golemContext, onCompacting, idleCompactions } from './context-http.js';
import { sketchRoutes } from './sketches-http.js';
import { usageRoutes } from './usage-http.js';
import { readBuildSha } from './build-info.js';
import {
  containedPath,
  deleteContainedFile,
  listContainedFilesAsync,
  readContainedFile,
  removeBotFolder,
  removeContainedFolder,
  writeContainedFile,
} from './workspace.js';

export type GatewayHttpOptions = {
  readonly store: BotStore;
  readonly webRoot?: string;
  readonly provider: ModelProvider;
  readonly agents?: AgentCatalog;
  readonly codeSessions?: import('./coder.js').CodeSessions;
  readonly models?: ModelCatalogs;
  readonly signIns?: AgentSignIns;
  readonly logins?: AgentLogins;
  readonly updateActivity?: GatewayActivity;
  readonly hostUpdater?: HostUpdater;
  readonly backups?: Backups;
  readonly search?: MessageSearch;
  readonly providerUsage?: (fresh: boolean) => Promise<ProviderUsage[]>;
  readonly kokoro?: Kokoro;
  readonly voice?: Voice;
  readonly calendarBridge?: CalendarBridge;
  readonly macAutomation?: () => Promise<MacAutomationAccess>;
  readonly appleAppsServer?: () => McpServer;
  readonly office365SignIn?: Office365SignInManager;
  readonly log?: (line: string) => void;
  readonly buildSha?: string | null;
  readonly corsOrigin: string;
  readonly ids: () => string;
  readonly clock: () => Date;
  readonly rateLimitMax: number;
  readonly rateLimitWindowMs: number;
  readonly bodyLimitBytes: number;
  readonly sseHeartbeatMs?: number;
  readonly steerTimeoutMs?: number;
  readonly reactionTurnMs?: number;
  readonly orchestrationOn?: boolean;
  readonly dispatcher?: SessionDispatcher;
  readonly sessionPruneMs?: number;
  readonly routerTimeoutMs?: number;
  readonly sessionsRunningMax?: number;
  readonly sandboxRoot?: string;
  readonly medicReport?: ChatTurnDeps['medicReport'];
  readonly workspaceRoot?: string;
  readonly sharedRoot?: string;
  readonly attachmentsRoot?: string;
  readonly profilesRoot?: string;
  readonly acpRoot?: string;
  readonly templateCatalog?: string;
  readonly turnDrainMs?: number;
  readonly screenshotsRoot?: string;
  readonly browser?: BrowserDriver;
  readonly mcp?: McpBridge;
  readonly mcpOAuth?: McpOAuth;
  readonly mcpAuthCards?: McpAuthCards;
  readonly browserMcp?: BrowserMcp;
  readonly extensionBrowser?: Pick<ExtensionBrowser, 'forget'>;
  readonly botsMcp?: BotsMcp;
  readonly boardMcp?: BoardMcp;
  readonly companionMcp?: CompanionMcp;
  readonly stage?: Stage;
  readonly preferences?: CompanionPreferences;
  readonly pluginsMcp?: PluginsMcp;
  readonly computers?: ComputerHub;
  readonly liveDesktop?: LiveDesktop;
  readonly computerMcp?: ComputerMcp;
  readonly computerControls?: ComputerControls;
  readonly computerPollMs?: number;
  readonly tabs?: TabHub;
  readonly tabMcp?: TabMcp;
  readonly uiMcp?: UiMcp;
  readonly approvalTimeoutMs?: number;
  readonly maxTurnMs?: number;
  readonly backgroundJobs?: BackgroundJobsOptions | false;
  readonly tmux?: TmuxSessionsOptions | false;
  readonly cloudSessions?: Partial<CloudSessionsOptions> & { readonly stateFile: string | null };
  readonly activityTickMs?: number;
  readonly boardPoll?: { readonly everyMs: number; readonly sourceFor?: BoardSource };
  readonly prWatch?: {
    readonly config: PrWatchConfig;
    readonly stateFile: string;
    readonly source?: PrSource;
  };
  readonly cardCheckMs?: number;
  readonly cardWaitMaxMs?: number;
  readonly token?: string;
  readonly trustLoopback?: boolean;
  readonly extensionIds?: readonly string[];
  readonly tailscale?: TailscaleStatus;
  readonly hostnames?: readonly string[];
  readonly notify?: Notify;
  readonly now?: () => Date;
  readonly peerAddress?: (req: IncomingMessage) => string | undefined;
  readonly schedulerMs?: number;
  readonly schedulerOn?: boolean;
  readonly routineLimit?: number;
  readonly autonomousOn?: boolean;
  readonly providerFallbackOn?: boolean;
};

export function serverFallbackList(options: GatewayHttpOptions): readonly FallbackEntry[] | null {
  return serverFallbacks(options.store.readSettings(), options.providerFallbackOn ?? true);
}

export function serverSettings(options: GatewayHttpOptions): ServerSettings {
  const stored = options.store.readSettings();
  const saved = serverFallbacks(stored, options.providerFallbackOn ?? true);
  const fallbacks =
    saved ?? defaultFallbacks(null, stored.defaultAgent ?? null, options.agents?.list() ?? []);
  return {
    name: stored.name ?? null,
    preferredName: stored.preferredName ?? null,
    speech: stored.speech ?? defaultSpeech,
    defaultModel: stored.defaultModel ?? null,
    defaultEffort: stored.defaultEffort ?? null,
    routineModel: stored.routineModel ?? null,
    approvalTimeoutMs: stored.approvalTimeoutMs ?? options.approvalTimeoutMs ?? 60_000,
    scheduler: stored.scheduler ?? options.schedulerOn ?? true,
    autonomous: stored.autonomous ?? options.autonomousOn ?? true,
    defaultAgent: stored.defaultAgent ?? null,
    icon: stored.icon ?? null,
    providerFallback: saved === null || saved.length > 0,
    providerFallbacks: fallbacks.map((entry) => ({ ...entry })),
    orchestration: stored.orchestration ?? options.orchestrationOn ?? false,
    sessionsRunningMax:
      stored.sessionsRunningMax ?? options.sessionsRunningMax ?? sessionsRunningMax,
    orchestratorModel: stored.orchestratorModel ?? null,
    browserBackend: stored.browserBackend ?? 'auto',
    usageRetentionDays: stored.usageRetentionDays ?? usageRetentionDefaultDays,
    companionId: companionOf(options.store)?.id ?? null,
    companionManner: stored.companionManner ?? null,
  };
}

type ApiError = { readonly error: { readonly code: string; readonly message: string } };

const runningBuildSha = readBuildSha();

const invalidJson: ApiError = {
  error: { code: 'invalid_json', message: 'Request body must be JSON' },
};
const bodyTooLarge: ApiError = {
  error: { code: 'body_too_large', message: 'Request body is too large' },
};
const invalidBot: ApiError = { error: { code: 'invalid_bot', message: 'Agent name is invalid' } };
const botBuiltIn: ApiError = {
  error: { code: 'bot_built_in', message: 'Medic is built in and cannot be deleted' },
};
const invalidLayout: ApiError = {
  error: { code: 'invalid_layout', message: 'Sidebar layout is invalid' },
};
const invalidBotUpdate: ApiError = {
  error: { code: 'invalid_bot', message: 'Agent update is invalid' },
};
const invalidAgent: ApiError = {
  error: { code: 'invalid_agent', message: 'This agent is not known' },
};
const modelsUnsupported: ApiError = {
  error: { code: 'models_unsupported', message: "This agent's provider cannot pick a model" },
};
const modelsUnavailable = (catalog: ModelCatalog | undefined): ApiError => ({
  error: {
    code: catalog?.signedOut?.() === true ? agentSignedOutCode : 'models_unavailable',
    message: `The model list could not be read from the agent: ${catalog?.failure() ?? 'no catalog'}`,
  },
});
const unknownModel: ApiError = {
  error: { code: 'unknown_model', message: 'The CLI does not offer this model' },
};
const unknownEffort: ApiError = {
  error: { code: 'unknown_effort', message: 'The CLI does not offer this effort for the model' },
};
const botNotFound: ApiError = { error: { code: 'bot_not_found', message: 'Agent not found' } };
const notFound: ApiError = { error: { code: 'not_found', message: 'Not found' } };
const messageNotFound: ApiError = {
  error: { code: 'message_not_found', message: 'Message not found' },
};
const invalidReactions: ApiError = {
  error: { code: 'invalid_reactions', message: 'Reactions are invalid' },
};
const rateLimited: ApiError = { error: { code: 'rate_limited', message: 'Too many requests' } };
const internalError: ApiError = { error: { code: 'internal', message: 'Internal error' } };
const memberForbidden: ApiError = {
  error: { code: 'forbidden', message: 'Your account cannot do that' },
};
const unauthorized: ApiError = {
  error: { code: 'unauthorized', message: 'A gateway token is required off loopback' },
};
const invalidPairing: ApiError = {
  error: { code: 'invalid_pairing', message: 'Pairing request is invalid' },
};
const pairingRejected: ApiError = {
  error: { code: 'pairing_rejected', message: 'Pairing code was not accepted' },
};
const deviceNotFound: ApiError = {
  error: { code: 'device_not_found', message: 'Device not found' },
};
const agentNotInstallable: ApiError = {
  error: { code: 'agent_not_installable', message: 'That agent cannot be installed from here' },
};
const signInNotFound: ApiError = {
  error: { code: 'sign_in_not_found', message: 'This agent has no such account to sign in to' },
};
const invalidSignIn: ApiError = {
  error: { code: 'invalid_sign_in', message: 'The key must be 8 to 512 visible characters' },
};
const notMacos: ApiError = {
  error: { code: 'not_macos', message: 'Apple apps need a gateway running on a Mac.' },
};
const unknownConnector: ApiError = {
  error: { code: 'unknown_connector', message: 'No connector has that id' },
};
const invalidConnector: ApiError = {
  error: { code: 'invalid_connector', message: 'The connector switch is invalid' },
};
const crossOriginDenied: ApiError = {
  error: {
    code: 'cross_origin_denied',
    message: 'A page from another origin cannot use the connectors',
  },
};

const hostOnly: ApiError = {
  error: { code: 'host_only', message: 'Only the host can do that' },
};
const hostProtected: ApiError = {
  error: { code: 'host_protected', message: 'The host device cannot be revoked' },
};
const invalidResult: ApiError = {
  error: { code: 'invalid_result', message: 'Command result is invalid' },
};
const invalidComputer: ApiError = {
  error: { code: 'invalid_computer', message: 'The computer request is invalid' },
};
const computerNotFound: ApiError = {
  error: { code: 'computer_not_found', message: 'No computer has that id' },
};
const computerTaken: ApiError = {
  error: { code: 'computer_taken', message: 'Another device registered this computer' },
};
const computerCommandNotFound: ApiError = {
  error: { code: 'computer_command_not_found', message: 'No action of that id waits' },
};
const computerCrossOrigin: ApiError = {
  error: {
    code: 'cross_origin_denied',
    message: 'A page from another origin cannot use the computers',
  },
};
const tabCrossOrigin: ApiError = {
  error: {
    code: 'cross_origin_denied',
    message: 'A page from another origin cannot use the browser tabs',
  },
};
const tabPilotOnly: ApiError = { error: { code: 'forbidden', message: tabPilotOnlyMessage } };
const tabNeedsDevice: ApiError = {
  error: {
    code: 'device_token_required',
    message: 'The browser tabs need the paired extension token, not the host loopback skip',
  },
};
const invalidTabRequest: ApiError = {
  error: { code: 'invalid_tab_request', message: 'The browser tab request is invalid' },
};
const tabNotConnected: ApiError = {
  error: { code: 'tab_not_connected', message: 'This browser has no open command stream' },
};
const tabCommandNotFound: ApiError = {
  error: { code: 'tab_command_not_found', message: 'No command of that id waits' },
};
const browserSignInCrossOrigin: ApiError = {
  error: {
    code: 'cross_origin_denied',
    message: "A page from another origin cannot sign an agent's browser in",
  },
};
const computerError = (code: string, message: string): ApiError => ({ error: { code, message } });
const invalidScreenshot: ApiError = {
  error: { code: 'invalid_screenshot', message: 'Screenshot is invalid' },
};
const screenshotNotFound: ApiError = {
  error: { code: 'screenshot_not_found', message: 'Screenshot not found' },
};
const attachmentNotFound: ApiError = {
  error: { code: 'attachment_not_found', message: 'Attachment not found' },
};
const invalidAttachment: ApiError = {
  error: {
    code: 'invalid_attachment',
    message: `Attach up to ${ownerAttachmentMaxPerMessage} files of at most ${attachmentMaxLabel} in all, each with a plain name of 1 to 80 characters`,
  },
};
const messageBodyBytes = ownerFileBodyMaxBytes;
const messageTooLarge: ApiError = {
  error: {
    code: 'body_too_large',
    message: `The files are too large to send. Attach at most ${attachmentMaxLabel} in one message`,
  },
};
const approvalNotFound: ApiError = {
  error: { code: 'approval_not_found', message: 'Approval not found' },
};
const notPending: ApiError = {
  error: { code: 'not_pending', message: 'Approval is no longer pending' },
};
const expiredDecision: ApiError = { error: { code: 'expired', message: 'Approval expired' } };
const invalidDecision: ApiError = {
  error: { code: 'invalid_decision', message: 'Decision is invalid' },
};
const invalidRoutine: ApiError = {
  error: { code: 'invalid_routine', message: 'Routine is invalid' },
};
const invalidSchedule: ApiError = {
  error: { code: 'invalid_routine', message: 'Schedule must be a five-field cron expression' },
};
const scheduleNeverRuns: ApiError = {
  error: { code: 'invalid_routine', message: 'Schedule never runs' },
};
const hookNotFound: ApiError = { error: { code: 'hook_not_found', message: 'Webhook not found' } };

type JsonBody =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly status: number; readonly error: ApiError };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function corsHeaders(origin: string): Record<string, string> {
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'access-control-allow-headers':
      'content-type, authorization, range, x-fauve-device-id, x-fauve-device-name, x-fauve-device-platform',
  };
}

function writeJson(res: ServerResponse, status: number, body: unknown, origin: string): void {
  if (status === 204) {
    res.writeHead(status, corsHeaders(origin));
    res.end();
    return;
  }
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    ...corsHeaders(origin),
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function clientAddress(req: IncomingMessage, options: GatewayHttpOptions): string {
  const peer = peerAddress(req, options);
  const forwarded = req.headers['x-forwarded-for'];
  const chain = Array.isArray(forwarded) ? forwarded.join(',') : (forwarded ?? '');
  // Only the entry the proxy on this host appended is not the caller's own claim.
  const nearest = isLoopbackAddress(peer) ? chain.split(',').at(-1)?.trim() : undefined;
  return (nearest || peer || 'unknown').slice(0, 64);
}

function callerKey(
  req: IncomingMessage,
  options: GatewayHttpOptions,
  actor: Device | null,
): string {
  return actor === null || (actor.id === hostDeviceId && foreignOrigin(req, options))
    ? `client:${clientAddress(req, options)}`
    : `device:${actor.id}`;
}

async function browserMcpRoute(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  browserMcp: Pick<BrowserMcp | BotsMcp | ComputerMcp | BoardMcp, 'authorized' | 'answer'>,
  rawBotId: string | undefined,
  turn: string,
): Promise<void> {
  const botId = safeDecode(rawBotId);
  const auth = req.headers.authorization;
  if (botId === null || !browserMcp.authorized(botId, auth, turn)) {
    writeJson(res, 401, unauthorized, options.corsOrigin);
    return;
  }
  if (req.method !== 'POST') {
    res.writeHead(405, { Allow: 'POST' });
    res.end();
    return;
  }
  if (!options.store.getBot(botId)) {
    writeJson(res, 404, botNotFound, options.corsOrigin);
    return;
  }
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const messages = Array.isArray(body.value) ? body.value : [body.value];
  const replies: unknown[] = [];
  const computer = options.computerMcp === browserMcp ? options.computerMcp : undefined;
  const connection = new AbortController();
  if (computer) res.once('close', () => connection.abort());
  for (const message of messages) {
    if (computer && (connection.signal.aborted || res.destroyed)) return;
    const reply = computer
      ? await computer.answer(botId, message, turn, connection.signal)
      : await browserMcp.answer(botId, message, turn);
    if (reply !== null) {
      replies.push(reply);
    }
  }
  if (replies.length === 0) {
    res.writeHead(202);
    res.end();
    return;
  }
  writeJson(res, 200, Array.isArray(body.value) ? replies : replies[0], options.corsOrigin);
}

async function readBytes(req: IncomingMessage, limit: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let length = 0;
  let over = Number(req.headers['content-length']) > limit;
  for await (const chunk of req) {
    if (over) {
      continue;
    }
    const next = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    length += next.length;
    if (length > limit) {
      over = true;
      chunks.length = 0;
      continue;
    }
    chunks.push(next);
  }
  return over ? null : Buffer.concat(chunks, length);
}

const voiceUnsupported: VoiceStatus = { state: 'unsupported', progress: null, message: null };
const voiceErrors = {
  limit: [
    429,
    'voice_limit',
    'Voxtral monthly limit reached. Choose another provider in Server settings.',
  ],
  changed: [409, 'voice_changed', 'Speech provider changed. Refresh or restart the call.'],
  credentials: [
    502,
    'voice_credentials',
    'The speech provider rejected its API key. Check the gateway configuration.',
  ],
  unavailable: [
    502,
    'voice_unavailable',
    'Transcription failed. Check the speech service and its model.',
  ],
  not_ready: [409, 'voice_not_ready', 'The speech model is not installed on this server'],
  invalid: [400, 'invalid_audio', 'The recording could not be read'],
  busy: [429, 'voice_busy', 'The server is still writing another recording'],
  failed: [500, 'voice_failed', 'The recording could not be written'],
} as const;

async function transcribeVoice(
  expected: string | null,
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
): Promise<void> {
  const pcm = await readBytes(req, voiceMaxBytes);
  if (pcm === null) {
    writeJson(res, 413, bodyTooLarge, options.corsOrigin);
    return;
  }
  const month = options.clock().toISOString().slice(0, 7);
  const { provider } = options.store.stt.view(month);
  // An old client, or a call begun on a local model, cannot silently send audio to Mistral.
  const outcome =
    provider !== (expected ?? 'parakeet')
      ? { kind: 'changed' as const }
      : provider === 'parakeet'
        ? ((await options.voice?.transcribe(pcm)) ?? { kind: 'not_ready' as const })
        : await transcribeRemote(options.store.stt, provider, pcm, month);
  if (outcome.kind === 'ok') {
    writeJson(res, 200, { text: outcome.text }, options.corsOrigin);
    return;
  }
  const [status, code, message] = voiceErrors[outcome.kind];
  writeJson(res, status, { error: { code, message } }, options.corsOrigin);
}

async function readJson(
  req: IncomingMessage,
  limit: number,
  whenEmpty?: unknown,
): Promise<JsonBody> {
  const raw = await readRawBody(req, limit);
  if (raw.ok && raw.value.length === 0 && whenEmpty !== undefined) {
    return { ok: true, value: whenEmpty };
  }
  return raw.ok ? parseJsonBody(raw.value) : raw;
}

async function readMessageJson(req: IncomingMessage): Promise<JsonBody> {
  const body = await readBytes(req, messageBodyBytes);
  return body === null ? { ok: false, status: 413, error: messageTooLarge } : parseJsonBody(body);
}

async function readRawBody(
  req: IncomingMessage,
  limit: number,
): Promise<{ ok: true; value: Buffer } | { ok: false; status: number; error: ApiError }> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    const next = Buffer.from(chunk as Buffer | string);
    length += next.length;
    if (length > limit) {
      return { ok: false, status: 413, error: bodyTooLarge };
    }
    chunks.push(next);
  }
  return { ok: true, value: Buffer.concat(chunks, length) };
}

function parseJsonBody(body: Buffer): JsonBody {
  try {
    return { ok: true, value: JSON.parse(body.toString('utf8')) as unknown };
  } catch {
    return { ok: false, status: 400, error: invalidJson };
  }
}

function messageError(content: string): ApiError {
  const message =
    stripHiddenText(content).trim().length === 0 ? 'Message is empty' : 'Message is too long';
  return { error: { code: 'invalid_message', message } };
}

function pathId(match: RegExpMatchArray): string {
  const raw = match[1];
  if (raw === undefined) {
    return '';
  }
  return decodeURIComponent(raw);
}

function moment(options: GatewayHttpOptions): Date {
  return (options.now ?? options.clock)();
}

function sweep(options: GatewayHttpOptions, gate: DecisionGate): void {
  const pending = options.store.listApprovals({ status: 'pending' });
  if (pending.length === 0) {
    return;
  }
  const now = moment(options);
  for (const approval of pending) {
    const expired = expirePending(approval, now);
    if (expired !== null) {
      expireCard(options, gate, expired, now);
    }
  }
}

function expireCard(
  options: GatewayHttpOptions,
  gate: DecisionGate,
  expired: Approval,
  now: Date,
): void {
  if (!options.store.saveApprovalIfPending(expired)) {
    return;
  }
  options.store.appendAudit({
    id: options.ids(),
    approvalId: expired.id,
    botId: expired.botId,
    kind: 'expired',
    detail: expired.argsSummary,
    createdAt: now.toISOString(),
  });
  gate.settle(expired.id, 'expired');
}

const turnsByGate = new WeakMap<DecisionGate, BotTurns>();
const compactionsByGate = new WeakMap<DecisionGate, ReturnType<typeof idleCompactions>>();
const jobsByGate = new WeakMap<DecisionGate, BackgroundJobs>();
const queueByGate = new WeakMap<DecisionGate, GolemQueue>();
const tmuxByGate = new WeakMap<DecisionGate, TmuxSessions>();
const activityByGate = new WeakMap<DecisionGate, ActivityHub>();
const hookDeliveriesByGate = new WeakMap<DecisionGate, HookDeliveries>();

function hookDeliveries(gate: DecisionGate): HookDeliveries {
  let deliveries = hookDeliveriesByGate.get(gate);
  if (deliveries === undefined) {
    deliveries = new HookDeliveries();
    hookDeliveriesByGate.set(gate, deliveries);
  }
  return deliveries;
}

const reactionTurnsByGate = new WeakMap<DecisionGate, ReactionTurns>();

type BotSteers = Map<string, Set<SteerTurn>>;
const steersByGate = new WeakMap<DecisionGate, BotSteers>();

function steersOf(gate: DecisionGate): BotSteers {
  const steers = steersByGate.get(gate) ?? new Map<string, Set<SteerTurn>>();
  steersByGate.set(gate, steers);
  return steers;
}

function joinSteers(steers: BotSteers, botId: string, steer: SteerTurn): () => void {
  const running = steers.get(botId) ?? new Set<SteerTurn>();
  steers.set(botId, running);
  running.add(steer);
  return () => {
    running.delete(steer);
    if (running.size === 0) {
      steers.delete(botId);
    }
  };
}

async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  limiter: KeyedRateLimiter,
  pairingLimiter: RateLimiter,
  gate: DecisionGate,
  turns: BotTurns,
  calls: ReturnType<typeof liveCalls>,
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const path = url.pathname;
  const connectorAnswer = (hostDevice: boolean): ConnectorList =>
    connectorList(connectorDefinitions({ appleAppsServer: options.appleAppsServer }), {
      enabledNames: new Set(
        options.store.listMcpServers(sharedMcpScope).map((server) => server.name),
      ),
      hostDevice,
      signIn: options.office365SignIn?.state() ?? null,
    });
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(options.corsOrigin));
    res.end();
    return;
  }
  const probe =
    req.method === 'GET' &&
    path === '/health' &&
    isLoopbackAddress(peerAddress(req, options)) &&
    !hasProxyHeaders(req.headers);
  const actor = resolveActor(req, options);
  if (!probe && !limiter.allow(callerKey(req, options, actor))) {
    writeJson(res, 429, rateLimited, options.corsOrigin);
    return;
  }
  if (req.method === 'GET' && path === '/v1/pairing/discovery') {
    res.setHeader('cache-control', 'no-store');
    writeJson(res, 200, { service: 'fauve', pairing: 1 }, options.corsOrigin);
    return;
  }
  if (req.method === 'POST' && path === '/v1/pairing/redeem') {
    if (!pairingLimiter.allow()) {
      writeJson(res, 429, rateLimited, options.corsOrigin);
      return;
    }
    await redeemPairing(req, res, options);
    return;
  }
  if (req.method === 'GET' && path === '/v1/oauth/callback') {
    await oauthCallback(url, res, options);
    return;
  }
  const attachmentMatch = path.match(/^\/v1\/attachments\/([^/]+)$/);
  if (req.method === 'GET' && attachmentMatch !== null) {
    sendAttachment(
      res,
      options,
      safeDecode(attachmentMatch[1]),
      url.searchParams.get('token') ?? '',
      url.searchParams.get('download') === '1',
      req.headers.range,
    );
    return;
  }
  const builtInMatch = path.match(
    /^\/v1\/bots\/([^/]+)\/(browser|bots|computer|board|companion|plugins|tab|ui)-mcp\/([\w-]{1,64})$/,
  );
  const builtIn =
    builtInMatch?.[2] === 'bots'
      ? options.botsMcp
      : builtInMatch?.[2] === 'computer'
        ? options.computerMcp
        : builtInMatch?.[2] === 'plugins'
          ? options.pluginsMcp
          : builtInMatch?.[2] === 'board'
            ? options.boardMcp
            : builtInMatch?.[2] === 'companion'
              ? options.companionMcp
              : builtInMatch?.[2] === 'tab'
                ? options.tabMcp
                : builtInMatch?.[2] === 'ui'
                  ? options.uiMcp
                  : options.browserMcp;
  if (
    builtInMatch?.[2] === 'tab' &&
    builtIn !== undefined &&
    safeDecode(builtInMatch[1]) !== tabPilotId
  ) {
    writeJson(res, 403, tabPilotOnly, options.corsOrigin);
    return;
  }
  if (builtInMatch !== null && builtIn !== undefined) {
    await browserMcpRoute(req, res, options, builtIn, builtInMatch[1], builtInMatch[3] ?? '');
    return;
  }
  const youtubeMatch = path.match(/^\/embed\/youtube\/([^/]+)$/);
  if (req.method === 'GET' && youtubeMatch !== null) {
    sendYoutubeEmbed(res, youtubeMatch[1] ?? '', url.searchParams.get('start'));
    return;
  }
  if (req.method === 'GET' && path === '/embed/app') {
    sendAppRunner(res);
    return;
  }
  if (
    req.method === 'GET' &&
    options.webRoot !== undefined &&
    !path.startsWith('/v1/') &&
    path !== '/health' &&
    (await serveWebApp(
      res,
      options.webRoot,
      path,
      typeof req.headers['accept-encoding'] === 'string'
        ? req.headers['accept-encoding']
        : undefined,
    ))
  ) {
    return;
  }
  if (
    req.method === 'GET' &&
    options.webRoot !== undefined &&
    path !== '/v1' &&
    !path.startsWith('/v1/') &&
    path !== '/health' &&
    req.headers.upgrade === undefined &&
    !(await hasWebBuild(options.webRoot))
  ) {
    sendUpdatingPage(res);
    return;
  }
  if (!actor) {
    writeJson(res, 401, unauthorized, options.corsOrigin);
    return;
  }
  if (actor.id === hostDeviceId && foreignOrigin(req, options)) {
    writeJson(res, 403, crossOriginDenied, options.corsOrigin);
    return;
  }
  if (path.startsWith('/v1/') && safeDecode(path) === null) {
    writeJson(res, 400, invalidPath, options.corsOrigin);
    return;
  }
  const access = options.store.memberAccess(actor.id);
  if (access === null) {
    writeJson(res, 401, unauthorized, options.corsOrigin);
    return;
  }
  const verdict = authorizeRoute(access, req.method ?? '', path);
  if (!verdict.ok) {
    writeJson(
      res,
      verdict.status,
      verdict.status === 404 ? botNotFound : memberForbidden,
      options.corsOrigin,
    );
    return;
  }
  const preferenceMatch = /^\/v1\/companion\/preferences\/([a-f0-9-]{36})$/.exec(path);
  if (req.method === 'PUT' && preferenceMatch) {
    if (!access.owner || foreignOrigin(req, options)) {
      writeJson(res, 403, memberForbidden, options.corsOrigin);
      return;
    }
    const body = await readJson(req, 4096);
    const sender = resolveSender(req, options, actor);
    const accepted =
      body.ok &&
      options.store.memberAccess(sender.id)?.owner &&
      options.preferences?.reply(
        companionOf(options.store)?.id,
        sender.id,
        preferenceMatch[1] ?? '',
        body.value,
      );
    writeJson(res, accepted ? 200 : 404, accepted ? {} : botNotFound, options.corsOrigin);
    return;
  }
  if (
    (path === '/v1/plugins' ||
      path === '/v1/plugins/agenda' ||
      path === '/v1/plugins/catalog' ||
      ((path === '/v1/plugins/draft' || path === '/v1/plugins/calendar') &&
        req.method === 'POST')) &&
    (req.method === 'GET' || req.method === 'POST')
  ) {
    const send = (status: number, payload: unknown) =>
      writeJson(res, status, payload, options.corsOrigin);
    if (!access.owner) return send(403, memberForbidden);
    const plugins = options.store.userPlugins;
    const body = req.method === 'POST' ? await readJson(req, options.bodyLimitBytes) : null;
    if (body && !body.ok) return send(body.status, body.error);
    const fail = (message: string, status = 400) =>
      send(status, { error: { code: 'plugin_error', message } });
    if (path === '/v1/plugins/agenda') {
      if (!body) return send(200, options.store.agenda.read());
      const cmd = agendaCommand.safeParse(body.value);
      if (!cmd.success) return fail('Vérifie les champs et les horaires.');
      const reply = await agendaRequest(options.store, options.calendarBridge, cmd.data);
      if (reply.error) return fail(reply.error, 409);
      if (
        cmd.data.type === 'calendar' &&
        cmd.data.operation.type === 'month' &&
        reply.data &&
        typeof reply.data === 'object'
      )
        return send(200, { ...reply.data, scheduler: serverSettings(options).scheduler });
      return send(200, reply.data);
    }
    if (path === '/v1/plugins/calendar' && body) {
      if (!options.calendarBridge)
        return fail('Calendrier Apple nécessite une passerelle sur Mac.', 503);
      const result = await options.calendarBridge(plugins, body.value);
      return result.error ? fail(result.error, 409) : send(200, result.data);
    }
    if (path === '/v1/plugins/draft' && body) {
      if (!options.browser || !options.mcp) return fail('Passerelle indisponible.', 503);
      const stop = new AbortController();
      res.once('close', () => stop.abort());
      const draft = await draftPlugin(
        chatDeps(options, gate, options.browser, options.mcp),
        body.value,
        AbortSignal.any([stop.signal, AbortSignal.timeout(90_000)]),
      );
      if (res.destroyed) return;
      if (draft.error !== undefined) return fail(draft.error, draft.status);
      return send(200, draft.result);
    }
    if (path === '/v1/plugins/catalog') {
      const folder = options.templateCatalog;
      if (!folder) return fail('Catalogue indisponible.', 503);
      try {
        if (body) {
          const parsed = pluginPublication.safeParse(body.value);
          if (!parsed.success) return fail('Publication invalide.');
          const plugin = plugins.read(parsed.data.pluginId);
          if (!plugin || plugin.revision !== parsed.data.revision)
            return fail('Le plugin a changé.', 409);
          await publishPlugin(folder, plugin.manifest);
        }
        return send(200, await pluginCatalog(folder));
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'EEXIST')
          return fail('Cette version est déjà publiée.', 409);
        return fail('Catalogue indisponible.', 503);
      }
    }
    if (body) {
      const parsed = pluginCommand.safeParse(body.value);
      if (!parsed.success) return fail('Vérifie le format du plugin et les champs.');
      const cmd = parsed.data;
      if (
        cmd.type === 'grant' &&
        cmd.allow &&
        (!options.store.getBot(cmd.botId) || options.store.golemShared(cmd.botId))
      )
        return fail('Choisis un agent privé.');
      const error = plugins.change(cmd);
      if (error) return fail(error, 409);
    }
    return send(200, plugins.list());
  }
  if (path === '/v1/plugins/shopping' && (req.method === 'GET' || req.method === 'POST')) {
    if (!access.owner) {
      writeJson(res, 403, memberForbidden, options.corsOrigin);
      return;
    }
    const shopping = options.store.shopping;
    if (req.method === 'GET') {
      writeJson(res, 200, shopping.forOwner(shopping.read()), options.corsOrigin);
      return;
    }
    const body = await readJson(req, options.bodyLimitBytes);
    if (!body.ok) {
      writeJson(res, body.status, body.error, options.corsOrigin);
      return;
    }
    const parsed = parseShoppingChange(body.value);
    if (!parsed.success) {
      writeJson(
        res,
        400,
        {
          error: {
            code: 'invalid_shopping',
            message: 'Vérifie les articles (120 caractères maximum par article).',
          },
        },
        options.corsOrigin,
      );
      return;
    }
    const result = await shopping.change(parsed.data, {
      authorized: () => options.store.memberAccess(actor.id)?.owner === true,
    });
    if (typeof result === 'string')
      writeJson(
        res,
        409,
        { error: { code: 'shopping_conflict', message: result } },
        options.corsOrigin,
      );
    else writeJson(res, 200, shopping.forOwner(result), options.corsOrigin);
    return;
  }
  if (path === '/v1/coder' || path.startsWith('/v1/coder/')) {
    const coder = options.codeSessions;
    const fail = (status: number, message: string) =>
      writeJson(res, status, { error: { code: 'coder', message } }, options.corsOrigin);
    if (!access.owner || foreignOrigin(req, options)) {
      fail(403, 'Only the owner can manage coding machines.');
      return;
    }
    if (!coder) {
      fail(503, 'Update the gateway to configure Coder.');
      return;
    }
    if (path === '/v1/coder/efforts' && req.method === 'GET') {
      const levels = await coder.efforts(
        url.searchParams.get('target') ?? '',
        url.searchParams.get('model'),
      );
      writeJson(res, 200, levels, options.corsOrigin);
      return;
    }
    const root = path === '/v1/coder';
    if (root && req.method === 'GET') {
      writeJson(
        res,
        200,
        coder.snapshot(
          actor.id === hostDeviceId ? 'gateway' : actor.id,
          options.agents,
          options.models,
          url.searchParams.get('refresh') === '1',
        ),
        options.corsOrigin,
      );
      return;
    }
    if ((root && req.method === 'PUT') || (!root && req.method === 'POST')) {
      const body = await readJson(req, path === '/v1/coder/poll' ? 2 * 1024 * 1024 : 256 * 1024);
      if (!body.ok) {
        writeJson(res, body.status, body.error, options.corsOrigin);
        return;
      }
      if (root) {
        const error = coder.change(body.value, options.agents);
        if (error) fail(400, error);
        else
          writeJson(
            res,
            200,
            coder.snapshot(
              actor.id === hostDeviceId ? 'gateway' : actor.id,
              options.agents,
              options.models,
            ),
            options.corsOrigin,
          );
        return;
      }
      const job = path.match(/^\/v1\/coder\/jobs\/([\da-f-]{36})$/);
      const result =
        path === '/v1/coder/poll'
          ? coder.clients.poll(actor.id, body.value)
          : job
            ? await coder.clients.event(actor.id, job[1]!, body.value)
            : null;
      if (!result) fail(403, 'No active Coder request for this paired desktop.');
      else writeJson(res, 200, result, options.corsOrigin);
      return;
    }
    fail(404, 'Unknown Coder request.');
    return;
  }
  if (req.method === 'GET' && path === '/v1/me') {
    writeJson(
      res,
      200,
      me(access, options.store, actor.id, actor.id === hostDeviceId),
      options.corsOrigin,
    );
    return;
  }
  if (
    path.startsWith('/v1/members') &&
    (await memberRoutes({
      store: options.store,
      method: req.method ?? '',
      path,
      deviceId: actor.id,
      hostDevice: actor.id === hostDeviceId,
      read: () => readJson(req, options.bodyLimitBytes),
      write: (status, body) => {
        if (status === 204) {
          res.writeHead(204, corsHeaders(options.corsOrigin));
          res.end();
          return;
        }
        writeJson(res, status, body, options.corsOrigin);
      },
      now: () => moment(options),
      newId: options.ids,
      ...(options.log === undefined ? {} : { log: options.log }),
    }))
  ) {
    return;
  }
  if (
    path.startsWith('/v1/boards') &&
    (await boardRoutes({
      checkCoder: (defaults) =>
        access.owner && options.codeSessions && !foreignOrigin(req, options)
          ? options.codeSessions.checkBoard(defaults, options.agents)
          : 'Coder is unavailable on this gateway.',
      prWatch: options.prWatch,
      cleanMergedCard: (id) => options.codeSessions?.cleanMergedCard(id, options.log),
      store: options.store,
      method: req.method ?? '',
      path,
      query: url.searchParams,
      read: () => readJson(req, options.bodyLimitBytes),
      readBytes: (limit) => readBytes(req, limit),
      header: (name) => {
        const value = req.headers[name.toLowerCase()];
        return Array.isArray(value) ? value[0] : value;
      },
      attachmentsRoot: attachmentsRoot(options),
      write: (status, body) => {
        if (status === 204) {
          res.writeHead(204, corsHeaders(options.corsOrigin));
          res.end();
          return;
        }
        writeJson(res, status, body, options.corsOrigin);
      },
      now: () => moment(options),
      newId: options.ids,
      chat: () =>
        options.browser === undefined || options.mcp === undefined
          ? null
          : chatDeps(options, gate, options.browser, options.mcp),
      senderId: () => resolveSender(req, options, actor).id,
      steerTimeoutMs: options.steerTimeoutMs ?? 5_000,
    }))
  ) {
    return;
  }
  if (
    path.startsWith('/v1/channels') &&
    (await channelRoutes({
      store: options.store,
      method: req.method ?? '',
      path,
      query: url.searchParams,
      read: () =>
        path.endsWith('/messages')
          ? readMessageJson(req)
          : readJson(req, options.bodyLimitBytes, path.endsWith('/stop') ? {} : undefined),
      write: (status, body) => writeJson(res, status, body, options.corsOrigin),
      now: () => moment(options),
      newId: options.ids,
      chat: () =>
        options.browser === undefined || options.mcp === undefined
          ? null
          : chatDeps(options, gate, options.browser, options.mcp),
      ...channelFiles(options),
      linkScreenshot: (id) => {
        try {
          const bytes = screenshotReader(options)(id);
          return (
            bytes &&
            storeChatOwnerFile({
              root: attachmentsRoot(options),
              id: options.ids(),
              token: newAttachmentToken(),
              name: 'screenshot.png',
              mimeType: 'image/png',
              bytes,
            })
          );
        } catch {
          return null;
        }
      },
      linkFile: (file) => linkAttachment(attachmentsRoot(options), file, options.ids()),
      device: (hint) => senderDevice({ device: hint }, resolveSender(req, options, actor), options),
    }))
  ) {
    return;
  }
  if (
    path.startsWith('/v1/sketches') &&
    (await sketchRoutes({
      store: options.store,
      method: req.method ?? '',
      path,
      read: () => readJson(req, path.endsWith('/send') ? options.bodyLimitBytes : sketchBodyBytes),
      write: (status, body) => {
        if (status === 204) {
          res.writeHead(204, corsHeaders(options.corsOrigin));
          res.end();
          return;
        }
        writeJson(res, status, body, options.corsOrigin);
      },
      now: () => moment(options),
      newId: options.ids,
      chat: () =>
        options.browser === undefined || options.mcp === undefined
          ? null
          : chatDeps(options, gate, options.browser, options.mcp),
      savePng: (png) => {
        const stored = storeScreenshot(options, '', png);
        return stored === 'invalid' ? null : stored;
      },
      dropPng: (id) => removeScreenshot(options, id),
      busy: (golemId) => turns.has(golemId),
    }))
  ) {
    return;
  }
  if (req.method === 'GET' && path === '/health') {
    writeJson(
      res,
      200,
      {
        ok: true,
        provider: options.provider.id,
        model: providerLabel(options),
        protocolVersion,
        version: fauveVersion,
        sha: options.buildSha === undefined ? runningBuildSha : options.buildSha,
      },
      options.corsOrigin,
    );
    return;
  }
  if (path === '/v1/host/activity' && req.method === 'GET') {
    if (requireHost(res, options, actor)) {
      writeJson(res, 200, hostActivity(options, turns, jobsByGate.get(gate)), options.corsOrigin);
    }
    return;
  }
  if (path === '/v1/host/update' && req.method === 'GET') {
    const status = options.hostUpdater?.status() ?? {
      supported: false,
      state: 'idle' as const,
      step: null,
      error: null,
      fromSha: null,
      toSha: null,
      startedAt: null,
      finishedAt: null,
    };
    writeJson(res, 200, status, options.corsOrigin);
    return;
  }
  if (path === '/v1/host/update' && req.method === 'POST') {
    if (foreignOrigin(req, options)) {
      writeJson(res, 403, crossOriginDenied, options.corsOrigin);
      return;
    }
    if (options.hostUpdater === undefined) {
      writeJson(
        res,
        409,
        {
          error: {
            code: 'host_update_unsupported',
            message: 'This server does not support updating from the app.',
          },
        },
        options.corsOrigin,
      );
      return;
    }
    const outcome = options.hostUpdater.start();
    if (outcome.kind === 'unsupported') {
      writeJson(
        res,
        409,
        {
          error: {
            code: 'host_update_unsupported',
            message: 'This server is not running from a git checkout with restart-gateway.sh.',
          },
        },
        options.corsOrigin,
      );
      return;
    }
    if (outcome.kind === 'busy') {
      writeJson(res, 202, outcome.status, options.corsOrigin);
      return;
    }
    options.log?.(`host update started by device ${actor.id}`);
    writeJson(res, 202, outcome.status, options.corsOrigin);
    return;
  }
  if (path === '/v1/settings' && req.method === 'GET') {
    const settings = serverSettings(options);
    if (!access.owner) {
      delete settings.preferredName;
      settings.companionId = null;
      settings.companionManner = null;
    }
    writeJson(res, 200, settings, options.corsOrigin);
    return;
  }
  if (path === '/v1/models' && req.method === 'GET') {
    await listServerModels(
      res,
      options,
      url.searchParams.get('refresh') === '1',
      url.searchParams.get('agent'),
      url.searchParams.get('model'),
      url.searchParams.get('defaults') === 'bot',
    );
    return;
  }
  if (path === '/v1/settings' && req.method === 'PATCH') {
    await updateSettings(req, res, options, gate, turns, actor);
    return;
  }
  if (req.method === 'GET' && path === '/v1/agents') {
    writeJson(res, 200, { agents: options.agents?.list() ?? [] }, options.corsOrigin);
    return;
  }
  if (req.method === 'GET' && path === '/v1/agents/versions') {
    const versions = (await options.agents?.versions?.()) ?? [];
    writeJson(res, 200, { versions }, options.corsOrigin);
    return;
  }
  if (req.method === 'GET' && path === '/v1/providers/usage') {
    try {
      const fresh = url.searchParams.get('refresh') === '1';
      const read = await (options.providerUsage ?? readProviderUsage)(fresh);
      const providers = await Promise.all(
        read.map((provider) => withSignIn(provider, options.logins, fresh)),
      );
      writeJson(res, 200, { providers }, options.corsOrigin);
    } catch {
      writeJson(res, 500, internalError, options.corsOrigin);
    }
    return;
  }
  if (req.method === 'GET' && path === '/v1/usage') {
    const report = tokenUsageReport(
      options.store,
      url.searchParams.get('period'),
      moment(options),
      url.searchParams,
    );
    if (report === null) {
      writeJson(
        res,
        400,
        { error: { code: 'invalid_request', message: 'Unknown usage period or filter' } },
        options.corsOrigin,
      );
      return;
    }
    writeJson(res, 200, report, options.corsOrigin);
    return;
  }
  if (req.method === 'GET' && path === '/v1/usage/sessions') {
    const page = tokenUsageSessionPage(options.store, url.searchParams, moment(options));
    if (page === null) {
      writeJson(
        res,
        400,
        { error: { code: 'invalid_request', message: 'Invalid usage session query' } },
        options.corsOrigin,
      );
      return;
    }
    writeJson(res, 200, page, options.corsOrigin);
    return;
  }
  const liveMatch = path.match(/^\/v1\/bots\/([^/]+)\/live-voice$/);
  if (liveMatch && req.method === 'POST') {
    if (!access.owner || foreignOrigin(req, options))
      return writeJson(res, 403, memberForbidden, options.corsOrigin);
    const bot = options.store.getBot(pathId(liveMatch));
    if (!bot) return writeJson(res, 404, botNotFound, options.corsOrigin);
    const upload = url.searchParams.get('files') === '1';
    const body = await (upload ? readMessageJson(req) : readJson(req, 65536));
    if (!body.ok) return writeJson(res, body.status, body.error, options.corsOrigin);
    const parsed = liveWithFiles.safeParse(body.value);
    if (!parsed.success) return writeJson(res, 400, invalidSettings, options.corsOrigin);
    res.setHeader('Cache-Control', 'no-store');
    const { callId, command, channel, attachments } = parsed.data;
    if (attachments && (!upload || !channel || command.action !== 'work'))
      return writeJson(res, 400, invalidSettings, options.corsOrigin);
    const sender = resolveSender(req, options, actor);
    const result = await calls.handle(
      bot,
      sender.id,
      callId,
      command,
      channel && {
        id: channel.id,
        device: senderDevice(channel, sender, options),
        files:
          attachments &&
          (() => {
            const storage = channelFiles(options);
            const stored = storeChannelFiles(storage, attachments);
            return (
              stored && {
                shown: stored.map((file) => file.shown),
                turn: stored.map((file) => file.turn),
                drop: () => dropSent(storage, stored),
              }
            );
          }),
        chat: () =>
          options.browser && options.mcp
            ? chatDeps(options, gate, options.browser, options.mcp)
            : null,
      },
      parsed.data.attempt,
    );
    return writeJson(res, result.status, result.body, options.corsOrigin);
  }
  if (path === '/v1/voice/models' && req.method === 'GET') {
    if (!access.owner || foreignOrigin(req, options))
      return writeJson(res, 403, memberForbidden, options.corsOrigin);
    const models = await listVoxtralModels(options.store.stt);
    return writeJson(
      res,
      models ? 200 : 503,
      models ?? {
        error: {
          code: 'voice_models',
          message: 'Cannot load Voxtral models. Check the saved Studio key.',
        },
      },
      options.corsOrigin,
    );
  }
  if (path === '/v1/voice/settings' && (req.method === 'GET' || req.method === 'PUT')) {
    if (!access.owner || foreignOrigin(req, options))
      return writeJson(res, 403, memberForbidden, options.corsOrigin);
    const month = options.clock().toISOString().slice(0, 7);
    if (req.method === 'GET')
      return writeJson(res, 200, options.store.stt.view(month), options.corsOrigin);
    const body = await readJson(req, 32768);
    if (!body.ok) return writeJson(res, body.status, body.error, options.corsOrigin);
    const update = sttUpdateSchema.safeParse(body.value);
    if (!update.success) return writeJson(res, 400, invalidSettings, options.corsOrigin);
    const view = options.store.stt.save(update.data, month);
    if (!view)
      return writeJson(
        res,
        400,
        { error: { code: 'voice_key', message: 'Voxtral requires a Mistral Studio API key.' } },
        options.corsOrigin,
      );
    calls.close();
    return writeJson(res, 200, view, options.corsOrigin);
  }
  if (
    (path === '/v1/voice' && req.method === 'GET') ||
    (path === '/v1/voice/warm' && req.method === 'POST')
  ) {
    const { provider, live } = options.store.stt.view(options.clock().toISOString().slice(0, 7));
    if (provider === 'parakeet' && req.method === 'POST') options.voice?.warm();
    const status =
      provider === 'parakeet'
        ? (options.voice?.status() ?? voiceUnsupported)
        : remoteStatus(provider);
    if (req.method === 'GET') return writeJson(res, 200, status, options.corsOrigin);
    const setup =
      access.owner && live && provider === 'voxtral'
        ? { ...status, live: true, liveChannels: true }
        : status;
    const speech = options.store.readSettings().speech ?? defaultSpeech;
    if (speech.engine === 'kokoro') options.kokoro?.warm();
    writeJson(
      res,
      200,
      options.kokoro ? { ...setup, speech, synthesis: options.kokoro.status() } : setup,
      options.corsOrigin,
    );
    return;
  }
  if (path === '/v1/voice/kokoro' && req.method === 'GET') {
    writeJson(res, 200, options.kokoro?.status() ?? voiceUnsupported, options.corsOrigin);
    return;
  }
  if (path === '/v1/voice/kokoro/install' && req.method === 'POST') {
    const status = options.kokoro?.install() ?? voiceUnsupported;
    writeJson(res, status.state === 'installing' ? 202 : 200, status, options.corsOrigin);
    return;
  }
  if (path === '/v1/voice/synthesize' && req.method === 'POST') {
    const body = await readJson(req, 4096);
    if (!body.ok) return writeJson(res, body.status, body.error, options.corsOrigin);
    const parsed = speechRequestSchema.safeParse(body.value);
    if (!parsed.success) return writeJson(res, 400, invalidSettings, options.corsOrigin);
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    const result = await options.kokoro?.synthesize(parsed.data, controller.signal);
    if (res.destroyed) return;
    if (result?.kind !== 'ok') {
      const status = result?.kind === 'busy' ? 429 : result?.kind === 'failed' ? 500 : 409;
      return writeJson(
        res,
        status,
        { error: { code: 'synthesis_failed', message: 'Kokoro could not generate speech' } },
        options.corsOrigin,
      );
    }
    res.writeHead(200, {
      ...corsHeaders(options.corsOrigin),
      'content-type': 'application/octet-stream',
      'cache-control': 'no-store',
      'content-length': result.value.length,
    });
    res.end(result.value);
    return;
  }
  if (path === '/v1/voice/install' && req.method === 'POST') {
    const status = options.voice?.install() ?? voiceUnsupported;
    if (status.state === 'installing') {
      options.log?.(`voice: model install asked by device ${actor.id}`);
    }
    writeJson(res, 202, status, options.corsOrigin);
    return;
  }
  if (path === '/v1/voice/transcribe' && req.method === 'POST') {
    if (
      foreignOrigin(req, options) &&
      (actor.id === hostDeviceId || !extensionOrigin(req, options))
    ) {
      return writeJson(res, 403, memberForbidden, options.corsOrigin);
    }
    await transcribeVoice(url.searchParams.get('provider'), req, res, options);
    return;
  }
  const loginMatch = path.match(/^\/v1\/agents\/([^/]+)\/login$/);
  const loginCodeMatch = path.match(/^\/v1\/agents\/([^/]+)\/login\/code$/);
  const loginWaitMatch = path.match(/^\/v1\/agents\/([^/]+)\/login\/wait$/);
  if (
    (loginMatch !== null || loginCodeMatch !== null || loginWaitMatch !== null) &&
    foreignOrigin(req, options)
  ) {
    writeJson(res, 403, crossOriginDenied, options.corsOrigin);
    return;
  }
  if (loginMatch && req.method === 'POST') {
    const agent = pathId(loginMatch);
    const device =
      agent === 'vibe' &&
      (url.searchParams.get('flow') === 'device' ||
        req.headers['x-fauve-device-platform'] === 'ios');
    const outcome = (await options.logins?.start(agent, device ? 'device' : undefined)) ?? {
      kind: 'unknown' as const,
    };
    if (outcome.kind === 'started') {
      options.log?.(`agent login started: ${agent} by device ${actor.id}`);
    }
    writeLogin(res, options, outcome);
    return;
  }
  if (loginMatch && req.method === 'DELETE') {
    options.logins?.cancel(pathId(loginMatch));
    res.writeHead(204, corsHeaders(options.corsOrigin));
    res.end();
    return;
  }
  if (loginCodeMatch && req.method === 'POST') {
    await finishLogin(req, res, options, pathId(loginCodeMatch));
    return;
  }
  if (loginWaitMatch && req.method === 'POST') {
    const agent = pathId(loginWaitMatch);
    const outcome = (await options.logins?.wait?.(agent)) ?? { kind: 'unknown' as const };
    await loggedLogin(options, agent, outcome);
    writeLogin(res, options, outcome);
    return;
  }
  const signInsMatch = path.match(/^\/v1\/agents\/([^/]+)\/sign-ins$/);
  if (signInsMatch && req.method === 'GET') {
    await listSignIns(res, options, pathId(signInsMatch));
    return;
  }
  const signInMatch = path.match(/^\/v1\/agents\/([^/]+)\/sign-ins\/([^/]+)$/);
  if (signInMatch && req.method === 'PUT') {
    if (requireHost(res, options, actor)) {
      await signInAgent(
        req,
        res,
        options,
        pathId(signInMatch),
        decodeURIComponent(signInMatch[2] ?? ''),
      );
    }
    return;
  }
  if (req.method === 'GET' && path === '/v1/apple-apps') {
    const stored = options.store.readAppleAppsAccess();
    writeJson(
      res,
      200,
      {
        connected: options.store
          .listMcpServers(sharedMcpScope)
          .some((server) => server.name === appleAppsServerName),
        macHost: options.macAutomation !== undefined,
        hostDevice: actor.id === hostDeviceId,
        access: stored?.access ?? null,
        lastCheckedAt: stored?.checkedAt ?? null,
      } satisfies AppleAppsStatus,
      options.corsOrigin,
    );
    return;
  }
  if (req.method === 'POST' && path === '/v1/apple-apps') {
    if (requireHost(res, options, actor)) {
      const server = options.appleAppsServer?.();
      if (server === undefined) {
        writeJson(res, 409, notMacos, options.corsOrigin);
      } else if (!options.store.saveMcpServer(sharedMcpScope, server)) {
        writeJson(res, 409, mcpServerLimit, options.corsOrigin);
      } else {
        writeJson(res, 200, mcpServerView(server), options.corsOrigin);
      }
    }
    return;
  }
  if (req.method === 'POST' && path === '/v1/apple-apps/access') {
    if (requireHost(res, options, actor)) {
      if (options.macAutomation === undefined) {
        writeJson(res, 409, notMacos, options.corsOrigin);
      } else {
        const access = await options.macAutomation();
        options.store.writeAppleAppsAccess(access, options.clock().toISOString());
        writeJson(res, 200, access, options.corsOrigin);
      }
    }
    return;
  }
  if (path.startsWith('/v1/connectors') && foreignOrigin(req, options)) {
    writeJson(res, 403, crossOriginDenied, options.corsOrigin);
    return;
  }
  if (req.method === 'GET' && path === '/v1/connectors') {
    writeJson(res, 200, connectorAnswer(actor.id === hostDeviceId), options.corsOrigin);
    return;
  }
  if (path === '/v1/connectors/office365/sign-in') {
    if (req.method === 'POST' || req.method === 'DELETE') {
      if (requireHost(res, options, actor)) {
        const signIn = options.office365SignIn;
        if (signIn === undefined) {
          writeJson(res, 500, internalError, options.corsOrigin);
        } else {
          if (req.method === 'POST') {
            await signIn.start();
            options.log?.(`office365: sign-in started by device ${actor.id}`);
          } else {
            await signIn.signOut();
            options.log?.(`office365: sign-out by device ${actor.id}`);
          }
          writeJson(res, 200, connectorAnswer(true), options.corsOrigin);
        }
      }
      return;
    }
  }
  if (req.method === 'POST' && path === '/v1/connectors/office365/sign-in/check') {
    if (requireHost(res, options, actor)) {
      await options.office365SignIn?.verify();
      writeJson(res, 200, connectorAnswer(true), options.corsOrigin);
    }
    return;
  }
  const connectorMatch = path.match(/^\/v1\/connectors\/([^/]+)$/);
  if (connectorMatch !== null && req.method === 'PUT') {
    const definition = findConnector(
      connectorDefinitions({ appleAppsServer: options.appleAppsServer }),
      pathId(connectorMatch),
    );
    if (definition === null) {
      writeJson(res, 404, unknownConnector, options.corsOrigin);
      return;
    }
    if (definition.hostOnly && actor.id !== hostDeviceId) {
      writeJson(res, 403, hostOnly, options.corsOrigin);
      return;
    }
    const body = await readJson(req, options.bodyLimitBytes);
    if (!body.ok) {
      writeJson(res, body.status, body.error, options.corsOrigin);
      return;
    }
    const parsed = parseConnectorToggle(body.value);
    if (!parsed.success) {
      writeJson(res, 400, invalidConnector, options.corsOrigin);
      return;
    }
    const server = definition.server;
    if (server === null) {
      writeJson(
        res,
        409,
        {
          error: {
            code: 'connector_unavailable',
            message: definition.unavailable ?? 'This server cannot offer that connector.',
          },
        },
        options.corsOrigin,
      );
      return;
    }
    if (parsed.data.enabled) {
      if (!options.store.saveMcpServer(sharedMcpScope, server())) {
        writeJson(res, 409, mcpServerLimit, options.corsOrigin);
        return;
      }
    } else {
      options.store.deleteMcpServer(sharedMcpScope, definition.serverName);
    }
    options.log?.(
      `connectors: ${definition.id} ${parsed.data.enabled ? 'enabled' : 'disabled'} by device ${actor.id}`,
    );
    writeJson(res, 200, connectorAnswer(actor.id === hostDeviceId), options.corsOrigin);
    return;
  }
  const installMatch = path.match(/^\/v1\/agents\/([^/]+)\/install$/);
  if (installMatch && req.method === 'POST') {
    await installAgent(res, options, pathId(installMatch));
    return;
  }
  if (path === '/v1/templates' && (req.method === 'POST' || req.method === 'GET')) {
    const folder = options.templateCatalog;
    if (!folder) {
      writeJson(res, 200, { enabled: false, codes: [] }, options.corsOrigin);
      return;
    }
    try {
      if (req.method === 'POST') {
        const body = await readJson(req, 1024);
        if (!body.ok || !validCode(body.value)) {
          writeJson(res, 400, invalidBot, options.corsOrigin);
          return;
        }
        await publishTemplate(folder, body.value);
      }
      writeJson(
        res,
        200,
        { enabled: true, codes: await publishedTemplates(folder) },
        options.corsOrigin,
      );
    } catch {
      writeJson(
        res,
        503,
        {
          error: {
            code: 'templates_unavailable',
            message: 'The shared template folder is unavailable.',
          },
        },
        options.corsOrigin,
      );
    }
    return;
  }
  if (req.method === 'GET' && path === '/v1/bots') {
    const bots = options.store.listBots().filter((bot) => seesGolem(access, bot.id));
    writeJson(res, 200, { bots }, options.corsOrigin);
    return;
  }
  if (req.method === 'POST' && path === '/v1/bots') {
    await createBot(req, res, options);
    return;
  }
  if (path === '/v1/companion/automations' && (req.method === 'GET' || req.method === 'POST')) {
    res.setHeader('cache-control', 'no-store');
    const store = options.store;
    const owner = companionOf(store)?.id;
    const allowed = () =>
      owner && options.store.memberAccess(actor.id)?.owner && companionOf(store)?.id === owner;
    if (!access.owner || !owner || foreignOrigin(req, options))
      return writeJson(res, 403, memberForbidden, options.corsOrigin);
    if (req.method === 'POST') {
      const input = await readJson(req, options.bodyLimitBytes);
      if (!input.ok) return writeJson(res, input.status, input.error, options.corsOrigin);
      const change = automationChange.safeParse(input.value);
      if (!change.success) return writeJson(res, 400, invalidRoutine, options.corsOrigin);
      if (
        !allowed() ||
        change.data.owner !== owner ||
        !decideAutomation(store, owner, change.data.change, moment(options))
      )
        return writeJson(
          res,
          409,
          { error: { code: 'stale_plan', message: 'Refresh and check the proposal.' } },
          options.corsOrigin,
        );
    }
    const now = moment(options);
    const agenda = store.agenda.read();
    const events: import('@fauve/shared').CalendarEvent[] = [];
    if (agenda.enabled && store.automation.attention(owner).enabled) {
      const months = new Set([
        automationDay(now).slice(0, 7),
        automationDay(new Date(now.getTime() + 36 * 3600000)).slice(0, 7),
      ]);
      for (const month of months) {
        try {
          events.push(...(await readAgenda(store, options.calendarBridge, agenda, month)).events);
        } catch {
          options.log?.('Calendar unavailable for preparation');
        }
      }
    }
    if (!allowed()) return writeJson(res, 403, memberForbidden, options.corsOrigin);
    return writeJson(
      res,
      200,
      automationOverview(
        store,
        owner,
        now,
        store.agenda.read().revision === agenda.revision ? events : [],
      ),
      options.corsOrigin,
    );
  }
  const markRead = req.method === 'PUT' && path.match(/^\/v1\/companion\/results\/([^/]+)\/read$/);
  const changeRead = req.method === 'PUT' && path === '/v1/companion/results/read';
  if ((req.method === 'GET' && path === '/v1/companion/results') || markRead || changeRead) {
    const now = moment(options);
    const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
    res.setHeader('cache-control', 'no-store');
    let change = markRead ? { ids: [pathId(markRead)], read: true } : null;
    if (changeRead) {
      const body = await readJson(req, options.bodyLimitBytes);
      if (!body.ok) return writeJson(res, body.status, body.error, options.corsOrigin);
      const parsed = companionReadChangeSchema.safeParse(body.value);
      if (!parsed.success) {
        return writeJson(
          res,
          400,
          { error: { code: 'invalid_results', message: 'Check the selected routine results.' } },
          options.corsOrigin,
        );
      }
      change = parsed.data;
    }
    if (change && !options.store.setCompanionResultsRead(change, since, now.toISOString())) {
      return writeJson(
        res,
        404,
        { error: { code: 'not_found', message: 'Routine result unavailable.' } },
        options.corsOrigin,
      );
    }
    return writeJson(
      res,
      200,
      {
        results: options.store.companionResults(since),
        read: options.store.companionResults(since, 'read'),
      },
      options.corsOrigin,
    );
  }
  if (path === '/v1/companion/presets' && (req.method === 'GET' || req.method === 'POST')) {
    const presets = options.store.companionPresets;
    if (req.method === 'POST') {
      const body = await readJson(req, options.bodyLimitBytes);
      if (!body.ok) return writeJson(res, body.status, body.error, options.corsOrigin);
      const parsed = saveCompanionPresetSchema.safeParse(body.value);
      if (!parsed.success) {
        return writeJson(
          res,
          400,
          {
            error: {
              code: 'invalid_preset',
              message: 'Check the preset name, look and personality.',
            },
          },
          options.corsOrigin,
        );
      }
      if (!presets.add({ id: options.ids(), ...parsed.data })) {
        return writeJson(
          res,
          409,
          {
            error: {
              code: 'preset_exists',
              message: 'A preset already has that name. Choose another.',
            },
          },
          options.corsOrigin,
        );
      }
    }
    return writeJson(
      res,
      req.method === 'POST' ? 201 : 200,
      { presets: presets.list() },
      options.corsOrigin,
    );
  }
  const preset = path.match(/^\/v1\/companion\/presets\/([^/]+)$/);
  if (req.method === 'DELETE' && preset) {
    const presets = options.store.companionPresets;
    presets.remove(pathId(preset));
    return writeJson(res, 200, { presets: presets.list() }, options.corsOrigin);
  }
  if (req.method === 'POST' && path === '/v1/companion') {
    await postCompanion(req, res, options);
    return;
  }
  if (req.method === 'GET' && path === '/v1/sections') {
    writeJson(res, 200, { sections: options.store.listSections() }, options.corsOrigin);
    return;
  }
  if (req.method === 'PUT' && path === '/v1/layout') {
    await saveLayout(req, res, options);
    return;
  }
  if (req.method === 'GET' && path === '/v1/events') {
    botEvents(
      res,
      options,
      turns,
      actor.id,
      activityByGate.get(gate) ?? null,
      url.searchParams.has(showsPlacesQuery) ? resolveSender(req, options, actor).id : null,
    );
    return;
  }
  if (req.method === 'GET' && (path === '/v1/activity' || path.startsWith('/v1/activity/'))) {
    await activityRoutes(req, res, options, path, access.owner, activityByGate.get(gate) ?? null);
    return;
  }
  if (req.method === 'POST' && /^\/v1\/activity\/[^/]+\/keys$/.test(path)) {
    await tmuxKeys(req, res, options, path, access.owner, activityByGate.get(gate) ?? null);
    return;
  }

  const companion = path.match(/^\/v1\/bots\/([^/]+)\/companion$/);
  if (companion && req.method === 'POST' && options.browser && options.mcp) {
    const botId = pathId(companion);
    const bot = options.store.getBot(botId);
    if (!bot) return writeJson(res, 404, botNotFound, options.corsOrigin);
    const body = await readJson(req, options.bodyLimitBytes);
    if (!body.ok) return writeJson(res, body.status, body.error, options.corsOrigin);
    const data = isRecord(body.value) ? body.value : {};
    const id = data.callId;
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id))
      return writeJson(res, 400, invalidPath, options.corsOrigin);
    const attempt =
      typeof data.attempt === 'string' && uuidPattern.test(data.attempt) ? data.attempt : id;
    const key = botId + ':call:' + actor.id + ':' + attempt;
    if (data.end === true) {
      options.agents?.forget?.(key);
      return writeJson(res, 200, { active: false }, options.corsOrigin);
    }
    const deps = chatDeps(options, gate, options.browser, options.mcp);
    const provider = botProvider(deps, bot);
    if (typeof provider === 'string' || provider.id !== 'acp') {
      return writeJson(res, 200, { active: false }, options.corsOrigin);
    }
    const content =
      data.prepare === true
        ? null
        : redactOwnerMessage(
            options.store,
            botId,
            typeof data.content === 'string' ? data.content : '',
            options.log,
          );
    if (content !== null && !parseSendMessageRequest({ content }).success)
      return writeJson(res, 400, messageError(content), options.corsOrigin);
    if (content !== null && data.shared === true) {
      if (data.external === true && content !== data.content)
        return writeJson(res, 403, memberForbidden, options.corsOrigin);
      res.writeHead(204, corsHeaders(options.corsOrigin));
      return void res.end();
    }
    const budget = options.store.autonomy.budgetError(botId, moment(options));
    if (budget)
      return writeJson(
        res,
        403,
        { error: { code: 'budget', message: budget } },
        options.corsOrigin,
      );
    const stop = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) stop.abort();
    });
    try {
      for await (const event of converse(deps, bot, provider, {
        key,
        callId: id,
        content,
        sourceDeviceId: resolveSender(req, options, actor).id,
        interrupted: callExcerptsSchema.safeParse(data.interrupted).data?.map(({ role, text }) => ({
          role,
          text: redactOwnerMessage(options.store, botId, text),
        })),
        working: turns.has(botId) || data.working === true,
        signal: stop.signal,
        preferred: serverSettings(options).orchestratorModel,
        redactedTransfer: data.external === true && content !== data.content,
      })) {
        if (!res.headersSent)
          res.writeHead(200, {
            ...corsHeaders(options.corsOrigin),
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache',
          });
        res.write(encodeServerEvent(event));
      }
      if (!res.headersSent) {
        if (content === null) return writeJson(res, 200, { active: true }, options.corsOrigin);
        res.writeHead(204, corsHeaders(options.corsOrigin));
      }
      res.end();
    } catch {
      if (!res.headersSent)
        return writeJson(
          res,
          503,
          { error: { code: 'voice', message: 'Conversation unavailable' } },
          options.corsOrigin,
        );
      res.end();
    }
    return;
  }
  const bookmarks = path.match(/^\/v1\/bots\/([^/]+)\/bookmarks$/);
  if (bookmarks && (req.method === 'GET' || req.method === 'PUT')) {
    res.setHeader('cache-control', 'no-store');
    const botId = pathId(bookmarks);
    const { store, corsOrigin } = options;
    const input = req.method === 'PUT' ? await readJson(req, 1024) : null;
    if (!store.memberAccess(actor.id)?.owner || store.golemShared(botId)) {
      return writeJson(res, 403, memberForbidden, corsOrigin);
    }
    if (!store.getBot(botId)) return writeJson(res, 404, botNotFound, corsOrigin);
    if (input) {
      if (!input.ok) return writeJson(res, input.status, input.error, corsOrigin);
      const change = bookmarkChange.safeParse(input.value);
      if (!change.success) {
        return writeJson(
          res,
          400,
          { error: { code: 'invalid_bookmark', message: 'Invalid bookmark' } },
          corsOrigin,
        );
      }
      const { messageId, saved } = change.data;
      if (!store.bookmark(botId, messageId, saved ? moment(options).toISOString() : null)) {
        return writeJson(res, 404, messageNotFound, corsOrigin);
      }
    }
    return writeJson(res, 200, store.bookmarks(botId), corsOrigin);
  }
  const messagesMatch = path.match(/^\/v1\/bots\/([^/]+)\/messages$/);
  const botMatch = path.match(/^\/v1\/bots\/([^/]+)$/);
  if (messagesMatch && req.method === 'GET') {
    const messages = options.store.listMessages(pathId(messagesMatch));
    if (messages === null) {
      writeJson(res, 404, botNotFound, options.corsOrigin);
      return;
    }
    writeJson(res, 200, { messages: visibleChatHistory(messages) }, options.corsOrigin);
    return;
  }
  if (messagesMatch && req.method === 'POST') {
    await postMessage(req, res, options, gate, turns, pathId(messagesMatch), actor, calls);
    return;
  }
  const steerMatch = path.match(/^\/v1\/bots\/([^/]+)\/steer$/);
  if (steerMatch && req.method === 'POST') {
    await steerMessage(req, res, options, gate, pathId(steerMatch), actor);
    return;
  }
  if (await sessionRoutes(req, res, options, path, url, access.owner)) {
    return;
  }
  if (
    await insightRoutes({
      method: req.method ?? '',
      path,
      params: url.searchParams,
      access,
      foreign: foreignOrigin(req, options),
      now: options.now?.() ?? new Date(),
      store: options.store,
      search: options.search,
      backups: options.backups,
      read: () => readJson(req, options.bodyLimitBytes),
      write: (status, body) => writeJson(res, status, body, options.corsOrigin),
    })
  ) {
    return;
  }
  if (
    usageRoutes({
      store: options.store,
      method: req.method ?? '',
      path,
      params: url.searchParams,
      now: () => options.now?.() ?? new Date(),
      write: (status, body) => writeJson(res, status, body, options.corsOrigin),
    })
  ) {
    return;
  }
  if (
    contextRoutes({
      store: options.store,
      turns,
      method: req.method ?? '',
      path,
      defaultAgent: serverSettings(options).defaultAgent,
      canCompact: mayConfigure(options, actor),
      chat: () => compactionDeps(options, gate),
      write: (status, body) => writeJson(res, status, body, options.corsOrigin),
    })
  ) {
    return;
  }
  const computerControlMatch = path.match(/^\/v1\/bots\/([^/]+)\/computer-control(\/stop)?$/);
  if (
    computerControlMatch &&
    ((req.method === 'GET' && computerControlMatch[2] === undefined) ||
      (req.method === 'POST' && computerControlMatch[2] === '/stop'))
  ) {
    computerControlRoute(res, options, pathId(computerControlMatch), req.method === 'POST', actor);
    return;
  }
  const turnsMatch = path.match(/^\/v1\/bots\/([^/]+)\/turns$/);
  if (turnsMatch && req.method === 'GET') {
    listBotTurns(res, options, turns, pathId(turnsMatch));
    return;
  }
  const stopTurnMatch = path.match(/^\/v1\/bots\/([^/]+)\/turns\/([^/]+)\/stop$/);
  if (stopTurnMatch && req.method === 'POST') {
    stopBotTurn(
      res,
      options,
      turns,
      pathId(stopTurnMatch),
      decodeURIComponent(stopTurnMatch[2] ?? ''),
    );
    return;
  }
  const modelsMatch = path.match(/^\/v1\/bots\/([^/]+)\/models$/);
  if (modelsMatch && req.method === 'GET') {
    await listBotModels(res, options, pathId(modelsMatch), url.searchParams.get('refresh') === '1');
    return;
  }
  const messageMatch = path.match(/^\/v1\/bots\/([^/]+)\/messages\/([^/]+)$/);
  if (messageMatch && (req.method === 'DELETE' || req.method === 'PATCH')) {
    await messageRoute(
      req,
      res,
      options,
      gate,
      pathId(messageMatch),
      decodeURIComponent(messageMatch[2] ?? ''),
    );
    return;
  }
  if (botMatch && req.method === 'GET') {
    const bot = options.store.getBot(pathId(botMatch));
    if (!bot) {
      writeJson(res, 404, botNotFound, options.corsOrigin);
      return;
    }
    writeJson(res, 200, bot, options.corsOrigin);
    return;
  }
  if (botMatch && req.method === 'PATCH') {
    await updateBot(req, res, options, gate, turns, pathId(botMatch));
    return;
  }
  if (botMatch && req.method === 'DELETE') {
    const failure = await deleteBot(options, gate, turns, pathId(botMatch));
    if (failure) {
      writeJson(res, failure === botBuiltIn ? 409 : 404, failure, options.corsOrigin);
      return;
    }
    res.writeHead(204, corsHeaders(options.corsOrigin));
    res.end();
    return;
  }
  const auditMatch = path.match(/^\/v1\/approvals\/([^/]+)\/audit$/);
  const approvalMatch = path.match(/^\/v1\/approvals\/([^/]+)$/);
  if (req.method === 'GET' && path === '/v1/approvals') {
    listApprovals(url, res, options, gate, access);
    return;
  }
  const approvalRef = approvalMatch ?? auditMatch;
  if (approvalRef !== null) {
    const approval = options.store.getApproval(pathId(approvalRef));
    if (approval !== null && !seesApproval(access, approval)) {
      writeJson(res, 404, approvalNotFound, options.corsOrigin);
      return;
    }
  }
  if (auditMatch && req.method === 'GET') {
    const approval = options.store.getApproval(pathId(auditMatch));
    if (!approval) {
      writeJson(res, 404, approvalNotFound, options.corsOrigin);
      return;
    }
    writeJson(res, 200, { audit: options.store.listAudit(approval.id) }, options.corsOrigin);
    return;
  }
  if (approvalMatch && req.method === 'POST') {
    await postDecision(req, res, options, gate, pathId(approvalMatch), access);
    return;
  }
  if (await routineRoutes(req, res, options, gate, path)) {
    return;
  }
  if (await deviceRoutes(req, res, options, path, actor, access)) {
    return;
  }
  if (path.startsWith('/v1/computers') && foreignOrigin(req, options)) {
    writeJson(res, 403, computerCrossOrigin, options.corsOrigin);
    return;
  }
  if (await computerRoutes(req, res, options, path, actor, access)) {
    return;
  }
  if (
    path.startsWith('/v1/tabs') &&
    foreignOrigin(req, options) &&
    !extensionOrigin(req, options)
  ) {
    writeJson(res, 403, tabCrossOrigin, options.corsOrigin);
    return;
  }
  if (path.startsWith('/v1/tabs') && actor.id === hostDeviceId) {
    writeJson(res, 403, tabNeedsDevice, options.corsOrigin);
    return;
  }
  if (await tabRoutes(req, res, options, path, actor)) {
    return;
  }
  if (await pushRoutes(req, res, options, path, actor)) {
    return;
  }
  const memberSkill = path.match(/^\/v1\/bots\/([^/]+)\/skills\/([^/]+)$/);
  if (!access.owner && req.method === 'PUT' && memberSkill !== null) {
    const skillName = safeDecode(memberSkill[2]);
    const learned = options.store.listLearnedSkills(pathId(memberSkill));
    if (skillName === null || !learned.includes(skillName)) {
      writeJson(res, 404, skillNotFound, options.corsOrigin);
      return;
    }
  }
  if (await contextEditRoutes(req, res, options, path, access.owner)) {
    return;
  }
  if (await workspaceRoutes(req, res, options, path)) {
    return;
  }
  writeJson(res, 404, notFound, options.corsOrigin);
}

async function deleteBot(
  options: GatewayHttpOptions,
  gate: DecisionGate,
  turns: BotTurns,
  botId: string,
): Promise<ApiError | null> {
  if (botId === doctorGolemId) {
    return botBuiltIn;
  }
  if (!options.store.getBot(botId)) {
    return botNotFound;
  }
  for (const turn of turns.get(botId) ?? []) {
    turn.abort(botDeletedReason);
  }
  options.agents?.forget?.(botId);
  const now = moment(options);
  for (const approval of options.store.listApprovals({ botId, status: 'pending' })) {
    expireCard(
      options,
      gate,
      { ...approval, status: 'expired', decidedAt: now.toISOString() },
      now,
    );
  }
  const deleted = options.store.deleteBot(botId);
  if (deleted === null) {
    return botNotFound;
  }
  await settled(() => !turns.has(botId), options.turnDrainMs ?? 6_000);
  await options.browser?.forget(botId);
  await options.extensionBrowser?.forget(botId);
  browserInputLimiters.delete(botId);
  for (const root of [
    options.workspaceRoot ?? path.join(tmpdir(), 'fauve-workspace'),
    options.profilesRoot,
    options.acpRoot,
  ]) {
    if (root !== undefined) {
      removeBotFolder(root, botId);
    }
  }
  for (const id of deleted.screenshotIds) {
    removeScreenshot(options, id);
  }
  for (const attachment of deleted.attachments) {
    removeAttachment(attachmentsRoot(options), attachment.id, attachment.token);
  }
  return null;
}

async function settled(ready: () => boolean, timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!ready() && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function saveLayout(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
): Promise<void> {
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const parsed = parseBotLayoutRequest(body.value);
  if (!parsed.success || !options.store.saveLayout(parsed.data)) {
    writeJson(res, 400, invalidLayout, options.corsOrigin);
    return;
  }
  writeJson(res, 200, { sections: options.store.listSections() }, options.corsOrigin);
}

function companionAppFor(
  options: GatewayHttpOptions,
  gate: DecisionGate,
): ChatTurnDeps['companionApp'] {
  return (botId, deviceId, requestId, signal) =>
    createCompanionApp(
      options,
      botId,
      deviceId,
      () => serverSettings(options),
      () => moment(options),
      (request) => installTemplate(options, request),
      requestId,
      signal,
      async (value) => {
        const plan = await prepareSettings(options, value);
        const actor = options.store.getDevice(deviceId);
        if ('error' in plan || !actor) return null;
        return {
          patch: plan.patch,
          agentChanged: plan.agentChanged,
          listChanged: plan.listChanged,
          apply: () => plan.apply(gate, turnsByGate.get(gate) ?? new BotTurns(), actor, signal),
        };
      },
    );
}

function installTemplate(
  options: GatewayHttpOptions,
  request: import('@fauve/shared').CreateBotRequest,
) {
  const spec = request.template;
  if (!spec) return null;
  const entry = golemTemplates.find((t) => t.id === spec.id);
  if (!entry || (spec.routine && !entry.routine)) {
    return null;
  }
  const now = options.clock();
  const routine = spec.routine ? entry.routine : undefined;
  const id = entry.id === 'tabs' ? tabPilotId : options.ids();
  if (options.store.getBot(id)) {
    return 'installed';
  }
  return options.store.createBotWithSkill(
    {
      id,
      templateId: entry.id,
      name: request.name,
      description: request.description ?? entry.description,
      appearance: entry.appearance,
      capabilities: [...entry.capabilities],
      createdAt: now.toISOString(),
    },
    {
      name: skillNameFor(entry.name, new Set(options.store.listSkills().map((s) => s.name))),
      body: templateSkill(entry, request.description ?? entry.description),
    },
    routine
      ? {
          id: options.ids(),
          name: entry.name,
          kind: 'cron',
          schedule: routine.schedule,
          prompt: routine.prompt,
          quiet: true,
          createdAt: now.toISOString(),
          nextRunAt: nextCron(routine.schedule, now)?.toISOString() ?? null,
        }
      : undefined,
  );
}

async function createBot(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
): Promise<void> {
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const parsed = parseCreateBotRequest(body.value);
  if (!parsed.success) {
    writeJson(res, 400, invalidBot, options.corsOrigin);
    return;
  }
  if (parsed.data.template) {
    const bot = installTemplate(options, parsed.data);
    if (!bot) writeJson(res, 400, invalidBot, options.corsOrigin);
    else if (bot === 'installed')
      writeJson(
        res,
        409,
        { error: { code: 'installed', message: 'Tab Pilot is already installed.' } },
        options.corsOrigin,
      );
    else writeJson(res, 201, bot, options.corsOrigin);
    return;
  }
  const bot = options.store.createBot({
    id: options.ids(),
    name: parsed.data.name,
    description: parsed.data.description ?? null,
    createdAt: options.clock().toISOString(),
    ...(parsed.data.contextCompactAt !== undefined
      ? { contextCompactAt: parsed.data.contextCompactAt }
      : {}),
    ...(parsed.data.contextAutoCompact !== undefined
      ? { contextAutoCompact: parsed.data.contextAutoCompact }
      : {}),
  });
  writeJson(res, 201, bot, options.corsOrigin);
}

const invalidCompanion: ApiError = {
  error: { code: 'invalid_companion', message: 'This agent cannot be your companion' },
};

async function postCompanion(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
): Promise<void> {
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const parsed = companionRequestSchema.safeParse(body.value);
  const awake = parsed.success
    ? awakenCompanion(options.store, parsed.data, options.ids, options.clock())
    : null;
  if (awake === null) {
    writeJson(res, 400, invalidCompanion, options.corsOrigin);
    return;
  }
  writeJson(res, 200, { ...awake, settings: serverSettings(options) }, options.corsOrigin);
}

const invalidSettings: ApiError = {
  error: { code: 'invalid_settings', message: 'Server settings are invalid' },
};

async function updateSettings(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  gate: DecisionGate,
  turns: BotTurns,
  actor: Device,
): Promise<void> {
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const plan = await prepareSettings(options, body.value);
  if (plan.error) {
    writeJson(res, plan.status, plan.error, options.corsOrigin);
    return;
  }
  writeJson(res, 200, plan.apply(gate, turns, actor), options.corsOrigin);
}

// Preview and commit use the same catalog checks and derived resets for HTTP and MCP.
async function prepareSettings(options: GatewayHttpOptions, value: unknown) {
  const parsed = parseUpdateServerSettingsRequest(value);
  if (!parsed.success) {
    return { status: 400, error: invalidSettings };
  }
  const companionId = parsed.data.companionId;
  if (
    typeof companionId === 'string' &&
    (options.store.getBot(companionId) === null ||
      isSpecialist(options.store.getBot(companionId)!) ||
      options.store.golemShared(companionId))
  ) {
    return { status: 400, error: invalidSettings };
  }
  const agent = parsed.data.defaultAgent;
  const installed = options.agents?.list().find((entry) => entry.id === agent)?.installed === true;
  if (typeof agent === 'string' && !installed) {
    return { status: 400, error: invalidSettings };
  }
  const before = serverSettings(options);
  const nextAgent = agent !== undefined ? agent : before.defaultAgent;
  const agentChanged = agent !== undefined && agent !== before.defaultAgent;
  const target = modelTarget({ agent: null }, options.provider, nextAgent);
  const catalogId = target?.catalog ?? null;
  const listChanged = catalogId !== defaultCatalog(options.provider, before.defaultAgent);
  const model =
    parsed.data.defaultModel === undefined && listChanged ? null : parsed.data.defaultModel;
  const routineModel =
    parsed.data.routineModel === undefined && listChanged ? null : parsed.data.routineModel;
  const catalog = catalogId === null ? undefined : options.models?.[catalogId];
  for (const picked of [model, routineModel]) {
    if (typeof picked !== 'string') {
      continue;
    }
    const list = (await catalog?.list()) ?? null;
    if (list === null) {
      return { status: 503, error: modelsUnavailable(catalog) };
    }
    if (!list.models.some((entry) => entry.id === picked)) {
      return { status: 400, error: unknownModel };
    }
  }
  const effort = parsed.data.defaultEffort;
  const nextModel = model !== undefined ? model : before.defaultModel;
  if (typeof effort === 'string') {
    const list = (await catalog?.list(false, nextModel)) ?? null;
    if (list === null) {
      return { status: 503, error: modelsUnavailable(catalog) };
    }
    if (!target || !chatEfforts(target, list.efforts).some((entry) => entry.id === effort)) {
      return { status: 400, error: unknownEffort };
    }
  }
  const patch = {
    ...parsed.data,
    ...(model !== undefined ? { defaultModel: model } : {}),
    ...(routineModel !== undefined ? { routineModel } : {}),
    ...(effort === undefined &&
    (model !== undefined ||
      (agentChanged && before.defaultEffort === autoEffortId && target?.kind !== 'agent'))
      ? { defaultEffort: null }
      : {}),
    ...fallbackPatch(parsed.data),
  };
  return {
    patch,
    agentChanged,
    listChanged,
    apply(gate: DecisionGate, turns: BotTurns, actor: Device, approving?: AbortSignal) {
      const wasAutonomous = serverSettings(options).autonomous;
      if (agentChanged) {
        for (const botId of options.store.writeDefaultAgent(patch, listChanged)) {
          for (const turn of turns.get(botId) ?? []) {
            if (turn.signal !== approving) turn.abort(agentChangedReason);
          }
          options.agents?.forget?.(botId);
          expireAgentCards(options, gate, botId);
        }
      } else {
        options.store.writeSettings(patch);
      }
      const after = serverSettings(options);
      if (after.sessionsRunningMax !== before.sessionsRunningMax)
        options.dispatcher?.limitChanged();
      if (after.autonomous !== wasAutonomous) {
        const state = (on: boolean): string => (on ? 'on' : 'off');
        options.log?.(
          `settings: autonomous ${state(wasAutonomous)} -> ${state(after.autonomous)} by device ${actor.id} (${printable(actor.name)})`,
        );
      }
      return after;
    },
  };
}

function fallbackPatch(
  data: UpdateServerSettingsRequest,
): Pick<UpdateServerSettingsRequest, 'providerFallback' | 'providerFallbacks'> {
  if (data.providerFallbacks !== undefined) {
    return { providerFallbacks: data.providerFallbacks, providerFallback: null };
  }
  if (data.providerFallback !== undefined) {
    return data.providerFallback === false
      ? { providerFallbacks: [], providerFallback: false }
      : { providerFallbacks: null, providerFallback: true };
  }
  return {};
}

async function listServerModels(
  res: ServerResponse,
  options: GatewayHttpOptions,
  refresh: boolean,
  agent: string | null,
  model: string | null,
  botDefaults: boolean,
): Promise<void> {
  const settings = serverSettings(options);
  if (agent !== null) {
    if (options.agents?.has(agent) !== true) {
      writeJson(res, 400, invalidAgent, options.corsOrigin);
      return;
    }
    const target = modelTarget({ agent }, options.provider, settings.defaultAgent);
    if (target === null) {
      writeJson(res, 400, modelsUnsupported, options.corsOrigin);
      return;
    }
    const catalog = options.models?.[target.catalog];
    const list = (await catalog?.list(refresh)) ?? null;
    if (catalog === undefined || list === null) {
      writeJson(res, 503, modelsUnavailable(catalog), options.corsOrigin);
      return;
    }
    // A provider switch inherits the same defaults as the saved bot. Fallback entries do not.
    const defaults = botDefaults && usesServerDefaults(options, target) ? settings : null;
    const efforts = await effortsFor(
      catalog,
      list,
      model ?? defaults?.defaultModel ?? null,
      refresh,
    );
    writeJson(
      res,
      200,
      modelListBody(
        target.catalog,
        list.models,
        defaults?.defaultModel ?? list.currentId,
        botDefaults ? chatEfforts(target, efforts.efforts) : efforts.efforts,
        defaults?.defaultEffort ?? efforts.currentEffort,
      ),
      options.corsOrigin,
    );
    return;
  }
  const target = modelTarget({ agent: null }, options.provider, settings.defaultAgent);
  const catalog = target ? options.models?.[target.catalog] : undefined;
  const list = (await catalog?.list(refresh)) ?? null;
  if (!target || !catalog || list === null) {
    writeJson(res, 503, modelsUnavailable(catalog), options.corsOrigin);
    return;
  }
  const efforts = await effortsFor(catalog, list, settings.defaultModel, refresh);
  const defaultId =
    settings.defaultAgent === null && options.provider instanceof ClaudeCodeModelProvider
      ? options.provider.defaultModel
      : list.currentId;
  writeJson(
    res,
    200,
    modelListBody(
      target.catalog,
      list.models,
      defaultId,
      chatEfforts(target, efforts.efforts),
      efforts.currentEffort,
    ),
    options.corsOrigin,
  );
}

function modelListBody(
  provider: string,
  models: Readonly<ModelList['models']>,
  defaultId: string | null,
  efforts: Readonly<ModelList['efforts']>,
  defaultEffort: string | null,
): ModelList {
  const safe = (id: string | null, field: 'defaultId' | 'defaultEffort'): string | null =>
    parseModelList({ provider, models: [], defaultId: null, [field]: id }).success ? id : null;
  return {
    provider,
    models: [...models],
    defaultId: safe(defaultId, 'defaultId'),
    efforts: [...efforts],
    defaultEffort:
      defaultEffort !== null && efforts.some((effort) => effort.id === defaultEffort)
        ? safe(defaultEffort, 'defaultEffort')
        : null,
  };
}

function providerLabel(options: GatewayHttpOptions): string {
  const { defaultAgent, defaultModel: model } = serverSettings(options);
  if (defaultAgent !== null) {
    const label =
      options.agents?.list().find((entry) => entry.id === defaultAgent)?.label ?? defaultAgent;
    return model === null ? label : `${label} · ${model}`;
  }
  if (model !== null && options.provider instanceof ClaudeCodeModelProvider) {
    return options.provider.labelFor(model);
  }
  return options.provider.label ?? options.provider.id;
}

async function updateBot(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  gate: DecisionGate,
  turns: BotTurns,
  botId: string,
): Promise<void> {
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const outcome = await applyBotUpdate(options, gate, turns, botId, body.value, true);
  writeJson(res, outcome.status, outcome.body, options.corsOrigin);
}

async function applyBotUpdate(
  options: GatewayHttpOptions,
  gate: DecisionGate,
  turns: BotTurns,
  botId: string,
  value: unknown,
  ownerEdit = false,
): Promise<{ readonly status: number; readonly body: Bot | ApiError }> {
  const parsed = parseUpdateBotRequest(value);
  const agent = parsed.success ? parsed.data.agent : undefined;
  if (!parsed.success || (typeof agent === 'string' && options.agents?.has(agent) !== true)) {
    return { status: 400, body: invalidBotUpdate };
  }
  const model = parsed.data.model;
  const effort = parsed.data.effort;
  const current = options.store.getBot(botId);
  if (!current) {
    return { status: 404, body: botNotFound };
  }
  const nextAgent = agent !== undefined ? agent : current.agent;
  const defaultAgent = serverSettings(options).defaultAgent;
  const sameCatalog =
    modelTarget({ agent: nextAgent }, options.provider, defaultAgent)?.catalog ===
    modelTarget(current, options.provider, defaultAgent)?.catalog;
  const dropModel = model === undefined && !sameCatalog;
  const nextModel = model !== undefined ? model : dropModel ? null : current.model;
  const newModel = model !== undefined && model !== current.model;
  const dropEffort = effort === undefined && (newModel || !sameCatalog);
  if (typeof model === 'string' || typeof effort === 'string') {
    const failure = await refuseModel(
      options,
      { agent: nextAgent },
      typeof model === 'string' ? model : null,
      typeof effort === 'string' ? { effort, model: nextModel } : null,
    );
    if (failure !== null) {
      return { status: failure.status, body: failure.error };
    }
  }
  while (ownerEdit && model !== undefined && nextAgent !== current.agent && turns.has(botId)) {
    await new Promise<void>((resolve) => {
      const leave = turns.onWorking((id, working) => {
        if (id === botId && !working) {
          leave();
          resolve();
        }
      });
    });
  }
  const previousAgent = current.agent;
  const bot = options.store.updateBot(botId, {
    ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
    ...(parsed.data.appearance !== undefined ? { appearance: parsed.data.appearance } : {}),
    ...(agent !== undefined ? { agent } : {}),
    ...(model !== undefined ? { model } : dropModel ? { model: null } : {}),
    ...(effort !== undefined ? { effort } : dropEffort ? { effort: null } : {}),
    ...(parsed.data.pinned !== undefined ? { pinned: parsed.data.pinned } : {}),
    ...(parsed.data.group !== undefined ? { group: parsed.data.group } : {}),
    ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
    ...(parsed.data.notificationLevel !== undefined
      ? { notificationLevel: parsed.data.notificationLevel }
      : {}),
    ...(parsed.data.notificationGuidance !== undefined
      ? { notificationGuidance: parsed.data.notificationGuidance }
      : {}),
    ...(parsed.data.providerFallback !== undefined
      ? { providerFallback: parsed.data.providerFallback }
      : {}),
    ...(parsed.data.providerFallbacks !== undefined
      ? { providerFallbacks: parsed.data.providerFallbacks }
      : {}),
    ...(parsed.data.orchestration !== undefined
      ? { orchestration: parsed.data.orchestration }
      : {}),
    ...(parsed.data.contextCompactAt !== undefined
      ? { contextCompactAt: parsed.data.contextCompactAt }
      : {}),
    ...(parsed.data.contextAutoCompact !== undefined
      ? { contextAutoCompact: parsed.data.contextAutoCompact }
      : {}),
    ...(parsed.data.capabilities !== undefined ? { capabilities: parsed.data.capabilities } : {}),
    ...(parsed.data.read !== undefined
      ? { readAt: parsed.data.read ? options.clock().toISOString() : null }
      : {}),
  });
  if (!bot) {
    return { status: 404, body: botNotFound };
  }
  if (bot.agent !== previousAgent) {
    for (const turn of turns.get(botId) ?? []) {
      turn.abort(agentChangedReason);
    }
    options.agents?.forget?.(botId);
    expireAgentCards(options, gate, botId);
  }
  return { status: 200, body: bot };
}

async function refuseModel(
  options: GatewayHttpOptions,
  bot: { readonly agent: string | null },
  model: string | null,
  effort: { readonly effort: string; readonly model: string | null } | null,
): Promise<{ readonly status: number; readonly error: ApiError } | null> {
  const target = modelTarget(bot, options.provider, serverSettings(options).defaultAgent);
  const catalog = target === null ? undefined : options.models?.[target.catalog];
  if (target === null) {
    return { status: 400, error: modelsUnsupported };
  }
  const list = (await catalog?.list()) ?? null;
  if (catalog === undefined || list === null) {
    return { status: 503, error: modelsUnavailable(catalog) };
  }
  if (model !== null && !list.models.some((entry) => entry.id === model)) {
    return { status: 400, error: unknownModel };
  }
  if (effort !== null) {
    const offered = await effortsFor(catalog, list, runModel(options, target, effort.model));
    if (!chatEfforts(target, offered.efforts).some((entry) => entry.id === effort.effort)) {
      return { status: 400, error: unknownEffort };
    }
  }
  return null;
}

function runModel(
  options: GatewayHttpOptions,
  target: ModelTarget,
  model: string | null,
): string | null {
  return (
    model ?? (usesServerDefaults(options, target) ? serverSettings(options).defaultModel : null)
  );
}

function usesServerDefaults(options: GatewayHttpOptions, target: ModelTarget): boolean {
  return target.catalog === defaultCatalog(options.provider, serverSettings(options).defaultAgent);
}

function chatEfforts(target: ModelTarget, efforts: Readonly<ModelList['efforts']>) {
  const ids = efforts.map((entry) => entry.id);
  if (target.kind !== 'agent' || !availableEffort('low', ids) || ids.includes(autoEffortId))
    return efforts;
  return [{ id: autoEffortId, label: 'Auto' }, ...efforts];
}

async function listBotModels(
  res: ServerResponse,
  options: GatewayHttpOptions,
  botId: string,
  refresh: boolean,
): Promise<void> {
  const bot = options.store.getBot(botId);
  if (!bot) {
    writeJson(res, 404, botNotFound, options.corsOrigin);
    return;
  }
  const target = modelTarget(bot, options.provider, serverSettings(options).defaultAgent);
  if (target === null) {
    writeJson(res, 404, modelsUnsupported, options.corsOrigin);
    return;
  }
  const catalog = options.models?.[target.catalog];
  const list = (await catalog?.list(refresh)) ?? null;
  if (catalog === undefined || list === null) {
    writeJson(res, 503, modelsUnavailable(catalog), options.corsOrigin);
    return;
  }
  const forModel = await effortsFor(catalog, list, runModel(options, target, bot.model), refresh);
  const claudeDefaults = usesServerDefaults(options, target) ? serverSettings(options) : null;
  const defaultId =
    claudeDefaults?.defaultModel ?? (target.kind === 'cli' ? target.defaultId : list.currentId);
  writeJson(
    res,
    200,
    modelListBody(
      target.catalog,
      list.models,
      defaultId,
      chatEfforts(target, forModel.efforts),
      claudeDefaults?.defaultEffort ?? forModel.currentEffort,
    ),
    options.corsOrigin,
  );
}

function expireAgentCards(options: GatewayHttpOptions, gate: DecisionGate, botId: string): void {
  const now = moment(options);
  for (const approval of options.store.listApprovals({ botId, status: 'pending' })) {
    if (approval.action.startsWith('agent_tool_')) {
      expireCard(
        options,
        gate,
        { ...approval, status: 'expired', decidedAt: now.toISOString() },
        now,
      );
    }
  }
}

// A later share must never grant access to the owner's destination or decision.
function seesApproval(access: MemberAccess, approval: Approval): boolean {
  return isOwnerOnlyApprovalAction(approval.action)
    ? access.owner
    : seesGolem(access, approval.botId);
}

function listApprovals(
  url: URL,
  res: ServerResponse,
  options: GatewayHttpOptions,
  gate: DecisionGate,
  access: MemberAccess,
): void {
  sweep(options, gate);
  const status = url.searchParams.get('status');
  const botId = url.searchParams.get('botId');
  const filter: ApprovalFilter = {};
  if (botId !== null && botId.length > 0) {
    filter.botId = botId;
  }
  if (status !== null && status.length > 0) {
    if (
      status !== 'pending' &&
      status !== 'approved' &&
      status !== 'denied' &&
      status !== 'expired'
    ) {
      writeJson(res, 400, invalidDecision, options.corsOrigin);
      return;
    }
    filter.status = status;
  }
  const approvals = options.store
    .listApprovals(filter)
    .filter((approval) => seesApproval(access, approval));
  writeJson(res, 200, { approvals }, options.corsOrigin);
}

async function postDecision(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  gate: DecisionGate,
  approvalId: string,
  access: MemberAccess,
): Promise<void> {
  sweep(options, gate);
  const current = options.store.getApproval(approvalId);
  if (!current || !seesApproval(access, current)) {
    writeJson(res, 404, approvalNotFound, options.corsOrigin);
    return;
  }
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const parsed = parseApprovalDecisionRequest(body.value);
  if (!parsed.success) {
    writeJson(res, 400, invalidDecision, options.corsOrigin);
    return;
  }
  if (
    parsed.data.decision === 'always_allow' &&
    !access.owner &&
    !access.permissions.has('golems.configure')
  ) {
    writeJson(res, 403, memberForbidden, options.corsOrigin);
    return;
  }
  sweep(options, gate);
  const fresh = options.store.getApproval(approvalId);
  if (!fresh || !seesApproval(access, fresh)) {
    writeJson(res, 404, approvalNotFound, options.corsOrigin);
    return;
  }
  if (fresh.status !== 'pending') {
    writeJson(
      res,
      409,
      fresh.status === 'expired' ? expiredDecision : notPending,
      options.corsOrigin,
    );
    return;
  }
  const now = moment(options);
  const outcome = applyApprovalDecision(fresh, parsed.data.decision, now);
  if (!options.store.saveApprovalIfPending(outcome.approval)) {
    const latest = options.store.getApproval(approvalId);
    writeJson(
      res,
      409,
      latest?.status === 'expired' ? expiredDecision : notPending,
      options.corsOrigin,
    );
    return;
  }
  if (
    outcome.ok &&
    outcome.createRule &&
    options.store.findAllowRule(fresh.botId, fresh.action) === null
  ) {
    options.store.insertAllowRule({
      id: options.ids(),
      botId: fresh.botId,
      action: fresh.action,
      createdAt: now.toISOString(),
    });
  }
  const kind = outcome.approval.status === 'denied' ? 'denied' : outcome.approval.status;
  if (kind === 'approved' || kind === 'denied' || kind === 'expired') {
    options.store.appendAudit({
      id: options.ids(),
      approvalId: outcome.approval.id,
      botId: outcome.approval.botId,
      kind,
      detail: outcome.approval.argsSummary,
      createdAt: now.toISOString(),
    });
  }
  gate.settle(approvalId, outcome.ok ? parsed.data.decision : 'expired');
  if (!outcome.ok) {
    writeJson(
      res,
      409,
      outcome.reason === 'expired' ? expiredDecision : notPending,
      options.corsOrigin,
    );
    return;
  }
  writeJson(res, 200, outcome.approval, options.corsOrigin);
}

function removeMessageFiles(options: GatewayHttpOptions, gone: ChatMessage) {
  const screenshotId = gone.screenshotId;
  if (screenshotId !== null) {
    removeScreenshot(options, screenshotId);
  }
  for (const attachment of gone.attachments ?? []) {
    removeAttachment(attachmentsRoot(options), attachment.id, attachment.token);
  }
  if (gone.role === 'user' && options.workspaceRoot !== undefined) {
    try {
      removeContainedFolder(options.workspaceRoot, `${ownerFilesFolder}/${gone.id}`, gone.botId);
    } catch {
      options.log?.('chat: the copy of a deleted message file could not be removed');
    }
  }
}

async function messageRoute(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  gate: DecisionGate,
  botId: string,
  messageId: string,
): Promise<void> {
  if (!options.store.getBot(botId)) {
    writeJson(res, 404, botNotFound, options.corsOrigin);
    return;
  }
  if (req.method === 'DELETE') {
    const gone = options.store.getMessage(botId, messageId);
    if (!options.store.deleteBotMessage(botId, messageId)) {
      writeJson(res, 404, messageNotFound, options.corsOrigin);
      return;
    }
    options.store.clearAgentSession(botId, options.store.agentGeneration(botId) ?? 0);
    if (gone?.sessionId !== undefined) {
      options.store.clearSessionAgent(gone.sessionId);
    }
    if (gone) removeMessageFiles(options, gone);
    res.writeHead(204, corsHeaders(options.corsOrigin));
    res.end();
    return;
  }
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const parsed = parseUpdateMessageRequest(body.value);
  if (!parsed.success) {
    writeJson(res, 400, invalidReactions, options.corsOrigin);
    return;
  }
  const message = options.store.setReactions(botId, messageId, parsed.data.reactions);
  if (message === null) {
    writeJson(res, 404, messageNotFound, options.corsOrigin);
    return;
  }
  if (message.role === 'assistant') {
    reactionTurnsByGate.get(gate)?.reacted(botId, messageId);
  }
  writeJson(res, 200, message, options.corsOrigin);
}

/** What the owner has open beside their companion. Other golems are not told. */
function viewingOf(options: GatewayHttpOptions, botId: string, body: unknown): Place | null {
  return isRecord(body) && companionOf(options.store)?.id === botId
    ? parsePlace(body.viewing)
    : null;
}

async function postMessage(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  gate: DecisionGate,
  turns: BotTurns,
  botId: string,
  actor: Device,
  calls: ReturnType<typeof liveCalls>,
): Promise<void> {
  if (!options.store.getBot(botId)) {
    writeJson(res, 404, botNotFound, options.corsOrigin);
    return;
  }
  const body = await readMessageJson(req);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const sender = resolveSender(req, options, actor);
  const device = senderDevice(body.value, sender, options);
  const content = redactOwnerMessage(
    options.store,
    botId,
    isRecord(body.value) && typeof body.value.content === 'string' ? body.value.content : '',
    options.log,
  );
  const parsed = parseSendMessageRequest({ content });
  if (!parsed.success) {
    writeJson(res, 400, messageError(content), options.corsOrigin);
    return;
  }
  allowComputerControl(options, botId, actor);
  const viewing = viewingOf(options, botId, body.value);
  const replyToId =
    isRecord(body.value) && typeof body.value.replyToId === 'string' ? body.value.replyToId : null;
  if (replyToId !== null && options.store.getMessage(botId, replyToId) === null) {
    writeJson(res, 404, messageNotFound, options.corsOrigin);
    return;
  }
  const screenshotPng =
    isRecord(body.value) && typeof body.value.screenshotPng === 'string'
      ? body.value.screenshotPng
      : undefined;
  const sentFiles = isRecord(body.value) ? sentOwnerFiles(body.value) : [];
  if (sentFiles === 'invalid' || (sentFiles.length > 0 && screenshotPng !== undefined)) {
    writeJson(res, 400, invalidAttachment, options.corsOrigin);
    return;
  }
  const ownerFiles = storeSentFiles(options, sentFiles);
  if (ownerFiles === 'invalid') {
    writeJson(res, 400, invalidAttachment, options.corsOrigin);
    return;
  }
  const screenshotId =
    screenshotPng === undefined ? null : storeScreenshot(options, '', screenshotPng);
  if (screenshotId === 'invalid') {
    for (const file of ownerFiles) {
      removeAttachment(attachmentsRoot(options), file.id, file.token);
    }
    writeJson(res, 400, invalidScreenshot, options.corsOrigin);
    return;
  }
  const attachments = ownerFiles.length === 0 ? undefined : ownerFiles;
  let fileKept = false;
  const keepFile = (event: ServerEvent): void => {
    if (
      ownerFiles.length > 0 &&
      event.type === 'chat.ack' &&
      event.userMessage.attachments?.some((file) => file.id === ownerFiles[0]?.id) === true
    ) {
      fileKept = true;
    }
  };
  const dropFile = (): void => {
    if (!fileKept) {
      for (const file of ownerFiles) {
        removeAttachment(attachmentsRoot(options), file.id, file.token);
      }
    }
  };
  const supplied =
    isRecord(body.value) && typeof body.value.requestId === 'string' ? body.value.requestId : '';
  const requestId = /^[\w-]{1,100}$/.test(supplied) ? supplied : options.ids();
  if (
    options.preferences &&
    !foreignOrigin(req, options) &&
    options.store.memberAccess(sender.id)?.owner &&
    companionOf(options.store)?.id === botId
  ) {
    const requested =
      supplied === requestId && isRecord(body.value) && body.value.clientPreferences === true;
    const leave = options.preferences.subscribe(
      botId,
      sender.id,
      requestId,
      actor.id === hostDeviceId,
      requested
        ? (event) => {
            if (!res.destroyed && !res.writableEnded && res.headersSent)
              res.write(encodeServerEvent(event));
          }
        : undefined,
    );
    res.once('close', leave);
  }
  const voiceCall =
    isRecord(body.value) && body.value.voiceCall === true
      ? body.value.voiceWorker === true
        ? 'worker'
        : true
      : false;
  const callId = voiceCallId(body.value);
  const followUpCallId =
    !voiceCall &&
    isRecord(body.value) &&
    typeof body.value.followUpCallId === 'string' &&
    uuidPattern.test(body.value.followUpCallId)
      ? body.value.followUpCallId
      : undefined;
  const liveWork =
    followUpCallId && isRecord(body.value)
      ? {
          interrupted: callExcerptsSchema.safeParse(body.value.interrupted).data,
        }
      : callId && voiceCall === 'worker'
        ? calls.worker(sender.id, botId, callId, requestId)
        : undefined;
  if (
    (options.dispatcher &&
      !voiceCall &&
      !followUpCallId &&
      quickCommand.test(parsed.data.content.trim())) ||
    (orchestrates(options, botId) &&
      routable(botId, parsed.data.content) &&
      !shoppingIntent(parsed.data.content))
  ) {
    const picked = isRecord(body.value) ? body.value.sessionId : undefined;
    try {
      await streamDispatch(
        res,
        options,
        {
          botId,
          content: parsed.data.content,
          replyToId,
          screenshotId,
          ...(attachments === undefined ? {} : { attachments }),
          requestId,
          voiceCall,
          voiceCallId: callId,
          followUpCallId,
          ...liveWork,
          explicit:
            typeof picked === 'string' && (picked === 'new' || uuidPattern.test(picked))
              ? picked
              : null,
          sourceDeviceId: sender.id,
          device,
          viewing,
        },
        keepFile,
      );
    } finally {
      dropFile();
    }
    return;
  }
  const stop = new AbortController();
  let clientLeft = false;
  res.on('close', () => {
    if (!res.writableFinished) {
      clientLeft = true;
      stop.abort();
    }
  });
  const companion = !voiceCall && companionOf(options.store)?.id === botId;
  const leaveTurns = turns.join(botId, stop, {
    kind: 'chat',
    label: voiceCall ? 'Voice call' : turnLabel(parsed.data.content),
    boardId: viewedBoard(viewing),
  });
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  try {
    res.writeHead(200, {
      ...corsHeaders(options.corsOrigin),
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
    });
    heartbeat = setInterval(() => {
      if (!res.destroyed && !res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, options.sseHeartbeatMs ?? 10_000);
    for await (const event of runChatTurn(
      {
        classifyQuestion: async (bot, message, signal) => {
          const answer = await askRouter(routerDeps(options), bot, {
            message,
            signal,
            classify: true,
            standalone: true,
            sessions: [],
            archive: [],
            recent: [],
          });
          return answer?.kind === 'new' ? answer.classification : undefined;
        },
        store: options.store,
        provider: options.provider,
        agents: options.agents,
        log: options.log,
        ids: options.ids,
        clock: options.clock,
        now: options.now,
        gate,
        sandboxRoot: options.sandboxRoot ?? path.join(tmpdir(), 'fauve-unconfigured-sandbox'),
        workspaceRoot: options.workspaceRoot,
        medicReport: options.medicReport,
        acpRoot: options.acpRoot,
        sharedRoot: options.sharedRoot,
        attachmentsRoot: attachmentsRoot(options),
        readScreenshot: screenshotReader(options),
        browser: options.browser,
        mcp: options.mcp,
        mcpOAuth: options.mcpOAuth,
        mcpAuthCards: options.mcpAuthCards,
        browserMcp: options.browserMcp,
        botsMcp: options.botsMcp,
        codeSessions: options.codeSessions,
        boardMcp: options.boardMcp,
        companionMcp: options.companionMcp,
        companionApp: companionAppFor(options, gate),
        stage: options.stage,
        pluginsMcp: options.pluginsMcp,
        computerMcp: options.computerMcp,
        computerControls: options.computerControls,
        tabMcp: options.tabMcp,
        uiMcp: options.uiMcp,
        patchBot: botPatcher(options, gate),
        deleteBot: botDeleter(options, gate),
        admin: medicAdmin(options),
        deleteChannel: channelDeleter(options),
        trackTurn: (target, stop, info) => turns.join(target, stop, info),
        turnStatus: (target, stop, status) => turns.setStatus(target, stop, status),
        compactLater: compactionsByGate.get(gate)?.schedule,
        jobs: jobsByGate.get(gate),
        tmux: tmuxByGate.get(gate),
        notifyLater:
          options.browser === undefined || options.mcp === undefined
            ? options.notify
            : ownerNotify(options, gate, options.browser, options.mcp),
        queue: liveWork ? queueByGate.get(gate) : undefined,
        steerable: (target, steer) => joinSteers(steersOf(gate), target, steer),
        approvalTimeoutMs: serverSettings(options).approvalTimeoutMs,
        handOffTimeoutMs: options.maxTurnMs,
        autonomous: () => serverSettings(options).autonomous,
        defaultAgent: serverSettings(options).defaultAgent,
        defaultModel: serverSettings(options).defaultModel,
        routineModel: serverSettings(options).routineModel,
        defaultEffort: serverSettings(options).defaultEffort,
        providerFallbacks: serverFallbackList(options),
        signsIn: (agent) => options.logins?.supports(agent) === true,
        catalogs: options.models,
      },
      {
        botId,
        content: parsed.data.content,
        voiceCall,
        voiceCallId: callId,
        ...liveWork,
        replyToId,
        screenshotId,
        ...(attachments === undefined ? {} : { attachments }),
        requestId,
        sourceDeviceId: sender.id,
        localDeviceName: sender.name,
        sourcePlatform: sender.platform,
        device,
        viewing,
        signal: stop.signal,
        durable: true,
      },
    )) {
      keepFile(event);
      if (companion) turns.receive(botId, stop, event);
      if (res.destroyed) {
        break;
      }
      res.write(encodeServerEvent(event));
    }
    res.end();
  } catch {
    if (!res.destroyed) {
      res.end(encodeServerEvent({ type: 'chat.error', requestId, message: 'The turn failed' }));
    }
  } finally {
    if (heartbeat !== null) {
      clearInterval(heartbeat);
    }
    dropFile();
    leaveTurns();
    if (clientLeft && options.browser !== undefined && options.mcp !== undefined) {
      void resumeUnfinishedTurns(
        chatDeps(options, gate, options.browser, options.mcp),
        options.now?.() ?? new Date(),
        (id, resumed, info) => turns.join(id, resumed, info),
        { botId },
        (id, messageId) => options.dispatcher?.owns(id, messageId) === true,
      ).catch(() => options.log?.('chat: resuming a turn whose client left failed'));
    }
  }
}

export function orchestrates(options: GatewayHttpOptions, botId: string): boolean {
  const bot = options.dispatcher === undefined ? null : options.store.getBot(botId);
  return bot !== null && (bot.orchestration ?? serverSettings(options).orchestration);
}

function voiceCallId(body: unknown): string | undefined {
  if (!isRecord(body) || body.voiceCall !== true || typeof body.voiceCallId !== 'string')
    return undefined;
  const id = body.voiceCallId;
  return uuidPattern.test(id) ? id : undefined;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function routable(botId: string, content: string): boolean {
  return isPlainChat(content.trim().replace(/^\/new\s+(?=\S)/, ''), botId);
}

async function streamDispatch(
  res: ServerResponse,
  options: GatewayHttpOptions,
  input: Parameters<SessionDispatcher['dispatch']>[0],
  seen: (event: ServerEvent) => void = () => undefined,
): Promise<void> {
  res.writeHead(200, {
    ...corsHeaders(options.corsOrigin),
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
  });
  const heartbeat = setInterval(() => {
    if (!res.destroyed && !res.writableEnded) {
      res.write(': keepalive\n\n');
    }
  }, options.sseHeartbeatMs ?? 10_000);
  try {
    for await (const event of options.dispatcher?.dispatch(input) ?? []) {
      seen(event);
      if (!res.destroyed) {
        res.write(encodeServerEvent(event));
      }
    }
    if (!res.destroyed) {
      res.end();
    }
  } catch {
    if (!res.destroyed) {
      res.end(
        encodeServerEvent({
          type: 'chat.error',
          requestId: input.requestId,
          message: 'The message could not be routed',
        }),
      );
    }
  } finally {
    clearInterval(heartbeat);
  }
}

const sessionNotFound: ApiError = {
  error: { code: 'session_not_found', message: 'This agent has no such session' },
};
const invalidSession: ApiError = {
  error: { code: 'invalid_session', message: 'Session update is invalid' },
};
const sessionRunning: ApiError = {
  error: {
    code: 'session_running',
    message: 'A session that works cannot be closed; stop it first',
  },
};
const orchestrationOff: ApiError = {
  error: {
    code: 'orchestration_off',
    message: 'This agent works in one session; turn sessions on for it first',
  },
};
const sessionsFull: ApiError = {
  error: {
    code: 'sessions_full',
    message: 'This agent has as many open sessions as it may; close one first',
  },
};
const invalidRoute: ApiError = {
  error: { code: 'invalid_route', message: 'Name one of the agent\'s sessions, or "new"' },
};

async function sessionRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  path: string,
  url: URL,
  owner: boolean,
): Promise<boolean> {
  const dispatcher = options.dispatcher;
  const listMatch = path.match(/^\/v1\/bots\/([^/]+)\/sessions$/);
  const oneMatch = path.match(/^\/v1\/bots\/([^/]+)\/sessions\/([^/]+)$/);
  const archiveMatch = path.match(/^\/v1\/bots\/([^/]+)\/sessions\/([^/]+)\/archive$/);
  const routeMatch = path.match(/^\/v1\/bots\/([^/]+)\/messages\/([^/]+)\/route$/);
  const match =
    (listMatch && req.method === 'GET' ? listMatch : null) ??
    (oneMatch && req.method === 'PATCH' ? oneMatch : null) ??
    (archiveMatch && req.method === 'DELETE' ? archiveMatch : null) ??
    (routeMatch && req.method === 'POST' ? routeMatch : null);
  if (match === null || dispatcher === undefined) {
    return false;
  }
  const botId = pathId(match);
  if (!options.store.getBot(botId)) {
    writeJson(res, 404, botNotFound, options.corsOrigin);
    return true;
  }
  if (match === listMatch) {
    const query = (url.searchParams.get('q') ?? '').slice(0, sessionQueryMaxLength).trim();
    if (query.length === 0) {
      const prepare =
        owner && url.searchParams.get('prepare') === '1' && !foreignOrigin(req, options);
      writeJson(res, 200, dispatcher.list(botId, prepare), options.corsOrigin);
      return true;
    }
    const sessions = options.store
      .searchSessionArchive(botId, query, sessionSearchMax)
      .flatMap((entry) => {
        const session = options.store.getSession(entry.sessionId);
        return session === null ? [] : [publicSession(session)];
      });
    writeJson(res, 200, { sessions, choices: [] }, options.corsOrigin);
    return true;
  }
  const second = safeDecode(match[2]);
  if (match === routeMatch && !orchestrates(options, botId)) {
    writeJson(res, 409, orchestrationOff, options.corsOrigin);
    return true;
  }
  if (match === routeMatch) {
    const body = await readJson(req, options.bodyLimitBytes);
    if (!body.ok) {
      writeJson(res, body.status, body.error, options.corsOrigin);
      return true;
    }
    const parsed = parseRouteMessageRequest(body.value);
    if (!parsed.success) {
      writeJson(res, 400, invalidRoute, options.corsOrigin);
      return true;
    }
    const outcome =
      second === null ? 'not_found' : await dispatcher.pick(botId, second, parsed.data.to);
    if (outcome === 'not_found') {
      writeJson(res, 404, messageNotFound, options.corsOrigin);
    } else if (outcome === 'unknown_session') {
      writeJson(res, 404, sessionNotFound, options.corsOrigin);
    } else if (outcome === 'full') {
      writeJson(res, 409, sessionsFull, options.corsOrigin);
    } else {
      writeJson(res, 200, dispatcher.list(botId), options.corsOrigin);
    }
    return true;
  }
  const session = second === null ? null : options.store.getSession(second);
  if (session === null || session.botId !== botId || session.kind !== 'worker') {
    writeJson(res, 404, sessionNotFound, options.corsOrigin);
    return true;
  }
  if (match === archiveMatch) {
    if (!options.store.deleteSessionArchive(session.id)) {
      writeJson(res, 404, sessionNotFound, options.corsOrigin);
      return true;
    }
    res.writeHead(204, corsHeaders(options.corsOrigin));
    res.end();
    return true;
  }
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return true;
  }
  const parsed = parseUpdateSessionRequest(body.value);
  if (!parsed.success) {
    writeJson(res, 400, invalidSession, options.corsOrigin);
    return true;
  }
  if (parsed.data.state === 'open' && !orchestrates(options, botId)) {
    writeJson(res, 409, orchestrationOff, options.corsOrigin);
    return true;
  }
  if (parsed.data.title !== undefined) {
    options.store.renameSession(session.id, printable(parsed.data.title));
  }
  if (parsed.data.state === 'closed' && session.state !== 'closed') {
    if (!dispatcher.closeByOwner(botId, session.id)) {
      writeJson(res, 409, sessionRunning, options.corsOrigin);
      return true;
    }
  } else if (
    parsed.data.state === 'open' &&
    session.state === 'closed' &&
    !dispatcher.reopenByOwner(botId, session.id)
  ) {
    writeJson(res, 409, sessionsFull, options.corsOrigin);
    return true;
  }
  const after = options.store.getSession(session.id);
  writeJson(res, 200, publicSession(after ?? session), options.corsOrigin);
  return true;
}

const notSteerable: ApiError = {
  error: { code: 'not_steerable', message: 'No running turn of this agent takes a message now' },
};

async function steerMessage(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  gate: DecisionGate,
  botId: string,
  actor: Device,
): Promise<void> {
  if (!options.store.getBot(botId)) {
    writeJson(res, 404, botNotFound, options.corsOrigin);
    return;
  }
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const content = redactOwnerMessage(
    options.store,
    botId,
    isRecord(body.value) && typeof body.value.content === 'string' ? body.value.content : '',
    options.log,
  );
  const parsed = parseSendMessageRequest({ content });
  if (!parsed.success) {
    writeJson(res, 400, messageError(content), options.corsOrigin);
    return;
  }
  const replyToId =
    isRecord(body.value) && typeof body.value.replyToId === 'string' ? body.value.replyToId : null;
  if (replyToId !== null && options.store.getMessage(botId, replyToId) === null) {
    writeJson(res, 404, messageNotFound, options.corsOrigin);
    return;
  }
  const supplied =
    isRecord(body.value) && typeof body.value.requestId === 'string' ? body.value.requestId : '';
  const quick = !voiceCallId(body.value) && quickCommand.test(parsed.data.content.trim());
  if (!quick && shoppingIntent(parsed.data.content)) {
    writeJson(res, 409, notSteerable, options.corsOrigin);
    return;
  }
  const requestId = /^[\w-]{1,100}$/.test(supplied) ? supplied : options.ids();
  const sender = resolveSender(req, options, actor);
  const device = senderDevice(body.value, sender, options);
  allowComputerControl(options, botId, actor);
  const viewing = viewingOf(options, botId, body.value);
  if (
    options.dispatcher !== undefined &&
    (quick || (orchestrates(options, botId) && routable(botId, parsed.data.content))) &&
    !(
      isRecord(body.value) &&
      (body.value.screenshotPng !== undefined ||
        body.value.attachment !== undefined ||
        body.value.attachments !== undefined)
    )
  ) {
    let stored: ChatMessage | null = null;
    for await (const event of options.dispatcher.dispatch({
      botId,
      content: parsed.data.content,
      replyToId,
      screenshotId: null,
      requestId,
      explicit: null,
      voiceCallId: voiceCallId(body.value),
      sourceDeviceId: sender.id,
      device,
      viewing,
    })) {
      if (event.type === 'chat.ack') {
        stored = event.userMessage;
      }
    }
    if (stored === null) {
      writeJson(res, 409, notSteerable, options.corsOrigin);
    } else {
      // The acknowledgement precedes routing. Return the tagged row to
      // callers still displaying the session filter.
      const message = stored.spoken
        ? (options.store.getMessage(botId, stored.id) ?? stored)
        : stored;
      writeJson(res, 200, { message }, options.corsOrigin);
    }
    return;
  }
  const steerable =
    isPlainChat(parsed.data.content, botId) &&
    !(
      isRecord(body.value) &&
      (body.value.screenshotPng !== undefined ||
        body.value.attachment !== undefined ||
        body.value.attachments !== undefined)
    );
  const running = steerable ? [...(steersOf(gate).get(botId) ?? [])].reverse() : [];
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), options.steerTimeoutMs ?? 5_000);
  res.on('close', () => {
    if (!res.writableFinished) {
      stop.abort();
    }
  });
  try {
    for (const steer of running) {
      const message = await steer({
        content: parsed.data.content,
        replyToId,
        requestId,
        sourceDeviceId: sender.id,
        device,
        viewing,
        voiceCallId: voiceCallId(body.value),
        signal: stop.signal,
      });
      if (message !== null) {
        writeJson(res, 200, { message }, options.corsOrigin);
        return;
      }
    }
  } finally {
    clearTimeout(timer);
  }
  writeJson(res, 409, notSteerable, options.corsOrigin);
}

function listBotTurns(
  res: ServerResponse,
  options: GatewayHttpOptions,
  turns: BotTurns,
  botId: string,
): void {
  if (!options.store.getBot(botId)) {
    writeJson(res, 404, botNotFound, options.corsOrigin);
    return;
  }
  writeJson(res, 200, { turns: turns.list(botId) }, options.corsOrigin);
}

const turnNotFound: ApiError = {
  error: { code: 'turn_not_found', message: 'No running turn of this agent has that id' },
};

function stopBotTurn(
  res: ServerResponse,
  options: GatewayHttpOptions,
  turns: BotTurns,
  botId: string,
  turnId: string,
): void {
  if (!options.store.getBot(botId)) {
    writeJson(res, 404, botNotFound, options.corsOrigin);
    return;
  }
  if (!turns.stop(botId, turnId, ownerStoppedReason)) {
    writeJson(res, 404, turnNotFound, options.corsOrigin);
    return;
  }
  options.log?.(`turn stopped: bot=${botId} turn=${turnId}`);
  writeJson(res, 200, { turns: turns.list(botId) }, options.corsOrigin);
}

const turnDepsByServer = new WeakMap<Server, () => ChatTurnDeps>();

export function gatewayTurnDeps(server: Server): (() => ChatTurnDeps) | null {
  return turnDepsByServer.get(server) ?? null;
}

const prWatcherByServer = new WeakMap<Server, PrWatcher>();

export function gatewayPrWatcher(server: Server): PrWatcher | null {
  return prWatcherByServer.get(server) ?? null;
}

export function createGatewayServer(options: GatewayHttpOptions) {
  const limiter = createKeyedRateLimiter(options.rateLimitMax, options.rateLimitWindowMs);
  const pairingLimiter = createRateLimiter(10, 60_000);
  const browser =
    options.browser ??
    createBrowserDriver(
      options.profilesRoot ?? path.join(tmpdir(), 'fauve-profiles'),
      launchChromiumPage,
    );
  const mcp = options.mcp ?? emptyMcpBridge();
  const mcpOAuth = options.mcpOAuth ?? new McpOAuth(options.store, { log: options.log });
  const mcpAuthCards =
    options.mcpAuthCards ??
    createMcpAuthCards({
      store: options.store,
      oauth: mcpOAuth,
      ids: options.ids,
      clock: options.clock,
      ...(options.log === undefined ? {} : { log: options.log }),
    });
  const office365SignIn =
    options.office365SignIn ??
    createOffice365SignIn({
      store: options.store,
      clock: options.clock,
      ...(options.log === undefined ? {} : { log: options.log }),
    });
  const resolved: GatewayHttpOptions = {
    preferences: new CompanionPreferences(),
    ...options,
    browser,
    mcp,
    mcpOAuth,
    mcpAuthCards,
    office365SignIn,
  };
  const turns = new BotTurns();
  const gate = createDecisionGate({
    now: () => moment(resolved).getTime(),
    schedule(fn, delayMs) {
      const timer = setTimeout(fn, delayMs);
      return () => {
        clearTimeout(timer);
      };
    },
  });
  turnsByGate.set(gate, turns);
  const compactions = idleCompactions(turns, () => compactionDeps(resolved, gate));
  compactionsByGate.set(gate, compactions);
  const processProbe =
    options.backgroundJobs === false ? hostProbe() : (options.backgroundJobs?.probe ?? hostProbe());
  const jobs =
    options.backgroundJobs === false
      ? null
      : new BackgroundJobs(
          {
            busy: (botId) => turns.has(botId),
            onIdle: (listener) =>
              turns.onWorking((botId, working) => {
                if (!working) {
                  listener(botId);
                }
              }),
            wake: (botId, wake) => runWake(chatDeps(resolved, gate, browser, mcp), botId, wake),
          },
          {
            ...options.backgroundJobs,
            probe: processProbe,
            log: options.backgroundJobs?.log ?? resolved.log,
          },
        );
  if (jobs !== null) {
    jobsByGate.set(gate, jobs);
  }
  const queue = new GolemQueue(turns, resolved.log, resolved.routineLimit);
  queueByGate.set(gate, queue);
  const prWatch = options.prWatch;
  const reviewCards = boardMergeCheck(
    resolved.store,
    prWatch?.config.repo ?? '',
    resolved.clock,
    (id) => {
      runReady(chatDeps(resolved, gate, browser, mcp), id);
    },
    options.boardPoll?.sourceFor,
    (id) => resolved.codeSessions?.cleanMergedCard(id, resolved.log),
  );
  const watcher =
    prWatch === undefined
      ? null
      : new PrWatcher({
          repo: prWatch.config.repo,
          source: prWatch.source ?? ghPrSource(prWatch.config.repo),
          reviewCards: (known) => reviewCards(known, prWatch.source),
          stateFile: prWatch.stateFile,
          shipper: prWatch.config.shipper,
          dev: prWatch.config.dev,
          allOpen: prWatch.config.allOpen,
          ...(prWatch.config.worktreeDir === null
            ? {}
            : {
                worktrees: {
                  dir: prWatch.config.worktreeDir,
                  repoDir: prWatch.config.repoDir,
                },
              }),
          ...(resolved.log === undefined ? {} : { log: resolved.log }),
          deliver: (event, started) => {
            const bot = findReachableBot(resolved.store, event.golem);
            if (typeof bot === 'string') {
              return false;
            }
            const label = prEventLabel(event);
            queue.enqueue(bot.id, {
              kind: 'watch',
              key: `watch:${event.key}`,
              label,
              run: async () => {
                started();
                await runNoteTurn(chatDeps(resolved, gate, browser, mcp), bot.id, {
                  content: prEventPrompt(event, prWatch.config.repo),
                  kind: 'other',
                  label,
                  routine: null,
                  what: 'PR watcher',
                });
              },
            });
            return true;
          },
        });
  const tmux =
    options.tmux === false
      ? null
      : new TmuxSessions({
          alive: async (pids) => (await processProbe.alive(pids)).running,
          ...options.tmux,
          turnId: (botId, signal) => turns.idFor(botId, signal),
          log: options.tmux?.log ?? resolved.log,
        });
  if (tmux !== null) {
    tmuxByGate.set(gate, tmux);
  }
  const cloudOptions = options.cloudSessions;
  const cloud =
    cloudOptions === undefined || tmux === null
      ? null
      : new CloudSessions({
          tmux,
          golemAt: (folder) => golemOfFolder(resolved, folder),
          repoAt: gitRepoOf,
          prLookup: ghCloudPrLookup(),
          defaultRepo: prWatch?.config.repo ?? null,
          log: resolved.log,
          ...cloudOptions,
        });
  const activity = new ActivityHub({
    turns,
    provider: (id) => {
      const bot = resolved.store.getBot(id);
      const agent = bot?.agent ?? serverSettings(resolved).defaultAgent ?? resolved.provider.id;
      return bot?.templateId === 'coder' ? 'Coordinator · ' + agent : agent;
    },
    jobs,
    queue,
    watcher,
    tmux,
    cloud,
    busy: (botId) => turns.has(botId),
    golemOf: (ref) => {
      const bot = findReachableBot(resolved.store, ref);
      return typeof bot === 'string' ? null : bot.id;
    },
    golemName: (botId) => resolved.store.getBot(botId)?.name ?? null,
    prGolem: prWatch?.config.dev ?? null,
    ...(options.activityTickMs === undefined ? {} : { tickMs: options.activityTickMs }),
  });
  activityByGate.set(gate, activity);
  const dispatcher =
    options.dispatcher ??
    new SessionDispatcher({
      store: resolved.store,
      turns,
      cancelled: (message) => removeMessageFiles(resolved, message),
      deps: () => chatDeps(served, gate, browser, mcp),
      prepareRouter: (bot) => prepareRouter(routerDeps(resolved), bot),
      route: (bot, input) => askRouter(routerDeps(resolved), bot, input),
      merge: (bot, session, notes) => mergeNotes(routerDeps(resolved), bot, session, notes),
      forgetWarm: (key) => resolved.agents?.forget?.(key),
      attention: (botId) => resolved.store.touchSessions(botId),
      orchestrates: (botId) => orchestrates(served, botId),
      ...(options.steerTimeoutMs === undefined ? {} : { steerTimeoutMs: options.steerTimeoutMs }),
      ...(options.sessionsRunningMax === undefined
        ? {}
        : { maxRunning: options.sessionsRunningMax }),
      ...(resolved.log === undefined ? {} : { log: resolved.log }),
    });
  const served: GatewayHttpOptions = { ...resolved, dispatcher };
  const reactionTurnMs = options.reactionTurnMs ?? reactionTurnDelayMs;
  if (reactionTurnMs > 0) {
    const reactionTurns = new ReactionTurns({
      turns,
      delayMs: reactionTurnMs,
      changed: (botId, messageId) => resolved.store.reactionsUnseen(botId, messageId),
      run: async (botId) =>
        orchestrates(served, botId)
          ? 'none'
          : runReactionTurn(chatDeps(resolved, gate, browser, mcp), botId),
    });
    reactionTurnsByGate.set(gate, reactionTurns);
  }
  const calls = liveCalls(options.store, options.clock, options.ids);
  const server = createServer((req, res) => {
    const started = Date.now();
    res.on('finish', () => {
      let route: string;
      try {
        route = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      } catch {
        route = '/';
      }
      process.stdout.write(
        `${formatGatewayRequest({
          method: req.method,
          path: route,
          status: res.statusCode,
          peer: req.socket?.remoteAddress,
          durationMs: Date.now() - started,
        })}\n`,
      );
    });
    const request = handle(req, res, served, limiter, pairingLimiter, gate, turns, calls);
    // An idle computer keeps a long poll open to receive commands.
    if (!/^\/v1\/computers\/[^/?]+\/poll(?:\?|$)/.test(req.url ?? '')) {
      options.updateActivity?.track(request);
    }
    request.catch(() => {
      if (!res.headersSent) {
        writeJson(res, 500, internalError, resolved.corsOrigin);
      }
    });
  });
  resolved.liveDesktop?.attach(server, (req) => !foreignOrigin(req, resolved));
  const closeServer = server.close.bind(server);
  server.close = ((callback?: (error?: Error) => void) => {
    resolved.liveDesktop?.close();
    const result = closeServer(callback);
    server.closeIdleConnections();
    return result;
  }) as Server['close'];
  turnDepsByServer.set(server, () => chatDeps(resolved, gate, browser, mcp));
  const workItems = workItemQueue(
    resolved.store,
    azureBoard(),
    assessWorkItem(chatDeps(resolved, gate, browser, mcp)),
    (note) => ownerNotify(resolved, gate, browser, mcp)?.(note),
    resolved.clock,
  );
  const workItemStates = workItemStateQueue(
    resolved.store,
    azureWorkItemStates(),
    async (card) =>
      (await checkCardPulls(card.pullRequests ?? [], prWatch, undefined, card.checkedOut)) ===
      'merged',
  );
  let ticking = false;
  let checkingAgenda = false;
  let checkingCards = false;
  options.updateActivity?.observe(() => {
    const backup = resolved.backups?.state();
    return Boolean(
      ticking ||
      checkingCards ||
      backup?.running ||
      backup?.restoring ||
      turns.working().length ||
      jobs?.hasWork() ||
      queue.snapshot().length ||
      dispatcher.hasWork() ||
      reactionTurnsByGate.get(gate)?.hasWork() ||
      watcher?.hasWork() ||
      workItems.hasWork() ||
      workItemStates.hasWork() ||
      hasRunningCards() ||
      hasRunningChannels() ||
      resolved.codeSessions?.hasWork() ||
      calls.hasWork() ||
      resolved.liveDesktop?.hasWork(),
    );
  });
  if (watcher !== null) {
    prWatcherByServer.set(server, watcher);
  }
  let approvalSweepTimer: ReturnType<typeof setTimeout> | null = null;
  let serverClosed = false;
  const armApprovalSweep = (): void => {
    if (approvalSweepTimer !== null) {
      clearTimeout(approvalSweepTimer);
      approvalSweepTimer = null;
    }
    if (serverClosed) {
      return;
    }
    const pending = resolved.store.listApprovals({ status: 'pending' });
    if (pending.length === 0) {
      return;
    }
    let earliest = Number.POSITIVE_INFINITY;
    for (const item of pending) {
      const at = Date.parse(item.expiresAt);
      if (Number.isFinite(at) && at < earliest) {
        earliest = at;
      }
    }
    if (!Number.isFinite(earliest)) {
      return;
    }
    const delay = Math.min(Math.max(0, earliest - moment(resolved).getTime()), 2_147_483_647);
    approvalSweepTimer = setTimeout(() => {
      approvalSweepTimer = null;
      if (serverClosed) {
        return;
      }
      try {
        sweep(resolved, gate);
      } finally {
        armApprovalSweep();
      }
    }, delay);
    approvalSweepTimer.unref();
  };
  const leaveApprovalSweep = resolved.store.onApprovalChange((approval) => {
    if (approval.status === 'pending') {
      armApprovalSweep();
    }
  });
  server.on('close', () => {
    serverClosed = true;
    leaveApprovalSweep();
    if (approvalSweepTimer !== null) {
      clearTimeout(approvalSweepTimer);
      approvalSweepTimer = null;
    }
    compactions.close();
    workItems.close();
    workItemStates.close();
    calls.close();
    reactionTurnsByGate.get(gate)?.close();
    void browser.close();
    resolved.logins?.close();
    cancelChecks();
    jobs?.close();
    activity.close();
    cloud?.close();
    tmux?.close();
    watcher?.stop();
    queue.close();
  });
  server.once('listening', () => {
    sweep(resolved, gate);
    armApprovalSweep();
    const closedRuns = resolved.store.failUnfinishedRoutineRuns(
      'The gateway stopped during this run',
      (options.now?.() ?? new Date()).toISOString(),
    );
    if (closedRuns > 0) {
      resolved.log?.(`routines: ${closedRuns} run(s) left open by a stop marked failed`);
    }
    const closedChannels = resolved.store.failInterruptedChannelTurns(
      (options.now?.() ?? new Date()).toISOString(),
    );
    if (closedChannels > 0) {
      resolved.log?.(`channels: ${closedChannels} turn(s) left open by a stop marked failed`);
    }
    const closedCards = resolved.store.failInterruptedRuns(
      (options.now?.() ?? new Date()).toISOString(),
    );
    if (closedCards > 0) {
      resolved.log?.(`boards: ${closedCards} card run(s) left open by a stop marked failed`);
    }
    try {
      const pruned = resolved.store.pruneUsage(options.now?.() ?? new Date());
      if (pruned > 0) {
        resolved.log?.(`usage: ${pruned} record(s) past the retention pruned`);
      }
    } catch {
      // A failed prune must never stop the gateway; the next record tries again.
    }
    const waitingCards = resumeWaitingCards(chatDeps(resolved, gate, browser, mcp));
    if (waitingCards > 0) {
      resolved.log?.(`boards: ${waitingCards} card(s) waiting on their golem's work, checked soon`);
    }
    void learnCheckoutRepos(resolved.store).catch(() => undefined);
    void resumeUnfinishedTurns(
      chatDeps(resolved, gate, browser, mcp),
      options.now?.() ?? new Date(),
      (botId, stop, info) => turns.join(botId, stop, info),
      undefined,
      (botId, messageId) => dispatcher.owns(botId, messageId),
    ).catch(() => undefined);
    void dispatcher.resume(options.now?.() ?? new Date()).catch(() => undefined);
    watcher?.start(prWatch?.config.everyMs);
    const pollMs = options.boardPoll?.everyMs ?? prWatchEveryMs;
    if (!watcher && pollMs > 0) {
      const poll = () => {
        if (checkingCards || serverClosed) return;
        checkingCards = true;
        void reviewCards()
          .catch(() => resolved.log?.('boards: PR check failed'))
          .finally(() => {
            checkingCards = false;
          });
      };
      poll();
      const timer = setInterval(poll, pollMs);
      timer.unref();
      server.once('close', () => clearInterval(timer));
    }
    const pruneMs = options.sessionPruneMs ?? 5 * 60_000;
    if (pruneMs > 0) {
      const pruning = setInterval(() => {
        try {
          dispatcher.prune();
        } catch {
          // A failed check must never reach the process; the next one tries again.
        }
      }, pruneMs);
      pruning.unref();
      server.on('close', () => {
        clearInterval(pruning);
      });
    }
    const schedulerMs = options.schedulerMs ?? 0;
    if (schedulerMs > 0) {
      const timer = setInterval(() => {
        if (!serverSettings(resolved).scheduler) return;
        const deps = chatDeps(resolved, gate, browser, mcp);
        const now = new Date();
        if (resolved.notify) {
          try {
            for (const botId of resolved.store.followUps.due(now)) {
              resolved.notify({
                botId,
                title: 'Personal follow-ups',
                body: 'A follow-up is due. Open your companion to review it.',
                event: { kind: 'attention' },
              });
            }
          } catch {
            resolved.log?.('Follow-up check failed');
          }
        }
        if (!checkingAgenda) {
          checkingAgenda = true;
          void runAgenda(deps, now, resolved.calendarBridge, resolved.notify)
            .catch(() => resolved.log?.('Agenda: scheduler check failed'))
            .finally(() => {
              checkingAgenda = false;
            });
        }
        if (ticking) return;
        ticking = true;
        void runDueRoutines(deps, now)
          .catch(() => undefined)
          .finally(() => {
            ticking = false;
          });
      }, schedulerMs);
      timer.unref();
      server.on('close', () => {
        clearInterval(timer);
      });
    }
  });
  return server;
}

function medicAdmin(options: GatewayHttpOptions): ChatTurnDeps['admin'] {
  return {
    store: options.store,
    root: attachmentsRoot(options),
    now: () => moment(options),
    newId: options.ids,
    settings: () => serverSettings(options),
    dispatcher: options.dispatcher,
    orchestrates: (botId) => orchestrates(options, botId),
  };
}

function channelDeleter(options: GatewayHttpOptions): ChatTurnDeps['deleteChannel'] {
  return (id) =>
    deleteChannel(options.store, id, (file) =>
      removeAttachment(attachmentsRoot(options), file.id, file.token),
    );
}

function botDeleter(options: GatewayHttpOptions, gate: DecisionGate): ChatTurnDeps['deleteBot'] {
  return async (botId) => {
    const turns = turnsByGate.get(gate) ?? new BotTurns();
    const failure = await deleteBot(options, gate, turns, botId);
    return failure?.error.message ?? null;
  };
}

function botPatcher(options: GatewayHttpOptions, gate: DecisionGate): ChatTurnDeps['patchBot'] {
  return async (botId, patch) => {
    const turns = turnsByGate.get(gate) ?? new BotTurns();
    const outcome = await applyBotUpdate(options, gate, turns, botId, patch);
    return 'error' in outcome.body ? outcome.body.error.message : null;
  };
}

/** With a companion, news from the crew reaches the owner through it (ADR 0332). */
function ownerNotify(
  options: GatewayHttpOptions,
  gate: DecisionGate,
  browser: BrowserDriver,
  mcp: McpBridge,
): Notify | undefined {
  if (companionOf(options.store) === null) {
    return options.notify;
  }
  const push = options.notify ?? (() => undefined);
  return throughCompanion(options.store, push, (companion, note, from) => {
    const label = `News from ${oneLine(from)}`;
    const queued = queueByGate.get(gate)?.enqueue(companion.id, {
      kind: 'watch',
      label,
      run: async () => {
        if (companionOf(options.store)?.id !== companion.id) {
          push(note);
          return;
        }
        const told = await runNoteTurn(chatDeps(options, gate, browser, mcp), companion.id, {
          content: newsPrompt(from, note),
          kind: 'resume',
          label,
          routine: null,
          what: 'news',
          news: { target: note.target },
        }).catch((error: unknown) => {
          options.log?.(`news for bot=${companion.id}: ${printable(String(error))}`);
          return false;
        });
        if (!told) {
          push(note);
        }
      },
    });
    if (queued === undefined || queued < 0) {
      push(note);
    }
  });
}

function routerDeps(options: GatewayHttpOptions): Parameters<typeof askRouter>[0] {
  const settings = serverSettings(options);
  return {
    store: options.store,
    provider: options.provider,
    agents: options.agents,
    ids: options.ids,
    clock: options.clock,
    log: options.log,
    defaultAgent: settings.defaultAgent,
    defaultModel: settings.defaultModel,
    defaultEffort: settings.defaultEffort,
    catalogs: options.models,
    routerModel: settings.orchestratorModel,
    routerTimeoutMs: options.routerTimeoutMs,
  };
}

function chatDeps(
  options: GatewayHttpOptions,
  gate: DecisionGate,
  browser: BrowserDriver,
  mcp: McpBridge,
): ChatTurnDeps {
  return {
    store: options.store,
    provider: options.provider,
    agents: options.agents,
    log: options.log,
    ids: options.ids,
    clock: options.clock,
    now: options.now,
    gate,
    sandboxRoot: options.sandboxRoot ?? path.join(tmpdir(), 'fauve-unconfigured-sandbox'),
    workspaceRoot: options.workspaceRoot,
    medicReport: options.medicReport,
    acpRoot: options.acpRoot,
    sharedRoot: options.sharedRoot,
    attachmentsRoot: attachmentsRoot(options),
    readScreenshot: screenshotReader(options),
    browser,
    mcp,
    mcpOAuth: options.mcpOAuth,
    mcpAuthCards: options.mcpAuthCards,
    browserMcp: options.browserMcp,
    botsMcp: options.botsMcp,
    codeSessions: options.codeSessions,
    boardMcp: options.boardMcp,
    companionMcp: options.companionMcp,
    companionApp: companionAppFor(options, gate),
    stage: options.stage,
    pluginsMcp: options.pluginsMcp,
    computerMcp: options.computerMcp,
    computerControls: options.computerControls,
    tabMcp: options.tabMcp,
    uiMcp: options.uiMcp,
    patchBot: botPatcher(options, gate),
    deleteBot: botDeleter(options, gate),
    admin: medicAdmin(options),
    deleteChannel: channelDeleter(options),
    approvalTimeoutMs: serverSettings(options).approvalTimeoutMs,
    handOffTimeoutMs: options.maxTurnMs,
    cardCheckMs: options.cardCheckMs,
    cardWaitMaxMs: options.cardWaitMaxMs,
    autonomous: () => serverSettings(options).autonomous,
    defaultAgent: serverSettings(options).defaultAgent,
    defaultModel: serverSettings(options).defaultModel,
    routineModel: serverSettings(options).routineModel,
    defaultEffort: serverSettings(options).defaultEffort,
    providerFallbacks: serverFallbackList(options),
    signsIn: (agent) => options.logins?.supports(agent) === true,
    catalogs: options.models,
    notify: ownerNotify(options, gate, browser, mcp),
    turnStatus: (target, stop, status) => turnsByGate.get(gate)?.setStatus(target, stop, status),
    trackTurn: (botId, stop, info) => {
      const turns = turnsByGate.get(gate);
      return turns === undefined ? () => undefined : turns.join(botId, stop, info);
    },
    compactLater: compactionsByGate.get(gate)?.schedule,
    jobs: jobsByGate.get(gate),
    tmux: tmuxByGate.get(gate),
    queue: queueByGate.get(gate),
  };
}

function compactionDeps(options: GatewayHttpOptions, gate: DecisionGate): ChatTurnDeps {
  const settings = serverSettings(options);
  return {
    store: options.store,
    provider: options.provider,
    agents: options.agents,
    log: options.log,
    ids: options.ids,
    clock: options.clock,
    defaultAgent: settings.defaultAgent,
    defaultModel: settings.defaultModel,
    defaultEffort: settings.defaultEffort,
    catalogs: options.models,
    trackTurn: (botId, stop, info) => {
      const turns = turnsByGate.get(gate);
      return turns === undefined ? () => undefined : turns.join(botId, stop, info);
    },
  };
}

function mayConfigure(options: GatewayHttpOptions, actor: Device): boolean {
  const access = options.store.memberAccess(actor.id);
  return access !== null && (access.owner || access.permissions.has('golems.configure'));
}

async function routineRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  gate: DecisionGate,
  route: string,
): Promise<boolean> {
  const hookMatch = route.match(/^\/v1\/hooks\/([^/]+)$/);
  if (hookMatch && req.method === 'POST') {
    await postHook(req, res, options, gate, pathId(hookMatch));
    return true;
  }
  const hookRunMatch = route.match(/^\/v1\/hooks\/([^/]+)\/runs\/([^/]+)$/);
  if (hookRunMatch && req.method === 'GET') {
    const routineId = safeDecode(hookRunMatch[1]);
    const runId = safeDecode(hookRunMatch[2]);
    const routine = routineId === null ? null : options.store.getRoutine(routineId);
    const run =
      routine === null || routine.kind !== 'webhook' || runId === null
        ? null
        : options.store.getRoutineRun(routine.id, runId);
    if (run === null) {
      writeJson(res, 404, hookRunNotFound, options.corsOrigin);
    } else {
      writeJson(res, 200, run, options.corsOrigin);
    }
    return true;
  }
  const automation = route.match(/^\/v1\/bots\/([^/]+)\/autonomy$/);
  if (automation && (req.method === 'GET' || req.method === 'PATCH')) {
    const botId = pathId(automation);
    const store = options.store;
    if (!store.getBot(botId)) {
      writeJson(res, 404, botNotFound, options.corsOrigin);
      return true;
    }
    const skills = store
      .listEnabledSkills(botId)
      .filter(canDeferSkill)
      .map((skill) => skill.name);
    if (req.method === 'PATCH') {
      const body = await readJson(req, options.bodyLimitBytes);
      if (!body.ok) {
        writeJson(res, body.status, body.error, options.corsOrigin);
        return true;
      }
      const parsed = autonomyEdit.safeParse(body.value);
      if (
        !parsed.success ||
        (parsed.data.kind === 'golem' &&
          parsed.data.policy.deferredSkills.some((name) => !skills.includes(name)))
      ) {
        writeJson(res, 400, invalidRoutine, options.corsOrigin);
        return true;
      }
      if (!store.autonomy.edit(botId, parsed.data)) {
        writeJson(
          res,
          409,
          { error: { code: 'stale_run', message: 'Refresh routines before trying again.' } },
          options.corsOrigin,
        );
        return true;
      }
    }
    writeJson(res, 200, store.autonomy.view(botId, moment(options), skills), options.corsOrigin);
    return true;
  }
  const routinesMatch = route.match(/^\/v1\/bots\/([^/]+)\/routines$/);
  const routineMatch = route.match(/^\/v1\/bots\/([^/]+)\/routines\/([^/]+)$/);
  if (routinesMatch && req.method === 'GET') {
    const botId = pathId(routinesMatch);
    const routines = options.store.listRoutines(botId);
    if (routines === null) {
      writeJson(res, 404, botNotFound, options.corsOrigin);
      return true;
    }
    writeJson(
      res,
      200,
      {
        routines: routines.map((routine) => ({
          ...routine,
          runs: options.store.listRoutineRuns(routine.id),
        })),
      },
      options.corsOrigin,
    );
    return true;
  }
  if (routinesMatch && req.method === 'POST') {
    await createRoutine(req, res, options, pathId(routinesMatch));
    return true;
  }
  if (routineMatch && req.method === 'PATCH') {
    await updateRoutine(
      req,
      res,
      options,
      pathId(routineMatch),
      decodeURIComponent(routineMatch[2] ?? ''),
    );
    return true;
  }
  const secretMatch = route.match(/^\/v1\/bots\/([^/]+)\/routines\/([^/]+)\/secret$/);
  if (secretMatch && req.method === 'POST') {
    await rotateHookSecret(req, res, options, pathId(secretMatch), safeDecode(secretMatch[2]));
    return true;
  }
  if (routineMatch && req.method === 'DELETE') {
    const botId = pathId(routineMatch);
    const routineId = decodeURIComponent(routineMatch[2] ?? '');
    const current = options.store.getRoutine(routineId);
    if (!options.store.getBot(botId) || current === null || current.botId !== botId) {
      writeJson(res, 404, notFound, options.corsOrigin);
      return true;
    }
    options.store.deleteRoutine(routineId);
    res.writeHead(204, corsHeaders(options.corsOrigin));
    res.end();
    return true;
  }
  return false;
}

async function createRoutine(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  botId: string,
): Promise<void> {
  if (!options.store.getBot(botId)) {
    writeJson(res, 404, botNotFound, options.corsOrigin);
    return;
  }
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const parsed = parseCreateRoutineRequest(body.value);
  if (!parsed.success) {
    writeJson(res, 400, invalidRoutine, options.corsOrigin);
    return;
  }
  const now = moment(options);
  const schedule = parsed.data.kind === 'cron' ? (parsed.data.schedule ?? '') : null;
  let nextRunAt: string | null = null;
  if (parsed.data.kind === 'cron') {
    if (!isCronExpression(schedule ?? '')) {
      writeJson(res, 400, invalidSchedule, options.corsOrigin);
      return;
    }
    const next = nextCron(schedule ?? '', now);
    if (next === null) {
      writeJson(res, 400, scheduleNeverRuns, options.corsOrigin);
      return;
    }
    nextRunAt = next.toISOString();
  }
  if (parsed.data.kind !== 'webhook' && parsed.data.secret !== undefined) {
    writeJson(res, 400, invalidRoutine, options.corsOrigin);
    return;
  }
  const secret =
    parsed.data.kind === 'webhook' ? (parsed.data.secret ?? generateHookSecret()) : undefined;
  const routine = options.store.insertRoutine(
    {
      id: options.ids(),
      botId,
      name: parsed.data.name,
      kind: parsed.data.kind,
      schedule,
      prompt: parsed.data.prompt,
      quiet: parsed.data.quiet ?? true,
      createdAt: now.toISOString(),
      nextRunAt,
    },
    secret,
  );
  const created: CreatedRoutine = { ...routine, ...(secret !== undefined ? { secret } : {}) };
  writeJson(res, 201, created, options.corsOrigin);
}

async function rotateHookSecret(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  botId: string,
  routineId: string | null,
): Promise<void> {
  const routine = routineId === null ? null : options.store.getRoutine(routineId);
  if (
    routine === null ||
    routine.botId !== botId ||
    routine.kind !== 'webhook' ||
    !options.store.getBot(botId)
  ) {
    writeJson(res, 404, notFound, options.corsOrigin);
    return;
  }
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const parsed = parseRotateHookSecretRequest(body.value ?? {});
  if (!parsed.success) {
    writeJson(res, 400, invalidRoutine, options.corsOrigin);
    return;
  }
  const secret = parsed.data.secret ?? generateHookSecret();
  if (!options.store.setHookSecret(routine.id, secret, moment(options).toISOString())) {
    writeJson(res, 404, notFound, options.corsOrigin);
    return;
  }
  options.log?.(`hook ${routine.id}: secret renewed`);
  const issued: HookSecretIssued = { secret };
  writeJson(res, 200, issued, options.corsOrigin);
}

async function updateRoutine(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  botId: string,
  routineId: string,
): Promise<void> {
  const owned = (): Routine | null => {
    const routine = options.store.getRoutine(routineId);
    return options.store.getBot(botId) && routine !== null && routine.botId === botId
      ? routine
      : null;
  };
  if (owned() === null) {
    writeJson(res, 404, notFound, options.corsOrigin);
    return;
  }
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const current = owned();
  if (current === null) {
    writeJson(res, 404, notFound, options.corsOrigin);
    return;
  }
  const parsed = parseUpdateRoutineRequest(body.value);
  if (!parsed.success || (current.kind === 'webhook' && parsed.data.schedule !== undefined)) {
    writeJson(res, 400, invalidRoutine, options.corsOrigin);
    return;
  }
  let schedule = current.schedule;
  let nextRunAt: string | undefined;
  if (parsed.data.schedule !== undefined && parsed.data.schedule !== current.schedule) {
    if (!isCronExpression(parsed.data.schedule)) {
      writeJson(res, 400, invalidSchedule, options.corsOrigin);
      return;
    }
    const next = nextCron(parsed.data.schedule, moment(options));
    if (next === null) {
      writeJson(res, 400, scheduleNeverRuns, options.corsOrigin);
      return;
    }
    schedule = parsed.data.schedule;
    nextRunAt = next.toISOString();
  }
  const edit = {
    name: parsed.data.name ?? current.name,
    schedule,
    prompt: parsed.data.prompt ?? current.prompt,
    quiet: parsed.data.quiet ?? current.quiet,
    ...(nextRunAt !== undefined ? { nextRunAt } : {}),
  };
  if (!managedEdit(options.store, current, edit, moment(options))) {
    writeJson(res, 400, invalidRoutine, options.corsOrigin);
    return;
  }
  const routine = options.store.updateRoutine(routineId, edit);
  if (routine === null) {
    writeJson(res, 404, notFound, options.corsOrigin);
    return;
  }
  writeJson(res, 200, routine, options.corsOrigin);
}

async function postHook(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  gate: DecisionGate,
  routineId: string,
): Promise<void> {
  const routine = options.store.getRoutine(routineId);
  if (routine === null || routine.kind !== 'webhook') {
    writeJson(res, 404, hookNotFound, options.corsOrigin);
    return;
  }
  const raw = await readRawBody(req, options.bodyLimitBytes);
  if (!raw.ok) {
    writeJson(res, raw.status, raw.error, options.corsOrigin);
    return;
  }
  if (routine.signed === true) {
    const secret = options.store.hookSecret(routine.id);
    const check =
      secret === null
        ? ({ ok: false, reason: 'missing' } as const)
        : verifyHookSignature({
            secret,
            headers: req.headers,
            body: raw.value,
            nowMs: moment(options).getTime(),
            routineId: routine.id,
            deliveries: hookDeliveries(gate),
          });
    if (!check.ok) {
      options.log?.(`hook ${routine.id}: request refused, signature ${check.reason}`);
      writeJson(res, 401, hookSignatureInvalid, options.corsOrigin);
      return;
    }
  }
  const body = parseJsonBody(raw.value);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const text = hookAddition(body.value);
  if (text === null) {
    writeJson(res, 400, hookInvalid, options.corsOrigin);
    return;
  }
  if (routineContent(routine.prompt, text).length > messageMaxLength) {
    writeJson(res, 413, hookTooLong, options.corsOrigin);
    return;
  }
  const browser = options.browser;
  const mcp = options.mcp;
  if (browser === undefined || mcp === undefined) {
    writeJson(res, 500, internalError, options.corsOrigin);
    return;
  }
  const deps = chatDeps(options, gate, browser, mcp);
  const runId = deps.ids();
  const accepted: HookAccepted = { ok: true, accepted: true, runId };
  writeJson(res, 202, accepted, options.corsOrigin);
  void runRoutine(deps, routine, { source: 'webhook', text }, runId).catch((error: unknown) => {
    const reason = error instanceof Error ? error.message : 'unknown error';
    options.log?.(`hook ${routine.id}: run failed: ${reason}`);
  });
}

const hookRunNotFound: ApiError = {
  error: { code: 'hook_run_not_found', message: 'Webhook run not found' },
};

const hookSignatureInvalid: ApiError = {
  error: { code: 'hook_signature_invalid', message: 'Webhook signature is missing or wrong' },
};

const secretManaged: ApiError = {
  error: { code: 'secret_managed', message: "A webhook's secret changes from its routine" },
};

const hookTooLong: ApiError = {
  error: { code: 'hook_too_long', message: 'Prompt and event are too long for one message' },
};

const hookInvalid: ApiError = {
  error: { code: 'hook_invalid', message: 'Event must be JSON the gateway can read' },
};

const invalidEdit: ApiError = { error: { code: 'invalid_edit', message: 'Edit is invalid' } };
const invalidPath: ApiError = { error: { code: 'invalid_path', message: 'Path is invalid' } };
const memoryChanged: ApiError = {
  error: { code: 'memory_changed', message: 'Memory changed since it was opened' },
};
const fileNotFound: ApiError = { error: { code: 'file_not_found', message: 'File not found' } };
const skillNotFound: ApiError = { error: { code: 'skill_not_found', message: 'Skill not found' } };

const mcpServerNotFound: ApiError = {
  error: { code: 'mcp_server_not_found', message: 'MCP server not found' },
};
const mcpServerLimit: ApiError = {
  error: { code: 'mcp_server_limit', message: 'This agent has the most MCP servers it can have' },
};
const secretsOwnerOnly: ApiError = {
  error: { code: 'secrets_owner_only', message: 'Only the owner can use a secret in a header' },
};
const secretNotFound: ApiError = {
  error: { code: 'secret_not_found', message: 'Secret not found' },
};
const secretRefusals = {
  needs_value: {
    status: 400,
    error: { code: 'secret_needs_value', message: 'A new secret needs a value' },
  },
  unknown_golem: { status: 404, error: { code: 'bot_not_found', message: 'Agent not found' } },
  limit: {
    status: 409,
    error: { code: 'secret_limit', message: 'The vault holds the most secrets it can' },
  },
} as const satisfies Record<string, { status: number; error: ApiError['error'] }>;

const secretShared: ApiError = {
  error: {
    code: 'secret_shared',
    message:
      'A secret of this name exists and is not granted to this agent; change it in Settings › Secrets',
  },
};

const secretInHeader: ApiError = {
  error: {
    code: 'secret_in_header',
    message: 'An MCP server signs in with this secret; change it in Settings › Secrets',
  },
};
const secretUnknownComputer: ApiError = {
  error: {
    code: 'secret_unknown_computer',
    message: 'No computer of this id runs Fauve; use an id from computer_list',
  },
};
const secretNeedsHost: ApiError = {
  error: {
    code: 'secret_needs_host',
    message: 'Name the site this secret is for: give the input a host, or open the page first',
  },
};

async function golemSecretRoute(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  route: string,
): Promise<boolean> {
  const match = route.match(/^\/v1\/bots\/([^/]+)\/secrets\/([^/]+)$/);
  if (match === null || req.method !== 'PUT') {
    return false;
  }
  const botId = safeDecode(match[1]);
  if (botId === null || !options.store.getBot(botId)) {
    writeJson(res, 404, botNotFound, options.corsOrigin);
    return true;
  }
  const name = safeDecode(match[2]);
  if (name === null || !isUiSecretName(name)) {
    writeJson(res, 400, invalidEdit, options.corsOrigin);
    return true;
  }
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return true;
  }
  const parsed = parseGolemSecretRequest(body.value);
  if (!parsed.success) {
    writeJson(res, 400, invalidEdit, options.corsOrigin);
    return true;
  }
  const existing = options.store.listSecrets().find((secret) => secret.name === name);
  if (namedInMcpConfig(options, name)) {
    writeJson(res, 409, secretInHeader, options.corsOrigin);
    return true;
  }
  const ownFormSecret =
    existing !== undefined &&
    existing.origin === 'form' &&
    !existing.allGolems &&
    existing.botIds.length === 1 &&
    existing.botIds[0] === botId;
  const grantedShared =
    existing !== undefined &&
    !ownFormSecret &&
    existing.routineId === undefined &&
    options.store.secretValuesFor(botId).has(name);
  if (existing !== undefined && !ownFormSecret && !grantedShared) {
    writeJson(res, 409, secretShared, options.corsOrigin);
    return true;
  }
  const computer = parsed.data.computer === undefined ? null : secretComputer(parsed.data.computer);
  if (
    parsed.data.computer !== undefined &&
    (computer === null ||
      options.computers === undefined ||
      options.computers.deviceOf(computer) === null)
  ) {
    writeJson(res, 400, secretUnknownComputer, options.corsOrigin);
    return true;
  }
  const asked =
    computer !== null
      ? []
      : parsed.data.hosts !== undefined
        ? secretHosts(parsed.data.hosts)
        : openPageHosts(options, botId);
  if (asked === null) {
    writeJson(res, 400, secretNeedsHost, options.corsOrigin);
    return true;
  }
  const merging = grantedShared && existing.origin === 'form';
  const binding = {
    hosts: merging ? mergedSecretHosts(existing.hosts ?? [], asked) : asked,
    computers: merging
      ? computer === null
        ? (existing.computers ?? [])
        : mergedSecretComputers(existing.computers ?? [], [computer])
      : computer === null
        ? []
        : [computer],
  };
  const saved = options.store.saveGolemSecret(
    botId,
    name,
    parsed.data.value,
    binding,
    moment(options).toISOString(),
    grantedShared,
  );
  if (!saved.ok) {
    const refusal = secretRefusals[saved.reason];
    writeJson(res, refusal.status, { error: refusal.error }, options.corsOrigin);
    return true;
  }
  writeJson(res, saved.created ? 201 : 200, saved.secret, options.corsOrigin);
  return true;
}

function namedInMcpConfig(options: GatewayHttpOptions, name: string): boolean {
  const scopes = [sharedMcpScope, ...options.store.listBots().map((bot) => bot.id)];
  return scopes.some((scope) =>
    options.store
      .listMcpServers(scope)
      .some((server) =>
        ('command' in server ? server.env : server.headers)?.some((field) =>
          secretRefs(field.value).includes(name),
        ),
      ),
  );
}

function openPageHosts(options: GatewayHttpOptions, botId: string): string[] | null {
  const url = options.browser?.currentUrl(botId) ?? null;
  if (url === null) {
    return null;
  }
  try {
    const host = secretHost(new URL(url).hostname);
    return host === null ? null : [host];
  } catch {
    return null;
  }
}

async function secretRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  route: string,
): Promise<boolean> {
  if (await golemSecretRoute(req, res, options, route)) {
    return true;
  }
  if (route === '/v1/secrets' && req.method === 'GET') {
    writeJson(res, 200, { secrets: options.store.listSecrets() }, options.corsOrigin);
    return true;
  }
  const match = route.match(/^\/v1\/secrets\/([^/]+)$/);
  if (match === null || (req.method !== 'PUT' && req.method !== 'DELETE')) {
    return false;
  }
  const name = safeDecode(match[1]);
  if (name === null || !secretNamePattern.test(name)) {
    writeJson(res, 400, invalidEdit, options.corsOrigin);
    return true;
  }
  if (name.startsWith(hookSecretPrefix)) {
    writeJson(res, 409, secretManaged, options.corsOrigin);
    return true;
  }
  if (req.method === 'DELETE') {
    if (options.store.deleteSecret(name)) {
      res.writeHead(204, corsHeaders(options.corsOrigin));
      res.end();
    } else {
      writeJson(res, 404, secretNotFound, options.corsOrigin);
    }
    return true;
  }
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return true;
  }
  const parsed = parseSaveSecretRequest(body.value);
  if (!parsed.success) {
    writeJson(res, 400, invalidEdit, options.corsOrigin);
    return true;
  }
  const saved = options.store.saveSecret(name, parsed.data, moment(options).toISOString());
  if (!saved.ok) {
    const refusal = secretRefusals[saved.reason];
    writeJson(res, refusal.status, { error: refusal.error }, options.corsOrigin);
    return true;
  }
  writeJson(res, saved.created ? 201 : 200, saved.secret, options.corsOrigin);
  return true;
}

async function sharedMcpAccessRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  route: string,
): Promise<boolean> {
  const listMatch = route.match(/^\/v1\/bots\/([^/]+)\/shared-mcp-servers$/);
  const oneMatch = route.match(/^\/v1\/bots\/([^/]+)\/shared-mcp-servers\/([^/]+)$/);
  const match = listMatch ?? oneMatch;
  if (
    match === null ||
    (listMatch !== null && req.method !== 'GET') ||
    (oneMatch !== null && req.method !== 'PUT')
  ) {
    return false;
  }
  const botId = safeDecode(match[1]);
  if (botId === null || !options.store.getBot(botId)) {
    writeJson(res, 404, botNotFound, options.corsOrigin);
    return true;
  }
  if (oneMatch !== null) {
    const body = await readJson(req, options.bodyLimitBytes);
    if (!body.ok) {
      writeJson(res, body.status, body.error, options.corsOrigin);
      return true;
    }
    const parsed = parseSharedMcpToggle(body.value);
    if (!parsed.success) {
      writeJson(res, 400, invalidEdit, options.corsOrigin);
      return true;
    }
    const name = safeDecode(oneMatch[2]);
    if (name === null || !options.store.setSharedMcpEnabled(botId, name, parsed.data.enabled)) {
      writeJson(res, 404, mcpServerNotFound, options.corsOrigin);
      return true;
    }
  }
  const off = new Set(options.store.listMcpOff(botId));
  const servers = options.store
    .listMcpServers(sharedMcpScope)
    .map((server) => ({ name: server.name, enabled: !off.has(server.name) }));
  writeJson(res, 200, { servers }, options.corsOrigin);
  return true;
}

async function mcpServerRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  route: string,
  owner: boolean,
): Promise<boolean> {
  const base = '^\\/v1\\/(?:bots\\/([^/]+)\\/)?mcp-servers';
  const listMatch = route.match(new RegExp(`${base}$`));
  const oneMatch = route.match(new RegExp(`${base}\\/([^/]+)$`));
  const signInMatch = route.match(new RegExp(`${base}\\/([^/]+)\\/sign-in$`));
  const completeMatch = route.match(new RegExp(`${base}\\/([^/]+)\\/sign-in\\/complete$`));
  const match = listMatch ?? oneMatch ?? signInMatch ?? completeMatch;
  if (
    match === null ||
    (listMatch !== null && req.method !== 'GET') ||
    (oneMatch !== null && req.method !== 'PUT' && req.method !== 'DELETE') ||
    (signInMatch !== null && req.method !== 'POST' && req.method !== 'DELETE') ||
    (completeMatch !== null && req.method !== 'POST')
  ) {
    return false;
  }
  const botId = match[1] === undefined ? sharedMcpScope : safeDecode(match[1]);
  if (botId === null || (match[1] !== undefined && !options.store.getBot(botId))) {
    writeJson(res, 404, botNotFound, options.corsOrigin);
    return true;
  }
  if (listMatch !== null) {
    // Older desktop clients reject unknown fields on both transports.
    const params = new URL(req.url ?? '/', 'http://localhost').searchParams;
    const includeClient = params.get('includeOAuthClient') === '1';
    const includeEnv = owner && params.get('includeEnv') === '1';
    writeJson(
      res,
      200,
      {
        servers: options.store
          .listMcpServers(botId)
          .map((server) => shownServer(options, botId, server, includeClient, includeEnv)),
      },
      options.corsOrigin,
    );
    return true;
  }
  if (signInMatch !== null) {
    await mcpSignIn(req, res, options, botId, safeDecode(signInMatch[2]));
    return true;
  }
  if (completeMatch !== null) {
    await mcpSignInComplete(req, res, options, botId, safeDecode(completeMatch[2]));
    return true;
  }
  const name = safeDecode(oneMatch?.[2]);
  if (name === null) {
    writeJson(res, 400, invalidEdit, options.corsOrigin);
    return true;
  }
  const protectedEnv = () =>
    !owner &&
    options.store
      .listMcpServers(botId)
      .some((server) => server.name === name && 'command' in server && server.env !== undefined);
  if (req.method === 'DELETE') {
    if (protectedEnv()) {
      writeJson(res, 403, secretsOwnerOnly, options.corsOrigin);
      return true;
    }
    options.mcpOAuth?.signOut(botId, name);
    if (options.store.deleteMcpServer(botId, name)) {
      res.writeHead(204, corsHeaders(options.corsOrigin));
      res.end();
    } else {
      writeJson(res, 404, mcpServerNotFound, options.corsOrigin);
    }
    return true;
  }
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return true;
  }
  const flag = parseMcpServerFlag(body.value);
  if (flag.success) {
    if (!options.store.setMcpAskEachTool(botId, name, flag.data.askEachTool)) {
      writeJson(res, 404, mcpServerNotFound, options.corsOrigin);
      return true;
    }
  } else {
    const parsed = parseMcpServer(isRecord(body.value) ? { ...body.value, name } : body.value);
    if (!parsed.success) {
      writeJson(res, 400, invalidEdit, options.corsOrigin);
      return true;
    }
    if (
      protectedEnv() ||
      (!owner &&
        ('command' in parsed.data
          ? parsed.data.env !== undefined
          : parsed.data.headers.some((header) => secretRefs(header.value).length > 0)))
    ) {
      writeJson(res, 403, secretsOwnerOnly, options.corsOrigin);
      return true;
    }
    if (!options.store.saveMcpServer(botId, parsed.data)) {
      writeJson(res, 409, mcpServerLimit, options.corsOrigin);
      return true;
    }
  }
  const saved = options.store.listMcpServers(botId).find((entry) => entry.name === name);
  if (saved === undefined) {
    writeJson(res, 404, mcpServerNotFound, options.corsOrigin);
    return true;
  }
  writeJson(res, 200, shownServer(options, botId, saved), options.corsOrigin);
  return true;
}

function shownServer(
  options: GatewayHttpOptions,
  botId: string,
  server: McpServer,
  includeClient = false,
  includeEnv = false,
) {
  const view = mcpServerView(server);
  if ('command' in view) {
    const { env, ...stdio } = view;
    return includeEnv && env ? view : stdio;
  }
  const { oauthClient, ...remote } = view;
  return {
    ...remote,
    ...(includeClient ? { oauthClient } : {}),
    signedIn: options.mcpOAuth?.signedIn(botId, server.name) ?? false,
    signInError: options.mcpOAuth?.signInError(botId, server.name) ?? null,
  };
}

const signInFailed = (message: string): ApiError => ({
  error: { code: 'sign_in_failed', message: `Sign-in failed: ${message}` },
});

async function mcpSignIn(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  botId: string,
  name: string | null,
): Promise<void> {
  const server = options.store.listMcpServers(botId).find((entry) => entry.name === name);
  if (server === undefined || 'command' in server || options.mcpOAuth === undefined) {
    writeJson(res, 404, mcpServerNotFound, options.corsOrigin);
    return;
  }
  if (req.method === 'DELETE') {
    options.mcpOAuth.signOut(botId, server.name);
    res.writeHead(204, corsHeaders(options.corsOrigin));
    res.end();
    return;
  }
  const body = await readJson(req, options.bodyLimitBytes);
  const parsed = body.ok ? parseMcpSignInRequest(body.value ?? {}) : null;
  if (parsed === null || !parsed.success) {
    writeJson(res, 400, invalidEdit, options.corsOrigin);
    return;
  }
  const { gatewayUrl, redirectUri } = parsed.data;
  const callback =
    redirectUri ??
    (gatewayUrl === undefined ? null : new URL('/v1/oauth/callback', gatewayUrl).toString());
  try {
    const start = await options.mcpOAuth.start(botId, server, callback);
    writeJson(res, 200, start, options.corsOrigin);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown error';
    options.log?.(`mcp oauth: sign-in to ${server.name} failed: ${printable(reason)}`);
    writeJson(res, 502, signInFailed(printable(reason).slice(0, 200)), options.corsOrigin);
  }
}

async function mcpSignInComplete(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  botId: string,
  name: string | null,
): Promise<void> {
  const body = await readJson(req, options.bodyLimitBytes);
  const parsed = body.ok ? parseMcpSignInComplete(body.value) : null;
  if (parsed === null || !parsed.success || name === null || options.mcpOAuth === undefined) {
    writeJson(res, 400, invalidEdit, options.corsOrigin);
    return;
  }
  const { state, code, error } = parsed.data;
  const owner = { botId, name };
  const done =
    code !== undefined && error === undefined
      ? await options.mcpOAuth.callback(state, code, owner).catch(() => false)
      : await options.mcpOAuth.deny(state, error ?? 'server_error', owner).then(() => false);
  if (done) {
    res.writeHead(204, corsHeaders(options.corsOrigin));
    res.end();
  } else {
    writeJson(res, 400, signInFailed('the server did not finish it'), options.corsOrigin);
  }
}

async function oauthCallback(
  url: URL,
  res: ServerResponse,
  options: GatewayHttpOptions,
): Promise<void> {
  const state = url.searchParams.get('state') ?? '';
  const code = url.searchParams.get('code') ?? '';
  const error = url.searchParams.get('error') ?? '';
  const done =
    state !== '' && code !== '' && options.mcpOAuth !== undefined
      ? await options.mcpOAuth.callback(state, code).catch(() => false)
      : false;
  if (state !== '' && code === '' && /^[a-z_]{1,64}$/.test(error)) {
    await options.mcpOAuth?.deny(state, error);
  }
  res.writeHead(done ? 200 : 400, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': "default-src 'none'",
    'cache-control': 'no-store',
  });
  res.end(
    `<!doctype html><meta charset="utf-8"><title>Fauve</title><p>${
      done
        ? 'Signed in. You can close this tab and go back to Fauve.'
        : 'This sign-in did not work. Start it again from Fauve.'
    }</p>`,
  );
}

async function contextEditRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  route: string,
  owner: boolean,
): Promise<boolean> {
  if (await sharedMcpAccessRoutes(req, res, options, route)) {
    return true;
  }
  if (await mcpServerRoutes(req, res, options, route, owner)) {
    return true;
  }
  if (await secretRoutes(req, res, options, route)) {
    return true;
  }
  const skillMatch = route.match(/^\/v1\/skills\/([^/]+)$/);
  if (skillMatch && req.method === 'PATCH') {
    const name = safeDecode(skillMatch[1]);
    if (name === null || !skillNamePattern.test(name)) {
      writeJson(res, 400, invalidEdit, options.corsOrigin);
      return true;
    }
    const body = await readJson(req, options.bodyLimitBytes);
    if (!body.ok) {
      writeJson(res, body.status, body.error, options.corsOrigin);
      return true;
    }
    const parsed = parseSetSkillGlobalRequest(body.value);
    if (!parsed.success) {
      writeJson(res, 400, invalidEdit, options.corsOrigin);
      return true;
    }
    if (!options.store.setSkillGlobal(name, parsed.data.global)) {
      writeJson(res, 404, skillNotFound, options.corsOrigin);
      return true;
    }
    writeJson(res, 200, { name, global: parsed.data.global }, options.corsOrigin);
    return true;
  }
  if (skillMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
    const name = safeDecode(skillMatch[1]);
    if (name === null || !skillNamePattern.test(name)) {
      writeJson(res, 400, invalidEdit, options.corsOrigin);
      return true;
    }
    if (req.method === 'DELETE') {
      if (options.store.deleteSkill(name)) {
        res.writeHead(204, corsHeaders(options.corsOrigin));
        res.end();
      } else {
        writeJson(res, 404, skillNotFound, options.corsOrigin);
      }
      return true;
    }
    const body = await readJson(req, options.bodyLimitBytes);
    if (!body.ok) {
      writeJson(res, body.status, body.error, options.corsOrigin);
      return true;
    }
    const parsed = parseSaveSkillRequest(body.value);
    if (!parsed.success) {
      writeJson(res, 400, invalidEdit, options.corsOrigin);
      return true;
    }
    options.store.saveSkill({
      name,
      body: parsed.data.body,
      createdAt: options.clock().toISOString(),
    });
    writeJson(res, 200, { name, body: parsed.data.body }, options.corsOrigin);
    return true;
  }
  if (route === '/v1/shared/memory' && (req.method === 'GET' || req.method === 'PUT')) {
    if (req.method === 'GET') {
      writeJson(res, 200, options.store.readSharedMemory(), options.corsOrigin);
      return true;
    }
    const body = await readJson(req, options.bodyLimitBytes);
    if (!body.ok) {
      writeJson(res, body.status, body.error, options.corsOrigin);
      return true;
    }
    const parsed = parseUpdateMemoryRequest(body.value);
    if (!parsed.success) {
      writeJson(res, 400, invalidEdit, options.corsOrigin);
      return true;
    }
    if (options.store.readSharedMemory().updatedAt !== parsed.data.updatedAt) {
      writeJson(res, 409, memoryChanged, options.corsOrigin);
      return true;
    }
    const updatedAt = options.clock().toISOString();
    options.store.writeSharedMemory(parsed.data.text, updatedAt);
    writeJson(res, 200, { text: parsed.data.text, updatedAt }, options.corsOrigin);
    return true;
  }
  const sharedFile = route === '/v1/shared/file';
  const memoryMatch = route.match(/^\/v1\/bots\/([^/]+)\/memory$/);
  const botSkillMatch = route.match(/^\/v1\/bots\/([^/]+)\/skills\/([^/]+)$/);
  const botFileMatch = route.match(/^\/v1\/bots\/([^/]+)\/workspace\/file$/);
  const botRoute = memoryMatch ?? botSkillMatch ?? botFileMatch;
  if (!sharedFile && botRoute === null) {
    return false;
  }
  const botId = botRoute === null ? null : safeDecode(botRoute[1]);
  if (botRoute !== null && (botId === null || !options.store.getBot(botId))) {
    writeJson(res, 404, botNotFound, options.corsOrigin);
    return true;
  }
  if (memoryMatch && botId !== null && req.method === 'PUT') {
    const body = await readJson(req, options.bodyLimitBytes);
    if (!body.ok) {
      writeJson(res, body.status, body.error, options.corsOrigin);
      return true;
    }
    const parsed = parseUpdateMemoryRequest(body.value);
    if (!parsed.success) {
      writeJson(res, 400, invalidEdit, options.corsOrigin);
      return true;
    }
    if ((options.store.readMemory(botId)?.updatedAt ?? null) !== parsed.data.updatedAt) {
      writeJson(res, 409, memoryChanged, options.corsOrigin);
      return true;
    }
    const updatedAt = options.clock().toISOString();
    options.store.writeMemory(botId, parsed.data.text, updatedAt);
    writeJson(res, 200, { botId, text: parsed.data.text, updatedAt }, options.corsOrigin);
    return true;
  }
  if (botSkillMatch && botId !== null && (req.method === 'PUT' || req.method === 'DELETE')) {
    const name = safeDecode(botSkillMatch[2]);
    const changed =
      name !== null &&
      (req.method === 'PUT'
        ? options.store.enableSkill(botId, name, options.clock().toISOString())
        : options.store.disableSkill(botId, name));
    if (!changed) {
      writeJson(res, 404, skillNotFound, options.corsOrigin);
      return true;
    }
    res.writeHead(204, corsHeaders(options.corsOrigin));
    res.end();
    return true;
  }
  if (sharedFile || botFileMatch) {
    const root = sharedFile
      ? (options.sharedRoot ?? path.join(tmpdir(), 'fauve-shared'))
      : (options.workspaceRoot ?? path.join(tmpdir(), 'fauve-workspace'));
    const owner = sharedFile ? undefined : (botId ?? undefined);
    const filePath = new URL(req.url ?? '/', 'http://fauve.local').searchParams.get('path') ?? '';
    if (containedPath(root, filePath, owner) === null) {
      writeJson(res, 400, invalidPath, options.corsOrigin);
      return true;
    }
    if (req.method === 'GET') {
      const text = readContainedFile(root, filePath, owner);
      if (text === null) {
        writeJson(res, 404, fileNotFound, options.corsOrigin);
      } else {
        writeJson(res, 200, { path: filePath, text }, options.corsOrigin);
      }
      return true;
    }
    if (req.method === 'DELETE') {
      if (deleteContainedFile(root, filePath, owner)) {
        res.writeHead(204, corsHeaders(options.corsOrigin));
        res.end();
      } else {
        writeJson(res, 404, fileNotFound, options.corsOrigin);
      }
      return true;
    }
    if (req.method === 'PUT') {
      const body = await readJson(req, options.bodyLimitBytes);
      if (!body.ok) {
        writeJson(res, body.status, body.error, options.corsOrigin);
        return true;
      }
      const parsed = parseWriteFileRequest(body.value);
      if (!parsed.success) {
        writeJson(res, 400, invalidEdit, options.corsOrigin);
        return true;
      }
      const wrote = writeContainedFile({
        root,
        botId: owner,
        relativePath: filePath,
        text: parsed.data.text,
        blocked: 'Path is invalid',
      });
      if (!wrote.ok) {
        writeJson(res, 400, invalidPath, options.corsOrigin);
        return true;
      }
      writeJson(res, 200, { path: filePath, text: parsed.data.text }, options.corsOrigin);
      return true;
    }
  }
  return false;
}

function safeDecode(raw: string | undefined): string | null {
  try {
    return decodeURIComponent(raw ?? '');
  } catch {
    return null;
  }
}

async function workspaceRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  route: string,
): Promise<boolean> {
  if (req.method === 'GET' && route === '/v1/shared') {
    writeJson(
      res,
      200,
      await listContainedFilesAsync(
        options.sharedRoot ?? path.join(tmpdir(), 'fauve-shared'),
        undefined,
      ),
      options.corsOrigin,
    );
    return true;
  }
  if (req.method === 'GET' && route === '/v1/skills') {
    writeJson(res, 200, { skills: options.store.listSkills() }, options.corsOrigin);
    return true;
  }
  if (req.method === 'GET' && route === '/v1/mcp/bridge') {
    try {
      writeJson(res, 200, { servers: (await options.mcp?.status?.()) ?? [] }, options.corsOrigin);
    } catch {
      writeJson(
        res,
        502,
        { error: { code: 'mcp_failed', message: 'MCP tool failed' } },
        options.corsOrigin,
      );
    }
    return true;
  }
  if (req.method === 'PUT' && route === '/v1/mcp/bridge') {
    const body = await readJson(req, options.bodyLimitBytes);
    if (!body.ok) {
      writeJson(res, body.status, body.error, options.corsOrigin);
      return true;
    }
    const saved = await options.mcp?.save?.(body.value);
    if (saved === undefined) {
      writeJson(res, 404, notFound, options.corsOrigin);
      return true;
    }
    if (!saved.ok) {
      writeJson(
        res,
        400,
        { error: { code: 'invalid_mcp', message: saved.message } },
        options.corsOrigin,
      );
      return true;
    }
    writeJson(res, 200, { servers: saved.servers }, options.corsOrigin);
    return true;
  }
  if (req.method === 'GET' && route === '/v1/mcp/tools') {
    try {
      writeJson(res, 200, { tools: await options.mcp?.listTools() }, options.corsOrigin);
    } catch {
      writeJson(
        res,
        502,
        { error: { code: 'mcp_failed', message: 'MCP tool failed' } },
        options.corsOrigin,
      );
    }
    return true;
  }
  const memoryMatch = route.match(/^\/v1\/bots\/([^/]+)\/memory$/);
  const filesMatch = route.match(/^\/v1\/bots\/([^/]+)\/workspace$/);
  const skillsMatch = route.match(/^\/v1\/bots\/([^/]+)\/skills$/);
  const browserMatch = route.match(/^\/v1\/bots\/([^/]+)\/browser$/);
  const cardMatch = route.match(/^\/v1\/bots\/([^/]+)\/browser\/card$/);
  const takeoverMatch = route.match(/^\/v1\/bots\/([^/]+)\/browser\/takeover$/);
  const releaseMatch = route.match(/^\/v1\/bots\/([^/]+)\/browser\/release$/);
  const liveMatch = route.match(/^\/v1\/bots\/([^/]+)\/browser\/live$/);
  const inputMatch = route.match(/^\/v1\/bots\/([^/]+)\/browser\/input$/);
  const copyMatch = route.match(/^\/v1\/bots\/([^/]+)\/browser\/copy$/);
  const openMatch = route.match(/^\/v1\/bots\/([^/]+)\/browser\/open$/);
  const signInMatch = route.match(/^\/v1\/bots\/([^/]+)\/browser\/sign-in$/);
  const signInDoneMatch = route.match(/^\/v1\/bots\/([^/]+)\/browser\/sign-in-done$/);
  const botRoute =
    memoryMatch ??
    filesMatch ??
    skillsMatch ??
    browserMatch ??
    cardMatch ??
    takeoverMatch ??
    releaseMatch ??
    liveMatch ??
    inputMatch ??
    copyMatch ??
    openMatch ??
    signInMatch ??
    signInDoneMatch;
  if (!botRoute) {
    return false;
  }
  const botId = pathId(botRoute);
  if (!options.store.getBot(botId)) {
    writeJson(res, 404, botNotFound, options.corsOrigin);
    return true;
  }
  if (memoryMatch && req.method === 'GET') {
    const memory = options.store.readMemory(botId);
    writeJson(
      res,
      200,
      {
        botId,
        text: memory?.text ?? '',
        updatedAt: memory?.updatedAt ?? null,
        readsSharedMemory: !options.store.golemShared(botId),
      },
      options.corsOrigin,
    );
    return true;
  }
  if (filesMatch && req.method === 'GET') {
    writeJson(
      res,
      200,
      await listContainedFilesAsync(
        options.workspaceRoot ?? path.join(tmpdir(), 'fauve-workspace'),
        botId,
      ),
      options.corsOrigin,
    );
    return true;
  }
  if (skillsMatch && req.method === 'GET') {
    writeJson(res, 200, { skills: options.store.listEnabledSkills(botId) }, options.corsOrigin);
    return true;
  }
  if (browserMatch && req.method === 'GET') {
    writeJson(res, 200, options.browser?.status(botId), options.corsOrigin);
    return true;
  }
  if (cardMatch && req.method === 'GET') {
    const card = (await options.browserMcp?.card(botId)) ?? {
      open: false,
      url: null,
      title: null,
      thumbnail: null,
      noThumbnail: 'no_page',
    };
    writeJson(res, 200, { botId, card }, options.corsOrigin);
    return true;
  }
  if (takeoverMatch && req.method === 'POST') {
    writeBrowserChange(res, options, botId, 'takeover');
    return true;
  }
  if (releaseMatch && req.method === 'POST') {
    writeBrowserChange(res, options, botId, 'release');
    return true;
  }
  if (liveMatch && req.method === 'GET' && options.browser !== undefined) {
    await browserLive(req, res, options, options.browser, botId);
    return true;
  }
  if (openMatch && req.method === 'POST' && options.browser !== undefined) {
    await browserOpen(req, res, options, options.browser, botId);
    return true;
  }
  if (inputMatch && req.method === 'POST' && options.browser !== undefined) {
    await browserInput(req, res, options, options.browser, botId);
    return true;
  }
  if (copyMatch && req.method === 'POST' && options.browser !== undefined) {
    await browserCopy(req, res, options, options.browser, botId);
    return true;
  }
  if ((signInMatch || signInDoneMatch) && foreignOrigin(req, options)) {
    writeJson(res, 403, browserSignInCrossOrigin, options.corsOrigin);
    return true;
  }
  if (signInMatch && req.method === 'POST' && options.browser !== undefined) {
    await browserSignIn(req, res, options, options.browser, botId);
    return true;
  }
  if (signInDoneMatch && req.method === 'POST' && options.browser !== undefined) {
    try {
      await options.browser.finishSignIn(botId);
      writeJson(res, 200, options.browser.status(botId), options.corsOrigin);
    } catch (error) {
      writeOwnerBrowserError(res, options, error, 'The browser did not close');
    }
    return true;
  }
  return false;
}

async function browserSignIn(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  browser: BrowserDriver,
  botId: string,
): Promise<void> {
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const parsed = parseBrowserOpenRequest(body.value);
  if (!parsed.success) {
    writeJson(
      res,
      400,
      { error: { code: 'invalid_url', message: 'Browser URL must be http or https' } },
      options.corsOrigin,
    );
    return;
  }
  try {
    await browser.startSignIn(botId, parsed.data.url);
    writeJson(res, 200, browser.status(botId), options.corsOrigin);
  } catch (error) {
    writeOwnerBrowserError(res, options, error, 'The browser did not open for the sign-in');
  }
}

function tabOrigin(url: string): string {
  try {
    const { origin } = new URL(url);
    return origin === 'null' ? '' : origin;
  } catch {
    return '';
  }
}

async function browserLive(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  browser: BrowserDriver,
  botId: string,
): Promise<void> {
  let open = false;
  let waiting: LiveFrame | null = null;
  let waitingTabs: BrowserTabList | null = null;
  let pendingTabs: BrowserTabList | null = null;
  const write = (payload: object): void => {
    if (res.destroyed || res.writableEnded) {
      return;
    }
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };
  const send = (frame: LiveFrame): void => {
    if (!open) {
      waiting = frame;
    } else if (!res.writableNeedDrain) {
      write({
        type: 'browser.frame',
        jpeg: frame.jpeg,
        url: frame.url.slice(0, browserFrameUrlMaxLength),
        ...(frame.tabId === undefined ? {} : { tabId: frame.tabId }),
      });
    }
  };
  const sendTabs = (list: BrowserTabList): void => {
    if (!open) {
      waitingTabs = list;
    } else if (res.writableNeedDrain) {
      pendingTabs = list;
    } else {
      write({
        type: 'browser.tabs',
        tabs: list.tabs.map((tab) => ({
          id: tab.id.slice(0, 40),
          title: tab.title.slice(0, browserTabTitleMaxLength),
          url: (tab.id === list.activeId ? tab.url : tabOrigin(tab.url)).slice(
            0,
            browserFrameUrlMaxLength,
          ),
        })),
        activeId: list.activeId === null ? null : list.activeId.slice(0, 40),
      });
    }
  };
  let leave: () => void;
  try {
    leave = await browser.watch(botId, {
      frame: send,
      tabs: sendTabs,
      end() {
        res.end();
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The browser is closed';
    const code =
      error instanceof BrowserLiveUnavailableError ? 'browser_live_unsupported' : 'browser_closed';
    writeJson(res, 409, { error: { code, message } }, options.corsOrigin);
    return;
  }
  if (req.destroyed || res.destroyed || res.writableEnded) {
    leave();
    return;
  }
  res.writeHead(200, {
    ...corsHeaders(options.corsOrigin),
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'keep-alive',
  });
  res.flushHeaders();
  open = true;
  res.on('drain', () => {
    const list = pendingTabs;
    pendingTabs = null;
    if (list !== null) {
      sendTabs(list);
    }
  });
  const ping = setInterval(() => {
    if (!res.destroyed && !res.writableEnded) {
      res.write(': ping\n\n');
    }
  }, 15_000);
  res.on('close', () => {
    clearInterval(ping);
    leave();
  });
  if (waitingTabs !== null) {
    sendTabs(waitingTabs);
  }
  if (waiting !== null) {
    send(waiting);
  }
}

function golemOfFolder(options: GatewayHttpOptions, folder: string): string | null {
  if (options.workspaceRoot === undefined) {
    return null;
  }
  const relative = path.relative(path.resolve(options.workspaceRoot), path.resolve(folder));
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    return null;
  }
  const botId = relative.split(path.sep)[0] ?? '';
  return options.store.getBot(botId) === null ? null : botId;
}

const tmuxFrameEveryMs = 1_000;

const tmuxKeysBodyBytes = 128 * 1024;

const invalidTmuxInput: ApiError = {
  error: { code: 'invalid_input', message: 'The keys are not valid' },
};
const tmuxNotSteerable: ApiError = {
  error: {
    code: 'not_steerable',
    message: 'Only a running or idle session can be steered; this one ended or is starting',
  },
};
const tmuxSendFailed: ApiError = {
  error: { code: 'send_failed', message: 'tmux did not take the keys' },
};

async function tmuxKeys(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  path: string,
  owner: boolean,
  activity: ActivityHub | null,
): Promise<void> {
  if (!owner) {
    writeJson(res, 403, memberForbidden, options.corsOrigin);
    return;
  }
  const match = /^\/v1\/activity\/([^/]+)\/keys$/.exec(path);
  const id = match === null ? null : safeDecode(match[1]);
  if (activity === null || id === null || !id.startsWith('tmux:')) {
    writeJson(res, 404, notFound, options.corsOrigin);
    return;
  }
  const body = await readJson(req, tmuxKeysBodyBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const parsed = parseTmuxInput(body.value);
  if (!parsed.success) {
    writeJson(res, 400, invalidTmuxInput, options.corsOrigin);
    return;
  }
  const outcome = await activity.send(id, parsed.data.input);
  switch (outcome) {
    case 'sent':
      writeJson(res, 200, { sent: parsed.data.input.length }, options.corsOrigin);
      return;
    case 'unknown':
      writeJson(res, 404, notFound, options.corsOrigin);
      return;
    case 'not-steerable':
      writeJson(res, 409, tmuxNotSteerable, options.corsOrigin);
      return;
    case 'failed':
      writeJson(res, 502, tmuxSendFailed, options.corsOrigin);
      return;
  }
}

async function activityRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  path: string,
  owner: boolean,
  activity: ActivityHub | null,
): Promise<void> {
  if (!owner) {
    writeJson(res, 403, memberForbidden, options.corsOrigin);
    return;
  }
  if (activity === null) {
    writeJson(res, 404, notFound, options.corsOrigin);
    return;
  }
  if (path === '/v1/activity') {
    writeJson(res, 200, await activity.list(), options.corsOrigin);
    return;
  }
  const live = /^\/v1\/activity\/([^/]+)\/live$/.exec(path);
  const id = live === null ? null : safeDecode(live[1]);
  if (id === null || !id.startsWith('tmux:')) {
    writeJson(res, 404, notFound, options.corsOrigin);
    return;
  }
  tmuxLive(req, res, options, activity, id.slice('tmux:'.length));
}

function tmuxLive(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  activity: ActivityHub,
  key: string,
): void {
  const values = new Map<string, string>();
  for (const bot of options.store.listBots()) {
    for (const [name, value] of options.store.secretValuesFor(bot.id)) {
      values.set(name, value);
    }
  }
  res.writeHead(200, {
    ...corsHeaders(options.corsOrigin),
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'keep-alive',
  });
  res.write(': open\n\n');
  const unwatch = activity.watch();
  let last: string | null = null;
  let reading = false;
  let done = false;
  const send = (frame: TmuxFrame): void => {
    if (!res.destroyed && !res.writableEnded) {
      res.write(`data: ${JSON.stringify(frame)}\n\n`);
    }
  };
  const finish = (): void => {
    if (done) {
      return;
    }
    done = true;
    clearInterval(timer);
    clearInterval(ping);
    unwatch();
    if (!res.writableEnded) {
      res.end();
    }
  };
  const read = async (): Promise<void> => {
    if (reading || done) {
      return;
    }
    reading = true;
    try {
      const pane = await activity.capture(key);
      if (done) {
        return;
      }
      if (pane === null) {
        send({ type: 'ended', at: new Date().toISOString() });
        finish();
        return;
      }
      const text = values.size === 0 ? pane.text : redactSecrets(pane.text, values, maskedSecret);
      if (text !== last) {
        last = text;
        send({ type: 'frame', text, at: new Date().toISOString(), truncated: pane.truncated });
      }
    } finally {
      reading = false;
    }
  };
  const timer = setInterval(() => void read(), tmuxFrameEveryMs);
  const ping = setInterval(() => {
    if (!res.destroyed && !res.writableEnded) {
      res.write(': ping\n\n');
    }
  }, 15_000);
  req.on('close', finish);
  res.on('close', finish);
  void read();
}

function botEvents(
  res: ServerResponse,
  options: GatewayHttpOptions,
  turns: BotTurns,
  deviceId: string,
  activity: ActivityHub | null,
  showsOn: string | null,
): void {
  res.writeHead(200, {
    ...corsHeaders(options.corsOrigin),
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'keep-alive',
  });
  res.write(': open\n\n');
  const send = (botId: string, event: BotStreamEvent): void => {
    if (res.destroyed || res.writableEnded) {
      return;
    }
    const access = options.store.memberAccess(deviceId);
    if (access === null) {
      res.end();
      return;
    }
    if (seesGolem(access, botId)) {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    }
  };
  for (const botId of turns.working()) {
    send(botId, { type: 'bot.working', botId, working: true });
    send(botId, { type: 'bot.turns', botId, turns: turns.list(botId) });
  }
  for (const { botId, control } of options.computerControls?.list() ?? []) {
    send(botId, { type: 'bot.computer', botId, control });
  }
  if (activity !== null && options.store.memberAccess(deviceId)?.owner === true) {
    res.write(`data: ${JSON.stringify(activity.counts())}\n\n`);
  }
  const leaveComputer =
    options.computerControls?.onChange((botId, control) => {
      send(botId, { type: 'bot.computer', botId, control });
    }) ?? (() => undefined);
  const leaveChanges = options.store.onBotChange((botId) => {
    send(botId, { type: 'bot.changed', botId });
  });
  const leaveBoards = options.store.onBoardChange((boardId) => {
    if (
      res.destroyed ||
      res.writableEnded ||
      options.store.memberAccess(deviceId)?.owner !== true
    ) {
      return;
    }
    res.write(`data: ${JSON.stringify({ type: 'board.changed', boardId })}\n\n`);
  });
  const leaveChannels = options.store.onChannelChange((channelId) => {
    if (
      res.destroyed ||
      res.writableEnded ||
      options.store.memberAccess(deviceId)?.owner !== true
    ) {
      return;
    }
    res.write(`data: ${JSON.stringify({ type: 'channel.changed', channelId })}\n\n`);
  });
  const changedPlugins = () => {
    if (
      !res.destroyed &&
      !res.writableEnded &&
      options.store.memberAccess(deviceId)?.owner === true
    )
      res.write('data: {"type":"plugins.changed"}\n\n');
  };
  const leavePlugins = options.store.userPlugins.watch(changedPlugins);
  const leaveAgenda = options.store.agenda.watch(changedPlugins);
  const leaveShopping = options.store.shopping.watch(() => {
    if (
      !res.destroyed &&
      !res.writableEnded &&
      options.store.memberAccess(deviceId)?.owner === true
    ) {
      res.write('data: {"type":"shopping.changed"}\n\n');
    }
  });
  const leaveSketches = options.store.onSketchChange(() => {
    if (
      res.destroyed ||
      res.writableEnded ||
      options.store.memberAccess(deviceId)?.owner !== true
    ) {
      return;
    }
    res.write(`data: ${JSON.stringify({ type: 'sketch.changed' })}\n\n`);
  });
  const tellActivity = (counts: ActivityChanged): void => {
    if (
      res.destroyed ||
      res.writableEnded ||
      options.store.memberAccess(deviceId)?.owner !== true
    ) {
      return;
    }
    res.write(`data: ${JSON.stringify(counts)}\n\n`);
  };
  const leaveActivity = activity?.onChange(tellActivity) ?? (() => undefined);
  const leaveWorking = turns.onWorking((botId, working) => {
    send(botId, { type: 'bot.working', botId, working });
  });
  const leaveTurns = turns.onTurns((botId, list, notice) => {
    if (notice?.approvalId === undefined) {
      send(botId, { type: 'bot.turns', botId, turns: list, ...notice });
      return;
    }
    const access = options.store.memberAccess(deviceId);
    if (access === null) {
      if (!res.destroyed && !res.writableEnded) {
        res.end();
      }
      return;
    }
    const card = options.store.getApproval(notice.approvalId);
    const allowed = card !== null && seesApproval(access, card);
    const filtered = allowed ? notice : notice.reply ? { reply: notice.reply } : undefined;
    send(botId, { type: 'bot.turns', botId, turns: list, ...filtered });
  });
  const leaveApprovals = options.store.onApprovalChange((approval) => {
    if (res.destroyed || res.writableEnded) {
      return;
    }
    const access = options.store.memberAccess(deviceId);
    if (access === null) {
      res.end();
      return;
    }
    if (seesApproval(access, approval)) {
      const event: BotStreamEvent = {
        type: 'approval.changed',
        botId: approval.botId,
        approvalId: approval.id,
        status: approval.status,
      };
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    }
  });
  const leaveSessions = options.store.onSessionsChange((botId) => {
    send(botId, { type: 'bot.sessions', botId });
  });
  const tellContext = (botId: string): void => {
    const access = options.store.memberAccess(deviceId);
    const context = golemContext(
      options.store,
      botId,
      serverSettings(options).defaultAgent,
      access !== null && (access.owner || access.permissions.has('golems.configure')),
    );
    if (context !== null) {
      send(botId, { type: 'bot.context', botId, context });
    }
  };
  const leaveContext = options.store.onContextChange(tellContext);
  const leaveCompacting = onCompacting(tellContext);
  const leaveStage =
    showsOn === null
      ? undefined
      : options.stage?.onShow(showsOn, (botId, place) => {
          if (options.store.memberAccess(deviceId)?.owner === true) {
            send(botId, { type: 'bot.show', botId, place });
          }
        });
  const leave = (): void => {
    leaveStage?.();
    leaveActivity();
    leaveChanges();
    leaveBoards();
    leaveShopping();
    leavePlugins();
    leaveAgenda();
    leaveSketches();
    leaveChannels();
    leaveWorking();
    leaveTurns();
    leaveApprovals();
    leaveSessions();
    leaveContext();
    leaveCompacting();
    leaveComputer();
  };
  const ping = setInterval(() => {
    if (!res.destroyed && !res.writableEnded) {
      res.write(': ping\n\n');
    }
  }, 15_000);
  res.on('close', () => {
    clearInterval(ping);
    leave();
  });
}

function computerControlRoute(
  res: ServerResponse,
  options: GatewayHttpOptions,
  botId: string,
  stop: boolean,
  actor: Device,
): void {
  if (!options.store.getBot(botId)) {
    writeJson(res, 404, botNotFound, options.corsOrigin);
    return;
  }
  const controls = options.computerControls;
  if (controls === undefined) {
    writeJson(
      res,
      200,
      { control: { computer: null, active: false, stopped: false } },
      options.corsOrigin,
    );
    return;
  }
  if (!stop) {
    writeJson(res, 200, { control: controls.view(botId) }, options.corsOrigin);
    return;
  }
  const outcome = controls.stop(botId, actor.id);
  writeJson(
    res,
    200,
    { control: outcome.control, cancelled: outcome.cancelled },
    options.corsOrigin,
  );
}

function allowComputerControl(options: GatewayHttpOptions, botId: string, actor: Device): void {
  if (options.store.memberAccess(actor.id)?.owner === true) {
    options.computerControls?.allow(botId);
  }
}

const browserInputLimiters = new Map<string, RateLimiter>();
function browserInputLimiter(botId: string): RateLimiter {
  let limiter = browserInputLimiters.get(botId);
  if (limiter === undefined) {
    limiter = createRateLimiter(20, 1_000);
    browserInputLimiters.set(botId, limiter);
  }
  return limiter;
}

async function browserInput(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  browser: BrowserDriver,
  botId: string,
): Promise<void> {
  if (!browserInputLimiter(botId).allow()) {
    writeJson(res, 429, rateLimited, options.corsOrigin);
    return;
  }
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const parsed = parseBrowserInput(body.value);
  if (!parsed.success) {
    writeJson(
      res,
      400,
      { error: { code: 'invalid_browser_input', message: 'Browser input is invalid' } },
      options.corsOrigin,
    );
    return;
  }
  try {
    await browser.input(botId, parsed.data);
    writeJson(res, 200, browser.status(botId), options.corsOrigin);
  } catch (error) {
    writeOwnerBrowserError(res, options, error, 'The page did not take that input');
  }
}

async function browserCopy(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  browser: BrowserDriver,
  botId: string,
): Promise<void> {
  if (!browserInputLimiter(botId).allow()) {
    writeJson(res, 429, rateLimited, options.corsOrigin);
    return;
  }
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const parsed = parseBrowserCopyRequest(body.value);
  if (!parsed.success) {
    writeJson(
      res,
      400,
      { error: { code: 'invalid_browser_input', message: 'Browser copy request is invalid' } },
      options.corsOrigin,
    );
    return;
  }
  try {
    const copied = await browser.copy(botId, parsed.data);
    writeJson(res, 200, copied, options.corsOrigin);
  } catch (error) {
    writeOwnerBrowserError(res, options, error, 'The page did not give its selection');
  }
}

async function browserOpen(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  browser: BrowserDriver,
  botId: string,
): Promise<void> {
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const parsed = parseBrowserOpenRequest(body.value);
  if (!parsed.success) {
    writeJson(
      res,
      400,
      { error: { code: 'invalid_url', message: 'Browser URL must be http or https' } },
      options.corsOrigin,
    );
    return;
  }
  try {
    await browser.open(botId, parsed.data.url);
    writeJson(res, 200, browser.status(botId), options.corsOrigin);
  } catch (error) {
    writeOwnerBrowserError(res, options, error, 'The browser did not open that page');
  }
}

function writeOwnerBrowserError(
  res: ServerResponse,
  options: GatewayHttpOptions,
  error: unknown,
  pageFailed: string,
): void {
  const message = error instanceof Error ? error.message : 'The page failed';
  if (message === 'The browser is not taken over') {
    writeJson(res, 409, { error: { code: 'browser_not_taken_over', message } }, options.corsOrigin);
  } else if (message === signingInMessage) {
    writeJson(res, 409, { error: { code: 'browser_signing_in', message } }, options.corsOrigin);
  } else if (message === 'The browser is not signing in') {
    writeJson(res, 409, { error: { code: 'browser_not_signing_in', message } }, options.corsOrigin);
  } else if (message === signInUnavailableMessage) {
    writeJson(
      res,
      409,
      { error: { code: 'browser_sign_in_unsupported', message } },
      options.corsOrigin,
    );
  } else if (message === browserTabChangedMessage) {
    writeJson(res, 409, { error: { code: 'browser_tab_changed', message } }, options.corsOrigin);
  } else if (message === privateTargetMessage || message === 'Browser URL must be http or https') {
    writeJson(res, 400, { error: { code: 'invalid_url', message } }, options.corsOrigin);
  } else if (
    message === 'The browser failed to open' ||
    message.startsWith('The browser failed to open:')
  ) {
    writeJson(res, 502, { error: { code: 'browser_failed', message } }, options.corsOrigin);
  } else {
    writeJson(
      res,
      502,
      { error: { code: 'browser_failed', message: pageFailed } },
      options.corsOrigin,
    );
  }
}

function peerAddress(req: IncomingMessage, options: GatewayHttpOptions): string | undefined {
  return options.peerAddress === undefined ? req.socket.remoteAddress : options.peerAddress(req);
}

function resolveActor(req: IncomingMessage, options: GatewayHttpOptions): Device | null {
  const remoteAddress = peerAddress(req, options);
  const header = req.headers.authorization;
  const authorization = Array.isArray(header) ? header[0] : header;
  const access = authorizePeer({
    remoteAddress,
    authorization,
    token: options.token,
    headers: req.headers,
    trustLoopback: options.trustLoopback,
  });
  const presented = bearerToken(authorization);
  const device = presented === null ? null : options.store.findDeviceByToken(presented);
  if (!device && !access.ok) {
    return null;
  }
  if (presented !== null && device === null && options.store.deadDeviceToken(presented)) {
    return null;
  }
  return device ?? options.store.ensureHostDevice(new Date().toISOString());
}

function resolveSender(req: IncomingMessage, options: GatewayHttpOptions, actor: Device): Device {
  if (actor.id !== hostDeviceId) {
    return actor;
  }
  const identity = namedDevice(req.headers);
  if (identity === null) {
    return actor;
  }
  return options.store.identifyDevice(identity, new Date().toISOString()) ?? actor;
}

function senderDevice(
  body: unknown,
  sender: Device,
  options: GatewayHttpOptions,
): DeviceDescriptor | null {
  return resolveDeviceOrigin({
    hint: isRecord(body) ? body.device : undefined,
    senderId: sender.id,
    computers: options.computers,
  });
}

const deviceIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headerText = (value: string | string[] | undefined): string =>
  (Array.isArray(value) ? (value[0] ?? '') : (value ?? ''))
    .replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

export function namedDevice(headers: IncomingHttpHeaders): DeviceIdentity | null {
  const id = headerText(headers['x-fauve-device-id']);
  const name = headerText(headers['x-fauve-device-name']).slice(0, 40);
  if (!deviceIdPattern.test(id) || name.length === 0) {
    return null;
  }
  const platform = headerText(headers['x-fauve-device-platform']);
  return {
    id,
    name,
    platform:
      platform === 'darwin' || platform === 'linux' || platform === 'ios'
        ? platform
        : platformFromUserAgent(headerText(headers['user-agent'])),
  };
}

function platformFromUserAgent(agent: string): 'darwin' | 'linux' | 'ios' {
  if (/iPhone|iPad|iPod/.test(agent)) {
    return 'ios';
  }
  return /Macintosh|Mac OS X/.test(agent) ? 'darwin' : 'linux';
}

function bearerToken(authorization: string | undefined): string | null {
  const prefix = 'Bearer ';
  if (authorization === undefined || !authorization.startsWith(prefix)) {
    return null;
  }
  const token = authorization.slice(prefix.length);
  if (token.length === 0 || token.trim() !== token) {
    return null;
  }
  return token;
}

async function listSignIns(
  res: ServerResponse,
  options: GatewayHttpOptions,
  agent: string,
): Promise<void> {
  const outcome = (await options.signIns?.list(agent)) ?? { kind: 'unknown' as const };
  writeSignIns(res, options, outcome);
}

async function signInAgent(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  agent: string,
  account: string,
): Promise<void> {
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const parsed = parseAgentSignInRequest(body.value);
  if (!parsed.success) {
    writeJson(res, 400, invalidSignIn, options.corsOrigin);
    return;
  }
  const outcome = (await options.signIns?.signIn(agent, account, parsed.data.key)) ?? {
    kind: 'unknown' as const,
  };
  if (outcome.kind === 'ok' && (agent === 'claude' || agent === 'opencode')) {
    await options.models?.[agent]?.list(true);
  } else if (outcome.kind === 'failed') {
    options.log?.(`agent sign-in failed: ${agent} ${account}`);
  }
  writeSignIns(res, options, outcome);
}

async function finishLogin(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  agent: string,
): Promise<void> {
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const parsed = parseAgentLoginCodeRequest(body.value);
  if (!parsed.success) {
    writeJson(res, 400, invalidSignIn, options.corsOrigin);
    return;
  }
  const outcome = (await options.logins?.finish(agent, parsed.data.code)) ?? {
    kind: 'unknown' as const,
  };
  await loggedLogin(options, agent, outcome);
  writeLogin(res, options, outcome);
}

async function loggedLogin(
  options: GatewayHttpOptions,
  agent: string,
  outcome: AgentLoginOutcome,
): Promise<void> {
  if (outcome.kind === 'signed-in') {
    options.store.clearChannelSignIns(agent);
    options.log?.(`agent login finished: ${agent}`);
    if (isCatalogId(agent)) {
      await options.models?.[agent]?.list(true);
    }
  } else if (outcome.kind === 'failed') {
    options.log?.(
      `agent login failed: ${agent}: ${outcome.message.replace(/[A-Za-z0-9_-]{20,}/g, '***')}`,
    );
  }
}

async function withSignIn(
  provider: ProviderUsage,
  logins: AgentLogins | undefined,
  fresh: boolean,
): Promise<ProviderUsage> {
  const canSignIn = logins?.supports(provider.id) === true;
  if (provider.state === 'ok' || provider.signedIn !== undefined || !canSignIn) {
    return { ...provider, canSignIn };
  }
  if ((await logins.status(provider.id, fresh)) === true) {
    return {
      ...provider,
      signedIn: true,
      state: 'unavailable',
      windows: [],
      message:
        provider.id === 'vibe' || provider.id === 'antigravity' || provider.id === 'grok'
          ? 'Signed in on the host; no usage is reported'
          : 'Signed in on the host; its usage could not be read',
      canSignIn: true,
    };
  }
  return { ...provider, canSignIn: true };
}

function writeLogin(
  res: ServerResponse,
  options: GatewayHttpOptions,
  outcome: AgentLoginOutcome,
): void {
  if (outcome.kind === 'unknown') {
    writeJson(res, 404, signInNotFound, options.corsOrigin);
  } else if (outcome.kind === 'none') {
    writeJson(
      res,
      409,
      {
        error: {
          code: 'no_sign_in',
          message: 'No sign-in is waiting; start it again',
        },
      },
      options.corsOrigin,
    );
  } else if (outcome.kind === 'failed') {
    writeJson(
      res,
      502,
      { error: { code: 'agent_sign_in_failed', message: outcome.message } },
      options.corsOrigin,
    );
  } else if (outcome.kind === 'started') {
    writeJson(
      res,
      200,
      { url: outcome.url, needsCode: outcome.needsCode ?? true, userCode: outcome.userCode },
      options.corsOrigin,
    );
  } else {
    writeJson(res, 200, { signedIn: true }, options.corsOrigin);
  }
}

function writeSignIns(
  res: ServerResponse,
  options: GatewayHttpOptions,
  outcome: SignInOutcome,
): void {
  if (outcome.kind === 'unknown') {
    writeJson(res, 404, signInNotFound, options.corsOrigin);
  } else if (outcome.kind === 'failed') {
    writeJson(
      res,
      502,
      { error: { code: 'agent_sign_in_failed', message: outcome.message } },
      options.corsOrigin,
    );
  } else {
    writeJson(res, 200, { signIns: outcome.signIns }, options.corsOrigin);
  }
}

async function installAgent(
  res: ServerResponse,
  options: GatewayHttpOptions,
  id: string,
): Promise<void> {
  const result = (await options.agents?.install?.(id)) ?? { kind: 'unknown' as const };
  if (result.kind === 'unknown') {
    writeJson(res, 404, agentNotInstallable, options.corsOrigin);
    return;
  }
  if (result.kind === 'prerequisite') {
    options.log?.(`agent install failed: ${id} (no ${result.tool})`);
    writeJson(
      res,
      502,
      { error: { code: 'agent_installer_missing', message: result.message } },
      options.corsOrigin,
    );
    return;
  }
  if (result.kind === 'failed') {
    options.log?.(`agent install failed: ${id}`);
    writeJson(
      res,
      502,
      { error: { code: 'agent_install_failed', message: result.message } },
      options.corsOrigin,
    );
    return;
  }
  if (isCatalogId(id)) options.models?.[id]?.invalidate?.();
  clearProviderUsageCache();
  writeJson(res, 200, { agents: options.agents?.list() ?? [] }, options.corsOrigin);
}

function hostActivity(
  options: GatewayHttpOptions,
  turns: BotTurns,
  jobs: BackgroundJobs | undefined,
): HostActivity {
  const jobCounts = jobs?.runningCounts() ?? new Map<string, number>();
  const ids = new Set([...turns.working(), ...jobCounts.keys()]);
  const golems = [...ids].map((id) => ({
    id,
    name: options.store.getBot(id)?.name ?? 'An agent',
    turns: turns.list(id).length,
    jobs: jobCounts.get(id) ?? 0,
  }));
  return {
    turns: golems.reduce((sum, golem) => sum + golem.turns, 0),
    jobs: golems.reduce((sum, golem) => sum + golem.jobs, 0),
    golems,
  };
}

function requireHost(res: ServerResponse, options: GatewayHttpOptions, actor: Device): boolean {
  if (actor.id === hostDeviceId) {
    return true;
  }
  writeJson(res, 403, hostOnly, options.corsOrigin);
  return false;
}

const loopbackHostNames = new Set(['localhost', '127.0.0.1', '[::1]']);

function hostNameOf(host: string): string | null {
  try {
    return new URL(`http://${host}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function ownHostNames(options: GatewayHttpOptions): Set<string> {
  const names = new Set(loopbackHostNames);
  const tailnet = options.tailscale?.hostname;
  if (typeof tailnet === 'string' && tailnet.length > 0) {
    names.add(tailnet.toLowerCase());
  }
  for (const name of options.hostnames ?? []) {
    names.add(name.toLowerCase());
  }
  if (options.corsOrigin !== '*') {
    try {
      names.add(new URL(options.corsOrigin).hostname.toLowerCase());
    } catch {
      // A malformed configured origin adds no name; the request is judged on its own.
    }
  }
  return names;
}

function isLoopbackPeer(req: IncomingMessage): boolean {
  const peer = req.socket.remoteAddress;
  return peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1';
}

function portOf(host: string | undefined): string | null {
  if (host === undefined) {
    return null;
  }
  try {
    return new URL(`http://${host}`).port || null;
  } catch {
    return null;
  }
}

export function foreignOrigin(req: IncomingMessage, options: GatewayHttpOptions): boolean {
  const host = req.headers.host;
  const hostName = host === undefined ? null : hostNameOf(host);
  if (isLoopbackPeer(req) && (hostName === null || !ownHostNames(options).has(hostName))) {
    return true;
  }
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || origin.length === 0) {
    return false;
  }
  if (origin === options.corsOrigin) {
    return false;
  }
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return true;
  }
  if (url.protocol === 'tauri:') {
    return false;
  }
  if (url.hostname === 'tauri.localhost') {
    return false;
  }
  const ownScheme =
    (req.socket as { encrypted?: boolean }).encrypted !== true || url.protocol === 'https:';
  if (host !== undefined && url.host === host && ownScheme) {
    return false;
  }
  if (!loopbackHostNames.has(url.hostname)) {
    return true;
  }
  return url.port !== '4200' && !(ownScheme && url.port === portOf(host));
}

function ownedDevice(
  res: ServerResponse,
  options: GatewayHttpOptions,
  actor: Device,
  deviceId: string,
): Device | null {
  if (actor.id !== hostDeviceId && actor.id !== deviceId) {
    writeJson(res, 403, hostOnly, options.corsOrigin);
    return null;
  }
  const device = options.store.getDevice(deviceId);
  if (!device) {
    writeJson(res, 404, deviceNotFound, options.corsOrigin);
    return null;
  }
  return device;
}

async function redeemPairing(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
): Promise<void> {
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const raw =
    isRecord(body.value) && typeof body.value.code === 'string'
      ? body.value.code.trim().toUpperCase()
      : '';
  const parsed = parseRedeemPairingRequest({ code: raw });
  if (!parsed.success) {
    writeJson(res, 400, invalidPairing, options.corsOrigin);
    return;
  }
  const now = moment(options).toISOString();
  const taken = options.store.takePairing(parsed.data.code, now);
  if (!taken) {
    writeJson(res, 400, pairingRejected, options.corsOrigin);
    return;
  }
  const token = newDeviceToken();
  const device = options.store.insertDevice(
    {
      id: options.ids(),
      name: taken.name,
      platform: taken.platform,
      role: taken.platform === 'ios' ? 'phone' : 'node',
      createdAt: now,
      revokedAt: null,
      lastSeenAt: null,
    },
    sha256Text(token),
    taken.memberId ?? undefined,
  );
  writeJson(res, 201, { device, token }, options.corsOrigin);
}

const invalidPush: ApiError = {
  error: { code: 'invalid_request', message: 'The push subscription is invalid' },
};
const pushEndpointRefused: ApiError = {
  error: { code: 'invalid_request', message: 'Only a browser push service can be a push endpoint' },
};

async function pushRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  path: string,
  actor: Device,
): Promise<boolean> {
  if (req.method === 'GET' && path === '/v1/push/key') {
    writeJson(res, 200, { publicKey: vapidKeys(options.store).publicKey }, options.corsOrigin);
    return true;
  }
  if (req.method !== 'POST' || path !== '/v1/push/subscriptions') {
    return false;
  }
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return true;
  }
  const parsed = parsePushSubscriptionRequest(body.value);
  if (!parsed.success) {
    writeJson(res, 400, invalidPush, options.corsOrigin);
    return true;
  }
  if (!pushEndpointAllowed(parsed.data.endpoint)) {
    writeJson(res, 400, pushEndpointRefused, options.corsOrigin);
    return true;
  }
  options.store.savePushSubscription({
    endpoint: new URL(parsed.data.endpoint).href,
    deviceId: actor.id,
    p256dh: parsed.data.keys.p256dh,
    auth: parsed.data.keys.auth,
    createdAt: moment(options).toISOString(),
  });
  res.writeHead(204, corsHeaders(options.corsOrigin));
  res.end();
  return true;
}

async function deviceRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  path: string,
  actor: Device,
  access: MemberAccess,
): Promise<boolean> {
  const screenshot = path.match(/^\/v1\/screenshots\/([^/]+)$/);
  if (screenshot && req.method === 'GET') {
    const id = pathId(screenshot);
    const visible =
      access.owner || options.store.screenshotBotIds(id).some((botId) => seesGolem(access, botId));
    if (!visible) {
      writeJson(res, 404, screenshotNotFound, options.corsOrigin);
      return true;
    }
    sendScreenshot(res, options, id);
    return true;
  }
  if (req.method === 'GET' && path === '/v1/tailscale') {
    writeJson(
      res,
      200,
      options.tailscale ?? tailscaleStatus({ FAUVE_TAILSCALE: 'off' }),
      options.corsOrigin,
    );
    return true;
  }
  if (req.method === 'GET' && path === '/v1/devices') {
    if (!requireHost(res, options, actor)) {
      return true;
    }
    writeJson(res, 200, { devices: options.store.listDevices() }, options.corsOrigin);
    return true;
  }
  const creatingPairing = req.method === 'POST' && path === '/v1/pairing';
  const pairing = path.match(/^\/v1\/pairing\/([a-f0-9-]{36})$/i);
  if ((creatingPairing || pairing) && (!access.owner || foreignOrigin(req, options))) {
    writeJson(res, 403, memberForbidden, options.corsOrigin);
    return true;
  }
  if (creatingPairing) {
    await createPairing(req, res, options);
    return true;
  }
  if (pairing && (req.method === 'GET' || req.method === 'DELETE')) {
    const state = options.store.pairingState(
      pathId(pairing),
      moment(options).toISOString(),
      req.method === 'DELETE',
    );
    writeJson(res, 200, { state }, options.corsOrigin);
    return true;
  }
  const commandComplete = path.match(/^\/v1\/devices\/([^/]+)\/commands\/([^/]+)$/);
  const commands = path.match(/^\/v1\/devices\/([^/]+)\/commands$/);
  const heartbeat = path.match(/^\/v1\/devices\/([^/]+)\/heartbeat$/);
  const deviceMatch = path.match(/^\/v1\/devices\/([^/]+)$/);
  if (heartbeat && req.method === 'POST') {
    const device = ownedDevice(res, options, actor, pathId(heartbeat));
    if (!device) {
      return true;
    }
    const seen = options.store.touchDevice(device.id, moment(options).toISOString());
    writeJson(res, 200, seen, options.corsOrigin);
    return true;
  }
  if (commands && req.method === 'GET') {
    const device = ownedDevice(res, options, actor, pathId(commands));
    if (!device) {
      return true;
    }
    writeJson(
      res,
      200,
      { commands: options.store.listPendingCommands(device.id) },
      options.corsOrigin,
    );
    return true;
  }
  if (commandComplete && req.method === 'POST') {
    const device = ownedDevice(res, options, actor, pathId(commandComplete));
    if (!device) {
      return true;
    }
    await completeCommand(req, res, options, device, commandComplete[2] ?? '');
    return true;
  }
  if (deviceMatch && req.method === 'DELETE') {
    if (!requireHost(res, options, actor)) {
      return true;
    }
    const id = pathId(deviceMatch);
    if (id === hostDeviceId) {
      writeJson(res, 403, hostProtected, options.corsOrigin);
      return true;
    }
    const revoked = options.store.revokeDevice(id, moment(options).toISOString());
    if (!revoked) {
      writeJson(res, 404, deviceNotFound, options.corsOrigin);
      return true;
    }
    writeJson(res, 200, revoked, options.corsOrigin);
    return true;
  }
  return false;
}

const computerIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const computerActionLimiters = new Map<string, RateLimiter>();

async function computerRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  path: string,
  actor: Device,
  member: MemberAccess,
): Promise<boolean> {
  const memberDevices = member.owner
    ? null
    : new Set(
        (options.store.getMember(member.memberId)?.devices ?? [])
          .filter((device) => device.revokedAt === null)
          .map((device) => device.id),
      );
  const ownsComputer = (computerId: string): boolean => {
    if (memberDevices === null) {
      return true;
    }
    const deviceId = options.computers?.deviceOf(computerId) ?? null;
    return deviceId !== null && memberDevices.has(deviceId);
  };
  if (req.method === 'GET' && path === '/v1/computers') {
    const computers = (options.computers?.list() ?? []).filter((computer) =>
      ownsComputer(computer.id),
    );
    const host = member.owner ? options.liveDesktop?.computerId() : undefined;
    writeJson(
      res,
      200,
      { computers: computers.map((c) => (c.id === host ? { ...c, liveDesktop: true } : c)) },
      options.corsOrigin,
    );
    return true;
  }
  const match = path.match(
    /^\/v1\/computers\/([^/]+)(?:\/(poll|live|actions|commands\/([^/]+)))?$/,
  );
  if (match === null) {
    return false;
  }
  const computers = options.computers;
  const id = safeDecode(match[1]) ?? '';
  if (computers === undefined || !computerIdPattern.test(id)) {
    writeJson(res, 404, computerNotFound, options.corsOrigin);
    return true;
  }
  const isHost = actor.id === hostDeviceId;
  const route = match[2];
  if (route === 'poll' && req.method === 'POST') {
    const body = await readJson(req, options.bodyLimitBytes);
    if (!body.ok) {
      writeJson(res, body.status, body.error, options.corsOrigin);
      return true;
    }
    const parsed = parseComputerRegistration(body.value);
    if (!parsed.success) {
      writeJson(res, 400, invalidComputer, options.corsOrigin);
      return true;
    }
    if (
      computers.register(
        id,
        actor.id,
        isHost,
        parsed.data,
        resolveSender(req, options, actor).id,
      ) === 'taken'
    ) {
      writeJson(res, 403, computerTaken, options.corsOrigin);
      return true;
    }
    const left = new AbortController();
    res.on('close', () => left.abort());
    if (res.destroyed || req.socket.destroyed) {
      left.abort();
    }
    const commands = await computers.poll(id, options.computerPollMs ?? 25_000, left.signal);
    const features = new URL(req.url ?? '/', 'http://localhost').searchParams;
    for (const command of commands) {
      if (
        (features.get('capture') !== '1' &&
          (command.capture !== undefined || command.expectedScreen)) ||
        (command.sequence && features.get('focus') !== '1')
      ) {
        computers.complete(id, command.id, {
          ok: false,
          message: 'Update this client for sequences or regions. Use individual tools.',
          screenshot: null,
        });
        writeJson(res, 200, { commands: [] }, options.corsOrigin);
        return true;
      }
    }
    if (!res.destroyed) {
      writeJson(res, 200, { commands }, options.corsOrigin);
    }
    return true;
  }
  const commandId = match[3] === undefined ? null : safeDecode(match[3]);
  if (route === 'live' && req.method === 'POST') {
    const live = options.liveDesktop;
    const valid = () =>
      live?.computerId() === id &&
      computers.deviceOf(id) === hostDeviceId &&
      computers.list().some((c) => c.id === id && c.enabled && c.online) &&
      options.store.memberAccess(actor.id)?.owner === true;
    if (!member.owner || !live || !valid()) {
      writeJson(res, 404, computerNotFound, options.corsOrigin);
      return true;
    }
    res.setHeader('cache-control', 'no-store');
    writeJson(
      res,
      200,
      { ticket: live.issue(valid, () => computers.startLive(id)) },
      options.corsOrigin,
    );
    return true;
  }
  if (route === 'actions' && req.method === 'POST') {
    if (!ownsComputer(id)) {
      writeJson(res, 404, computerNotFound, options.corsOrigin);
      return true;
    }
    await computerAction(req, res, options, computers, id);
    return true;
  }
  const access = computers.access(id, actor.id, isHost);
  if (access !== 'ok') {
    writeJson(
      res,
      access === 'missing' ? 404 : 403,
      access === 'missing' ? computerNotFound : hostOnly,
      options.corsOrigin,
    );
    return true;
  }
  if (route === undefined && req.method === 'DELETE') {
    computers.remove(id);
    res.writeHead(204, corsHeaders(options.corsOrigin));
    res.end();
    return true;
  }
  if (commandId !== null && req.method === 'POST') {
    const body = await readJson(req, 6 * 1024 * 1024);
    if (!body.ok) {
      writeJson(res, body.status, body.error, options.corsOrigin);
      return true;
    }
    const parsed = parseComputerResult(body.value);
    const screenshot =
      parsed.success && parsed.data.screenshotPng !== undefined
        ? decodeScreenshotPng(parsed.data.screenshotPng)
        : null;
    if (!parsed.success || (parsed.data.screenshotPng !== undefined && screenshot === null)) {
      writeJson(res, 400, invalidResult, options.corsOrigin);
      return true;
    }
    const taken = computers.complete(id, commandId, {
      ok: parsed.data.ok,
      message: parsed.data.message,
      screenshot,
    });
    if (!taken) {
      writeJson(res, 404, computerCommandNotFound, options.corsOrigin);
      return true;
    }
    res.writeHead(204, corsHeaders(options.corsOrigin));
    res.end();
    return true;
  }
  return false;
}

function extensionOrigin(req: IncomingMessage, options: GatewayHttpOptions): boolean {
  const origin = req.headers.origin;
  const match =
    typeof origin === 'string'
      ? (/^chrome-extension:\/\/([a-p]{32})$/.exec(origin) ??
        /^moz-extension:\/\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(
          origin,
        ))
      : null;
  if (match === null) {
    return false;
  }
  const pinned = options.extensionIds;
  return pinned === undefined || pinned.length === 0 || pinned.includes(match[1] ?? '');
}

async function tabRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  path: string,
  actor: Device,
): Promise<boolean> {
  if (!path.startsWith('/v1/tabs/')) {
    return false;
  }
  const tabs = options.tabs;
  if (tabs === undefined) {
    writeJson(res, 404, notFound, options.corsOrigin);
    return true;
  }
  if (req.method === 'GET' && path === '/v1/tabs/stream') {
    res.writeHead(200, {
      ...corsHeaders(options.corsOrigin),
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    });
    res.write(': open\n\n');
    const golems =
      new URL(req.url ?? '/', 'http://gateway').searchParams.get('golems') === '1' &&
      isLoopbackAddress(peerAddress(req, options)) &&
      !hasProxyHeaders(req.headers);
    const leave = tabs.connect(
      actor.id,
      actor.name,
      {
        send(event) {
          if (res.destroyed || res.writableEnded) {
            throw new Error('The stream is closed');
          }
          res.write(`data: ${JSON.stringify(event)}\n\n`);
        },
      },
      { golems },
    );
    const ping = setInterval(() => {
      if (!res.destroyed && !res.writableEnded) {
        res.write(': ping\n\n');
      }
    }, 10_000);
    res.on('close', () => {
      clearInterval(ping);
      leave();
    });
    return true;
  }
  if (req.method === 'POST' && path === '/v1/tabs/presence') {
    const body = await readJson(req, options.bodyLimitBytes);
    if (!body.ok) {
      writeJson(res, body.status, body.error, options.corsOrigin);
      return true;
    }
    const parsed = parseTabPresence(body.value);
    if (!parsed.success) {
      writeJson(res, 400, invalidTabRequest, options.corsOrigin);
      return true;
    }
    if (!tabs.presence(actor.id, parsed.data)) {
      writeJson(res, 409, tabNotConnected, options.corsOrigin);
      return true;
    }
    res.writeHead(204, corsHeaders(options.corsOrigin));
    res.end();
    return true;
  }
  const golemMatch = path.match(/^\/v1\/tabs\/golem-commands\/([^/]+)$/);
  if (golemMatch !== null && req.method === 'POST') {
    const body = await readJson(req, 1024 * 1024);
    if (!body.ok) {
      writeJson(res, body.status, body.error, options.corsOrigin);
      return true;
    }
    const parsed = parseGolemTabAnswer(body.value);
    const commandId = safeDecode(golemMatch[1] ?? '') ?? '';
    if (!parsed.success) {
      writeJson(res, 400, invalidTabRequest, options.corsOrigin);
      return true;
    }
    if (!tabs.completeGolem(actor.id, commandId, parsed.data)) {
      writeJson(res, 404, tabCommandNotFound, options.corsOrigin);
      return true;
    }
    res.writeHead(204, corsHeaders(options.corsOrigin));
    res.end();
    return true;
  }
  const answerMatch = path.match(/^\/v1\/tabs\/commands\/([^/]+)$/);
  if (answerMatch !== null && req.method === 'POST') {
    const body = await readJson(req, 2 * 1024 * 1024);
    if (!body.ok) {
      writeJson(res, body.status, body.error, options.corsOrigin);
      return true;
    }
    const parsed = parseTabAnswer(body.value);
    const commandId = safeDecode(answerMatch[1] ?? '') ?? '';
    if (!parsed.success) {
      writeJson(res, 400, invalidTabRequest, options.corsOrigin);
      return true;
    }
    if (!tabs.complete(actor.id, commandId, parsed.data)) {
      writeJson(res, 404, tabCommandNotFound, options.corsOrigin);
      return true;
    }
    res.writeHead(204, corsHeaders(options.corsOrigin));
    res.end();
    return true;
  }
  return false;
}

async function computerAction(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  computers: ComputerHub,
  id: string,
): Promise<void> {
  if (computers.access(id, hostDeviceId, true) === 'missing') {
    writeJson(res, 404, computerNotFound, options.corsOrigin);
    return;
  }
  let limiter = computerActionLimiters.get(id);
  if (limiter === undefined) {
    limiter = createRateLimiter(10, 1_000);
    computerActionLimiters.set(id, limiter);
  }
  if (!limiter.allow()) {
    writeJson(res, 429, rateLimited, options.corsOrigin);
    return;
  }
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const parsed = parseComputerActionRequest(body.value);
  if (!parsed.success) {
    writeJson(res, 400, invalidComputer, options.corsOrigin);
    return;
  }
  const outcome = await computers.run(id, parsed.data.action);
  if (outcome.kind === 'unavailable') {
    writeJson(res, 409, computerError('computer_unavailable', outcome.message), options.corsOrigin);
    return;
  }
  if (outcome.kind === 'timeout') {
    writeJson(res, 504, computerError('computer_timeout', outcome.message), options.corsOrigin);
    return;
  }
  const size = outcome.screenshot === null ? null : pngSize(outcome.screenshot);
  writeJson(
    res,
    200,
    {
      ok: outcome.ok,
      message: outcome.message,
      screenshotPng: outcome.screenshot?.toString('base64') ?? null,
      width: size?.width ?? null,
      height: size?.height ?? null,
    },
    options.corsOrigin,
  );
}

async function createPairing(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
): Promise<void> {
  const body = await readJson(req, options.bodyLimitBytes);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const parsed = parseCreatePairingRequest(body.value);
  if (!parsed.success) {
    writeJson(res, 400, invalidPairing, options.corsOrigin);
    return;
  }
  const now = moment(options);
  const code = newPairingCode();
  const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
  const id = options.ids();
  options.store.insertPairing({
    id,
    code,
    name: parsed.data.name,
    platform: parsed.data.platform,
    expiresAt,
  });
  writeJson(
    res,
    201,
    { id, code, expiresAt, name: parsed.data.name, platform: parsed.data.platform },
    options.corsOrigin,
  );
}

async function completeCommand(
  req: IncomingMessage,
  res: ServerResponse,
  options: GatewayHttpOptions,
  device: Device,
  commandId: string,
): Promise<void> {
  const body = await readJson(req, 6 * 1024 * 1024);
  if (!body.ok) {
    writeJson(res, body.status, body.error, options.corsOrigin);
    return;
  }
  const parsed = parseCompleteLocalCommandRequest(body.value);
  if (!parsed.success) {
    writeJson(res, 400, invalidResult, options.corsOrigin);
    return;
  }
  const pending = options.store.findLocalCommand(commandId, device.id);
  if (!pending || pending.status !== 'pending') {
    writeJson(res, 404, deviceNotFound, options.corsOrigin);
    return;
  }
  const screenshotId = storeScreenshot(options, pending.content, parsed.data.screenshotPng);
  if (screenshotId === 'invalid') {
    writeJson(res, 400, invalidScreenshot, options.corsOrigin);
    return;
  }
  const command = options.store.completeLocalCommand(commandId, device.id, parsed.data.result);
  if (!command) {
    writeJson(res, 404, deviceNotFound, options.corsOrigin);
    return;
  }
  options.store.appendMessage({
    id: options.ids(),
    botId: command.botId,
    role: 'assistant',
    content: `Ran on ${device.name}: ${command.result ?? parsed.data.result}`,
    createdAt: options.clock().toISOString(),
    sourceDeviceId: null,
    screenshotId,
  });
  writeJson(res, 200, command, options.corsOrigin);
}

function storeScreenshot(
  options: GatewayHttpOptions,
  content: string,
  encoded: string | undefined,
): string | null | 'invalid' {
  const needs = needsDeviceScreenshot(parseDoCommand(content).kind);
  if (encoded === undefined) {
    return needs ? 'invalid' : null;
  }
  const png = decodeScreenshotPng(encoded);
  if (!png) {
    return 'invalid';
  }
  const root = options.screenshotsRoot ?? path.join(tmpdir(), 'fauve-screenshots');
  mkdirSync(root, { recursive: true });
  const id = options.ids();
  const file = path.resolve(root, `${id}.png`);
  if (!file.startsWith(`${path.resolve(root)}${path.sep}`)) {
    return 'invalid';
  }
  writeFileSync(file, png);
  return id;
}

function sentOwnerFiles(body: Readonly<Record<string, unknown>>): OwnerFile[] | 'invalid' {
  if (body.attachment !== undefined && body.attachments !== undefined) {
    return 'invalid';
  }
  if (body.attachments !== undefined) {
    const parsed = parseOwnerFiles(body.attachments);
    return parsed.success ? parsed.data : 'invalid';
  }
  if (body.attachment !== undefined) {
    const parsed = parseOwnerFile(body.attachment);
    return parsed.success ? [parsed.data] : 'invalid';
  }
  return [];
}

const liveWithFiles = liveRequestSchema.extend({ attachments: ownerFilesSchema.optional() });

function channelFiles(options: GatewayHttpOptions) {
  return {
    storeFile: (file: OwnerFile): MessageAttachment | 'invalid' => {
      const stored = storeSentFiles(options, [file]);
      return stored === 'invalid' ? 'invalid' : (stored[0] ?? 'invalid');
    },
    dropFile: (file: MessageAttachment) =>
      removeAttachment(attachmentsRoot(options), file.id, file.token),
  };
}

function storeSentFiles(
  options: GatewayHttpOptions,
  files: readonly OwnerFile[],
): MessageAttachment[] | 'invalid' {
  const stored: MessageAttachment[] = [];
  for (const file of files) {
    const kept = storeChatOwnerFile({
      root: attachmentsRoot(options),
      id: options.ids(),
      token: newAttachmentToken(),
      name: file.name,
      mimeType: file.mimeType,
      bytes: Buffer.from(file.dataBase64, 'base64'),
    });
    if (kept === null) {
      for (const done of stored) {
        removeAttachment(attachmentsRoot(options), done.id, done.token);
      }
      return 'invalid';
    }
    stored.push(kept);
  }
  return stored;
}

function screenshotFile(options: GatewayHttpOptions, id: string): string | null {
  if (!uuidPattern.test(id)) {
    return null;
  }
  const root = path.resolve(options.screenshotsRoot ?? path.join(tmpdir(), 'fauve-screenshots'));
  const file = path.resolve(root, `${id}.png`);
  return file.startsWith(`${root}${path.sep}`) ? file : null;
}

const sketchBodyBytes = 14 * 1024 * 1024;

function removeScreenshot(options: GatewayHttpOptions, id: string): void {
  if (options.store.screenshotBotIds(id).length > 0 || options.store.sketchPictureInUse(id)) {
    return;
  }
  const file = screenshotFile(options, id);
  if (file !== null) {
    rmSync(file, { force: true });
  }
}

function screenshotReader(options: GatewayHttpOptions): (id: string) => Buffer | null {
  return (id) => {
    const file = screenshotFile(options, id);
    return file === null ? null : readFileSync(file);
  };
}

function attachmentsRoot(options: GatewayHttpOptions): string {
  return options.attachmentsRoot ?? path.join(tmpdir(), 'fauve-attachments');
}

function sendAttachment(
  res: ServerResponse,
  options: GatewayHttpOptions,
  id: string | null,
  token: string,
  download: boolean,
  range?: string,
): void {
  const root = attachmentsRoot(options);
  const meta = id === null ? null : readAttachmentMeta(root, id, token);
  const bytes = id === null || meta === null ? null : readAttachmentBytes(root, id, token);
  if (meta === null || bytes === null) {
    writeJson(res, 404, attachmentNotFound, options.corsOrigin);
    return;
  }
  const served = servedAttachment(meta);
  const inline = !download && served.inline;
  const piece = byteRange(range, bytes.length);
  if (piece === 'unsatisfiable') {
    res.writeHead(416, {
      ...corsHeaders(options.corsOrigin),
      'content-range': `bytes */${bytes.length}`,
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
    });
    res.end();
    return;
  }
  const body = piece === null ? bytes : bytes.subarray(piece.start, piece.end + 1);
  res.writeHead(piece === null ? 200 : 206, {
    ...corsHeaders(options.corsOrigin),
    'content-type': served.contentType,
    'content-length': body.length,
    'accept-ranges': 'bytes',
    ...(piece === null
      ? {}
      : { 'content-range': `bytes ${piece.start}-${piece.end}/${bytes.length}` }),
    'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${attachmentFileName(served.fileName)}"; filename*=UTF-8''${attachmentFileNameStar(served.fileName)}`,
    'content-security-policy': attachmentPolicy(served.contentType),
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
  });
  res.end(body);
}

function attachmentPolicy(contentType: string): string {
  return contentType === 'application/pdf' ||
    contentType.startsWith('video/') ||
    contentType.startsWith('audio/')
    ? "frame-ancestors 'none'"
    : "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; frame-ancestors 'none'; sandbox";
}

function attachmentFileName(name: string): string {
  const safe = name.replace(/[^\x20-\x7e]|["\\]/g, '_').slice(0, 100);
  return safe.length > 0 ? safe : 'file';
}

function attachmentFileNameStar(name: string): string {
  return encodeURIComponent(name.slice(0, 100).replace(/[/\\\uD800-\uDFFF]/gu, '_')).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function sendScreenshot(res: ServerResponse, options: GatewayHttpOptions, id: string): void {
  const file = screenshotFile(options, id);
  if (file === null) {
    writeJson(res, 404, screenshotNotFound, options.corsOrigin);
    return;
  }
  let bytes: Buffer;
  try {
    bytes = readFileSync(file);
  } catch {
    writeJson(res, 404, screenshotNotFound, options.corsOrigin);
    return;
  }
  res.writeHead(200, {
    ...corsHeaders(options.corsOrigin),
    'content-type': 'image/png',
    'content-length': bytes.length,
  });
  res.end(bytes);
}

function writeBrowserChange(
  res: ServerResponse,
  options: GatewayHttpOptions,
  botId: string,
  action: 'takeover' | 'release',
): void {
  try {
    if (action === 'takeover') {
      options.browser?.takeover(botId);
    } else {
      options.browser?.release(botId);
    }
    writeJson(res, 200, options.browser?.status(botId), options.corsOrigin);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The browser is closed';
    const code =
      message === 'The browser is not taken over'
        ? 'browser_not_taken_over'
        : message === signingInMessage
          ? 'browser_signing_in'
          : 'browser_closed';
    writeJson(res, 409, { error: { code, message } }, options.corsOrigin);
  }
}
