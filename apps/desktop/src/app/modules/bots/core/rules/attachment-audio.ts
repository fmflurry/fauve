import { attachmentAudioMime, type MessageAttachment } from '@fauve/shared';

export function attachmentAudioType(file: Pick<MessageAttachment, 'kind' | 'name'>): string | null {
  return file.kind === 'file' ? attachmentAudioMime(file.name) : null;
}

export const playbackRates = [1, 1.25, 1.5, 2] as const;

export function nextPlaybackRate(rate: number): number {
  const index = playbackRates.findIndex((step) => step === rate);
  return playbackRates[(index + 1) % playbackRates.length] ?? 1;
}

export function playbackRateLabel(rate: number): string {
  return `${rate}×`;
}

export const seekStepSeconds = 5;

export function seekedTime(current: number, delta: number, duration: number): number {
  const end = Number.isFinite(duration) && duration > 0 ? duration : Math.max(current + delta, 0);
  return Math.min(Math.max(current + delta, 0), end);
}

export function timeAtFraction(fraction: number, duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) {
    return 0;
  }
  return Math.min(Math.max(fraction, 0), 1) * duration;
}

export function playTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '--:--';
  }
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

export function playTimeText(current: number, duration: number): string {
  return `${playTime(current)} of ${playTime(duration)}`;
}
