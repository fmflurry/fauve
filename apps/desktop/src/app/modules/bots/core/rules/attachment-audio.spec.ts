import { describe, expect, it } from 'vitest';
import {
  attachmentAudioType,
  nextPlaybackRate,
  playTime,
  playTimeText,
  playbackRateLabel,
  seekedTime,
  timeAtFraction,
} from './attachment-audio';
import { shownAttachmentBlob } from './attachment-video';

describe('attachment audio (ADR 0265)', () => {
  it('plays an mp3, m4a, wav, or ogg file, never a video, an image, or a page', () => {
    expect(attachmentAudioType({ kind: 'file', name: 'briefing-2026-12-09.mp3' })).toBe(
      'audio/mpeg',
    );
    expect(attachmentAudioType({ kind: 'file', name: 'memo.M4A' })).toBe('audio/mp4');
    expect(attachmentAudioType({ kind: 'file', name: 'take.wav' })).toBe('audio/wav');
    expect(attachmentAudioType({ kind: 'file', name: 'call.ogg' })).toBe('audio/ogg');
    expect(attachmentAudioType({ kind: 'file', name: 'demo.mp4' })).toBeNull();
    expect(attachmentAudioType({ kind: 'html', name: 'page.mp3' })).toBeNull();
    expect(attachmentAudioType({ kind: 'image', name: 'x.mp3' })).toBeNull();
  });

  it('types a sound copy for the player', async () => {
    const bytes = new Blob([new Uint8Array([1, 2, 3])], { type: 'application/octet-stream' });
    const sound = shownAttachmentBlob({ kind: 'file', name: 'briefing.mp3' }, bytes);
    expect(sound.type).toBe('audio/mpeg');
    expect(new Uint8Array(await sound.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    const typed = new Blob([new Uint8Array([1])], { type: 'audio/mpeg' });
    expect(shownAttachmentBlob({ kind: 'file', name: 'briefing.mp3' }, typed)).toBe(typed);
  });

  it('steps the speed 1×, 1.25×, 1.5×, 2×, then 1× again', () => {
    expect(nextPlaybackRate(1)).toBe(1.25);
    expect(nextPlaybackRate(1.25)).toBe(1.5);
    expect(nextPlaybackRate(1.5)).toBe(2);
    expect(nextPlaybackRate(2)).toBe(1);
    expect(nextPlaybackRate(0.8)).toBe(1);
    expect(playbackRateLabel(1.25)).toBe('1.25×');
  });

  it('keeps a seek inside the sound', () => {
    expect(seekedTime(10, 5, 90)).toBe(15);
    expect(seekedTime(3, -5, 90)).toBe(0);
    expect(seekedTime(88, 5, 90)).toBe(90);
    expect(seekedTime(3, 5, Number.NaN)).toBe(8);
    expect(timeAtFraction(0.5, 90)).toBe(45);
    expect(timeAtFraction(1.4, 90)).toBe(90);
    expect(timeAtFraction(-1, 90)).toBe(0);
    expect(timeAtFraction(0.5, Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('writes a time as m:ss, h:mm:ss, or --:-- while unknown', () => {
    expect(playTime(0)).toBe('0:00');
    expect(playTime(7.9)).toBe('0:07');
    expect(playTime(90)).toBe('1:30');
    expect(playTime(3725)).toBe('1:02:05');
    expect(playTime(Number.NaN)).toBe('--:--');
    expect(playTime(Number.POSITIVE_INFINITY)).toBe('--:--');
    expect(playTimeText(7, 90)).toBe('0:07 of 1:30');
  });
});
