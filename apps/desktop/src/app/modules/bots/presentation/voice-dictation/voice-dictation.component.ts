import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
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
  private readonly deliver = (text: string): void => this.spoken.emit(text);

  readonly showIdle = input(true);
  readonly spoken = output<string>();
  readonly offered = computed(() => this.voice.offered() && !this.voice.calling());
  readonly phase = this.voice.phase;
  readonly notice = this.voice.notice;
  readonly installOffered = this.voice.installOffered;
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
    if (this.recording()) {
      void this.voice.finish(this.deliver);
    } else {
      void this.voice.begin(this.deliver);
    }
  }

  dismiss(): void {
    this.voice.dismissNotice();
  }
}
