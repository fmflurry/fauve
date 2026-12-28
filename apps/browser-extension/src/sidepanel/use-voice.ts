import { voiceMaxSeconds, type VoiceStatus } from '@fauve/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { GatewayError, voiceErrorText, type GatewayClient } from '../core/gateway-client';
import { toVoicePcm } from '../core/voice-pcm';

export type VoicePhase = 'idle' | 'starting' | 'recording' | 'transcribing';

export type Voice = {
  readonly status: VoiceStatus | null;
  readonly phase: VoicePhase;
  readonly error: string | null;
  readonly canRecord: boolean;
  readonly install: () => void;
  readonly toggle: () => void;
};

const pollMs = 2000;

async function decode(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  const context = new AudioContext();
  try {
    const audio = await context.decodeAudioData(await blob.arrayBuffer());
    const channels = Array.from({ length: audio.numberOfChannels }, (_, index) =>
      audio.getChannelData(index),
    );
    return toVoicePcm(channels, audio.sampleRate);
  } finally {
    void context.close();
  }
}

export function useVoice(client: GatewayClient, onText: (text: string) => void): Voice {
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const limit = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const textHandler = useRef(onText);
  textHandler.current = onText;

  const refresh = useCallback(() => {
    const session = generation.current;
    void client
      .voiceStatus()
      .catch(() => null)
      .then((value) => {
        if (session === generation.current) setStatus(value);
      });
  }, [client]);

  useEffect(() => {
    recorder.current = null;
    setStatus(null);
    setPhase('idle');
    setError(null);
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (status?.state !== 'installing') {
      return undefined;
    }
    const timer = setInterval(refresh, pollMs);
    return () => clearInterval(timer);
  }, [status?.state, refresh]);

  useEffect(
    () => () => {
      generation.current++;
      clearTimeout(limit.current);
      recorder.current?.stream.getTracks().forEach((track) => track.stop());
    },
    [client],
  );

  const install = useCallback(() => {
    setError(null);
    client.installVoice().then(setStatus, (problem: unknown) => setError(voiceErrorText(problem)));
  }, [client]);

  const send = useCallback(
    async (blob: Blob, session: number) => {
      setPhase('transcribing');
      try {
        const pcm = await decode(blob);
        if (session !== generation.current) return;
        if (pcm.length === 0) {
          setError('Nothing was recorded.');
          return;
        }
        const text = await client.transcribe(pcm, status?.provider);
        if (session === generation.current && text.trim().length > 0) {
          textHandler.current(text);
        }
      } catch (problem) {
        if (session !== generation.current) return;
        setError(voiceErrorText(problem));
        if (
          problem instanceof GatewayError &&
          (problem.code === 'voice_not_ready' || problem.code === 'voice_changed')
        ) {
          refresh();
        }
      } finally {
        if (session === generation.current) setPhase('idle');
      }
    },
    [client, refresh, status?.provider],
  );

  const start = useCallback(async () => {
    setError(null);
    setPhase('starting');
    const session = generation.current;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (problem) {
      if (session !== generation.current) return;
      setPhase('idle');
      if (problem instanceof DOMException && problem.name === 'NotAllowedError') {
        setError('Allow the microphone in the tab that opened, then come back here.');
        void chrome.tabs.create({ url: chrome.runtime.getURL('microphone.html') });
      } else {
        setError('No microphone could be opened.');
      }
      return;
    }
    if (session !== generation.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    const chunks: Blob[] = [];
    const media = new MediaRecorder(stream);
    media.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) {
        chunks.push(event.data);
      }
    });
    media.addEventListener('stop', () => {
      if (session !== generation.current) return;
      clearTimeout(limit.current);
      stream.getTracks().forEach((track) => track.stop());
      recorder.current = null;
      void send(new Blob(chunks, { type: media.mimeType }), session);
    });
    recorder.current = media;
    media.start();
    setPhase('recording');
    limit.current = setTimeout(() => {
      if (media.state === 'recording') {
        media.stop();
      }
    }, voiceMaxSeconds * 1000);
  }, [send]);

  const toggle = useCallback(() => {
    if (phase === 'recording') {
      recorder.current?.stop();
      return;
    }
    if (phase === 'idle') {
      void start();
    }
  }, [phase, start]);

  const canRecord =
    typeof MediaRecorder !== 'undefined' && navigator.mediaDevices?.getUserMedia !== undefined;
  return { status, phase, error, canRecord, install, toggle };
}
