import type { VoxtralCatalog, SttUpdate, SttView, SttProvider } from '@fauve/shared';
import type {
  CallExcerpts,
  OwnerFile,
  DeviceDescriptor,
  LiveDelegation,
  CallSetup,
  ServerEvent,
  SpeechSettings,
  VoiceStatus,
} from '@fauve/shared';

export type Conversation = {
  botId: string;
  callId: string;
  attempt?: string;
  interrupted?: CallExcerpts;
  shared?: boolean;
  signal: AbortSignal;
} & (
  | { prepare: true }
  | { end: true }
  | { content: string; external: boolean; working: boolean; event: (event: ServerEvent) => void }
);
export type ConversationResult = 'ready' | 'unsupported' | 'answered' | 'worker';

export type CallSpeaker = { say(text: string): void; stop(): void };
export type CallAudio = {
  listen(
    signal: AbortSignal,
    frame: (data: Float32Array) => void,
    lost: () => void,
  ): Promise<MediaStreamTrack>;
  openPlayback(signal: AbortSignal): {
    context: AudioContext;
    speaker: (
      settings: SpeechSettings,
      state: (talking: boolean) => void,
      failed: () => void,
    ) => CallSpeaker;
  };
  /** How loud the reply that plays now is, 0 to 1. Null when it cannot be measured. */
  loudness?(): number | null;
  voices(): readonly { id: string; name: string }[];
  watchVoices(refresh: () => void): () => void;
};

export type VoiceEvent =
  | ServerEvent
  | {
      type: 'voice.delivery';
      requestId: string;
      state: 'queued' | 'steered' | 'unconfirmed';
      offline?: boolean;
    };

export type LiveCall = {
  mute(value: boolean): Promise<void>;
  interrupt(): void;
  worker(event: VoiceEvent): void;
};
export type CallShare = {
  text: string;
  attachments: readonly OwnerFile[];
  workerId: string;
  label: string;
};
export type LiveDestination = {
  requestId: string;
  workerId: string;
  send(text: string, attachments?: readonly OwnerFile[]): boolean;
  explicit: boolean;
};
export type CallTask = Pick<LiveDelegation, 'id' | 'workerId' | 'label'> & {
  summary?: string;
  state: LiveDelegation['state'] | 'sending' | 'unconfirmed' | 'choice' | 'steered';
};
export type LiveOptions = {
  attempt?: string;
  interrupted?: CallExcerpts;
  previousTasks?: CallTask[];
  requests?(tasks: CallTask[]): void;
  tasks?(tasks: CallTask[]): void;
  context: AudioContext;
  channel?: {
    id: string;
    device?: DeviceDescriptor;
    shareContext: true;
    working(count: number): void;
  };
  botId: string;
  callId: string;
  signal: AbortSignal;
  trace(turn: number, message: string): void;
  takeShare?(): CallShare | null;
  captureDestination(sharedWorker?: string): () => LiveDestination;
  caption(role: 'user' | 'assistant', text: string, shared?: string): void;
  state(hearing: boolean, thinking: boolean, talking: boolean): void;
  cost(cents: number): void;
  error(message: string): void;
  ended(message: string): void;
};
export abstract class VoicePort {
  abstract live(options: LiveOptions): Promise<LiveCall>;
  abstract converse(request: Conversation): Promise<ConversationResult>;
  abstract warm(): Promise<CallSetup>;
  abstract kokoro(install?: boolean): Promise<VoiceStatus>;
  abstract readonly audio: CallAudio;
  abstract voxtralCatalog(): Promise<VoxtralCatalog>;

  abstract stt(update?: SttUpdate): Promise<SttView>;
  abstract status(): Promise<VoiceStatus>;
  abstract install(): Promise<VoiceStatus>;
  abstract transcribe(pcm: Uint8Array<ArrayBuffer>, provider?: SttProvider): Promise<string>;
}
