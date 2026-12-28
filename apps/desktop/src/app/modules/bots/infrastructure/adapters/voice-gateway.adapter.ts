import { translate } from '@/core/i18n';
import type { VoxtralCatalog, SttUpdate, SttView, SttProvider } from '@fauve/shared';
import { callAudio } from './call-audio';
import { Injectable, inject } from '@angular/core';
import {
  voxtralCatalogSchema,
  transcriptionPath,
  sttViewSchema,
  type CallSetup,
  type SpeechRequest,
  consumeSseBuffer,
  callSetupSchema,
  parseVoiceStatus,
  parseVoiceTranscript,
  type VoiceStatus,
} from '@fauve/shared';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import {
  VoicePort,
  type LiveCall,
  type LiveOptions,
  type Conversation,
  type ConversationResult,
} from '@/modules/bots/core/ports/voice.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

@Injectable()
export class VoiceGatewayAdapter extends VoicePort {
  private readonly endpoint = inject(GatewayEndpoint);

  async converse(request: Conversation): Promise<ConversationResult> {
    const { botId, signal, callId } = request;
    const body =
      'content' in request
        ? { callId, content: request.content, external: request.external, working: request.working }
        : 'end' in request
          ? { callId, end: true }
          : { callId, prepare: true };
    const response = await this.endpoint.postStream(
      '/v1/bots/' + encodeURIComponent(botId) + '/companion',
      {
        ...body,
        attempt: request.attempt,
        interrupted: request.interrupted,
        shared: request.shared || undefined,
      },
      signal,
    );
    if (response.status === 404 && 'prepare' in request) return 'unsupported';
    if (!response.ok) throw new Error('Conversation unavailable');
    if (!('content' in request)) {
      const result: unknown = await response.json();
      return result && typeof result === 'object' && 'active' in result && result.active === true
        ? 'ready'
        : 'unsupported';
    }
    if (response.status === 204) return 'worker';
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Missing reply');
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const part = await reader.read();
      if (part.done) throw new Error('Interrupted reply');
      const consumed = consumeSseBuffer(buffer + decoder.decode(part.value, { stream: true }));
      buffer = consumed.rest;
      for (const event of consumed.events) {
        request.event(event);
        if (event.type === 'chat.done') return 'answered';
      }
    }
  }

  async live(options: LiveOptions): Promise<LiveCall> {
    const base = this.endpoint.baseUrl();
    const host = new URL(base);
    if (host.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(host.hostname))
      throw new GatewayRequestError(
        'insecure',
        translate('Real-time calls require a secure gateway.'),
      );
    const { connectLive } = await import('./live-voice');
    return connectLive(options, (command, attachments) => {
      if (this.endpoint.baseUrl() !== base || (options.signal.aborted && command.action !== 'end'))
        throw new Error('Call ended');
      return this.endpoint.post(
        '/v1/bots/' +
          encodeURIComponent(options.botId) +
          '/live-voice' +
          (attachments?.length ? '?files=1' : ''),
        {
          attachments: attachments?.length ? attachments : undefined,
          callId: options.callId,
          attempt: options.attempt,
          channel: options.channel && {
            id: options.channel.id,
            device: options.channel.device,
            shareContext: options.channel.shareContext,
          },
          command,
        },
      );
    });
  }

  async warm(): Promise<CallSetup> {
    return callSetupSchema.parse(await this.endpoint.post('/v1/voice/warm', {}));
  }
  async kokoro(install = false): Promise<VoiceStatus> {
    return read(
      install
        ? await this.endpoint.post('/v1/voice/kokoro/install', {})
        : await this.endpoint.get('/v1/voice/kokoro'),
    );
  }
  readonly audio = callAudio((request, signal) => this.synthesize(request, signal));

  private async synthesize(request: SpeechRequest, signal: AbortSignal): Promise<ArrayBuffer> {
    const response = await this.endpoint.postStream('/v1/voice/synthesize', request, signal);
    if (!response.ok || response.headers.get('content-type') !== 'application/octet-stream')
      throw new Error('Speech unavailable');
    return response.arrayBuffer();
  }

  async voxtralCatalog(): Promise<VoxtralCatalog> {
    return voxtralCatalogSchema.parse(await this.endpoint.get('/v1/voice/models'));
  }

  async stt(update?: SttUpdate): Promise<SttView> {
    if (update?.apiKey) {
      const host = new URL(this.endpoint.baseUrl());
      if (
        host.protocol !== 'https:' &&
        !['127.0.0.1', 'localhost', '[::1]'].includes(host.hostname)
      ) {
        throw new GatewayRequestError(
          'insecure',
          translate('Use HTTPS to save a Studio key on a remote gateway.'),
        );
      }
    }
    const url = '/v1/voice/settings';
    return sttViewSchema.parse(
      update ? await this.endpoint.put(url, update, 'error') : await this.endpoint.get(url),
    );
  }
  async status(): Promise<VoiceStatus> {
    return read(await this.endpoint.get('/v1/voice'));
  }

  async install(): Promise<VoiceStatus> {
    return read(await this.endpoint.post('/v1/voice/install', {}));
  }

  async transcribe(pcm: Uint8Array<ArrayBuffer>, provider?: SttProvider): Promise<string> {
    const parsed = parseVoiceTranscript(
      await this.endpoint.postBytes(transcriptionPath(provider), pcm),
    );
    if (!parsed.success) {
      throw new GatewayRequestError('invalid', 'The server answer is invalid');
    }
    return parsed.data.text;
  }
}

function read(payload: unknown): VoiceStatus {
  const parsed = parseVoiceStatus(payload);
  if (!parsed.success) {
    throw new GatewayRequestError('invalid', 'The server answer is invalid');
  }
  return parsed.data;
}
