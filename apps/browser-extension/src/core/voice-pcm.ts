import { voiceMaxBytes, voiceSampleRate } from '@fauve/shared';

export function toVoicePcm(
  channels: readonly Float32Array[],
  sampleRate: number,
): Uint8Array<ArrayBuffer> {
  const frames = channels[0]?.length ?? 0;
  if (frames === 0 || !(sampleRate > 0)) {
    return new Uint8Array(0);
  }
  const step = sampleRate / voiceSampleRate;
  const count = Math.min(Math.floor(frames / step), voiceMaxBytes / 2);
  const out = new DataView(new ArrayBuffer(count * 2));
  for (let index = 0; index < count; index += 1) {
    const from = Math.floor(index * step);
    const to = Math.min(frames, Math.max(from + 1, Math.floor((index + 1) * step)));
    let sum = 0;
    for (const channel of channels) {
      for (let frame = from; frame < to; frame += 1) {
        sum += channel[frame] ?? 0;
      }
    }
    const mean = sum / ((to - from) * channels.length);
    const clamped = Math.max(-1, Math.min(1, mean));
    out.setInt16(index * 2, Math.round(clamped < 0 ? clamped * 32768 : clamped * 32767), true);
  }
  return new Uint8Array(out.buffer);
}

export function voiceClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
