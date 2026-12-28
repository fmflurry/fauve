import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { golemCapabilities, golemCapabilityLabels, type GolemCapability } from '@fauve/shared';
@Component({
  selector: 'fauve-tool-keys',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<svg
    viewBox="0 0 218 74"
    aria-hidden="true"
    fill="none"
    stroke="#291d1b"
    stroke-width="2"
  >
    <rect x="3" y="6" width="212" height="21" rx="9" fill="#403b41" />
    <path d="M12 12H206" stroke="#b18659" />
    <path d="M12 20H206" stroke="#201c20" />
    @for (key of tools; track key; let i = $index) {
      <g [attr.transform]="'translate(' + (34 + 50 * i) + ' 15)'">
        <circle r="6" fill="#18171b" />
        <circle r="3" [attr.fill]="keys().includes(key) ? '#74ffdf' : '#665b53'" />
        @if (keys().includes(key)) {
          <g class="key">
            <title>{{ labels[key] }}</title>
            <path d="M-3 32V56H11V51H6V47H11V42H4V32" fill="#e99c50" />
            <circle cy="25" r="14" fill="#fabc6c" />
            <circle cy="25" r="10.5" fill="#53341f" stroke="#ffe0a6" />
            <path
              [attr.d]="glyphs[key]"
              stroke="#ffdead"
              stroke-width="1.7"
              stroke-linejoin="round"
            />
            <path d="M0 2Q-8 9 0 14Q6 10 5 7" stroke="#e6c087" />
          </g>
        }
      </g>
    }
  </svg>`,
  styles: `
    :host {
      display: block;
      width: min(100%, 13rem);
    }
    svg {
      display: block;
      width: 100%;
    }
    .key {
      transform-origin: 0 0;
    }
    @media (prefers-reduced-motion: no-preference) {
      .key {
        animation: hang 0.66s ease-out;
      }
      @keyframes hang {
        0% {
          opacity: 0;
          transform: translateY(-12px) rotate(25deg);
        }
        45% {
          transform: rotate(-13deg);
        }
        75% {
          transform: rotate(4deg);
        }
      }
    }
  `,
})
export class ToolKeys {
  readonly keys = input.required<readonly GolemCapability[]>();
  readonly tools = golemCapabilities;
  readonly labels = golemCapabilityLabels;
  readonly glyphs = {
    bots: 'M-6 21H6V29H-6Z M-2 24V26M2 24V26',
    browser: 'M-7 25a7 7 0 1 1 14 0a7 7 0 1 1-14 0M-7 25H7M0 18Q-6 25 0 32Q6 25 0 18',
    computer: 'M-6 20H6V28H-6ZM0 28V31M-4 31H4',
    board: 'M-6 19H6V31H-6ZM-2 19V31M2 19V31',
  };
}
