import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  computed,
  effect,
  inject,
  input,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { VoiceFacade } from '@/modules/bots/application/facades/voice.facade';
import { voiceClock } from '@/modules/bots/core/rules/voice-pcm';

@Component({
  selector: 'fauve-voice-dictation',
  imports: [RouterLink],
  templateUrl: './voice-dictation.component.html',
  styleUrl: './voice-dictation.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VoiceDictation {
  protected readonly tr = translate;

  private readonly voice = inject(VoiceFacade);
  private readonly mic = viewChild<ElementRef<HTMLButtonElement>>('mic');

  /** The draft the words are for. */
  readonly draft = input.required<string>();
  readonly offered = computed(() => this.voice.offered() && !this.voice.calling());
  readonly phase = this.voice.phase;
  readonly notice = this.voice.notice;
  readonly installOffered = this.voice.installOffered;
  readonly unsent = this.voice.unsent;
  readonly installQuery = { section: 'server' };
  readonly recording = computed(() => this.phase() === 'recording');
  readonly waiting = computed(() => this.phase() === 'starting' || this.phase() === 'transcribing');
  readonly time = computed(() => voiceClock(this.voice.seconds()));
  readonly label = computed(() => {
    switch (this.phase()) {
      case 'recording':
        return translate('Stop dictating');
      case 'transcribing':
        return translate('Writing what you said');
      case 'starting':
        return translate('Starting the microphone');
      default:
        if (this.unsent()) return translate('Try again');
        return this.voice.status()?.provider === 'voxtral'
          ? translate('Dictate with Voxtral · Audio sent to Mistral')
          : translate('Dictate');
    }
  });
  readonly announcement = computed(() => {
    switch (this.phase()) {
      case 'recording':
        return translate('Recording. Press Escape to cancel.');
      case 'transcribing':
        return translate('Writing what you said…');
      default:
        return '';
    }
  });

  constructor() {
    this.voice.load();
    effect((onCleanup) => {
      if (this.phase() === 'idle') {
        return;
      }
      const onKey = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.voice.cancel();
        }
      };
      document.addEventListener('keydown', onKey, true);
      onCleanup(() => document.removeEventListener('keydown', onKey, true));
    });
  }

  toggle(): void {
    if (this.recording() || this.unsent()) {
      void this.voice.finish();
    } else {
      void this.voice.begin(this.draft());
    }
  }

  again(event: Event): void {
    if (event.currentTarget === document.activeElement) {
      this.mic()?.nativeElement.focus();
    }
    this.toggle();
  }

  /** Unsent words and their notice are still there after a visit to Settings. */
  install(): void {
    if (!this.unsent()) {
      this.voice.dismissNotice();
    }
  }

  dismiss(): void {
    if (this.unsent()) {
      this.voice.cancel();
    }
    this.voice.dismissNotice();
  }
}
