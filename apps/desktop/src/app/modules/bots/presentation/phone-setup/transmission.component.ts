import { ChangeDetectionStrategy, Component, input } from '@angular/core';

@Component({
  selector: 'fauve-transmission',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  template: ` <svg
    viewBox="0 0 330 96"
    stroke="#18181e"
    stroke-width="3"
    fill="none"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <defs>
      <linearGradient id="unit" x2=".22" y2="1">
        <stop stop-color="#b5bdbe" />
        <stop offset=".36" stop-color="#737a88" />
        <stop offset="1" stop-color="#353540" />
      </linearGradient>
    </defs>
    <path d="M70 53H259" stroke="#70817e" stroke-dasharray="3 7" />
    <path class="beam" d="M70 53H259" stroke="#66efcf" stroke-dasharray="190" />
    <circle class="packet" cx="252" cy="53" r="5" fill="#b5ffe9" stroke="#61ddc1" />
    <g>
      <path d="M38 40V18" stroke="#848a92" stroke-width="5" />
      <circle cx="38" cy="18" r="5" fill="#ffc16b" />
      <path
        class="waves"
        d="M27 11Q23 18 27 25M49 11Q53 18 49 25M21 7Q14 18 21 29M55 7Q62 18 55 29"
        stroke="#ffad58"
      />
      <rect x="7" y="35" width="66" height="44" rx="8" fill="url(#unit)" />
      @for (y of [41, 58]; track y) {
        <rect x="14" [attr.y]="y" width="52" height="14" rx="3" fill="#22252e" />
        <circle cx="23" [attr.cy]="y + 7" r="3" stroke="none" fill="#73f5d0" />
        <path [attr.d]="'M41 ' + (y + 7) + 'h18'" stroke="#c27f46" />
      }
    </g>
    @if (phone()) {
      <rect x="260" y="8" rx="9" width="47" height="81" fill="url(#unit)" />
      <rect x="265" y="15" rx="6" width="37" height="66" fill="#21282b" />
      <path d="M278 17H289" stroke="#70787a" />
    } @else {
      <rect x="246" y="20" width="74" height="55" rx="6" fill="url(#unit)" />
      <rect x="252" y="26" width="62" height="43" rx="3" fill="#21282b" />
      <path d="M241 75H325L320 82H246Z" fill="url(#unit)" />
    }
    <path class="check" d="m274 48 7 7 12-15" stroke="#70ffdb" stroke-width="4" />
  </svg>`,
  styles: `
    :host {
      display: block;
      width: min(17rem, 100%);
    }
    svg {
      width: 100%;
    }
    .check,
    .beam,
    .packet {
      filter: drop-shadow(0 0 3px #45d0b6);
    }
    @media (prefers-reduced-motion: no-preference) {
      .packet {
        animation: send 0.82s 0.22s both ease-in-out;
      }
      .beam {
        animation: connect 0.82s 0.22s both ease-in-out;
      }
      .waves {
        animation: ping 0.6s 2;
      }
      .check {
        transform-origin: 283px 48px;
        animation: tick 0.4s 1s both cubic-bezier(0.15, 0.83, 0.31, 1.42);
      }
    }
    @keyframes send {
      from {
        transform: translateX(-174px);
      }
    }
    @keyframes connect {
      from {
        stroke-dashoffset: 190;
      }
    }
    @keyframes ping {
      50% {
        opacity: 0.14;
      }
    }
    @keyframes tick {
      from {
        transform: scale(0);
      }
    }
  `,
})
export class Transmission {
  readonly phone = input.required<boolean>();
}
