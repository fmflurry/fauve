import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import {
  nextPlaybackRate,
  playTime,
  playTimeText,
  playbackRateLabel,
  seekStepSeconds,
  seekedTime,
  timeAtFraction,
} from '@/modules/bots/core/rules/attachment-audio';
import { NowPlaying } from './now-playing';

@Component({
  selector: 'fauve-audio-player',
  templateUrl: './audio-player.component.html',
  styleUrl: './audio-player.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AudioPlayer {
  protected readonly tr = translate;

  readonly src = input.required<string | null>();
  readonly name = input.required<string>();
  readonly size = input('');
  readonly download = input.required<() => void>();

  private readonly nowPlaying = inject(NowPlaying);
  private readonly audio = viewChild.required<ElementRef<HTMLAudioElement>>('audio');

  readonly playing = signal(false);
  readonly current = signal(0);
  readonly duration = signal(Number.NaN);
  readonly rate = signal(1);
  readonly failed = signal(false);
  private readonly seeking = signal(false);

  readonly ready = computed(() => this.src() !== null && !this.failed());
  readonly known = computed(() => Number.isFinite(this.duration()) && this.duration() > 0);
  readonly progress = computed(() =>
    this.known() ? Math.min(100, (this.current() / this.duration()) * 100) : 0,
  );
  readonly elapsed = computed(() => playTime(this.current()));
  readonly length = computed(() => playTime(this.duration()));
  readonly spoken = computed(() => playTimeText(this.current(), this.duration()));
  readonly rateText = computed(() => playbackRateLabel(this.rate()));

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      const element = this.audio().nativeElement;
      element.pause();
      this.nowPlaying.release(element);
    });
  }

  toggle(): void {
    if (!this.ready()) {
      return;
    }
    const element = this.audio().nativeElement;
    if (element.paused) {
      element.play().catch(() => this.playing.set(false));
    } else {
      element.pause();
    }
  }

  changeRate(): void {
    const rate = nextPlaybackRate(this.rate());
    this.rate.set(rate);
    this.audio().nativeElement.playbackRate = rate;
  }

  started(): void {
    this.nowPlaying.claim(this.audio().nativeElement);
    this.playing.set(true);
  }

  stopped(): void {
    this.playing.set(false);
  }

  timed(): void {
    if (!this.seeking()) {
      this.current.set(this.audio().nativeElement.currentTime);
    }
  }

  measured(): void {
    const element = this.audio().nativeElement;
    this.duration.set(element.duration);
    element.playbackRate = this.rate();
  }

  broke(): void {
    if (this.src() !== null) {
      this.failed.set(true);
      this.playing.set(false);
    }
  }

  private seekTo(time: number): void {
    const element = this.audio().nativeElement;
    element.currentTime = time;
    this.current.set(time);
  }

  private seekBy(delta: number): void {
    this.seekTo(seekedTime(this.audio().nativeElement.currentTime, delta, this.duration()));
  }

  pressBar(event: PointerEvent): void {
    if (!this.known() || event.button !== 0) {
      return;
    }
    const bar = event.currentTarget as HTMLElement;
    bar.setPointerCapture?.(event.pointerId);
    this.seeking.set(true);
    this.seekAt(event, bar);
  }

  dragBar(event: PointerEvent): void {
    if (this.seeking()) {
      this.seekAt(event, event.currentTarget as HTMLElement);
    }
  }

  releaseBar(): void {
    this.seeking.set(false);
  }

  private seekAt(event: PointerEvent, bar: HTMLElement): void {
    const box = bar.getBoundingClientRect();
    const fraction = box.width > 0 ? (event.clientX - box.left) / box.width : 0;
    this.seekTo(timeAtFraction(fraction, this.duration()));
  }

  keyed(event: KeyboardEvent): void {
    const onBar = (event.target as HTMLElement | null)?.getAttribute('role') === 'slider';
    const onButton = (event.target as HTMLElement | null)?.tagName === 'BUTTON';
    switch (event.key) {
      case ' ':
      case 'Spacebar':
        if (onButton) {
          return;
        }
        this.toggle();
        break;
      case 'ArrowLeft':
        this.seekBy(-seekStepSeconds);
        break;
      case 'ArrowRight':
        this.seekBy(seekStepSeconds);
        break;
      case 'ArrowDown':
        if (!onBar) {
          return;
        }
        this.seekBy(-seekStepSeconds);
        break;
      case 'ArrowUp':
        if (!onBar) {
          return;
        }
        this.seekBy(seekStepSeconds);
        break;
      case 'Home':
        if (!onBar) {
          return;
        }
        this.seekTo(0);
        break;
      case 'End':
        if (!onBar || !this.known()) {
          return;
        }
        this.seekTo(this.duration());
        break;
      default:
        return;
    }
    event.preventDefault();
  }
}
