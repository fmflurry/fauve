import { translate } from '@/core/i18n';
import {
  afterRenderEffect,
  Component,
  ChangeDetectionStrategy,
  ElementRef,
  inject,
  signal,
} from '@angular/core';
import { TourPreview } from './tour-preview.component';

@Component({
  imports: [TourPreview],
  selector: 'fauve-tour',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './tour.component.html',
  styleUrl: './tour.component.css',
})
export class Tour {
  protected readonly tr = translate;

  private readonly host = inject(ElementRef<HTMLElement>);
  readonly playback = signal<'playing' | 'paused' | 'poster'>(
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'poster' : 'playing',
  );
  readonly step = signal(-1);
  readonly slides = [
    {
      scene: 'team',
      get title() {
        return translate('Meet the team');
      },
      get text() {
        return translate(
          'Open Chef and ask for a project plan. Use @ to bring in another agent. Medic can create a specialist.',
        );
      },
    },
    {
      scene: 'channel',
      get title() {
        return translate('Keep work together');
      },
      get text() {
        return translate(
          'Open a message menu and choose Continue in a channel. Add teammates, then track the next actions on a board.',
        );
      },
    },
    {
      scene: 'tools',
      get title() {
        return translate('Connect tools');
      },
      get text() {
        return translate(
          'In Marketplace, choose Connectors or MCP servers. Check what each tool needs before signing in.',
        );
      },
    },
    {
      scene: 'routine',
      get title() {
        return translate('Schedule a check-in');
      },
      get text() {
        return translate(
          'Open an agent’s Routines tab and choose a schedule. Review its runs and follow background work from the running badge.',
        );
      },
    },
    {
      scene: 'control',
      get title() {
        return translate('Stay in control');
      },
      get text() {
        return translate(
          'Review actions in chat by turning off Autonomous in Settings. You can also pair a phone and check token usage there.',
        );
      },
    },
  ] as const;

  constructor() {
    // The settings launcher sits at the bottom of the catalog.
    afterRenderEffect(() => {
      if (this.step() >= 0) this.host.nativeElement.scrollIntoView?.({ block: 'nearest' });
    });
  }

  goTo(index: number): void {
    if (this.playback() === 'paused') this.playback.set('poster');
    this.step.set(index === this.slides.length ? -1 : index);
  }
}
