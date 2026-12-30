import { describe, expect, it } from 'vitest';
import { voiceMaxBytes, voiceMaxSeconds, voiceSampleRate } from '@fauve/shared';
import { DictationAudio } from './dictation';

const second = 50;
const loud = 0.2;

/** The level of each frame of a part. */
const levels = (part: Int16Array): number[] =>
  Array.from({ length: part.length / 320 }, (_, frame) => part[frame * 320] ?? 0);

const isSilent = (part: Int16Array): boolean => levels(part).every((level) => level < 200);

/** Speaks, writes each part as soon as it is ready, and gives the parts as 16-bit samples. */
function dictate(step: number) {
  const audio = new DictationAudio();
  audio.step = step;
  const parts: Int16Array[] = [];
  const spoken: number[] = [];
  const write = (): void => {
    const count = audio.ready;
    if (count > 0) {
      parts.push(new Int16Array(audio.pcm(count, voiceSampleRate).buffer));
      audio.drop(count);
    }
  };
  // The level differs from frame to frame, so a lost, doubled or moved frame shows.
  const say = (frames: number, level: number): void => {
    for (let index = 0; index < frames; index += 1) {
      const value = level * (1 + (spoken.length % 7) / 100);
      spoken.push(Math.round(Math.fround(value) * 32767));
      audio.push(new Float32Array(320).fill(value));
      write();
    }
  };
  const stop = (): void => {
    audio.end();
    write();
  };
  const written = (): number[] => parts.flatMap(levels);
  return { parts, spoken, say, stop, written };
}

const seconds = (parts: readonly Int16Array[]): number[] =>
  parts.map((part) => part.length / voiceSampleRate);

describe('DictationAudio', () => {
  it('gives a phrase at the pause after it, not at a breath inside it', () => {
    const { parts, say } = dictate(1);
    say(60, loud);
    say(20, 0);
    say(60, loud);
    expect(parts).toHaveLength(0);
    say(40, 0);
    expect(parts).toHaveLength(1);
    expect(seconds(parts)[0]).toBeGreaterThan(140 / second);
  });

  it.each([1, second])('gives every frame once and in order, in steps of %i', (step) => {
    const { parts, spoken, say, stop, written } = dictate(step);
    say(33, 0);
    for (const [talk, rest] of [
      [70, 45],
      [210, 90],
      [35, 130],
      [1300, 60],
      [90, 12],
    ] as const) {
      say(talk, loud);
      say(rest, 0.0005);
    }
    stop();
    expect(parts.length).toBeGreaterThan(3);
    expect(written()).toEqual(spoken);
  });

  it('never bills Voxtral more seconds than one request for it all', () => {
    const { parts, spoken, say, stop } = dictate(second);
    for (let phrase = 0; phrase < 12; phrase += 1) {
      say(61 + phrase * 7, loud);
      say(35 + phrase * 9, 0);
    }
    say(1100, loud);
    stop();
    expect(parts.length).toBeGreaterThan(5);
    const billed = seconds(parts).reduce((sum, part) => sum + Math.ceil(part), 0);
    expect(billed).toBe(Math.ceil(spoken.length / second));
  });

  it('cuts speech without a pause at its quietest moment', () => {
    const { parts, say } = dictate(1);
    say(350, loud);
    say(10, 0.03);
    say(140, loud);
    expect(parts).toHaveLength(1);
    expect(seconds(parts)[0]).toBeCloseTo(355 / second, 5);
  });

  it('keeps words too quiet for the detector', () => {
    const { parts, spoken, say, stop, written } = dictate(1);
    for (let word = 0; word < 12; word += 1) {
      say(15, 0.003);
      say(8, 0.001);
    }
    expect(parts).toHaveLength(0);
    stop();
    expect(written()).toEqual(spoken);
  });

  it('waits for speech instead of sending silence, which some models put words to', () => {
    const { parts, spoken, say, stop, written } = dictate(1);
    say(60, loud);
    say(40, 0.0005);
    expect(parts).toHaveLength(1);
    say(1500, 0.0005);
    expect(parts).toHaveLength(1);
    say(60, loud);
    say(40, 0.0005);
    expect(parts).toHaveLength(2);
    say(200, 0.0005);
    stop();
    expect(parts).toHaveLength(2);
    expect(written()).toEqual(spoken.slice(0, written().length));
    expect(written().length).toBeGreaterThanOrEqual(1660);
  });

  it.each([1, second])(
    'sends all that was said and no silence alone, wherever the wait for a pause ends, in steps of %i',
    (step) => {
      // The wait for a pause ends after 10 s, 500 frames: inside the silence for some of these.
      for (let talk = 450; talk <= 510; talk += 3) {
        const { parts, say, stop, written } = dictate(step);
        say(talk, loud);
        say(300, 0.003);
        stop();
        expect([talk, parts.filter(isSilent).length]).toEqual([talk, 0]);
        expect(written().filter((level) => level > 3000)).toHaveLength(talk);
      }
    },
  );

  it.each([
    ['a muted microphone', [[700, 0]]],
    ['a room where nobody spoke', [[700, 0.003]]],
    [
      'the end, after a start without any sound at all',
      [
        [10, 0],
        [80, loud],
        [200, 0.002],
      ],
    ],
  ] as const)('has no silence to send from %s', (_, sounds) => {
    const { parts, say, stop } = dictate(1);
    for (const [frames, level] of sounds) say(frames, level);
    stop();
    expect(parts.filter(isSilent)).toEqual([]);
  });

  it('does not take a knock on the desk for a phrase', () => {
    const { parts, say, stop } = dictate(1);
    say(60, loud);
    say(40, 0.002);
    expect(parts).toHaveLength(1);
    say(4, loud);
    say(80, 0.002);
    stop();
    expect(parts).toHaveLength(1);
  });

  it('keeps a last word said softly', () => {
    const { parts, spoken, say, stop, written } = dictate(1);
    say(60, loud);
    say(40, 0.002);
    say(20, 0.004);
    stop();
    expect(parts).toHaveLength(2);
    expect(written()).toEqual(spoken);
  });

  it('stops at the two minutes one request can carry', () => {
    const audio = new DictationAudio();
    for (let index = 0; index < voiceMaxSeconds * second + 80; index += 1) {
      audio.push(new Float32Array(320).fill(loud));
    }
    audio.end();
    expect(audio.seconds).toBe(voiceMaxSeconds);
    expect(audio.ready * 640).toBe(voiceMaxBytes);
  });
});
