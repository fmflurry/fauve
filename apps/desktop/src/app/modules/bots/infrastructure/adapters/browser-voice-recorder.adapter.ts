import { Injectable } from '@angular/core';
import {
  VoiceRecorderError,
  VoiceRecorderPort,
  type VoiceBlocker,
  type VoiceRecording,
} from '@/modules/bots/core/ports/voice-recorder.port';
import { listen } from './call-audio';

const drainMs = 100;

@Injectable()
export class BrowserVoiceRecorderAdapter extends VoiceRecorderPort {
  supported(): boolean {
    return this.blocker() === null;
  }

  blocker(): VoiceBlocker | null {
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      return 'insecure';
    }
    return typeof navigator !== 'undefined' &&
      typeof navigator.mediaDevices?.getUserMedia === 'function' &&
      typeof AudioContext === 'function' &&
      typeof AudioWorkletNode === 'function'
      ? null
      : 'unsupported';
  }

  async start(
    heard: (frame: Float32Array) => void,
    lost: () => void,
    signal: AbortSignal,
  ): Promise<VoiceRecording> {
    if (!this.supported()) {
      throw new VoiceRecorderError('unavailable');
    }
    const ended = new AbortController();
    signal.addEventListener('abort', () => ended.abort());
    try {
      // At the rate of the device: Firefox may refuse to connect a microphone to any other.
      const context = new AudioContext();
      await listen(ended.signal, heard, lost, context);
      return {
        sampleRate: context.sampleRate,
        stop: async () => {
          await new Promise((resolve) => setTimeout(resolve, drainMs));
          ended.abort();
        },
      };
    } catch (error) {
      ended.abort();
      const refused =
        error instanceof DOMException &&
        (error.name === 'NotAllowedError' || error.name === 'SecurityError');
      throw new VoiceRecorderError(refused ? 'denied' : 'unavailable');
    }
  }
}
