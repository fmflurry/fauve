export type VoiceRecording = {
  stop(): Promise<Uint8Array<ArrayBuffer>>;
  cancel(): void;
};

export class VoiceRecorderError extends Error {
  constructor(readonly reason: 'denied' | 'unavailable') {
    super(reason);
  }
}

export type VoiceBlocker = 'insecure' | 'unsupported';

export abstract class VoiceRecorderPort {
  abstract supported(): boolean;
  abstract blocker(): VoiceBlocker | null;
  abstract start(): Promise<VoiceRecording>;
}
