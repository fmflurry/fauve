import type { VoxtralCatalog, SttUpdate, SttView, SttProvider } from '@fauve/shared';
import type {
  LiveCall,
  LiveOptions,
  Conversation,
  ConversationResult,
} from '@/modules/bots/core/ports/voice.port';
import { Injectable, inject } from '@angular/core';
import type { CallSetup, VoiceStatus } from '@fauve/shared';
import { VoicePort } from '@/modules/bots/core/ports/voice.port';
import {
  VoiceRecorderPort,
  type VoiceBlocker,
  type VoiceRecording,
} from '@/modules/bots/core/ports/voice-recorder.port';

@Injectable()
export class VoiceUseCase {
  private readonly port = inject(VoicePort);
  private readonly recorder = inject(VoiceRecorderPort);

  readonly audio = this.port.audio;

  converse(request: Conversation): Promise<ConversationResult> {
    return this.port.converse(request);
  }

  kokoro(install = false): Promise<VoiceStatus> {
    return this.port.kokoro(install);
  }

  live(options: LiveOptions): Promise<LiveCall> {
    return this.port.live(options);
  }
  warm(): Promise<CallSetup> {
    return this.port.warm();
  }

  voxtralCatalog(): Promise<VoxtralCatalog> {
    return this.port.voxtralCatalog();
  }

  stt(update?: SttUpdate): Promise<SttView> {
    return this.port.stt(update);
  }
  status(): Promise<VoiceStatus> {
    return this.port.status();
  }

  install(): Promise<VoiceStatus> {
    return this.port.install();
  }

  canRecord(): boolean {
    return this.recorder.supported();
  }

  recordBlocker(): VoiceBlocker | null {
    return this.recorder.blocker();
  }

  record(
    heard: (frame: Float32Array) => void,
    lost: () => void,
    signal: AbortSignal,
  ): Promise<VoiceRecording> {
    return this.recorder.start(heard, lost, signal);
  }

  transcribe(pcm: Uint8Array<ArrayBuffer>, provider?: SttProvider): Promise<string> {
    return this.port.transcribe(pcm, provider);
  }
}
