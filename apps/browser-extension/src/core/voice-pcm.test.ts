import { describe, expect, it } from 'vitest';
import { voiceMaxBytes } from '@fauve/shared';
import { toVoicePcm, voiceClock } from './voice-pcm';

function samples(pcm: Uint8Array<ArrayBuffer>): number[] {
  const view = new DataView(pcm.buffer);
  return Array.from({ length: pcm.length / 2 }, (_, index) => view.getInt16(index * 2, true));
}

describe('toVoicePcm', () => {
  it('writes 16 kHz sound as 16-bit little-endian samples', () => {
    const pcm = toVoicePcm([new Float32Array([0, 0.5, -0.5, 1, -1])], 16_000);
    expect(samples(pcm)).toEqual([0, 16384, -16384, 32767, -32768]);
  });

  it('keeps a louder sample inside the range', () => {
    expect(samples(toVoicePcm([new Float32Array([2, -3])], 16_000))).toEqual([32767, -32768]);
  });

  it('makes a 48 kHz recording three times shorter, each sample the mean of three', () => {
    const pcm = toVoicePcm([new Float32Array([0.3, 0.6, 0.9, -1, -1, -1, 0.5])], 48_000);
    expect(samples(pcm)).toEqual([Math.round(0.6 * 32767), -32768]);
  });

  it('mixes two channels into one', () => {
    const pcm = toVoicePcm([new Float32Array([1, 0.5]), new Float32Array([0, -0.5])], 16_000);
    expect(samples(pcm)).toEqual([Math.round(0.5 * 32767), 0]);
  });

  it('handles a rate that is not a multiple of 16 kHz', () => {
    const pcm = toVoicePcm([new Float32Array(44_100).fill(0.25)], 44_100);
    expect(pcm.length).toBe(16_000 * 2);
    expect(new Set(samples(pcm))).toEqual(new Set([Math.round(0.25 * 32767)]));
  });

  it('cuts a recording at two minutes', () => {
    const pcm = toVoicePcm([new Float32Array(voiceMaxBytes / 2 + 500)], 16_000);
    expect(pcm.length).toBe(voiceMaxBytes);
  });

  it('gives nothing for no sound or no rate', () => {
    expect(toVoicePcm([], 48_000).length).toBe(0);
    expect(toVoicePcm([new Float32Array(0)], 48_000).length).toBe(0);
    expect(toVoicePcm([new Float32Array(4)], 0).length).toBe(0);
  });
});

describe('voiceClock', () => {
  it('reads seconds as minutes and seconds', () => {
    expect(voiceClock(0)).toBe('0:00');
    expect(voiceClock(9.8)).toBe('0:09');
    expect(voiceClock(75)).toBe('1:15');
    expect(voiceClock(-3)).toBe('0:00');
  });
});
