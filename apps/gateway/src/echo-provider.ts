import type { BriefQuestion } from './brief-question.js';
import type { AutoEffort } from './auto-effort.js';
import type { McpServer } from '@fauve/shared';
import type { UsageTrigger } from '@fauve/shared/usage';
import type { HttpMcpServer } from './browser-mcp.js';
import { statusInstruction } from './activity-status.js';
import {
  autonomousInstruction,
  deviceOriginInstruction,
  chatContentInstruction,
  verifyInstruction,
  learnSkillInstruction,
  usedSkillInstruction,
  interfaceInstruction,
  manualInstruction,
  mcpInstruction,
  memoryInstruction,
} from './model-context.js';
import { printable } from './printable.js';
import type { ContextHashes, ContextSection } from './turn-context.js';
import type { AgentProcesses } from './background-jobs.js';
import { toolBatchingInstruction } from './tool-batch.js';

export const echoSliceSize = 8;

export type TurnImage = { readonly mimeType: string; readonly data: string };

export type ModelTurn = {
  readonly trigger?: UsageTrigger | 'router';
  /** The worker's assignment. The coordinator's report also uses the ask_bot trigger. */
  readonly delegated?: boolean;
  readonly prepareRouter?: boolean;
  readonly quickAsk?: boolean;
  readonly voiceCall?: boolean;
  readonly companion?: 'prepare' | 'reply';
  readonly selectedModel?: (model: string) => void;
  readonly codeDirectory?: string;
  readonly workerPane?: import('./tmux-worker.js').WorkerPane;
  readonly botName: string;
  readonly routine?: 'quiet' | 'regular';
  readonly botDescription?: string | null;
  readonly messages: readonly {
    readonly role: 'user' | 'assistant';
    readonly content: string;
  }[];
  readonly context?: string;
  readonly contextSections?: readonly ContextSection[];
  readonly turnContext?: string;
  readonly images?: readonly TurnImage[];
  readonly signal?: AbortSignal;
  readonly botId?: string;
  readonly model?: string | undefined;
  readonly effort?: string;
  readonly autoEffort?: AutoEffort;
  readonly mcpServers?: readonly McpServer[];
  readonly mcpAsksEachTool?: (server: string) => boolean;
  readonly browserMcp?: HttpMcpServer;
  readonly reviewReply?: (tail: string, toolAttempted: boolean, browser: boolean) => string | null;
  readonly reviewVisual?: () => Promise<string | null>;
  readonly botsMcp?: HttpMcpServer;
  /** Whether `botsMcp` has the tools that look back: an agent reads the list of tools once. */
  readonly looksBack?: boolean;
  readonly boardMcp?: HttpMcpServer;
  readonly companionMcp?: HttpMcpServer;
  readonly appInstruction?: string;
  readonly pluginsMcp?: HttpMcpServer;
  readonly pluginInstruction?: string;
  readonly computerMcp?: HttpMcpServer;
  readonly tabMcp?: HttpMcpServer;
  readonly uiMcp?: HttpMcpServer;
  readonly definitionContext?: string;
  readonly question?: BriefQuestion;
  readonly greetingContext?: { context: string; contextSections: readonly ContextSection[] };
  readonly skillCatalogue?: { context: string; contextSections: readonly ContextSection[] };
  readonly route?: string;
  readonly agentSession?: {
    readonly id: string | null;
    readonly missed?: readonly { readonly role: 'user' | 'assistant'; readonly content: string }[];
    readonly instructionsHash?: string | null;
    readonly contextHashes?: ContextHashes | null;
    save(
      id: string,
      state?: {
        readonly inputTokens: number | null;
        readonly instructionsHash?: string | null;
        readonly contextHashes?: ContextHashes | null;
        readonly windowTokens?: number | null;
      },
    ): void;
    clear(): void;
    readonly summary?: {
      readonly text: string;
      readonly recent: readonly { readonly role: 'user' | 'assistant'; readonly content: string }[];
    };
  };
  readonly steering?: TurnSteering;
  readonly warmKey?: string;
  readonly instructions?: string;
  readonly autonomous?: boolean;
  readonly processes?: AgentProcesses;
  readonly toolInput?: (input: unknown) => void;
  readonly mcpAuthFailed?: (server: string) => void;
  readonly usage?: (usage: TurnUsage) => void;
};

export type TurnUsage = {
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cacheReadTokens: number | null;
  readonly cacheWriteTokens: number | null;
  readonly totalTokens: number | null;
  readonly cost: number | null;
  readonly costCurrency: string | null;
};

export type TurnSteering = {
  correct?: (text: string) => Promise<boolean>;
  send: ((text: string) => Promise<boolean>) | null;
};

export const agentToolKinds = [
  'read',
  'edit',
  'delete',
  'move',
  'search',
  'execute',
  'think',
  'fetch',
  'switch_mode',
  'other',
] as const;

export type AgentToolKind = (typeof agentToolKinds)[number];

export type ModelPermission = {
  readonly kind: 'permission';
  readonly toolKind: AgentToolKind;
  readonly summary: string;
  readonly ownTool?: boolean;
  answer(decision: 'allow_once' | 'allow_always' | 'reject'): void;
};

export type ModelStatus =
  | { readonly kind: 'status'; readonly text: string }
  | { readonly kind: 'compaction'; readonly text: string };

export type ModelChunk = string | ModelPermission | ModelStatus;

export type ModelProvider = {
  readonly id: 'echo' | 'openai-compatible' | 'ollama' | 'claude-code' | 'acp';
  readonly label?: string;
  complete(turn: ModelTurn): AsyncIterable<ModelChunk>;
  warmRoute?(key: string): string | undefined;
  prepareWorker?(botId: string, forQuestion?: boolean): Promise<void>;
  prepareRouter?(botId: string, sessionId: string | null): Promise<void>;
};

export function botIntro(
  turn: Pick<ModelTurn, 'botName' | 'botDescription' | 'mcpServers' | 'autonomous' | 'routine'>,
  ui: string = interfaceInstruction,
): string {
  const intro = `You are ${turn.botName}, an agent in Fauve, a personal multi-agent assistant app. You run on a private host and chat through the desktop or phone app. Reply in a natural, conversational way.\n\n${deviceOriginInstruction}`;
  const description = printable(turn.botDescription ?? '').trim();
  const about = description.length > 0 ? `\n\nAbout you from Agent settings: ${description}` : '';
  const autonomous = turn.autonomous === true;
  const quiet = turn.routine === 'quiet';
  const learning =
    turn.routine === undefined
      ? `${memoryInstruction}\n\n${learnSkillInstruction}`
      : usedSkillInstruction;
  const mcp =
    turn.mcpServers === undefined
      ? ''
      : `\n\n${mcpInstruction(turn.mcpServers, autonomous, quiet)}`;
  const approvals = `\n\n${autonomous ? autonomousInstruction : manualInstruction}`;
  return `${intro}${about}\n\n${statusInstruction}\n\n${toolBatchingInstruction}\n\n${learning}\n\n${chatContentInstruction}\n\n${verifyInstruction}${ui.length > 0 ? `\n\n${ui}` : ''}${mcp}${approvals}`;
}

export function withoutOriginLine(content: string): string {
  return content.replace(/^Message sent from: [^\n]*\n\n/, '');
}

export class EchoModelProvider implements ModelProvider {
  readonly id = 'echo' as const;
  readonly label = 'Echo';

  async *complete(turn: ModelTurn): AsyncIterable<string> {
    const lastUser = turn.messages.findLast((message) => message.role === 'user');
    const text = `Echo: ${withoutOriginLine(lastUser?.content ?? '')}`;
    for (let index = 0; index < text.length; index += echoSliceSize) {
      yield text.slice(index, index + echoSliceSize);
    }
  }
}
