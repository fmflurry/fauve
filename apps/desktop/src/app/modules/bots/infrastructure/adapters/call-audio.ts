import type { CallSpeaker, CallAudio } from '../../core/ports/voice.port';
import { loudness, playAloud } from './voice-meter';
import {
  voiceSampleRate,
  speechSampleRate,
  speechTextLimit,
  type SpeechSettings,
  type SpeechRequest,
} from '@fauve/shared';

// WebKit can interrupt a context independently of the live microphone track.
// Resume the same graph if the OS paused it while switching applications.
function resumeOnReturn(context: AudioContext, signal: AbortSignal): void {
  const resume = () => {
    if (context.state !== 'running' && context.state !== 'closed')
      void context.resume().catch(() => {});
  };
  document.addEventListener('visibilitychange', resume, { signal });
  window.addEventListener('focus', resume, { signal });
}

// Start both during the click, including on iOS. The abort handler also owns
// streams that arrive after Hang up while the permission prompt was open.
export async function listen(
  signal: AbortSignal,
  frame: (data: Float32Array) => void,
  lost: () => void,
  context = new AudioContext({ sampleRate: voiceSampleRate }),
): Promise<MediaStreamTrack> {
  resumeOnReturn(context, signal);
  let stream: MediaStream | undefined;
  const release = () => {
    stream?.getTracks().forEach((track) => track.stop());
    void context.close().catch(() => undefined);
  };
  signal.addEventListener('abort', release, { once: true });
  const asked = navigator.mediaDevices
    .getUserMedia({
      audio: {
        channelCount: 1,
        noiseSuppression: true,
        echoCancellation: true,
        autoGainControl: true,
      },
    })
    .then((value) => {
      stream = value;
      if (signal.aborted) value.getTracks().forEach((track) => track.stop());
      return value;
    });
  const [mic] = await Promise.all([
    asked,
    context.resume(),
    context.audioWorklet.addModule('call-processor.js'),
  ]);
  signal.throwIfAborted();
  const track = mic.getAudioTracks()[0];
  if (!track || track.readyState === 'ended') throw new Error('No microphone');
  track.addEventListener('ended', lost, { signal });
  const source = context.createMediaStreamSource(mic);
  const highpass = context.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 85;
  const node = new AudioWorkletNode(context, 'call-processor');
  signal.addEventListener(
    'abort',
    () => {
      node.port.close();
      node.disconnect();
    },
    { once: true },
  );
  node.onprocessorerror = lost;
  node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => frame(data);
  source.connect(highpass).connect(node).connect(context.destination);
  return track;
}

function localVoices(): SpeechSynthesisVoice[] {
  return (
    window.speechSynthesis
      ?.getVoices()
      .filter((v) => v.localService && /^fr[-_]FR$/i.test(v.lang)) ?? []
  );
}

class SystemSpeaker {
  private generation = 0;
  private current?: SpeechSynthesisUtterance;
  private readonly queue: string[] = [];
  private voice?: SpeechSynthesisVoice;
  constructor(
    private settings: SpeechSettings,
    private state: (talking: boolean) => void,
    private failed: () => void,
  ) {
    speechSynthesis.getVoices();
  }
  say(text: string): void {
    // WebKit can lose completion events when multiple utterances are
    // submitted while speaking. Keep the active utterance alive ourselves.
    if (this.current) {
      this.queue.push(text);
      return;
    }
    const voices = localVoices();
    this.voice ??=
      voices.find((v) => (v.voiceURI || v.name) === this.settings.voice) ??
      voices.find((v) => /premium|enhanced|amélior/i.test(v.name)) ??
      voices.find((v) => v.default || /Thomas|Audrey/i.test(v.name)) ??
      voices[0];
    if (!this.voice) {
      this.failed();
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'fr-FR';
    utterance.rate = this.settings.rate;
    utterance.voice = this.voice;
    const generation = this.generation;
    this.current = utterance;
    utterance.onstart = () => {
      if (generation === this.generation) this.state(true);
    };
    utterance.onend = () => {
      if (generation !== this.generation || this.current !== utterance) return;
      this.current = undefined;
      const next = this.queue.shift();
      if (!next) return this.state(false);
      try {
        this.say(next);
      } catch {
        this.failed();
      }
    };
    utterance.onerror = () => {
      if (generation === this.generation) this.failed();
    };
    speechSynthesis.speak(utterance);
  }
  stop(): void {
    this.generation++;
    this.queue.length = 0;
    if (this.current) speechSynthesis.cancel();
    this.current = undefined;
    this.state(false);
  }
}

type Synthesize = (request: SpeechRequest, signal: AbortSignal) => Promise<ArrayBuffer>;

export function callAudio(synthesize: Synthesize): CallAudio {
  return {
    listen,
    openPlayback(signal) {
      const context = openPlayback(signal);
      return {
        context,
        speaker: (settings, state, failed) =>
          createSpeaker(settings, context, synthesize, state, failed),
      };
    },
    loudness,
    voices: () => localVoices().map((v) => ({ id: v.voiceURI || v.name, name: v.name })),
    watchVoices(refresh) {
      window.speechSynthesis?.addEventListener?.('voiceschanged', refresh);
      return () => window.speechSynthesis?.removeEventListener?.('voiceschanged', refresh);
    },
  };
}

// Start Web Audio in the user gesture, before waiting for server settings.
function openPlayback(signal: AbortSignal): AudioContext {
  const context = new AudioContext();
  resumeOnReturn(context, signal);
  void context.resume().catch(() => {});
  signal.addEventListener('abort', () => void context.close().catch(() => {}), { once: true });
  return context;
}

function createSpeaker(
  settings: SpeechSettings,
  context: AudioContext,
  synthesize: Synthesize,
  state: (talking: boolean) => void,
  failed: () => void,
): CallSpeaker {
  if (settings.engine === 'system') return new SystemSpeaker(settings, state, failed);
  // Keep exactly one clip ahead. Interrupting discards both queued and in-flight audio.
  const queue: string[] = [];
  let loading: AbortController | undefined;
  let next: AudioBuffer | undefined;
  let playing: AudioBufferSourceNode | undefined;

  function stop() {
    queue.length = 0;
    loading?.abort();
    loading = undefined;
    next = undefined;
    if (playing) {
      playing.onended = null;
      playing.stop();
      playing.disconnect();
      playing = undefined;
    }
    state(false);
  }

  function pump() {
    if (!playing && next) {
      const source = context.createBufferSource();
      playing = source;
      source.buffer = next;
      next = undefined;
      playAloud(source, context);
      source.onended = () => {
        source.disconnect();
        if (playing !== source) return;
        playing = undefined;
        if (!next) state(false);
        pump();
      };
      source.start();
      state(true);
    }
    if (loading || next || !queue.length || settings.engine !== 'kokoro') return;
    const controller = new AbortController();
    loading = controller;
    const text = queue.shift()!;
    void synthesize({ ...settings, text }, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        const samples = new Int16Array(data);
        next = context.createBuffer(1, samples.length, speechSampleRate);
        const channel = next.getChannelData(0);
        for (let i = 0; i < samples.length; i++) channel[i] = samples[i]! / 32768;
        loading = undefined;
        pump();
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        failed();
        stop();
      });
  }

  return {
    stop,
    say(text) {
      let rest = text.trim();
      while (rest.length > speechTextLimit) {
        const space = rest.lastIndexOf(' ', speechTextLimit);
        const end = space > 0 ? space : speechTextLimit;
        queue.push(rest.slice(0, end));
        rest = rest.slice(end).trimStart();
      }
      if (rest) queue.push(rest);
      pump();
    },
  };
}
