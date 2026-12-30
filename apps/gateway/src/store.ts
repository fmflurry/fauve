import { createAgendaStore } from './agenda-store.js';
import { createCompanionPresets } from './companion-presets.js';
import { createUserPlugins, type UserPlugins } from './user-plugins.js';
import { createShoppingStore, type ShoppingStore } from './shopping-store.js';
import { createBrowserSources } from './browser-sources.js';
import { createSttStore } from './stt-store.js';
import { createAutonomyStore } from './autonomy-store.js';
import { createAutomationStore } from './automation-store.js';
import { createFollowUps } from './follow-ups.js';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { isUint8Array } from 'node:util/types';
import {
  contextCompactSchema,
  companionResultsLimit,
  type CompanionReadChange,
  golemTemplates,
  usageRetentionDefaultDays,
  mcpServerMaxCount,
  messageReactions,
  notificationLevels,
  defaultGolemCapabilities,
  golemCapabilities,
  normalizeGolemCapabilities,
  retiredGolemCapabilities,
  type GolemCapability,
  isOffice365StoredSignInState,
  parseBotAppearance,
  parseMacAutomationAccess,
  parseMcpServer,
  parseDeviceDescriptor,
  parseMessageAttachments,
  parseUpdateBotRequest,
  parseUpdateServerSettingsRequest,
  ownerMemberId,
  secretsMax,
  secretComputers,
  secretHosts,
  hookSecretName,
  hookSecretPrefix,
  sharedMcpScope,
  type SaveSecretRequest,
  type SecretView,
  type AllowRule,
  type Approval,
  type ApprovalAudit,
  type Bot,
  type BotAppearance,
  type BotLayout,
  type ChatMessage,
  type CompanionResult,
  type Device,
  type LocalCommand,
  type MacAutomationAccess,
  type McpServer,
  type MessageAttachment,
  type MessageReaction,
  type NotificationLevel,
  type ProviderFallbackEntry,
  type Routine,
  type HookRun,
  type RoutineRun,
  type RoutineRunResult,
  type UpdateServerSettingsRequest,
  withoutInterfaces,
  type DeviceDescriptor,
} from '@fauve/shared';
import { sha256Text } from './device-crypto.js';
import { createBoardStore, prepareBoardSchema, type BoardStore } from './board-store.js';
import { createSketchStore, prepareSketchSchema, type SketchStore } from './sketch-store.js';
import { createChannelStore, prepareChannelSchema, type ChannelStore } from './channel-store.js';
import { boardsWithChannels, followProjectGolems } from './project-channel.js';
import { createSessionStore, prepareSessionSchema, type SessionStore } from './session-store.js';
import { createContextStore, prepareContextSchema, type ContextStore } from './context-store.js';
import {
  createTokenUsageStore,
  prepareTokenUsageSchema,
  type TokenUsageStore,
} from './token-usage-store.js';
import { createUsageStore, prepareUsageSchema, type UsageStore } from './usage-store.js';
import { createMemberStore, prepareMemberSchema, type MemberStore } from './member-store.js';
import { createRecapStore, type RecapStore } from './recap-store.js';
import type { McpOAuthTokens } from './mcp-oauth.js';
import { parseContextHashes, type ContextHashes } from './turn-context.js';
import type { StoredOffice365SignIn } from './office365.js';

export type NewReaction = {
  readonly messageId: string;
  readonly content: string;
  readonly reactions: readonly MessageReaction[];
  readonly removed?: readonly MessageReaction[];
};

export type VapidKeys = { readonly publicKey: string; readonly privateKey: string };

export type PushSubscriptionRow = {
  readonly endpoint: string;
  readonly deviceId: string;
  readonly p256dh: string;
  readonly auth: string;
  readonly createdAt: string;
};

export type ApprovalFilter = {
  botId?: string;
  status?: Approval['status'];
};

export type RoutineEdit = Pick<Routine, 'name' | 'schedule' | 'prompt' | 'quiet'> & {
  readonly nextRunAt?: string | null;
};

export type RoutineRunStart = {
  readonly queued?: boolean;
  readonly id: string;
  readonly routineId: string;
  readonly botId: string;
  readonly startedAt: string;
};

export type NewBot = Pick<Bot, 'id' | 'name' | 'createdAt'> &
  Partial<
    Pick<
      Bot,
      | 'templateId'
      | 'pinned'
      | 'group'
      | 'description'
      | 'contextCompactAt'
      | 'contextAutoCompact'
      | 'capabilities'
    >
  >;

export type BotPatch = {
  name?: string;
  pinned?: boolean;
  group?: string | null;
  description?: string | null;
  appearance?: BotAppearance | null;
  agent?: string | null;
  model?: string | null;
  effort?: string | null;
  notificationLevel?: NotificationLevel;
  notificationGuidance?: string | null;
  providerFallback?: boolean | null;
  providerFallbacks?: readonly ProviderFallbackEntry[] | null;
  orchestration?: boolean | null;
  contextCompactAt?: number | null;
  contextAutoCompact?: boolean;
  capabilities?: readonly GolemCapability[];
  readAt?: string | null;
};

export const skillIdleDays = 14;
const dayMs = 24 * 60 * 60 * 1000;

export type SkillRow = {
  name: string;
  body: string;
  learned?: true;
  learnedBy?: string;
  global?: true;
  uses?: number;
  lastUsedAt?: string;
};

export type LearnSkillOutcome =
  | 'learned'
  | 'updated'
  | 'taken'
  | 'disabled'
  | { readonly outcome: 'replaced'; readonly replaced: string };

export type FormSecret = {
  readonly value: string;
  readonly hosts: readonly string[];
  readonly computers: readonly string[];
};

export type SecretBinding = {
  readonly hosts: readonly string[];
  readonly computers: readonly string[];
};

export type SaveSecretOutcome =
  | { ok: true; created: boolean; secret: SecretView }
  | { ok: false; reason: 'needs_value' | 'unknown_golem' | 'limit' };

type StoreParts = MemberStore &
  RecapStore &
  BoardStore & {
    readonly agenda: ReturnType<typeof createAgendaStore>;
    readonly shopping: ShoppingStore;
    readonly userPlugins: UserPlugins;
  } & SketchStore &
  SessionStore &
  ChannelStore &
  ContextStore &
  TokenUsageStore &
  UsageStore;

export type BotStore = StoreParts & {
  readonly companionPresets: ReturnType<typeof createCompanionPresets>;
  readonly browserSources: ReturnType<typeof createBrowserSources>;
  readonly stt: ReturnType<typeof createSttStore>;
  readonly automation: ReturnType<typeof createAutomationStore>;
  readonly followUps: ReturnType<typeof createFollowUps>;
  readonly autonomy: ReturnType<typeof createAutonomyStore>;
  pruneUsage(now: Date): number;
  createBot(bot: NewBot): Bot;
  createBotWithSkill(
    bot: NewBot & {
      appearance?: BotAppearance | null;
      servers?: readonly string[];
      channels?: readonly { id: string; noticeId: string }[];
    },
    skill: { name: string; body: string | null },
    routine?: Omit<Routine, 'hookPath' | 'botId'>,
  ): Bot;
  saveAndEnableSkill(botId: string, skill: { name: string; body: string; createdAt: string }): void;
  updateBot(id: string, patch: BotPatch): Bot | null;
  listBots(): Bot[];
  listSections(): string[];
  saveLayout(layout: BotLayout): boolean;
  deleteBot(id: string): { screenshotIds: string[]; attachments: MessageAttachment[] } | null;
  getBot(id: string): Bot | null;
  appendMessage(message: ChatMessage, voiceCallId?: string): ChatMessage;
  priorVoiceQuestions(messageId: string): string[];
  listMessages(botId: string, sessionId?: string): ChatMessage[] | null;
  recentSessionMessages(
    botId: string,
    beforeId: string,
    sinceIso: string,
    limit: number,
  ): ChatMessage[];
  onBotChange(listener: (botId: string) => void): () => void;
  onContextChange(listener: (botId: string) => void): () => void;
  onApprovalChange(listener: (approval: Approval) => void): () => void;
  insertApproval(approval: Approval): Approval;
  getApproval(id: string): Approval | null;
  listApprovals(filter?: ApprovalFilter): Approval[];
  saveApprovalIfPending(approval: Approval): boolean;
  insertAllowRule(rule: AllowRule): AllowRule;
  findAllowRule(botId: string, action: string): AllowRule | null;
  appendAudit(event: ApprovalAudit): ApprovalAudit;
  listAudit(approvalId: string): ApprovalAudit[];
  appendComputerControlAudit(event: ComputerControlAudit): ComputerControlAudit;
  listComputerControlAudit(botId: string): ComputerControlAudit[];
  computerControlStopped(botId: string): boolean;
  readMemory(botId: string): { text: string; updatedAt: string | null } | null;
  writeMemory(botId: string, text: string, updatedAt: string): boolean;
  readSharedMemory(): { text: string; updatedAt: string | null };
  writeSharedMemory(text: string, updatedAt: string): void;
  readSettings(): UpdateServerSettingsRequest;
  settingsIntact(): boolean;
  writeSettings(patch: UpdateServerSettingsRequest): void;
  readCoderTargets(): unknown;
  writeCoderTargets(value: unknown): void;
  readHostMcpServers(): unknown;
  writeHostMcpServers(servers: unknown): void;
  writeDefaultAgent(patch: UpdateServerSettingsRequest, dropModels: boolean): string[];
  saveSkill(skill: { name: string; body: string; createdAt: string }): void;
  listSkills(): SkillRow[];
  listLearnedSkills(botId: string): string[];
  learnSkill(
    botId: string,
    skill: { name: string; body: string; createdAt: string },
    maxPerBot: number,
  ): LearnSkillOutcome;
  enableSkill(botId: string, name: string, at?: string): boolean;
  listSkillBots(name: string): string[];
  disableSkill(botId: string, name: string): boolean;
  setSkillGlobal(name: string, global: boolean): boolean;
  deleteSkill(name: string): boolean;
  listEnabledSkills(botId: string): SkillRow[];
  recordSkillUses(botId: string, names: readonly string[], at: string): string[];
  deleteIdleLearnedSkills(before: string): { name: string; body: string; learnedBy: string }[];
  listMcpServers(botId: string): McpServer[];
  listMcpOff(botId: string): string[];
  setSharedMcpEnabled(botId: string, name: string, enabled: boolean): boolean;
  saveMcpServer(botId: string, server: McpServer): boolean;
  setMcpAskEachTool(botId: string, name: string, askEachTool: boolean): boolean;
  readAppleAppsAccess(): { access: MacAutomationAccess; checkedAt: string } | null;
  writeAppleAppsAccess(access: MacAutomationAccess, checkedAt: string): void;
  readConnectorSignIn(connectorId: string): StoredOffice365SignIn | null;
  writeConnectorSignIn(connectorId: string, value: StoredOffice365SignIn): void;
  clearConnectorSignIn(connectorId: string): void;
  deleteMcpServer(botId: string, name: string): boolean;
  listSecrets(): SecretView[];
  saveSecret(name: string, request: SaveSecretRequest, at: string): SaveSecretOutcome;
  deleteSecret(name: string): boolean;
  secretValuesFor(botId: string): Map<string, string>;
  redactableSecretsFor(botId: string): Map<string, string>;
  /** Every secret that this golem was not granted. */
  secretsKeptFrom(botId: string): Map<string, string>;
  saveGolemSecret(
    botId: string,
    name: string,
    value: string,
    binding: SecretBinding,
    at: string,
    keepGrants?: boolean,
  ): SaveSecretOutcome;
  formSecretsFor(botId: string): Map<string, FormSecret>;
  readMcpOAuth(botId: string, name: string): McpOAuthTokens | null;
  saveMcpOAuth(botId: string, name: string, tokens: McpOAuthTokens): void;
  deleteMcpOAuth(botId: string, name: string): void;
  insertRoutine(routine: Omit<Routine, 'hookPath' | 'signed'>, hookSecret?: string): Routine;
  setHookSecret(routineId: string, secret: string, at: string): boolean;
  hookSecret(routineId: string): string | null;
  listRoutines(botId: string): Routine[] | null;
  getRoutine(id: string): Routine | null;
  updateRoutine(id: string, fields: RoutineEdit): Routine | null;
  listDueRoutines(nowIso: string): Routine[];
  markRoutineRun(id: string, nextRunAt: string | null): void;
  routineLastRun(id: string): string | null;
  setRoutineLastRun(id: string, at: string): void;
  deleteRoutine(id: string): void;
  startRoutineRun(run: RoutineRunStart): void;
  finishRoutineRun(
    id: string,
    result: RoutineRunResult,
    output: string,
    finishedAt: string,
    observation?: { value: number; met: boolean } | null,
    replyIds?: readonly string[],
  ): void;
  companionResults(since: string, folder?: 'new' | 'read'): CompanionResult[];
  setCompanionResultsRead(change: CompanionReadChange, since: string, at: string): boolean;
  failedRoutineCounts(): ReadonlyMap<string, number>;
  listRoutineRuns(routineId: string): RoutineRun[];
  getRoutineRun(routineId: string, runId: string): HookRun | null;
  failUnfinishedRoutineRuns(output: string, finishedAt: string): number;
  deleteMessage(id: string): void;
  getMessage(botId: string, id: string): ChatMessage | null;
  earlierAnswers(botId: string, beforeId: string, replyToId: string | null): string[];
  deleteBotMessage(botId: string, id: string): boolean;
  setReactions(
    botId: string,
    id: string,
    reactions: readonly MessageReaction[],
  ): ChatMessage | null;
  takeNewReactions(botId: string): NewReaction[];
  reactionsUnseen(botId: string, id: string): boolean;
  ensureHostDevice(nowIso: string): Device;
  identifyDevice(identity: DeviceIdentity, nowIso: string): Device | null;
  insertDevice(device: Device, tokenHash: string, memberId?: string): Device;
  listDevices(): Device[];
  getDevice(id: string): Device | null;
  findDeviceByToken(token: string): Device | null;
  deadDeviceToken(token: string): boolean;
  revokeDevice(id: string, revokedAt: string): Device | null;
  touchDevice(id: string, seenAt: string): Device | null;
  readVapidKeys(): VapidKeys | null;
  writeVapidKeys(keys: VapidKeys): void;
  savePushSubscription(subscription: PushSubscriptionRow): void;
  deletePushSubscription(endpoint: string): boolean;
  listPushSubscriptions(): PushSubscriptionRow[];
  insertPairing(pairing: {
    id: string;
    code: string;
    name: string;
    platform: 'darwin' | 'linux' | 'ios';
    expiresAt: string;
    memberId?: string;
  }): void;
  pairingState(id: string, nowIso: string, cancel: boolean): 'pending' | 'paired' | 'expired';
  takePairing(
    code: string,
    nowIso: string,
  ): { name: string; platform: 'darwin' | 'linux' | 'ios'; memberId: string | null } | null;
  insertLocalCommand(command: LocalCommand): LocalCommand;
  listPendingCommands(deviceId: string): LocalCommand[];
  findLocalCommand(id: string, deviceId: string): LocalCommand | null;
  completeLocalCommand(id: string, deviceId: string, result: string): LocalCommand | null;
  messageSeq(id: string): number | null;
  listContextRows(
    botId: string,
    seq: number,
    limit: number,
  ): { seq: number; role: 'user' | 'assistant'; content: string }[];
  listMessagesAfter(
    botId: string,
    seq: number,
    limit: number,
  ): (ChatMessage & { readonly seq: number })[];
  listSessionMessagesAfter(
    botId: string,
    sessionId: string,
    seq: number,
    limit: number,
  ): (ChatMessage & { readonly seq: number })[];
  agentGeneration(botId: string): number | null;
  getAgentSession(botId: string, agent: string | null): AgentSession | null;
  saveAgentSession(
    botId: string,
    agent: string | null,
    generation: number,
    session: AgentSession,
    sessionAgent?: string | null,
  ): void;
  clearAgentSession(botId: string, generation: number): void;
  forgetAgentSessions(): number;
  golemsWithoutCapabilities(): string[];
  golemActivity(botId: string): { replied: boolean; actions: string[] };
  recordChatRequest(botId: string, requestId: string, messageId: string, createdAt: string): void;
  appendRequestMessage(message: ChatMessage, requestId: string, voiceCallId?: string): ChatMessage;
  voiceCompletion(
    botId: string,
    deviceId: string,
    callId: string,
    requestId: string,
  ): string | null | undefined;
  voiceResult(
    botId: string,
    deviceId: string,
    callId: string,
    requestId: string,
  ): { id: string; question: string; answer: string } | null;
  recentVoiceWork(botId: string, deviceId: string, callId: string): string[];
  voiceSession(messageId: string): string | null | undefined;
  getChatRequest(botId: string, requestId: string): ChatRequest | null;
  requestOfMessage(botId: string, messageId: string): string | null;
  finishChatRequest(botId: string, requestId: string, replyId: string | null): void;
  claimChatRequest(botId: string, requestId: string): boolean;
  listUnfinishedChatRequests(sinceIso: string): (ChatRequest & { readonly botId: string })[];
  close(): void;
};

export type ChatRequest = {
  readonly requestId: string;
  readonly messageId: string;
  readonly replyId: string | null;
  readonly finished: boolean;
  readonly resumed: boolean;
};

export type AgentSession = {
  readonly id: string;
  readonly seenSeq: number | null;
  readonly replySeq: number | null;
  readonly startedSeq?: number | null;
  readonly usedTokens?: number | null;
  readonly lastTurnAt?: string | null;
  readonly instructionsHash?: string | null;
  readonly contextHashes?: ContextHashes | null;
};

export const hostDeviceId = '00000000-0000-4000-8000-000000000001';

export type DeviceIdentity = {
  readonly id: string;
  readonly name: string;
  readonly platform: Device['platform'];
};

export const routineRunsKept = 20;
export const routineRunListLimit = 10;

type Row = Record<string, SQLOutputValue>;

function integer(row: Row, key: string): number {
  const value = row[key];
  if (typeof value === 'number' && Number.isInteger(value)) {
    return value;
  }
  if (typeof value === 'bigint') {
    return Number(value);
  }
  throw new Error(`Expected an integer for ${key}`);
}

function text(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== 'string') {
    throw new Error(`Expected text for ${key}`);
  }
  return value;
}

function usage(row: Row): { uses?: number; lastUsedAt?: string } {
  return row['uses'] == null || integer(row, 'uses') === 0
    ? {}
    : { uses: integer(row, 'uses'), lastUsedAt: text(row, 'last_used_at') };
}

function nullable(row: Row, key: string): string | null {
  const value = row[key];
  if (value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new Error(`Expected text for ${key}`);
  }
  return value;
}

function bit(row: Row, key: string): boolean {
  const value = row[key];
  if (value === 1) {
    return true;
  }
  if (value === 0 || value === null) {
    return false;
  }
  throw new Error(`Expected a flag for ${key}`);
}

function compactAt(row: Row): number | null {
  const value = row['context_compact_at'];
  const parsed = contextCompactSchema.safeParse(typeof value === 'bigint' ? Number(value) : value);
  return parsed.success ? parsed.data : null;
}

function optionalFlag(row: Row, key: string): boolean | null {
  return row[key] === null ? null : bit(row, key);
}

function notificationLevel(row: Row): NotificationLevel {
  const stored = nullable(row, 'notification_level');
  return notificationLevels.find((level) => level === stored) ?? 'full';
}

function appearance(row: Row): BotAppearance | null {
  const stored = nullable(row, 'appearance');
  if (stored === null) {
    return null;
  }
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {
    return null;
  }
  const parsed = parseBotAppearance(value);
  return parsed.success ? parsed.data : null;
}

export function messagePreview(content: string): string {
  const flat = withoutInterfaces(content).replace(/\s+/g, ' ').trim();
  if (flat.length <= 80) {
    return flat;
  }
  return `${flat.slice(0, 79)}…`;
}

function dropRetiredCapabilities(db: DatabaseSync): void {
  const rows = db
    .prepare(
      'SELECT id, capabilities FROM bots WHERE capabilities IS NOT NULL AND capabilities LIKE \'%"tab"%\'',
    )
    .all();
  const update = db.prepare('UPDATE bots SET capabilities = ? WHERE id = ?');
  for (const row of rows) {
    const stored = nullable(row, 'capabilities');
    let parsed: unknown;
    try {
      parsed = JSON.parse(stored ?? '');
    } catch {
      continue;
    }
    if (Array.isArray(parsed) && parsed.some((value) => retiredGolemCapabilities.includes(value))) {
      update.run(JSON.stringify(normalizeGolemCapabilities(parsed)), text(row, 'id'));
    }
  }
}

function storedCapabilities(value: string | null): GolemCapability[] {
  if (value === null) {
    return [...golemCapabilities];
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? normalizeGolemCapabilities(parsed) : [...golemCapabilities];
  } catch {
    return [...golemCapabilities];
  }
}

function toBot(row: Row): Bot {
  const lastAt = nullable(row, 'last_at');
  const readAt = nullable(row, 'last_read_at');
  const content = nullable(row, 'last_content');
  const preview = content === null ? '' : messagePreview(content);
  return {
    id: text(row, 'id'),
    name: text(row, 'name'),
    createdAt: text(row, 'created_at'),
    pinned: bit(row, 'pinned'),
    group: nullable(row, 'group_name'),
    description: nullable(row, 'description'),
    ...(nullable(row, 'template_id') ? { templateId: text(row, 'template_id') } : {}),
    appearance: appearance(row),
    agent: nullable(row, 'agent'),
    model: nullable(row, 'model'),
    effort: nullable(row, 'effort'),
    notificationLevel: notificationLevel(row),
    notificationGuidance: nullable(row, 'notification_guidance'),
    providerFallback: optionalFlag(row, 'provider_fallback'),
    providerFallbacks: fallbackList(nullable(row, 'provider_fallbacks')),
    orchestration: optionalFlag(row, 'orchestration'),
    contextCompactAt: compactAt(row),
    contextAutoCompact: row['context_auto_compact'] !== 0,
    capabilities: storedCapabilities(nullable(row, 'capabilities')),
    lastMessage: preview.length > 0 ? preview : null,
    unread: lastAt !== null && (readAt === null || lastAt > readAt),
    lastMessageAt: lastAt,
    position: integer(row, 'position'),
  };
}

function fallbackList(stored: string | null): ProviderFallbackEntry[] | null {
  if (stored === null) {
    return null;
  }
  try {
    const parsed = parseUpdateBotRequest({ providerFallbacks: JSON.parse(stored) });
    return parsed.success ? (parsed.data.providerFallbacks ?? null) : null;
  } catch {
    return null;
  }
}

export function sameSection(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

const unknownBot = new Error('Unknown bot in the layout');

function toApproval(row: Row): Approval {
  const riskLevel = text(row, 'risk_level');
  const status = text(row, 'status');
  if (riskLevel !== 'low' && riskLevel !== 'medium' && riskLevel !== 'high') {
    throw new Error(`Unknown risk level: ${riskLevel}`);
  }
  if (
    status !== 'pending' &&
    status !== 'approved' &&
    status !== 'denied' &&
    status !== 'expired'
  ) {
    throw new Error(`Unknown approval status: ${status}`);
  }
  return {
    id: text(row, 'id'),
    botId: text(row, 'bot_id'),
    action: text(row, 'action'),
    riskLevel,
    argsSummary: text(row, 'args_summary'),
    status,
    createdAt: text(row, 'created_at'),
    expiresAt: text(row, 'expires_at'),
    decidedAt: nullable(row, 'decided_at'),
  };
}

function toAllowRule(row: Row): AllowRule {
  return {
    id: text(row, 'id'),
    botId: text(row, 'bot_id'),
    action: text(row, 'action'),
    createdAt: text(row, 'created_at'),
  };
}

function storedHosts(value: unknown): string[] {
  if (typeof value !== 'string') {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((host) => typeof host === 'string') : [];
  } catch {
    return [];
  }
}

export type ComputerControlAudit = {
  readonly id: string;
  readonly botId: string;
  readonly kind: 'stopped' | 'allowed';
  readonly computerId: string | null;
  readonly computerName: string | null;
  readonly detail: string;
  readonly createdAt: string;
};

function toComputerControlAudit(row: Row): ComputerControlAudit {
  const kind = text(row, 'kind');
  if (kind !== 'stopped' && kind !== 'allowed') {
    throw new Error(`Unknown computer control kind: ${kind}`);
  }
  const computerId = row['computer_id'];
  const computerName = row['computer_name'];
  return {
    id: text(row, 'id'),
    botId: text(row, 'bot_id'),
    kind,
    computerId: typeof computerId === 'string' ? computerId : null,
    computerName: typeof computerName === 'string' ? computerName : null,
    detail: text(row, 'detail'),
    createdAt: text(row, 'created_at'),
  };
}

function toAudit(row: Row): ApprovalAudit {
  const kind = text(row, 'kind');
  if (
    kind !== 'requested' &&
    kind !== 'approved' &&
    kind !== 'denied' &&
    kind !== 'expired' &&
    kind !== 'allowed_by_rule' &&
    kind !== 'allowed_autonomous'
  ) {
    throw new Error(`Unknown audit kind: ${kind}`);
  }
  return {
    id: text(row, 'id'),
    approvalId: text(row, 'approval_id'),
    botId: text(row, 'bot_id'),
    kind,
    detail: text(row, 'detail'),
    createdAt: text(row, 'created_at'),
  };
}

const hookSecretNameSql = `'${hookSecretPrefix}' || upper(replace(id, '-', ''))`;
const isHookSecretSql = `substr(name, 1, ${hookSecretPrefix.length}) = '${hookSecretPrefix}'`;
const hookSecretOrphan = `${isHookSecretSql} AND name NOT IN (SELECT ${hookSecretNameSql} FROM routines WHERE kind = 'webhook')`;

function toRoutine(row: Row): Routine {
  const id = text(row, 'id');
  const kind = text(row, 'kind');
  if (kind !== 'cron' && kind !== 'webhook') {
    throw new Error(`Unknown routine kind: ${kind}`);
  }
  const quiet = row['quiet'];
  const once = row['once'];
  const signed = row['hook_signed'];
  return {
    id,
    botId: text(row, 'bot_id'),
    name: text(row, 'name'),
    kind,
    schedule: nullable(row, 'schedule'),
    prompt: text(row, 'prompt'),
    quiet: quiet === 1 || quiet === 1n,
    ...(once === 1 || once === 1n ? { once: true } : {}),
    hookPath: kind === 'webhook' ? `/v1/hooks/${id}` : null,
    ...(kind === 'webhook' ? { signed: signed === 1 || signed === 1n } : {}),
    createdAt: text(row, 'created_at'),
    nextRunAt: nullable(row, 'next_run_at'),
  };
}

function toHookRun(row: Row): HookRun {
  const result = nullable(row, 'result');
  const status = result ?? 'running';
  if (status !== 'running' && status !== 'kept' && status !== 'quiet' && status !== 'failed') {
    throw new Error(`Unknown routine run result: ${status}`);
  }
  return {
    id: text(row, 'id'),
    routineId: text(row, 'routine_id'),
    status,
    startedAt: text(row, 'started_at'),
    finishedAt: nullable(row, 'finished_at'),
    output: nullable(row, 'output') ?? '',
  };
}

function toRoutineRun(row: Row): RoutineRun {
  const result = text(row, 'result');
  if (result !== 'kept' && result !== 'quiet' && result !== 'failed') {
    throw new Error(`Unknown routine run result: ${result}`);
  }
  return {
    id: text(row, 'id'),
    routineId: text(row, 'routine_id'),
    startedAt: text(row, 'started_at'),
    finishedAt: text(row, 'finished_at'),
    result,
    output: text(row, 'output'),
  };
}

// Routine output provenance is internal. Clients use origin to identify prompts only.
function toMessage(row: Row): ChatMessage {
  const role = text(row, 'role');
  const shoppingListId = nullable(row, 'shopping_list_id');
  const boardId = nullable(row, 'board_id');
  if (role !== 'user' && role !== 'assistant') {
    throw new Error(`Unknown message role: ${role}`);
  }
  return {
    id: text(row, 'id'),
    botId: text(row, 'bot_id'),
    role,
    content: text(row, 'content'),
    createdAt: text(row, 'created_at'),
    sourceDeviceId: nullable(row, 'source_device_id'),
    screenshotId: nullable(row, 'screenshot_id'),
    ...(shoppingListId ? { shoppingListId } : {}),
    ...(boardId ? { boardId } : {}),
    ...(nullable(row, 'origin') === 'voice' ? { spoken: true as const } : {}),
    ...messageExtras(
      nullable(row, 'reply_to_id'),
      parseReactions(nullable(row, 'reactions')),
      parseAttachments(nullable(row, 'attachments')),
      role === 'user' ? nullable(row, 'origin') : null,
      nullable(row, 'session_id'),
      readDevice(nullable(row, 'device')),
    ),
  };
}

function readDevice(value: string | null): DeviceDescriptor | null {
  if (value === null) {
    return null;
  }
  try {
    return parseDeviceDescriptor(JSON.parse(value));
  } catch {
    return null;
  }
}

function storedDevice(device: DeviceDescriptor | undefined): string | null {
  const parsed = device === undefined ? null : parseDeviceDescriptor(device);
  return parsed === null ? null : JSON.stringify(parsed);
}

function messageExtras(
  replyToId: string | null | undefined,
  reactions: readonly MessageReaction[] | undefined,
  attachments: readonly MessageAttachment[] | undefined,
  origin: string | null | undefined,
  sessionId: string | null | undefined,
  device: DeviceDescriptor | null | undefined = null,
): Pick<
  ChatMessage,
  'replyToId' | 'reactions' | 'attachments' | 'origin' | 'sessionId' | 'device'
> {
  return {
    ...(replyToId ? { replyToId } : {}),
    ...(reactions && reactions.length > 0 ? { reactions: [...reactions] } : {}),
    ...(attachments && attachments.length > 0 ? { attachments: [...attachments] } : {}),
    ...(origin === 'routine' ? { origin } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(device ? { device } : {}),
  };
}

function parseAttachments(raw: string | null): MessageAttachment[] {
  if (raw === null) {
    return [];
  }
  try {
    const parsed = parseMessageAttachments(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function parseReactions(raw: string | null): MessageReaction[] {
  if (raw === null) {
    return [];
  }
  const parsed: unknown = JSON.parse(raw);
  return Array.isArray(parsed)
    ? parsed.filter((value): value is MessageReaction =>
        (messageReactions as readonly unknown[]).includes(value),
      )
    : [];
}

function toDevice(row: Row): Device {
  const platform = text(row, 'platform');
  const role = text(row, 'role');
  if (platform !== 'host' && platform !== 'darwin' && platform !== 'linux' && platform !== 'ios') {
    throw new Error(`Unknown device platform: ${platform}`);
  }
  if (role !== 'node' && role !== 'phone') {
    throw new Error(`Unknown device role: ${role}`);
  }
  return {
    id: text(row, 'id'),
    name: text(row, 'name'),
    platform,
    role,
    createdAt: text(row, 'created_at'),
    revokedAt: nullable(row, 'revoked_at'),
    lastSeenAt: nullable(row, 'last_seen_at'),
  };
}

function toLocalCommand(row: Row): LocalCommand {
  const status = text(row, 'status');
  if (status !== 'pending' && status !== 'done' && status !== 'failed') {
    throw new Error(`Unknown local command status: ${status}`);
  }
  return {
    id: text(row, 'id'),
    deviceId: text(row, 'device_id'),
    botId: text(row, 'bot_id'),
    content: text(row, 'content'),
    status,
    result: nullable(row, 'result'),
    createdAt: text(row, 'created_at'),
  };
}

function pairedPlatform(value: string): 'darwin' | 'linux' | 'ios' {
  if (value === 'darwin' || value === 'linux' || value === 'ios') {
    return value;
  }
  throw new Error(`Unknown paired platform: ${value}`);
}

export function openBotStore(dbPath: string): BotStore {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -16000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS bots (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL REFERENCES bots(id),
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      source_device_id TEXT,
      screenshot_id TEXT,
      attachments TEXT
    );
    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL REFERENCES bots(id),
      action TEXT NOT NULL,
      risk_level TEXT NOT NULL,
      args_summary TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      decided_at TEXT
    );
    CREATE TABLE IF NOT EXISTS allow_rules (
      id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL REFERENCES bots(id),
      action TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (bot_id, action)
    );
    CREATE TABLE IF NOT EXISTS approval_audit (
      id TEXT PRIMARY KEY,
      approval_id TEXT NOT NULL REFERENCES approvals(id),
      bot_id TEXT NOT NULL REFERENCES bots(id),
      kind TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS computer_control_audit (
      id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL REFERENCES bots(id),
      kind TEXT NOT NULL,
      computer_id TEXT,
      computer_name TEXT,
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS computer_control_audit_bot
      ON computer_control_audit (bot_id, created_at);
    CREATE TABLE IF NOT EXISTS memories (
      bot_id TEXT PRIMARY KEY REFERENCES bots(id),
      text TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    -- One document of facts every bot reads, next to each bot's own memory.
    CREATE TABLE IF NOT EXISTS shared_memory (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      text TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    -- Server-wide settings a client stored, as one JSON object.
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      value TEXT NOT NULL
    );
    -- The last Apple apps Automation answer, so a paired phone reads it without osascript.
    CREATE TABLE IF NOT EXISTS apple_apps_access (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      access TEXT NOT NULL,
      checked_at TEXT NOT NULL
    );
    -- The last Microsoft 365 sign-in answer, so a client reads it without spawning the CLI.
    CREATE TABLE IF NOT EXISTS connector_sign_in (
      connector_id TEXT PRIMARY KEY,
      state TEXT NOT NULL,
      account TEXT,
      message TEXT,
      checked_at TEXT NOT NULL
    ) WITHOUT ROWID;
    -- Host MCP servers saved from Settings, as one JSON array. Tokens are not in it.
    CREATE TABLE IF NOT EXISTS coder_targets (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS host_mcp (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS skills (
      name TEXT PRIMARY KEY,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bot_skills (
      bot_id TEXT NOT NULL REFERENCES bots(id),
      name TEXT NOT NULL REFERENCES skills(name),
      PRIMARY KEY (bot_id, name)
    );
    -- How often a bot's reply named a skill on a USED SKILL line, and when it last did (ADR 0099).
    CREATE TABLE IF NOT EXISTS skill_uses (
      bot_id TEXT NOT NULL REFERENCES bots(id),
      name TEXT NOT NULL REFERENCES skills(name),
      uses INTEGER NOT NULL,
      last_used_at TEXT NOT NULL,
      PRIMARY KEY (bot_id, name)
    );
    CREATE INDEX IF NOT EXISTS skill_uses_name ON skill_uses (name);
    -- A bot's first and latest counted USED SKILL lines: the sweep trusts a bot's silence about a
    -- skill only while that bot still reports others.
    CREATE TABLE IF NOT EXISTS skill_reporters (
      bot_id TEXT PRIMARY KEY REFERENCES bots(id),
      first_reported_at TEXT NOT NULL,
      last_reported_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mcp_oauth (
      bot_id TEXT NOT NULL REFERENCES bots(id),
      name TEXT NOT NULL,
      tokens TEXT NOT NULL,
      PRIMARY KEY (bot_id, name)
    );
    CREATE TABLE IF NOT EXISTS bot_mcp_servers (
      bot_id TEXT NOT NULL REFERENCES bots(id),
      name TEXT NOT NULL,
      command TEXT NOT NULL,
      args TEXT NOT NULL,
      PRIMARY KEY (bot_id, name)
    );
    -- The server-wide MCP servers and their sign-ins, shaped like the per-bot tables with scope
    -- (always 'shared', sharedMcpScope) where bot_id goes, so the same statements serve both.
    CREATE TABLE IF NOT EXISTS shared_mcp_servers (
      scope TEXT NOT NULL,
      name TEXT NOT NULL,
      command TEXT NOT NULL,
      args TEXT NOT NULL,
      remote TEXT,
      ask_each_tool INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (scope, name)
    );
    CREATE TABLE IF NOT EXISTS shared_mcp_oauth (
      scope TEXT NOT NULL,
      name TEXT NOT NULL,
      tokens TEXT NOT NULL,
      PRIMARY KEY (scope, name)
    );
    CREATE TABLE IF NOT EXISTS bot_mcp_off (
      bot_id TEXT NOT NULL REFERENCES bots(id),
      name TEXT NOT NULL,
      PRIMARY KEY (bot_id, name)
    );
    -- The secrets vault (ADR 0128): a value the owner stored, granted to every golem or to some.
    CREATE TABLE IF NOT EXISTS secrets (
      name TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      all_golems INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS secret_grants (
      name TEXT NOT NULL REFERENCES secrets(name),
      bot_id TEXT NOT NULL REFERENCES bots(id),
      PRIMARY KEY (name, bot_id)
    );
    CREATE TABLE IF NOT EXISTS routines (
      id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL REFERENCES bots(id),
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      schedule TEXT,
      prompt TEXT NOT NULL,
      quiet INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      next_run_at TEXT,
      once INTEGER NOT NULL DEFAULT 0,
      hook_signed INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS routine_runs (
      id TEXT PRIMARY KEY,
      routine_id TEXT NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
      bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      result TEXT,
      output TEXT
    );
    CREATE INDEX IF NOT EXISTS routine_runs_routine ON routine_runs (routine_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS approvals_bot_status ON approvals (bot_id, status);
    CREATE INDEX IF NOT EXISTS routines_bot ON routines (bot_id);
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      platform TEXT NOT NULL,
      role TEXT NOT NULL,
      token_hash TEXT,
      created_at TEXT NOT NULL,
      revoked_at TEXT,
      last_seen_at TEXT
    );
    CREATE TABLE IF NOT EXISTS pairing_codes (
      id TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      platform TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      consumed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS local_commands (
      id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL REFERENCES devices(id),
      bot_id TEXT NOT NULL REFERENCES bots(id),
      content TEXT NOT NULL,
      status TEXT NOT NULL,
      result TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agent_sessions (
      bot_id TEXT PRIMARY KEY REFERENCES bots(id) ON DELETE CASCADE,
      agent TEXT,
      session_id TEXT NOT NULL
    );
  `);
  if (
    !db
      .prepare('PRAGMA table_info(skills)')
      .all()
      .some((row) => text(row, 'name') === 'learned_by')
  ) {
    db.exec('ALTER TABLE skills ADD COLUMN learned_by TEXT');
  }
  if (
    !db
      .prepare('PRAGMA table_info(skills)')
      .all()
      .some((row) => text(row, 'name') === 'refreshed_at')
  ) {
    db.exec('ALTER TABLE skills ADD COLUMN refreshed_at TEXT');
  }
  if (
    !db
      .prepare('PRAGMA table_info(skills)')
      .all()
      .some((row) => text(row, 'name') === 'global')
  ) {
    db.exec('ALTER TABLE skills ADD COLUMN global INTEGER NOT NULL DEFAULT 0');
  }
  if (
    !db
      .prepare('PRAGMA table_info(routines)')
      .all()
      .some((row) => text(row, 'name') === 'last_run_at')
  ) {
    db.exec('ALTER TABLE routines ADD COLUMN last_run_at TEXT');
  }
  if (
    !db
      .prepare('PRAGMA table_info(routines)')
      .all()
      .some((row) => text(row, 'name') === 'once')
  ) {
    db.exec('ALTER TABLE routines ADD COLUMN once INTEGER NOT NULL DEFAULT 0');
  }
  if (
    !db
      .prepare('PRAGMA table_info(routines)')
      .all()
      .some((row) => text(row, 'name') === 'hook_signed')
  ) {
    db.exec('ALTER TABLE routines ADD COLUMN hook_signed INTEGER NOT NULL DEFAULT 0');
  }
  const runColumns = db.prepare('PRAGMA table_info(routine_runs)').all();
  if (!runColumns.some((row) => text(row, 'name') === 'reply_ids')) {
    db.exec('ALTER TABLE routine_runs ADD COLUMN reply_ids TEXT');
  }
  if (!runColumns.some((row) => text(row, 'name') === 'read_at')) {
    db.exec('ALTER TABLE routine_runs ADD COLUMN read_at TEXT');
  }
  if (!runColumns.some((row) => text(row, 'name') === 'unread_at')) {
    db.exec('ALTER TABLE routine_runs ADD COLUMN unread_at TEXT');
  }
  db.exec(
    'CREATE INDEX IF NOT EXISTS routine_runs_read ON routine_runs(read_at DESC) WHERE read_at IS NOT NULL',
  );
  const secretColumns = db.prepare('PRAGMA table_info(secrets)').all();
  if (!secretColumns.some((row) => text(row, 'name') === 'origin')) {
    db.exec("ALTER TABLE secrets ADD COLUMN origin TEXT NOT NULL DEFAULT 'owner'");
  }
  if (!secretColumns.some((row) => text(row, 'name') === 'hosts')) {
    db.exec('ALTER TABLE secrets ADD COLUMN hosts TEXT');
  }
  if (!secretColumns.some((row) => text(row, 'name') === 'computers')) {
    db.exec('ALTER TABLE secrets ADD COLUMN computers TEXT');
  }
  db.exec(`
    DELETE FROM secret_grants WHERE ${hookSecretOrphan};
    DELETE FROM secrets WHERE ${hookSecretOrphan};
  `);
  const messageColumns = db.prepare('PRAGMA table_info(messages)').all();
  if (!messageColumns.some((row) => text(row, 'name') === 'source_device_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN source_device_id TEXT');
  }
  if (!messageColumns.some((row) => text(row, 'name') === 'screenshot_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN screenshot_id TEXT');
  }
  if (!messageColumns.some((row) => text(row, 'name') === 'shopping_list_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN shopping_list_id TEXT');
  }
  if (!messageColumns.some((row) => text(row, 'name') === 'reply_to_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN reply_to_id TEXT');
  }
  if (!messageColumns.some((row) => text(row, 'name') === 'reactions')) {
    db.exec('ALTER TABLE messages ADD COLUMN reactions TEXT');
  }
  if (!messageColumns.some((row) => text(row, 'name') === 'reactions_seen')) {
    db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE messages ADD COLUMN reactions_seen TEXT;
      UPDATE messages SET reactions_seen = reactions WHERE reactions IS NOT NULL;
      COMMIT;
    `);
  }
  if (!messageColumns.some((row) => text(row, 'name') === 'attachments')) {
    db.exec('ALTER TABLE messages ADD COLUMN attachments TEXT');
  }
  if (!messageColumns.some((row) => text(row, 'name') === 'origin')) {
    db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE messages ADD COLUMN origin TEXT;
      UPDATE messages SET origin = 'routine'
       WHERE role = 'user' AND EXISTS (
         SELECT 1 FROM routines r
          WHERE r.bot_id = messages.bot_id AND length(r.prompt) > 0
            AND (messages.content = r.prompt
              OR substr(messages.content, 1, length(r.prompt) + 1) = r.prompt || char(10)));
      COMMIT;
    `);
  }
  if (!messageColumns.some((row) => text(row, 'name') === 'seq')) {
    db.exec('ALTER TABLE messages ADD COLUMN seq INTEGER');
  }
  db.exec(`
    UPDATE messages SET seq = (SELECT COALESCE(MAX(seq), 0) FROM messages) + rowid WHERE seq IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS messages_seq ON messages (seq);
    CREATE INDEX IF NOT EXISTS messages_bot_seq ON messages (bot_id, seq);
    CREATE INDEX IF NOT EXISTS messages_bot_time ON messages (bot_id, created_at, seq);
    CREATE INDEX IF NOT EXISTS messages_unseen_reactions ON messages (bot_id, seq)
      WHERE reactions IS NOT reactions_seen;
    CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS chat_requests (
      bot_id TEXT NOT NULL,
      request_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      reply_id TEXT,
      finished INTEGER NOT NULL DEFAULT 0,
      resumed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      PRIMARY KEY (bot_id, request_id)
    );
    CREATE INDEX IF NOT EXISTS chat_requests_open ON chat_requests (finished, created_at);
    CREATE INDEX IF NOT EXISTS chat_requests_created ON chat_requests (created_at);
    CREATE TABLE IF NOT EXISTS vapid_keys (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      public_key TEXT NOT NULL,
      private_key TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      device_id TEXT NOT NULL REFERENCES devices(id),
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    INSERT INTO counters (name, value) SELECT 'message_seq', COALESCE(MAX(seq), 0) FROM messages WHERE true
      ON CONFLICT(name) DO UPDATE SET value = max(value, excluded.value);
    CREATE TRIGGER IF NOT EXISTS messages_seq_counter AFTER INSERT ON messages BEGIN
      UPDATE counters SET value = NEW.seq WHERE name = 'message_seq' AND value < NEW.seq;
    END;
  `);
  const sessionColumns = db.prepare('PRAGMA table_info(agent_sessions)').all();
  if (!sessionColumns.some((row) => text(row, 'name') === 'seen_seq')) {
    db.exec('ALTER TABLE agent_sessions ADD COLUMN seen_seq INTEGER');
  }
  if (!sessionColumns.some((row) => text(row, 'name') === 'reply_seq')) {
    db.exec('ALTER TABLE agent_sessions ADD COLUMN reply_seq INTEGER');
  }
  if (!sessionColumns.some((row) => text(row, 'name') === 'started_seq')) {
    db.exec('ALTER TABLE agent_sessions ADD COLUMN started_seq INTEGER');
  }
  if (!sessionColumns.some((row) => text(row, 'name') === 'used_tokens')) {
    db.exec('ALTER TABLE agent_sessions ADD COLUMN used_tokens INTEGER');
  }
  if (!sessionColumns.some((row) => text(row, 'name') === 'last_turn_at')) {
    db.exec('ALTER TABLE agent_sessions ADD COLUMN last_turn_at TEXT');
  }
  if (!sessionColumns.some((row) => text(row, 'name') === 'instructions_hash')) {
    db.exec('ALTER TABLE agent_sessions ADD COLUMN instructions_hash TEXT');
  }
  if (!sessionColumns.some((row) => text(row, 'name') === 'context_hashes')) {
    db.exec('ALTER TABLE agent_sessions ADD COLUMN context_hashes TEXT');
  }
  prepareContextSchema(db);
  prepareTokenUsageSchema(db);
  const mcpColumns = db.prepare('PRAGMA table_info(bot_mcp_servers)').all();
  if (!mcpColumns.some((row) => text(row, 'name') === 'remote')) {
    db.exec('ALTER TABLE bot_mcp_servers ADD COLUMN remote TEXT');
  }
  if (!mcpColumns.some((row) => text(row, 'name') === 'ask_each_tool')) {
    db.exec('ALTER TABLE bot_mcp_servers ADD COLUMN ask_each_tool INTEGER NOT NULL DEFAULT 0');
  }
  const botColumns = db.prepare('PRAGMA table_info(bots)').all();
  if (!botColumns.some((row) => text(row, 'name') === 'pinned')) {
    db.exec('ALTER TABLE bots ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0');
  }
  if (!botColumns.some((row) => text(row, 'name') === 'group_name')) {
    db.exec('ALTER TABLE bots ADD COLUMN group_name TEXT');
  }
  if (!botColumns.some((row) => text(row, 'name') === 'last_read_at')) {
    db.exec('ALTER TABLE bots ADD COLUMN last_read_at TEXT');
  }
  if (!botColumns.some((row) => text(row, 'name') === 'description')) {
    db.exec('ALTER TABLE bots ADD COLUMN description TEXT');
  }
  if (!botColumns.some((row) => text(row, 'name') === 'appearance')) {
    db.exec('ALTER TABLE bots ADD COLUMN appearance TEXT');
  }
  if (!botColumns.some((row) => text(row, 'name') === 'agent')) {
    db.exec('ALTER TABLE bots ADD COLUMN agent TEXT');
  }
  if (!botColumns.some((row) => text(row, 'name') === 'model')) {
    db.exec('ALTER TABLE bots ADD COLUMN model TEXT');
  }
  if (!botColumns.some((row) => text(row, 'name') === 'effort')) {
    db.exec('ALTER TABLE bots ADD COLUMN effort TEXT');
  }
  if (!botColumns.some((row) => text(row, 'name') === 'notification_level')) {
    db.exec("ALTER TABLE bots ADD COLUMN notification_level TEXT NOT NULL DEFAULT 'full'");
  }
  if (!botColumns.some((row) => text(row, 'name') === 'notification_guidance')) {
    db.exec('ALTER TABLE bots ADD COLUMN notification_guidance TEXT');
  }
  if (!botColumns.some((row) => text(row, 'name') === 'provider_fallback')) {
    db.exec('ALTER TABLE bots ADD COLUMN provider_fallback INTEGER');
  }
  if (!botColumns.some((row) => text(row, 'name') === 'provider_fallbacks')) {
    db.exec('ALTER TABLE bots ADD COLUMN provider_fallbacks TEXT');
  }
  if (!botColumns.some((row) => text(row, 'name') === 'orchestration')) {
    db.exec('ALTER TABLE bots ADD COLUMN orchestration INTEGER');
  }
  if (!botColumns.some((row) => text(row, 'name') === 'context_compact_at')) {
    db.exec('ALTER TABLE bots ADD COLUMN context_compact_at INTEGER');
  }
  if (!botColumns.some((row) => text(row, 'name') === 'context_auto_compact')) {
    db.exec('ALTER TABLE bots ADD COLUMN context_auto_compact INTEGER NOT NULL DEFAULT 1');
  }
  if (!botColumns.some((row) => text(row, 'name') === 'capabilities')) {
    db.exec('ALTER TABLE bots ADD COLUMN capabilities TEXT');
  }
  dropRetiredCapabilities(db);
  if (
    !db
      .prepare('PRAGMA table_info(messages)')
      .all()
      .some((row) => text(row, 'name') === 'session_id')
  ) {
    db.exec('ALTER TABLE messages ADD COLUMN session_id TEXT');
  }
  if (
    !db
      .prepare('PRAGMA table_info(messages)')
      .all()
      .some((row) => text(row, 'name') === 'device')
  ) {
    db.exec('ALTER TABLE messages ADD COLUMN device TEXT');
  }
  db.exec(
    `CREATE INDEX IF NOT EXISTS messages_session ON messages (session_id, seq)
     WHERE session_id IS NOT NULL`,
  );
  if (!messageColumns.some((row) => text(row, 'name') === 'board_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN board_id TEXT');
  }
  if (!messageColumns.some((row) => text(row, 'name') === 'voice_call_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN voice_call_id TEXT');
  }
  db.exec(`CREATE INDEX IF NOT EXISTS messages_voice_call ON messages
    (bot_id, source_device_id, voice_call_id, seq) WHERE voice_call_id IS NOT NULL`);
  const sessionSearch = prepareSessionSchema(db);
  if (!botColumns.some((row) => text(row, 'name') === 'position')) {
    db.exec('ALTER TABLE bots ADD COLUMN position INTEGER NOT NULL DEFAULT 0');
  }
  db.exec('CREATE TABLE IF NOT EXISTS sections (name TEXT PRIMARY KEY, position INTEGER NOT NULL)');
  if (!botColumns.some((row) => text(row, 'name') === 'agent_generation')) {
    db.exec('ALTER TABLE bots ADD COLUMN agent_generation INTEGER NOT NULL DEFAULT 0');
  }

  if (!botColumns.some((row) => text(row, 'name') === 'template_id'))
    db.exec('ALTER TABLE bots ADD COLUMN template_id TEXT');
  if (!botColumns.some((row) => text(row, 'name') === 'restricted_mcp'))
    db.exec('ALTER TABLE bots ADD COLUMN restricted_mcp INTEGER NOT NULL DEFAULT 0');
  const botSelect = `b.id, b.template_id, b.name, b.created_at, b.pinned, b.position, b.group_name, b.description, b.appearance, b.agent, b.model, b.effort, b.notification_level, b.notification_guidance, b.provider_fallback, b.provider_fallbacks, b.orchestration, b.context_compact_at, b.context_auto_compact, b.capabilities, b.last_read_at,
      (SELECT content FROM messages m WHERE m.bot_id = b.id AND m.origin IS NOT 'voice' ORDER BY m.created_at DESC, m.seq DESC LIMIT 1) AS last_content,
      (SELECT created_at FROM messages m WHERE m.bot_id = b.id AND m.origin IS NOT 'voice' ORDER BY m.created_at DESC, m.seq DESC LIMIT 1) AS last_at`;
  const insertBot = db.prepare(
    `INSERT INTO bots (id, name, created_at, pinned, group_name, description, context_compact_at,
       context_auto_compact, capabilities, template_id, position)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position) + 1, 0) FROM bots))`,
  );
  const selectBots = db.prepare(
    `SELECT ${botSelect} FROM bots b ORDER BY b.position ASC, b.created_at ASC, b.id ASC`,
  );
  const selectBot = db.prepare(`SELECT ${botSelect} FROM bots b WHERE b.id = ?`);
  const updatePinned = db.prepare(
    'UPDATE bots SET pinned = ?, position = (SELECT COALESCE(MAX(position) + 1, 0) FROM bots) WHERE id = ?',
  );
  const updateGroup = db.prepare(
    'UPDATE bots SET group_name = ?, position = (SELECT COALESCE(MAX(position) + 1, 0) FROM bots) WHERE id = ?',
  );
  const selectStoredSections = db.prepare('SELECT name FROM sections ORDER BY position, name');
  const selectGroupNames = db.prepare(
    'SELECT DISTINCT group_name FROM bots WHERE group_name IS NOT NULL ORDER BY group_name',
  );
  const deleteSections = db.prepare('DELETE FROM sections');
  const selectBotScreenshots = db.prepare(
    'SELECT screenshot_id FROM messages WHERE bot_id = ? AND screenshot_id IS NOT NULL',
  );
  const selectBotAttachments = db.prepare(
    'SELECT attachments FROM messages WHERE bot_id = ? AND attachments IS NOT NULL',
  );
  const deleteBotRows = [
    'DELETE FROM approval_audit WHERE bot_id = ?',
    'DELETE FROM computer_control_audit WHERE bot_id = ?',
    'DELETE FROM approval_audit WHERE approval_id IN (SELECT id FROM approvals WHERE bot_id = ?)',
    'DELETE FROM approvals WHERE bot_id = ?',
    'DELETE FROM allow_rules WHERE bot_id = ?',
    'DELETE FROM chat_requests WHERE bot_id = ?',
    'DELETE FROM messages WHERE bot_id = ?',
    ...(sessionSearch ? ['DELETE FROM session_archive_fts WHERE bot_id = ?'] : []),
    'DELETE FROM memories WHERE bot_id = ?',
    'DELETE FROM bot_skills WHERE bot_id = ?',
    'DELETE FROM skill_uses WHERE bot_id = ?',
    'DELETE FROM skill_reporters WHERE bot_id = ?',
    'DELETE FROM skill_uses WHERE name IN (SELECT name FROM skills WHERE learned_by = ? AND name NOT IN (SELECT name FROM bot_skills))',
    'DELETE FROM skills WHERE learned_by = ? AND name NOT IN (SELECT name FROM bot_skills)',
    'UPDATE skills SET learned_by = NULL WHERE learned_by = ?',
    'DELETE FROM bot_mcp_servers WHERE bot_id = ?',
    'DELETE FROM mcp_oauth WHERE bot_id = ?',
    'DELETE FROM bot_mcp_off WHERE bot_id = ?',
    `DELETE FROM secret_grants WHERE name IN (SELECT ${hookSecretNameSql} FROM routines WHERE bot_id = ?)`,
    `DELETE FROM secrets WHERE name IN (SELECT ${hookSecretNameSql} FROM routines WHERE bot_id = ?)`,
    'DELETE FROM secret_grants WHERE bot_id = ?',
    'DELETE FROM routines WHERE bot_id = ?',
    'DELETE FROM local_commands WHERE bot_id = ?',
    'DELETE FROM agent_sessions WHERE bot_id = ?',
    'DELETE FROM golem_context WHERE bot_id = ?',
    'DELETE FROM bots WHERE id = ?',
  ].map((sql) => db.prepare(sql));
  const insertSection = db.prepare('INSERT INTO sections (name, position) VALUES (?, ?)');
  const placeBot = db.prepare(
    'UPDATE bots SET pinned = ?, group_name = ?, position = ? WHERE id = ?',
  );
  const updateDescription = db.prepare('UPDATE bots SET description = ? WHERE id = ?');
  const updateName = db.prepare('UPDATE bots SET name = ? WHERE id = ?');
  const updateAppearance = db.prepare('UPDATE bots SET appearance = ? WHERE id = ?');
  const updateModel = db.prepare('UPDATE bots SET model = ? WHERE id = ?');
  const updateEffort = db.prepare('UPDATE bots SET effort = ? WHERE id = ?');
  const updateNotificationLevel = db.prepare('UPDATE bots SET notification_level = ? WHERE id = ?');
  const updateCapabilities = db.prepare('UPDATE bots SET capabilities = ? WHERE id = ?');
  const selectReplied = db.prepare(
    "SELECT 1 FROM messages WHERE bot_id = ? AND role = 'assistant' LIMIT 1",
  );
  const selectApprovalActions = db.prepare(
    'SELECT DISTINCT action FROM approvals WHERE bot_id = ? ORDER BY action',
  );
  const selectUndecidedCapabilities = db.prepare(
    'SELECT id FROM bots WHERE capabilities IS NULL ORDER BY created_at, id',
  );
  const updateNotificationGuidance = db.prepare(
    'UPDATE bots SET notification_guidance = ? WHERE id = ?',
  );
  const updateProviderFallback = db.prepare('UPDATE bots SET provider_fallback = ? WHERE id = ?');
  const updateOrchestration = db.prepare('UPDATE bots SET orchestration = ? WHERE id = ?');
  const updateCompactAt = db.prepare('UPDATE bots SET context_compact_at = ? WHERE id = ?');
  const updateAutoCompact = db.prepare('UPDATE bots SET context_auto_compact = ? WHERE id = ?');
  const updateProviderFallbacks = db.prepare('UPDATE bots SET provider_fallbacks = ? WHERE id = ?');
  const updateAgent = db.prepare(
    'UPDATE bots SET agent = ?, agent_generation = agent_generation + 1 WHERE id = ?',
  );
  const selectGeneration = db.prepare('SELECT agent_generation FROM bots WHERE id = ?');
  const selectDefaultAgentBots = db.prepare('SELECT id FROM bots WHERE agent IS NULL');
  const bumpDefaultAgentBots = db.prepare(
    'UPDATE bots SET agent_generation = agent_generation + 1 WHERE agent IS NULL',
  );
  const clearDefaultAgentModels = db.prepare(
    'UPDATE bots SET model = NULL, effort = NULL WHERE agent IS NULL',
  );
  const deleteDefaultAgentRules = db.prepare(
    "DELETE FROM allow_rules WHERE substr(action, 1, 11) = 'agent_tool_' AND bot_id IN (SELECT id FROM bots WHERE agent IS NULL)",
  );
  const deleteAgentRules = db.prepare(
    "DELETE FROM allow_rules WHERE bot_id = ? AND substr(action, 1, 11) = 'agent_tool_'",
  );
  const deleteAgentSession = db.prepare('DELETE FROM agent_sessions WHERE bot_id = ?');
  const deleteAgentSessionOf = db.prepare(
    'DELETE FROM agent_sessions WHERE bot_id = ? AND EXISTS (SELECT 1 FROM bots WHERE id = ? AND agent_generation = ?)',
  );
  const selectAgentSession = db.prepare(
    `SELECT session_id, seen_seq, reply_seq, started_seq, used_tokens, last_turn_at,
       instructions_hash, context_hashes
     FROM agent_sessions WHERE bot_id = ? AND agent IS ?`,
  );
  const upsertAgentSession = db.prepare(
    `INSERT INTO agent_sessions
       (bot_id, agent, session_id, seen_seq, reply_seq, started_seq, used_tokens, last_turn_at,
        instructions_hash, context_hashes)
     SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM bots
     WHERE id = ? AND agent IS ? AND agent_generation = ?
     ON CONFLICT(bot_id) DO UPDATE SET agent = excluded.agent, session_id = excluded.session_id,
       seen_seq = excluded.seen_seq, reply_seq = excluded.reply_seq,
       started_seq = COALESCE(agent_sessions.started_seq, excluded.started_seq),
       used_tokens = excluded.used_tokens, last_turn_at = excluded.last_turn_at,
       instructions_hash = excluded.instructions_hash, context_hashes = excluded.context_hashes`,
  );
  const changeListeners = new Set<(botId: string) => void>();
  const changedBots = new Set<string>();
  function botChanged(botId: string): void {
    if (changeListeners.size === 0) {
      return;
    }
    if (changedBots.size === 0) {
      queueMicrotask(tellChanges);
    }
    changedBots.add(botId);
  }
  const approvalListeners = new Set<(approval: Approval) => void>();
  function notifyApprovalChange(approval: Approval): void {
    if (approvalListeners.size === 0) {
      return;
    }
    const snapshot: Approval = { ...approval };
    for (const listener of [...approvalListeners]) {
      try {
        listener(snapshot);
      } catch {
        // One broken client stream must not keep the others from hearing it.
      }
    }
  }
  const contextListeners = new Set<(botId: string) => void>();
  const contextBots = new Set<string>();
  function contextChanged(botId: string): void {
    if (contextListeners.size === 0) {
      return;
    }
    if (contextBots.size === 0) {
      queueMicrotask(() => {
        const ids = [...contextBots];
        contextBots.clear();
        for (const id of ids) {
          for (const listener of [...contextListeners]) {
            try {
              listener(id);
            } catch {
              // One broken client stream must not keep the others from hearing it.
            }
          }
        }
      });
    }
    contextBots.add(botId);
  }
  function tellChanges(): void {
    const ids = [...changedBots];
    changedBots.clear();
    for (const botId of ids) {
      for (const listener of [...changeListeners]) {
        try {
          listener(botId);
        } catch {
          // One broken client stream must not keep the others from hearing it.
        }
      }
    }
  }
  const selectMessageBot = db.prepare('SELECT bot_id FROM messages WHERE id = ?');
  const updateRead = db.prepare('UPDATE bots SET last_read_at = ? WHERE id = ?');
  const selectLatestAt = db.prepare(
    'SELECT created_at FROM messages WHERE bot_id = ? ORDER BY created_at DESC, seq DESC LIMIT 1',
  );
  const insertMessage = db.prepare(
    `INSERT INTO messages (id, bot_id, role, content, created_at, source_device_id, screenshot_id,
       reply_to_id, attachments, origin, session_id, device, voice_call_id, shopping_list_id, board_id, seq)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT value + 1 FROM counters WHERE name = 'message_seq'))`,
  );
  // The call key stays private to the gateway. A retry or restart can recover
  // the binding from the ordered messages, including an owner's manual move.
  // The live call can check for a completed reply without reading its contents.
  const selectVoiceCompletion = db.prepare(`SELECT r.reply_id
    FROM chat_requests r JOIN messages u ON r.message_id=u.id AND u.bot_id=r.bot_id
    WHERE r.bot_id=? AND u.source_device_id=? AND u.voice_call_id=? AND r.request_id=?
      AND u.origin='voice' AND u.role='user' AND r.finished=1`);
  const selectVoiceWork = db.prepare(`SELECT content FROM messages
    WHERE bot_id = ? AND source_device_id = ? AND voice_call_id = ? AND origin = 'voice'
    ORDER BY seq DESC LIMIT 3`);
  const selectPriorVoiceQuestions = db.prepare(`
    SELECT prior.content FROM messages current JOIN messages prior
      ON prior.bot_id = current.bot_id AND prior.source_device_id = current.source_device_id
      AND prior.voice_call_id = current.voice_call_id AND prior.seq < current.seq
    WHERE current.id = ? AND current.voice_call_id IS NOT NULL AND prior.role = 'user'
      AND prior.origin = 'voice' AND (prior.session_id IS NULL OR prior.session_id = current.session_id)
    ORDER BY prior.seq DESC LIMIT 3`);
  const selectVoiceSession = db.prepare(`
    SELECT (SELECT prior.session_id FROM messages prior
      WHERE prior.bot_id = current.bot_id AND prior.source_device_id IS current.source_device_id
        AND prior.voice_call_id = current.voice_call_id AND prior.seq < current.seq
        AND prior.session_id IS NOT NULL
      ORDER BY prior.seq DESC LIMIT 1) AS session_id
    FROM messages current WHERE current.id = ? AND current.voice_call_id IS NOT NULL`);
  const messageFields =
    'id, bot_id, role, content, created_at, source_device_id, screenshot_id, reply_to_id, reactions, attachments, origin, session_id, device, shopping_list_id, board_id';
  const selectBotMessage = db.prepare(
    `SELECT ${messageFields} FROM messages WHERE bot_id = ? AND id = ?`,
  );
  const earlierAnswerSql = `
    SELECT content FROM messages WHERE bot_id = ? AND role = 'assistant'
    AND origin IS NOT 'routine' AND seq < (SELECT seq FROM messages WHERE id = ?)
    AND length(content) <= 16000
    AND (instr(content, '**') > 0 OR instr(content, '#') > 0)
    `;
  const selectEarlierAnswers = db.prepare(earlierAnswerSql + ' ORDER BY seq DESC LIMIT 500');
  const selectQuotedAnswer = db.prepare(earlierAnswerSql + ' AND id = ?');
  const deleteBotMessageStmt = db.prepare('DELETE FROM messages WHERE bot_id = ? AND id = ?');
  const updateReactions = db.prepare(
    'UPDATE messages SET reactions = ? WHERE bot_id = ? AND id = ?',
  );
  const selectUnseenReactions = db.prepare(
    `SELECT id, content, reactions, reactions_seen FROM messages
      WHERE bot_id = ? AND role = 'assistant' AND reactions IS NOT reactions_seen
      ORDER BY seq ASC`,
  );
  const selectReactionPair = db.prepare(
    `SELECT reactions, reactions_seen FROM messages
      WHERE bot_id = ? AND id = ? AND role = 'assistant'`,
  );
  const markReactionsSeen = db.prepare(
    'UPDATE messages SET reactions_seen = reactions WHERE bot_id = ? AND id = ?',
  );
  const selectMessages = db.prepare(
    `SELECT ${messageFields} FROM messages WHERE bot_id = ? ORDER BY created_at ASC, seq ASC`,
  );
  const selectSessionMessages = db.prepare(
    `SELECT ${messageFields} FROM messages WHERE bot_id = ? AND session_id = ? ORDER BY created_at ASC, seq ASC`,
  );
  const selectRecentSessionMessages = db.prepare(
    `SELECT ${messageFields} FROM messages
     WHERE bot_id = ? AND created_at >= ? AND session_id IS NOT NULL
       AND seq < (SELECT seq FROM messages WHERE id = ?)
     ORDER BY created_at DESC, seq DESC LIMIT ?`,
  );
  // Keep routed conversations out of the main history before applying the
  // limit. A compaction needs neither attachments nor other message metadata.
  const selectContextRows = db.prepare(
    `SELECT seq, role, content FROM messages
       WHERE bot_id = ? AND session_id IS NULL AND seq > ? ORDER BY seq DESC LIMIT ?`,
  );
  const selectMessagesAfter = db.prepare(
    `SELECT * FROM (SELECT ${messageFields}, seq FROM messages WHERE bot_id = ? AND seq > ? ORDER BY seq DESC LIMIT ?)
     ORDER BY seq ASC`,
  );
  const selectSessionMessagesAfter = db.prepare(
    `SELECT * FROM (SELECT ${messageFields}, seq FROM messages
       WHERE session_id = ? AND bot_id = ? AND seq > ? ORDER BY seq DESC LIMIT ?)
     ORDER BY seq ASC`,
  );
  const selectMessageSeq = db.prepare('SELECT seq FROM messages WHERE id = ?');
  const selectDevice = db.prepare(
    'SELECT id, name, platform, role, created_at, revoked_at, last_seen_at FROM devices WHERE id = ?',
  );
  const selectNamedDevice = db.prepare(
    'SELECT id, name, platform, role, token_hash, created_at, revoked_at, last_seen_at FROM devices WHERE id = ?',
  );
  const renameNamedDevice = db.prepare(
    'UPDATE devices SET name = ?, platform = ? WHERE id = ? AND revoked_at IS NULL AND token_hash IS NULL',
  );
  prepareMemberSchema(db, new Date().toISOString());
  const isCompanion = (botId: string) => readSettings().companionId === botId;
  const managed = db.prepare("SELECT 1 FROM bots WHERE id=? AND template_id LIKE 'mascot:%'");
  const members = createMemberStore(db, (id) => isCompanion(id) || !!managed.get(id));
  prepareBoardSchema(db);
  const boards = createBoardStore(db);
  const userPlugins = createUserPlugins(
    db,
    inTransaction,
    (botId) => isCompanion(botId) && !members.golemShared(botId),
  );
  const agenda = createAgendaStore(db, inTransaction);
  userPlugins.watch((id) => agenda.pluginChanged(id, () => userPlugins.read(id)));
  const shopping = createShoppingStore(db, inTransaction);
  prepareSketchSchema(db);
  const sketches = createSketchStore(db);
  boards.onBoardChange(() => sketches.sketchBoardsChanged());
  const sessions = createSessionStore(db, sessionSearch);
  prepareChannelSchema(db);
  const channels = createChannelStore(db);
  const recaps = createRecapStore(db);
  followProjectGolems(boards, channels);
  const contexts = createContextStore(db);
  const tokenUsage = createTokenUsageStore(db);
  prepareUsageSchema(db);
  const usageHistory = createUsageStore(db);
  const autonomy = createAutonomyStore(db, inTransaction);
  let usagePrunedAt = 0;
  const selectDevices = db.prepare(
    'SELECT id, name, platform, role, created_at, revoked_at, last_seen_at FROM devices ORDER BY created_at ASC, id ASC',
  );
  const selectLiveDeviceHashes = db.prepare(
    `SELECT d.id, d.name, d.platform, d.role, d.token_hash, d.created_at, d.revoked_at, d.last_seen_at
     FROM devices d JOIN members m ON m.id = COALESCE(d.member_id, ?)
     WHERE d.token_hash IS NOT NULL AND d.revoked_at IS NULL AND m.disabled_at IS NULL`,
  );
  const selectAllDeviceHashes = db.prepare(
    'SELECT token_hash FROM devices WHERE token_hash IS NOT NULL',
  );
  const insertDeviceStmt = db.prepare(
    'INSERT INTO devices (id, name, platform, role, token_hash, created_at, revoked_at, last_seen_at, member_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const insertNamedDeviceStmt = db.prepare(
    'INSERT OR IGNORE INTO devices (id, name, platform, role, token_hash, created_at, revoked_at, last_seen_at, member_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const revokeDeviceStmt = db.prepare(
    'UPDATE devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL',
  );
  const touchDeviceStmt = db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?');
  const pairingStateStmt = db.prepare(
    'SELECT consumed_at, expires_at FROM pairing_codes WHERE id = ? AND member_id IS NULL',
  );
  const cancelPairingStmt = db.prepare(
    'DELETE FROM pairing_codes WHERE id = ? AND member_id IS NULL AND consumed_at IS NULL',
  );
  const insertPairingStmt = db.prepare(
    'INSERT INTO pairing_codes (id, code_hash, name, platform, expires_at, member_id) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const selectPairing = db.prepare(
    'SELECT name, platform, expires_at, consumed_at, member_id FROM pairing_codes WHERE code_hash = ?',
  );
  const consumePairing = db.prepare(
    'UPDATE pairing_codes SET consumed_at = ? WHERE code_hash = ? AND consumed_at IS NULL',
  );
  const insertLocalCommandStmt = db.prepare(
    'INSERT INTO local_commands (id, device_id, bot_id, content, status, result, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const selectPendingCommands = db.prepare(
    "SELECT id, device_id, bot_id, content, status, result, created_at FROM local_commands WHERE device_id = ? AND status = 'pending' ORDER BY created_at ASC, id ASC",
  );
  const selectLocalCommand = db.prepare(
    'SELECT id, device_id, bot_id, content, status, result, created_at FROM local_commands WHERE id = ? AND device_id = ?',
  );
  const completeLocalCommandStmt = db.prepare(
    "UPDATE local_commands SET status = 'done', result = ? WHERE id = ? AND device_id = ? AND status = 'pending'",
  );
  const insertApprovalStmt = db.prepare(
    'INSERT INTO approvals (id, bot_id, action, risk_level, args_summary, status, created_at, expires_at, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const selectApproval = db.prepare(
    'SELECT id, bot_id, action, risk_level, args_summary, status, created_at, expires_at, decided_at FROM approvals WHERE id = ?',
  );
  const updatePendingApproval = db.prepare(
    'UPDATE approvals SET status = ?, decided_at = ? WHERE id = ? AND status = ?',
  );
  const insertAllowRuleStmt = db.prepare(
    'INSERT INTO allow_rules (id, bot_id, action, created_at) VALUES (?, ?, ?, ?)',
  );
  const selectAllowRule = db.prepare(
    'SELECT id, bot_id, action, created_at FROM allow_rules WHERE bot_id = ? AND action = ?',
  );
  const insertAuditStmt = db.prepare(
    'INSERT INTO approval_audit (id, approval_id, bot_id, kind, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const selectAudit = db.prepare(
    'SELECT id, approval_id, bot_id, kind, detail, created_at FROM approval_audit WHERE approval_id = ? ORDER BY created_at ASC, id ASC',
  );
  const insertComputerControlAudit = db.prepare(
    'INSERT INTO computer_control_audit (id, bot_id, kind, computer_id, computer_name, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const selectComputerControlAudit = db.prepare(
    'SELECT id, bot_id, kind, computer_id, computer_name, detail, created_at FROM computer_control_audit WHERE bot_id = ? ORDER BY created_at ASC, rowid ASC',
  );
  const selectLastComputerControl = db.prepare(
    'SELECT kind FROM computer_control_audit WHERE bot_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1',
  );
  const selectMemory = db.prepare('SELECT text, updated_at FROM memories WHERE bot_id = ?');
  const upsertMemory = db.prepare(
    'INSERT INTO memories (bot_id, text, updated_at) VALUES (?, ?, ?) ON CONFLICT(bot_id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at',
  );
  const upsertSkill = db.prepare(
    'INSERT INTO skills (name, body, created_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET body = excluded.body, learned_by = NULL',
  );
  const selectSkills = db.prepare(
    'SELECT skills.name AS name, body, learned_by, global, SUM(uses) AS uses, MAX(last_used_at) AS last_used_at FROM skills LEFT JOIN skill_uses ON skill_uses.name = skills.name GROUP BY skills.name ORDER BY skills.name ASC',
  );
  const upsertSkillUse = db.prepare(
    'INSERT INTO skill_uses (bot_id, name, uses, last_used_at) VALUES (?, ?, 1, ?) ON CONFLICT(bot_id, name) DO UPDATE SET uses = uses + 1, last_used_at = excluded.last_used_at',
  );
  const insertSkillReporter = db.prepare(
    `INSERT INTO skill_reporters (bot_id, first_reported_at, last_reported_at) VALUES (?1, ?2, ?2)
       ON CONFLICT(bot_id) DO UPDATE SET
         first_reported_at = CASE WHEN last_reported_at < ?3 THEN excluded.first_reported_at ELSE first_reported_at END,
         last_reported_at = excluded.last_reported_at`,
  );
  const selectIdleLearned = db.prepare(
    `SELECT skills.name AS name, skills.body AS body, skills.learned_by AS learned_by FROM skills
       JOIN skill_reporters ON skill_reporters.bot_id = skills.learned_by
       WHERE skill_reporters.last_reported_at >= ?1
         AND MAX(skills.created_at, skill_reporters.first_reported_at, COALESCE(skills.refreshed_at, ''),
           COALESCE((SELECT MAX(last_used_at) FROM skill_uses WHERE skill_uses.name = skills.name), '')) < ?1
       ORDER BY skills.name ASC`,
  );
  const deleteSkillUses = db.prepare('DELETE FROM skill_uses WHERE name = ?');
  const selectSkillOwner = db.prepare('SELECT learned_by FROM skills WHERE name = ?');
  const selectLearned = db.prepare(
    'SELECT name FROM skills WHERE learned_by = ? ORDER BY name ASC',
  );
  const selectBotSkill = db.prepare('SELECT 1 FROM bot_skills WHERE bot_id = ? AND name = ?');
  const selectSkillOn = db.prepare(
    'SELECT 1 FROM skills WHERE name = ?2 AND (global = 1 OR EXISTS (SELECT 1 FROM bot_skills WHERE bot_id = ?1 AND name = ?2))',
  );
  const updateSkillGlobal = db.prepare(
    'UPDATE skills SET global = ?1, learned_by = CASE WHEN ?1 = 1 THEN NULL ELSE learned_by END WHERE name = ?2',
  );
  const countLearnedOn = db.prepare(
    'SELECT COUNT(*) AS n FROM skills JOIN bot_skills ON bot_skills.name = skills.name WHERE skills.learned_by = ? AND bot_skills.bot_id = ?',
  );
  const selectLeastUsedLearned = db.prepare(
    `SELECT skills.name AS name FROM skills
       JOIN bot_skills ON bot_skills.name = skills.name AND bot_skills.bot_id = ?1
       LEFT JOIN skill_uses ON skill_uses.name = skills.name AND skill_uses.bot_id = ?1
       WHERE skills.learned_by = ?1
       ORDER BY COALESCE(skill_uses.uses, 0) ASC,
         COALESCE(skill_uses.last_used_at, skills.refreshed_at, skills.created_at) ASC,
         skills.name ASC
       LIMIT 1`,
  );
  const updateLearnedBody = db.prepare(
    'UPDATE skills SET body = ?, refreshed_at = ? WHERE name = ?',
  );
  const refreshSkill = db.prepare('UPDATE skills SET refreshed_at = ? WHERE name = ?');
  const takeOverSkill = db.prepare(
    'UPDATE skills SET learned_by = NULL WHERE name = ? AND learned_by IS NOT NULL AND learned_by <> ?',
  );
  const insertLearned = db.prepare(
    'INSERT INTO skills (name, body, created_at, learned_by) VALUES (?, ?, ?, ?)',
  );
  const selectShared = db.prepare('SELECT text, updated_at FROM shared_memory WHERE id = 1');
  const selectVapid = db.prepare('SELECT public_key, private_key FROM vapid_keys WHERE id = 1');
  const insertVapid = db.prepare(
    'INSERT OR IGNORE INTO vapid_keys (id, public_key, private_key) VALUES (1, ?, ?)',
  );
  const upsertPushSubscription = db.prepare(
    `INSERT INTO push_subscriptions (endpoint, device_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET device_id = excluded.device_id, p256dh = excluded.p256dh,
       auth = excluded.auth, created_at = excluded.created_at`,
  );
  const deletePushAny = db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?');
  const trimPushSubscriptions = db.prepare(
    `DELETE FROM push_subscriptions WHERE device_id = ? AND endpoint NOT IN (
       SELECT endpoint FROM push_subscriptions WHERE device_id = ? ORDER BY created_at DESC LIMIT 5)`,
  );
  const selectPushSubscriptions = db.prepare(
    `SELECT p.endpoint, p.device_id, p.p256dh, p.auth, p.created_at FROM push_subscriptions p
     JOIN devices d ON d.id = p.device_id WHERE d.revoked_at IS NULL ORDER BY p.created_at ASC`,
  );
  const insertChatRequest = db.prepare(
    'INSERT OR IGNORE INTO chat_requests (bot_id, request_id, message_id, created_at) VALUES (?, ?, ?, ?)',
  );
  const selectRequestOfMessage = db.prepare(
    'SELECT request_id FROM chat_requests WHERE bot_id = ? AND message_id = ? LIMIT 1',
  );
  const pruneChatRequests = db.prepare('DELETE FROM chat_requests WHERE created_at < ?');
  const selectChatRequest = db.prepare(
    'SELECT request_id, message_id, reply_id, finished, resumed FROM chat_requests WHERE bot_id = ? AND request_id = ?',
  );
  const finishChatRequestStmt = db.prepare(
    'UPDATE chat_requests SET finished = 1, reply_id = COALESCE(reply_id, ?) WHERE bot_id = ? AND request_id = ?',
  );
  const resumeChatRequestStmt = db.prepare(
    'UPDATE chat_requests SET resumed = 1 WHERE bot_id = ? AND request_id = ? AND finished = 0 AND resumed = 0',
  );
  const selectOpenChatRequests = db.prepare(
    `SELECT bot_id, request_id, message_id, reply_id, finished, resumed FROM chat_requests
     WHERE finished = 0 AND resumed = 0 AND created_at >= ? ORDER BY created_at ASC`,
  );
  const upsertShared = db.prepare(
    `INSERT INTO shared_memory (id, text, updated_at) VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at`,
  );
  const selectSettings = db.prepare('SELECT value FROM settings WHERE id = 1');
  const upsertSettings = db.prepare(
    `INSERT INTO settings (id, value) VALUES (1, ?)
     ON CONFLICT(id) DO UPDATE SET value = excluded.value`,
  );
  const selectHostMcp = db.prepare('SELECT value FROM host_mcp WHERE id = 1');
  const upsertHostMcp = db.prepare(
    `INSERT INTO host_mcp (id, value) VALUES (1, ?)
     ON CONFLICT(id) DO UPDATE SET value = excluded.value`,
  );
  const readHostMcpServers = (): unknown => {
    const row = selectHostMcp.get();
    if (!row) {
      return [];
    }
    try {
      return JSON.parse(text(row, 'value'));
    } catch {
      return [];
    }
  };
  const selectAppleAccess = db.prepare(
    'SELECT access, checked_at FROM apple_apps_access WHERE id = 1',
  );
  const upsertAppleAccess = db.prepare(
    `INSERT INTO apple_apps_access (id, access, checked_at) VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET access = excluded.access, checked_at = excluded.checked_at`,
  );
  const selectConnectorSignIn = db.prepare(
    'SELECT state, account, message, checked_at FROM connector_sign_in WHERE connector_id = ?',
  );
  const upsertConnectorSignIn = db.prepare(
    `INSERT INTO connector_sign_in (connector_id, state, account, message, checked_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(connector_id) DO UPDATE SET state = excluded.state, account = excluded.account,
       message = excluded.message, checked_at = excluded.checked_at`,
  );
  const deleteConnectorSignIn = db.prepare('DELETE FROM connector_sign_in WHERE connector_id = ?');
  const readSettings = (): UpdateServerSettingsRequest => {
    const row = selectSettings.get();
    if (!row) {
      return {};
    }
    let value: unknown;
    try {
      value = JSON.parse(text(row, 'value'));
    } catch {
      return {};
    }
    const {
      opencodeAgent: _retired,
      preferredName,
      icon,
      providerFallbacks,
      speech,
      ...current
    } = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
    const parsed = parseUpdateServerSettingsRequest(current);
    const settings = parsed.success ? parsed.data : {};
    const alone = (field: Record<string, unknown>): UpdateServerSettingsRequest => {
      const read =
        Object.values(field)[0] === undefined ? null : parseUpdateServerSettingsRequest(field);
      return read?.success === true ? read.data : {};
    };
    return {
      ...settings,
      ...alone({ preferredName }),
      ...alone({ icon }),
      ...alone({ speech }),
      ...alone({ providerFallbacks }),
    };
  };
  const mcpStatements = (servers: string, oauth: string, key: string) => ({
    select: db.prepare(
      `SELECT name, command, args, remote, ask_each_tool FROM ${servers} WHERE ${key} = ? ORDER BY name ASC`,
    ),
    upsert: db.prepare(
      `INSERT INTO ${servers} (${key}, name, command, args, remote, ask_each_tool)
       VALUES (?, ?, ?, ?, ?, COALESCE(?, 0))
       ON CONFLICT(${key}, name) DO UPDATE SET
         command = excluded.command, args = excluded.args, remote = excluded.remote,
         ask_each_tool = COALESCE(?, ${servers}.ask_each_tool)`,
    ),
    askEachTool: db.prepare(
      `UPDATE ${servers} SET ask_each_tool = ? WHERE ${key} = ? AND name = ?`,
    ),
    countOthers: db.prepare(`SELECT COUNT(*) AS n FROM ${servers} WHERE ${key} = ? AND name <> ?`),
    delete: db.prepare(`DELETE FROM ${servers} WHERE ${key} = ? AND name = ?`),
    selectOAuth: db.prepare(`SELECT tokens FROM ${oauth} WHERE ${key} = ? AND name = ?`),
    upsertOAuth: db.prepare(
      `INSERT INTO ${oauth} (${key}, name, tokens) VALUES (?, ?, ?)
       ON CONFLICT(${key}, name) DO UPDATE SET tokens = excluded.tokens`,
    ),
    deleteOAuth: db.prepare(`DELETE FROM ${oauth} WHERE ${key} = ? AND name = ?`),
  });
  const botMcp = mcpStatements('bot_mcp_servers', 'mcp_oauth', 'bot_id');
  const sharedMcp = mcpStatements('shared_mcp_servers', 'shared_mcp_oauth', 'scope');
  const mcpFor = (scope: string) => (scope === sharedMcpScope ? sharedMcp : botMcp);
  const mcpScopeExists = (scope: string) => scope === sharedMcpScope || getBot(scope) !== null;
  const selectMcpOff = db.prepare('SELECT name FROM bot_mcp_off WHERE bot_id = ? ORDER BY name');
  const insertMcpOff = db.prepare(
    'INSERT INTO bot_mcp_off (bot_id, name) VALUES (?, ?) ON CONFLICT(bot_id, name) DO NOTHING',
  );
  const selectSkillBots = db.prepare(
    'SELECT bot_id FROM bot_skills WHERE name = ? ORDER BY bot_id',
  );
  const selectSecrets = db.prepare(
    'SELECT name, all_golems, updated_at, origin, hosts, computers FROM secrets ORDER BY name ASC',
  );
  const selectSecretGrants = db.prepare(
    'SELECT name, bot_id FROM secret_grants ORDER BY name ASC, bot_id ASC',
  );
  const selectSecret = db.prepare(
    'SELECT all_golems, hosts, computers FROM secrets WHERE name = ?',
  );
  const countSecrets = db.prepare(
    `SELECT COUNT(*) AS n FROM secrets WHERE NOT (${isHookSecretSql})`,
  );
  const selectHookSecret = db.prepare('SELECT value FROM secrets WHERE name = ?');
  const upsertHookSecret = db.prepare(
    `INSERT INTO secrets (name, value, all_golems, updated_at) VALUES (?, ?, 0, ?)
     ON CONFLICT(name) DO UPDATE SET value = excluded.value, all_golems = 0,
       updated_at = excluded.updated_at`,
  );
  const markHookSigned = db.prepare('UPDATE routines SET hook_signed = 1 WHERE id = ?');
  const selectWebhookIds = db.prepare("SELECT id FROM routines WHERE kind = 'webhook'");
  const insertSecret = db.prepare(
    `INSERT INTO secrets (name, value, all_golems, updated_at, origin, hosts, computers)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const updateSecret = db.prepare(
    `UPDATE secrets SET value = COALESCE(?, value), all_golems = COALESCE(?, all_golems),
       updated_at = ? WHERE name = ?`,
  );
  const updateSecretHosts = db.prepare(
    'UPDATE secrets SET origin = ?, hosts = ?, computers = ? WHERE name = ?',
  );
  const updateGrantedFormSecret = db.prepare(
    `UPDATE secrets SET value = ?, updated_at = ?, origin = 'form', hosts = ?, computers = ?
     WHERE name = ?`,
  );
  const upsertFormSecret = db.prepare(
    `INSERT INTO secrets (name, value, all_golems, updated_at, origin, hosts, computers)
     VALUES (?, ?, 0, ?, 'form', ?, ?)
     ON CONFLICT(name) DO UPDATE SET value = excluded.value, all_golems = 0,
       updated_at = excluded.updated_at, origin = 'form', hosts = excluded.hosts,
       computers = excluded.computers`,
  );
  const selectFormSecrets = db.prepare(
    `SELECT name, value, hosts, computers FROM secrets
     WHERE origin = 'form'
       AND (name IN (SELECT name FROM secret_grants WHERE bot_id = ?) OR (all_golems = 1 AND ? = 0))`,
  );
  const deleteSecretGrants = db.prepare('DELETE FROM secret_grants WHERE name = ?');
  const insertSecretGrant = db.prepare(
    'INSERT INTO secret_grants (name, bot_id) VALUES (?, ?) ON CONFLICT(name, bot_id) DO NOTHING',
  );
  const deleteSecretStmt = db.prepare('DELETE FROM secrets WHERE name = ?');
  const selectGolemSecrets = db.prepare(
    `SELECT name, value FROM secrets
     WHERE name IN (SELECT name FROM secret_grants WHERE bot_id = ?) OR (all_golems = 1 AND ? = 0)`,
  );
  const selectKeptSecrets = db.prepare(
    `SELECT name, value FROM secrets
     WHERE all_golems = 0 AND name NOT IN (SELECT name FROM secret_grants WHERE bot_id = ?)`,
  );
  const listSecretViews = (): SecretView[] => {
    const grants = new Map<string, string[]>();
    for (const row of selectSecretGrants.all()) {
      const name = text(row, 'name');
      grants.set(name, [...(grants.get(name) ?? []), text(row, 'bot_id')]);
    }
    const hooks = new Map(
      selectWebhookIds.all().map((row) => [hookSecretName(text(row, 'id')), text(row, 'id')]),
    );
    return selectSecrets.all().map((row) => {
      const routineId = hooks.get(text(row, 'name'));
      const computers = storedHosts(row['computers']);
      return {
        name: text(row, 'name'),
        allGolems: row['all_golems'] === 1,
        botIds: grants.get(text(row, 'name')) ?? [],
        updatedAt: text(row, 'updated_at'),
        ...(routineId !== undefined ? { routineId } : {}),
        origin: row['origin'] === 'form' ? 'form' : 'owner',
        hosts: storedHosts(row['hosts']),
        ...(computers.length > 0 ? { computers } : {}),
      };
    });
  };
  const storeHookSecret = (routineId: string, botId: string, secret: string, at: string): void => {
    const name = hookSecretName(routineId);
    upsertHookSecret.run(name, secret, at);
    deleteSecretGrants.run(name);
    insertSecretGrant.run(name, botId);
    markHookSigned.run(routineId);
  };
  const deleteMcpOff = db.prepare('DELETE FROM bot_mcp_off WHERE bot_id = ? AND name = ?');
  const deleteMcpOffEverywhere = db.prepare('DELETE FROM bot_mcp_off WHERE name = ?');
  const deleteBotSkill = db.prepare('DELETE FROM bot_skills WHERE bot_id = ? AND name = ?');
  const deleteSkillLinks = db.prepare('DELETE FROM bot_skills WHERE name = ?');
  const deleteSkillStmt = db.prepare('DELETE FROM skills WHERE name = ?');
  const selectSkill = db.prepare('SELECT name FROM skills WHERE name = ?');
  const insertBotSkill = db.prepare(
    'INSERT INTO bot_skills (bot_id, name) VALUES (?, ?) ON CONFLICT(bot_id, name) DO NOTHING',
  );
  const selectEnabledSkills = db.prepare(
    'SELECT skills.name AS name, skills.body AS body, skills.learned_by AS learned_by, skills.global AS global, skill_uses.uses AS uses, skill_uses.last_used_at AS last_used_at FROM skills LEFT JOIN skill_uses ON skill_uses.bot_id = ?1 AND skill_uses.name = skills.name WHERE skills.global = 1 OR EXISTS (SELECT 1 FROM bot_skills WHERE bot_skills.bot_id = ?1 AND bot_skills.name = skills.name) ORDER BY skills.name ASC',
  );
  const insertRoutineStmt = db.prepare(
    'INSERT INTO routines (id, bot_id, name, kind, schedule, prompt, quiet, created_at, next_run_at, once) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const selectRoutines = db.prepare(
    'SELECT id, bot_id, name, kind, schedule, prompt, quiet, created_at, next_run_at, once, hook_signed FROM routines WHERE bot_id = ? ORDER BY created_at ASC, id ASC',
  );
  const selectRoutine = db.prepare(
    'SELECT id, bot_id, name, kind, schedule, prompt, quiet, created_at, next_run_at, once, hook_signed FROM routines WHERE id = ?',
  );
  const selectDueRoutines = db.prepare(
    "SELECT id, bot_id, name, kind, schedule, prompt, quiet, created_at, next_run_at, once, hook_signed FROM routines WHERE kind = 'cron' AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at ASC, id ASC",
  );
  const updateRoutineRun = db.prepare('UPDATE routines SET next_run_at = ? WHERE id = ?');
  const updateRoutineStmt = db.prepare(
    'UPDATE routines SET name = ?, schedule = ?, prompt = ?, quiet = ? WHERE id = ?',
  );
  const selectRoutineLastRun = db.prepare('SELECT last_run_at FROM routines WHERE id = ?');
  const updateRoutineLastRun = db.prepare('UPDATE routines SET last_run_at = ? WHERE id = ?');
  const deleteRoutineStmt = db.prepare('DELETE FROM routines WHERE id = ?');
  const insertRoutineRunStmt = db.prepare(
    'INSERT INTO routine_runs (id, routine_id, bot_id, started_at) VALUES (?, ?, ?, ?)',
  );
  const finishRoutineRunStmt = db.prepare(
    'UPDATE routine_runs SET finished_at = ?, result = ?, output = ?, reply_ids = ? WHERE id = ?',
  );
  // Rank after filtering: a silent check must not bury an earlier delivery.
  const recentResults = db.prepare(`
    WITH ranked AS (
      SELECT id, ROW_NUMBER() OVER (PARTITION BY routine_id ORDER BY finished_at DESC, rowid DESC) AS position
      FROM routine_runs WHERE result = 'kept' AND finished_at >= ?
        AND trim(output, char(9,10,13,32)) NOT IN ('', 'NO_REPLY')
    )
    SELECT r.*, t.name, b.name AS golem
    FROM ranked JOIN routine_runs r ON r.id = ranked.id
      JOIN routines t ON t.id = r.routine_id AND t.bot_id = r.bot_id
      JOIN bots b ON b.id = r.bot_id
    WHERE (ranked.position = 1 OR r.unread_at IS NOT NULL) AND r.read_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM member_golems m WHERE m.bot_id = r.bot_id)
    ORDER BY COALESCE(r.unread_at, r.finished_at) DESC, r.rowid DESC LIMIT ?`);
  const readResults = db.prepare(`
    SELECT r.*, t.name, b.name AS golem
    FROM routine_runs r
      JOIN routines t ON t.id = r.routine_id AND t.bot_id = r.bot_id
      JOIN bots b ON b.id = r.bot_id
    WHERE r.read_at IS NOT NULL AND r.finished_at >= ?
      AND NOT EXISTS (SELECT 1 FROM member_golems m WHERE m.bot_id = r.bot_id)
    ORDER BY r.read_at DESC, r.rowid DESC LIMIT ?`);
  // Check the whole selection before changing any row, even when a report just expired.
  const setResultsRead = db.prepare(`
    WITH eligible AS MATERIALIZED (
      SELECT id FROM routine_runs
      WHERE id IN (SELECT value FROM json_each(:ids)) AND result = 'kept' AND finished_at >= :since
        AND trim(output, char(9,10,13,32)) NOT IN ('', 'NO_REPLY')
        AND EXISTS (SELECT 1 FROM routines t WHERE t.id = routine_runs.routine_id AND t.bot_id = routine_runs.bot_id)
        AND NOT EXISTS (SELECT 1 FROM member_golems m WHERE m.bot_id = routine_runs.bot_id)
    )
    UPDATE routine_runs SET
      read_at = CASE WHEN :read THEN COALESCE(read_at, :at) END,
      unread_at = CASE WHEN :read THEN NULL WHEN read_at IS NOT NULL THEN :at ELSE unread_at END
    WHERE id IN (SELECT id FROM eligible)
      AND (SELECT count(*) FROM eligible) = json_array_length(:ids)`);
  // Keep the short ID list first. Otherwise SQLite can walk the golem's entire chat in seq order.
  const resultReplies = db.prepare(`
    SELECT m.content, m.attachments FROM json_each(?) AS ids
    CROSS JOIN messages m ON m.id = ids.value
    WHERE m.bot_id = ? AND m.role = 'assistant'
    ORDER BY m.seq`);
  // Older runs have no ids. Only use an unambiguous routine reply matching the saved report.
  const legacyReply = db.prepare(`
    SELECT content, attachments FROM messages
    WHERE bot_id = ? AND role = 'assistant' AND origin = 'routine'
      AND created_at BETWEEN ? AND ? AND content = ? LIMIT 2`);
  const failedRoutines = db.prepare(`
    SELECT r.bot_id, count(*) AS n FROM routines r
    WHERE NOT EXISTS (SELECT 1 FROM member_golems m WHERE m.bot_id = r.bot_id)
      AND (SELECT result FROM routine_runs WHERE routine_id = r.id AND finished_at IS NOT NULL
           ORDER BY started_at DESC, id DESC LIMIT 1) = 'failed'
    GROUP BY r.bot_id`);
  const selectRoutineRuns = db.prepare(
    'SELECT id, routine_id, started_at, finished_at, result, output FROM routine_runs WHERE routine_id = ? AND finished_at IS NOT NULL ORDER BY started_at DESC, id DESC LIMIT ?',
  );
  const selectRoutineRun = db.prepare(
    'SELECT id, routine_id, started_at, finished_at, result, output FROM routine_runs WHERE routine_id = ? AND id = ?',
  );
  const failUnfinishedRoutineRunsStmt = db.prepare(
    "UPDATE routine_runs SET finished_at = ?, result = 'failed', output = ? WHERE finished_at IS NULL",
  );
  const trimRoutineRuns = db.prepare(
    'DELETE FROM routine_runs WHERE routine_id = ? AND finished_at IS NOT NULL AND id NOT IN (SELECT id FROM routine_runs WHERE routine_id = ? AND finished_at IS NOT NULL ORDER BY started_at DESC, id DESC LIMIT ?)',
  );
  const deleteMessageStmt = db.prepare('DELETE FROM messages WHERE id = ?');
  if (!selectDevice.get(hostDeviceId)) {
    insertDeviceStmt.run(
      hostDeviceId,
      'Host',
      'host',
      'node',
      null,
      new Date().toISOString(),
      null,
      null,
    );
  }

  const getBot = (id: string): Bot | null => {
    const row = selectBot.get(id);
    return row ? toBot(row) : null;
  };

  const applyBotPatch = (id: string, patch: BotPatch): void => {
    const current = getBot(id);
    if (patch.pinned !== undefined && patch.pinned !== current?.pinned) {
      updatePinned.run(patch.pinned ? 1 : 0, id);
    }
    if (patch.description !== undefined) {
      updateDescription.run(patch.description, id);
    }
    if (patch.name !== undefined) {
      updateName.run(patch.name, id);
    }
    if (patch.appearance !== undefined) {
      updateAppearance.run(patch.appearance === null ? null : JSON.stringify(patch.appearance), id);
    }
    if (patch.agent !== undefined && patch.agent !== getBot(id)?.agent) {
      updateAgent.run(patch.agent, id);
      deleteAgentRules.run(id);
      deleteAgentSession.run(id);
    }
    if (patch.model !== undefined) {
      updateModel.run(patch.model, id);
    }
    if (patch.effort !== undefined) {
      updateEffort.run(patch.effort, id);
    }
    if (patch.notificationLevel !== undefined) {
      updateNotificationLevel.run(patch.notificationLevel, id);
    }
    if (patch.notificationGuidance !== undefined) {
      updateNotificationGuidance.run(patch.notificationGuidance, id);
    }
    if (patch.providerFallback !== undefined) {
      updateProviderFallback.run(
        patch.providerFallback === null ? null : patch.providerFallback ? 1 : 0,
        id,
      );
    }
    if (patch.orchestration !== undefined) {
      updateOrchestration.run(
        patch.orchestration === null ? null : patch.orchestration ? 1 : 0,
        id,
      );
    }
    if (patch.contextCompactAt !== undefined) {
      updateCompactAt.run(patch.contextCompactAt, id);
      contextChanged(id);
    }
    if (patch.contextAutoCompact !== undefined) {
      updateAutoCompact.run(patch.contextAutoCompact ? 1 : 0, id);
      contextChanged(id);
    }
    if (patch.capabilities !== undefined) {
      updateCapabilities.run(JSON.stringify(normalizeGolemCapabilities(patch.capabilities)), id);
    }
    if (patch.providerFallbacks !== undefined) {
      updateProviderFallbacks.run(
        patch.providerFallbacks === null ? null : JSON.stringify(patch.providerFallbacks),
        id,
      );
    }
    if (patch.group !== undefined) {
      const group =
        patch.group === null
          ? null
          : (sectionNames().find((name) => sameSection(name, patch.group ?? '')) ?? patch.group);
      if (group !== current?.group) {
        updateGroup.run(group, id);
      }
    }
    if (patch.readAt !== undefined) {
      const row = selectLatestAt.get(id);
      const latest = row ? text(row, 'created_at') : null;
      const readAt =
        patch.readAt === null || latest === null || latest <= patch.readAt ? patch.readAt : latest;
      updateRead.run(readAt, id);
    }
  };

  function checkedAttachments(message: ChatMessage): MessageAttachment[] {
    if (message.attachments === undefined || message.attachments.length === 0) {
      return [];
    }
    const parsed = parseMessageAttachments(message.attachments);
    if (!parsed.success) {
      throw new Error(`Message ${message.id} carries attachments that are not valid`);
    }
    return parsed.data;
  }

  function insertChatMessage(message: ChatMessage, voiceCallId?: string): ChatMessage {
    const files = checkedAttachments(message);
    insertMessage.run(
      message.id,
      message.botId,
      message.role,
      message.content,
      message.createdAt,
      message.sourceDeviceId,
      message.screenshotId,
      message.replyToId ?? null,
      files.length === 0 ? null : JSON.stringify(files),
      message.spoken ? 'voice' : (message.origin ?? null),
      message.sessionId ?? null,
      storedDevice(message.device),
      voiceCallId ?? null,
      message.shoppingListId ?? null,
      message.boardId ?? null,
    );
    botChanged(message.botId);
    const {
      reactions: _reactions,
      replyToId: _replyToId,
      attachments: _files,
      origin: _origin,
      sessionId: _session,
      device: _device,
      ...stored
    } = message;
    const device = storedDevice(message.device);
    return {
      ...stored,
      ...messageExtras(
        message.replyToId,
        undefined,
        files,
        message.role === 'user' ? message.origin : null,
        message.sessionId,
        device === null ? null : readDevice(device),
      ),
    };
  }

  function recordRequest(
    botId: string,
    requestId: string,
    messageId: string,
    createdAt: string,
  ): void {
    pruneChatRequests.run(new Date(Date.parse(createdAt) - 30 * 86_400_000).toISOString());
    insertChatRequest.run(botId, requestId, messageId, createdAt);
  }

  function sectionNames(): string[] {
    const names = selectStoredSections.all().map((row) => text(row, 'name'));
    for (const row of selectGroupNames.all()) {
      const group = text(row, 'group_name');
      if (!names.some((name) => sameSection(name, group))) {
        names.push(group);
      }
    }
    return names;
  }

  function inTransaction(work: () => void): void {
    db.exec('BEGIN IMMEDIATE');
    try {
      work();
      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) {
        db.exec('ROLLBACK');
      }
      throw error;
    }
  }

  function insertNewBot(bot: NewBot & { servers?: readonly string[] }): Bot {
    if (getBot(bot.id)) {
      throw new Error(`Bot already exists: ${bot.id}`);
    }
    insertBot.run(
      bot.id,
      bot.name,
      bot.createdAt,
      bot.pinned === true ? 1 : 0,
      bot.group ?? null,
      bot.description ?? null,
      bot.contextCompactAt ?? null,
      bot.contextAutoCompact === false ? 0 : 1,
      JSON.stringify(normalizeGolemCapabilities(bot.capabilities ?? defaultGolemCapabilities)),
      bot.templateId ?? null,
    );
    if (bot.templateId === 'coder') updateOrchestration.run(1, bot.id);
    if (bot.servers) db.prepare('UPDATE bots SET restricted_mcp=1 WHERE id=?').run(bot.id);
    if (bot.templateId || bot.servers) {
      const allowed =
        bot.servers ?? golemTemplates.find((t) => t.id === bot.templateId)?.servers ?? [];
      for (const row of sharedMcp.select.all(sharedMcpScope)) {
        const name = text(row, 'name');
        if (!allowed.includes(name)) insertMcpOff.run(bot.id, name);
      }
    }
    botChanged(bot.id);
    return getBot(bot.id) ?? insertNewBotFailed(bot.id);
  }

  function pruneUsageAt(now: Date): number {
    usagePrunedAt = now.getTime();
    const days = readSettings().usageRetentionDays ?? usageRetentionDefaultDays;
    return usageHistory.pruneUsageBefore(new Date(now.getTime() - days * 86_400_000).toISOString());
  }

  return {
    createBot: insertNewBot,
    createBotWithSkill(bot, skill, routine) {
      inTransaction(() => {
        const group = bot.group;
        insertNewBot(
          group
            ? { ...bot, group: sectionNames().find((name) => sameSection(name, group)) ?? group }
            : bot,
        );
        for (const { id, noticeId } of bot.channels ?? []) {
          const channel = channels.getChannelSummary(id);
          if (!channel || channel.project || channel.running) throw Error('Channel unavailable');
          const result = channels.editChannel(
            id,
            { participants: [...channel.participants, bot.id] },
            noticeId,
            bot.createdAt,
          );
          if (typeof result === 'string') throw Error(result);
        }
        if (bot.appearance !== undefined) {
          applyBotPatch(bot.id, { appearance: bot.appearance });
        }
        if (skill.body !== null) {
          upsertSkill.run(skill.name, skill.body, bot.createdAt);
        } else if (!selectSkill.get(skill.name)) {
          throw new Error(`Skill not found: ${skill.name}`);
        }
        takeOverSkill.run(skill.name, bot.id);
        insertBotSkill.run(bot.id, skill.name);
        if (routine !== undefined) {
          insertRoutineStmt.run(
            routine.id,
            bot.id,
            routine.name,
            routine.kind,
            routine.schedule,
            routine.prompt,
            Number(routine.quiet),
            routine.createdAt,
            routine.nextRunAt,
            routine.once === true ? 1 : 0,
          );
        }
      });
      return getBot(bot.id) ?? insertNewBotFailed(bot.id);
    },
    saveAndEnableSkill(botId, skill) {
      inTransaction(() => {
        if (!getBot(botId)) {
          throw new Error(`Bot not found: ${botId}`);
        }
        upsertSkill.run(skill.name, skill.body, skill.createdAt);
        insertBotSkill.run(botId, skill.name);
      });
    },
    updateBot(id, patch) {
      if (!getBot(id)) {
        return null;
      }
      db.exec('BEGIN IMMEDIATE');
      try {
        applyBotPatch(id, patch);
        db.exec('COMMIT');
      } catch (error) {
        if (db.isTransaction) {
          db.exec('ROLLBACK');
        }
        throw error;
      }
      botChanged(id);
      return getBot(id);
    },
    listBots() {
      return selectBots.all().map((row) => toBot(row));
    },
    deleteBot(id) {
      if (getBot(id) === null) {
        return null;
      }
      const boardsTouched = boards.boardsWithGolem(id);
      let screenshotIds: string[] = [];
      let attachments: MessageAttachment[] = [];
      inTransaction(() => {
        screenshotIds = selectBotScreenshots.all(id).map((row) => text(row, 'screenshot_id'));
        attachments = selectBotAttachments
          .all(id)
          .flatMap((row) => parseAttachments(nullable(row, 'attachments')));
        for (const statement of deleteBotRows) {
          statement.run(id);
        }
      });
      botChanged(id);
      boards.announceBoards(boardsTouched);
      return { screenshotIds, attachments };
    },
    listSections() {
      return sectionNames();
    },
    saveLayout(layout) {
      try {
        inTransaction(() => {
          const ids = [
            ...layout.pinned,
            ...layout.ungrouped,
            ...layout.sections.flatMap((section) => section.botIds),
          ];
          if (ids.some((id) => getBot(id) === null)) {
            throw unknownBot;
          }
          deleteSections.run();
          layout.sections.forEach((section, index) => insertSection.run(section.name, index));
          let position = 0;
          const place = (id: string, pinned: boolean, group: string | null) => {
            if (placeBot.run(pinned ? 1 : 0, group, position, id).changes !== 1) {
              throw unknownBot;
            }
            position += 1;
          };
          for (const id of layout.pinned) {
            const stored = getBot(id)?.group ?? null;
            const group =
              stored === null
                ? null
                : (layout.renames?.find((rename) => sameSection(rename.from, stored))?.to ??
                  stored);
            const kept = layout.sections.find(
              (section) => group !== null && sameSection(section.name, group),
            );
            place(id, true, kept?.name ?? null);
          }
          for (const id of layout.ungrouped) {
            place(id, false, null);
          }
          for (const section of layout.sections) {
            for (const id of section.botIds) {
              place(id, false, section.name);
            }
          }
        });
      } catch (error) {
        if (error === unknownBot) {
          return false;
        }
        throw error;
      }
      return true;
    },
    getBot,
    appendMessage: insertChatMessage,
    priorVoiceQuestions(messageId) {
      return selectPriorVoiceQuestions
        .all(messageId)
        .reverse()
        .map((row) => text(row, 'content'));
    },
    voiceCompletion(botId, deviceId, callId, requestId) {
      const row = selectVoiceCompletion.get(botId, deviceId, callId, requestId);
      return row ? nullable(row, 'reply_id') : undefined;
    },
    voiceResult(botId, deviceId, callId, requestId) {
      const row = db
        .prepare(
          `SELECT a.id,u.content AS question,a.content AS answer
        FROM chat_requests r JOIN messages u ON r.message_id=u.id AND u.bot_id=r.bot_id
        JOIN messages a ON r.reply_id=a.id AND a.bot_id=r.bot_id
        WHERE r.bot_id=? AND u.source_device_id=? AND u.voice_call_id=? AND r.request_id=?
        AND u.role='user' AND u.origin='voice' AND a.role='assistant' AND r.finished=1`,
        )
        .get(botId, deviceId, callId, requestId);
      return row
        ? { id: text(row, 'id'), question: text(row, 'question'), answer: text(row, 'answer') }
        : null;
    },
    recentVoiceWork(botId, deviceId, callId) {
      return selectVoiceWork
        .all(botId, deviceId, callId)
        .reverse()
        .map((row) => text(row, 'content'));
    },
    voiceSession(messageId) {
      const row = selectVoiceSession.get(messageId);
      return row ? nullable(row, 'session_id') : undefined;
    },
    appendRequestMessage(message, requestId, voiceCallId) {
      let stored: ChatMessage | undefined;
      inTransaction(() => {
        stored = insertChatMessage(message, voiceCallId);
        recordRequest(message.botId, requestId, message.id, message.createdAt);
      });
      return stored ?? message;
    },
    listMessages(botId, sessionId) {
      if (!getBot(botId)) {
        return null;
      }
      return (
        sessionId === undefined
          ? selectMessages.all(botId)
          : selectSessionMessages.all(botId, sessionId)
      ).map(toMessage);
    },
    recentSessionMessages(botId, beforeId, sinceIso, limit) {
      return selectRecentSessionMessages
        .all(botId, sinceIso, beforeId, limit)
        .reverse()
        .map(toMessage);
    },
    insertApproval(approval) {
      if (selectApproval.get(approval.id)) {
        throw new Error(`Approval already exists: ${approval.id}`);
      }
      insertApprovalStmt.run(
        approval.id,
        approval.botId,
        approval.action,
        approval.riskLevel,
        approval.argsSummary,
        approval.status,
        approval.createdAt,
        approval.expiresAt,
        approval.decidedAt,
      );
      const stored: Approval = { ...approval };
      if (stored.status === 'pending') {
        notifyApprovalChange(stored);
      }
      return stored;
    },
    getApproval(id) {
      const row = selectApproval.get(id);
      return row ? toApproval(row) : null;
    },
    listApprovals(filter = {}) {
      const clauses: string[] = [];
      const params: string[] = [];
      if (filter.botId !== undefined) {
        clauses.push('bot_id = ?');
        params.push(filter.botId);
      }
      if (filter.status !== undefined) {
        clauses.push('status = ?');
        params.push(filter.status);
      }
      const where = clauses.length === 0 ? '' : `WHERE ${clauses.join(' AND ')}`;
      const rows = db
        .prepare(
          `SELECT id, bot_id, action, risk_level, args_summary, status, created_at, expires_at, decided_at FROM approvals ${where} ORDER BY created_at ASC, id ASC`,
        )
        .all(...params);
      return rows.map((row) => toApproval(row));
    },
    saveApprovalIfPending(approval) {
      const result = updatePendingApproval.run(
        approval.status,
        approval.decidedAt,
        approval.id,
        'pending',
      );
      if (result.changes === 1) {
        notifyApprovalChange(approval);
        return true;
      }
      return false;
    },
    insertAllowRule(rule) {
      if (selectAllowRule.get(rule.botId, rule.action)) {
        throw new Error(`Allow rule already exists: ${rule.botId} ${rule.action}`);
      }
      insertAllowRuleStmt.run(rule.id, rule.botId, rule.action, rule.createdAt);
      return { ...rule };
    },
    findAllowRule(botId, action) {
      const row = selectAllowRule.get(botId, action);
      return row ? toAllowRule(row) : null;
    },
    appendAudit(event) {
      insertAuditStmt.run(
        event.id,
        event.approvalId,
        event.botId,
        event.kind,
        event.detail,
        event.createdAt,
      );
      return { ...event };
    },
    listAudit(approvalId) {
      return selectAudit.all(approvalId).map((row) => toAudit(row));
    },
    appendComputerControlAudit(event) {
      insertComputerControlAudit.run(
        event.id,
        event.botId,
        event.kind,
        event.computerId,
        event.computerName,
        event.detail,
        event.createdAt,
      );
      return { ...event };
    },
    listComputerControlAudit(botId) {
      return selectComputerControlAudit.all(botId).map((row) => toComputerControlAudit(row));
    },
    computerControlStopped(botId) {
      const row = selectLastComputerControl.get(botId);
      return row !== undefined && text(row, 'kind') === 'stopped';
    },
    readMemory(botId) {
      if (!getBot(botId)) {
        return null;
      }
      const row = selectMemory.get(botId);
      if (!row) {
        return { text: '', updatedAt: null };
      }
      return { text: text(row, 'text'), updatedAt: text(row, 'updated_at') };
    },
    writeMemory(botId, value, updatedAt) {
      if (!getBot(botId)) {
        return false;
      }
      upsertMemory.run(botId, value, updatedAt);
      return true;
    },
    readSharedMemory() {
      const row = selectShared.get();
      return row
        ? { text: text(row, 'text'), updatedAt: text(row, 'updated_at') }
        : { text: '', updatedAt: null };
    },
    writeSharedMemory(value, updatedAt) {
      upsertShared.run(value, updatedAt);
    },
    readAppleAppsAccess() {
      const row = selectAppleAccess.get();
      if (row === undefined) {
        return null;
      }
      try {
        const parsed = parseMacAutomationAccess(JSON.parse(text(row, 'access')));
        return parsed.success ? { access: parsed.data, checkedAt: text(row, 'checked_at') } : null;
      } catch {
        return null;
      }
    },
    writeAppleAppsAccess(access, checkedAt) {
      upsertAppleAccess.run(JSON.stringify(access), checkedAt);
    },
    readConnectorSignIn(connectorId) {
      const row = selectConnectorSignIn.get(connectorId);
      if (row === undefined) {
        return null;
      }
      try {
        const state = text(row, 'state');
        if (!isOffice365StoredSignInState(state)) {
          return null;
        }
        return {
          state,
          account: nullable(row, 'account')?.slice(0, 200) || null,
          message: nullable(row, 'message')?.slice(0, 300) ?? null,
          checkedAt: text(row, 'checked_at'),
        };
      } catch {
        return null;
      }
    },
    writeConnectorSignIn(connectorId, value) {
      upsertConnectorSignIn.run(
        connectorId,
        value.state,
        value.account?.slice(0, 200) ?? null,
        value.message?.slice(0, 300) ?? null,
        value.checkedAt,
      );
    },
    clearConnectorSignIn(connectorId) {
      deleteConnectorSignIn.run(connectorId);
    },
    readCoderTargets() {
      const row = db.prepare('SELECT value FROM coder_targets WHERE id=1').get();
      if (!row) return [];
      const value = row['value'];
      try {
        if (typeof value === 'string') return JSON.parse(value);
        if (isUint8Array(value)) {
          return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(value));
        }
      } catch {
        // Keep unreadable settings distinct from a new installation with no destinations.
        return null;
      }
      return null;
    },
    writeCoderTargets(value) {
      db.prepare('INSERT OR REPLACE INTO coder_targets (id,value) VALUES (1,?)').run(
        JSON.stringify(value),
      );
    },
    readHostMcpServers,
    writeHostMcpServers(servers) {
      upsertHostMcp.run(JSON.stringify(servers));
    },
    readSettings,
    // The tolerant reader can recover individual fields from a damaged row.
    // Agents must not rewrite that partial view and discard the original.
    settingsIntact() {
      const row = selectSettings.get();
      if (!row) return true;
      try {
        const value: unknown = JSON.parse(text(row, 'value'));
        return (
          !!value &&
          typeof value === 'object' &&
          !Array.isArray(value) &&
          (Object.keys(value).length === 0 || parseUpdateServerSettingsRequest(value).success)
        );
      } catch {
        return false;
      }
    },
    writeSettings(patch) {
      upsertSettings.run(JSON.stringify({ ...readSettings(), ...patch }));
    },
    writeDefaultAgent(patch, dropModels) {
      let ids: string[] = [];
      inTransaction(() => {
        upsertSettings.run(JSON.stringify({ ...readSettings(), ...patch }));
        ids = selectDefaultAgentBots.all().map((row) => text(row, 'id'));
        bumpDefaultAgentBots.run();
        deleteDefaultAgentRules.run();
        if (dropModels) {
          clearDefaultAgentModels.run();
        }
      });
      return ids;
    },
    saveSkill(skill) {
      upsertSkill.run(skill.name, skill.body, skill.createdAt);
    },
    listSkills() {
      return selectSkills.all().map((row) => {
        const learnedBy = row['learned_by'];
        return {
          name: text(row, 'name'),
          body: text(row, 'body'),
          ...(learnedBy == null
            ? {}
            : { learned: true as const, learnedBy: text(row, 'learned_by') }),
          ...(row['global'] === 1 ? { global: true as const } : {}),
          ...usage(row),
        };
      });
    },
    listLearnedSkills(botId) {
      return selectLearned.all(botId).map((row) => text(row, 'name'));
    },
    learnSkill(botId, skill, maxPerBot) {
      let outcome: LearnSkillOutcome = 'taken';
      inTransaction(() => {
        if (!getBot(botId)) {
          throw new Error(`Bot not found: ${botId}`);
        }
        const existing = selectSkillOwner.get(skill.name);
        if (existing !== undefined) {
          if (existing['learned_by'] !== botId) {
            return;
          }
          if (!selectBotSkill.get(botId, skill.name)) {
            outcome = 'disabled';
            return;
          }
          updateLearnedBody.run(skill.body, skill.createdAt, skill.name);
          outcome = 'updated';
          return;
        }
        let replaced: string | null = null;
        if (Number(countLearnedOn.get(botId, botId)?.['n'] ?? 0) >= maxPerBot) {
          const victim = selectLeastUsedLearned.get(botId);
          if (victim !== undefined) {
            replaced = text(victim, 'name');
            deleteSkillLinks.run(replaced);
            deleteSkillUses.run(replaced);
            deleteSkillStmt.run(replaced);
          }
        }
        insertLearned.run(skill.name, skill.body, skill.createdAt, botId);
        insertBotSkill.run(botId, skill.name);
        outcome = replaced === null ? 'learned' : { outcome: 'replaced', replaced };
      });
      return outcome;
    },
    listSkillBots(name) {
      return selectSkillBots.all(name).map((row) => text(row, 'bot_id'));
    },
    enableSkill(botId, name, at) {
      if (!getBot(botId) || !selectSkill.get(name)) {
        return false;
      }
      inTransaction(() => {
        takeOverSkill.run(name, botId);
        insertBotSkill.run(botId, name);
        if (at !== undefined) {
          refreshSkill.run(at, name);
        }
      });
      return true;
    },
    disableSkill(botId, name) {
      return deleteBotSkill.run(botId, name).changes > 0;
    },
    setSkillGlobal(name, global) {
      return updateSkillGlobal.run(Number(global), name).changes > 0;
    },
    deleteSkill(name) {
      db.exec('BEGIN IMMEDIATE');
      try {
        deleteSkillLinks.run(name);
        deleteSkillUses.run(name);
        const removed = deleteSkillStmt.run(name).changes > 0;
        db.exec('COMMIT');
        return removed;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    listEnabledSkills(botId) {
      if (!getBot(botId)) {
        return [];
      }
      return selectEnabledSkills.all(botId).map((row) => ({
        name: text(row, 'name'),
        body: text(row, 'body'),
        ...(row['learned_by'] === botId ? { learned: true as const, learnedBy: botId } : {}),
        ...(row['global'] === 1 ? { global: true as const } : {}),
        ...usage(row),
      }));
    },
    recordSkillUses(botId, names, at) {
      const counted: string[] = [];
      inTransaction(() => {
        for (const name of new Set(names)) {
          if (selectSkillOn.get(botId, name)) {
            upsertSkillUse.run(botId, name, at);
            counted.push(name);
          }
        }
        if (counted.length > 0) {
          const gap = new Date(Date.parse(at) - skillIdleDays * dayMs).toISOString();
          insertSkillReporter.run(botId, at, gap);
        }
      });
      return counted;
    },
    deleteIdleLearnedSkills(before) {
      const idle: { name: string; body: string; learnedBy: string }[] = [];
      inTransaction(() => {
        for (const row of selectIdleLearned.all(before)) {
          const name = text(row, 'name');
          deleteSkillLinks.run(name);
          deleteSkillUses.run(name);
          deleteSkillStmt.run(name);
          idle.push({ name, body: text(row, 'body'), learnedBy: text(row, 'learned_by') });
        }
      });
      return idle;
    },
    listMcpServers(botId) {
      return mcpFor(botId)
        .select.all(botId)
        .flatMap((row) => {
          const config = row['remote'];
          try {
            const parsed = parseMcpServer(
              typeof config === 'string'
                ? { ...(JSON.parse(config) as object), name: text(row, 'name') }
                : {
                    name: text(row, 'name'),
                    command: text(row, 'command'),
                    args: JSON.parse(text(row, 'args')) as unknown,
                  },
            );
            if (!parsed.success) {
              return [];
            }
            return [
              row['ask_each_tool'] === 1 ? { ...parsed.data, askEachTool: true } : parsed.data,
            ];
          } catch {
            return [];
          }
        });
    },
    listMcpOff(botId) {
      return selectMcpOff.all(botId).map((row) => text(row, 'name'));
    },
    setSharedMcpEnabled(botId, name, enabled) {
      if (
        !getBot(botId) ||
        sharedMcp.select.all(sharedMcpScope).every((row) => text(row, 'name') !== name)
      ) {
        return false;
      }
      if (enabled) {
        deleteMcpOff.run(botId, name);
      } else {
        insertMcpOff.run(botId, name);
      }
      return true;
    },
    saveMcpServer(botId, server) {
      if (!mcpScopeExists(botId)) {
        return false;
      }
      if ('command' in server && server.env?.length && !parseMcpServer(server).success) {
        return false;
      }
      const statements = mcpFor(botId);
      const others = Number(statements.countOthers.get(botId, server.name)?.['n'] ?? 0);
      if (others >= mcpServerMaxCount) {
        return false;
      }
      if (
        botId === sharedMcpScope &&
        !sharedMcp.select.all(botId).some((row) => text(row, 'name') === server.name)
      ) {
        for (const row of db
          .prepare(
            'SELECT id,template_id FROM bots WHERE template_id IS NOT NULL OR restricted_mcp=1',
          )
          .all()) {
          if (
            !golemTemplates
              .find((t) => t.id === nullable(row, 'template_id'))
              ?.servers.includes(server.name)
          )
            insertMcpOff.run(text(row, 'id'), server.name);
        }
      }
      statements.deleteOAuth.run(botId, server.name);
      const ask = server.askEachTool === undefined ? null : Number(server.askEachTool);
      // Older gateways read only command and args for plain stdio. Keep richer
      // configurations together in the JSON column so a downgrade skips unknown fields.
      if ('command' in server && !server.env?.length) {
        const { command, args } = server;
        statements.upsert.run(botId, server.name, command, JSON.stringify(args), null, ask, ask);
      } else {
        const { name, askEachTool: _flag, ...config } = server;
        statements.upsert.run(botId, name, '', '[]', JSON.stringify(config), ask, ask);
      }
      return true;
    },
    setMcpAskEachTool(botId, name, askEachTool) {
      return mcpFor(botId).askEachTool.run(Number(askEachTool), botId, name).changes > 0;
    },
    deleteMcpServer(botId, name) {
      const statements = mcpFor(botId);
      let deleted = false;
      inTransaction(() => {
        statements.deleteOAuth.run(botId, name);
        if (botId === sharedMcpScope) {
          deleteMcpOffEverywhere.run(name);
        }
        deleted = statements.delete.run(botId, name).changes > 0;
      });
      return deleted;
    },
    listSecrets() {
      return listSecretViews();
    },
    saveSecret(name, request, at) {
      const existing = selectSecret.get(name);
      if (existing === undefined && request.value === undefined) {
        return { ok: false, reason: 'needs_value' };
      }
      if (existing === undefined && Number(countSecrets.get()?.['n'] ?? 0) >= secretsMax) {
        return { ok: false, reason: 'limit' };
      }
      if (request.botIds?.some((botId) => getBot(botId) === null)) {
        return { ok: false, reason: 'unknown_golem' };
      }
      inTransaction(() => {
        const hosts =
          request.hosts === undefined
            ? storedHosts(existing?.['hosts'])
            : (secretHosts(request.hosts) ?? []);
        const computers =
          request.computers === undefined
            ? storedHosts(existing?.['computers'])
            : (secretComputers(request.computers) ?? []);
        const origin = hosts.length > 0 || computers.length > 0 ? 'form' : 'owner';
        const storedHostList = origin === 'form' ? JSON.stringify(hosts) : null;
        const storedComputers = computers.length > 0 ? JSON.stringify(computers) : null;
        if (existing === undefined) {
          insertSecret.run(
            name,
            request.value ?? '',
            Number(request.allGolems ?? false),
            at,
            origin,
            storedHostList,
            storedComputers,
          );
        } else {
          const allGolems = request.allGolems === undefined ? null : Number(request.allGolems);
          updateSecret.run(request.value ?? null, allGolems, at, name);
          if (request.hosts !== undefined || request.computers !== undefined) {
            updateSecretHosts.run(origin, storedHostList, storedComputers, name);
          }
        }
        if (request.botIds !== undefined) {
          deleteSecretGrants.run(name);
          for (const botId of request.botIds) {
            insertSecretGrant.run(name, botId);
          }
        }
      });
      const secret = listSecretViews().find((entry) => entry.name === name);
      if (secret === undefined) {
        throw new Error('saved secret is missing');
      }
      return { ok: true, created: existing === undefined, secret };
    },
    deleteSecret(name) {
      let deleted = false;
      inTransaction(() => {
        deleteSecretGrants.run(name);
        deleted = deleteSecretStmt.run(name).changes > 0;
      });
      return deleted;
    },
    saveGolemSecret(botId, name, value, binding, at, keepGrants = false) {
      const existing = selectSecret.get(name);
      if (existing === undefined && Number(countSecrets.get()?.['n'] ?? 0) >= secretsMax) {
        return { ok: false, reason: 'limit' };
      }
      if (getBot(botId) === null) {
        return { ok: false, reason: 'unknown_golem' };
      }
      const hosts = JSON.stringify(binding.hosts);
      const computers = binding.computers.length > 0 ? JSON.stringify(binding.computers) : null;
      inTransaction(() => {
        if (keepGrants && existing !== undefined) {
          updateGrantedFormSecret.run(value, at, hosts, computers, name);
          return;
        }
        upsertFormSecret.run(name, value, at, hosts, computers);
        deleteSecretGrants.run(name);
        insertSecretGrant.run(name, botId);
      });
      const secret = listSecretViews().find((entry) => entry.name === name);
      if (secret === undefined) {
        throw new Error('saved secret is missing');
      }
      return { ok: true, created: existing === undefined, secret };
    },
    formSecretsFor(botId) {
      const sealed = Number(members.golemShared(botId));
      return new Map(
        selectFormSecrets.all(botId, sealed).map(
          (row) =>
            [
              text(row, 'name'),
              {
                value: text(row, 'value'),
                hosts: storedHosts(row['hosts']),
                computers: storedHosts(row['computers']),
              },
            ] as const,
        ),
      );
    },
    secretValuesFor(botId) {
      const sealed = Number(members.golemShared(botId));
      return new Map(
        selectGolemSecrets
          .all(botId, sealed)
          .map((row) => [text(row, 'name'), text(row, 'value')] as const),
      );
    },
    redactableSecretsFor(botId) {
      return new Map(
        selectGolemSecrets
          .all(botId, 0)
          .map((row) => [text(row, 'name'), text(row, 'value')] as const),
      );
    },
    secretsKeptFrom(botId) {
      return new Map(
        selectKeptSecrets.all(botId).map((row) => [text(row, 'name'), text(row, 'value')] as const),
      );
    },
    readMcpOAuth(botId, name) {
      const row = mcpFor(botId).selectOAuth.get(botId, name);
      if (row === undefined) {
        return null;
      }
      try {
        return parseMcpOAuthTokens(JSON.parse(text(row, 'tokens')));
      } catch {
        return null;
      }
    },
    saveMcpOAuth(botId, name, tokens) {
      mcpFor(botId).upsertOAuth.run(botId, name, JSON.stringify(tokens));
    },
    deleteMcpOAuth(botId, name) {
      mcpFor(botId).deleteOAuth.run(botId, name);
    },
    insertRoutine(routine, hookSecret) {
      if (!getBot(routine.botId)) {
        throw new Error('Bot not found');
      }
      if (hookSecret !== undefined && routine.kind !== 'webhook') {
        throw new Error('Only a webhook has a secret');
      }
      inTransaction(() => {
        insertRoutineStmt.run(
          routine.id,
          routine.botId,
          routine.name,
          routine.kind,
          routine.schedule,
          routine.prompt,
          routine.quiet ? 1 : 0,
          routine.createdAt,
          routine.nextRunAt,
          routine.once === true ? 1 : 0,
        );
        if (hookSecret !== undefined) {
          storeHookSecret(routine.id, routine.botId, hookSecret, routine.createdAt);
        }
      });
      const stored = selectRoutine.get(routine.id);
      if (!stored) {
        throw new Error('Routine was not stored');
      }
      return toRoutine(stored);
    },
    listRoutines(botId) {
      if (!getBot(botId)) {
        return null;
      }
      return selectRoutines.all(botId).map((row) => toRoutine(row));
    },
    getRoutine(id) {
      const row = selectRoutine.get(id);
      return row ? toRoutine(row) : null;
    },
    updateRoutine(id, fields) {
      inTransaction(() => {
        db.prepare('DELETE FROM routine_chat_cursor WHERE routine_id=?').run(id);
        updateRoutineStmt.run(
          fields.name,
          fields.schedule,
          fields.prompt,
          fields.quiet ? 1 : 0,
          id,
        );
        if (fields.nextRunAt !== undefined) {
          updateRoutineRun.run(fields.nextRunAt, id);
        }
      });
      const row = selectRoutine.get(id);
      return row ? toRoutine(row) : null;
    },
    listDueRoutines(nowIso) {
      return selectDueRoutines.all(nowIso).map((row) => toRoutine(row));
    },
    markRoutineRun(id, nextRunAt) {
      updateRoutineRun.run(nextRunAt, id);
    },
    routineLastRun(id) {
      const row = selectRoutineLastRun.get(id);
      return row === undefined ? null : nullable(row, 'last_run_at');
    },
    setRoutineLastRun(id, at) {
      updateRoutineLastRun.run(at, id);
    },
    setHookSecret(routineId, secret, at) {
      const row = selectRoutine.get(routineId);
      if (row === undefined || text(row, 'kind') !== 'webhook') {
        return false;
      }
      inTransaction(() => storeHookSecret(routineId, text(row, 'bot_id'), secret, at));
      return true;
    },
    hookSecret(routineId) {
      const row = selectHookSecret.get(hookSecretName(routineId));
      return row === undefined ? null : text(row, 'value');
    },
    deleteRoutine(id) {
      const name = hookSecretName(id);
      inTransaction(() => {
        deleteSecretGrants.run(name);
        deleteSecretStmt.run(name);
        deleteRoutineStmt.run(id);
      });
    },
    startRoutineRun(run) {
      inTransaction(() => {
        if (run.queued && !autonomy.consume(run.routineId))
          throw new Error('Routine slot no longer pending');
        insertRoutineRunStmt.run(run.id, run.routineId, run.botId, run.startedAt);
        autonomy.archive(run.botId, run.routineId, routineRunsKept);
        trimRoutineRuns.run(run.routineId, run.routineId, routineRunsKept);
      });
    },
    finishRoutineRun(id, result, output, finishedAt, observation, replyIds) {
      const finish = () =>
        finishRoutineRunStmt.run(
          finishedAt,
          result,
          output,
          replyIds ? JSON.stringify(replyIds) : null,
          id,
        );
      if (!observation) {
        finish();
        return;
      }
      inTransaction(() => {
        finish();
        autonomy.evaluate(id, observation.value, observation.met);
      });
    },
    setCompanionResultsRead({ ids, read }, since, at) {
      return (
        setResultsRead.run({ ids: JSON.stringify(ids), read: Number(read), since, at }).changes ===
        ids.length
      );
    },
    companionResults(since, folder = 'new') {
      const query = folder === 'read' ? readResults : recentResults;
      return query.all(since, companionResultsLimit).map((row) => {
        const run = toRoutineRun(row);
        const botId = text(row, 'bot_id');
        const ids = nullable(row, 'reply_ids');
        const matches =
          ids === null
            ? legacyReply.all(botId, run.startedAt, run.finishedAt, run.output)
            : resultReplies.all(ids, botId);
        const replies = ids === null && matches.length !== 1 ? [] : matches;
        return {
          id: run.id,
          routineId: run.routineId,
          name: text(row, 'name'),
          botId,
          golem: text(row, 'golem'),
          finishedAt: run.finishedAt,
          output: replies.map((reply) => text(reply, 'content')).join('\n\n') || run.output,
          attachments: replies.flatMap((reply) => parseAttachments(nullable(reply, 'attachments'))),
        };
      });
    },
    failedRoutineCounts() {
      return new Map(failedRoutines.all().map((row) => [text(row, 'bot_id'), integer(row, 'n')]));
    },
    listRoutineRuns(routineId) {
      return selectRoutineRuns.all(routineId, routineRunListLimit).map((row) => toRoutineRun(row));
    },
    getRoutineRun(routineId, runId) {
      const row = selectRoutineRun.get(routineId, runId);
      return row ? toHookRun(row) : null;
    },
    failUnfinishedRoutineRuns(output, finishedAt) {
      let count = 0;
      inTransaction(() => {
        autonomy.interrupt();
        count = Number(failUnfinishedRoutineRunsStmt.run(finishedAt, output).changes);
      });
      return count;
    },
    deleteMessage(id) {
      const row = selectMessageBot.get(id);
      if (deleteMessageStmt.run(id).changes > 0 && row) {
        botChanged(text(row, 'bot_id'));
      }
    },
    earlierAnswers(botId, beforeId, replyToId) {
      const answers =
        replyToId === null
          ? selectEarlierAnswers.all(botId, beforeId)
          : selectQuotedAnswer.all(botId, beforeId, replyToId);
      return answers.map((row) => text(row, 'content'));
    },
    getMessage(botId, id) {
      const row = selectBotMessage.get(botId, id);
      return row ? toMessage(row) : null;
    },
    deleteBotMessage(botId, id) {
      const deleted = deleteBotMessageStmt.run(botId, id).changes > 0;
      if (deleted) {
        botChanged(botId);
      }
      return deleted;
    },
    setReactions(botId, id, reactions) {
      const unique = [...new Set(reactions)];
      if (
        updateReactions.run(unique.length > 0 ? JSON.stringify(unique) : null, botId, id).changes >
        0
      ) {
        botChanged(botId);
      }
      return this.getMessage(botId, id);
    },
    takeNewReactions(botId) {
      const found: NewReaction[] = [];
      inTransaction(() => {
        for (const row of selectUnseenReactions.all(botId)) {
          const id = text(row, 'id');
          const seenList = parseReactions(nullable(row, 'reactions_seen'));
          const currentList = parseReactions(nullable(row, 'reactions'));
          const seen = new Set(seenList);
          const current = new Set(currentList);
          const added = currentList.filter((reaction) => !seen.has(reaction));
          const removed = seenList.filter((reaction) => !current.has(reaction));
          if (added.length > 0 || removed.length > 0) {
            found.push({
              messageId: id,
              content: text(row, 'content'),
              reactions: added,
              ...(removed.length > 0 ? { removed } : {}),
            });
          }
          markReactionsSeen.run(botId, id);
        }
      });
      return found;
    },
    reactionsUnseen(botId, id) {
      const row = selectReactionPair.get(botId, id);
      if (row === undefined) {
        return false;
      }
      const seen = new Set(parseReactions(nullable(row, 'reactions_seen')));
      const current = new Set(parseReactions(nullable(row, 'reactions')));
      return seen.size !== current.size || [...current].some((reaction) => !seen.has(reaction));
    },
    onBotChange(listener) {
      changeListeners.add(listener);
      return () => {
        changeListeners.delete(listener);
      };
    },
    onContextChange(listener) {
      contextListeners.add(listener);
      return () => {
        contextListeners.delete(listener);
      };
    },
    onApprovalChange(listener) {
      approvalListeners.add(listener);
      return () => {
        approvalListeners.delete(listener);
      };
    },
    ensureHostDevice(nowIso) {
      const existing = selectDevice.get(hostDeviceId);
      if (existing) {
        return toDevice(existing);
      }
      const device: Device = {
        id: hostDeviceId,
        name: 'Host',
        platform: 'host',
        role: 'node',
        createdAt: nowIso,
        revokedAt: null,
        lastSeenAt: null,
      };
      insertDeviceStmt.run(
        device.id,
        device.name,
        device.platform,
        device.role,
        null,
        device.createdAt,
        null,
        null,
        null,
      );
      return device;
    },
    identifyDevice(identity, nowIso) {
      if (identity.id === hostDeviceId) {
        return this.ensureHostDevice(nowIso);
      }
      const row = selectNamedDevice.get(identity.id);
      if (row === undefined) {
        insertNamedDeviceStmt.run(
          identity.id,
          identity.name,
          identity.platform,
          'node',
          null,
          nowIso,
          null,
          nowIso,
          null,
        );
      }
      const stored = row ?? selectNamedDevice.get(identity.id);
      if (
        stored === undefined ||
        nullable(stored, 'revoked_at') !== null ||
        nullable(stored, 'token_hash') !== null
      ) {
        return null;
      }
      if (
        row !== undefined &&
        (text(row, 'name') !== identity.name || text(row, 'platform') !== identity.platform)
      ) {
        renameNamedDevice.run(identity.name, identity.platform, identity.id);
      }
      const seen = nullable(stored, 'last_seen_at');
      if (seen === null || Date.parse(nowIso) - Date.parse(seen) >= 60_000) {
        touchDeviceStmt.run(nowIso, identity.id);
      }
      return this.getDevice(identity.id);
    },
    insertDevice(device, tokenHash, memberId) {
      insertDeviceStmt.run(
        device.id,
        device.name,
        device.platform,
        device.role,
        tokenHash,
        device.createdAt,
        device.revokedAt,
        device.lastSeenAt,
        memberId === undefined || memberId === ownerMemberId ? null : memberId,
      );
      return device;
    },
    listDevices() {
      return selectDevices.all().map((row) => toDevice(row));
    },
    getDevice(id) {
      const row = selectDevice.get(id);
      return row ? toDevice(row) : null;
    },
    findDeviceByToken(token) {
      const hash = Buffer.from(sha256Text(token));
      for (const row of selectLiveDeviceHashes.all(ownerMemberId)) {
        const stored = Buffer.from(text(row, 'token_hash'));
        if (stored.length === hash.length && timingSafeEqual(stored, hash)) {
          return toDevice(row);
        }
      }
      return null;
    },
    deadDeviceToken(token) {
      const hash = Buffer.from(sha256Text(token));
      return selectAllDeviceHashes.all().some((row) => {
        const stored = Buffer.from(text(row, 'token_hash'));
        return stored.length === hash.length && timingSafeEqual(stored, hash);
      })
        ? this.findDeviceByToken(token) === null
        : false;
    },
    revokeDevice(id, revokedAt) {
      if (id === hostDeviceId) {
        return null;
      }
      const updated = revokeDeviceStmt.run(revokedAt, id);
      if (Number(updated.changes) !== 1) {
        return null;
      }
      const row = selectDevice.get(id);
      return row ? toDevice(row) : null;
    },
    touchDevice(id, seenAt) {
      const updated = touchDeviceStmt.run(seenAt, id);
      if (Number(updated.changes) !== 1) {
        return null;
      }
      const row = selectDevice.get(id);
      return row ? toDevice(row) : null;
    },
    readVapidKeys() {
      const row = selectVapid.get();
      return row
        ? { publicKey: text(row, 'public_key'), privateKey: text(row, 'private_key') }
        : null;
    },
    writeVapidKeys(keys) {
      insertVapid.run(keys.publicKey, keys.privateKey);
    },
    savePushSubscription(subscription) {
      upsertPushSubscription.run(
        subscription.endpoint,
        subscription.deviceId,
        subscription.p256dh,
        subscription.auth,
        subscription.createdAt,
      );
      trimPushSubscriptions.run(subscription.deviceId, subscription.deviceId);
    },
    deletePushSubscription(endpoint) {
      const removed = deletePushAny.run(endpoint);
      return Number(removed.changes) > 0;
    },
    listPushSubscriptions() {
      return selectPushSubscriptions.all().map((row) => ({
        endpoint: text(row, 'endpoint'),
        deviceId: text(row, 'device_id'),
        p256dh: text(row, 'p256dh'),
        auth: text(row, 'auth'),
        createdAt: text(row, 'created_at'),
      }));
    },
    insertPairing(pairing) {
      insertPairingStmt.run(
        pairing.id,
        sha256Text(pairing.code),
        pairing.name,
        pairing.platform,
        pairing.expiresAt,
        pairing.memberId === undefined || pairing.memberId === ownerMemberId
          ? null
          : pairing.memberId,
      );
    },
    pairingState(id, nowIso, cancel) {
      if (cancel) cancelPairingStmt.run(id);
      const row = pairingStateStmt.get(id);
      if (!row) return 'expired';
      if (row.consumed_at !== null) return 'paired';
      return String(row.expires_at) > nowIso ? 'pending' : 'expired';
    },

    takePairing(code, nowIso) {
      const hash = sha256Text(code.trim().toUpperCase());
      db.exec('BEGIN IMMEDIATE');
      try {
        const row = selectPairing.get(hash);
        if (!row || nullable(row, 'consumed_at') !== null || text(row, 'expires_at') <= nowIso) {
          db.exec('COMMIT');
          return null;
        }
        const updated = consumePairing.run(nowIso, hash);
        db.exec('COMMIT');
        if (Number(updated.changes) !== 1) {
          return null;
        }
        return {
          name: text(row, 'name'),
          platform: pairedPlatform(text(row, 'platform')),
          memberId: nullable(row, 'member_id'),
        };
      } catch (error) {
        if (db.isTransaction) {
          db.exec('ROLLBACK');
        }
        throw error;
      }
    },
    insertLocalCommand(command) {
      insertLocalCommandStmt.run(
        command.id,
        command.deviceId,
        command.botId,
        command.content,
        command.status,
        command.result,
        command.createdAt,
      );
      return command;
    },
    listPendingCommands(deviceId) {
      return selectPendingCommands.all(deviceId).map((row) => toLocalCommand(row));
    },
    findLocalCommand(id, deviceId) {
      const row = selectLocalCommand.get(id, deviceId);
      return row ? toLocalCommand(row) : null;
    },
    completeLocalCommand(id, deviceId, result) {
      const updated = completeLocalCommandStmt.run(result, id, deviceId);
      if (Number(updated.changes) !== 1) {
        return null;
      }
      const row = selectLocalCommand.get(id, deviceId);
      return row ? toLocalCommand(row) : null;
    },
    messageSeq(id) {
      const row = selectMessageSeq.get(id);
      return row ? integer(row, 'seq') : null;
    },
    listContextRows(botId, seq, limit) {
      return selectContextRows
        .all(botId, seq, limit)
        .reverse()
        .map((row) => {
          const role = text(row, 'role');
          if (role !== 'user' && role !== 'assistant') throw new Error('Invalid message role');
          return { seq: integer(row, 'seq'), role, content: text(row, 'content') };
        });
    },
    listMessagesAfter(botId, seq, limit) {
      return selectMessagesAfter
        .all(botId, seq, limit)
        .map((row) => ({ ...toMessage(row), seq: integer(row, 'seq') }));
    },
    listSessionMessagesAfter(botId, sessionId, seq, limit) {
      return selectSessionMessagesAfter
        .all(sessionId, botId, seq, limit)
        .map((row) => ({ ...toMessage(row), seq: integer(row, 'seq') }));
    },
    agentGeneration(botId) {
      const row = selectGeneration.get(botId);
      return row ? integer(row, 'agent_generation') : null;
    },
    getAgentSession(botId, agent) {
      const row = selectAgentSession.get(botId, agent);
      if (!row) {
        return null;
      }
      return {
        id: text(row, 'session_id'),
        seenSeq: row['seen_seq'] === null ? null : integer(row, 'seen_seq'),
        replySeq: row['reply_seq'] === null ? null : integer(row, 'reply_seq'),
        startedSeq: row['started_seq'] === null ? null : integer(row, 'started_seq'),
        usedTokens: row['used_tokens'] === null ? null : integer(row, 'used_tokens'),
        lastTurnAt: row['last_turn_at'] === null ? null : text(row, 'last_turn_at'),
        instructionsHash: row['instructions_hash'] === null ? null : text(row, 'instructions_hash'),
        contextHashes: parseContextHashes(
          row['context_hashes'] === null ? null : text(row, 'context_hashes'),
        ),
      };
    },
    saveAgentSession(botId, agent, generation, session, sessionAgent = agent) {
      upsertAgentSession.run(
        sessionAgent,
        session.id,
        session.seenSeq,
        session.replySeq,
        session.startedSeq ?? null,
        session.usedTokens ?? null,
        session.lastTurnAt ?? null,
        session.instructionsHash ?? null,
        session.contextHashes === undefined || session.contextHashes === null
          ? null
          : JSON.stringify(session.contextHashes),
        botId,
        agent,
        generation,
      );
      contextChanged(botId);
    },
    clearAgentSession(botId, generation) {
      deleteAgentSessionOf.run(botId, botId, generation);
      contextChanged(botId);
    },
    golemActivity(botId) {
      return {
        replied: selectReplied.get(botId) !== undefined,
        actions: selectApprovalActions.all(botId).map((row) => text(row, 'action')),
      };
    },
    golemsWithoutCapabilities() {
      return selectUndecidedCapabilities.all().map((row) => text(row, 'id'));
    },
    forgetAgentSessions() {
      const chats = Number(db.prepare('DELETE FROM agent_sessions').run().changes);
      const sessions = Number(
        db
          .prepare(
            `UPDATE golem_sessions SET acp_session_id = NULL, seen_seq = NULL, reply_seq = NULL,
               started_seq = NULL, used_tokens = NULL, instructions_hash = NULL,
               context_hashes = NULL
             WHERE acp_session_id IS NOT NULL`,
          )
          .run().changes,
      );
      return chats + sessions;
    },
    recordChatRequest: recordRequest,
    requestOfMessage(botId, messageId) {
      const row = selectRequestOfMessage.get(botId, messageId);
      return row ? text(row, 'request_id') : null;
    },
    getChatRequest(botId, requestId) {
      const row = selectChatRequest.get(botId, requestId);
      return row ? toChatRequest(row) : null;
    },
    finishChatRequest(botId, requestId, replyId) {
      finishChatRequestStmt.run(replyId, botId, requestId);
    },
    claimChatRequest(botId, requestId) {
      return Number(resumeChatRequestStmt.run(botId, requestId).changes) > 0;
    },
    listUnfinishedChatRequests(sinceIso) {
      return selectOpenChatRequests
        .all(sinceIso)
        .map((row) => ({ ...toChatRequest(row), botId: text(row, 'bot_id') }));
    },
    close() {
      shopping.close();
      db.close();
    },
    ...members,
    ...boards,
    ...recaps,
    automation: createAutomationStore(db, inTransaction),
    followUps: createFollowUps(db, inTransaction, (bot, cmd, now, next) => {
      insertRoutineStmt.run(
        randomUUID(),
        bot,
        cmd.name,
        'cron',
        cmd.schedule,
        cmd.prompt,
        cmd.quiet ? 1 : 0,
        now.toISOString(),
        next.toISOString(),
        0,
      );
    }),
    agenda,
    shopping,
    userPlugins,
    ...sketches,
    ...sessions,
    ...channels,
    ...boardsWithChannels(boards, channels),
    companionPresets: createCompanionPresets(db),
    browserSources: createBrowserSources(db),
    stt: createSttStore(db, dbPath),
    ...tokenUsage,
    readContext: contexts.readContext,
    writeContext(botId, state) {
      contexts.writeContext(botId, state);
      contextChanged(botId);
    },
    autonomy,
    ...usageHistory,
    recordUsage(record) {
      usageHistory.recordUsage(record);
      const now = Date.parse(record.at);
      if (Number.isFinite(now) && now - usagePrunedAt >= usagePruneEveryMs) {
        pruneUsageAt(new Date(now));
      }
    },
    pruneUsage: (now) => pruneUsageAt(now),
  };
}

const usagePruneEveryMs = 60 * 60 * 1000;

function toChatRequest(row: Row): ChatRequest {
  return {
    requestId: text(row, 'request_id'),
    messageId: text(row, 'message_id'),
    replyId: nullable(row, 'reply_id'),
    finished: integer(row, 'finished') === 1,
    resumed: integer(row, 'resumed') === 1,
  };
}

function insertNewBotFailed(id: string): never {
  throw new Error(`Bot was not stored: ${id}`);
}

function parseMcpOAuthTokens(value: unknown): McpOAuthTokens | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const row = value as Record<string, unknown>;
  const str = (field: string): string | null =>
    typeof row[field] === 'string' ? (row[field] as string) : null;
  const serverUrl = str('serverUrl');
  const clientId = str('clientId');
  const tokenEndpoint = str('tokenEndpoint');
  const resource = str('resource');
  const accessToken = str('accessToken');
  if (
    serverUrl === null ||
    clientId === null ||
    tokenEndpoint === null ||
    resource === null ||
    accessToken === null
  ) {
    return null;
  }
  return {
    serverUrl,
    clientId,
    tokenEndpoint,
    resource,
    accessToken,
    refreshToken: str('refreshToken'),
    expiresAt: typeof row['expiresAt'] === 'number' ? row['expiresAt'] : null,
    ...(row['clientAuth'] === 'client_secret_post' || row['clientAuth'] === 'client_secret_basic'
      ? { clientAuth: row['clientAuth'] }
      : {}),
  };
}
