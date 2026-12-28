import {
  originalVoxtralModels,
  voxtralModelsSchema,
  type VoxtralCatalog,
  parseVoiceTranscript,
  voiceMaxBytes,
  voiceSampleRate,
  type SttProvider,
  type VoiceStatus,
} from '@fauve/shared';
import type { SttStore } from './stt-store.js';
import type { VoiceOutcome } from './voice.js';

const bytesPerSecond = voiceSampleRate * 2;
function wave(pcm: Buffer) {
  const header = Buffer.alloc(44);
  header.write('RIFF');
  header.writeUInt32LE(pcm.length + 36, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(voiceSampleRate, 24);
  header.writeUInt32LE(bytesPerSecond, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return new Blob([header, new Uint8Array(pcm)], { type: 'audio/wav' });
}

export function remoteStatus(provider: SttProvider): VoiceStatus {
  return { provider, state: 'ready', progress: null, message: null };
}

export async function listVoxtralModels(
  store: SttStore,
  send = fetch,
): Promise<VoxtralCatalog | null> {
  try {
    const key = store.token();
    if (!key) return null;
    const response = await send('https://api.mistral.ai/v1/models', {
      headers: { Authorization: 'Bearer ' + key },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const payload: unknown = await response.json();
    if (
      !payload ||
      typeof payload !== 'object' ||
      !('data' in payload) ||
      !Array.isArray(payload.data)
    )
      return null;
    const names = new Set<string>();
    const cards: unknown[] = payload.data;
    for (const card of cards) {
      if (!card || typeof card !== 'object') continue;
      if ('id' in card && typeof card.id === 'string') names.add(card.id);
      if ('aliases' in card && Array.isArray(card.aliases)) {
        for (const alias of card.aliases) if (typeof alias === 'string') names.add(alias);
      }
    }
    const ids = [...names];
    const { dictation, realtime, speech } = voxtralModelsSchema.shape;
    const catalog = {
      dictation: ids.filter((id) => dictation.safeParse(id).success),
      realtime: ids.filter((id) => realtime.safeParse(id).success),
      speech: ids.filter((id) => speech.safeParse(id).success),
    };
    return Object.values(catalog).some((ids) => ids.length) ? catalog : null;
  } catch {
    return null;
  }
}

type RemoteOutcome = VoiceOutcome | { kind: 'limit' | 'credentials' | 'unavailable' | 'changed' };
export async function transcribeRemote(
  store: SttStore,
  provider: 'qwen' | 'voxtral',
  pcm: Buffer,
  month: string,
  send = fetch,
): Promise<RemoteOutcome> {
  if (!pcm.length || pcm.length % 2 || pcm.length > voiceMaxBytes) return { kind: 'invalid' };
  const config = store.view(month);
  if (config.provider !== provider) return { kind: 'changed' };
  const body = new FormData();
  body.set('file', wave(pcm), 'voice.wav');
  const headers = new Headers();
  let url: string;
  try {
    if (provider === 'voxtral') {
      const key = store.token();
      if (!key) return { kind: 'credentials' };
      url = 'https://api.mistral.ai/v1/audio/transcriptions';
      headers.set('Authorization', 'Bearer ' + key);
      body.set('model', (config.models ?? originalVoxtralModels).dictation);
      for (const word of config.vocabulary) body.append('context_bias', word);
      if (!store.reserve(month, Math.ceil(pcm.length / bytesPerSecond))) return { kind: 'limit' };
    } else {
      url = 'http://127.0.0.1:8765/v1/audio/transcriptions';
      const token = process.env.FAUVE_QWEN_ASR_KEY;
      if (token) headers.set('Authorization', 'Bearer ' + token);
      body.set('model', process.env.FAUVE_QWEN_ASR_MODEL || 'Qwen/Qwen3-ASR-1.7B');
      if (config.vocabulary.length) body.set('prompt', config.vocabulary.join(' '));
    }
    const result = await send(url, {
      method: 'POST',
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(90_000),
    });
    if (!result.ok) {
      await result.body?.cancel();
      return {
        kind: result.status === 401 || result.status === 403 ? 'credentials' : 'unavailable',
      };
    }
    const parsed = parseVoiceTranscript(await result.json());
    return parsed.success ? { kind: 'ok', text: parsed.data.text } : { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}
