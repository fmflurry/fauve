import type { CallShare } from '../ports/voice.port';
import { voiceSampleRate } from '@fauve/shared';
import { toVoicePcm } from './voice-pcm';

// The transcript remains the instruction. A pasted reference belongs to this turn only.
export function callRequest(words: string, share?: CallShare | null): string {
  return share?.text ? words + '\n\n[Shared with this request]\n' + share.text : words;
}

// Each worklet frame is 20 ms. Keep 240 ms before onset so initial consonants
// survive the noise gate. Playback needs a longer onset to reject residual echo.
export class SpeechDetector {
  private frames: Float32Array[] = [];
  private noise = 0.001;
  private onset = 0;
  private quiet = 0;
  private active = false;
  private pauses = 0;
  constructor(
    private readonly preview?: (pcm: Uint8Array<ArrayBuffer> | null) => void,
    private readonly question?: () => boolean,
  ) {}
  private audio(): Uint8Array<ArrayBuffer> {
    const samples = new Float32Array(this.frames.length * this.frames[0]!.length);
    this.frames.forEach((f, i) => samples.set(f, i * f.length));
    return toVoicePcm([samples], voiceSampleRate);
  }
  reset(): void {
    this.frames = [];
    this.onset = 0;
    this.quiet = 0;
    this.active = false;
    this.pauses = 0;
  }
  push(frame: Float32Array, playing: boolean): 'start' | 'limit' | Uint8Array<ArrayBuffer> | null {
    let energy = 0;
    for (const sample of frame) energy += sample * sample;
    const level = Math.sqrt(energy / frame.length);
    const gate = Math.max(playing ? 0.018 : 0.005, this.noise * 3);
    this.frames.push(frame);
    if (!this.active) {
      if (level >= gate) this.onset++;
      else {
        this.onset = 0;
        this.noise += 0.05 * (Math.min(0.01, level) - this.noise);
      }
      if (this.frames.length > 12) this.frames.shift();
      if (this.onset < (playing ? 7 : 4)) return null;
      this.active = true;
      return 'start';
    }
    // Hide recognition time inside the silence window. If the speaker
    // resumes, invalidate the preview and keep every frame for the next one.
    if (level >= gate * 0.65) {
      if (this.quiet >= 9) {
        this.pauses++;
        this.preview?.(null);
      }
      this.quiet = 0;
    } else {
      this.quiet++;
    }
    if (this.quiet === 9 && this.pauses < 2) this.preview?.(this.audio());
    const clear = this.noise < 0.003 && !this.pauses && this.question?.();
    if (this.quiet < (clear ? 18 : this.pauses ? 24 : 21)) {
      if (this.frames.length < 3000) return null;
      this.reset();
      return 'limit';
    }
    const pcm = this.audio();
    this.reset();
    return pcm;
  }
}

function plain(text: string): string {
  return text
    .replace(
      /^[ \t]*(?:STATUS|SESSION|ATTACH|(?:UPDATE|CREATE|DELETE) BOT|DELETE CHANNEL|ADD MCP|REMEMBER(?: SHARED)?|(?:LEARN|USED) SKILL|CARD WAITING|TASK STATUS|NOTIFY):.*$/gim,
      '',
    )
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+|<[^>]*>|[`*_#>|~]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Only scan unspoken text. Leave an unfinished line (including control data)
// pending until punctuation, a newline, or the committed message.
export class SpokenReply {
  private pending = '';
  private fenced = false;
  private received = false;
  push(delta: string): string[] {
    this.received = true;
    this.pending += delta;
    return this.take(false);
  }
  finish(content: string): string[] {
    if (!this.received) this.pending = content;
    return this.take(true);
  }
  private take(final: boolean): string[] {
    const out: string[] = [];
    while (this.pending) {
      const line = this.pending.indexOf('\n');
      const fence = /^\s*(?:```|~~~)/.test(this.pending.split('\n', 1)[0]!);
      const directive = /^[ \t]*[A-Z ]{2,24}:/.test(this.pending);
      let cut = line === -1 ? (final ? this.pending.length : 0) : line + 1;
      if (!this.fenced && !fence && !directive) {
        const end = this.pending.search(/[.!?…](?=\s)|[!?…]$|(?<=[a-zà-ÿ]{3})\.$/i);
        // A delta can stop at the dot in a hostname or just before a query
        // string. Keep the whole link together so plain() removes its target.
        const partialLink =
          end === this.pending.length - 1 && /https?:\/\/\S*$|\]\([^)]*$/i.test(this.pending);
        if (end >= 0 && !partialLink && (!cut || end < cut)) cut = end + 1;
        if (!cut && !this.pending.includes('](') && !this.pending.includes('://')) {
          const clause = this.pending.match(/^.{36,105}?[,;:](?=\s)/);
          if (clause) cut = clause[0].length;
        }
        if ((!cut || cut > 175) && this.pending.length > 175) {
          const space = this.pending.lastIndexOf(' ', 175);
          if (space > 0) cut = space;
        }
      }
      if (!cut) break;
      const part = this.pending.slice(0, cut);
      this.pending = this.pending.slice(cut).replace(/^[ \t]+/, '');
      if (fence) this.fenced = !this.fenced;
      else if (!this.fenced) {
        const text = plain(part);
        if (text) out.push(text);
      }
    }
    return out;
  }
}
