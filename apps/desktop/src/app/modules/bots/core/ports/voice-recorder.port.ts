export type VoiceRecording = {
  readonly sampleRate: number;
  /** Lets the sound already picked up arrive, then frees the microphone. */
  stop(): Promise<void>;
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
  /**
   * Gives the sound in frames of 20 ms. `lost` means that no more will come. The signal frees the
   * microphone at once, also while it is still starting.
   */
  abstract start(
    heard: (frame: Float32Array) => void,
    lost: () => void,
    signal: AbortSignal,
  ): Promise<VoiceRecording>;
}
