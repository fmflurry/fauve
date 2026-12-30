import {
  consumeSseBuffer,
  consumeTabStream,
  parseApproval,
  parseBot,
  parseMessageList,
  transcriptionPath,
  parseVoiceStatus,
  parseVoiceTranscript,
  voiceContentType,
  voiceMaxBytes,
  type Approval,
  type Bot,
  type BotStreamEvent,
  type ChatMessage,
  type OwnerFile,
  type DeviceDescriptor,
  type GolemTabAnswer,
  type GolemTabEvent,
  type ServerEvent,
  type TabAnswer,
  type TabCommandEvent,
  type TabPresence,
  type VoiceStatus,
} from '@fauve/shared';
import { readBotEvents } from './live-sync';
import type { FetchLike } from './pairing';
import { forgetSession, type GatewaySession, type StorageArea } from './session-store';

export class GatewayError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const streamIdleMs = 30_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function errorOf(response: Response): Promise<GatewayError> {
  const payload: unknown = await response.json().catch(() => null);
  const error = isRecord(payload) && isRecord(payload.error) ? payload.error : {};
  const code = typeof error.code === 'string' ? error.code : 'http_error';
  const message =
    typeof error.message === 'string' && error.message.length > 0
      ? error.message
      : `The gateway answered ${response.status}`;
  return new GatewayError(response.status, code, message);
}

export async function readChatStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: ServerEvent) => void,
  idleMs: number = streamIdleMs,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const idle = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new GatewayError(0, 'stream_idle', 'The agent stopped answering')),
          idleMs,
        );
      });
      const chunk = await Promise.race([reader.read(), idle]).finally(() => clearTimeout(timer));
      if (chunk.done) {
        break;
      }
      buffer += decoder.decode(chunk.value, { stream: true });
      const consumed = consumeSseBuffer(buffer);
      buffer = consumed.rest;
      for (const event of consumed.events) {
        onEvent(event);
      }
    }
    const last = consumeSseBuffer(`${buffer}${decoder.decode()}\n\n`);
    for (const event of last.events) {
      onEvent(event);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export async function readTabStream(
  body: ReadableStream<Uint8Array>,
  onCommand: (event: TabCommandEvent) => void,
  onUnknown: (id: string) => void,
  idleMs: number = streamIdleMs,
  onGolem?: (event: GolemTabEvent) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const idle = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new GatewayError(0, 'stream_idle', 'The gateway stopped answering')),
          idleMs,
        );
      });
      const chunk = await Promise.race([reader.read(), idle]).finally(() => clearTimeout(timer));
      if (chunk.done) {
        return;
      }
      buffer += decoder.decode(chunk.value, { stream: true });
      const read = consumeTabStream(buffer);
      buffer = read.rest;
      read.events.forEach(onCommand);
      if (onGolem !== undefined) {
        read.golem.forEach(onGolem);
      }
      read.unknown.forEach(onUnknown);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export class GatewayClient {
  constructor(
    private readonly session: GatewaySession,
    private readonly fetchFn: FetchLike,
    private readonly onUnauthorized: () => void,
  ) {}

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${this.session.token}`);
    let response: Response;
    try {
      response = await this.fetchFn(`${this.session.baseUrl}${path}`, { ...init, headers });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw error;
      }
      throw new GatewayError(0, 'unreachable', 'The gateway could not be reached');
    }
    if (response.status === 401) {
      this.onUnauthorized();
      throw new GatewayError(401, 'unauthorized', 'This browser is no longer paired');
    }
    if (!response.ok) {
      throw await errorOf(response);
    }
    return response;
  }

  private async json(path: string, init?: RequestInit): Promise<unknown> {
    const response = await this.request(path, init);
    return response.json().catch(() => {
      throw new GatewayError(response.status, 'invalid_json', 'The gateway sent a broken answer');
    });
  }

  private postJson(path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
    return this.request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      ...(signal === undefined ? {} : { signal }),
    });
  }

  async listBots(): Promise<Bot[]> {
    const payload = await this.json('/v1/bots');
    if (!isRecord(payload) || !Array.isArray(payload.bots)) {
      throw new GatewayError(200, 'invalid_json', 'The agent list is invalid');
    }
    return payload.bots.flatMap((entry) => {
      const parsed = parseBot(entry);
      return parsed.success ? [parsed.data] : [];
    });
  }

  async listMessages(botId: string): Promise<ChatMessage[]> {
    const parsed = parseMessageList(
      await this.json(`/v1/bots/${encodeURIComponent(botId)}/messages`),
    );
    if (!parsed.success) {
      throw new GatewayError(200, 'invalid_json', 'The message list is invalid');
    }
    return parsed.data;
  }

  async sendMessage(
    botId: string,
    content: string,
    requestId: string,
    signal: AbortSignal,
    onEvent: (event: ServerEvent) => void,
    attachment?: OwnerFile,
    device?: DeviceDescriptor | null,
  ): Promise<void> {
    const response = await this.postJson(
      `/v1/bots/${encodeURIComponent(botId)}/messages`,
      {
        content,
        requestId,
        ...(attachment === undefined ? {} : { attachment }),
        ...(device === undefined || device === null ? {} : { device }),
      },
      signal,
    );
    if (response.body === null) {
      throw new GatewayError(response.status, 'invalid_stream', 'The gateway sent no stream');
    }
    await readChatStream(response.body, onEvent);
  }

  async openTabStream(
    signal: AbortSignal,
    onCommand: (event: TabCommandEvent) => void,
    onUnknown: (id: string) => void,
    onOpen: () => void,
    onGolem?: (event: GolemTabEvent) => void,
  ): Promise<void> {
    const path = onGolem === undefined ? '/v1/tabs/stream' : '/v1/tabs/stream?golems=1';
    const response = await this.request(path, {
      headers: { Accept: 'text/event-stream' },
      signal,
    });
    if (response.body === null) {
      throw new GatewayError(response.status, 'invalid_stream', 'The gateway sent no stream');
    }
    onOpen();
    await readTabStream(response.body, onCommand, onUnknown, streamIdleMs, onGolem);
  }

  async openEvents(
    signal: AbortSignal,
    onEvent: (event: BotStreamEvent) => void,
    onOpen: () => void,
  ): Promise<void> {
    const response = await this.request('/v1/events', {
      headers: { Accept: 'text/event-stream' },
      signal,
    });
    if (response.body === null) {
      throw new GatewayError(response.status, 'invalid_stream', 'The gateway sent no stream');
    }
    onOpen();
    await readBotEvents(response.body, onEvent);
  }

  async postTabPresence(presence: TabPresence): Promise<void> {
    await this.postJson('/v1/tabs/presence', presence);
  }

  async answerTabCommand(commandId: string, answer: TabAnswer): Promise<void> {
    await this.postJson(`/v1/tabs/commands/${encodeURIComponent(commandId)}`, answer);
  }

  async answerGolemCommand(commandId: string, answer: GolemTabAnswer): Promise<void> {
    await this.postJson(`/v1/tabs/golem-commands/${encodeURIComponent(commandId)}`, answer);
  }

  async decideApproval(approvalId: string, decision: 'approve_once' | 'deny'): Promise<void> {
    await this.postJson(`/v1/approvals/${encodeURIComponent(approvalId)}`, { decision });
  }

  async listApprovals(botId: string): Promise<Approval[]> {
    const query = new URLSearchParams({ status: 'pending', botId });
    const payload = await this.json(`/v1/approvals?${query.toString()}`);
    if (
      typeof payload !== 'object' ||
      payload === null ||
      !('approvals' in payload) ||
      !Array.isArray(payload.approvals)
    ) {
      throw new GatewayError(200, 'invalid_json', 'The approval list is invalid');
    }
    return payload.approvals.map((item) => {
      const parsed = parseApproval(item);
      if (!parsed.success) {
        throw new GatewayError(200, 'invalid_json', 'The approval list is invalid');
      }
      return parsed.data;
    });
  }

  private static readVoiceStatus(payload: unknown): VoiceStatus {
    const parsed = parseVoiceStatus(payload);
    if (!parsed.success) {
      throw new GatewayError(200, 'invalid_json', 'The voice status is invalid');
    }
    return parsed.data;
  }

  async voiceStatus(): Promise<VoiceStatus> {
    return GatewayClient.readVoiceStatus(await this.json('/v1/voice'));
  }

  async installVoice(): Promise<VoiceStatus> {
    return GatewayClient.readVoiceStatus(await this.json('/v1/voice/install', { method: 'POST' }));
  }

  async transcribe(
    pcm: Uint8Array<ArrayBuffer>,
    provider?: VoiceStatus['provider'],
  ): Promise<string> {
    if (pcm.length === 0 || pcm.length > voiceMaxBytes) {
      throw new GatewayError(400, 'invalid_audio', 'The recording is empty or too long');
    }
    const parsed = parseVoiceTranscript(
      await this.json(transcriptionPath(provider), {
        method: 'POST',
        headers: { 'Content-Type': voiceContentType },
        body: pcm,
      }),
    );
    if (!parsed.success) {
      throw new GatewayError(200, 'invalid_json', 'The transcript is invalid');
    }
    return parsed.data.text;
  }
}

export function voiceErrorText(error: unknown): string {
  if (error instanceof GatewayError) {
    if (error.code === 'voice_not_ready') {
      return 'The speech model is not installed on the gateway yet.';
    }
    if (error.code === 'voice_busy') {
      return 'The gateway is writing other recordings. Try again in a moment.';
    }
    if (error.code === 'invalid_audio') {
      return 'The gateway could not read this recording.';
    }
    return error.message;
  }
  return 'The recording could not be written.';
}

export function connectGateway(
  session: GatewaySession,
  fetchFn: FetchLike,
  storage: StorageArea,
  onForgotten: () => void,
): GatewayClient {
  let forgetting = false;
  return new GatewayClient(session, fetchFn, () => {
    if (!forgetting) {
      forgetting = true;
      void forgetSession(storage).then(onForgotten, onForgotten);
    }
  });
}
