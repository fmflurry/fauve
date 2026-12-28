import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** The sound of the line. It runs towards the golem while the owner talks. */
@Component({
  selector: 'fauve-call-meter',
  template: `
    @for (height of heights; track $index) {
      <i [style.height.%]="height" [style.animation-delay.s]="-0.17 * $index"></i>
    }
  `,
  styles: `
    :host {
      display: inline-flex;
      flex: none;
      align-items: center;
      gap: 3px;
      height: 1.5rem;
      opacity: 0.45;
      transition: opacity 0.3s;
    }
    :host(.right) {
      scale: -1 1;
    }
    i {
      width: 3px;
      border-radius: 3px;
      background: var(--glow, var(--accent));
      transform: scaleY(0.24);
      transition: transform 0.3s;
    }
    :host(.on) {
      opacity: 1;
    }
    :host(.on) i {
      transform: none;
    }
    @media (prefers-reduced-motion: no-preference) {
      :host(.on) i {
        animation: speak 0.62s ease-in-out infinite alternate;
      }
      :host(.on.toward) i {
        animation-direction: alternate-reverse;
        animation-duration: 0.48s;
      }
    }
    @keyframes speak {
      from {
        transform: scaleY(0.28);
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', '[class.on]': 'on()', '[class.toward]': 'toward()' },
})
export class CallMeter {
  readonly on = input(false);
  readonly toward = input(false);
  protected readonly heights = [38, 72, 100, 56, 84];
}
