import { voiceMaxSeconds } from '@fauve/shared';
import { SpeechDetector } from './voice-call';
import { toVoicePcm } from './voice-pcm';

// Counted in the 20 ms frames of the microphone.
const second = 50;
const pauseLead = 12;
const settled = 25;
// How long to wait for a pause. In a trial, Parakeet lost words with 7 s and none with 10 s.
const longest = 10 * second;
const around = 5;
/** The level of a microphone that is muted. */
const mute = 0.0005;

function level(frame: Float32Array): number {
  return Math.sqrt(frame.reduce((sum, sample) => sum + sample * sample, 0) / frame.length);
}

/** The loudest level that lasts 100 ms: speech does, a click does not. */
function loudness(levels: readonly number[]): number {
  let loudest = 0;
  for (let at = around; at <= levels.length; at += 1) {
    loudest = Math.max(loudest, Math.min(...levels.slice(at - around, at)));
  }
  return loudest;
}

/**
 * Cuts a dictation at its pauses into parts that follow each other without a gap or an overlap.
 * The detector only tells where a pause is: the phrases it returns leave out quiet words, and
 * everything it heard when nobody pauses for a minute. Some models put words to silence, so it
 * goes with the speech after it, and what is left of it at the end is dropped.
 */
export class DictationAudio {
  private readonly detector = new SpeechDetector();
  private frames: Float32Array[] = [];
  private levels: number[] = [];
  private loudest = 0;
  private room = Infinity;
  private recorded = 0;
  private speech: number | null = null;
  private pause: number | null = null;
  private cut = 0;
  /** Voxtral bills each second a request starts, so parts are whole seconds until told otherwise. */
  step = second;

  /** How many frames, from the first one kept, can be written now. */
  get ready(): number {
    return this.cut;
  }

  get seconds(): number {
    return Math.floor(this.recorded / second);
  }

  push(frame: Float32Array): void {
    if (this.seconds >= voiceMaxSeconds) {
      return;
    }
    this.recorded += 1;
    this.frames.push(frame);
    this.levels.push(level(frame));
    const latest = this.levels.slice(-around);
    this.loudest = Math.max(this.loudest, loudness(latest));
    if (latest.length === around) this.room = Math.min(this.room, Math.max(...latest));
    const heard = this.detector.push(frame, false);
    if (heard === 'start') {
      this.pause = null;
      this.speech ??= Math.max(this.cut, this.frames.length - pauseLead);
    } else if (heard instanceof Uint8Array) {
      this.pause = this.frames.length - pauseLead;
    }
    const calm = this.whole(this.frames.length - settled);
    if (this.pause !== null && calm >= Math.max(this.pause, this.cut + second)) {
      if (!this.silent(this.cut)) this.cut = calm;
      this.pause = null;
      this.speech = null;
    } else if (this.speech !== null && this.frames.length - this.speech >= longest) {
      const at = this.quietest(this.speech);
      // A cut just before the owner stops would leave the end of the last word behind.
      if (!this.silent(at)) this.speech = this.cut = at;
    }
  }

  end(): void {
    if (this.silent(this.cut)) {
      this.frames.length = this.levels.length = this.cut;
    }
    this.cut = this.frames.length;
  }

  pcm(count: number, sampleRate: number): Uint8Array<ArrayBuffer> {
    const size = this.frames[0]?.length ?? 0;
    const samples = new Float32Array(count * size);
    this.frames.slice(0, count).forEach((frame, index) => samples.set(frame, index * size));
    return toVoicePcm([samples], sampleRate);
  }

  drop(count: number): void {
    this.frames = this.frames.slice(count);
    this.levels = this.levels.slice(count);
    this.cut -= count;
    this.speech = this.speech === null ? null : this.speech - count;
    this.pause = this.pause === null ? null : this.pause - count;
  }

  /** Whether nothing was said from a frame on. Even a soft word stands out from its room. */
  private silent(from: number): boolean {
    const said = loudness(this.levels.slice(from));
    return said < mute || (said < this.loudest / 10 && said < 2 * this.room);
  }

  private whole(count: number): number {
    return count - (count % this.step);
  }

  private quietest(from: number): number {
    let best = this.cut;
    let least = Infinity;
    for (
      let at = this.whole(this.frames.length - around);
      at > from + longest / 4;
      at -= this.step
    ) {
      const sound = this.levels
        .slice(at - around, at + around)
        .reduce((sum, value) => sum + value * value, 0);
      if (sound < least) {
        least = sound;
        best = at;
      }
    }
    return best;
  }
}
