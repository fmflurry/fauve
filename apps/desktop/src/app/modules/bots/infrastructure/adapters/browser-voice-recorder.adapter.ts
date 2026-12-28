import { Injectable } from '@angular/core';
import { toVoicePcm } from '@/modules/bots/core/rules/voice-pcm';
import {
  VoiceRecorderError,
  VoiceRecorderPort,
  type VoiceBlocker,
  type VoiceRecording,
} from '@/modules/bots/core/ports/voice-recorder.port';

const formats = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4'];
const sliceMs = 1000;

type AudioContextClass = typeof AudioContext;

function audioContextClass(): AudioContextClass | null {
  if (typeof AudioContext === 'function') {
    return AudioContext;
  }
  const legacy = (globalThis as { webkitAudioContext?: AudioContextClass }).webkitAudioContext;
  return typeof legacy === 'function' ? legacy : null;
}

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
      typeof MediaRecorder === 'function' &&
      audioContextClass() !== null
      ? null
      : 'unsupported';
  }

  async start(): Promise<VoiceRecording> {
    const Context = audioContextClass();
    if (!this.supported() || Context === null) {
      throw new VoiceRecorderError('unavailable');
    }
    const asked = navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
    let context: AudioContext | null = null;
    try {
      context = new Context();
      void context.resume().catch(() => undefined);
    } catch {
      context = null;
    }
    const closeContext = (): void => {
      void context?.close().catch(() => undefined);
    };
    let stream: MediaStream;
    try {
      stream = await asked;
    } catch (error) {
      closeContext();
      const refused =
        error instanceof DOMException &&
        (error.name === 'NotAllowedError' || error.name === 'SecurityError');
      throw new VoiceRecorderError(refused ? 'denied' : 'unavailable');
    }
    const release = (): void => {
      for (const track of stream.getTracks()) {
        track.stop();
      }
    };
    const chunks: Blob[] = [];
    let recorder: MediaRecorder;
    try {
      const mimeType = recordingFormat();
      recorder =
        mimeType === null ? new MediaRecorder(stream) : new MediaRecorder(stream, { mimeType });
      recorder.addEventListener('dataavailable', (event) => {
        if (event.data.size > 0) {
          chunks.push(event.data);
        }
      });
      recorder.start(sliceMs);
    } catch {
      release();
      closeContext();
      throw new VoiceRecorderError('unavailable');
    }
    return {
      stop: async () => {
        try {
          await ended(recorder);
        } finally {
          release();
        }
        const type = recorder.mimeType || chunks[0]?.type || '';
        try {
          return await decode(new Blob(chunks, { type }), context ?? new Context());
        } finally {
          closeContext();
        }
      },
      cancel: () => {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
        release();
        closeContext();
      },
    };
  }
}

export function recordingFormat(): string | null {
  const check = (MediaRecorder as { isTypeSupported?: (type: string) => boolean }).isTypeSupported;
  if (typeof check !== 'function') {
    return null;
  }
  return formats.find((format) => check.call(MediaRecorder, format)) ?? null;
}

function ended(recorder: MediaRecorder): Promise<void> {
  if (recorder.state === 'inactive') {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    recorder.addEventListener('stop', () => resolve(), { once: true });
    recorder.addEventListener('error', () => reject(new VoiceRecorderError('unavailable')), {
      once: true,
    });
    recorder.stop();
  });
}

async function decode(recording: Blob, context: AudioContext): Promise<Uint8Array<ArrayBuffer>> {
  if (recording.size === 0) {
    return new Uint8Array(0);
  }
  if (context.state === 'suspended') {
    await context.resume().catch(() => undefined);
  }
  const bytes = await recording.arrayBuffer();
  const sound = await new Promise<AudioBuffer>((resolve, reject) => {
    const settled = context.decodeAudioData(bytes, resolve, () =>
      reject(new VoiceRecorderError('unavailable')),
    ) as Promise<AudioBuffer> | undefined;
    settled?.then(resolve, () => reject(new VoiceRecorderError('unavailable')));
  });
  const channels = Array.from({ length: sound.numberOfChannels }, (_, index) =>
    sound.getChannelData(index),
  );
  return toVoicePcm(channels, sound.sampleRate);
}
